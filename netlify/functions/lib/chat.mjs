import { MESSAGE_REACTIONS, publicMessage, messagePreview } from '../../../shared/chat-content.mjs';
import { publicPromptSignals } from '../../../shared/profile-prompts.mjs';
import { soundtrack } from './soundtrack.mjs';
import { revealView, changeReveal } from './reveal.mjs';
import { checkAccount } from './account-access.mjs';
import { queueNotification } from './notifications.mjs';
import { photoCards } from './photos.mjs';
const actions = new Set(['getSoundtrack', 'changeSoundtrack', 'changeReveal', 'listConversations', 'listMessages', 'reactToMessage', 'sendMessage', 'markConversationRead', 'unmatchConversation', 'blockConversation']);
const fail = (status, message) => Object.assign(new Error(message), { status });
const iso = value => value?.toDate?.().toISOString() || null;
const integer = value => Number.isSafeInteger(value) && value >= 0;

// Every thread operation reads match state and both block records inside the
// same transaction as its messages/writes, including idempotent send retries.
export async function member(tx, db, id, uid) {
  const ref = db.doc(`matches/${id}`);
  const snap = await tx.get(ref);
  const match = snap.data();
  if (!snap.exists || match.state !== 'active' || !Array.isArray(match.memberUids)
    || match.memberUids.length !== 2 || !match.memberUids.includes(uid)) throw fail(403, 'This conversation is no longer available.');
  const other = match.memberUids.find(value => value !== uid);
  if (!other) throw fail(403, 'This conversation is no longer available.');
  await checkAccount(db, uid, tx);
  await checkAccount(db, other, tx);
  const blocks = await Promise.all([
    tx.get(db.doc(`users/${uid}/blocks/${other}`)), tx.get(db.doc(`users/${other}/blocks/${uid}`)),
  ]);
  if (blocks.some(value => value.exists)) throw fail(403, 'This conversation is no longer available.');
  return { ref, match, other };
}

export async function handleChat({ action, data, uid, db, FieldValue, rate, now = Date.now, pushEnabled = false }) {
  if (!actions.has(action)) return null;
  if (action === 'listConversations') {
    await rate('chat-inbox', 30, 60000);
    const rows = await db.collection('matches').where('memberUids', 'array-contains', uid).limit(100).get();
    const conversations = [];
    // Sequential bounded work keeps server load predictable; inaccessible
    // matches are skipped without returning their names or message previews.
    for (const row of rows.docs) {
      if (row.get('state') !== 'active') continue;
      try {
        const conversation = await db.runTransaction(async tx => {
          const { match, other } = await member(tx, db, row.id, uid);
          const person = await tx.get(db.doc(`datingProfiles/${other}`));
          if (!person.exists) return null;
          const album = await tx.get(db.doc(`photoProfiles/${other}`));
          return { matchId: row.id, promptSignals: publicPromptSignals(match.promptSignals, match.memberUids), person: { uid: other, name: person.get('name'), photos: photoCards(album.data()) },
            preview: messagePreview(match.lastMessage), lastSenderUid: match.lastMessage?.senderUid || null,
            updatedAt: iso(match.lastMessage?.createdAt || match.createdAt),
            unread: Math.max(0, (match.receivedCounts?.[uid] || 0) - (match.readCounts?.[uid] || 0)) };
        });
        if (conversation) conversations.push(conversation);
      } catch (error) { if (error.status !== 403) throw error; }
    }
    conversations.sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || '') || a.matchId.localeCompare(b.matchId));
    return { conversations, hasMore: rows.size === 100 };
  }

  const id = data.matchId;
  if (typeof id !== 'string' || !/^[a-f0-9]{40}$/.test(id)) throw fail(400, 'Choose a valid conversation.');
  await rate(action === 'sendMessage' ? 'chat-send' : 'chat-read', action === 'sendMessage' ? 60 : 90, 60000);
  if (action === 'changeSoundtrack') await rate('soundtrack', 40, 3600000);
  if (action === 'changeReveal') await rate('reveal', 30, 3600000);
  return db.runTransaction(async tx => {
    const { ref, match, other } = await member(tx, db, id, uid);
    if (action === 'getSoundtrack' || action === 'changeSoundtrack') return soundtrack({ tx, db, ref, match, uid, other, action, data, now, pushEnabled });
    if (action === 'changeReveal') return changeReveal(tx, ref, uid, data);
    if (action === 'listMessages') {
      const incremental = data.after !== undefined;
      if (data.before !== undefined && (!integer(data.before) || data.before === 0)) throw fail(400, 'Choose a valid message page.');
      if (incremental && (!integer(data.after) || data.before !== undefined)) throw fail(400, 'Choose a valid message page.');
      let query = ref.collection('messages').orderBy('sequence', incremental ? 'asc' : 'desc');
      if (incremental) query = query.startAfter(data.after);
      if (data.before !== undefined) query = query.startAfter(data.before);
      if (data.reactionAfter !== undefined && !integer(data.reactionAfter)) throw fail(400, 'Choose a valid reaction position.');
      const reactionAfter = data.reactionAfter;
      const [rows, round, reactions] = await Promise.all([
        incremental && match.messageCount === data.after ? null : tx.get(query.limit(41)),
        tx.get(ref.collection('reveals').doc('current')),
        incremental && reactionAfter !== undefined && (match.reactionVersion || 0) > reactionAfter ? tx.get(ref.collection('messageReactions').orderBy('version','asc').startAfter(reactionAfter).limit(41)) : null,
      ]);
      const page = rows?.docs.slice(0, 40) ?? [];
      if (!incremental) page.reverse();
      const more = (rows?.size || 0) > 40;
      return { promptSignals: publicPromptSignals(match.promptSignals, match.memberUids), soundtrack: match.soundtrack || null, reveal: revealView(round.data(), uid),
        messages: page.map(doc => publicMessage(doc.id, doc.data(), iso)),
        reactionUpdates: (reactions?.docs || []).slice(0, 40).map(doc => ({ id: doc.id, reactions: doc.get('reactions') || {} })),
        nextReactionVersion: reactions?.docs.slice(0, 40).at(-1)?.get('version') ?? match.reactionVersion ?? 0,
        before: page[0]?.get('sequence') ?? null, hasMore: !incremental && more,
        nextAfter: page.at(-1)?.get('sequence') ?? data.after ?? 0, hasNewer: incremental && (more || (reactions?.size || 0) > 40),
        readThrough: match.receivedCounts?.[uid] || 0, readCount: match.readCounts?.[uid] || 0 };
    }
    if (action === 'reactToMessage') {
      if (typeof data.messageId !== 'string' || !/^[A-Za-z0-9_-]{1,210}$/.test(data.messageId)) throw fail(400, 'Choose a valid message.');
      if (data.emoji !== null && !MESSAGE_REACTIONS.includes(data.emoji)) throw fail(400, 'Choose an available reaction.');
      const messageRef = ref.collection('messages').doc(data.messageId), message = await tx.get(messageRef);
      if (!message.exists) throw fail(404, 'This message is unavailable.');
      const reactions = { ...(message.get('reactions') || {}) };
      if (data.emoji === null) delete reactions[uid]; else reactions[uid] = data.emoji;
      const version = (match.reactionVersion || 0) + 1;
      tx.set(messageRef, { reactions }, { merge: true });
      tx.set(ref.collection('messageReactions').doc(messageRef.id), { reactions, version });
      tx.set(ref, { reactionVersion: version }, { merge: true });
      return { id: messageRef.id, reactions, version };
    }
    if (action === 'sendMessage') {
      if (typeof data.text !== 'string' || !data.text.trim() || data.text.length > 2000) throw fail(400, 'Write a message of up to 2,000 characters.');
      if (typeof data.clientId !== 'string' || !/^[A-Za-z0-9_-]{12,80}$/.test(data.clientId)) throw fail(400, 'Choose a valid message identifier.');
      const messageRef = ref.collection('messages').doc(`${uid}_${data.clientId}`);
      const existing = await tx.get(messageRef);
      if (existing.exists) {
        if (existing.get('text') !== data.text.trim() || (existing.get('reply')?.id || null) !== (data.replyTo || null)) throw fail(409, 'This message identifier has already been used.');
        return { sent: true, id: existing.id, sequence: existing.get('sequence') };
      }
      let reply;
      if (data.replyTo !== undefined) {
        if (typeof data.replyTo !== 'string' || !/^[A-Za-z0-9_-]{1,210}$/.test(data.replyTo)) throw fail(400, 'Choose a valid quoted message.');
        const quoted = await tx.get(ref.collection('messages').doc(data.replyTo));
        if (!quoted.exists) throw fail(404, 'The quoted message is unavailable.');
        reply = { id: quoted.id, senderUid: quoted.get('senderUid'), text: messagePreview(quoted.data()).slice(0, 240) };
      }
      const sequence = (match.messageCount || 0) + 1;
      const message = { ...(reply ? { reply } : {}), text: data.text.trim(), senderUid: uid, sequence, createdAt: FieldValue.serverTimestamp() };
      tx.create(messageRef, message);
      const eventId = `${id}_${messageRef.id}`;
      if (pushEnabled) queueNotification(tx, db, { eventId, matchId: id, recipient: other, kind: 'message', now });
      tx.set(ref, { messageCount: sequence, receivedCounts: { ...(match.receivedCounts || {}), [other]: (match.receivedCounts?.[other] || 0) + 1 }, lastMessage: message }, { merge: true });
      return { sent: true, id: messageRef.id, sequence, ...(reply ? { reply } : {}), notificationEventIds: pushEnabled ? [eventId] : [] };
    }
    if (action === 'markConversationRead') {
      if (!integer(data.readThrough) || data.readThrough > (match.receivedCounts?.[uid] || 0)) throw fail(400, 'Choose a valid read position.');
      if (data.readThrough > (match.readCounts?.[uid] || 0)) {
        tx.set(ref, { readCounts: { ...(match.readCounts || {}), [uid]: data.readThrough } }, { merge: true });
      }
      return { read: true };
    }
    const plan = await tx.get(db.doc(`matches/${id}/datePlans/current`));
    if (plan.exists && ['proposed', 'confirmed'].includes(plan.get('state'))) tx.set(db.doc(`matches/${id}/datePlans/current`), { state: 'cancelled', cancellationReason: 'connection-ended', updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    if (action === 'blockConversation') tx.set(db.doc(`users/${uid}/blocks/${other}`), { createdAt: FieldValue.serverTimestamp() });
    tx.set(ref, { state: action === 'blockConversation' ? 'blocked' : 'unmatched', endedAt: FieldValue.serverTimestamp() }, { merge: true });
    return { ended: true };
  });
}

export const chatActions = [...actions];

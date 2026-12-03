import { createHash } from 'node:crypto';
import { REPORT_REASONS } from '../../../shared/safety-options.mjs';
import { profilesCompatible } from '../../../shared/dating-profile.mjs';

export const safetyActions = ['reportProfile', 'blockProfile', 'listBlockedProfiles', 'unblockProfile', 'listMyReportReceipts'];
export const connectionId = (a, b) => createHash('sha256').update([a, b].sort().join(':')).digest('hex').slice(0, 40);
const fail = (status, message) => Object.assign(new Error(message), { status });
const validUid = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value);
const timestamp = row => row.get('createdAt')?.toMillis?.() ?? null;
const pageSize = 20;

async function listBlockedProfiles({ data, uid, db, rate }) {
  if (data.cursor !== undefined && !validUid(data.cursor)) throw fail(400, 'Choose a valid page.');
  await rate('safety-read', 30, 60000);
  return db.runTransaction(async tx => {
    let query = db.collection(`users/${uid}/blocks`).orderBy('__name__');
    if (data.cursor !== undefined) query = query.startAfter(data.cursor);
    const [rows, viewer] = await Promise.all([tx.get(query.limit(pageSize + 1)), tx.get(db.doc(`datingProfiles/${uid}`))]);
    const blocks = await Promise.all(rows.docs.slice(0, pageSize).map(async row => {
      const target = row.id;
      const ref = connectionId(uid, target);
      const [profile, state, reverseBlock] = await Promise.all([
        tx.get(db.doc(`datingProfiles/${target}`)),
        tx.get(db.doc(`accountStates/${target}`)),
        tx.get(db.doc(`users/${target}/blocks/${uid}`)),
      ]);
      const discoverable = viewer.get('discoveryEnabled') === true && profile.get('discoveryEnabled') === true
        && profilesCompatible(viewer.data(), profile.data());
      const canIdentify = discoverable && !reverseBlock.exists && !['suspended', 'deleting', 'deleted'].includes(state.get('state'));
      return { targetUid: target, name: canIdentify ? profile.get('name') || null : null, reference: ref.slice(0, 8), blockedAt: timestamp(row) };
    }));
    return { blocks, nextCursor: rows.size > pageSize ? blocks.at(-1).targetUid : null };
  });
}

async function listMyReportReceipts({ uid, db, rate, now }) {
  await rate('safety-read', 30, 60000);
  return db.runTransaction(async tx => {
    const rows = await tx.get(db.collection('memberReports').where('reporterUid', '==', uid)
      .where('expiresAt', '>', now()).orderBy('expiresAt', 'desc').limit(pageSize));
    return { receipts: rows.docs.map(row => ({
      id: row.id, reason: row.get('reason'), status: row.get('status') === 'resolved' ? 'reviewed' : 'received',
      submittedAt: timestamp(row),
    })) };
  });
}

export async function handleSafety({ action, data, uid, db, FieldValue, rate, now = Date.now }) {
  if (action === 'listBlockedProfiles') return listBlockedProfiles({ data, uid, db, rate });
  if (action === 'listMyReportReceipts') return listMyReportReceipts({ uid, db, rate, now });
  const target = data.targetUid;
  if (!validUid(target) || target === uid) throw fail(400, 'Choose another member to report or block.');
  if (action === 'unblockProfile') {
    if (data.blockedAt !== null && !Number.isSafeInteger(data.blockedAt)) throw fail(400, 'Refresh your blocked list.');
    await rate('unblock', 60, 86400000);
    return db.runTransaction(async tx => {
      const ref = db.doc(`users/${uid}/blocks/${target}`);
      const block = await tx.get(ref);
      if (block.exists) {
        if (timestamp(block) !== data.blockedAt) throw fail(409, 'This block changed. Refresh and review it before unblocking.');
        tx.delete(ref);
      }
      return { unblocked: true };
    });
  }
  const reporting = action === 'reportProfile';
  const id = connectionId(uid, target);
  if (data.matchId !== undefined && data.matchId !== id) throw fail(400, 'Choose a valid conversation.');
  let reportRef;
  let details;
  if (reporting) {
    if (data.photoId !== undefined && (typeof data.photoId !== 'string' || !/^[a-f0-9]{32}$/.test(data.photoId))) throw fail(400, 'Choose a valid photo to report.');
    if (!REPORT_REASONS.some(reason => reason.value === data.reason)) throw fail(400, 'Choose a reason for your report.');
    if (typeof data.details !== 'string' || data.details.length > 1000) throw fail(400, 'Keep report details within 1,000 characters.');
    if (typeof data.block !== 'boolean') throw fail(400, 'Choose whether to also block this person.');
    if (typeof data.clientId !== 'string' || !/^[A-Za-z0-9_-]{12,80}$/.test(data.clientId)) throw fail(400, 'Choose a valid report identifier.');
    details = data.details.trim();
    reportRef = db.doc(`memberReports/${createHash('sha256').update(`${uid}:${data.clientId}`).digest('hex')}`);
  }
  await rate(reporting ? 'report' : 'block', reporting ? 10 : 60, 86400000);
  return db.runTransaction(async tx => {
    const matchRef = db.doc(`matches/${id}`);
    const [profile, match, existing] = await Promise.all([
      tx.get(db.doc(`datingProfiles/${target}`)), tx.get(matchRef),
      reporting ? tx.get(reportRef) : Promise.resolve(null),
    ]);
    const wasMatched = match.exists && match.get('memberUids')?.length === 2
      && match.get('memberUids').includes(uid) && match.get('memberUids').includes(target);
    // A former match can still be reported after unmatching, blocking or profile deletion.
    if (data.matchId && !wasMatched) throw fail(403, 'This conversation is unavailable.');
    if (existing?.exists) {
      if (existing.get('targetUid') !== target || existing.get('reason') !== data.reason
        || existing.get('details') !== details || existing.get('blocked') !== data.block || (existing.get('photoId') || null) !== (data.photoId || null)) throw fail(409, 'This report identifier has already been used.');
      return { reported: true, reportId: reportRef.id, blocked: existing.get('blocked') };
    }
    if (!profile.exists && !wasMatched) throw fail(404, 'This profile is no longer available.');
    const blocking = !reporting || data.block;
    const planRef = db.doc(`matches/${id}/datePlans/current`);
    const [album, hold, plan] = await Promise.all([
      reporting && data.photoId ? tx.get(db.doc(`photoProfiles/${target}`)) : null,
      reporting && data.photoId ? tx.get(db.doc(`photoHolds/${data.photoId}`)) : null,
      blocking && wasMatched ? tx.get(planRef) : null,
    ]);
    const photo = data.photoId ? album?.get('photos')?.find(item => item.id === data.photoId && item.status === 'active') : null;
    if (reporting && data.photoId && !photo) throw fail(404, 'This photo was removed. You can still report the profile.');
    if (reporting && data.photoId && !wasMatched) {
      const [self, targetBlock, selfBlock] = await Promise.all([tx.get(db.doc(`datingProfiles/${uid}`)), tx.get(db.doc(`users/${target}/blocks/${uid}`)), tx.get(db.doc(`users/${uid}/blocks/${target}`))]);
      const a = self.data(), b = profile.data();
      if (targetBlock.exists || selfBlock.exists || !a?.discoveryEnabled || !b?.discoveryEnabled || !a.lookingFor?.includes(b.gender) || !b.lookingFor?.includes(a.gender) || b.age < a.minAge || b.age > a.maxAge || a.age < b.minAge || a.age > b.maxAge) throw fail(403, 'This photo is no longer available to report. You can still report the profile.');
    }
    let evidence = [];
    if (reporting && wasMatched) {
      const messages = await tx.get(matchRef.collection('messages').orderBy('sequence', 'desc').limit(20));
      evidence = messages.docs.map(message => ({ id: message.id, text: message.get('text'), senderUid: message.get('senderUid'), sequence: message.get('sequence') }));
    }
    if (reporting) tx.create(reportRef, {
      reporterUid: uid, targetUid: target, matchId: wasMatched ? id : null,
      reason: data.reason, details, blocked: blocking, evidence, photoId: data.photoId || null,
      photo: photo ? { id: photo.id, path: photo.path, sha256: photo.sha256 } : null,
      status: 'open', expiresAt: now() + 30 * 86400000, createdAt: FieldValue.serverTimestamp(),
    });
    if (photo) tx.set(db.doc(`photoHolds/${photo.id}`), { photoId: photo.id, ownerUid: target, path: photo.path, retainUntil: Math.max(hold?.get('retainUntil') || 0, now() + 30 * 86400000) });
    if (blocking) {
      tx.set(db.doc(`users/${uid}/blocks/${target}`), { createdAt: FieldValue.serverTimestamp() });
      if (wasMatched && match.get('state') === 'active') tx.set(matchRef, { state: 'blocked', endedAt: FieldValue.serverTimestamp() }, { merge: true });
      if (plan?.exists && ['proposed', 'confirmed'].includes(plan.get('state'))) tx.set(planRef, { state: 'cancelled', cancellationReason: 'connection-ended', updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    }
    return { ...(reporting ? { reported: true, reportId: reportRef.id } : {}), blocked: blocking };
  });
}

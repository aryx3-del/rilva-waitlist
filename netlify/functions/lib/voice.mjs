import { createHash } from 'node:crypto';
import { member } from './chat.mjs';
import { queueNotification } from './notifications.mjs';
import { MAX_VOICE_BYTES, MAX_VOICE_SECONDS } from '../../../shared/chat-content.mjs';
const fail = (status, message) => Object.assign(new Error(message), { status });
export const voiceActions = ['sendVoiceMessage', 'getVoiceMessage'];
function boxes(bytes, start, end) {
  const rows = [];
  for (let offset = start; offset < end;) {
    if (offset + 8 > end) throw fail(400, 'The recording could not be read.');
    let length = bytes.readUInt32BE(offset), header = 8;
    if (length === 1) { if (offset + 16 > end) throw fail(400, 'Invalid recording.'); length = Number(bytes.readBigUInt64BE(offset + 8)); header = 16; }
    if (!length) length = end - offset;
    if (!Number.isSafeInteger(length) || length < header || offset + length > end || rows.length > 2048) throw fail(400, 'Invalid recording.');
    rows.push({ type: bytes.toString('ascii', offset + 4, offset + 8), start: offset + header, end: offset + length });
    offset += length;
  }
  return rows;
}
export function validateRecording(base64) {
  if (typeof base64 !== 'string' || base64.length > Math.ceil(MAX_VOICE_BYTES / 3) * 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) throw fail(400, 'Choose a voice note up to 30 seconds.');
  const bytes = Buffer.from(base64, 'base64');
  if (bytes.length < 64 || bytes.length > MAX_VOICE_BYTES || bytes.toString('base64') !== base64) throw fail(400, 'This recording is too large or invalid.');
  const top = boxes(bytes, 0, bytes.length), movie = top.find(box => box.type === 'moov');
  if (!movie || !top.some(box => box.type === 'ftyp') || !top.some(box => box.type === 'mdat')) throw fail(400, 'Record a voice note in the app.');
  const tracks = boxes(bytes, movie.start, movie.end).filter(box => box.type === 'trak');
  if (tracks.length !== 1) throw fail(400, 'Use an audio-only recording.');
  const media = boxes(bytes, tracks[0].start, tracks[0].end).find(box => box.type === 'mdia');
  if (!media) throw fail(400, 'Invalid recording.');
  const info = boxes(bytes, media.start, media.end), handler = info.find(box => box.type === 'hdlr'), timing = info.find(box => box.type === 'mdhd');
  if (!handler || handler.end - handler.start < 12 || bytes.toString('ascii', handler.start + 8, handler.start + 12) !== 'soun' || !timing) throw fail(400, 'Use an audio-only recording.');
  const version = bytes[timing.start];
  const required = version === 1 ? 32 : 20;
  if (![0, 1].includes(version) || timing.end - timing.start < required) throw fail(400, 'Invalid recording duration.');
  const scale = bytes.readUInt32BE(timing.start + (version === 1 ? 20 : 12));
  const ticks = version === 1 ? Number(bytes.readBigUInt64BE(timing.start + 24)) : bytes.readUInt32BE(timing.start + 16);
  const duration = ticks / scale;
  if (!Number.isFinite(duration) || duration < 0.25 || duration > MAX_VOICE_SECONDS + 0.5) throw fail(400, 'Record between a moment and 30 seconds.');
  return { base64, bytes: bytes.length, duration: Math.round(duration * 100) / 100, sha256: createHash('sha256').update(bytes).digest('hex') };
}
export async function handleVoice({ action, data, uid, db, FieldValue, rate, now = Date.now, pushEnabled }) {
  if (typeof data.matchId !== 'string' || !/^[a-f0-9]{40}$/.test(data.matchId)) throw fail(400, 'Choose a valid conversation.');
  await rate(action === 'sendVoiceMessage' ? 'voice-send' : 'voice-read', action === 'sendVoiceMessage' ? 30 : 90, 3600000);
  const recording = action === 'sendVoiceMessage' ? validateRecording(data.base64) : null;
  if (recording && (typeof data.clientId !== 'string' || !/^[A-Za-z0-9_-]{12,80}$/.test(data.clientId))) throw fail(400, 'Choose a valid recording identifier.');
  return db.runTransaction(async tx => {
    const { ref, match, other } = await member(tx, db, data.matchId, uid);
    if (action === 'getVoiceMessage') {
      if (typeof data.messageId !== 'string' || !/^[A-Za-z0-9_-]{1,210}$/.test(data.messageId)) throw fail(400, 'Choose a valid voice note.');
      const message = await tx.get(ref.collection('messages').doc(data.messageId));
      if (message.get('kind') !== 'voice') throw fail(404, 'This voice note is unavailable.');
      const audio = await tx.get(ref.collection('audio').doc(data.messageId));
      if (!audio.exists) throw fail(404, 'This voice note is unavailable.');
      return { base64: audio.get('base64'), mimeType: 'audio/mp4', duration: message.get('voice').duration };
    }
    const messageRef = ref.collection('messages').doc(`${uid}_${data.clientId}`);
    const prior = await tx.get(messageRef);
    if (prior.exists) {
      const audio = await tx.get(ref.collection('audio').doc(messageRef.id));
      if (prior.get('kind') !== 'voice' || audio.get('sha256') !== recording.sha256) throw fail(409, 'This recording identifier was already used.');
      return { sent: true, id: prior.id, sequence: prior.get('sequence'), voice: prior.get('voice') };
    }
    const sequence = (match.messageCount || 0) + 1, voice = { duration: recording.duration, bytes: recording.bytes };
    const message = { kind: 'voice', text: 'Voice note', voice, senderUid: uid, sequence, createdAt: FieldValue.serverTimestamp() };
    tx.create(ref.collection('audio').doc(messageRef.id), { base64: recording.base64, sha256: recording.sha256 });
    tx.create(messageRef, message);
    tx.set(ref, { messageCount: sequence, receivedCounts: { ...(match.receivedCounts || {}), [other]: (match.receivedCounts?.[other] || 0) + 1 }, lastMessage: message }, { merge: true });
    const eventId = `${data.matchId}_${messageRef.id}`;
    if (pushEnabled) queueNotification(tx, db, { eventId, matchId: data.matchId, recipient: other, kind: 'message', now });
    return { sent: true, id: messageRef.id, sequence, voice, notificationEventIds: pushEnabled ? [eventId] : [] };
  });
}

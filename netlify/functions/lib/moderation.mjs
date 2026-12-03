import { createPhotoStorage } from './photo-storage.mjs';
import { randomUUID, createHash } from 'node:crypto';
export const moderationActions = ['listModerationReports', 'getModerationReport', 'resolveModerationReport', 'getModerationPhoto'];
const fail = (status, message) => Object.assign(new Error(message), { status });
export async function handleModeration({ action, data, user, db, FieldValue, env = process.env, storageFactory = createPhotoStorage, now = Date.now }) {
  const role = await db.doc(`staffRoles/${user.uid}`).get();
  if (!user.email_verified || role.get('moderator') !== true || role.get('disabled') === true) throw fail(403, 'Staff access is required.');
  if (!Number.isFinite(user.auth_time) || now() / 1000 - user.auth_time > 900 || user.auth_time > now() / 1000 + 60) throw fail(401, 'Sign in again to access moderation.');
  const audit = (tx, report, decision) => tx.create(db.doc(`moderationAudit/${randomUUID()}`), { actorUid: user.uid, reportId: report, action: decision, at: FieldValue.serverTimestamp(), expiresAt: now() + 90 * 86400000 });
  if (action === 'listModerationReports') {
    if (!['open', 'resolved'].includes(data.status || 'open')) throw fail(400, 'Choose a valid queue.');
    const rows = await db.collection('memberReports').where('status', '==', data.status || 'open').limit(50).get();
    const sorted = [...rows.docs].sort((a, b) => Number(['child-safety','underage'].includes(b.get('reason'))) - Number(['child-safety','underage'].includes(a.get('reason'))));
    return { reports: sorted.map(row => ({ id: row.id, reason: row.get('reason'), status: row.get('status'), version: row.get('version') || 0, hasPhoto: !!row.get('photo'), createdAt: row.get('createdAt')?.toDate?.().toISOString() || null })), hasMore: rows.size === 50 };
  }
  if (typeof data.reportId !== 'string' || !/^[a-f0-9]{64}$/.test(data.reportId)) throw fail(400, 'Choose a valid report.');
  const ref = db.doc(`memberReports/${data.reportId}`);
  const result = await db.runTransaction(async tx => {
    const [report, currentRole] = await Promise.all([tx.get(ref), tx.get(db.doc(`staffRoles/${user.uid}`))]);
    if (currentRole.get('moderator') !== true || currentRole.get('disabled') === true) throw fail(403, 'Staff access is required.');
    if (!report.exists) throw fail(404, 'This report is unavailable.');
    if (action === 'getModerationPhoto') {
      const photo = report.get('photo'), hold = photo ? await tx.get(db.doc(`photoHolds/${photo.id}`)) : null;
      if (!photo || hold.get('path') !== photo.path || hold.get('retainUntil') <= now()) throw fail(404, 'This photo is no longer retained for review.');
      audit(tx, ref.id, 'view-photo'); return { photo };
    }
    if (action === 'getModerationReport') {
      audit(tx, ref.id, 'view-evidence');
      return { report: { id: ref.id, targetUid: report.get('targetUid'), reason: report.get('reason'), details: report.get('details'), evidence: report.get('evidence') || [], photoId: report.get('photoId') || null, status: report.get('status'), version: report.get('version') || 0, decision: report.get('decision') || null } };
    }
    if (!['dismiss', 'suspend', 'remove-photo'].includes(data.decision) || typeof data.note !== 'string' || data.note.trim().length < 5 || data.note.length > 1000) throw fail(400, 'Choose a decision and add a review note of 5–1,000 characters.');
    if (report.get('status') !== 'open' || data.version !== (report.get('version') || 0)) throw fail(409, 'This report changed. Refresh before reviewing.');
    const target = report.get('targetUid'), stateRef = db.doc(`accountStates/${target}`), profileRef = db.doc(`datingProfiles/${target}`), albumRef = db.doc(`photoProfiles/${target}`);
    const [state, profile, album] = await Promise.all([tx.get(stateRef), tx.get(profileRef), tx.get(albumRef)]);
    const photo = album.get('photos')?.find(p => p.id === report.get('photoId'));
    if (data.decision === 'remove-photo' && !report.get('photoId')) throw fail(400, 'This report has no photo.');
    if (data.decision === 'suspend' && !['deleting', 'deleted'].includes(state.get('state'))) {
      tx.set(stateRef, { state: 'suspended', updatedAt: FieldValue.serverTimestamp() }, { merge: true });
      if (profile.exists) tx.set(profileRef, { discoveryEnabled: false, nearbyEnabled: false }, { merge: true });
    }
    if (data.decision === 'remove-photo' && photo) {
      tx.set(albumRef, { photos: album.get('photos').filter(p => p.id !== photo.id), version: (album.get('version') || 0) + 1 }, { merge: true });
      tx.set(db.doc(`photoCleanup/${photo.id}_${photo.attempt}`), { path: photo.path, photoId: photo.id, retryAt: 0, createdAt: FieldValue.serverTimestamp() });
    }
    tx.set(ref, { status: 'resolved', decision: data.decision, reviewNote: data.note.trim(), reviewerUid: user.uid, resolvedAt: FieldValue.serverTimestamp(), version: (report.get('version') || 0) + 1 }, { merge: true });
    audit(tx, ref.id, data.decision);
    return { resolved: true };
  });
  if (action !== 'getModerationPhoto') return result;
  const bytes = await storageFactory(env).get(result.photo.path);
  // Never return blob paths or public URLs to the review client.
  if (createHash('sha256').update(bytes).digest('hex') !== result.photo.sha256) throw fail(503, 'This photo is unavailable.');
  const [still, retained, hold] = await Promise.all([db.doc(`staffRoles/${user.uid}`).get(), db.doc(`memberReports/${data.reportId}`).get(), db.doc(`photoHolds/${result.photo.id}`).get()]);
  if (!retained.exists || hold.get('path') !== result.photo.path || hold.get('retainUntil') <= now()) throw fail(404, 'This photo is no longer retained for review.');
  if (still.get('moderator') !== true || still.get('disabled') === true) throw fail(403, 'Staff access is required.');
  return { image: `data:image/jpeg;base64,${bytes.toString('base64')}` };
}

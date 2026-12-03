import { randomUUID } from 'node:crypto';
export const deletionActions = ['requestAccountDeletion'];
const fail = (status, message) => Object.assign(new Error(message), { status });
export async function requestAccountDeletion({ user, data, db, FieldValue, now = Date.now }) {
  if (data.confirmation !== 'DELETE') throw fail(400, 'Type DELETE to confirm permanent account deletion.');
  if (!Number.isFinite(user.auth_time) || now() / 1000 - user.auth_time > 300 || user.auth_time > now() / 1000 + 60) throw fail(401, 'Sign in again before deleting your account.');
  const uid = user.uid, stateRef = db.doc(`accountStates/${uid}`), jobRef = db.doc(`accountDeletions/${uid}`), profileRef = db.doc(`datingProfiles/${uid}`), albumRef = db.doc(`photoProfiles/${uid}`);
  return db.runTransaction(async tx => {
    const [state, prior, profile, album] = await Promise.all([tx.get(stateRef), tx.get(jobRef), tx.get(profileRef), tx.get(albumRef)]);
    if (['deleting', 'deleted'].includes(state.get('state'))) return { accepted: true, status: prior.get('state') || 'pending' };
    tx.set(stateRef, { state: 'deleting', requestedAt: FieldValue.serverTimestamp() });
    tx.set(jobRef, { uid, state: 'pending', phase: 0, requestedAt: now(), retryAt: 0, attempts: 0 });
    if (profile.exists) tx.set(profileRef, { discoveryEnabled: false, nearbyEnabled: false }, { merge: true });
    for (const photo of album.get('photos') || []) tx.set(db.doc(`photoCleanup/${photo.id}_${photo.attempt}`), { path: photo.path, photoId: photo.id, retryAt: 0, createdAt: FieldValue.serverTimestamp() });
    if (album.exists) tx.set(albumRef, { photos: [], pending: [], version: (album.get('version') || 0) + 1 }, { merge: true });
    return { accepted: true, status: 'pending' };
  });
}
// Firestore does not cascade deletes. Bounded traversal includes missing parents.
export async function pruneTree(db, ref, budget = { left: 50 }) {
  for (const col of await ref.listCollections()) {
    const rows = await col.limit(Math.max(1, budget.left)).get();
    for (const row of rows.docs) { if (!budget.left || !await pruneTree(db, row.ref, budget)) return false; }
    if ((await col.limit(1).get()).size) return false;
  }
  if (!budget.left) return false;
  await ref.delete(); budget.left--; return true;
}
export async function processAccountDeletions({ db, auth, FieldValue, now = Date.now }) {
  const rows = await db.collection('accountDeletions').where('retryAt', '<=', now()).orderBy('retryAt', 'asc').limit(10).get();
  for (const row of rows.docs) {
    if (row.get('retryAt') > now()) continue;
    const job = await db.runTransaction(async tx => {
      const current = await tx.get(row.ref);
      if (current.get('state') !== 'pending' || current.get('retryAt') > now()) return null;
      const leaseId = randomUUID();
      tx.set(row.ref, { retryAt: now() + 120000, leaseId }, { merge: true }); return { ...current.data(), leaseId };
    });
    if (!job) continue;
    const uid = row.id;
    const updateJob = patch => db.runTransaction(async tx => {
      const current = await tx.get(row.ref);
      if (current.get('state') === 'pending' && current.get('leaseId') === job.leaseId) tx.set(row.ref, patch, { merge: true });
    });
    try {
      const queries = [['pushDevices', 'uid'], ['pushReceipts', 'uid'], ['notificationEvents', 'recipient'], ['photoUploads', 'uid'], ['clearChecks', 'uid'], ['clearRequests', 'targetUid'], ['clearRequests', 'requesterUid'], ['clearRaw', 'uid'], ['clearAudit', 'uid'], ['clearReviewQueue', 'uid'], ['safetyReports', 'reporterUid'], ['safetyReports', 'targetUid']];
      const trees = [`users/${uid}`, `datingLikes/${uid}`, `datingProfiles/${uid}`, `photoProfiles/${uid}`, `clearPrivate/${uid}`, `safetyRate/${uid}`];
      const phase = job.phase || 0; let done = true;
      if (phase === 0) {
        try { await auth.updateUser(uid, { disabled: true }); await auth.revokeRefreshTokens(uid); } catch (error) { if (error.code !== 'auth/user-not-found') throw error; }
      } else if (phase === 1) {
        const matches = await db.collection('matches').where('memberUids', 'array-contains', uid).limit(1).get();
        if (matches.size) { await matches.docs[0].ref.set({ state: 'account-deleted', lastMessage: null }, { merge: true }); await pruneTree(db, matches.docs[0].ref); done = false; }
      } else if (phase <= 1 + queries.length) {
        const [collection, field] = queries[phase - 2];
        const docs = await db.collection(collection).where(field, '==', uid).limit(30).get();
        for (const doc of docs.docs) {
          if (collection === 'photoUploads' && doc.get('path')) await db.doc(`photoCleanup/${doc.id}`).set({ path: doc.get('path'), photoId: doc.get('id'), retryAt: 0, createdAt: FieldValue.serverTimestamp() });
          await doc.ref.delete();
        }
        done = docs.size === 0;
      } else if (phase <= 1 + queries.length + trees.length) {
        done = await pruneTree(db, db.doc(trees[phase - 2 - queries.length]));
      } else if (phase === 2 + queries.length + trees.length) {
        // Report evidence expires globally after 30 days, including legacy reports.
      } else if (phase === 3 + queries.length + trees.length) {
        const counters = await db.collection('featureRate').where('uid', '==', uid).limit(40).get();
        for (const doc of counters.docs) await doc.ref.delete(); done = counters.size === 0;
        // Old counters lacked an owner field. Delete only exact known keys,
        // never a UID prefix that could also match another member's UID.
        for (const key of ['profile-read','profile','profile-settings','discover','pass','like','chemistry','matches','reflection-write','reflection-read','learning','nearby','chat-inbox','chat-send','chat-read','photo-meta-read','photo-edit','photo-upload','photo-image-read','plan-read','plan-write','report','block','push-settings','ai-daily']) await db.doc(`featureRate/${uid}_${key}`).delete();
      } else if (phase === 4 + queries.length + trees.length || phase === 5 + queries.length + trees.length) {
        // Append phases so an in-flight deletion keeps its existing phase numbers.
        const field = phase === 4 + queries.length + trees.length ? 'ownerUid' : 'senderUid';
        const contexts = await db.collection('profilePromptSignals').where(field, '==', uid).limit(30).get();
        for (const context of contexts.docs) await context.ref.delete();
        done = contexts.size === 0;
      } else {
        try { await auth.deleteUser(uid); } catch (error) { if (error.code !== 'auth/user-not-found') throw error; }
        await db.doc(`accountStates/${uid}`).set({ state: 'deleted', expiresAt: now() + 30 * 86400000 });
        await updateJob({ state: 'complete', phase, completedAt: now(), expiresAt: now() + 30 * 86400000, retryAt: Number.MAX_SAFE_INTEGER }); return { completed: true };
      }
      await updateJob({ phase: phase + (done ? 1 : 0), retryAt: 0 }); return { progressed: true };
    } catch (error) {
      await updateJob({ attempts: (job.attempts || 0) + 1, retryAt: now() + 300000, lastError: String(error.code || 'cleanup-unavailable').slice(0, 80) }); console.warn('Account cleanup will retry:', String(error.code || 'cleanup-unavailable').slice(0, 80));
    }
  }
  return { idle: true };
}
export async function expireSafetyRecords({ db, now = Date.now }) {
  const legacy = await db.collection('memberReports').where('createdAt', '<=', new Date(now() - 30 * 86400000)).limit(30).get();
  for (const row of legacy.docs) await row.ref.delete();
  for (const collection of ['memberReports', 'moderationAudit', 'accountDeletions', 'accountStates']) {
    const rows = await db.collection(collection).where('expiresAt', '<=', now()).limit(30).get();
    for (const row of rows.docs) await row.ref.delete();
  }
}

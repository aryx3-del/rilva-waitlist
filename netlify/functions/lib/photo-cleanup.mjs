export async function processPhotoCleanup({ db, storage, FieldValue, now = Date.now }) {
  const deadline = Date.now() + 25000;
  const expired = await db.collection('photoUploads').where('state', '==', 'processing').limit(10).get();
  for (const row of expired.docs) {
    if (Date.now() > deadline) break;
    const ref = db.doc(`photoUploads/${row.id}`);
    await db.runTransaction(async tx => {
      const job = await tx.get(ref); if (job.get('state') !== 'processing' || job.get('leaseUntil') > now()) return;
      const ownerRef = db.doc(`photoProfiles/${job.get('uid')}`), album = await tx.get(ownerRef);
      if (album.get('photos')?.some(photo => photo.path === job.get('path'))) { tx.set(ref, { state: 'ready', leaseUntil: 0 }, { merge: true }); return; }
      tx.set(ownerRef, { pending: (album.get('pending') || []).filter(item => item.attempt !== job.get('attempt')) }, { merge: true });
      tx.set(ref, { state: 'failed', leaseUntil: 0 }, { merge: true });
      tx.set(db.doc(`photoCleanup/${job.get('id')}_${job.get('attempt')}`), { path: job.get('path'), photoId: job.get('id'), retryAt: 0, createdAt: FieldValue.serverTimestamp() });
    });
  }
  const rows = await db.collection('photoCleanup').where('retryAt', '<=', now()).limit(10).get();
  let removed = 0;
  for (const row of rows.docs) {
    if (Date.now() > deadline) break;
    const ref = db.doc(`photoCleanup/${row.id}`);
    const claim = await db.runTransaction(async tx => {
      const job = await tx.get(ref); if (!job.exists || (job.get('leaseUntil') || 0) > now()) return null;
      const [hold, album] = await Promise.all([tx.get(db.doc(`photoHolds/${job.get('photoId')}`)), tx.get(db.doc(`photoProfiles/${job.get('path').split('/')[0]}`))]);
      if (album.get('photos')?.some(photo => photo.path === job.get('path'))) { tx.delete(ref); return null; }
      if (hold.get('path') === job.get('path') && hold.get('retainUntil') > now()) { tx.set(ref, { retryAt: hold.get('retainUntil'), leaseUntil: 0 }, { merge: true }); return null; }
      const leaseUntil = now() + 60000;
      tx.set(ref, { leaseUntil, attempts: (job.get('attempts') || 0) + 1 }, { merge: true });
      return { path: job.get('path'), photoId: job.get('photoId'), leaseUntil };
    });
    if (!claim) continue;
    try {
      await storage.remove(claim.path);
      await db.runTransaction(async tx => {
        const [job, hold] = await Promise.all([tx.get(ref), tx.get(db.doc(`photoHolds/${claim.photoId}`))]);
        if (job.get('leaseUntil') === claim.leaseUntil) tx.delete(ref);
        if (hold.get('path') === claim.path && hold.get('retainUntil') <= now()) tx.delete(db.doc(`photoHolds/${claim.photoId}`));
      });
      removed++;
    } catch {
      await db.runTransaction(async tx => {
        const job = await tx.get(ref);
        if (job.exists && job.get('leaseUntil') === claim.leaseUntil) tx.set(ref, { leaseUntil: 0, retryAt: now() + Math.min(3600000, 60000 * 2 ** Math.min(job.get('attempts') || 1, 6)) }, { merge: true });
      });
    }
  }
  const oldJobs = await db.collection('photoUploads').orderBy('createdAt', 'asc').limit(20).get();
  for (const row of oldJobs.docs) {
    if (Date.now() > deadline) break;
    if (row.get('state') === 'processing' || !row.get('createdAt')?.toMillis || row.get('createdAt').toMillis() > now() - 30 * 86400000) continue;
    await db.runTransaction(async tx => { const ref = db.doc(`photoUploads/${row.id}`), job = await tx.get(ref); if (job.exists && job.get('state') !== 'processing' && job.get('createdAt')?.toMillis?.() <= now() - 30 * 86400000) tx.delete(ref); });
  }
  return { removed };
}

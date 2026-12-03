import { checkAccount } from './account-access.mjs';
import { createHash, randomBytes } from 'node:crypto';
import { profilesCompatible } from '../../../shared/dating-profile.mjs';
import { connectionId } from './safety.mjs';
import { MAX_PHOTO_BYTES } from './photo-storage.mjs';

export const photoActions = ['getMyPhotos', 'getProfilePhotos', 'reorderPhotos', 'deletePhoto'];
export const PHOTO_ENDPOINT = 'https://rilva.date/.netlify/functions/rilva-photos';
export const MAX_UPLOAD_BYTES = 2 * 1024 * 1024;
const LEASE_MS = 10 * 60000;
const fail = (status, message) => Object.assign(new Error(message), { status });
const uidValid = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value);
const idValid = value => typeof value === 'string' && /^[a-f0-9]{32}$/.test(value);
const descriptor = (owner, photo) => ({ id: photo.id, width: photo.width, height: photo.height, status: photo.status, url: `${PHOTO_ENDPOINT}?ownerUid=${encodeURIComponent(owner)}&photoId=${photo.id}` });
const list = album => Array.isArray(album?.photos) ? album.photos : [];
export const photoCards = album => list(album).filter(photo => photo.status === 'active').map(({ id, width, height }) => ({ id, width, height }));

export async function sanitizePhoto(bytes) {
  let sharp;
  try { ({ default: sharp } = await import('sharp')); }
  catch { throw fail(503, 'Image processing is temporarily unavailable. Please try again later.'); }
  try {
    const jpeg = bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
    const png = bytes.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]));
    const webp = bytes.subarray(0, 4).toString() === 'RIFF' && bytes.subarray(8, 12).toString() === 'WEBP';
    if (!jpeg && !png && !webp) throw new Error('unsupported file signature');
    const input = sharp(bytes, { limitInputPixels: 20000000, failOn: 'warning', animated: false });
    const metadata = await input.metadata();
    if (!['jpeg', 'png', 'webp'].includes(metadata.format) || (metadata.pages || 1) !== 1 || !metadata.width || !metadata.height || metadata.width < 100 || metadata.height < 100) throw new Error('invalid image');
    // Re-encoding without keepMetadata strips EXIF/GPS, comments and profiles.
    let { data, info } = await input.rotate().resize(1280, 1280, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 80, progressive: true }).toBuffer({ resolveWithObject: true });
    if (data.length > MAX_PHOTO_BYTES) ({ data, info } = await sharp(data, { limitInputPixels: 20000000 }).resize(960, 960, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 70, progressive: true }).toBuffer({ resolveWithObject: true }));
    if (data.length > MAX_PHOTO_BYTES) throw new Error('image too large');
    return { bytes: data, width: info.width, height: info.height };
  } catch { throw fail(400, 'Choose a still JPEG, PNG or WebP image, at least 100 pixels on each side. Try a smaller photo if needed.'); }
}

async function visibleAlbum(tx, db, uid, owner) {
  if (uidValid(owner)) { await checkAccount(db, uid, tx); await checkAccount(db, owner, tx); }
  if (!uidValid(owner)) throw fail(400, 'Choose a valid profile.');
  const album = await tx.get(db.doc(`photoProfiles/${owner}`));
  if (uid === owner) return album.data() || { photos: [], version: 0 };
  const [viewer, target, match, a, b] = await Promise.all([
    tx.get(db.doc(`datingProfiles/${uid}`)), tx.get(db.doc(`datingProfiles/${owner}`)),
    tx.get(db.doc(`matches/${connectionId(uid, owner)}`)),
    tx.get(db.doc(`users/${uid}/blocks/${owner}`)), tx.get(db.doc(`users/${owner}/blocks/${uid}`)),
  ]);
  const matched = match.exists && match.get('state') === 'active' && match.get('memberUids')?.length === 2 && match.get('memberUids').includes(uid) && match.get('memberUids').includes(owner);
  const discoverable = viewer.get('discoveryEnabled') === true && target.get('discoveryEnabled') === true && profilesCompatible(viewer.data(), target.data());
  if (a.exists || b.exists || (match.exists && !matched) || (!matched && !discoverable)) throw fail(403, 'These photos are no longer available.');
  return album.data() || { photos: [], version: 0 };
}

export async function authorizePhoto({ db, uid, owner, photoId }) {
  if (!idValid(photoId)) throw fail(400, 'Choose a valid photo.');
  return db.runTransaction(async tx => {
    const album = await visibleAlbum(tx, db, uid, owner);
    const photo = list(album).find(item => item.id === photoId && item.status === 'active');
    if (!photo) throw fail(404, 'This photo has been removed.');
    return photo;
  });
}

export async function handlePhotos({ action, data, uid, db, FieldValue, rate }) {
  await rate(action === 'getMyPhotos' || action === 'getProfilePhotos' ? 'photo-meta-read' : 'photo-edit', action === 'getMyPhotos' || action === 'getProfilePhotos' ? 120 : 30, 60000);
  return db.runTransaction(async tx => {
    if (action === 'getMyPhotos' || action === 'getProfilePhotos') {
      const owner = action === 'getMyPhotos' ? uid : data.targetUid;
      const album = await visibleAlbum(tx, db, uid, owner);
      return { photos: list(album).filter(photo => photo.status === 'active').map(photo => descriptor(owner, photo)), ...(owner === uid ? { version: album.version || 0 } : {}) };
    }
    const ref = db.doc(`photoProfiles/${uid}`), snap = await tx.get(ref), album = snap.data() || { photos: [], version: 0 }, photos = list(album);
    if (!Number.isSafeInteger(data.version) || data.version !== (album.version || 0)) throw fail(409, 'Your photos changed. Refresh before editing.');
    if (action === 'reorderPhotos') {
      if (!Array.isArray(data.photoIds) || data.photoIds.length !== photos.length || new Set(data.photoIds).size !== photos.length || data.photoIds.some(id => !photos.some(photo => photo.id === id))) throw fail(400, 'Choose the order of your existing photos.');
      const ordered = data.photoIds.map(id => photos.find(photo => photo.id === id));
      tx.set(ref, { ...album, ...(photoCards(album)[0]?.id !== photoCards({ photos: ordered })[0]?.id ? { verification: null } : {}), photos: ordered, version: (album.version || 0) + 1, updatedAt: FieldValue.serverTimestamp() });
      return { photos: ordered.map(photo => descriptor(uid, photo)), version: (album.version || 0) + 1 };
    }
    if (!idValid(data.photoId)) throw fail(400, 'Choose a valid photo.');
    const photo = photos.find(item => item.id === data.photoId);
    if (!photo) throw fail(404, 'This photo has already been removed.');
    const remaining = photos.filter(item => item.id !== photo.id);
    // Access is removed atomically; a worker retries physical deletion and respects report holds.
    tx.set(ref, { ...album, ...(photoCards(album)[0]?.id !== photoCards({ photos: remaining })[0]?.id ? { verification: null } : {}), photos: remaining, version: (album.version || 0) + 1, updatedAt: FieldValue.serverTimestamp() });
    tx.set(db.doc(`photoCleanup/${photo.id}_${photo.attempt}`), { path: photo.path, photoId: photo.id, retryAt: 0, createdAt: FieldValue.serverTimestamp() });
    return { photos: remaining.map(item => descriptor(uid, item)), version: (album.version || 0) + 1, removed: true };
  });
}

export async function uploadPhoto({ data, uid, db, FieldValue, rate, storage, processImage = sanitizePhoto, now = Date.now }) {
  if (typeof data.clientId !== 'string' || !/^[A-Za-z0-9_-]{12,80}$/.test(data.clientId)) throw fail(400, 'Choose a valid upload identifier.');
  if (typeof data.base64 !== 'string' || data.base64.length > Math.ceil(MAX_UPLOAD_BYTES / 3) * 4 || data.base64.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(data.base64)) throw fail(400, 'Choose an image under 2 MB after resizing.');
  const original = Buffer.from(data.base64, 'base64');
  if (original.length < 32 || original.length > MAX_UPLOAD_BYTES || original.toString('base64') !== data.base64) throw fail(400, 'This image upload is invalid.');
  await rate('photo-upload', 12, 3600000);
  const id = createHash('sha256').update(`${uid}:${data.clientId}`).digest('hex').slice(0, 32), digest = createHash('sha256').update(original).digest('hex');
  const attempt = randomBytes(16).toString('hex'), path = `${uid}/${id}-${attempt}.jpg`, ref = db.doc(`photoProfiles/${uid}`), job = db.doc(`photoUploads/${uid}_${id}`);
  const ready = await db.runTransaction(async tx => {
    const [albumSnap, previous] = await Promise.all([tx.get(ref), tx.get(job)]), album = albumSnap.data() || { photos: [], version: 0 };
    const alreadySaved = list(album).find(photo => photo.id === id);
    if (alreadySaved) {
      if (alreadySaved.digest !== digest) throw fail(409, 'This upload identifier has already been used.');
      return descriptor(uid, alreadySaved);
    }
    if (previous.exists && previous.get('digest') !== digest) throw fail(409, 'This upload identifier has already been used.');
    if (previous.get('state') === 'ready') {
      const photo = list(album).find(item => item.id === id); if (!photo) throw fail(409, 'This uploaded photo was removed. Choose it again to upload a new copy.');
      return descriptor(uid, photo);
    }
    if (previous.get('state') === 'processing' && previous.get('leaseUntil') > now()) throw fail(409, 'This upload is still processing. Wait a moment, then refresh your photos.');
    const pending = (album.pending || []).filter(item => item.expiresAt > now() && item.id !== id);
    if (list(album).length + pending.length >= 6) throw fail(409, 'You can have up to six profile photos. Remove one or wait for an upload to finish.');
    if (previous.get('state') === 'processing' && previous.get('path')) tx.set(db.doc(`photoCleanup/${id}_${previous.get('attempt')}`), { path: previous.get('path'), photoId: id, retryAt: 0, createdAt: FieldValue.serverTimestamp() });
    tx.set(ref, { ...album, pending: [...pending, { id, attempt, expiresAt: now() + LEASE_MS }] });
    tx.set(job, { uid, id, attempt, path, digest, state: 'processing', leaseUntil: now() + LEASE_MS, createdAt: FieldValue.serverTimestamp() });
    return null;
  });
  if (ready) return { photo: ready };
  try {
    const processed = await processImage(original);
    if (!Buffer.isBuffer(processed.bytes) || !processed.bytes.length || processed.bytes.length > MAX_PHOTO_BYTES) throw fail(400, 'This processed image is too large.');
    await storage.put(path, processed.bytes);
    const photo = { id, attempt, path, digest, sha256: createHash('sha256').update(processed.bytes).digest('hex'), width: processed.width, height: processed.height, bytes: processed.bytes.length, status: 'active', createdAt: now() };
    await db.runTransaction(async tx => {
      const [albumSnap, currentJob] = await Promise.all([tx.get(ref), tx.get(job)]), album = albumSnap.data();
      if (currentJob.get('attempt') !== attempt || currentJob.get('state') !== 'processing') throw fail(409, 'This upload expired. Please try again.');
      tx.set(ref, { ...album, photos: [...list(album), photo], pending: (album.pending || []).filter(item => item.attempt !== attempt), version: (album.version || 0) + 1, updatedAt: FieldValue.serverTimestamp() });
      tx.set(job, { state: 'ready', leaseUntil: 0 }, { merge: true });
    });
    return { photo: descriptor(uid, photo) };
  } catch (error) {
    const reconciled = await db.runTransaction(async tx => {
      const [albumSnap, currentJob] = await Promise.all([tx.get(ref), tx.get(job)]), album = albumSnap.data() || {};
      const committed = list(album).find(photo => photo.path === path);
      if (currentJob.get('state') === 'ready' && committed) return descriptor(uid, committed);
      if (currentJob.get('attempt') === attempt && currentJob.get('state') === 'processing') {
        tx.set(ref, { ...album, pending: (album.pending || []).filter(item => item.attempt !== attempt) });
        tx.set(job, { state: 'failed', leaseUntil: 0 }, { merge: true });
      }
      tx.set(db.doc(`photoCleanup/${id}_${attempt}`), { path, photoId: id, retryAt: 0, createdAt: FieldValue.serverTimestamp() });
      return null;
    });
    if (reconciled) return { photo: reconciled };
    throw error;
  }
}

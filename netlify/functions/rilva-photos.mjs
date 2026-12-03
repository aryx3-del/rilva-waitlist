import { monitorTraffic } from './lib/traffic-monitor.mjs';
import { accountDatabase, checkAccount } from './lib/account-access.mjs';
import { createFirebase } from './rilva-api.mjs';
import { readApiPayload } from './lib/request.mjs';
import { uploadPhoto, authorizePhoto } from './lib/photos.mjs';
import { createPhotoStorage } from './lib/photo-storage.mjs';
import { createHash } from 'node:crypto';

const displaySizes = new Map([['card', 800], ['avatar', 160]]);

export function createPhotoHandler({ env = process.env, firebaseFactory = createFirebase, storageFactory = createPhotoStorage, processImage, now = Date.now } = {}) {
  const origins = new Set((env.RILVA_ALLOWED_ORIGINS || 'https://rilva-date.web.app,https://rilva-date.firebaseapp.com,https://rilva.date,http://localhost:800,http://localhost:8000,http://localhost:8888').split(',').map(value => value.trim()));
  if (env.URL) origins.add(env.URL);
  return async request => {
    const origin = request.headers.get('origin');
    const headers = { 'cache-control': 'private, no-store, max-age=0', 'x-content-type-options': 'nosniff', vary: 'Origin, Authorization', ...(origin && origins.has(origin) ? { 'access-control-allow-origin': origin } : {}) };
    const json = (status, value) => new Response(JSON.stringify(value), { status, headers: { ...headers, 'content-type': 'application/json' } });
    if (origin && !origins.has(origin)) return json(403, { error: { message: 'This app origin is not allowed.' } });
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: { ...headers, 'access-control-allow-methods': 'GET, POST, OPTIONS', 'access-control-allow-headers': 'authorization, content-type' } });
    if (!['GET', 'POST'].includes(request.method)) return json(405, { error: { message: 'Use GET or POST.' } });
    const token = request.headers.get('authorization')?.match(/^Bearer ([^\s]+)$/)?.[1];
    if (!token || token.length > 4096) return json(401, { error: { message: 'Sign in to use profile photos.' } });
    try {
      const { auth, db: rawDb, Timestamp, FieldValue } = await firebaseFactory(env);
      const user = await auth.verifyIdToken(token, true);
      if (!user.email_verified) return json(403, { error: { message: 'Verify your email before using photos.' } });
      await checkAccount(rawDb, user.uid);
      const db = accountDatabase(rawDb, user.uid);
      const rate = async (key, limit, windowMs) => {
        const ref = db.doc(`featureRate/${user.uid}_${key}`);
        await db.runTransaction(async tx => {
          const previous = await tx.get(ref), start = previous.get('windowStart')?.toMillis?.() || 0, time = now();
          const count = time - start < windowMs ? (previous.get('count') || 0) : 0;
          if (count >= limit) throw Object.assign(new Error('Please wait before trying more photos.'), { status: 429, retryAfter: Math.max(1, Math.ceil((start + windowMs - time) / 1000)) });
          tx.set(ref, { uid: user.uid, count: count + 1, windowStart: Timestamp.fromMillis(count ? start : time) });
        });
      };
      const storage = storageFactory(env);
      if (request.method === 'POST') {
        const body = await readApiPayload(request, 3 * 1024 * 1024);
        return json(200, { data: await uploadPhoto({ data: body.data || {}, uid: user.uid, db, FieldValue, rate, storage, processImage, now }) });
      }
      const query = new URL(request.url).searchParams, owner = query.get('ownerUid'), photoId = query.get('photoId');
      const size = query.get('size') ?? 'full';
      const maxEdge = displaySizes.get(size);
      if (size !== 'full' && !maxEdge) return json(400, { error: { message: 'Choose a valid photo size.' } });
      await rate('photo-image-read', 240, 60000);
      const photo = await authorizePhoto({ db, uid: user.uid, owner, photoId });
      const bytes = await storage.get(photo.path);
      const digest = createHash('sha256').update(bytes).digest('hex');
      let image = bytes;
      if (digest === photo.sha256 && maxEdge && !(photo.width <= maxEdge && photo.height <= maxEdge)) {
        const { default: sharp } = await import('sharp');
        image = await sharp(bytes, { limitInputPixels: 20_000_000 })
          .resize(maxEdge, maxEdge, { fit: 'inside', withoutEnlargement: true })
          .jpeg({ quality: 76, progressive: true }).toBuffer();
      }
      // Recheck access after storage and any resize work, just before sending pixels.
      const stillVisible = await authorizePhoto({ db, uid: user.uid, owner, photoId });
      if (stillVisible.path !== photo.path) return json(404, { error: { message: 'This photo changed. Refresh the profile.' } });
      if (digest !== stillVisible.sha256) throw Object.assign(new Error('Photo integrity check failed'), { status: 503 });
      return new Response(image, { headers: { ...headers, 'content-type': 'image/jpeg', 'content-disposition': 'inline; filename="profile.jpg"', 'content-length': String(image.length) } });
    } catch (error) {
      const authError = ['auth/id-token-expired','auth/id-token-revoked','auth/invalid-id-token','auth/argument-error','auth/user-disabled','auth/user-not-found'].includes(error.code);
      const status = authError ? 401 : error.status || 500;
      if (status >= 500) console.error('Photo request failed:', JSON.stringify({ code: error.code || status }));
      const response = json(status, { error: { message: authError ? 'Your session is no longer valid. Sign in again.' : status >= 500 ? 'Photos are temporarily unavailable. Please try again later.' : error.message } });
      if (status === 429) response.headers.set('retry-after', String(error.retryAfter || 60));
      return response;
    }
  };
}
export default monitorTraffic('photos', createPhotoHandler());

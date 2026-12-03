import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import sharp from 'sharp';
import { uploadPhoto, handlePhotos, authorizePhoto, sanitizePhoto } from '../netlify/functions/lib/photos.mjs';
import { processPhotoCleanup } from '../netlify/functions/lib/photo-cleanup.mjs';
import { handleSafety, connectionId } from '../netlify/functions/lib/safety.mjs';
import { createPhotoHandler } from '../netlify/functions/rilva-photos.mjs';
import { createPhotoStorage, MAX_PHOTO_BYTES } from '../netlify/functions/lib/photo-storage.mjs';
import { testStore } from './helpers/store.mjs';

const id = 'a'.repeat(32), attempt = 'b'.repeat(32), path = `bob/${id}-${attempt}.jpg`;
const photo = { id, attempt, path, status: 'active', width: 400, height: 300, digest: 'test-digest', sha256: 'c'.repeat(64), bytes: 100 };
const profile = { adultAttested:true, noticeVersion:'prelaunch-2026-11-24', age: 28, gender: 'man', lookingFor: ['woman'], minAge: 18, maxAge: 40, discoveryEnabled: true };
const data = suffix => ({ clientId: `test_photo_upload_${suffix}`, base64: Buffer.alloc(64, 1).toString('base64') });
function fixture() {
  const f = testStore([['datingProfiles/alice', { ...profile, name: 'Alice' }], ['datingProfiles/bob', { ...profile, name: 'Bob', gender: 'woman', lookingFor: ['man'] }], ['photoProfiles/bob', { version: 1, photos: [photo] }]]);
  let time = 1000000;
  const objects = new Map([[path, Buffer.from('private sanitized image')]]);
  const storage = { put: async (name, bytes) => { assert.ok(!objects.has(name)); objects.set(name, bytes); }, get: async name => objects.get(name), remove: async name => { objects.delete(name); } };
  const processed = { bytes: Buffer.from('processed JPEG bytes'), width: 400, height: 300 };
  const common = { ...f, storage, rate: async () => {}, processImage: async () => processed, now: () => time };
  const call = (action, body = {}, uid = 'alice') => handlePhotos({ ...common, action, data: body, uid });
  const upload = (body = data('123456'), overrides = {}) => uploadPhoto({ ...common, uid: 'alice', data: body, ...overrides });
  return { ...f, common, storage, objects, processed, call, upload, advance: value => { time = value; } };
}

test('server re-encodes real images, strips metadata and rejects scripts, corrupt or tiny files', async () => {
  const original = await sharp({ create: { width: 1800, height: 1200, channels: 3, background: '#bbaabb' } }).jpeg().withMetadata({ exif: { IFD0: { Artist: 'Private owner', ImageDescription: 'Location metadata' } } }).toBuffer();
  assert.ok((await sharp(original).metadata()).exif);
  const result = await sanitizePhoto(original), metadata = await sharp(result.bytes).metadata();
  assert.equal(metadata.format, 'jpeg'); assert.equal(metadata.exif, undefined); assert.equal(metadata.icc, undefined); assert.ok(result.width <= 1280); assert.ok(result.bytes.length <= MAX_PHOTO_BYTES);
  for (const bytes of [Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'), Buffer.from('MZ-not-a-photo'), Buffer.from([255,216,255,0]), await sharp({ create: { width: 20, height: 20, channels: 3, background: '#fff' } }).png().toBuffer()]) await assert.rejects(sanitizePhoto(bytes), { status: 400 });
});

test('upload retries are idempotent, cannot change content, and never expose storage paths', async () => {
  const f = fixture(); const first = await f.upload(); const retry = await f.upload();
  assert.deepEqual(retry, first); assert.equal(f.records.get('photoProfiles/alice').photos.length, 1);
  assert.equal(first.photo.path, undefined); assert.ok(first.photo.url.startsWith('https://rilva.date/'));
  await assert.rejects(f.upload({ ...data('123456'), base64: Buffer.alloc(64, 2).toString('base64') }), { status: 409 });
});

test('concurrent uploads reserve slots so a seventh image cannot be published', async () => {
  const f = fixture(); let release; let started = 0;
  const barrier = new Promise(resolve => { release = resolve; });
  const processImage = async () => { started++; if (started === 6) release(); await barrier; return f.processed; };
  const results = await Promise.all(Array.from({ length: 7 }, (_, index) => f.upload(data(`parallel_${index}`), { processImage }).then(() => 200, error => error.status)));
  assert.equal(results.filter(value => value === 200).length, 6); assert.equal(results.filter(value => value === 409).length, 1);
  assert.equal(f.records.get('photoProfiles/alice').photos.length, 6); assert.deepEqual(f.records.get('photoProfiles/alice').pending, []);
});

test('lost commit acknowledgements reconcile without deleting a successfully saved photo', async () => {
  const f = fixture(); const original = f.db.runTransaction; let lost = false;
  f.db.runTransaction = async job => { const result = await original(job); if (!lost && f.records.get('photoProfiles/alice')?.photos?.length) { lost = true; throw new Error('connection lost after commit'); } return result; };
  const result = await f.upload(); assert.ok(result.photo.id); assert.equal(f.records.get('photoProfiles/alice').photos.length, 1);
  assert.equal([...f.records.keys()].some(key => key.startsWith('photoCleanup/')), false);
});

test('photo eligibility checks cover publishing, mutual preferences, active matches, blocks and removal', async () => {
  const f = fixture(); const read = uid => authorizePhoto({ db: f.db, uid, owner: 'bob', photoId: id });
  assert.equal((await read('alice')).path, path); await assert.rejects(read('stranger'), { status: 403 });
  f.records.get('datingProfiles/bob').discoveryEnabled = false; await assert.rejects(read('alice'), { status: 403 });
  f.records.set(`matches/${connectionId('alice', 'bob')}`, { state: 'active', memberUids: ['alice', 'bob'] }); assert.equal((await read('alice')).id, id);
  f.records.set('users/bob/blocks/alice', {}); await assert.rejects(read('alice'), { status: 403 });
  assert.equal((await read('bob')).id, id);
  await f.call('deletePhoto', { photoId: id, version: 1 }, 'bob'); await assert.rejects(read('bob'), { status: 404 });
});

test('reorder and delete are owner-scoped and reject stale versions and forged identifiers', async () => {
  const f = fixture(); await f.upload(data('photo_one_123')); await f.upload(data('photo_two_123'));
  const album = (await f.call('getMyPhotos')).photos; assert.equal(album.length, 2);
  const reordered = await f.call('reorderPhotos', { photoIds: album.map(item => item.id).reverse(), version: 2 });
  assert.equal(reordered.photos[0].id, album[1].id);
  await assert.rejects(f.call('deletePhoto', { photoId: album[0].id, version: 2 }), { status: 409 });
  await assert.rejects(f.call('deletePhoto', { photoId: id, version: 3 }), { status: 404 });
  await assert.rejects(f.call('reorderPhotos', { photoIds: [album[0].id, album[0].id], version: 3 }), { status: 400 });
  assert.equal(f.records.get('photoProfiles/bob').photos.length, 1);
});

test('photo reports preserve private review evidence after removal, then release storage after retention', async () => {
  const f = fixture();
  const result = await handleSafety({ ...f.common, action: 'reportProfile', uid: 'alice', data: { targetUid: 'bob', photoId: id, reason: 'other', details: 'Review this photo', block: false, clientId: 'photo_report_123456' } });
  assert.equal(f.records.get(`memberReports/${result.reportId}`).photo.path, path);
  const until = f.records.get(`photoHolds/${id}`).retainUntil;
  await f.call('deletePhoto', { photoId: id, version: 1 }, 'bob');
  await processPhotoCleanup(f.common); assert.ok(f.objects.has(path)); await assert.rejects(authorizePhoto({ db: f.db, uid: 'bob', owner: 'bob', photoId: id }), { status: 404 });
  f.advance(until + 1); await processPhotoCleanup(f.common); assert.equal(f.objects.has(path), false); assert.equal(f.records.has(`photoHolds/${id}`), false);
});

test('failed object uploads release slots and cleanup retries persist through provider failures', async () => {
  const f = fixture();
  await assert.rejects(f.upload(data('failure_123456'), { storage: { ...f.storage, put: async (name, bytes) => { f.objects.set(name, bytes); throw new Error('provider response lost'); } } }));
  assert.deepEqual(f.records.get('photoProfiles/alice').pending, []);
  await processPhotoCleanup({ ...f.common, storage: { ...f.storage, remove: async () => { throw new Error('unavailable'); } } });
  const jobs = [...f.records].filter(([key]) => key.startsWith('photoCleanup/')); assert.equal(jobs.length, 1); assert.ok(jobs[0][1].retryAt > 1000000);
  f.advance(jobs[0][1].retryAt + 1); await processPhotoCleanup(f.common); assert.equal(f.objects.size, 1);
});

test('expired reservations are recovered and a cleanup job cannot delete an active image', async () => {
  const f = fixture(); f.records.set(`photoCleanup/${id}_${attempt}`, { path, photoId: id, retryAt: 0 });
  const expiredPath = `alice/${id}-${attempt}.jpg`;
  f.objects.set(expiredPath, Buffer.from('orphan'));
  f.records.set('photoProfiles/alice', { photos: [], pending: [{ id, attempt, expiresAt: 0 }] });
  f.records.set('photoUploads/expired', { uid: 'alice', id, attempt, path: expiredPath, state: 'processing', leaseUntil: 0, createdAt: f.stamp(1) });
  await processPhotoCleanup(f.common);
  assert.ok(f.objects.has(path)); assert.equal(f.objects.has(expiredPath), false); assert.deepEqual(f.records.get('photoProfiles/alice').pending, []);
});

test('download requires a verified session and rechecks blocks after the object fetch', async () => {
  const f = fixture(); let verified = true;
  const handler = createPhotoHandler({ env: {}, now: f.common.now, firebaseFactory: async () => ({ ...f, Timestamp: { fromMillis: f.stamp }, auth: { verifyIdToken: async () => ({ uid: 'alice', email_verified: verified }) } }), storageFactory: () => ({ ...f.storage, get: async name => { f.records.set('users/bob/blocks/alice', {}); return f.objects.get(name); } }) });
  const url = `https://example.test/photos?ownerUid=bob&photoId=${id}`;
  assert.equal((await handler(new Request(url))).status, 401);
  const request = () => new Request(url, { headers: { authorization: 'Bearer test-token' } });
  verified = false; assert.equal((await handler(request())).status, 403);
  verified = true; const denied = await handler(request()); assert.equal(denied.status, 403); assert.equal(denied.headers.get('content-type'), 'application/json');
  assert.match(denied.headers.get('cache-control'), /no-store/);
});

test('protected photo sizes reduce transfer bytes and respect the same access rules', async () => {
  const f = fixture();
  const source = await sharp({ create: { width: 960, height: 1280, channels: 3, background: '#bbaabb' } }).jpeg().toBuffer();
  f.objects.set(path, source);
  f.records.set('photoProfiles/bob', { version: 1, photos: [{ ...photo, width: 960, height: 1280, sha256: createHash('sha256').update(source).digest('hex') }] });
  const handler = createPhotoHandler({ env: {}, now: f.common.now, storageFactory: () => f.storage,
    firebaseFactory: async () => ({ ...f, Timestamp: { fromMillis: f.stamp }, auth: { verifyIdToken: async () => ({ uid: 'alice', email_verified: true }) } }) });
  const request = size => handler(new Request(`https://example.test/photos?ownerUid=bob&photoId=${id}${size ? `&size=${size}` : ''}`, { headers: { authorization: 'Bearer test-token' } }));

  const original = await request();
  assert.deepEqual(Buffer.from(await original.arrayBuffer()), source);
  for (const [size, width, height] of [['card', 600, 800], ['avatar', 120, 160]]) {
    const response = await request(size);
    assert.equal(response.status, 200);
    assert.match(response.headers.get('cache-control'), /private, no-store/);
    const bytes = Buffer.from(await response.arrayBuffer());
    assert.ok(bytes.length < source.length);
    assert.equal(Number(response.headers.get('content-length')), bytes.length);
    const metadata = await sharp(bytes).metadata();
    assert.deepEqual([metadata.width, metadata.height], [width, height]);
  }
  assert.equal((await request('oversized')).status, 400);
  f.records.set('users/bob/blocks/alice', {});
  assert.equal((await request('avatar')).status, 403);
});

test('storage adapter uses a private strong-consistency store and disables non-production contexts', async () => {
  const calls = [], objects = new Map();
  const provider = createPhotoStorage({ CONTEXT: 'production' }, options => { calls.push(options); return { set: async (key, bytes, settings) => { assert.equal(settings.onlyIfNew, true); objects.set(key, bytes); }, get: async (_, settings) => { assert.equal(settings.consistency, 'strong'); return objects.get(path); }, delete: async key => objects.delete(key) }; });
  await provider.put(path, Buffer.from('photo')); assert.equal((await provider.get(path)).toString(), 'photo');
  assert.deepEqual(calls, [{ name: 'rilva-profile-photos', consistency: 'strong' }]);
  await provider.remove(path); assert.equal(objects.size, 0);
  await assert.rejects(provider.get('../invalid'), { status: 503 });
  const preview = createPhotoStorage({ CONTEXT: 'deploy-preview' }, () => { throw new Error('must not open store'); });
  await assert.rejects(preview.put(path, Buffer.from('photo')), { status: 503 });
});

test('ended matches cannot regain photo access through discovery eligibility', async () => {
  const f = fixture(); f.records.set(`matches/${connectionId('alice', 'bob')}`, { state: 'unmatched', memberUids: ['alice', 'bob'] });
  await assert.rejects(authorizePhoto({ db: f.db, uid: 'alice', owner: 'bob', photoId: id }), { status: 403 });
});

test('uploads reject oversized or noncanonical encodings and respect quotas before writing', async () => {
  const f = fixture();
  for (const body of [{ ...data('123456'), base64: '!'.repeat(64) }, { ...data('123456'), base64: 'A'.repeat(3000000) }, { ...data('123456'), clientId: '../invalid' }]) await assert.rejects(f.upload(body), { status: 400 });
  await assert.rejects(f.upload(data('rate_123456'), { rate: async () => { throw Object.assign(new Error('limited'), { status: 429 }); } }), { status: 429 });
  assert.equal(f.records.has('photoProfiles/alice'), false);
});

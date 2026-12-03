import test from 'node:test';
import assert from 'node:assert/strict';
import { verifyPhoto, verifiedDecision, hasVerifiedPhoto } from '../netlify/functions/lib/photo-verification.mjs';
import { testStore } from './helpers/store.mjs';

test('selfie approval requires a bound session and both positive checks', () => {
  const session = { id: 'abc', binding: 'nonce' };
  const approved = [{ status: 'Approved' }];
  const result = { session_id: 'abc', vendor_data: 'nonce', workflow_id: 'wf', status: 'APPROVED', liveness_checks: approved, face_matches: approved };
  assert.ok(verifiedDecision(result, session, 'wf'));
  for (const patch of [{ vendor_data: 'other' }, { workflow_id: 'other' }, { session_id: 'other' }, { status: 'Declined' }, { liveness_checks: [] }, { face_matches: [{ status: 'In Review' }] }]) {
    assert.equal(verifiedDecision({ ...result, ...patch }, session, 'wf'), false);
  }
});

test('legacy requests without a photo ID still bind consent and approval to the stored main photo', async () => {
  const key = 'photoProfiles/user';
  const album = { photos: [{ path: 'main.jpg', status: 'active' }] };
  const { db, records } = testStore([[key, album]]);
  const session_id = '00000000-0000-4000-8000-000000000001';
  let binding;
  const common = { uid: 'user', db, env: { DIDIT_API_KEY: 'test', DIDIT_PHOTO_WORKFLOW_ID: 'wf' }, rate: async () => {},
    storage: { get: async path => { assert.equal(path, 'main.jpg'); return Buffer.from('fixture'); } },
    send: async (url, opts) => {
      if (opts.method === 'POST') {
        const body = JSON.parse(opts.body);
        binding = body.vendor_data;
        assert.equal(body.portrait_image, Buffer.from('fixture').toString('base64'));
        return Response.json({ session_id, url: 'https://verify.didit.me/session/test' });
      }
      return Response.json({ session_id, workflow_id: 'wf', vendor_data: binding, status: 'Approved',
        liveness_checks: [{ status: 'Approved' }], face_matches: [{ status: 'Approved' }] });
    } };
  const start = consent => verifyPhoto({ ...common, action: 'startPhotoVerification', data: { consent } });
  await assert.rejects(start(false), { status: 400 });
  assert.equal((await start(true)).status, 'pending');
  assert.equal(hasVerifiedPhoto(records.get(key)), false);
  assert.deepEqual(await verifyPhoto({ ...common, action: 'checkPhotoVerification', data: {} }), { status: 'approved' });
  assert.ok(hasVerifiedPhoto(records.get(key)));
  assert.equal(hasVerifiedPhoto({ ...records.get(key), photos: [{ path: 'replacement.jpg', status: 'active' }] }), false);
});

test('explicit photo IDs reject a changed main photo before contacting Didit or reading its image', async () => {
  const original = 'a'.repeat(32);
  const replacement = 'b'.repeat(32);
  const key = 'photoProfiles/user';
  const album = { photos: [{ id: original, path: 'main.jpg', status: 'active' }] };
  const { db, records } = testStore([[key, album]]);
  const common = {
    uid: 'user', db,
    env: { DIDIT_API_KEY: 'test', DIDIT_PHOTO_WORKFLOW_ID: 'wf' },
    rate: async () => {},
    storage: { get: async () => assert.fail('must not read portrait bytes') },
    send: async () => assert.fail('must not contact Didit'),
  };
  const check = photoId => verifyPhoto({ ...common, action: 'checkPhotoVerification', data: { photoId } });
  assert.deepEqual(await check(original), { status: 'unstarted' });

  records.set(key, { photos: [{ id: replacement, path: 'replacement.jpg', status: 'active' }], verification: {
    path: 'replacement.jpg', status: 'pending', id: 'replacement-session',
  } });
  for (const action of ['startPhotoVerification', 'checkPhotoVerification']) {
    const run = photoId => verifyPhoto({ ...common, action, data: { photoId, consent: true } });
    await assert.rejects(run('not-a-photo-id'), { status: 400 });
    await assert.rejects(run(original), { status: 409 });
  }
  assert.equal(records.get(key).verification.id, 'replacement-session');

  records.set(key, { photos: [] });
  await assert.rejects(check(original), { status: 409 });
  await assert.rejects(check(undefined), { status: 412 });
});

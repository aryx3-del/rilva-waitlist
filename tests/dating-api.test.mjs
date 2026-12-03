import test from 'node:test';
import assert from 'node:assert/strict';
import { createHandler } from '../netlify/functions/rilva-api.mjs';
import { normalizeProfile, validateProfile } from '../mobile/shared/dating-profile.mjs';

const profile = {
  adultAttested: true, noticeVersion: 'prelaunch-2026-11-24', name: 'Test member', age: 27, gender: ' Man ', lookingFor: [' Woman '],
  minAge: 30, maxAge: 40, city: 'Mumbai', bio: 'Coffee and books.',
  intention: 'Meaningful', pace: 'A little of both', interests: ['Books'], discoveryEnabled: true,
};

function fixture({ verified = true, dbError, count = 0 } = {}) {
  const documents = new Map();
  let reads = 0;
  const snapshot = path => ({ exists: documents.has(path), data: () => documents.get(path), get: key => documents.get(path)?.[key] });
  const db = {
    doc: path => ({ path, get: async () => { reads++; return snapshot(path); }, set: async value => { documents.set(path, value); } }),
    runTransaction: async callback => callback({
      get: async ref => {
        reads++;
        if (dbError) throw dbError;
        if (ref.path.startsWith('featureRate/')) return { get: key => key === 'count' ? count : { toMillis: () => 1000 } };
        return snapshot(ref.path);
      },
      set: (ref, value) => documents.set(ref.path, value),
    }),
  };
  const handler = createHandler({ env: {}, now: () => 2000, firebaseFactory: async () => ({
    auth: { verifyIdToken: async () => ({ uid: 'test-member', email_verified: verified }) },
    db, FieldValue: { serverTimestamp: () => 'server-time' }, Timestamp: { fromMillis: value => value },
  }) });
  const request = (action = 'saveDatingProfile', data = profile, token = 'test-token') => handler(new Request('https://example.test/api', {
    method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify({ action, data }),
  }));
  return { request, documents, reads: () => reads };
}

test('publishes a first profile, normalizes selections, and permits a preference range outside own age', async () => {
  const f = fixture();
  const response = await f.request();
  assert.equal(response.status, 200);
  assert.equal((await response.json()).data.saved, true);
  const saved = f.documents.get('datingProfiles/test-member');
  assert.equal(saved.gender, 'man');
  assert.deepEqual(saved.lookingFor, ['woman']);
  assert.equal(saved.minAge, 30);
  const loaded = await f.request('getMyDatingProfile', {});
  assert.equal((await loaded.json()).data.profile.name, 'Test member');
});

test('the standalone mobile validator produces a payload accepted by the deployed API contract', async () => {
  const prepared = normalizeProfile(profile);
  assert.equal(validateProfile(prepared), '');
  const f = fixture();
  assert.equal((await f.request('saveDatingProfile', prepared)).status, 200);
  const invalid = { ...prepared, lookingFor: [] };
  assert.match(validateProfile(invalid), /who you would like to meet/);
  assert.equal((await f.request('saveDatingProfile', invalid)).status, 400);
});

test('setup validates the basics before preferences and a partial draft cannot publish', async () => {
  const draft = normalizeProfile({ ...profile, lookingFor: [] });
  assert.equal(validateProfile(draft, { basicsOnly: true }), '');
  assert.match(validateProfile({ ...draft, age: 17 }, { basicsOnly: true }), /Enter your age/);
  assert.match(validateProfile({ ...draft, adultAttested: false }, { basicsOnly: true }), /18 or older/);
  assert.match(validateProfile(draft), /who you would like to meet/);
  const f = fixture();
  assert.equal((await f.request('saveDatingProfile', draft)).status, 400);
  assert.equal(f.documents.has('datingProfiles/test-member'), false);
});

test('missing partner preference gets its own message without a database write', async () => {
  const f = fixture();
  const response = await f.request('saveDatingProfile', { ...profile, lookingFor: [] });
  assert.equal(response.status, 400);
  assert.match((await response.json()).error.message, /who you would like to meet/);
  assert.equal(f.reads(), 1); // Only the account lifecycle check; no profile/rate writes.
  assert.equal(f.documents.size, 0);
});

test('underage accounts cannot publish profiles', async () => {
  const f = fixture();
  assert.equal((await f.request('saveDatingProfile', { ...profile, age: 17 })).status, 400);
  assert.equal(f.documents.size, 0);
});

test('a city is required before publication', async () => {
  const f = fixture();
  const response = await f.request('saveDatingProfile', { ...profile, city: ' ' });
  assert.equal(response.status, 400);
  assert.match((await response.json()).error.message, /city/);
});

test('rate limiter remains enforced before any profile write', async () => {
  const f = fixture({ count: 10 });
  assert.equal((await f.request()).status, 429);
  assert.equal(f.documents.has('datingProfiles/test-member'), false);
});

test('missing authentication and unverified users cannot save', async () => {
  assert.equal((await fixture().request('saveDatingProfile', profile, '')).status, 401);
  const f = fixture({ verified: false });
  assert.equal((await f.request()).status, 403);
  assert.equal(f.reads(), 0); // Only the account lifecycle check; no profile/rate writes.
  assert.equal(f.documents.size, 0);
});

test('Firestore failures do not publish a profile or expose error details to clients', async () => {
  const f = fixture({ dbError: Object.assign(new Error('internal credential details'), { code: 5 }) });
  const response = await f.request();
  assert.equal(response.status, 500);
  assert.doesNotMatch(JSON.stringify(await response.json()), /credential/);
  assert.equal(f.documents.size, 0);
});

test('publishing requires explicit adult attestation and current notice acceptance', async () => {
  for (const patch of [{adultAttested:false},{noticeVersion:'old'},{noticeVersion:undefined}]) {
    const f=fixture();const result=await f.request('saveDatingProfile',{...profile,...patch});
    assert.equal(result.status,400);assert.match((await result.json()).error.message,/community rules/);assert.equal(f.documents.size,0);
  }
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { createHandler } from '../netlify/functions/rilva-api.mjs';

function fixture({ authCode, count = 0 } = {}) {
  let initializations = 0;
  const reads = [];
  const handler = createHandler({ env: {}, now: () => 2000, firebaseFactory: async () => {
    initializations++;
    return {
      auth: { verifyIdToken: async () => { if (authCode) throw Object.assign(new Error('private token verification details'), { code: authCode }); return { uid: 'alice', email_verified: true }; } },
      db: { doc: path => ({ path, get: async () => { reads.push(path); return { exists: false }; } }),
        runTransaction: async job => job({ get: async ref => { reads.push(ref.path); return { get: field => field === 'count' ? count : { toMillis: () => 1000 } }; }, set: () => {} }),
      },
      Timestamp: { fromMillis: value => value }, FieldValue: {},
    };
  } });
  const request = (body, headers = {}, method = 'POST') => handler(new Request('https://example.test/api', { method, headers: { authorization: 'Bearer test-token', 'content-type': 'application/json', ...headers }, ...(method === 'POST' ? { body, ...(body instanceof ReadableStream ? { duplex: 'half' } : {}) } : {}) }));
  return { request, reads, initializations: () => initializations };
}

test('oversized requests are rejected before Firebase even without a trustworthy length header', async () => {
  for (const headers of [{}, { 'content-length': '1' }, { 'content-length': '20000' }]) {
    const f = fixture();
    const response = await f.request(JSON.stringify({ action: 'getMyDatingProfile', data: { padding: 'x'.repeat(17000) } }), headers);
    assert.equal(response.status, 413); assert.equal(f.initializations(), 0);
  }
});

test('streaming oversize rejection cancels the producer without waiting for cancellation', async () => {
  const f = fixture(); let cancelled = false;
  const stream = new ReadableStream({ start(controller) { controller.enqueue(new Uint8Array(17000)); }, cancel() { cancelled = true; return new Promise(() => {}); } });
  const response = await f.request(stream);
  assert.equal(response.status, 413); assert.equal(cancelled, true); assert.equal(f.initializations(), 0);
});

test('wrong media type, malformed JSON and non-object feature data never reach Firebase', async () => {
  const f = fixture();
  assert.equal((await f.request('{}', { 'content-type': 'text/plain' })).status, 415);
  for (const body of ['{', 'null', '[]', '{"action":"getMyDatingProfile","data":[]}', '{"action":"getMyDatingProfile","data":null}', '{"action":"getMyDatingProfile","data":"bad"}']) assert.equal((await f.request(body)).status, 400);
  assert.equal(f.initializations(), 0);
});

test('valid UTF-8 JSON split across chunks remains accepted', async () => {
  const f = fixture();
  const encoded = new TextEncoder().encode(JSON.stringify({ action: 'getMyDatingProfile', data: { note: 'é' } }));
  const index = encoded.indexOf(0xc3) + 1;
  const stream = new ReadableStream({ start(controller) { controller.enqueue(encoded.slice(0, index)); controller.enqueue(encoded.slice(index)); controller.close(); } });
  assert.equal((await f.request(stream, { 'content-type': 'Application/JSON; charset=utf-8' })).status, 200);
});

test('malformed UTF-8 is rejected rather than silently replaced', async () => {
  const f = fixture();
  const response = await f.request(new Uint8Array([123, 34, 120, 34, 58, 34, 255, 34, 125]));
  assert.equal(response.status, 400); assert.equal(f.initializations(), 0);
});

test('expired, revoked, malformed and disabled sessions fail closed without exposing provider details', async () => {
  for (const authCode of ['auth/id-token-expired', 'auth/id-token-revoked', 'auth/invalid-id-token', 'auth/argument-error', 'auth/user-disabled', 'auth/user-not-found']) {
    const f = fixture({ authCode }); const response = await f.request('{"action":"getMyDatingProfile"}');
    assert.equal(response.status, 401); assert.equal(f.reads.length, 0);
    assert.doesNotMatch(await response.text(), /private token/);
  }
});

test('uncovered profile, settings and reflection operations are rate-limited before data access', async () => {
  const actions = [
    ['getMyDatingProfile', {}], ['setDiscoveryEnabled', { enabled: true }], ['setNearbyPreference', { enabled: true }],
    ['listDateReflections', {}], ['getLearningInsights', {}],
    ['saveDateReflection', { reflection: 'A pleasant conversation', takeaway: '', rating: 4, paceFit: 'right' }],
    ['deleteDateReflection', { id: 'valid_note_123' }],
  ];
  for (const [action, data] of actions) {
    const f = fixture({ count: 100 }); const response = await f.request(JSON.stringify({ action, data }));
    assert.equal(response.status, 429, action);
    assert.ok(Number(response.headers.get('retry-after')) > 0);
    const operational = f.reads.filter(path => !path.startsWith('accountStates/'));
    assert.equal(operational.length, 1); assert.ok(operational[0].startsWith('featureRate/'));
  }
});

test('unknown actions and disallowed browser origins cannot initialize the backend', async () => {
  const f = fixture();
  assert.equal((await f.request('{"action":"adminDeleteUser"}')).status, 400);
  assert.equal((await f.request('{"action":"getMyDatingProfile"}', { origin: 'https://untrusted.example' })).status, 403);
  assert.equal((await f.request(undefined, {}, 'GET')).status, 405);
  assert.equal(f.initializations(), 0);
});

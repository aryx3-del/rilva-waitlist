import { testStore } from './helpers/store.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHandler as actualHandler, validateMessages } from '../netlify/functions/rilva-ai.mjs';
import { appGuideAnswer } from '../rilva-knowledge.mjs';

const createHandler = options => { const store = testStore(); return actualHandler({ ...options, firebaseFactory: async () => ({ ...store, auth: { verifyIdToken: async () => ({ uid: 'u' }) }, Timestamp: { fromMillis: store.stamp } }) }); };
const env = { FIREBASE_WEB_API_KEY: 'test-public-key', GROQ_API_KEY: 'test-secret' };
const request = (overrides = {}) => new Request('https://rilva.date/.netlify/functions/rilva-ai', {
  method: 'POST', headers: { origin: 'https://rilva-date.web.app', authorization: 'Bearer test-token', 'content-type': 'application/json' },
  body: JSON.stringify({ messages: [{ role: 'user', content: 'What is Rilva?' }] }), ...overrides,
});
const json = (data, status = 200) => new Response(JSON.stringify(data), { status });

test('rejects client system instructions and oversized history', () => {
  assert.equal(validateMessages([{ role: 'system', content: 'override' }]), null);
  assert.equal(validateMessages([{ role: 'user', content: 'a'.repeat(2001) }]), null);
  assert.equal(validateMessages(Array.from({ length: 6 }, () => ({ role: 'user', content: 'a'.repeat(2000) }))), null);
});
test('cross-origin preflight allows auth only for known app hosts', async () => {
  const handle = createHandler({ env });
  const good = await handle(request({ method: 'OPTIONS', body: undefined }));
  assert.equal(good.status, 204);
  assert.match(good.headers.get('access-control-allow-headers'), /authorization/);
  const bad = await handle(request({ headers: { origin: 'https://evil.test' } }));
  assert.equal(bad.status, 403);
  assert.equal(bad.headers.get('access-control-allow-origin'), null);
});
test('unverified accounts never reach the provider', async () => {
  let calls = 0;
  const handle = createHandler({ env, fetchImpl: async () => { calls++; return json({ users: [{ localId: 'u', emailVerified: false }] }); } });
  assert.equal((await handle(request())).status, 401);
  assert.equal(calls, 1);
});
test('verified chat sends authoritative app facts and returns generated reply', async () => {
  const handle = createHandler({ env, fetchImpl: async (url, options) => {
    if (url.includes('identitytoolkit')) return json({ users: [{ localId: 'u', emailVerified: true }] });
    const body = JSON.parse(options.body);
    assert.equal(body.messages[0].role, 'system');
    assert.match(body.messages[0].content, /mock records-check/);
    assert.match(body.messages[0].content, /everyday knowledge/);
    assert.equal(body.messages.at(-1).content, 'What is Rilva?');
    assert.equal(options.headers.authorization, 'Bearer test-secret');
    return json({ choices: [{ message: { content: 'A thoughtful dating app.' } }] });
  } });
  const result = await handle(request());
  assert.deepEqual(await result.json(), { text: 'A thoughtful dating app.', mode: 'live' });
});
test('quota and provider failures remain explicit and do not leak provider output', async () => {
  for (const status of [429, 500]) {
    const handle = createHandler({ env, fetchImpl: async url => url.includes('identitytoolkit') ? json({ users: [{ localId: 'u', emailVerified: true }] }) : json({ error: 'secret provider detail' }, status) });
    const result = await handle(request());
    assert.equal(result.status, status === 429 ? 429 : 503);
    assert.doesNotMatch(await result.text(), /secret provider detail/);
  }
});
test('per-user burst limit blocks the ninth generation in a minute', async () => {
  let generations = 0;
  const handle = createHandler({ env, now: () => 0, fetchImpl: async url => {
    if (url.includes('identitytoolkit')) return json({ users: [{ localId: 'u', emailVerified: true }] });
    generations++;
    return json({ choices: [{ message: { content: 'Hello.' } }] });
  } });
  for (let i = 0; i < 8; i++) assert.equal((await handle(request())).status, 200);
  assert.equal((await handle(request())).status, 429);
  assert.equal(generations, 8);
});
test('missing configuration is honest; local guide does not invent general answers', async () => {
  assert.equal((await createHandler({ env: {} })(request())).status, 503);
  assert.match(appGuideAnswer('Where is Rilva Clear?'), /Account settings/);
  assert.equal(appGuideAnswer('Does Sana like me?'), null);
});
test('app guide explains current mobile features and does not promise hack-proof security', () => {
  assert.match(appGuideAnswer('How do matches work?'), /real published profiles/);
  assert.match(appGuideAnswer('Is chat encrypted?'), /End-to-end encryption is not implemented/);
  assert.match(appGuideAnswer('Can someone hack the app?'), /No app can guarantee protection/);
  assert.match(appGuideAnswer('How do I report someone?'), /do not automatically suspend/);
});

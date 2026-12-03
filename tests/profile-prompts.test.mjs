import test from 'node:test';
import assert from 'node:assert/strict';
import { createHandler } from '../netlify/functions/rilva-api.mjs';
import { testStore } from './helpers/store.mjs';
import { requestAccountDeletion, processAccountDeletions } from '../netlify/functions/lib/account-deletion.mjs';
import { normalizeProfile, validateProfile } from '../mobile/shared/dating-profile.mjs';
import { publicProfilePrompts, publicPromptSignals, promptOpener } from '../shared/profile-prompts.mjs';

function fixture() {
  const store = testStore();
  const handler = createHandler({ env: {}, now: () => 1000000, firebaseFactory: async () => ({
    ...store, auth: { verifyIdToken: async uid => ({ uid, email_verified: true }) },
    Timestamp: { fromMillis: store.stamp },
  }) });
  const call = async (uid, action, data = {}) => {
    const response = await handler(new Request('https://example.test/api', {
      method: 'POST', headers: { authorization: `Bearer ${uid}`, 'content-type': 'application/json' },
      body: JSON.stringify({ action, data }),
    }));
    return { status: response.status, ...await response.json() };
  };
  const profiles = {
    alice: { name: 'Alice', gender: 'woman', lookingFor: ['man'], prompts: [{ id: 'small-joy', answer: 'The first sip of filter coffee.' }] },
    bob: { name: 'Bob', gender: 'man', lookingFor: ['woman'], prompts: [{ id: 'ask-me', answer: 'My terrible first attempt at pottery.' }] },
  };
  const save = (uid, patch = {}) => call(uid, 'saveDatingProfile', {
    adultAttested: true, noticeVersion: 'prelaunch-2026-11-24', age: 27, minAge: 18, maxAge: 40,
    city: 'Mumbai', bio: '', intention: 'Meaningful', pace: 'A little of both', interests: [], discoveryEnabled: true,
    ...profiles[uid], ...patch,
  });
  const signal = (uid, targetUid, answer = profiles[targetUid].prompts[0]) => call(uid, 'sendDatingLike', {
    targetUid, promptId: answer.id, promptAnswer: answer.answer,
    senderUid: 'forged', ownerUid: 'forged', question: 'forged question',
  });
  const publish = () => Promise.all([save('alice'), save('bob')]);
  return { ...store, call, save, signal, publish, profiles };
}

test('profile prompt validation accepts legacy profiles and rejects malformed or duplicate answers', () => {
  const base = { adultAttested: true, noticeVersion: 'prelaunch-2026-11-24', name: 'Member', age: 27,
    gender: 'man', lookingFor: ['woman'], minAge: 18, maxAge: 40, city: 'Mumbai', bio: '',
    intention: 'Meaningful', pace: 'A little of both', interests: [] };
  assert.equal(validateProfile(base), '');
  for (const prompts of [null, {}, [{ id: 'unknown', answer: 'Hello' }], [{ id: 'ask-me', answer: '' }],
    [{ id: 'ask-me', answer: 'x'.repeat(181) }], [{ id: 'ask-me', answer: 'Hi' }, { id: 'ask-me', answer: 'Again' }],
    ['ask-me', 'small-joy', 'myself', 'first-date'].map(id => ({ id, answer: 'Hi' }))]) {
    assert.ok(validateProfile({ ...base, prompts }), JSON.stringify(prompts));
  }
  const normalized = normalizeProfile({ ...base, prompts: [{ id: 'ask-me', answer: '  Coffee\n and books.  ', question: 'Forged', private: 'Hidden' }] });
  assert.equal(validateProfile(normalized), '');
  assert.deepEqual(normalized.prompts, [{ id: 'ask-me', answer: 'Coffee and books.' }]);
});

test('profile prompts save, appear in discovery, survive legacy updates and clear explicitly', async () => {
  const f = fixture(); await f.publish();
  const saved = await f.save('bob', { prompts: [{ id: 'ask-me', answer: '  Pottery\n classes. ', question: 'Forged', internal: 'Hidden' }] });
  assert.equal(saved.status, 200);
  assert.deepEqual(f.records.get('datingProfiles/bob').prompts, [{ id: 'ask-me', answer: 'Pottery classes.' }]);
  const discovery = (await f.call('alice', 'findMatches')).data.profiles[0];
  assert.deepEqual(discovery.prompts, [{ id: 'ask-me', question: 'Ask me about', answer: 'Pottery classes.' }]);
  assert.equal((await f.save('bob', { prompts: undefined, bio: 'Updated from an older app.' })).status, 200);
  assert.equal((await f.call('bob', 'getMyDatingProfile')).data.profile.prompts[0].answer, 'Pottery classes.');
  assert.equal((await f.save('bob', { prompts: [] })).status, 200);
  assert.deepEqual((await f.call('alice', 'findMatches')).data.profiles[0].prompts, []);
});

test('Signals require a current target answer and keep context private before a mutual match', async () => {
  const f = fixture(); await f.publish();
  for (const answer of [{ id: 'missing', answer: 'Hello' }, { id: 'ask-me', answer: 'Made up' }]) {
    assert.equal((await f.signal('alice', 'bob', answer)).status, 409);
  }
  assert.equal(f.records.has('datingLikes/alice/outgoing/bob'), false);
  const sent = await f.signal('alice', 'bob');
  assert.equal(sent.status, 200); assert.equal(sent.data.matched, false);
  assert.deepEqual(sent.data.promptSignals, []);
  assert.deepEqual((await f.call('bob', 'listConversations')).data.conversations, []);
  const contexts = [...f.records].filter(([path]) => path.startsWith('profilePromptSignals/'));
  assert.equal(contexts.length, 1);
  assert.equal(f.records.get('datingLikes/alice/outgoing/bob').promptSignal, undefined);
  assert.deepEqual(contexts[0][1], {
    senderUid: 'alice', ownerUid: 'bob', promptId: 'ask-me', question: 'Ask me about', answer: f.profiles.bob.prompts[0].answer,
  });
});

test('mutual prompt Signals retain canonical snapshots through edits, retries and conversation reloads', async () => {
  const f = fixture(); await f.publish();
  await f.signal('alice', 'bob');
  await f.save('bob', { prompts: [{ id: 'ask-me', answer: 'A different answer now.' }] });
  assert.equal((await f.signal('alice', 'bob')).status, 200);
  const matched = await f.signal('bob', 'alice');
  assert.equal(matched.status, 200); assert.equal(matched.data.matched, true);
  const id = matched.data.matchId;
  assert.equal(matched.data.promptSignals.length, 2);
  assert.equal(matched.data.promptSignals.find(signal => signal.ownerUid === 'bob').answer, f.profiles.bob.prompts[0].answer);
  for (const uid of ['alice', 'bob']) {
    assert.deepEqual((await f.call(uid, 'listMessages', { matchId: id })).data.promptSignals, matched.data.promptSignals);
    assert.deepEqual((await f.call(uid, 'listMyMatches')).data.matches[0].promptSignals, matched.data.promptSignals);
    assert.deepEqual((await f.call(uid, 'listConversations')).data.conversations[0].promptSignals, matched.data.promptSignals);
  }
  assert.deepEqual((await f.call('bob', 'listMessages', { matchId: id })).data.messages, []);
  assert.equal((await f.signal('bob', 'alice')).data.matchId, id);
  assert.equal((await f.signal('bob', 'alice', { id: 'small-joy', answer: 'Replacement' })).status, 409);
  assert.equal([...f.records.keys()].filter(path => /^matches\/[^/]+$/.test(path)).length, 1);
  const stranger = await f.call('stranger', 'listMessages', { matchId: id });
  assert.equal(stranger.status, 403); assert.equal(stranger.data, undefined);
  await f.call('alice', 'blockProfile', { targetUid: 'bob' });
  assert.deepEqual((await f.call('bob', 'listConversations')).data.conversations, []);
  assert.equal((await f.call('bob', 'listMessages', { matchId: id })).status, 403);
});

test('concurrent mutual Signals create one match with both answers and allow plain legacy Signals', async () => {
  const f = fixture(); await f.publish();
  const pair = await Promise.all([f.signal('alice', 'bob'), f.signal('bob', 'alice')]);
  assert.ok(pair.every(result => result.status === 200));
  const match = pair.find(result => result.data.matched).data;
  assert.equal(f.records.get(`matches/${match.matchId}`).promptSignals.length, 2);
  const legacy = await f.call('alice', 'sendDatingLike', { targetUid: 'bob' });
  assert.deepEqual(legacy.data.promptSignals, match.promptSignals);
  const fresh = fixture(); await fresh.publish();
  await fresh.call('alice', 'sendDatingLike', { targetUid: 'bob' });
  assert.equal((await fresh.call('bob', 'sendDatingLike', { targetUid: 'alice' })).data.matched, true);
});

test('public projections whitelist profile fields and restrict context to the matched pair', () => {
  const answer = { id: 'ask-me', answer: 'Pottery', internal: 'Hidden' };
  assert.deepEqual(Object.keys(publicProfilePrompts([answer])[0]).sort(), ['answer', 'id', 'question']);
  const signals = publicPromptSignals([
    { senderUid: 'alice', ownerUid: 'bob', promptId: 'ask-me', answer: 'Pottery', secret: 'Hidden' },
    { senderUid: 'stranger', ownerUid: 'bob', promptId: 'ask-me', answer: 'Hidden' },
  ], ['alice', 'bob']);
  assert.equal(signals.length, 1); assert.equal(signals[0].secret, undefined);
  assert.match(promptOpener(signals[0], 'alice'), /Pottery/);
  assert.match(promptOpener(signals[0], 'bob'), /my answer/);
});

test('deletion removes both owned and sent answer snapshots while preserving unrelated contexts', async () => {
  const f = fixture(); await f.publish();
  await f.signal('alice', 'bob');
  f.records.set('profilePromptSignals/incoming', { senderUid: 'bob', ownerUid: 'alice', answer: 'Private answer' });
  f.records.set('profilePromptSignals/unrelated', { senderUid: 'carol', ownerUid: 'dave', answer: 'Keep this' });
  const now = () => 1000000;
  await requestAccountDeletion({ ...f, now, user: { uid: 'alice', auth_time: 1000 }, data: { confirmation: 'DELETE' } });
  const auth = { updateUser: async () => {}, revokeRefreshTokens: async () => {}, deleteUser: async () => {} };
  for (let attempt = 0; attempt < 70 && f.records.get('accountDeletions/alice')?.state !== 'complete'; attempt++) {
    await processAccountDeletions({ ...f, auth, now });
  }
  assert.equal(f.records.get('accountDeletions/alice').state, 'complete');
  assert.deepEqual([...f.records].filter(([path]) => path.startsWith('profilePromptSignals/')).map(([path]) => path), ['profilePromptSignals/unrelated']);
});

test('discovery paginates beyond the first hundred candidates without skipping eligible members', async () => {
  const f = fixture(); await f.publish();
  for (let index = 0; index < 125; index++) f.records.set(`datingProfiles/candidate_${String(index).padStart(3, '0')}`, {
    ...f.records.get('datingProfiles/bob'), name: `Member ${index}`,
  });
  const found = new Set(); let cursor;
  for (let page = 0; page < 10; page++) {
    const response = await f.call('alice', 'findMatches', cursor ? { cursor } : {});
    assert.equal(response.status, 200);
    for (const profile of response.data.profiles) { assert.equal(found.has(profile.uid), false); found.add(profile.uid); }
    cursor = response.data.nextCursor;
    if (!cursor) break;
  }
  assert.equal(found.size, 126);
  assert.equal(cursor, null);
  assert.equal((await f.call('alice', 'findMatches', { cursor: '../bad' })).status, 400);
});

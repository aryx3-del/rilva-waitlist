import test from 'node:test';
import assert from 'node:assert/strict';
import { createHandler } from '../netlify/functions/rilva-api.mjs';
import { connectionId } from '../netlify/functions/lib/safety.mjs';

function fixture() {
  const records = new Map();
  const stamp = value => ({ toDate: () => new Date(value), toMillis: () => value });
  const snapshot = path => ({ id: path.split('/').pop(), exists: records.has(path), data: () => records.get(path), get: key => records.get(path)?.[key] });
  function doc(path) { return { path, id: path.split('/').pop(), get: async () => snapshot(path), collection: name => collection(`${path}/${name}`), set: async (value, options) => records.set(path, options?.merge ? { ...records.get(path), ...value } : value) }; }
  function collection(path, options = {}) {
    return { doc: id => doc(`${path}/${id}`),
      where: (key, op, value) => collection(path, { ...options, filters: [...(options.filters || []), { key, op, value }] }),
      orderBy: (key, direction) => collection(path, { ...options, order: { key, direction } }),
      startAfter: before => collection(path, { ...options, before }),
      limit: max => collection(path, { ...options, max }),
      get: async () => {
        let entries = [...records].filter(([key]) => key.startsWith(`${path}/`) && key.split('/').length === path.split('/').length + 1);
        for (const { key, op, value } of options.filters || []) entries = entries.filter(([, row]) => op === 'array-contains' ? row[key]?.includes(value) : row[key] === value);
        if (options.order) { const { key, direction } = options.order; entries.sort((a, b) => (a[1][key] - b[1][key]) * (direction === 'desc' ? -1 : 1)); }
        if (options.before !== undefined) entries = entries.filter(([, row]) => row.sequence < options.before);
        const docs = entries.slice(0, options.max || Infinity).map(([key]) => snapshot(key));
        return { docs, size: docs.length };
      },
    };
  }
  const db = { doc, collection, runTransaction: async job => {
    const writes = [];
    const result = await job({ get: ref => { assert.equal(writes.length, 0, 'all Firestore reads must precede writes'); return ref.get(); },
      set: (ref, value, options) => writes.push(() => ref.set(value, options)),
      create: (ref, value) => { assert.ok(!records.has(ref.path)); writes.push(() => ref.set(value)); },
    });
    for (const write of writes) await write();
    return result;
  } };
  const handler = createHandler({ env: {}, now: () => 5000, firebaseFactory: async () => ({
    auth: { verifyIdToken: async token => ({ uid: token, email_verified: true }) }, db,
    FieldValue: { serverTimestamp: () => stamp(5000) }, Timestamp: { fromMillis: stamp },
  }) });
  const request = async (uid, action, data = {}) => {
    const response = await handler(new Request('https://example.test/api', { method: 'POST', headers: { authorization: `Bearer ${uid}`, 'content-type': 'application/json' }, body: JSON.stringify({ action, data }) }));
    return { status: response.status, ...(await response.json()) };
  };
  const profile = { adultAttested: true, noticeVersion: 'prelaunch-2026-11-24', name: 'Alice', age: 27, gender: 'woman', lookingFor: ['man'], minAge: 18, maxAge: 40, city: 'Mumbai', bio: 'Coffee and books', intention: 'Meaningful', pace: 'Meet sooner', interests: ['Books'], discoveryEnabled: true };
  async function publish() {
    assert.equal((await request('alice', 'saveDatingProfile', profile)).status, 200);
    assert.equal((await request('bob', 'saveDatingProfile', { ...profile, name: 'Bob', gender: 'man', lookingFor: ['woman'] })).status, 200);
  }
  return { records, request, profile, publish };
}

test('real core flow: profile, discovery, mutual match, chat, block, then private report', async () => {
  const f = fixture(); await f.publish();
  assert.equal((await f.request('alice', 'getMyDatingProfile')).data.profile.name, 'Alice');
  assert.deepEqual((await f.request('alice', 'findMatches')).data.profiles.map(row => row.uid), ['bob']);
  assert.equal((await f.request('alice', 'sendDatingLike', { targetUid: 'bob' })).data.matched, false);
  const matched = await f.request('bob', 'sendDatingLike', { targetUid: 'alice' });
  const matchId = matched.data.matchId; assert.equal(matched.data.matched, true);
  assert.equal((await f.request('alice', 'listConversations')).data.conversations.length, 1);
  await f.request('alice', 'sendMessage', { matchId, clientId: 'message_example_123', text: 'Hello Bob' });
  assert.equal((await f.request('bob', 'listMessages', { matchId })).data.messages[0].text, 'Hello Bob');
  assert.equal((await f.request('bob', 'blockProfile', { targetUid: 'alice', matchId })).data.blocked, true);
  assert.equal((await f.request('alice', 'sendMessage', { matchId, clientId: 'message_example_456', text: 'Hello again' })).status, 403);
  assert.deepEqual((await f.request('alice', 'listConversations')).data.conversations, []);
  assert.deepEqual((await f.request('alice', 'findMatches')).data.profiles, []);
  const report = await f.request('bob', 'reportProfile', { targetUid: 'alice', matchId, reason: 'harassment', details: 'Please review', block: true, clientId: 'report_example_123' });
  assert.equal(report.status, 200);
  const stored = f.records.get(`memberReports/${report.data.reportId}`);
  assert.equal(stored.reporterUid, 'bob'); assert.equal(stored.targetUid, 'alice');
  assert.equal(stored.evidence[0].text, 'Hello Bob'); assert.equal(stored.status, 'open');
});

test('report retries are idempotent, preserve evidence, and reject changed payloads', async () => {
  const f = fixture(); await f.publish();
  const input = { targetUid: 'bob', reason: 'scam', details: 'Money request', block: false, clientId: 'report_example_123' };
  const first = await f.request('alice', 'reportProfile', input);
  const retry = await f.request('alice', 'reportProfile', input);
  assert.deepEqual(retry.data, first.data);
  assert.equal([...f.records.keys()].filter(key => key.startsWith('memberReports/')).length, 1);
  assert.equal(f.records.has('users/alice/blocks/bob'), false);
  assert.equal((await f.request('alice', 'reportProfile', { ...input, details: 'Changed' })).status, 409);
  assert.equal((await f.request('alice', 'findMatches')).data.profiles.length, 1);
});

test('reports validate input and cannot attach an unrelated conversation', async () => {
  const f = fixture(); await f.publish();
  const input = { targetUid: 'bob', reason: 'scam', details: '', block: true, clientId: 'report_example_123' };
  for (const patch of [{ targetUid: 'alice' }, { targetUid: '../bob' }, { reason: 'invalid' }, { details: 'x'.repeat(1001) }, { block: 'true' }, { clientId: '../bad' }, { matchId: 'a'.repeat(40) }]) {
    assert.equal((await f.request('alice', 'reportProfile', { ...input, ...patch })).status, 400);
  }
  assert.equal((await f.request('alice', 'reportProfile', { ...input, matchId: connectionId('alice', 'bob') })).status, 403);
  assert.equal([...f.records.keys()].some(key => key.startsWith('memberReports/')), false);
});

test('blocking from discovery excludes both directions and prevents mutual likes', async () => {
  const f = fixture(); await f.publish();
  await f.request('alice', 'blockProfile', { targetUid: 'bob' });
  for (const [uid, targetUid] of [['alice', 'bob'], ['bob', 'alice']]) {
    assert.deepEqual((await f.request(uid, 'findMatches')).data.profiles, []);
    assert.equal((await f.request(uid, 'sendDatingLike', { targetUid })).status, 403);
  }
});

test('profile edits preserve Nearby opt-in, passes hide cards, and pause removes discovery access', async () => {
  const f = fixture(); await f.publish();
  await f.request('alice', 'setNearbyPreference', { enabled: true });
  await f.request('alice', 'saveDatingProfile', { ...f.profile, bio: 'Updated bio' });
  assert.equal((await f.request('alice', 'getMyDatingProfile')).data.profile.nearbyEnabled, true);
  await f.request('alice', 'recordDatingPass', { targetUid: 'bob' });
  assert.deepEqual((await f.request('alice', 'findMatches')).data.profiles, []);
  await f.request('alice', 'setDiscoveryEnabled', { enabled: false });
  assert.equal((await f.request('alice', 'findMatches')).status, 412);
});

test('an ended connection cannot reappear or rematch when its seen record is absent', async () => {
  const f = fixture(); await f.publish();
  await f.request('alice', 'sendDatingLike', { targetUid: 'bob' });
  const matchId = (await f.request('bob', 'sendDatingLike', { targetUid: 'alice' })).data.matchId;
  await f.request('alice', 'unmatchConversation', { matchId });
  f.records.delete('datingLikes/alice/seen/bob');
  assert.deepEqual((await f.request('alice', 'findMatches')).data.profiles, []);
  assert.equal((await f.request('alice', 'sendDatingLike', { targetUid: 'bob' })).status, 412);
});

test('matches across multiple read batches preserve order and omit unavailable accounts', async () => {
  const f = fixture();
  await f.publish();
  const memberIds = Array.from({ length: 12 }, (_, index) => `member${index}`);
  for (const name of memberIds) {
    f.records.set(`datingProfiles/${name}`, { ...f.profile, name });
    f.records.set(`matches/${connectionId('alice', name)}`, { memberUids: ['alice', name], state: 'active' });
  }
  f.records.set('users/member2/blocks/alice', {});
  f.records.set('accountStates/member8', { state: 'suspended' });
  f.records.get(`matches/${connectionId('alice', 'member10')}`).state = 'ended';
  f.records.delete('datingProfiles/member11');

  const response = await f.request('alice', 'listMyMatches');
  assert.equal(response.status, 200);
  assert.deepEqual(response.data.matches.map(({ person }) => person.uid), memberIds.filter(id =>
    !['member2', 'member8', 'member10', 'member11'].includes(id)));
});

test('legacy profiles require renewed consent before discovery or new signals', async () => {
  const f = fixture(); await f.publish();
  const bob = f.records.get('datingProfiles/bob'); delete bob.noticeVersion;
  assert.deepEqual((await f.request('alice','findMatches')).data.profiles, []);
  assert.equal((await f.request('alice','sendDatingLike',{targetUid:'bob'})).status,412);
  assert.equal((await f.request('bob','findMatches')).status,412);
  assert.equal((await f.request('bob','setDiscoveryEnabled',{enabled:true})).status,412);
  assert.equal((await f.request('bob','setDiscoveryEnabled',{enabled:false})).status,200);
});

test('membership and document checks are independent server awards and survive profile edits', async () => {
  const f = fixture(); await f.publish();
  const get = async () => (await f.request('bob', 'findMatches')).data.profiles[0].badges;
  const awards = { membership: { status: 'active', tier: 'pro', expiresAtMs: Date.now() + 86400000 }, document: { status: 'approved' } };
  await f.request('alice', 'saveDatingProfile', { ...f.profile, badgeAwards: awards, badges: { documentVerified: true, photoVerified: true, tier: 'pro' } });
  assert.deepEqual(await get(), { tier: 'member', documentVerified: false, photoVerified: false });
  f.records.get('datingProfiles/alice').badgeAwards = awards;
  await f.request('alice', 'saveDatingProfile', f.profile);
  assert.deepEqual(await get(), { tier: 'pro', documentVerified: true, photoVerified: false });
  awards.membership.expiresAtMs = 1;
  assert.deepEqual(await get(), { tier: 'member', documentVerified: true, photoVerified: false });
  awards.document.status = 'revoked';
  assert.deepEqual(await get(), { tier: 'member', documentVerified: false, photoVerified: false });
  assert.equal((await f.request('alice', 'getMyDatingProfile')).data.profile.badgeAwards, undefined);
});

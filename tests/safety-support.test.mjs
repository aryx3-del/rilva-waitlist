import test from 'node:test';
import assert from 'node:assert/strict';
import { createHandler } from '../netlify/functions/rilva-api.mjs';
import { connectionId } from '../netlify/functions/lib/safety.mjs';
import { NOTICE_VERSION } from '../shared/dating-profile.mjs';
import { testStore } from './helpers/store.mjs';

function fixture() {
  const f = testStore();
  const now = 1000000;
  const handler = createHandler({ env: {}, now: () => now, firebaseFactory: async () => ({
    ...f, Timestamp: { fromMillis: f.stamp },
    auth: { verifyIdToken: async uid => ({ uid, email_verified: uid !== 'unverified' }) },
  }) });
  const run = async (uid, action, data = {}) => {
    const response = await handler(new Request('https://example.test/api', {
      method: 'POST', headers: { authorization: `Bearer ${uid}`, 'content-type': 'application/json' },
      body: JSON.stringify({ action, data }),
    }));
    return { status: response.status, ...await response.json() };
  };
  const profile = { adultAttested: true, noticeVersion: NOTICE_VERSION, age: 27, discoveryEnabled: true,
    minAge: 23, maxAge: 35, bio: 'Private here', city: 'Mumbai' };
  f.records.set('datingProfiles/alice', { ...profile, name: 'Alice', gender: 'woman', lookingFor: ['man'] });
  f.records.set('datingProfiles/bob', { ...profile, name: 'Bob', gender: 'man', lookingFor: ['woman'] });
  return { ...f, run, now };
}

test('blocked accounts paginate and reveal only permitted display names without profile details', async () => {
  const f = fixture();
  for (let i = 0; i < 21; i++) f.records.set(`users/alice/blocks/member_${String(i).padStart(2, '0')}`, {});
  f.records.set('users/alice/blocks/bob', { createdAt: f.stamp(f.now) });
  const first = await f.run('alice', 'listBlockedProfiles');
  assert.equal(first.status, 200);
  assert.deepEqual(first.data.blocks[0], { targetUid: 'bob', name: 'Bob', reference: connectionId('alice', 'bob').slice(0, 8), blockedAt: f.now });
  assert.equal(first.data.blocks.length, 20);
  const second = await f.run('alice', 'listBlockedProfiles', { cursor: first.data.nextCursor });
  assert.equal(second.data.blocks.length, 2);
  assert.equal(second.data.nextCursor, null);
  assert.equal(new Set([...first.data.blocks, ...second.data.blocks].map(row => row.targetUid)).size, 22);
  assert.deepEqual((await f.run('bob', 'listBlockedProfiles', { uid: 'alice' })).data.blocks, []);
  assert.equal((await f.run('alice', 'listBlockedProfiles', { cursor: '../bob' })).status, 400);
  for (const state of ['suspended', 'deleting', 'deleted']) {
    f.records.set('accountStates/bob', { state });
    assert.equal((await f.run('alice', 'listBlockedProfiles')).data.blocks[0].name, null);
  }
  f.records.delete('accountStates/bob');
  f.records.set('users/bob/blocks/alice', {});
  assert.equal((await f.run('alice', 'listBlockedProfiles')).data.blocks[0].name, null);
  f.records.delete('users/bob/blocks/alice');
  f.records.set('datingProfiles/bob', { ...f.records.get('datingProfiles/bob'), discoveryEnabled: false });
  assert.equal((await f.run('alice', 'listBlockedProfiles')).data.blocks[0].name, null);
});

test('unblocking removes the caller’s current block and keeps old matches and plans closed', async () => {
  const f = fixture();
  const match = `matches/${connectionId('alice', 'bob')}`;
  f.records.set(match, { state: 'blocked', memberUids: ['alice', 'bob'] });
  f.records.set(`${match}/datePlans/current`, { state: 'cancelled' });
  f.records.set('users/alice/blocks/bob', { createdAt: f.stamp(f.now) });
  f.records.set('users/bob/blocks/alice', {});
  const remove = blockedAt => f.run('alice', 'unblockProfile', { targetUid: 'bob', blockedAt, uid: 'bob' });
  assert.equal((await remove(f.now - 1)).status, 409);
  assert.equal((await remove(f.now)).status, 200);
  assert.equal((await remove(f.now)).status, 200);
  assert.equal(f.records.has('users/alice/blocks/bob'), false);
  assert.equal(f.records.has('users/bob/blocks/alice'), true);
  assert.equal(f.records.get(match).state, 'blocked');
  assert.equal(f.records.get(`${match}/datePlans/current`).state, 'cancelled');
  assert.equal((await f.run('alice', 'listMessages', { matchId: connectionId('alice', 'bob') })).status, 403);
});

test('report receipts are scoped to the reporter and exclude expired reports and review details', async () => {
  const f = fixture();
  const report = await f.run('alice', 'reportProfile', {
    targetUid: 'bob', reason: 'scam', details: 'Keep this private', block: false, clientId: 'report_client_123',
  });
  assert.equal(report.status, 200);
  const path = `memberReports/${report.data.reportId}`;
  f.records.set('memberReports/expired', { reporterUid: 'alice', expiresAt: f.now });
  const list = () => f.run('alice', 'listMyReportReceipts');
  const expected = { id: report.data.reportId, reason: 'scam', submittedAt: f.now };
  assert.deepEqual((await list()).data.receipts, [{ ...expected, status: 'received' }]);
  f.records.set(path, { ...f.records.get(path), status: 'resolved', decision: 'suspend', reviewNote: 'Private staff note', evidence: ['Private'] });
  assert.deepEqual((await list()).data.receipts, [{ ...expected, status: 'reviewed' }]);
  assert.deepEqual((await f.run('bob', 'listMyReportReceipts', { reporterUid: 'alice' })).data.receipts, []);
  assert.equal((await f.run('unverified', 'listMyReportReceipts')).status, 403);
  f.records.set('accountStates/alice', { state: 'suspended' });
  assert.equal((await list()).status, 403);
});

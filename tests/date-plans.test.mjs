import test from 'node:test';
import assert from 'node:assert/strict';
import { handlePlans } from '../netlify/functions/lib/date-plans.mjs';
import { handleChat } from '../netlify/functions/lib/chat.mjs';
import { handleSafety, connectionId } from '../netlify/functions/lib/safety.mjs';
import { localPlanTime } from '../shared/date-plan.mjs';
import { testStore } from './helpers/store.mjs';

const matchId = connectionId('alice', 'bob');
const proposal = { activity: 'Coffee', venue: 'Public cafe', city: 'Mumbai', startsAt: new Date(4000000).toISOString(), budgetPerPerson: 500, note: 'A short first hello', publicPlace: true, expectedVersion: 0, clientId: 'date_proposal_12345' };
function fixture() {
  const f = testStore([[`matches/${matchId}`, { memberUids: ['alice', 'bob'], state: 'active' }], ['datingProfiles/alice', { name: 'Alice' }], ['datingProfiles/bob', { name: 'Bob' }]]);
  const common = { ...f, rate: async () => {}, now: () => 1000000 };
  const call = (action, data = {}, uid = 'alice') => handlePlans({ ...common, action, data: { matchId, ...data }, uid });
  return { ...f, common, call };
}
test('a date plan requires both match members to agree and hides request internals', async () => {
  const f = fixture(); assert.equal((await f.call('getDatePlan')).plan, null);
  const proposed = (await f.call('proposeDatePlan', { ...proposal, acceptedBy: ['alice', 'bob'], state: 'confirmed' })).plan;
  assert.equal(proposed.state, 'proposed'); assert.deepEqual(proposed.acceptedBy, ['alice']); assert.equal(proposed.requestHash, undefined);
  await assert.rejects(f.call('respondDatePlan', { version: 1, response: 'confirm' }), { status: 400 });
  const confirmed = (await f.call('respondDatePlan', { version: 1, response: 'confirm' }, 'bob')).plan;
  assert.equal(confirmed.state, 'confirmed'); assert.deepEqual(new Set(confirmed.acceptedBy), new Set(['alice', 'bob']));
  assert.equal((await f.call('respondDatePlan', { version: 1, response: 'confirm' }, 'bob')).plan.state, 'confirmed');
});
test('editing creates a new version and discards old consent; stale confirmations and writes fail', async () => {
  const f = fixture(); await f.call('proposeDatePlan', proposal); await f.call('respondDatePlan', { version: 1, response: 'confirm' }, 'bob');
  const changed = (await f.call('proposeDatePlan', { ...proposal, expectedVersion: 1, clientId: 'date_proposal_67890', venue: 'Another public cafe' })).plan;
  assert.equal(changed.version, 2); assert.equal(changed.state, 'proposed'); assert.deepEqual(changed.acceptedBy, ['alice']);
  await assert.rejects(f.call('respondDatePlan', { version: 1, response: 'confirm' }, 'bob'), { status: 409 });
  await assert.rejects(f.call('proposeDatePlan', { ...proposal, clientId: 'date_proposal_stale' }), { status: 409 });
});
test('proposal retries are idempotent and cannot reuse identifiers with changed details', async () => {
  const f = fixture(); const first = await f.call('proposeDatePlan', proposal); assert.deepEqual(await f.call('proposeDatePlan', proposal), first);
  await assert.rejects(f.call('proposeDatePlan', { ...proposal, note: 'Changed' }), { status: 409 });
});
test('either member may cancel, decline prevents confirmation, and new plans remain possible', async () => {
  const f = fixture(); await f.call('proposeDatePlan', proposal);
  assert.equal((await f.call('respondDatePlan', { version: 1, response: 'decline' }, 'bob')).plan.state, 'declined');
  await assert.rejects(f.call('respondDatePlan', { version: 1, response: 'confirm' }, 'bob'), { status: 409 });
  await f.call('proposeDatePlan', { ...proposal, expectedVersion: 1, clientId: 'date_proposal_new12' }, 'bob');
  assert.equal((await f.call('cancelDatePlan', { version: 2 })).plan.state, 'cancelled');
  assert.equal((await f.call('cancelDatePlan', { version: 2 }, 'bob')).plan.state, 'cancelled');
});
test('outsiders, blocks and ended matches cannot read or mutate plans', async () => {
  for (const state of ['outsider', 'blocked', 'ended']) {
    const f = fixture(); await f.call('proposeDatePlan', proposal);
    if (state === 'blocked') f.records.set('users/bob/blocks/alice', {});
    if (state === 'ended') f.records.set(`matches/${matchId}`, { memberUids: ['alice', 'bob'], state: 'unmatched' });
    const uid = state === 'outsider' ? 'stranger' : 'alice';
    for (const [action, data] of [['getDatePlan', {}], ['proposeDatePlan', { ...proposal, expectedVersion: 1, clientId: 'date_proposal_new12' }], ['respondDatePlan', { version: 1, response: 'confirm' }], ['cancelDatePlan', { version: 1 }]]) await assert.rejects(f.call(action, data, uid), { status: 403 });
  }
});
test('unmatching or either block flow cancels the stored plan atomically', async () => {
  for (const action of ['unmatchConversation', 'blockConversation', 'blockProfile']) {
    const f = fixture(); await f.call('proposeDatePlan', proposal); await f.call('respondDatePlan', { version: 1, response: 'confirm' }, 'bob');
    if (action === 'blockProfile') await handleSafety({ ...f.common, uid: 'alice', action, data: { targetUid: 'bob', matchId } });
    else await handleChat({ ...f.common, uid: 'alice', action, data: { matchId } });
    assert.equal(f.records.get(`matches/${matchId}/datePlans/current`).state, 'cancelled');
    await assert.rejects(f.call('getDatePlan'), { status: 403 });
  }
});
test('date plans reject past times, invalid budgets, missing public-place confirmation and overlong notes', async () => {
  const f = fixture();
  for (const patch of [{ startsAt: new Date(1000000).toISOString() }, { startsAt: '2026-01-01' }, { budgetPerPerson: -1 }, { budgetPerPerson: 10.5 }, { publicPlace: false }, { note: 'x'.repeat(301) }, { venue: '' }, { city: '' }]) await assert.rejects(f.call('proposeDatePlan', { ...proposal, ...patch }), { status: 400 });
  assert.equal(localPlanTime('2026-02-30', '15:00'), null); assert.equal(localPlanTime('2026-12-01', '25:00'), null);
  assert.ok(localPlanTime('2026-12-01', '15:30')?.endsWith('Z'));
});

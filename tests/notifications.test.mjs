import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { deliverNotification, handleNotifications, processNotificationQueue } from '../netlify/functions/lib/notifications.mjs';

const token = 'ExpoPushToken[test_device_token_12345]';
const deviceId = createHash('sha256').update(token).digest('hex');
function fixture() {
  const records = new Map([
    ['matches/match1', { memberUids: ['alice', 'bob'], state: 'active' }],
    ['users/bob/notificationSettings/preferences', { messages: true, matches: true }],
    [`pushDevices/${deviceId}`, { uid: 'bob', token, enabled: true, expiresAt: 10000000 }],
    ['notificationEvents/event1', { matchId: 'match1', recipient: 'bob', kind: 'message', state: 'pending', attempts: 0, createdAt: 1000, retryAt: 1000, leaseUntil: 0 }],
  ]);
  function doc(path) { return { path, id: path.split('/').pop(), get: async () => ({ id: path.split('/').pop(), ref: doc(path), exists: records.has(path), data: () => records.get(path), get: key => records.get(path)?.[key] }), set: async (value, options) => records.set(path, options?.merge ? { ...records.get(path), ...value } : value) }; }
  function collection(path, field, value, max = 100) { return {
    where: (key, _, selected) => collection(path, key, selected, max), limit: size => collection(path, field, value, size),
    get: async () => {
      const paths = [...records].filter(([key, row]) => key.startsWith(`${path}/`) && key.split('/').length === path.split('/').length + 1 && (!field || row[field] === value)).slice(0, max);
      return { docs: await Promise.all(paths.map(([key]) => doc(key).get())) };
    },
  }; }
  const db = { doc, collection, runTransaction: async fn => {
    const writes = [];
    const result = await fn({ get: ref => ref.get(), set: (ref, value, options) => writes.push(() => ref.set(value, options)), create: (ref, value) => { assert.ok(!records.has(ref.path)); writes.push(() => ref.set(value)); } });
    for (const write of writes) await write();
    return result;
  } };
  let sent = [];
  const fetchImpl = async (_, options) => { sent.push(JSON.parse(options.body)); return { ok: true, json: async () => ({ data: [{ status: 'ok', id: 'ticket1' }] }) }; };
  const deliver = (extra = {}) => deliverNotification({ db, eventId: 'event1', env: { RILVA_PUSH_ENABLED: 'true' }, fetchImpl, now: () => 5000, ...extra });
  const setting = (action, data, uid = 'bob') => handleNotifications({ action, data, uid, db, rate: async () => {}, now: () => 5000 });
  return { db, records, deliver, setting, sent };
}

test('generic notifications omit message text and names, and submitted events are not resent', async () => {
  const f = fixture(); await f.deliver(); await f.deliver();
  assert.equal(f.sent.length, 1);
  assert.equal(f.sent[0][0].body, 'You have a new message.');
  assert.equal(f.records.get('notificationEvents/event1').state, 'submitted');
  assert.equal(f.records.get('pushReceipts/ticket1').state, 'pending');
});

test('blocking, unmatching and opting out cancel queued alerts', async () => {
  for (const setup of [f => f.records.set('users/alice/blocks/bob', {}), f => f.records.get('matches/match1').state = 'unmatched', f => f.records.get('users/bob/notificationSettings/preferences').messages = false]) {
    const f = fixture(); setup(f); await f.deliver();
    assert.equal(f.sent.length, 0); assert.equal(f.records.get('notificationEvents/event1').state, 'cancelled');
  }
});

test('device transfer and unregister prevent a prior account from receiving alerts', async () => {
  const f = fixture();
  await f.setting('registerPushDevice', { token, platform: 'android' }, 'alice');
  await f.setting('unregisterPushDevice', { token }, 'bob');
  assert.equal(f.records.get(`pushDevices/${deviceId}`).uid, 'alice');
  assert.equal(f.records.get(`pushDevices/${deviceId}`).enabled, true);
  await f.deliver(); assert.equal(f.sent.length, 0);
  await f.setting('unregisterPushDevice', { token }, 'alice');
  assert.equal(f.records.get(`pushDevices/${deviceId}`).enabled, false);
});

test('provider failures are retained for retry without throwing into chat', async () => {
  const f = fixture();
  assert.equal((await f.deliver({ fetchImpl: async () => { throw new Error('offline'); } })).retry, true);
  assert.equal(f.records.get('notificationEvents/event1').state, 'pending');
  assert.ok(f.records.get('notificationEvents/event1').retryAt > 5000);
});

test('invalid device tokens are disabled on immediate provider rejection', async () => {
  const f = fixture();
  await f.deliver({ fetchImpl: async () => ({ ok: true, json: async () => ({ data: [{ status: 'error', details: { error: 'DeviceNotRegistered' } }] }) }) });
  assert.equal(f.records.get(`pushDevices/${deviceId}`).enabled, false);
});

test('expired events, disabled devices and disabled rollout do not send', async () => {
  const f = fixture();
  await f.deliver({ env: {} }); assert.equal(f.sent.length, 0);
  await f.deliver({ now: () => 7200000 });
  assert.equal(f.records.get('notificationEvents/event1').state, 'expired');
  const g = fixture(); g.records.get(`pushDevices/${deviceId}`).enabled = false;
  await g.deliver(); assert.equal(g.sent.length, 0);
});

test('a live claim prevents concurrent duplicate submissions', async () => {
  const f = fixture(); f.records.get('notificationEvents/event1').leaseUntil = 10000;
  await f.deliver(); assert.equal(f.sent.length, 0);
});

test('receipt errors disable uninstalled devices', async () => {
  const f = fixture(); await f.deliver();
  await processNotificationQueue({ db: f.db, env: { RILVA_PUSH_ENABLED: 'true' }, now: () => 1000000, fetchImpl: async () => ({ ok: true, json: async () => ({ data: { ticket1: { status: 'error', details: { error: 'DeviceNotRegistered' } } } }) }) });
  assert.equal(f.records.get(`pushDevices/${deviceId}`).enabled, false);
  assert.equal(f.records.get('pushReceipts/ticket1').state, 'error');
});

test('notification preferences default to off and reject invalid types', async () => {
  const f = fixture();
  assert.deepEqual(await f.setting('getNotificationPreferences', {}, 'alice'), { messages: false, matches: false });
  await assert.rejects(f.setting('setNotificationPreferences', { messages: 'yes', matches: true }), { status: 400 });
  await assert.rejects(f.setting('registerPushDevice', { token: 'invalid', platform: 'android' }), { status: 400 });
});

test('Soundtrack rechecks the ritual, weekly response and notification consent at delivery', async () => {
  for (const reason of ['active', 'paused', 'skipped', 'picked', 'blocked', 'off']) {
    const f = fixture();
    Object.assign(f.records.get('notificationEvents/event1'), { kind: 'soundtrack', week: 0 });
    f.records.get('matches/match1').soundtrack = { state: reason === 'paused' ? 'paused' : 'active' };
    f.records.set('matches/match1/soundtrackWeeks/0', {
      picks: [{ uid: 'alice', title: 'Private song' }, ...(reason === 'picked' ? [{ uid: 'bob' }] : [])],
      skipped: reason === 'skipped' ? ['bob'] : [],
    });
    if (reason === 'off') f.records.get('users/bob/notificationSettings/preferences').messages = false;
    if (reason === 'blocked') f.records.set('users/bob/blocks/alice', {});
    await f.deliver();
    assert.equal(f.sent.length, reason === 'active' ? 1 : 0);
    assert.ok(!JSON.stringify(f.sent).includes('Private song'));
  }
});

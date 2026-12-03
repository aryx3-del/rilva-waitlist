import test from 'node:test';
import assert from 'node:assert/strict';
import { handleSandboxCheckout } from '../netlify/functions/lib/checkout.mjs';
import { testStore } from './helpers/store.mjs';

test('sandbox orders use server prices, isolate accounts and never grant membership', async () => {
  const { db, records } = testStore();
  let time = 1000;
  const config = { db, rate: async () => {}, env: { RILVA_CHECKOUT_SANDBOX: 'true' }, now: () => time };
  const call = (action, data, uid = 'alice', overrides = {}) => handleSandboxCheckout({ ...config, action, data, uid, ...overrides });
  const request = { requestId: '00000000-0000-4000-8000-000000000001', plan: 'plus', period: 'annual', amountPaise: 1 };
  await assert.rejects(call('createSandboxOrder', request, 'alice', { env: {} }), { status: 503 });
  await assert.rejects(call('createSandboxOrder', { ...request, plan: 'pro' }), { status: 400 });
  const order = await call('createSandboxOrder', request);
  assert.equal(order.amountPaise, 939900);
  assert.equal(order.status, 'pending');
  assert.match(order.testQr, /^data:image\/png;base64,iVBORw0KGgo/);
  assert.equal(records.get('users/alice/sandboxOrders/' + order.id).testQr, undefined);
  assert.deepEqual(await call('createSandboxOrder', request), order);
  await assert.rejects(call('createSandboxOrder', { ...request, period: 'monthly' }), { status: 409 });
  const reference = { orderId: order.id };
  await assert.rejects(call('simulateSandboxPayment', reference, 'bob'), { status: 404 });
  const paid = await call('simulateSandboxPayment', reference);
  assert.equal(paid.status, 'simulated_success');
  assert.equal(paid.testQr, undefined);
  assert.deepEqual(await call('simulateSandboxPayment', reference), paid);
  assert.deepEqual(await call('getSandboxOrder', reference), paid);
  const second = await call('createSandboxOrder', { ...request, requestId: '00000000-0000-4000-8000-000000000002' });
  time = second.expiresAtMs;
  assert.equal((await call('simulateSandboxPayment', { orderId: second.id })).status, 'expired');
  assert.ok([...records.keys()].every(path => path.startsWith('users/alice/sandboxOrders/')));
});

test('QR replacement is atomic and repeating it returns the same new QR', async () => {
  const { db } = testStore();
  let time = 1000;
  const env = { RILVA_CHECKOUT_SANDBOX: 'true' };
  const call = (action, data, uid = 'alice') => handleSandboxCheckout({ action, data, uid, db, env, rate: async () => {}, now: () => time });
  const input = { plan: 'plus', period: 'monthly', requestId: '00000000-0000-4000-8000-000000000011' };
  const first = await call('createSandboxOrder', input);
  time = first.expiresAtMs;
  const replacement = { ...input, replacesOrderId: first.id, requestId: '00000000-0000-4000-8000-000000000012' };
  await assert.rejects(call('createSandboxOrder', replacement, 'bob'), { status: 404 });
  const next = await call('createSandboxOrder', replacement);
  assert.notEqual(next.id, first.id);
  assert.notEqual(next.testQr, first.testQr);
  assert.ok(next.expiresAtMs > first.expiresAtMs);
  assert.deepEqual(await call('createSandboxOrder', replacement), next);
  const previous = await call('simulateSandboxPayment', { orderId: first.id });
  assert.equal(previous.status, 'replaced');
  assert.equal(previous.testQr, undefined);
  const result = await call('simulateSandboxPayment', { orderId: next.id });
  assert.equal(result.status, 'simulated_success');
  await assert.rejects(call('createSandboxOrder', {
    ...replacement, replacesOrderId: next.id, requestId: '00000000-0000-4000-8000-000000000013',
  }), { status: 409 });
});

test('card and Apple Pay sandbox orders keep their method and never produce a QR', async () => {
  const legacy = {
    id: 'ab'.repeat(16), mode: 'sandbox', plan: 'plus', period: 'monthly', amountPaise: 139900,
    currency: 'INR', status: 'pending', expiresAtMs: 10000,
  };
  const { db, records } = testStore([[`users/alice/sandboxOrders/${legacy.id}`, legacy]]);
  const call = (action, data) => handleSandboxCheckout({
    action, data, uid: 'alice', db, env: { RILVA_CHECKOUT_SANDBOX: 'true' }, rate: async () => {}, now: () => 1000,
  });
  const input = { plan: 'plus', period: 'monthly', requestId: '00000000-0000-4000-8000-000000000021' };
  await assert.rejects(call('createSandboxOrder', { ...input, method: 'wallet' }), { status: 400 });
  const card = await call('createSandboxOrder', { ...input, method: 'card' });
  assert.equal(card.method, 'card');
  assert.equal(card.testQr, undefined);
  await assert.rejects(call('createSandboxOrder', { ...input, method: 'apple-pay' }), { status: 409 });

  const next = { ...input, requestId: '00000000-0000-4000-8000-000000000022' };
  await assert.rejects(call('createSandboxOrder', { ...next, replacesOrderId: card.id }), { status: 409 });
  await assert.rejects(call('createSandboxOrder', { ...next, method: 'apple-pay', replacesOrderId: legacy.id }), { status: 400 });
  const wallet = await call('createSandboxOrder', { ...next, method: 'apple-pay' });
  assert.equal(wallet.method, 'apple-pay');
  assert.equal(wallet.amountPaise, 139900);
  assert.equal(wallet.testQr, undefined);

  for (const order of [card, wallet]) {
    const result = await call('simulateSandboxPayment', { orderId: order.id });
    assert.equal(result.status, 'simulated_success');
    assert.equal(result.method, order.method);
    assert.equal(result.testQr, undefined);
  }
  assert.match((await call('getSandboxOrder', { orderId: legacy.id })).testQr, /^data:image\/png;base64,/);
  assert.ok([...records.keys()].every(path => path.startsWith('users/alice/sandboxOrders/')));
});

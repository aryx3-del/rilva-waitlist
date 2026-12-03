import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectPlaySubscription, playAccountId } from '../netlify/functions/lib/play-billing.mjs';

test('Play test verification requires matching account, eligible product and unexpired access', () => {
  const uid = 'preview-user';
  const now = Date.parse('2026-11-28T12:00:00Z');
  const purchase = {
    testPurchase: {},
    externalAccountIdentifiers: { obfuscatedExternalAccountId: playAccountId(uid) },
    subscriptionState: 'SUBSCRIPTION_STATE_ACTIVE',
    lineItems: [{ productId: 'rilva_plus', offerDetails: { basePlanId: 'annual' }, expiryTime: '2027-11-28T12:00:00Z' }],
  };
  assert.equal(inspectPlaySubscription(purchase, uid, now).tier, 'plus');
  assert.throws(() => inspectPlaySubscription(purchase, 'different-user', now), { status: 403 });
  assert.throws(() => inspectPlaySubscription({ ...purchase, testPurchase: undefined }, uid, now), { status: 422 });
  assert.deepEqual(inspectPlaySubscription({ ...purchase, subscriptionState: 'SUBSCRIPTION_STATE_PENDING' }, uid, now), { status: 'inactive' });
  assert.deepEqual(inspectPlaySubscription(purchase, uid, Date.parse('2027-11-28T12:00:00Z')), { status: 'inactive' });
});

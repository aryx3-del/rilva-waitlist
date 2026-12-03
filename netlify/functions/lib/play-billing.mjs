import { createHash } from 'node:crypto';
import { GoogleAuth } from 'google-auth-library';

const PACKAGE = 'com.rilva.app';
const scope = 'https://www.googleapis.com/auth/androidpublisher';
const products = new Map([
  ['rilva_plus', { tier: 'plus', plans: ['monthly', 'annual'] }],
  ['rilva_pro', { tier: 'pro', plans: ['monthly'] }],
]);
const fail = (status, message) => Object.assign(new Error(message), { status });

export const playAccountId = uid => createHash('sha256').update('rilva-play:' + uid).digest('hex');

export function inspectPlaySubscription(purchase, uid, now = Date.now()) {
  if (!purchase?.testPurchase || typeof purchase.testPurchase !== 'object') {
    throw fail(422, 'Use a Play license tester purchase.');
  }
  if (purchase.externalAccountIdentifiers?.obfuscatedExternalAccountId !== playAccountId(uid)) {
    throw fail(403, 'This test purchase isn’t linked to your Rilva account.');
  }
  if (!['SUBSCRIPTION_STATE_ACTIVE', 'SUBSCRIPTION_STATE_IN_GRACE_PERIOD', 'SUBSCRIPTION_STATE_CANCELED'].includes(purchase.subscriptionState)) {
    return { status: 'inactive' };
  }
  const matches = (purchase.lineItems || []).flatMap(item => {
    const product = products.get(item.productId);
    const basePlan = item.offerDetails?.basePlanId;
    const expiresAtMs = Date.parse(item.expiryTime);
    if (!product?.plans.includes(basePlan) || !(expiresAtMs > now)) return [];
    return [{ tier: product.tier, basePlan, expiresAtMs }];
  });
  if (matches.length !== 1) return { status: 'inactive' };
  return { status: 'verified', ...matches[0] };
}

// Read-only test check. Fulfillment and acknowledgment belong to the future
// purchase lifecycle handler and must be released together.
export async function checkPlayTestPurchase({ token, uid, env, now, rate }) {
  if (env.RILVA_PLAY_TEST_CHECK !== 'true' || !env.PLAY_BILLING_SERVICE_ACCOUNT_JSON) {
    throw fail(503, 'Play Billing testing is unavailable.');
  }
  if (typeof token !== 'string' || !/^[\x21-\x7e]{1,2048}$/.test(token)) {
    throw fail(400, 'Enter a valid test purchase token.');
  }
  await rate('play-test-check', 8, 60000);
  let purchase;
  try {
    const auth = new GoogleAuth({ credentials: JSON.parse(env.PLAY_BILLING_SERVICE_ACCOUNT_JSON), scopes: [scope] });
    const client = await auth.getClient();
    const { data } = await client.request({
      url: `https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${PACKAGE}/purchases/subscriptionsv2/tokens/${encodeURIComponent(token)}`,
      timeout: 10000,
    });
    purchase = data;
  } catch (error) {
    if ([400, 404, 410].includes(error.response?.status)) throw fail(422, 'Google Play couldn’t find this test subscription.');
    throw fail(503, 'Google Play verification is temporarily unavailable.');
  }
  return inspectPlaySubscription(purchase, uid, now());
}

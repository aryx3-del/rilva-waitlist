import { createHash } from 'node:crypto';
import QRCode from 'qrcode';

const catalog = new Map([
  ['plus:monthly', 139900],
  ['plus:annual', 939900],
  ['pro:monthly', 279900],
]);
const methods = new Set(['upi', 'card', 'apple-pay']);
const lifetimeMs = 15 * 60 * 1000;
const uidPattern = /^[A-Za-z0-9_-]{1,128}$/;
const idPattern = /^[a-f0-9]{32}$/;
const requestPattern = /^[0-9a-f-]{36}$/i;
const fail = (status, message) => Object.assign(new Error(message), { status });

export const checkoutActions = ['createSandboxOrder', 'getSandboxOrder', 'simulateSandboxPayment'];

export async function handleSandboxCheckout({ action, data, uid, db, env, rate, now }) {
  if (env.RILVA_CHECKOUT_SANDBOX !== 'true') throw fail(503, 'Checkout sandbox is unavailable.');
  if (!uidPattern.test(uid)) throw fail(400, 'Invalid account.');
  const creating = action === 'createSandboxOrder';
  const simulating = action === 'simulateSandboxPayment';
  if (!checkoutActions.includes(action)) throw fail(400, 'Invalid checkout action.');
  const plan = data.plan;
  const period = data.period;
  const method = data.method === undefined ? 'upi' : data.method;
  const amountPaise = typeof plan === 'string' && typeof period === 'string' ? catalog.get(plan + ':' + period) : undefined;
  const replaces = creating ? data.replacesOrderId ?? null : null;
  if (creating && (!amountPaise || typeof data.requestId !== 'string' || !requestPattern.test(data.requestId))) {
    throw fail(400, 'Choose a valid plan and payment period.');
  }
  if (creating && !methods.has(method)) throw fail(400, 'Choose a valid payment method.');
  const id = creating
    ? createHash('sha256').update(uid + ':' + data.requestId).digest('hex').slice(0, 32)
    : data.orderId;
  if (typeof id !== 'string' || !idPattern.test(id)) throw fail(400, 'Invalid order reference.');
  if (replaces !== null && (method !== 'upi' || typeof replaces !== 'string' || !idPattern.test(replaces) || replaces === id)) {
    throw fail(400, 'Invalid QR replacement reference.');
  }
  await rate(creating ? 'sandbox-create-order' : 'sandbox-order-status', creating ? 12 : 45, 60000);
  const ref = db.doc(`users/${uid}/sandboxOrders/${id}`);

  const result = await db.runTransaction(async tx => {
    const snapshot = await tx.get(ref);
    const time = now();
    if (!snapshot.exists) {
      if (!creating) throw fail(404, 'Order not found.');
      if (replaces) {
        const priorRef = db.doc(`users/${uid}/sandboxOrders/${replaces}`);
        const prior = (await tx.get(priorRef)).data();
        if (!prior) throw fail(404, 'Order not found.');
        if ((prior.method ?? 'upi') !== 'upi' || !['pending', 'expired'].includes(prior.status) || prior.plan !== plan || prior.period !== period) {
          throw fail(409, 'This QR can’t be replaced. Check the order status.');
        }
        tx.set(priorRef, { ...prior, status: 'replaced' });
      }
      const order = { id, mode: 'sandbox', plan, period, method, amountPaise, currency: 'INR', status: 'pending', expiresAtMs: time + lifetimeMs };
      if (replaces) order.replacesOrderId = replaces;
      tx.create(ref, order);
      return order;
    }
    const order = snapshot.data();
    if (creating && (order.plan !== plan || order.period !== period || (order.method ?? 'upi') !== method || (order.replacesOrderId ?? null) !== replaces)) {
      throw fail(409, 'This request already belongs to another checkout order.');
    }
    if (order.status !== 'pending') return order;
    if (order.expiresAtMs <= time) {
      const expired = { ...order, status: 'expired' };
      tx.set(ref, expired);
      return expired;
    }
    if (!simulating) return order;
    // Sandbox status only. This never changes membership or records a transfer.
    const simulated = { ...order, status: 'simulated_success' };
    tx.set(ref, simulated);
    return simulated;
  });
  if (result.status !== 'pending' || (result.method ?? 'upi') !== 'upi') return result;
  const label = `RILVAPAY TEST ONLY | Order ${result.id} | INR ${(result.amountPaise / 100).toFixed(2)} | NO PAYMENT`;
  const testQr = await QRCode.toDataURL(label, { type: 'image/png', width: 256, margin: 4, errorCorrectionLevel: 'M' });
  return { ...result, testQr };
}

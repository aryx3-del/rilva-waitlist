import { createHmac, randomBytes } from 'node:crypto';
import { isIP } from 'node:net';

const MINUTE = 60000;
const COOLDOWN = 2 * MINUTE;
const MAX_CLIENTS = 4096;
const metrics = ['unauthorized', 'denied', 'invalid', 'limited', 'serverErrors'];
const freshCounts = () => ({ unauthorized: 0, denied: 0, invalid: 0, limited: 0, serverErrors: 0 });
function metric(status) {
  if (status === 401) return 'unauthorized';
  if (status === 403) return 'denied';
  if ([400, 405, 413, 415].includes(status)) return 'invalid';
  if (status === 429) return 'limited';
  if (status >= 500) return 'serverErrors';
}

// Per warm function instance. The adaptive baseline is for staff alerts only.
// No request content, identifiers or client-supplied headers enter an alert.
export function monitorTraffic(endpoint, handler, { now = Date.now, warn = console.warn } = {}) {
  const secret = randomBytes(32);
  const clients = new Map();
  const baseline = freshCounts();
  let minute = Math.floor(now() / MINUTE);
  let counts = freshCounts(), alerted = new Set(), samples = 0, swept = 0;

  function observe(status, time) {
    const next = Math.floor(time / MINUTE);
    if (next > minute) {
      if (next - minute > 1) {
        Object.assign(baseline, freshCounts());
        samples = 0;
      } else {
        for (const key of metrics) {
          if (!alerted.has(key)) baseline[key] = samples ? 0.8 * baseline[key] + 0.2 * counts[key] : counts[key];
        }
        samples++;
      }
      minute = next; counts = freshCounts(); alerted = new Set();
    }
    const key = metric(status);
    if (!key) return;
    counts[key]++;
    const floor = key === 'serverErrors' ? 5 : 20;
    const threshold = samples >= 3 ? Math.max(floor, Math.ceil(baseline[key] + 4 * Math.sqrt(baseline[key] + 1))) : floor;
    if (counts[key] >= threshold && !alerted.has(key)) {
      alerted.add(key);
      warn('rilva.traffic.alert', { endpoint, signal: key, count: counts[key], threshold, minute });
    }
  }

  return async (request, context) => {
    // OPTIONS still follows the handler's origin policy during a cooldown.
    const time = now();
    if (time - swept >= MINUTE) {
      for (const [id, row] of clients) if (row.expires <= time) clients.delete(id);
      swept = time;
    }
    const ip = context?.ip;
    const id = typeof ip === 'string' && isIP(ip) && request.method !== 'OPTIONS'
      ? createHmac('sha256', secret).update(ip).digest('hex') : null;
    const until = clients.get(id)?.blockedUntil;
    if (until > time) {
      observe(429, time);
      return Response.json({ error: { message: 'Too many invalid requests. Please try again shortly.' } }, {
        status: 429, headers: { 'retry-after': String(Math.ceil((until - time) / 1000)), 'cache-control': 'no-store' },
      });
    }
    let response;
    try { response = await handler(request, context); }
    catch (error) { observe(500, now()); throw error; }
    const end = now();
    observe(response.status, end);
    // Count only invalid methods, oversized bodies and unsupported media types.
    // Expired sessions, blocked matches and ordinary form errors are common.
    if (id && [405, 413, 415].includes(response.status)) {
      let row = clients.get(id);
      if (!row || row.expires <= end) {
        if (!row && clients.size >= MAX_CLIENTS) return response;
        row = { count: 0, expires: end + MINUTE, blockedUntil: 0 };
        clients.set(id, row);
      }
      if (!row.blockedUntil && ++row.count >= 20) {
        row.blockedUntil = end + COOLDOWN;
        row.expires = row.blockedUntil;
      }
    }
    return response;
  };
}

import test from 'node:test';
import assert from 'node:assert/strict';
import { monitorTraffic } from '../netlify/functions/lib/traffic-monitor.mjs';

function fixture() {
  let time = 60000, calls = 0, status = 200;
  const alerts = [];
  const handle = monitorTraffic('dating', async () => { calls++; return new Response(null, { status }); },
    { now: () => time, warn: (...args) => alerts.push(args) });
  return { alerts, calls: () => calls, set: value => { status = value; }, tick: ms => { time += ms; },
    run: (ip, method = 'POST') => handle(new Request('https://example.invalid', { method, headers: { 'x-forwarded-for': '192.0.2.10' } }), { ip }) };
}

test('protocol failures cause a bounded client cooldown, with preflight and other clients unaffected', async () => {
  const f = fixture(); f.set(415);
  for (let i = 0; i < 20; i++) await f.run('192.0.2.10');
  f.set(200);
  const limited = await f.run('192.0.2.10');
  assert.equal(limited.status, 429); assert.equal(limited.headers.get('retry-after'), '120');
  assert.equal(f.calls(), 20);
  for (const [ip, method] of [['192.0.2.11','POST'], ['192.0.2.10','OPTIONS'], [undefined,'POST']]) assert.equal((await f.run(ip, method)).status, 200);
  f.tick(120000); assert.equal((await f.run('192.0.2.10')).status, 200);
});

test('auth failures raise aggregate alerts without locking ordinary users or logging client identity', async () => {
  const f = fixture(); f.set(401);
  for (let i = 0; i < 40; i++) assert.equal((await f.run('192.0.2.10')).status, 401);
  assert.equal(f.alerts.length,1);
  assert.deepEqual(Object.keys(f.alerts[0][1]).sort(), ['endpoint','signal','count','threshold','minute'].sort());
  assert.equal(f.alerts[0][1].signal,'unauthorized');
  f.set(200); assert.equal((await f.run('192.0.2.10')).status,200);
});

test('baseline adapts to steady traffic and alerts on a later spike without denying service', async () => {
  const f = fixture(); f.set(403);
  for (let minute = 0; minute < 3; minute++) {
    for (let i=0;i<16;i++) await f.run(undefined);
    f.tick(60000);
  }
  for(let i=0;i<40;i++) await f.run(undefined);
  assert.equal(f.alerts.length,1); assert.ok(f.alerts[0][1].threshold > 20);
  f.tick(180000); f.set(503);
  for(let i=0;i<5;i++) await f.run(undefined);
  assert.equal(f.alerts[1][1].signal,'serverErrors');
});

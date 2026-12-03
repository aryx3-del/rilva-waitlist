import test from 'node:test';
import assert from 'node:assert/strict';
import { handleChat } from '../netlify/functions/lib/chat.mjs';

const id = 'a'.repeat(40);
const root = `matches/${id}`;
function fixture(options = {}) {
  const records = new Map([[root, { memberUids: ['alice', 'bob'], state: 'active' }], ['datingProfiles/alice', { name: 'Alice' }], ['datingProfiles/bob', { name: 'Bob' }]]);
  const messageQueries = [];
  const snapshot = path => ({ id: path.split('/').pop(), exists: records.has(path), data: () => records.get(path), get: key => records.get(path)?.[key] });
  function collection(path, options = {}) {
    return { path, options, doc: key => doc(`${path}/${key}`),
      orderBy: (key, direction) => collection(path, { ...options, order: { key, direction } }),
      startAfter: cursor => collection(path, { ...options, cursor }),
      where: (_, __, uid) => collection(path, { ...options, uid }),
      limit: limit => collection(path, { ...options, limit }),
      get: async () => {
        if (path === `${root}/messages`) messageQueries.push(options);
        let entries = [...records].filter(([key]) => key.startsWith(`${path}/`) && key.slice(path.length + 1).split('/').length === 1);
        if (options.uid) entries = entries.filter(([, value]) => value.memberUids?.includes(options.uid));
        if (options.order) {
          const { key, direction } = options.order;
          const order = direction === 'desc' ? -1 : 1;
          entries.sort((a, b) => order * (a[1][key] - b[1][key]));
          if (options.cursor !== undefined) entries = entries.filter(([, value]) => order * (value[key] - options.cursor) > 0);
        }
        const docs = entries.slice(0, options.limit || Infinity).map(([key]) => snapshot(key));
        return { docs, size: docs.length };
      },
    };
  }
  function doc(path) { return { path, id: path.split('/').pop(), collection: name => collection(`${path}/${name}`), get: async () => snapshot(path) }; }
  const db = { doc, collection, runTransaction: async fn => {
    const writes = [];
    const result = await fn({ get: ref => ref.get(), create: (ref, value) => { assert.ok(!records.has(ref.path)); writes.push([ref, value]); }, set: (ref, value) => writes.push([ref, value]) });
    for (const [ref, value] of writes) records.set(ref.path, { ...records.get(ref.path), ...value });
    return result;
  } };
  const call = (action, data = {}, uid = 'alice') => handleChat({ action, data: { matchId: id, ...data }, uid, db, ...options, rate: async () => {}, FieldValue: { serverTimestamp: () => ({ toDate: () => new Date('2026-11-20T12:00:00Z') }) } });
  const send = (uid, suffix, text = 'Hello') => call('sendMessage', { clientId: `message_${suffix.padStart(12, '0')}`, text }, uid);
  return { records, call, send, messageQueries };
}

test('messages persist with server-derived sender and unread counts', async () => {
  const f = fixture();
  await f.send('alice', '1');
  const page = await f.call('listMessages', {}, 'bob');
  assert.equal(page.messages[0].senderUid, 'alice');
  assert.equal(page.readThrough, 1);
  const inbox = await f.call('listConversations', {}, 'bob');
  assert.equal(inbox.conversations[0].unread, 1);
  await f.call('markConversationRead', { readThrough: page.readThrough }, 'bob');
  assert.equal((await f.call('listConversations', {}, 'bob')).conversations[0].unread, 0);
});

test('retry uses the same message and sequence; changed text with the same key is rejected', async () => {
  const f = fixture();
  const first = await f.send('alice', '1');
  const retried = await f.send('alice', '1');
  assert.equal(retried.id, first.id);
  assert.equal(retried.sequence, first.sequence);
  assert.equal((await f.call('listMessages')).messages.length, 1);
  await assert.rejects(f.send('alice', '1', 'Different'), { status: 409 });
});

test('foreign users cannot read, send, mark read, block, or unmatch', async () => {
  const f = fixture();
  for (const action of ['listMessages', 'sendMessage', 'markConversationRead', 'blockConversation', 'unmatchConversation']) await assert.rejects(f.call(action, {}, 'stranger'), { status: 403 });
});

test('existing blocks in either direction prevent all thread access and inbox previews', async () => {
  for (const path of ['users/alice/blocks/bob', 'users/bob/blocks/alice']) {
    const f = fixture(); f.records.set(path, {});
    await assert.rejects(f.call('listMessages'), { status: 403 });
    await assert.rejects(f.send('alice', '1'), { status: 403 });
    assert.equal((await f.call('listConversations')).conversations.length, 0);
  }
});

test('blocking revokes both participants and creates the block record', async () => {
  const f = fixture(); await f.send('alice', '1'); await f.call('blockConversation');
  assert.ok(f.records.has('users/alice/blocks/bob'));
  for (const uid of ['alice', 'bob']) {
    await assert.rejects(f.call('listMessages', {}, uid), { status: 403 });
    await assert.rejects(f.send(uid, '2'), { status: 403 });
  }
  await assert.rejects(f.send('alice', '1'), { status: 403 });
});

test('unmatching ends the thread without falsely creating a block', async () => {
  const f = fixture(); await f.call('unmatchConversation');
  assert.equal(f.records.get(root).state, 'unmatched');
  assert.ok(!f.records.has('users/alice/blocks/bob'));
  await assert.rejects(f.send('bob', '1'), { status: 403 });
});

test('pagination returns disjoint ordered pages without losing messages', async () => {
  const f = fixture();
  for (let n = 1; n <= 43; n++) await f.send('alice', String(n));
  const latest = await f.call('listMessages');
  assert.equal(latest.messages.length, 40); assert.equal(latest.hasMore, true);
  const earlier = await f.call('listMessages', { before: latest.before });
  assert.equal(earlier.messages.length, 3); assert.equal(earlier.hasMore, false);
  assert.deepEqual([...earlier.messages, ...latest.messages].map(x => x.sequence), Array.from({ length: 43 }, (_, n) => n + 1));
});

test('incremental reads catch up in order and keep older pagination independent', async () => {
  const f = fixture();
  const sequences = result => result.messages.map(message => message.sequence);
  const empty = await f.call('listMessages');
  assert.equal(empty.nextAfter, 0);
  for (let n = 1; n <= 46; n++) await f.send('alice', String(n));
  const latest = await f.call('listMessages');
  assert.equal(latest.nextAfter, 46);
  assert.equal(latest.hasMore, true);
  const older = await f.call('listMessages', { before: latest.before });
  assert.deepEqual(sequences(older), [1, 2, 3, 4, 5, 6]);
  for (let n = 47; n <= 91; n++) await f.send('bob', String(n));
  const first = await f.call('listMessages', { after: latest.nextAfter });
  const final = await f.call('listMessages', { after: first.nextAfter });
  assert.equal(first.hasNewer, true);
  assert.equal(first.hasMore, false);
  assert.equal(final.hasNewer, false);
  assert.deepEqual([...sequences(first), ...sequences(final)], Array.from({ length: 45 }, (_, n) => n + 47));
  const queriesBeforeIdlePoll = f.messageQueries.length;
  const caughtUp = await f.call('listMessages', { after: final.nextAfter });
  assert.deepEqual(caughtUp.messages, []);
  assert.equal(caughtUp.nextAfter, 91);
  assert.equal(f.messageQueries.length, queriesBeforeIdlePoll);
  await assert.rejects(f.call('listMessages', { after: 91, before: 1 }), { status: 400 });
  await assert.rejects(f.call('listMessages', { after: -1 }), { status: 400 });
  await assert.rejects(f.call('listMessages', { after: '91' }), { status: 400 });
  await assert.rejects(f.call('listMessages', { after: 91 }, 'stranger'), { status: 403 });
  f.records.set('users/bob/blocks/alice', {});
  await assert.rejects(f.call('listMessages', { after: 91 }), { status: 403 });
});

test('stale read acknowledgements do not erase a newer unread message or regress reads', async () => {
  const f = fixture(); await f.send('alice', '1');
  const page = await f.call('listMessages', {}, 'bob'); await f.send('alice', '2');
  await f.call('markConversationRead', { readThrough: page.readThrough }, 'bob');
  await f.call('markConversationRead', { readThrough: 0 }, 'bob');
  assert.equal((await f.call('listConversations', {}, 'bob')).conversations[0].unread, 1);
  await assert.rejects(f.call('markConversationRead', { readThrough: 3 }, 'bob'), { status: 400 });
});

test('blank, oversized messages and unsafe identifiers are rejected', async () => {
  const f = fixture();
  for (const text of [' ', 'x'.repeat(2001)]) await assert.rejects(f.send('alice', '1', text), { status: 400 });
  await assert.rejects(f.call('sendMessage', { text: 'Hello', clientId: '../invalid' }), { status: 400 });
  await assert.rejects(f.call('listMessages', { matchId: '../invalid' }), { status: 400 });
});

test('Reveal keeps the first answer private and rejects stale submissions', async () => {
  const { call } = fixture();
  const change = (move, version, answer, uid) => call('changeReveal', { move, version, answer }, uid);
  await change('invite', 0);
  await change('answer', 1, 'Bookshop');
  const waiting = (await call('listMessages', {}, 'bob')).reveal;
  assert.equal(waiting.state, 'open');
  assert.ok(!JSON.stringify(waiting).includes('Bookshop'));
  await assert.rejects(change('answer', 1, 'Coffee', 'bob'), { status: 409 });
  await assert.rejects(change('answer', 2, 'Again'), { status: 409 });
  const revealed = await change('answer', 2, 'Coffee', 'bob');
  assert.equal(revealed.otherAnswer, 'Bookshop');
  assert.equal((await call('listMessages')).reveal.otherAnswer, 'Coffee');
  const next = await change('invite', 3);
  assert.notEqual(next.question, revealed.question);
  assert.equal(next.myAnswer, '');
});

test('Reveal withdrawal clears stored answers and match access applies to changes', async () => {
  const { records, call } = fixture();
  await assert.rejects(call('changeReveal', { move: 'invite', version: 0 }, 'stranger'), { status: 403 });
  await call('changeReveal', { move: 'invite', version: 0 });
  await call('changeReveal', { move: 'answer', answer: 'Private', version: 1 });
  await call('changeReveal', { move: 'withdraw', version: 2 }, 'bob');
  assert.deepEqual(records.get(root + '/reveals/current').entries, []);
  await assert.rejects(call('changeReveal', { move: 'answer', answer: 'Late', version: 3 }), { status: 409 });
  records.set('users/bob/blocks/alice', {});
  await assert.rejects(call('changeReveal', { move: 'invite', version: 3 }), { status: 403 });
});

test('Soundtrack requires two members to opt in and rotates at Sunday midnight in India', async () => {
  let clock = Date.parse('2026-11-28T18:29:59Z');
  const { call } = fixture({ now: () => clock, pushEnabled: true });
  const change = (move, version, uid, extra = {}) => call('changeSoundtrack', { move, version, ...extra }, uid);
  await change('invite', 0, 'alice', { weekday: 0 });
  await assert.rejects(change('accept', 1, 'alice'), { status: 409 });
  await assert.rejects(change('accept', 1, 'stranger'), { status: 403 });
  await change('accept', 1, 'bob');
  const { week } = await call('getSoundtrack');
  const pick = { week, title: 'First song', note: 'For the ride home' };
  const first = await change('pick', 2, 'alice', pick);
  assert.equal(first.notificationEventIds.length, 1);
  await assert.rejects(change('pick', 2, 'alice', pick), { status: 409 });
  await assert.rejects(change('pick', 3, 'alice', pick), { status: 409 });
  const second = await change('pick', 3, 'bob', pick);
  assert.equal(second.notificationEventIds.length, 0);
  clock += 1000;
  const next = await call('getSoundtrack');
  assert.equal(next.week - week, 7 * 86400000);
  assert.equal(next.history[0].picks.length, 2);
  await assert.rejects(change('skip', 4, 'bob', { week }), { status: 409 });
  await change('skip', 4, 'bob', { week: next.week });
  const afterSkip = await change('pick', 5, 'alice', { ...pick, week: next.week });
  assert.deepEqual(afterSkip.notificationEventIds, []);
});

test('Soundtrack honors pause, decline, stop, blocks and ended matches', async () => {
  const { call, records } = fixture();
  const change = (move, version, uid) => call('changeSoundtrack', { move, version, weekday: 4 }, uid);
  await change('invite', 0, 'alice');
  await change('stop', 1, 'bob');
  await assert.rejects(change('invite', 2, 'alice'), { status: 409 });
  await change('invite', 2, 'bob');
  await change('accept', 3, 'alice');
  await change('pause', 4, 'bob');
  await assert.rejects(change('resume', 5, 'alice'), { status: 409 });
  await change('resume', 5, 'bob');
  records.set('users/bob/blocks/alice', {});
  await assert.rejects(call('getSoundtrack'), { status: 403 });
  await assert.rejects(change('pause', 6, 'alice'), { status: 403 });
  records.delete('users/bob/blocks/alice');
  await call('unmatchConversation');
  await assert.rejects(call('getSoundtrack', {}, 'bob'), { status: 403 });
});

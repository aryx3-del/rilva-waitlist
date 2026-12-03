import assert from 'node:assert/strict';

export function testStore(initial = []) {
  const records = new Map(initial);
  const stamp = value => ({ toMillis: () => value, toDate: () => new Date(value) });
  const scalar = value => value?.toMillis?.() ?? value;
  const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;
  const field = ([path, row], key) => key === '__name__' ? path.split('/').pop() : scalar(row[key]);
  const snapshot = path => ({ id: path.split('/').pop(), ref: doc(path), exists: records.has(path), data: () => records.get(path), get: field => records.get(path)?.[field] });
  function doc(path) { return { path, id: path.split('/').pop(), get: async () => snapshot(path), set: async (value, options) => records.set(path, options?.merge ? { ...records.get(path), ...value } : value), delete: async () => records.delete(path), collection: name => collection(`${path}/${name}`), listCollections: async () => [...new Set([...records.keys()].filter(key => key.startsWith(path + '/') && key.split('/').length > path.split('/').length + 1).map(key => key.split('/')[path.split('/').length]))].map(name => collection(`${path}/${name}`)) }; }
  function collection(path, options = {}) {
    return { doc: id => doc(`${path}/${id}`), where: (key, op, value) => collection(path, { ...options, filters: [...(options.filters || []), { key, op, value }] }),
      orderBy: (key, direction = 'asc') => collection(path, { ...options, order: { key, direction } }),
      startAfter: before => collection(path, { ...options, before }), limit: limit => collection(path, { ...options, limit }),
      get: async () => {
        let rows = [...records].filter(([key]) => key.startsWith(path + '/') && key.split('/').length === path.split('/').length + 1);
        for (const { key, op, value } of options.filters || []) rows = rows.filter(row => {
          const actual = field(row, key);
          if (op === 'array-contains') return actual?.includes(value);
          if (op === '<=') return actual <= scalar(value);
          if (op === '>=') return actual >= scalar(value);
          if (op === '>') return actual > scalar(value);
          return actual === scalar(value);
        });
        if (options.order) {
          const { key, direction } = options.order;
          const sign = direction === 'desc' ? -1 : 1;
          rows.sort((a, b) => compare(field(a, key), field(b, key)) * sign);
          if (options.before !== undefined) rows = rows.filter(row => compare(field(row, key), options.before) * sign > 0);
        }
        const docs = rows.slice(0, options.limit || Infinity).map(([key]) => snapshot(key)); return { docs, size: docs.length };
      } };
  }
  let queue = Promise.resolve();
  const db = { doc, collection, runTransaction: job => {
    const run = queue.then(async () => {
      const writes = [];
      const result = await job({ get: ref => { assert.equal(writes.length, 0, 'Firestore reads must precede all transaction writes'); return ref.get(); },
        set: (ref, value, options) => writes.push(() => ref.set(value, options)),
        create: (ref, value) => { assert.ok(!records.has(ref.path)); writes.push(() => ref.set(value)); }, delete: ref => writes.push(() => ref.delete()),
      });
      for (const write of writes) await write(); return result;
    });
    queue = run.catch(() => {}); return run;
  } };
  return { db, records, stamp, FieldValue: { serverTimestamp: () => stamp(1000000) } };
}

const fail = () => Object.assign(new Error('This account is unavailable. Contact Rilva support or request account deletion.'), { status: 403 });
export function assertActive(snapshot) {
  if (['suspended', 'deleting', 'deleted'].includes(snapshot.get?.('state'))) throw fail();
}
export async function checkAccount(db, uid, tx) {
  const ref = db.doc(`accountStates/${uid}`);
  assertActive(await (tx ? tx.get(ref) : ref.get()));
}
// Transactions re-read lifecycle so concurrent suspension/deletion invalidates writes.
export function accountDatabase(db, uid) {
  const originals = new WeakMap();
  const transaction = job => db.runTransaction(async tx => {
    await checkAccount(db, uid, tx);
    const guardedTx = new Proxy(tx, { get(target, key) {
      const value = target[key];
      if (['get', 'set', 'create', 'update', 'delete'].includes(key)) return (ref, ...args) => value.call(target, originals.get(ref) || ref, ...args);
      return typeof value === 'function' ? value.bind(target) : value;
    } });
    return job(guardedTx);
  });
  return { collection: path => db.collection(path), runTransaction: transaction,
    doc: path => { const ref = db.doc(path); const proxy = new Proxy(ref, { get(target, key) {
      if (key === 'set') return (value, options) => transaction(async tx => { tx.set(ref, value, options); });
      if (key === 'delete') return () => transaction(async tx => { tx.delete(ref); });
      const value = target[key]; return typeof value === 'function' ? value.bind(target) : value;
    } }); originals.set(proxy, ref); return proxy; },
  };
}

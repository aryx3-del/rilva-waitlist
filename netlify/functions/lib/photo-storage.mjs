export const PHOTO_STORE = 'rilva-profile-photos';
export const MAX_PHOTO_BYTES = 512 * 1024;
const fail = () => Object.assign(new Error('Photo storage is temporarily unavailable. Please try again later.'), { status: 503 });
const validPath = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}\/[a-f0-9]{32}-[a-f0-9]{32}\.jpg$/.test(value);

// Blobs are served only through our authenticated API, never public file routes.
// Keep metadata and all authorization decisions in transactional Firestore.
export function createPhotoStorage(env, storeFactory) {
  let store;
  const open = async () => {
    if (env.CONTEXT && env.CONTEXT !== 'production') throw fail();
    if (!store) {
      const factory = storeFactory || (await import('@netlify/blobs')).getStore;
      store = factory({ name: PHOTO_STORE, consistency: 'strong' });
    }
    return store;
  };
  return {
    async put(path, bytes) {
      if (!validPath(path) || !Buffer.isBuffer(bytes) || !bytes.length || bytes.length > MAX_PHOTO_BYTES) throw fail();
      try {
        const target = await open();
        const data = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
        const result = await target.set(path, data, { metadata: { contentType: 'image/jpeg' }, onlyIfNew: true });
        if (result?.modified === false) throw fail();
      } catch { throw fail(); }
    },
    async get(path) {
      if (!validPath(path)) throw fail();
      try {
        const data = await (await open()).get(path, { type: 'arrayBuffer', consistency: 'strong' });
        if (!data || data.byteLength > MAX_PHOTO_BYTES) throw fail();
        return Buffer.from(data);
      } catch { throw fail(); }
    },
    async remove(path) {
      if (!validPath(path)) throw fail();
      try { await (await open()).delete(path); } catch { throw fail(); }
    },
  };
}

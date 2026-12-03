import { createFirebase } from './rilva-api.mjs';
import { createPhotoStorage } from './lib/photo-storage.mjs';
import { processPhotoCleanup } from './lib/photo-cleanup.mjs';

export default async () => {
  try {
    const { db, FieldValue } = await createFirebase(process.env);
    await processPhotoCleanup({ db, FieldValue, storage: createPhotoStorage(process.env) });
    return new Response(null, { status: 204 });
  } catch (error) {
    console.error('Photo cleanup failed:', JSON.stringify({ code: error.code || 'unavailable' }));
    return new Response(null, { status: 503 });
  }
};
export const config = { schedule: '*/10 * * * *' };

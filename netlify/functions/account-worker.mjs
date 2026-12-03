import { createFirebase } from './rilva-api.mjs';
import { processAccountDeletions, expireSafetyRecords } from './lib/account-deletion.mjs';
export default async () => {
  try {
    const services = await createFirebase(process.env);
    await processAccountDeletions(services); await expireSafetyRecords(services);
    return new Response(null, { status: 204 });
  } catch (error) {
    console.error('Account cleanup failed:', JSON.stringify({ code: error.code || 'unavailable' })); return new Response(null, { status: 503 });
  }
};
export const config = { schedule: '* * * * *' };

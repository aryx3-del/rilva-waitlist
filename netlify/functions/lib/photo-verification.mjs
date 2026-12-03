import { randomUUID } from 'node:crypto';
import { createPhotoStorage } from './photo-storage.mjs';

const fail = (status, message) => Object.assign(new Error(message), { status });
const primary = album => album?.photos?.find(photo => photo.status === 'active');
export const verificationActions = ['startPhotoVerification', 'checkPhotoVerification'];
export function hasVerifiedPhoto(album) {
  const photo = primary(album);
  return Boolean(photo?.path && album.verification?.path === photo.path && album.verification.status === 'approved');
}
export function verifiedDecision(result, session, workflow) {
  const approved = checks => Array.isArray(checks) && checks.length > 0 && checks.every(check => check?.status === 'Approved');
  return result.session_id === session.id && result.workflow_id === workflow && result.vendor_data === session.binding &&
    result.status?.toLowerCase() === 'approved' && approved(result.liveness_checks) && approved(result.face_matches);
}

export async function verifyPhoto({ action, data, db, uid, rate, env, storage = createPhotoStorage(env), send = fetch }) {
  const { photoId } = data;
  if (photoId !== undefined && (typeof photoId !== 'string' || !/^[a-f0-9]{32}$/.test(photoId))) throw fail(400, 'Choose a valid main profile photo.');
  const workflow = env.DIDIT_PHOTO_WORKFLOW_ID;
  if (!workflow || !env.DIDIT_API_KEY) throw fail(503, 'Photo verification is not available yet.');
  const start = action === 'startPhotoVerification';
  if (start && data.consent !== true) throw fail(400, 'Confirm your consent to the photo check.');
  await rate(start ? 'photo-check-start' : 'photo-check-result', start ? 3 : 60, start ? 86400000 : 3600000);
  const ref = db.doc('photoProfiles/' + uid);
  const album = (await ref.get()).data();
  const photo = primary(album);
  if (photoId !== undefined && photo?.id !== photoId) throw fail(409, 'Your main profile photo changed. Refresh your photo check and try again.');
  if (!photo) throw fail(412, 'Add your main profile photo first.');
  if (hasVerifiedPhoto(album)) return { status: 'approved' };
  const prior = album.verification;
  async function provider(suffix, body) {
    const response = await send('https://verification.didit.me/v3/session/' + suffix, {
      method: body ? 'POST' : 'GET', redirect: 'error', signal: AbortSignal.timeout(15000),
      headers: { 'x-api-key': env.DIDIT_API_KEY, 'content-type': 'application/json' },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    if (!response.ok) throw fail(503, 'The photo check is temporarily unavailable.');
    return response.json();
  }
  let session, url;
  if (start) {
    const binding = randomUUID();
    const bytes = await storage.get(photo.path);
    const result = await provider('', { workflow_id: workflow, vendor_data: binding, portrait_image: bytes.toString('base64') });
    if (!/^[a-f0-9-]{36}$/i.test(result.session_id) || new URL(result.url).origin !== 'https://verify.didit.me') throw fail(503, 'Could not open the verification session.');
    session = { path: photo.path, binding, id: result.session_id, status: 'pending' };
    url = result.url;
  } else {
    if (!prior || prior.path !== photo.path) return { status: 'unstarted' };
    if (prior.status !== 'pending') return { status: prior.status };
    const result = await provider(encodeURIComponent(prior.id) + '/decision/');
    const status = verifiedDecision(result, prior, workflow) ? 'approved' :
      ['approved','declined','expired','abandoned'].includes(result.status?.toLowerCase()) ? 'retry' : 'pending';
    session = { ...prior, status };
  }
  await db.runTransaction(async tx => {
    const current = (await tx.get(ref)).data();
    if (primary(current)?.path !== photo.path || current.verification?.id !== prior?.id ||
        current.verification?.status !== prior?.status) throw fail(409, 'Your photo check changed. Check your result again.');
    tx.set(ref, { ...current, verification: session });
  });
  return url ? { status: session.status, url } : { status: session.status };
}

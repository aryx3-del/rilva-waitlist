import { voiceActions, handleVoice } from './lib/voice.mjs';
import { compatibilityAnswers, connectionSignals } from '../../shared/compatibility.mjs';
import { publicProfilePrompts, publicPromptSignals } from '../../shared/profile-prompts.mjs';
import { checkoutActions, handleSandboxCheckout } from './lib/checkout.mjs';
import { hasVerifiedPhoto, verificationActions, verifyPhoto } from './lib/photo-verification.mjs';
import { checkPlayTestPurchase, playAccountId } from './lib/play-billing.mjs';
import { monitorTraffic } from './lib/traffic-monitor.mjs';
import { profileBadges } from './lib/badges.mjs';
import { accountDatabase, checkAccount } from './lib/account-access.mjs';
import { moderationActions, handleModeration } from './lib/moderation.mjs';
import { deletionActions, requestAccountDeletion } from './lib/account-deletion.mjs';
import { createHash } from 'node:crypto';
import { normalizeProfile, validateProfile, profilesCompatible, hasCurrentDatingConsent } from '../../shared/dating-profile.mjs';
import { chatActions, handleChat } from './lib/chat.mjs';
import { safetyActions, handleSafety } from './lib/safety.mjs';
import { readApiPayload } from './lib/request.mjs';
import { photoActions, handlePhotos, photoCards } from './lib/photos.mjs';
import { planActions, handlePlans } from './lib/date-plans.mjs';
import { notificationActions, handleNotifications, deliverNotification, queueNotification } from './lib/notifications.mjs';

const genders = new Set(['woman', 'man', 'nonbinary']);
const intents = new Set(['Meaningful', 'Exploring', 'Meeting people']);
const paces = new Set(['Slow & thoughtful', 'A little of both', 'Meet sooner']);
const paceFits = new Set(['too-fast', 'right', 'too-slow']);
const nowField = () => new Date();

function cleanText(value, max, field) {
  if (typeof value !== 'string') throw httpError(400, `${field} is required.`);
  const clean = value.trim().replace(/\s+/g, ' ');
  if (clean.length > max) throw httpError(400, `${field} is too long.`);
  return clean;
}
function httpError(status, message) { const error = new Error(message); error.status = status; return error; }
function safeCard(uid, p, score = null, reasons = []) {
  return { uid, badges: profileBadges(p.badgeAwards), name: p.name, age: p.age, city: p.city, gender: p.gender, bio: p.bio,
    compatibility: compatibilityAnswers(p.compatibility), prompts: publicProfilePrompts(p.prompts), interests: p.interests || [], intention: p.intention, pace: p.pace, score, reasons };
}
function matchId(a, b) { return createHash('sha256').update([a, b].sort().join(':')).digest('hex').slice(0, 40); }
function validUid(value) { return typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value); }
function iso(value) { return value?.toDate?.().toISOString?.() || (value instanceof Date ? value.toISOString() : null); }

async function readProfilesInBatches(documents, readProfile) {
  const results = [];
  const batchSize = 8;
  for (let offset = 0; offset < documents.length; offset += batchSize) {
    const batch = await Promise.all(documents.slice(offset, offset + batchSize).map(readProfile));
    results.push(...batch.filter(Boolean));
  }
  return results;
}

export async function createFirebase(env) {
  if (!env.FIREBASE_SERVICE_ACCOUNT_JSON) throw httpError(503, 'Dating features are not configured yet. Add the Firebase service account to Netlify environment variables.');
  let credential;
  try { credential = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT_JSON); }
  catch { throw httpError(503, 'The Firebase server credential in Netlify is not valid JSON.'); }
  const [{ initializeApp, cert, getApps }, { getAuth }, { getFirestore, FieldValue, Timestamp }] = await Promise.all([
    import('firebase-admin/app'), import('firebase-admin/auth'), import('firebase-admin/firestore'),
  ]);
  const projectId = (env.FIREBASE_PROJECT_ID || credential.project_id || '').trim();
  const databaseId = (env.FIREBASE_DATABASE_ID || '(default)').trim();
  const appName = `rilva-api:${projectId}`;
  const app = getApps().find(item => item.name === appName) || initializeApp({ credential: cert(credential), projectId }, appName);
  return { auth: getAuth(app), db: databaseId === '(default)' ? getFirestore(app) : getFirestore(app, databaseId), FieldValue, Timestamp };
}

export function createHandler({ env = process.env, now = Date.now, firebaseFactory = createFirebase, voiceOnly = false } = {}) {
  const bursts = new Map();
  const origins = new Set((env.RILVA_ALLOWED_ORIGINS || 'https://rilva-date.web.app,https://rilva-date.firebaseapp.com,https://rilva.date,http://localhost:800,http://localhost:8000,http://localhost:8888').split(',').map(x => x.trim()).filter(Boolean));
  if (env.URL) origins.add(env.URL);
  return async request => {
    const origin = request.headers.get('origin');
    const cors = origin && origins.has(origin) ? { 'access-control-allow-origin': origin } : {};
    const reply = (payload, status = 200, extra = {}) => new Response(payload === null ? null : JSON.stringify(payload), { status, headers: {
      'content-type': 'application/json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', vary: 'Origin', ...cors, ...extra,
    } });
    if (origin && !origins.has(origin)) return reply({ error: { message: 'This app origin is not allowed.' } }, 403);
    if (request.method === 'OPTIONS') return reply(null, 204, { 'access-control-allow-methods': 'POST, OPTIONS', 'access-control-allow-headers': 'content-type, authorization', 'access-control-max-age': '600' });
    if (request.method !== 'POST') return reply({ error: { message: 'Use POST.' } }, 405);
    const token = request.headers.get('authorization')?.match(/^Bearer ([^\s]+)$/)?.[1];
    if (!token || token.length > 4096) return reply({ error: { message: 'Sign in to use Rilva.' } }, 401);
    let body;
    try { body = await readApiPayload(request, voiceOnly ? 280 * 1024 : 16384); }
    catch (error) { return reply({ error: { message: error.message } }, error.status || 400); }
    const action = body?.action;
    if (voiceOnly && action !== 'sendVoiceMessage') return reply({ error: { message: 'Use this endpoint for voice notes.' } }, 400);
    const data = body?.data && typeof body.data === 'object' ? body.data : {};
    const allowed = new Set(['getPlayTestAccount', 'checkPlayTestPurchase', 'getMyDatingProfile','listDateReflections','getLearningInsights','saveDatingProfile','findMatches','listMyMatches','getMatchChemistry','recordDatingPass','sendDatingLike','saveDateReflection','setNearbyPreference','setDiscoveryEnabled','getNearbyPulse','deleteDateReflection']);
    if (!allowed.has(action) && !checkoutActions.includes(action) && !verificationActions.includes(action) && !voiceActions.includes(action) && !chatActions.includes(action) && !notificationActions.includes(action) && !safetyActions.includes(action) && !photoActions.includes(action) && !planActions.includes(action) && !moderationActions.includes(action) && !deletionActions.includes(action)) return reply({ error: { message: 'Unknown Rilva feature.' } }, 400);
    let stage = 'firebase-init';
    try {
      const { auth, db: rawDb, FieldValue, Timestamp } = await firebaseFactory(env);
      stage = 'verify-token';
      const user = await auth.verifyIdToken(token, true);
      if (deletionActions.includes(action)) return reply({ data: await requestAccountDeletion({ user, data, db: rawDb, FieldValue, now }) });
      if (!user.email_verified) throw httpError(403, 'Verify your email before continuing.');
      const uid = user.uid;
      await checkAccount(rawDb, uid);
      if (moderationActions.includes(action)) return reply({ data: await handleModeration({ action, data, user, db: rawDb, FieldValue, env, now }) });
      const db = accountDatabase(rawDb, uid);
      const profileRef = db.doc(`datingProfiles/${uid}`);
      const rate = async (key, limit, windowMs) => {
        stage = `rate-limit:${key}:read`;
        const ref = db.doc(`featureRate/${uid}_${key}`);
        await db.runTransaction(async tx => {
          const snap = await tx.get(ref); const t = now(); const prior = snap.get('windowStart')?.toMillis?.() || 0;
          const count = t - prior < windowMs ? (snap.get('count') || 0) : 0;
          if (count >= limit) throw Object.assign(httpError(429, 'Please wait a little before trying again.'), { retryAfter: Math.max(1, Math.ceil((prior + windowMs - t) / 1000)) });
          stage = `rate-limit:${key}:commit`;
          tx.set(ref, { uid, windowStart: Timestamp.fromMillis(count ? prior : t), count: count + 1 });
        });
      };
      const blocked = async other => {
        const [a, b] = await Promise.all([db.doc(`users/${uid}/blocks/${other}`).get(), db.doc(`users/${other}/blocks/${uid}`).get()]);
        const states = await Promise.all([rawDb.doc(`accountStates/${uid}`).get(), rawDb.doc(`accountStates/${other}`).get()]);
        return a.exists || b.exists || states.some(s => ['suspended','deleting','deleted'].includes(s.get?.('state')));
      };
      const finish = async result => {
        const { notificationEventIds = [], ...data } = result;
        // Provider delivery cannot turn an already committed message into an
        // API failure; the scheduled worker retries the durable event.
        await Promise.all(notificationEventIds.map(eventId => deliverNotification({ db, eventId, env, now }).catch(() => null)));
        return reply({ data });
      };
      if (checkoutActions.includes(action)) {
        stage = 'checkout-sandbox';
        return reply({ data: await handleSandboxCheckout({ action, data, uid, db, env, rate, now }) });
      }
      if (notificationActions.includes(action)) return reply({ data: await handleNotifications({ action, data, uid, db, rate, now }) });
      if (photoActions.includes(action)) { stage = `photos:${action}`; return reply({ data: await handlePhotos({ action, data, uid, db, FieldValue, rate }) }); }
      if (planActions.includes(action)) { stage = `plans:${action}`; return reply({ data: await handlePlans({ action, data, uid, db, FieldValue, rate, now }) }); }
      if (verificationActions.includes(action)) {
        stage = 'photo-verification';
        return reply({ data: await verifyPhoto({ action, data, uid, db, rate, env }) });
      }
      if (safetyActions.includes(action)) {
        stage = `safety:${action}`;
        return reply({ data: await handleSafety({ action, data, uid, db, FieldValue, rate, now }) });
      }
      if (voiceActions.includes(action)) return finish(await handleVoice({ action, data, uid, db, FieldValue, rate, now, pushEnabled: env.RILVA_PUSH_ENABLED === 'true' }));
      if (chatActions.includes(action)) {
        stage = `chat:${action}`;
        const result = await handleChat({ action, data, uid, db, FieldValue, rate, now, pushEnabled: env.RILVA_PUSH_ENABLED === 'true' });
        return finish(result);
      }
      let result;
      switch (action) {
        case 'getPlayTestAccount': {
          if (env.RILVA_PLAY_TEST_CHECK !== 'true' || !env.PLAY_BILLING_SERVICE_ACCOUNT_JSON) {
            throw httpError(503, 'Play Billing testing is unavailable.');
          }
          await rate('play-test-account', 8, 60000);
          result = { obfuscatedAccountId: playAccountId(uid) };
          break;
        }
        case 'checkPlayTestPurchase': {
          result = await checkPlayTestPurchase({ token: data.purchaseToken, uid, env, now, rate });
          break;
        }
        case 'getMyDatingProfile': {
          await rate('profile-read',30,60000);
          const snap = await profileRef.get(); const role = await rawDb.doc(`staffRoles/${uid}`).get(); const { badgeAwards, ...profile } = snap.exists ? snap.data() : {}; result = { profile: snap.exists ? { ...profile, prompts: publicProfilePrompts(profile.prompts), badges: { ...profileBadges(badgeAwards), photoVerified: hasVerifiedPhoto((await db.doc('photoProfiles/' + uid).get()).data()) } } : null, moderationAccess: role.get?.('moderator') === true && role.get?.('disabled') !== true }; break;
        }
        case 'saveDatingProfile': {
          Object.assign(data, normalizeProfile(data));
          const validation = validateProfile(data);
          if (validation) throw httpError(400, validation);
          const name = cleanText(data.name,40,'Display name'), city = cleanText(data.city,60,'City'), bio = cleanText(data.bio || '',500,'Bio');
          const age = Number(data.age), minAge = Number(data.minAge), maxAge = Number(data.maxAge);
          if (name.length < 2 || !Number.isInteger(age) || age < 18 || age > 100) throw httpError(400,'Use a display name and confirm you are 18 or older.');
          if (!genders.has(data.gender) || !Array.isArray(data.lookingFor) || !data.lookingFor.length || data.lookingFor.length > 3 || data.lookingFor.some(g => !genders.has(g))) throw httpError(400,'Choose a valid gender and who you would like to meet.');
          if (!Number.isInteger(minAge) || !Number.isInteger(maxAge) || minAge < 18 || maxAge > 100 || minAge > maxAge) throw httpError(400,'Choose an age range that starts at 18 or above.');
          if (!intents.has(data.intention) || !paces.has(data.pace)) throw httpError(400,'Choose a valid intention and pace.');
          if (!Array.isArray(data.interests) || data.interests.length > 12 || data.interests.some(x => typeof x !== 'string' || x.trim().length < 2 || x.trim().length > 32)) throw httpError(400,'Add up to 12 interests, each 2–32 characters.');
          await rate('profile',10,3600000);
          await db.runTransaction(async tx => {
            stage = 'profile:read'; const prior = await tx.get(profileRef);
            stage = 'profile:write';
            tx.set(profileRef, { ...(prior.get('badgeAwards') ? { badgeAwards: prior.get('badgeAwards') } : {}), name, age, adultAttested: true, noticeVersion: data.noticeVersion, consentAt: prior.get('noticeVersion') === data.noticeVersion ? prior.get('consentAt') || FieldValue.serverTimestamp() : FieldValue.serverTimestamp(), city, cityKey: city.normalize('NFKC').toLocaleLowerCase('en-IN'), bio, compatibility: compatibilityAnswers(data.compatibility ?? prior.get('compatibility')), prompts: (data.prompts ?? publicProfilePrompts(prior.get('prompts'))).map(({ id, answer }) => ({ id, answer })), gender: data.gender, lookingFor: [...new Set(data.lookingFor)], minAge, maxAge, intention: data.intention, pace: data.pace, interests: [...new Set(data.interests.map(x => x.trim()))], discoveryEnabled: data.discoveryEnabled === true, nearbyEnabled: prior.get('nearbyEnabled') === true, createdAt: prior.get('createdAt') || FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() });
          });
          result = { saved: true, discoverable: data.discoveryEnabled === true }; break;
        }
        case 'setDiscoveryEnabled': case 'setNearbyPreference': {
          if (typeof data.enabled !== 'boolean') throw httpError(400,'Choose whether this setting is enabled.');
          await rate('profile-settings',30,60000);
          const ref = profileRef; const saved = await ref.get();
          if (data.enabled && !hasCurrentDatingConsent(saved.data())) throw httpError(412,'Save your age and accept the current community rules first.');
          if (!saved.exists) throw httpError(412, action === 'setNearbyPreference' ? 'Save your dating profile first.' : 'Create your dating profile first.');
          const key = action === 'setNearbyPreference' ? 'nearbyEnabled' : 'discoveryEnabled'; await ref.set({ [key]: data.enabled, updatedAt: FieldValue.serverTimestamp() }, { merge: true }); result = { enabled: data.enabled }; break;
        }
        case 'findMatches': {
          await rate('discover',20,60000); const selfSnap = await profileRef.get(); const self = selfSnap.data();
          if (!hasCurrentDatingConsent(self) || !self.discoveryEnabled) throw httpError(412,'Finish and publish your dating profile to discover people.');
          if (data.cursor !== undefined && !validUid(data.cursor)) throw httpError(400, 'Choose a valid discovery page.');
          let candidates = db.collection('datingProfiles').where('discoveryEnabled','==',true).orderBy('__name__');
          if (data.cursor) candidates = candidates.startAfter(data.cursor);
          const pool = await candidates.limit(40).get();
          const interests = new Set((self.interests || []).map(value => value.toLocaleLowerCase('en-IN')));
          const profiles = await readProfilesInBatches(pool.docs, async doc => {
            const other = doc.data();
            if (doc.id === uid || !profilesCompatible(self, other) || await blocked(doc.id)) return null;
            if ((await db.doc(`datingLikes/${uid}/seen/${doc.id}`).get()).exists) return null;
            // Ended connections stay out of discovery even if the seen record is missing.
            if ((await db.doc(`matches/${matchId(uid,doc.id)}`).get()).exists) return null;
            const shared = (other.interests || []).filter(value => interests.has(value.toLocaleLowerCase('en-IN')));
            const reasons = []; if (shared.length) reasons.push(`${shared.length} shared interest${shared.length === 1 ? '' : 's'}`); if (self.intention === other.intention) reasons.push('similar dating intentions'); if (self.pace === other.pace) reasons.push('a similar pace'); if (self.cityKey === other.cityKey) reasons.push('same city');
            const album = (await db.doc(`photoProfiles/${doc.id}`).get()).data();
            const photos = photoCards(album);
            const connection = connectionSignals(self.compatibility, other.compatibility);
            if (connection.shared.length) reasons.push(`${connection.shared.length} shared connection preferences`);
            const score = Math.min(95,Math.min(15,connection.shared.length*3)+Math.min(40,shared.length*12)+(self.intention===other.intention?25:0)+(self.pace===other.pace?20:0)+(self.cityKey===other.cityKey?15:0)); const card = safeCard(doc.id,other,score,reasons); card.badges.photoVerified = hasVerifiedPhoto(album);
            return { ...card, sharedInterests: shared, photos };
          });
          profiles.sort((a,b)=>b.score-a.score||a.name.localeCompare(b.name)); result={profiles,hasMore:pool.size===40,nextCursor:pool.size===40?pool.docs.at(-1).id:null}; break;
        }
        case 'recordDatingPass': {
          const target = String(data.targetUid || ''); if (!validUid(target) || target === uid) throw httpError(400,'Choose a valid profile.'); await rate('pass',100,86400000);
          await db.doc(`datingLikes/${uid}/seen/${target}`).set({action:'passed',createdAt:FieldValue.serverTimestamp()}); result={recorded:true}; break;
        }
        case 'sendDatingLike': {
          const target = String(data.targetUid || '');
          if (!validUid(target) || target === uid) throw httpError(400, 'Choose a valid profile.');
          const aboutPrompt = data.promptId !== undefined || data.promptAnswer !== undefined;
          if (aboutPrompt && (typeof data.promptId !== 'string' || typeof data.promptAnswer !== 'string' || data.promptAnswer.length > 180)) {
            throw httpError(400, 'Choose an answer from this profile.');
          }
          await rate('like', 60, 86400000);
          const targetRef = db.doc(`datingProfiles/${target}`);
          const out = db.doc(`datingLikes/${uid}/outgoing/${target}`);
          const seen = db.doc(`datingLikes/${uid}/seen/${target}`);
          const incoming = db.doc(`datingLikes/${target}/outgoing/${uid}`);
          const matchRef = db.doc(`matches/${matchId(uid, target)}`);
          const sentContextRef = db.doc(`profilePromptSignals/${matchRef.id}_${uid}`);
          const receivedContextRef = db.doc(`profilePromptSignals/${matchRef.id}_${target}`);
          const resultData = await db.runTransaction(async tx => {
            const [self, person, ownBlock, theirBlock, received, sent, existing, sentContext, receivedContext] = await Promise.all([
              tx.get(profileRef), tx.get(targetRef), tx.get(db.doc(`users/${uid}/blocks/${target}`)),
              tx.get(db.doc(`users/${target}/blocks/${uid}`)), tx.get(incoming), tx.get(out), tx.get(matchRef),
              tx.get(sentContextRef), tx.get(receivedContextRef),
            ]);
            await checkAccount(rawDb, target, tx);
            if (existing.exists && existing.get('state') !== 'active') throw httpError(412, 'This connection has ended.');
            if (!self.exists || !person.exists || !self.get('discoveryEnabled') || !person.get('discoveryEnabled') || !profilesCompatible(self.data(), person.data())) {
              throw httpError(412, 'This profile is no longer available for a match.');
            }
            if (ownBlock.exists || theirBlock.exists) throw httpError(403, 'This profile is unavailable.');
            let promptSignal = sent.exists ? sentContext.data() || null : null;
            if (aboutPrompt) {
              if (sent.exists) {
                if (promptSignal?.promptId !== data.promptId || promptSignal?.answer !== data.promptAnswer) throw httpError(409, 'You already sent this person a Signal.');
              } else {
                const prompt = publicProfilePrompts(person.get('prompts')).find(prompt => prompt.id === data.promptId);
                if (!prompt || prompt.answer !== data.promptAnswer) throw httpError(409, 'This answer changed. Refresh the profile before sending a Signal.');
                promptSignal = { senderUid: uid, ownerUid: target, promptId: prompt.id, question: prompt.question, answer: prompt.answer };
              }
            }
            if (!sent.exists) {
              tx.set(out, { createdAt: FieldValue.serverTimestamp() });
              if (promptSignal) tx.set(sentContextRef, promptSignal);
            }
            tx.set(seen, { action: 'liked', createdAt: FieldValue.serverTimestamp() });
            const matched = received.exists || existing.exists;
            const promptSignals = publicPromptSignals(existing.exists ? existing.get('promptSignals') : [received.exists ? receivedContext.data() : null, promptSignal], [uid, target]);
            const notificationEventIds = [];
            if (matched && !existing.exists) {
              tx.create(matchRef, { memberUids: [uid, target], state: 'active', createdAt: FieldValue.serverTimestamp(), chemistryUpdatedAt: null, promptSignals });
              if (env.RILVA_PUSH_ENABLED === 'true') for (const recipient of [uid, target]) {
                const eventId = `${matchRef.id}_match_${recipient}`;
                queueNotification(tx, db, { eventId, matchId: matchRef.id, recipient, kind: 'match', now });
                notificationEventIds.push(eventId);
              }
            }
            return { matched, matchId: matched ? matchRef.id : null, promptSignals: matched ? promptSignals : [], notificationEventIds };
          });
          result = resultData;
          break;
        }
        case 'getMatchChemistry': {
          await rate('chemistry',20,60000); const id=String(data.matchId||''); if(!/^[a-f0-9]{40}$/.test(id))throw httpError(400,'Choose a valid match.'); const ref=db.doc(`matches/${id}`),m=await ref.get(),members=m.get('memberUids')||[];
          if(!m.exists||!members.includes(uid)||m.get('state')!=='active')throw httpError(403,'An active mutual match is required.'); const otherUid=members.find(x=>x!==uid);
          const [s,o,hasBlock]=await Promise.all([profileRef.get(),db.doc(`datingProfiles/${otherUid}`).get(),blocked(otherUid)]); if(!s.exists||!o.exists||hasBlock)throw httpError(412,'Chemistry is not available for this match.');
          const a=s.data(),b=o.data(),keys=new Set((a.interests||[]).map(x=>x.toLocaleLowerCase('en-IN'))),shared=(b.interests||[]).filter(x=>keys.has(x.toLocaleLowerCase('en-IN'))),signals=[];
          if(shared.length)signals.push({label:'Shared interests',detail:shared.slice(0,5).join(', ')});if(a.intention===b.intention)signals.push({label:'Similar intention',detail:a.intention});if(a.pace===b.pace)signals.push({label:'Similar pace',detail:a.pace});
          const connection = connectionSignals(a.compatibility, b.compatibility);
          for (const preference of connection.shared) signals.push({ label: preference.question, detail: preference.answer });
          const points=Math.min(100,connection.shared.length*4+shared.length*18+(a.intention===b.intention?25:0)+(a.pace===b.pace?20:0)),level=points>=65?'High':points>=35?'Promising':'Explore';
          await ref.set({chemistry:{level,signals,calculatedAt:FieldValue.serverTimestamp()},chemistryUpdatedAt:FieldValue.serverTimestamp()},{merge:true}); result={level,signals,prompts:shared.length?[`Ask what first got them into ${shared[0]}.`,'What does a great first date feel like to you?']:['What is something you have been curious about lately?','What does a great first date feel like to you?'],note:'Profile signals are conversation starters, not a prediction of real-life chemistry.'};break;
        }
        case 'listMyMatches': {
          await rate('matches', 30, 60000);
          const snaps = await db.collection('matches').where('memberUids', 'array-contains', uid).limit(50).get();
          const matches = await readProfilesInBatches(snaps.docs, async match => {
            if (match.get('state') !== 'active') return null;
            const other = (match.get('memberUids') || []).find(value => value !== uid);
            if (!other || await blocked(other)) return null;
            const profile = await db.doc(`datingProfiles/${other}`).get();
            if (!profile.exists) return null;
            const person = safeCard(other, profile.data());
            person.badges.photoVerified = hasVerifiedPhoto((await db.doc(`photoProfiles/${other}`).get()).data());
            return { matchId: match.id, person, promptSignals: publicPromptSignals(match.get('promptSignals'), match.get('memberUids')), createdAt: iso(match.get('createdAt')) };
          });
          result = { matches };
          break;
        }
        case 'saveDateReflection': {
          const reflection=cleanText(data.reflection||'',1200,'Reflection'),takeaway=cleanText(data.takeaway||'',600,'Takeaway'),rating=Number(data.rating),paceFit=data.paceFit;
          if(!Number.isInteger(rating)||rating<1||rating>5||!paceFits.has(paceFit))throw httpError(400,'Choose a date rating and how the pace felt.');if(!reflection&&!takeaway)throw httpError(400,'Add a reflection or takeaway before saving.');
          await rate('reflection-write',30,3600000);
          const match=data.matchId?String(data.matchId):null;if(match&&!/^[a-f0-9]{40}$/.test(match))throw httpError(400,'Choose a valid match.');if(match){const m=await db.doc(`matches/${match}`).get();if(!m.exists||!m.get('memberUids')?.includes(uid))throw httpError(403,'That match is unavailable.');}
          const supplied=String(data.id||'');if(supplied&&!/^[A-Za-z0-9_-]{10,40}$/.test(supplied))throw httpError(400,'Choose a valid note.');const col=db.collection(`users/${uid}/dateReflections`),ref=db.doc((supplied?col.doc(supplied):col.doc()).path);
          await ref.set({reflection,takeaway,rating,paceFit,matchId:match,updatedAt:FieldValue.serverTimestamp(),...(supplied?{}:{createdAt:FieldValue.serverTimestamp()})},{merge:true});result={saved:true,id:ref.id};break;
        }
        case 'listDateReflections': case 'getLearningInsights': {
          await rate(action==='getLearningInsights'?'learning':'reflection-read',action==='getLearningInsights'?20:30,60000);
          const snap=await db.collection(`users/${uid}/dateReflections`).orderBy('createdAt','desc').limit(30).get(),rows=snap.docs.map(d=>({id:d.id,reflection:d.get('reflection')||'',takeaway:d.get('takeaway')||'',rating:d.get('rating')||null,paceFit:d.get('paceFit')||null,createdAt:iso(d.get('createdAt'))}));
          if(action==='listDateReflections'){result={reflections:rows};break;} const valid=rows.filter(x=>Number.isInteger(x.rating)&&paceFits.has(x.paceFit));
          if(valid.length<2)result={totalDates:valid.length,ready:false,insight:'After a couple more reflections, Rilva can help you spot patterns in the pace and connection that feel right to you.'};
          else{const averageRating=Math.round(valid.reduce((s,x)=>s+x.rating,0)/valid.length*10)/10,counts=valid.reduce((c,x)=>({...c,[x.paceFit]:(c[x.paceFit]||0)+1}),{}),[pace,count]=Object.entries(counts).sort((a,b)=>b[1]-a[1])[0],phrase={'too-fast':'slower introductions',right:'a pace that feels right','too-slow':'more direct momentum'}[pace];result={totalDates:valid.length,ready:true,averageRating,commonPace:pace,count,insight:`Across your last ${valid.length} reflections, you most often noted ${phrase} (${count} times). Your average connection rating was ${averageRating}/5. Use this as a prompt for your own preferences—not a rule for judging future dates.`};}break;
        }
        case 'deleteDateReflection': {
          const id=String(data.id||'');if(!/^[A-Za-z0-9_-]{10,40}$/.test(id))throw httpError(400,'Choose a valid note.');await rate('reflection-write',30,3600000);await db.doc(`users/${uid}/dateReflections/${id}`).delete();result={deleted:true};break;
        }
        case 'getNearbyPulse': {
          await rate('nearby',12,60000);const p=(await profileRef.get()).data();if(!p?.city)throw httpError(412,'Save your city in your dating profile first.');if(p.nearbyEnabled!==true)throw httpError(412,'Enable nearby activity first.');
          const cutoff=Timestamp.fromMillis(now()-7*86400000),snap=await db.collection('datingProfiles').where('cityKey','==',p.cityKey).where('createdAt','>=',cutoff).orderBy('createdAt','desc').limit(500).get(),count=snap.docs.filter(d=>d.id!==uid&&d.get('discoveryEnabled')===true&&hasCurrentDatingConsent(d.data())).length;
          result={city:p.city,newMembersThisWeek:snap.size===500?`${count}+`:count,asOf:new Date(now()).toISOString(),note:'City-level count only. No exact location or member identity is shared.'};break;
        }
      }
      return finish(result);
    } catch (error) {
      const invalidSession = new Set(['auth/id-token-expired','auth/id-token-revoked','auth/invalid-id-token','auth/argument-error','auth/user-disabled','auth/user-not-found']).has(error?.code);
      const status = Number.isInteger(error?.status) ? error.status : invalidSession ? 401 : 500;
      if (status >= 500) console.error('Rilva API request failed:', JSON.stringify({ action, stage, code: error?.code || 'unknown', projectId: (env.FIREBASE_PROJECT_ID || '').trim(), databaseId: (env.FIREBASE_DATABASE_ID || '(default)').trim() }));
      return reply({ error: { message: invalidSession ? 'Your session is no longer valid. Sign in again.' : status >= 500 ? 'Rilva could not complete that request right now. Try again shortly.' : error.message } }, status, status === 429 ? { 'retry-after': String(error.retryAfter || 60) } : {});
    }
  };
}

export default monitorTraffic('dating', createHandler());

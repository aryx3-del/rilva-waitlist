import { createHash } from 'node:crypto';
import { member } from './chat.mjs';
import { validateDatePlan } from '../../../shared/date-plan.mjs';

export const planActions = ['getDatePlan', 'proposeDatePlan', 'respondDatePlan', 'cancelDatePlan'];
const fail = (status, message) => Object.assign(new Error(message), { status });
const iso = value => value?.toDate?.().toISOString() || null;
const integer = value => Number.isSafeInteger(value) && value >= 0;
function publicPlan(plan) {
  if (!plan) return null;
  return { version: plan.version, state: plan.state, proposedBy: plan.proposedBy, acceptedBy: plan.acceptedBy,
    activity: plan.activity, venue: plan.venue, city: plan.city, startsAt: plan.startsAt,
    budgetPerPerson: plan.budgetPerPerson, currency: 'INR', note: plan.note, updatedAt: iso(plan.updatedAt) };
}
export async function handlePlans({ action, data, uid, db, FieldValue, rate, now = Date.now }) {
  if (typeof data.matchId !== 'string' || !/^[a-f0-9]{40}$/.test(data.matchId)) throw fail(400, 'Choose a valid match.');
  if (action === 'proposeDatePlan') {
    const error = validateDatePlan(data, now()); if (error) throw fail(400, error);
    if (!integer(data.expectedVersion) || typeof data.clientId !== 'string' || !/^[A-Za-z0-9_-]{12,80}$/.test(data.clientId)) throw fail(400, 'Refresh this plan before proposing a change.');
  } else if (action !== 'getDatePlan' && (!integer(data.version) || data.version < 1)) throw fail(400, 'Refresh this plan before responding.');
  if (action === 'respondDatePlan' && !['confirm', 'decline'].includes(data.response)) throw fail(400, 'Choose whether to confirm or decline.');
  await rate(action === 'getDatePlan' ? 'plan-read' : 'plan-write', action === 'getDatePlan' ? 60 : 12, action === 'getDatePlan' ? 60000 : 3600000);
  return db.runTransaction(async tx => {
    const { other } = await member(tx, db, data.matchId, uid);
    const ref = db.doc(`matches/${data.matchId}/datePlans/current`), snap = await tx.get(ref), current = snap.data();
    if (action === 'getDatePlan') return { plan: publicPlan(current) };
    if (action === 'proposeDatePlan') {
      const proposal = { activity: data.activity, venue: data.venue.trim(), city: data.city.trim(), startsAt: new Date(data.startsAt).toISOString(), budgetPerPerson: data.budgetPerPerson, note: data.note.trim() };
      const requestKey = `${uid}_${data.clientId}`, digest = createHash('sha256').update(JSON.stringify(proposal)).digest('hex');
      if (current?.requestKey === requestKey) {
        if (current.requestHash !== digest) throw fail(409, 'This proposal identifier has already been used.');
        return { plan: publicPlan(current) };
      }
      if ((current?.version || 0) !== data.expectedVersion) throw fail(409, 'The plan changed. Refresh and review the latest details.');
      const next = { ...proposal, currency: 'INR', version: (current?.version || 0) + 1, state: 'proposed', proposedBy: uid, acceptedBy: [uid], requestKey, requestHash: digest, updatedAt: FieldValue.serverTimestamp() };
      tx.set(ref, next); return { plan: publicPlan(next) };
    }
    if (!current || current.version !== data.version) throw fail(409, 'The plan changed. Refresh and review the latest details.');
    if (action === 'cancelDatePlan') {
      if (current.state === 'cancelled') return { plan: publicPlan(current) };
      if (!['proposed', 'confirmed'].includes(current.state)) throw fail(409, 'This plan is no longer active.');
      const next = { ...current, state: 'cancelled', updatedAt: FieldValue.serverTimestamp() }; tx.set(ref, next); return { plan: publicPlan(next) };
    }
    if (current.proposedBy === uid) throw fail(400, 'Your match needs to respond to your proposal.');
    const state = data.response === 'confirm' ? 'confirmed' : 'declined';
    if (current.state === state) return { plan: publicPlan(current) };
    if (current.state !== 'proposed') throw fail(409, 'This proposal is no longer awaiting a response.');
    if (Date.parse(current.startsAt) <= now()) throw fail(409, 'This proposed time has passed. Make a new plan.');
    const next = { ...current, state, acceptedBy: state === 'confirmed' ? [uid, other] : current.acceptedBy, updatedAt: FieldValue.serverTimestamp() };
    tx.set(ref, next); return { plan: publicPlan(next) };
  });
}

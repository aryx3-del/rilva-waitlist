import { queueNotification } from './notifications.mjs';

const DAY = 86400000;
const IST = 330 * 60000;
const fail = (status, message) => Object.assign(new Error(message), { status });

// Midnight in India on the pair's chosen weekday starts a new exchange.
export function soundtrackWeek(timestamp, weekday) {
  const local = new Date(timestamp + IST);
  return Math.floor((timestamp + IST) / DAY) * DAY - IST - ((local.getUTCDay() - weekday + 7) % 7) * DAY;
}

export async function soundtrack({ tx, db, ref, match, uid, other, action, data, now, pushEnabled }) {
  const ritual = match.soundtrack || { state: 'new', version: 0, weekday: 0 };
  const weeks = ref.collection('soundtrackWeeks');
  const week = soundtrackWeek(now(), ritual.weekday);
  if (action === 'getSoundtrack') {
    let query = weeks.orderBy('sequence', 'desc');
    if (data.before !== undefined) {
      if (!Number.isSafeInteger(data.before)) throw fail(400, 'Choose a valid collection page.');
      query = query.startAfter(data.before);
    }
    const rows = await tx.get(query.limit(13));
    const history = rows.docs.slice(0, 12).map(row => ({ week: row.get('sequence'), picks: row.get('picks') || [] }));
    const current = await tx.get(weeks.doc(String(week)));
    return { ritual, week, history, skipped: (current.get('skipped') || []).includes(uid), more: rows.size > 12 };
  }
  if (ritual.version !== data.version) throw fail(409, 'The soundtrack changed. Refresh and try again.');
  let next = { ...ritual, version: ritual.version + 1 };
  let notificationEventIds = [];
  switch (data.move) {
    case 'invite':
      if (ritual.state !== 'new' && !(ritual.state === 'stopped' && ritual.actor === uid)) throw fail(409, 'An invitation is unavailable.');
      if (!Number.isInteger(data.weekday) || data.weekday < 0 || data.weekday > 6) throw fail(400, 'Choose a day of the week.');
      next = { ...next, weekday: data.weekday, state: 'invited', actor: uid };
      break;
    case 'accept':
      if (ritual.state !== 'invited' || ritual.actor !== other) throw fail(409, 'Only the invited person can accept.');
      next.state = 'active';
      break;
    case 'pause':
      if (ritual.state !== 'active') throw fail(409, 'This ritual is already inactive.');
      next.state = 'paused'; next.actor = uid;
      break;
    case 'resume':
      if (ritual.state !== 'paused' || ritual.actor !== uid) throw fail(409, 'Only the person who paused can resume.');
      next.state = 'active';
      break;
    case 'stop':
      if (!['invited', 'active', 'paused'].includes(ritual.state)) throw fail(409, 'This ritual has already ended.');
      next.state = 'stopped'; next.actor = uid;
      break;
    case 'pick':
    case 'skip': {
      if (ritual.state !== 'active' || data.week !== week) throw fail(409, 'Refresh to see the current week.');
      const row = weeks.doc(String(week));
      const current = (await tx.get(row)).data() || { sequence: week, picks: [], skipped: [] };
      if (current.picks.some(p => p.uid === uid) || current.skipped.includes(uid)) throw fail(409, 'Your choice for this week is saved.');
      if (data.move === 'skip') {
        tx.set(row, { ...current, skipped: [...current.skipped, uid] });
      } else {
        if (typeof data.title !== 'string' || !data.title.trim() || data.title.length > 120 ||
            typeof data.note !== 'string' || data.note.length > 240) throw fail(400, 'Add a song title up to 120 characters and a note up to 240.');
        tx.set(row, { ...current, picks: [...current.picks, { uid, title: data.title.trim(), note: data.note.trim() }] });
        if (pushEnabled && !current.picks.length && !current.skipped.includes(other)) {
          const eventId = ref.id + '_soundtrack_' + week;
          queueNotification(tx, db, { eventId, matchId: ref.id, recipient: other, kind: 'soundtrack', week, now });
          notificationEventIds = [eventId];
        }
      }
      break;
    }
    default: throw fail(400, 'Choose a Soundtrack action.');
  }
  tx.set(ref, { soundtrack: next }, { merge: true });
  return { ritual: next, notificationEventIds };
}

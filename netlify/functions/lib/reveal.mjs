export const questions = [
  'You have ₹500 and a free Sunday afternoon. What are you doing?',
  'Which small thing instantly makes a place feel like home?',
  'What would you love to teach someone on a first date?',
];
const fail = (status, message) => Object.assign(new Error(message), { status });

export function revealView(round, uid) {
  if (!round) return { state: 'new', version: 0 };
  const mine = round.entries.find(entry => entry.uid === uid);
  const other = round.entries.find(entry => entry.uid !== uid);
  return {
    state: round.state, version: round.version, question: questions[round.index],
    myAnswer: mine?.text || '', otherAnswer: round.state === 'revealed' ? other?.text : undefined,
  };
}

// Caller verifies active membership and both block directions in this transaction.
export async function changeReveal(tx, matchRef, uid, data) {
  const ref = matchRef.collection('reveals').doc('current');
  const current = (await tx.get(ref)).data();
  const version = current?.version || 0;
  if (data.version !== version) throw fail(409, 'This Reveal changed. Reopen it to see the latest answers.');
  let next;
  if (data.move === 'invite' && (!current || current.state === 'revealed')) {
    next = { index: ((current?.index ?? -1) + 1) % questions.length, entries: [], state: 'open' };
  } else if (current?.state === 'open' && data.move === 'withdraw') {
    next = { ...current, state: 'closed', entries: [] };
  } else if (current?.state === 'open' && data.move === 'answer') {
    if (typeof data.answer !== 'string' || !data.answer.trim() || data.answer.length > 400) throw fail(400, 'Write an answer of 1–400 characters.');
    if (current.entries.some(entry => entry.uid === uid)) throw fail(409, 'Your answer is already saved.');
    const entries = [...current.entries, { uid, text: data.answer.trim() }];
    next = { ...current, entries, state: entries.length === 2 ? 'revealed' : 'open' };
  } else throw fail(409, 'This Reveal is no longer available.');
  next.version = version + 1;
  tx.set(ref, next);
  return revealView(next, uid);
}

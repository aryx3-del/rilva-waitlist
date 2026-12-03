export const COMPATIBILITY_QUESTIONS = [
  { id: 'weekend', question: 'A weekend that recharges me', options: ['A quiet reset', 'A little adventure', 'Time with my people'] },
  { id: 'plans', question: 'When we make plans, I like', options: ['A plan in advance', 'Room for spontaneity', 'A bit of both'] },
  { id: 'connection', question: 'I tend to connect through', options: ['A thoughtful conversation', 'Doing something together', 'Playfulness and laughter'] },
  { id: 'reassurance', question: 'A small sign of care I appreciate', options: ['Checking in', 'Making time together', 'Following through'] },
  { id: 'new-place', question: 'Somewhere new, I would first find', options: ['A café or bookshop', 'A walk or a view', 'A local event'] },
];
export function validateCompatibility(answers) {
  if (answers === undefined) return '';
  if (!answers || typeof answers !== 'object' || Array.isArray(answers)) return 'Choose valid connection preferences.';
  for (const [id, answer] of Object.entries(answers)) {
    const question = COMPATIBILITY_QUESTIONS.find(question => question.id === id);
    if (!question?.options.includes(answer)) return 'Choose an available answer for each connection preference.';
  }
  return '';
}
export function compatibilityAnswers(value) {
  if (!value || validateCompatibility(value)) return {};
  return Object.fromEntries(COMPATIBILITY_QUESTIONS.filter(question => value[question.id]).map(question => [question.id, value[question.id]]));
}
export function connectionSignals(first, second) {
  const a = compatibilityAnswers(first), b = compatibilityAnswers(second);
  const common = COMPATIBILITY_QUESTIONS.filter(question => a[question.id] && b[question.id]);
  return { answeredTogether: common.length, shared: common.filter(question => a[question.id] === b[question.id]).map(question => ({ question: question.question, answer: a[question.id] })) };
}

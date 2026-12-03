export const PROFILE_PROMPT_LIMIT = 3;
export const PROFILE_ANSWER_LIMIT = 180;
export const PROFILE_PROMPTS = [
  { id: 'small-joy', question: 'A small thing that makes my day' },
  { id: 'myself', question: 'I feel most myself when' },
  { id: 'make-time', question: 'I will always make time for' },
  { id: 'first-date', question: 'A first date I would look forward to' },
  { id: 'ask-me', question: 'Ask me about' },
  { id: 'tradition', question: 'A little tradition I would share' },
];

export function normalizePrompts(prompts) {
  if (!Array.isArray(prompts)) return prompts;
  return prompts.map(prompt => ({
    id: prompt?.id,
    answer: typeof prompt?.answer === 'string' ? prompt.answer.trim().replace(/\s+/g, ' ') : prompt?.answer,
  }));
}

export function validatePrompts(prompts) {
  if (prompts === undefined) return '';
  if (!Array.isArray(prompts) || prompts.length > PROFILE_PROMPT_LIMIT) return 'Choose up to three profile prompts.';
  const chosen = new Set();
  for (const prompt of prompts) {
    if (!PROFILE_PROMPTS.some(option => option.id === prompt?.id) || chosen.has(prompt.id)) return 'Choose each profile prompt only once.';
    if (typeof prompt.answer !== 'string' || !prompt.answer.trim() || prompt.answer.length > PROFILE_ANSWER_LIMIT) return 'Give each selected prompt an answer of 1–180 characters, or remove it.';
    chosen.add(prompt.id);
  }
  return '';
}

export function publicProfilePrompts(prompts) {
  const normalized = normalizePrompts(prompts);
  if (!Array.isArray(normalized) || validatePrompts(normalized)) return [];
  return normalized.map(prompt => ({ ...prompt, question: PROFILE_PROMPTS.find(option => option.id === prompt.id).question }));
}

export function publicPromptSignals(signals, members) {
  if (!Array.isArray(signals) || !Array.isArray(members) || members.length !== 2) return [];
  return signals.slice(0, 2).flatMap(signal => {
    if (!signal || signal.senderUid === signal.ownerUid || !members.includes(signal.senderUid) || !members.includes(signal.ownerUid)) return [];
    const prompt = publicProfilePrompts([{ id: signal.promptId, answer: signal.answer }])[0];
    return prompt ? [{ senderUid: signal.senderUid, ownerUid: signal.ownerUid, promptId: prompt.id, question: prompt.question, answer: prompt.answer }] : [];
  });
}

export function promptOpener(signal, viewerUid) {
  return signal.ownerUid === viewerUid
    ? 'Hey! What caught your eye about my answer?'
    : `Hey! You wrote “${signal.answer}”. What’s the story behind that?`;
}

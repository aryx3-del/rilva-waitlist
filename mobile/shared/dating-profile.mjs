import { validateCompatibility } from './compatibility.mjs';
import { normalizePrompts, validatePrompts } from './profile-prompts.mjs';

export const NOTICE_VERSION = 'prelaunch-2026-11-24';
export const GENDER_OPTIONS = [
  { value: 'woman', label: 'Woman' },
  { value: 'man', label: 'Man' },
  { value: 'nonbinary', label: 'Nonbinary' },
];

export function hasCurrentDatingConsent(profile) {
  return profile?.adultAttested === true && profile.noticeVersion === NOTICE_VERSION
    && Number.isInteger(profile.age) && profile.age >= 18 && profile.age <= 100;
}

export function profilesCompatible(a, b) {
  return hasCurrentDatingConsent(a) && hasCurrentDatingConsent(b)
    && Array.isArray(a?.lookingFor) && a.lookingFor.includes(b?.gender)
    && Array.isArray(b?.lookingFor) && b.lookingFor.includes(a?.gender)
    && b?.age >= a?.minAge && b?.age <= a?.maxAge
    && a?.age >= b?.minAge && a?.age <= b?.maxAge;
}

export function normalizeProfile(input) {
  const text = value => typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : '';
  return {
    ...input,
    name: text(input.name), city: text(input.city), bio: text(input.bio),
    ...(input.prompts === undefined ? {} : { prompts: normalizePrompts(input.prompts) }),
    gender: text(input.gender).toLowerCase(),
    lookingFor: Array.isArray(input.lookingFor)
      ? [...new Set(input.lookingFor.map(value => text(value).toLowerCase()))] : [],
  };
}

export function validateProfile(input, { basicsOnly = false } = {}) {
  const p = normalizeProfile(input);
  const genders = new Set(GENDER_OPTIONS.map(option => option.value));
  if (p.name.length < 2 || p.name.length > 40) return 'Enter a display name between 2 and 40 characters.';
  if (!Number.isInteger(p.age) || p.age < 18 || p.age > 100) return 'Enter your age, from 18 to 100.';
  if (!genders.has(p.gender)) return 'Choose your gender.';
  if (!basicsOnly) {
    if (!p.lookingFor.length || p.lookingFor.length > 3 || p.lookingFor.some(value => !genders.has(value))) return 'Choose who you would like to meet.';
    if (!Number.isInteger(p.minAge) || !Number.isInteger(p.maxAge) || p.minAge < 18 || p.maxAge > 100 || p.minAge > p.maxAge) return 'Choose an age range from 18 to 100, with the minimum first.';
  }
  if (p.city.length < 2 || p.city.length > 60) return 'Enter your city, between 2 and 60 characters.';
  if (!basicsOnly) {
    if (p.bio.length > 500) return 'Keep your bio within 500 characters.';
    const compatibilityError = validateCompatibility(p.compatibility);
    if (compatibilityError) return compatibilityError;
    const promptError = validatePrompts(p.prompts);
    if (promptError) return promptError;
    if (!['Meaningful', 'Exploring', 'Meeting people'].includes(p.intention)) return 'Choose your dating intention.';
    if (!['Slow & thoughtful', 'A little of both', 'Meet sooner'].includes(p.pace)) return 'Choose your preferred pace.';
    if (!Array.isArray(p.interests) || p.interests.length > 12 || p.interests.some(value => typeof value !== 'string' || value.trim().length < 2 || value.trim().length > 32)) return 'Add up to 12 interests, each between 2 and 32 characters.';
  }
  if (p.adultAttested !== true || p.noticeVersion !== NOTICE_VERSION) return 'Confirm you are 18 or older and accept the community rules before publishing.';
  return '';
}

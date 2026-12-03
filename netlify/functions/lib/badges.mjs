// Only trusted backend services may write badgeAwards on datingProfiles.
// Public responses contain the display tier and verification outcome only.
export function profileBadges(awards, now = Date.now()) {
  const membership = awards?.membership;
  const paid = ['plus', 'pro'].includes(membership?.tier) && membership.status === 'active'
    && Number.isSafeInteger(membership.expiresAtMs) && membership.expiresAtMs > now;
  const document = awards?.document;
  return {
    tier: paid ? membership.tier : 'member',
    documentVerified: document?.status === 'approved' && (document.expiresAtMs == null ||
      (Number.isSafeInteger(document.expiresAtMs) && document.expiresAtMs > now)),
  };
}

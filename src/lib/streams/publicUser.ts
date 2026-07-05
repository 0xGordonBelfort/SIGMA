// Shared public projection for user objects surfaced on UNAUTHENTICATED
// stream endpoints (the /streams directory list + the stream detail route).
// Never expand this to email / wallet addresses / referralCode /
// greenDiamonds / isAdmin — those are private and these routes have no auth.
// Consumers (StreamsView cards, AudioSpaceLayout.refetch host mapping) only
// render identity fields, so this stays a tight superset of what UIs read.
export const PUBLIC_USER_SELECT = {
  id: true,
  username: true,
  displayName: true,
  avatarUrl: true,
  bannerUrl: true,
  isCreator: true,
  isSystemAI: true,
} as const;

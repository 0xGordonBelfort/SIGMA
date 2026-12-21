// Welcome-grant ids, shared by grants.ts (writes) and points.ts (sums). No
// imports, so points.ts can use it without a cycle.
//
// Founder, 2026-12-20: +1,000 Diamond Points on signup and +1,000 for finishing
// the tour, for new accounts only, never doubled by the 2x perk. Each grant is
// one PointGift row with a FIXED id per account (`grant_<kind>_<userId>`), so a
// second claim is a no-op (createMany skipDuplicates), and no schema change is
// needed. The admin gift route can never set an id, so these cannot be forged.
/** Each welcome grant, in Diamond Points. */
export const GRANT_AMOUNT = 1000;
export const GRANT_ID_PREFIX = "grant_";
export type GrantKind = "signup" | "tour";
export const grantId = (kind: GrantKind, userId: string): string =>
  `${GRANT_ID_PREFIX}${kind}_${userId}`;

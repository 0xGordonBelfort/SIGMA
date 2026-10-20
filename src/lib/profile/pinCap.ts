// The pinned-communities cap and how the copy words it. Client-safe (no
// Prisma), so the profile picker, the community room's Pin to Profile and
// the API all read one number.
//
// The cap is on how many communities you can pin to your profile — never on
// a community's size — so every mention says "pinned communities".

export const MAX_PINNED_COMMUNITIES = 2;

const CAP_WORDS = ["zero", "one", "two", "three", "four", "five", "six"];

/** The cap as the copy says it: 2 → "two". */
export function pinCapWord(max: number): string {
  return CAP_WORDS[max] ?? String(max);
}

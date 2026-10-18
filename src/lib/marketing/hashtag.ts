// The pre-launch marketing hashtag — ONE normal form, isomorphic.
//
// The founder keyed pre-launch marketing on the HASHTAG (2026-10-13 directive,
// decided 2026-10-17; X_AUTHORIZATION_SPEC.md §4.2). Three places must agree
// on what a hashtag IS or the mechanic silently pays nobody:
//
//   • GrindHashtag.tag — the registry the X pull iterates (`tag @unique`,
//     load-bearing: two launches sharing a tag makes §6.3's split incoherent);
//   • src/lib/grind/scoring.ts resolveTags — matches a post's tags against
//     that registry with `h.replace(/^#+/, "").toLowerCase()`;
//   • the composer field and the pre-signature availability check
//     (GET /api/marketing/hashtag/check), which must refuse a taken tag BEFORE
//     the creator signs a transaction that mints the allocation (audit high #2).
//
// So this module is the one normaliser and it reproduces resolveTags exactly
// (strip EVERY leading '#', lowercase) and then adds what the registry needs
// that resolveTags never had to check: X's own hashtag grammar. X recognises a
// hashtag as letters, digits and underscores, and never one made only of
// digits ("#2026" is not a hashtag on X, so it could never be scored).
//
// No server imports — the composer imports this in the browser.

/** Longest tag the registry accepts. X has no published cap for hashtags
 *  (only the post's own length), so this is a product bound: long enough for
 *  any real campaign tag, short enough to fit the cards that show it. */
export const HASHTAG_MAX_LENGTH = 50;

/** The stored form: lowercase ASCII letters, digits, underscore. */
export const HASHTAG_RE = /^[a-z0-9_]+$/;

export type HashtagRefusal = "EMPTY" | "TOO_LONG" | "CHARACTERS" | "DIGITS_ONLY";

export type HashtagVerdict =
  | { ok: true; tag: string }
  | { ok: false; code: HashtagRefusal; reason: string };

/** The resolveTags transform, verbatim — exported so a gate can prove the
 *  two never drift. */
export function stripHashtag(raw: string): string {
  return raw.replace(/^#+/, "").toLowerCase();
}

/** Normalise and validate. `ok: true` carries the stored form. */
export function inspectHashtag(raw: string | null | undefined): HashtagVerdict {
  const tag = stripHashtag((raw ?? "").trim());
  if (tag.length === 0) {
    return { ok: false, code: "EMPTY", reason: "Enter a hashtag for people to post with." };
  }
  if (tag.length > HASHTAG_MAX_LENGTH) {
    return {
      ok: false,
      code: "TOO_LONG",
      reason: `A hashtag can be at most ${HASHTAG_MAX_LENGTH} characters.`,
    };
  }
  if (!HASHTAG_RE.test(tag)) {
    return {
      ok: false,
      code: "CHARACTERS",
      reason: "A hashtag can use only letters, numbers and underscores.",
    };
  }
  if (/^[0-9_]+$/.test(tag)) {
    return {
      ok: false,
      code: "DIGITS_ONLY",
      reason: "A hashtag needs at least one letter — X does not treat a number-only tag as a hashtag.",
    };
  }
  return { ok: true, tag };
}

/** The stored form, or null when the input is not a valid hashtag. */
export function normalizeHashtag(raw: string | null | undefined): string | null {
  const v = inspectHashtag(raw);
  return v.ok ? v.tag : null;
}

/** How the UI prints it. */
export function displayHashtag(tag: string): string {
  return `#${tag}`;
}

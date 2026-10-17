// Whole-token ticker matching for X post text.
//
// PURE and isomorphic: the poll runs it over every fetched post, the scoring
// info bubble quotes its rules, and scripts/verify-marketing.ts pins its
// edge cases. No I/O.
//
// WHY WHOLE-TOKEN AND CASE-SENSITIVE
// A campaign ticker is a short uppercase word — "CAT", "MOON", "AI" — and short
// uppercase words are ordinary English when lowercased. Crediting "category"
// or "cat" to $CAT would let any chatty account farm every campaign at once,
// so a ticker counts only when it stands alone as the user typed it, with the
// cashtag/hashtag sigil optional. Tickers are stored uppercase by
// registerMarketingCampaign; a lowercase "cat" in prose is not a mention.

/** Characters that may sit directly BEFORE a ticker's optional sigil. Anything
 *  that could be the tail of another word — letters, digits, underscore — is
 *  excluded, as are the sigils themselves so "$$CAT" is not a mention. */
const BEFORE = "(?:^|[^A-Za-z0-9_$#])";
/** One optional cashtag or hashtag sigil. `#CAT` is how people tag a coin on X
 *  as often as `$CAT`, so both count and neither is required. */
const SIGIL = "[$#]?";
/** The character AFTER the ticker may not extend it into a longer word.
 *  Unicode punctuation and emoji are outside this class, so they are
 *  boundaries — "CAT🚀" and "CAT—" both match. `$` after is fine too. */
const AFTER = "(?![A-Za-z0-9_])";

/** Escape every regex metacharacter so a ticker like "C++" or "A.B" is
 *  matched literally rather than compiled as syntax. */
function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const patternCache = new Map<string, RegExp>();

/** The compiled whole-token test for one ticker. Cached: the poll calls this
 *  once per (post, ticker) and the registered set is small and stable. */
export function tickerPattern(ticker: string): RegExp {
  const cached = patternCache.get(ticker);
  if (cached) return cached;
  // No `g` flag: a stateful lastIndex would make `.test()` alternate results
  // across calls on the same RegExp instance.
  const re = new RegExp(`${BEFORE}${SIGIL}${escapeRegex(ticker)}${AFTER}`);
  patternCache.set(ticker, re);
  return re;
}

/** True when `ticker` appears in `text` as a whole token per the rules above. */
export function mentionsTicker(text: string, ticker: string): boolean {
  if (!ticker) return false;
  return tickerPattern(ticker).test(text);
}

/**
 * The registered tickers present in `text`, deduped, in registration order.
 *
 * Registration order (not text order) is deliberate: the poll splits a post's
 * points evenly across the returned tickers and stores them on the XPost row,
 * and a stable order keeps that array — and any diff of it — deterministic
 * regardless of how the author phrased the post.
 */
export function findTickers(text: string, registered: readonly string[]): string[] {
  if (!text) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const ticker of registered) {
    if (!ticker || seen.has(ticker)) continue;
    seen.add(ticker);
    if (tickerPattern(ticker).test(text)) out.push(ticker);
  }
  return out;
}

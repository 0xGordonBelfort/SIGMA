// Max AI — chat mention detector.
//
// Pure function. Takes a chat-message body and returns whether the
// author is addressing Max AI, plus how (handle vs vocative). Called
// from the live-chat POST route to decide whether to enqueue a Max
// reply, and reusable from anywhere else that needs the same
// recognition (the future @-mention autocomplete, moderation tools,
// transcript-driven triggers, etc.).
//
// No I/O, no Prisma, no DB. Just regex.
//
// Two pattern families are recognized:
//
//   1. HANDLE FORM — explicit `@`-prefixed mention. Reliable, no
//      ambiguity. Variants accepted:
//        @maxxai @maxx-ai @maxx_ai, in any case, and with one X
//        (@maxai @max-ai @max_ai), as it was written before
//      Surrounded by word boundaries so "@maxai..." matches but
//      "@maxairlines" does not. This form ALWAYS resolves to Max AI
//      regardless of room state — there is no human account named
//      `@maxxai` or `@maxai` (lib/reserved-handles keeps both).
//
//   2. VOCATIVE FORM — natural-language address at the start of
//      the message:
//        "hey max", "hi max", "yo max", "max,", "max?", "max:",
//        "max!", "ok max"
//      "maxx" and "max" alike: a voice that is written down has one X.
//      The token is matched case-insensitively. Word boundary
//      after "max" so "maximum" / "maxed" don't false-positive.
//      Vocative form is fuzzier — it WILL fire on rooms where a
//      human "max" account is also present, in which case the
//      orchestrator decides what to do (currently: gates on the
//      stream's coPilotEnabled flag, so Max only chimes in when
//      his Co-Pilot was explicitly turned on for that room).
//
// Why expose `form` to the caller: future-proofing. We may want
// different policies for handle vs vocative (e.g. always respond to
// handle, only respond to vocative when coPilotEnabled, never
// respond to vocative if a human `max` is on stage). Returning the
// form keeps that policy at the orchestrator layer instead of
// hardcoding it here.

/** What kind of mention was matched, if any. */
export type MaxMentionForm = "handle" | "vocative" | null;

/** Result of running the detector against a chat-message body. */
export interface MaxMentionMatch {
  /** True iff any recognized form fired. */
  matched: boolean;
  /** Which pattern family fired (null when `matched` is false). */
  form: MaxMentionForm;
  /** The actual matched substring — handy for logging + debug. */
  match: string | null;
}

// ── Handle patterns ───────────────────────────────────────────────
// `@max` followed by an optional `-` or `_` then `ai`, then a word
// boundary. Matches anywhere in the string. Case-insensitive.
// Examples that match:
//   "@maxai what?"           → "@maxai"
//   "ok @max-ai pause"        → "@max-ai"
//   "yo @MAX_AI look"        → "@MAX_AI"
//   "tag @maxai!"            → "@maxai"
// Examples that DON'T match:
//   "@maxairlines"           (word boundary fails — 'maxairlines'
//                             is a longer word)
//   "max"                    (no @)
//   "@max"                   (no 'ai' suffix; that's the human handle)
const HANDLE_PATTERN = /@maxx?[-_]?ai\b/i;

// ── Vocative patterns ─────────────────────────────────────────────
// Each pattern is anchored at the START of the message (after
// trimming whitespace). All match the literal "max" with a word
// boundary after it so longer words ("maximum", "maxed") don't fire.
//
//   1. greeting + max:  "hey max", "hi max", "yo max", "sup max",
//                       "ok max", "hello max"
//   2. max + punctuation: "max,", "max:", "max?", "max!" (the "max."
//      single-period case is intentionally NOT included — too easy
//      to false-positive on the start of an unrelated sentence)
//   3. bare:            "max " (followed by ANY whitespace + at least
//                       one more word). Catches "max what do you
//                       think" — pure vocative without punctuation.
//
// Anchored at start-of-string to avoid mid-sentence false positives
// like "I think max is the limit".
const VOCATIVE_PATTERNS: RegExp[] = [
  // greeting + max
  /^(?:hey|hi|hello|yo|sup|ok|okay|alright)\s+maxx?\b/i,
  // max + immediate punctuation
  /^maxx?\s*[,:?!]/i,
  // bare "max" followed by whitespace + at least one more character
  // (i.e. the message addresses max AND continues — not just "max"
  // alone, which is too vague to confidently route)
  /^maxx?\s+\S/i,
];

/** Run the detector against a chat-message body. */
export function detectMaxMention(body: string): MaxMentionMatch {
  if (typeof body !== "string" || body.length === 0) {
    return { matched: false, form: null, match: null };
  }
  // Handle form first — it's the most specific signal and should
  // win over any incidental vocative pattern (e.g. "hey max,
  // @maxai what's up" should report as handle, not vocative).
  const handleHit = HANDLE_PATTERN.exec(body);
  if (handleHit) {
    return { matched: true, form: "handle", match: handleHit[0] };
  }
  // Vocative form — run each pattern against the trimmed body so
  // leading whitespace doesn't defeat the start-anchor.
  const trimmed = body.trim();
  for (const pattern of VOCATIVE_PATTERNS) {
    const vHit = pattern.exec(trimmed);
    if (vHit) {
      return { matched: true, form: "vocative", match: vHit[0] };
    }
  }
  return { matched: false, form: null, match: null };
}

/** Convenience — boolean-only check. Same logic, ergonomic for
 *  call sites that don't care about the form/match details. */
export function isMaxMention(body: string): boolean {
  return detectMaxMention(body).matched;
}

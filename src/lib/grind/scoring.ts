// Grind scoring — the pure half of the X pipeline.
//
// Spec: X_AUTHORIZATION_SPEC.md §2 and §6. Everything here is a pure function
// of numbers the pull already fetched, so the whole scoring contract is
// testable without touching the network or the database. That separation is
// deliberate: `scripts/verify-grind-scoring.ts` asserts the invariants below
// on every run of `verify:all`, and it could not if scoring lived inside the
// cron route.
//
// ⚠️ "Grind" here is the X mechanic — holders tagging a hashtag to earn
// whitelist spots and marketing allocation. It is UNRELATED to `GrindedMint`
// and `scripts/grind-sigma-mints.ts`, which grind Solana vanity keypairs
// ending in "sigma". Same word, different universe. See spec §9.4.

/** Per-unit weights, founder-locked 2026-10-14 (spec §2.2).
 *
 *  The ORDERING is the product decision — post > comments > views > likes —
 *  and it encodes the anti-gaming intent: comments rank high because they are
 *  the hardest signal to manufacture, likes last because they are the easiest.
 *  See the ⚠️ on SCORE_TIERS in CreateConsole.tsx: do not reorder these to
 *  match whatever the API returns most cheaply.
 *
 *  The NUMBERS are provisional and meant to be tuned against real pull data.
 *  They live here, server-side, and never in the client — CreateConsole shows
 *  labels and ordering only, so tuning never ships a UI change. */
export const GRIND_WEIGHTS = {
  post: 50,
  reply: 30,
  view: 5,
  like: 1,
} as const;

/** log₁₀(1+x) — the fix for the magnitude inversion (spec §2).
 *
 *  ⚠️ WITHOUT THIS THE WEIGHT ORDERING INVERTS ITSELF. Impressions outrun
 *  replies by two to three orders of magnitude, so raw per-unit weights
 *  honouring "views above likes" produce a score that is ~99% views — and
 *  views are the cheapest tier to buy. The ordering would be satisfied to the
 *  letter while its entire purpose was defeated.
 *
 *  Compression applies to ALL THREE engagement tiers, not just views. Leaving
 *  replies linear was considered and rejected: replies are the cheapest
 *  engagement to manufacture between cooperating accounts, so linear replies
 *  trade a views-farming problem for a reply-farming one. The post base stays
 *  linear because it is a fixed award, not an unbounded count.
 *
 *  Clamps negatives to 0 — the API should never return them, but a negative
 *  inside a log is a NaN that would silently poison an entire leaderboard. */
export function compress(x: number): number {
  if (!Number.isFinite(x) || x <= 0) return 0;
  return Math.log10(1 + x);
}

export type PostMetrics = {
  replyCount: number;
  impressionCount: number;
  likeCount: number;
};

/** The score one post contributes to ONE hashtag's leaderboard.
 *
 *  `sigmaTagCount` is the even-split divisor (spec §6.3): a post carrying two
 *  registered hashtags gives each of them half, three gives a third.
 *
 *  ⚠️ IT COUNTS SIGMA-REGISTERED TAGS ONLY. A post tagged
 *  `#MYCOIN #crypto #memecoin` has a divisor of 1 and takes no penalty —
 *  dividing by every hashtag would make ordinary crypto-twitter phrasing
 *  self-punishing and would read as a bug to the person it happened to.
 *
 *  ⚠️ AND THE DIVISOR CANNOT BE COMPUTED PER-HASHTAG. Pulling `#ALPHA` shows
 *  only `#ALPHA`; the divisor needs the post's tags intersected with the whole
 *  registry, which makes resolution a post-level step after all pulls finish.
 *  Scoring inside the per-hashtag loop computes every divisor as 1 and quietly
 *  hands out full points for every tag on a multi-tag post. */
export function scorePost(m: PostMetrics, sigmaTagCount: number): number {
  // A post that matched no registered tag should never have been stored; if
  // one arrives, score it zero rather than dividing by zero and producing
  // Infinity, which would rank it first forever.
  if (!Number.isFinite(sigmaTagCount) || sigmaTagCount < 1) return 0;

  const raw =
    GRIND_WEIGHTS.post +
    GRIND_WEIGHTS.reply * compress(m.replyCount) +
    GRIND_WEIGHTS.view * compress(m.impressionCount) +
    GRIND_WEIGHTS.like * compress(m.likeCount);

  return round6(raw / sigmaTagCount);
}

/** The four tiers' separate contributions to one post's score.
 *
 *  Exists so a surface can SHOW the distribution rather than assert it — the
 *  whole argument in spec §2 is about how the weights distribute at real
 *  magnitudes, and a number nobody can see is a number nobody checks. The
 *  preview leaderboard renders this directly, which makes it the instrument
 *  for tuning GRIND_WEIGHTS against real data later.
 *
 *  INVARIANT: the four parts sum to scorePost() for the same inputs. The gate
 *  asserts it, because a breakdown that disagrees with the score is worse than
 *  no breakdown — it would quietly justify the wrong weights. */
export function breakdown(
  m: PostMetrics,
  sigmaTagCount: number
): { post: number; replies: number; views: number; likes: number } {
  if (!Number.isFinite(sigmaTagCount) || sigmaTagCount < 1) {
    return { post: 0, replies: 0, views: 0, likes: 0 };
  }
  const split = 1 / sigmaTagCount;
  return {
    post: round6(GRIND_WEIGHTS.post * split),
    replies: round6(GRIND_WEIGHTS.reply * compress(m.replyCount) * split),
    views: round6(GRIND_WEIGHTS.view * compress(m.impressionCount) * split),
    likes: round6(GRIND_WEIGHTS.like * compress(m.likeCount) * split),
  };
}

export type ScoredAuthor = {
  xAuthorId: string;
  score: number;
  postCount: number;
};

/** Aggregate one hashtag's observations into a leaderboard.
 *
 *  ⚠️ RECOMPUTE, NEVER INCREMENT (spec §6.5). Callers pass the full current
 *  observation set and get the whole leaderboard back. Three reasons, and all
 *  three are load-bearing:
 *    • a deleted post vanishes from search, so recomputation drops it — which
 *      closes post → farm → delete → keep the points. An incrementing ledger
 *      would bank it forever.
 *    • the weights above WILL be tuned; recomputation re-prices history for
 *      free, where a ledger bakes in whichever weights were live that day.
 *    • the pull overlaps its window by an hour on purpose, so an incrementing
 *      ledger would double-count every overlap. */
export function aggregate(
  observations: { xAuthorId: string; sigmaTagCount: number; metrics: PostMetrics }[]
): ScoredAuthor[] {
  const byAuthor = new Map<string, { score: number; postCount: number }>();

  for (const o of observations) {
    const pts = scorePost(o.metrics, o.sigmaTagCount);
    const cur = byAuthor.get(o.xAuthorId) ?? { score: 0, postCount: 0 };
    cur.score += pts;
    cur.postCount += 1;
    byAuthor.set(o.xAuthorId, cur);
  }

  return [...byAuthor.entries()]
    .map(([xAuthorId, v]) => ({
      xAuthorId,
      score: round6(v.score),
      postCount: v.postCount,
    }))
    .sort((a, b) => b.score - a.score || a.xAuthorId.localeCompare(b.xAuthorId));
}

/** Which registered tags a post carries.
 *
 *  Case-insensitive: X hashtags are case-preserving but case-insensitive for
 *  matching, so #MyCoin and #mycoin are the same tag and a creator who
 *  registered one must not lose posts that used the other. */
export function resolveTags(
  postHashtags: readonly string[],
  registry: ReadonlySet<string>
): string[] {
  const seen = new Set<string>();
  for (const h of postHashtags) {
    const norm = h.replace(/^#+/, "").toLowerCase();
    if (registry.has(norm)) seen.add(norm);
  }
  return [...seen].sort();
}

/** Six decimal places — enough that no two real scores collide, few enough
 *  that the Decimal column never carries float noise into a tie-break. */
function round6(n: number): number {
  return Math.round(n * 1e6) / 1e6;
}

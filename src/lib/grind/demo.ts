// Grind leaderboard — PREVIEW-ONLY demo data.
//
// ⚠️ THE CONTRACT CHANGED 2026-10-16, and it now matches lib/syndicates/demo
// EXACTLY — which is the point, because that module already solved this:
//   • demoGrindProjects()      → DEMO_MODE only. Beta runs with the flag on,
//                                so the cards render there for review.
//   • PREVIEW_GRIND_PROJECTS   → the dev /preview route passes it directly,
//                                so design review works with the flag off.
//
// An earlier version of this comment said "NEVER IMPORT THIS FROM A REAL
// PAGE", on the reasoning that a leaderboard inventing participants would claim
// people earned allocation they did not. That reasoning still holds and is
// why the DEMO_MODE gate is the mechanism rather than an unconditional
// export: with the flag OFF — i.e. real production — these rows do not
// exist, and the tab renders its honest empty state. The sample chip stays
// on the board wherever they DO render, so nothing here is ever presented as
// a real standing.
//
// People are NEVER invented here. The cast comes from lib/mock-content.ts's
// PERSONAS, per the demoMessages coherence rule — new demo people get added
// THERE, not in a demo module.
//
// ⚠️ SCORES ARE COMPUTED BY THE REAL SCORER, not hand-written. Every number
// below goes through aggregate()/breakdown() from ./scoring, so the preview
// shows what the pipeline would actually produce. That is the point: spec §2
// argues about how log-compressed weights distribute at real magnitudes, and
// this is the surface where that argument is checked by eye. Hand-written
// numbers would make it decorative — and would let the weights drift from
// what the board appears to justify.

import { DEMO_MODE } from "@/lib/demoMode";
import { PERSONAS } from "@/lib/mock-content";
import { mulberry32, seedFrom } from "@/lib/communities/demo";
import type { UserBadge } from "@/components/org/BadgeIcon";
import type { GrindBoardRow, GrindProjectVM } from "./types";
import type { ArtMotif } from "@/lib/communities/demo";
import type { CommunityCardVM } from "@/lib/communities/discovery";
import { tokensFor, walletsRequiredFor } from "./marketing";
import { aggregate, breakdown, type PostMetrics } from "./scoring";

/** The hashtag the preview board is ranked on. */
export const PREVIEW_GRIND_TAG = "sigma";

/** Each profile is a deliberate probe of the scoring model (spec §2).
 *
 *  Between them they answer the question the weights exist to answer: does
 *  genuine engagement out-rank bought reach, and does volume out-rank a
 *  single spike? Read the rendered board top to bottom and you can see it. */
type Profile = {
  handle: string;
  posts: number;
  /** Sigma-registered tags per post — >1 exercises the even split (§6.3). */
  tags: number;
  replies: [number, number];
  views: [number, number];
  likes: [number, number];
  /** false → a real grinder with no Sigma account yet (§7's claim prompt). */
  linked: boolean;
  note: string;
};

const PROFILES: Profile[] = [
  {
    handle: "shippingdaily",
    posts: 14, tags: 1,
    replies: [8, 25], views: [20_000, 80_000], likes: [300, 900],
    linked: true,
    note: "Volume grinder — steady genuine engagement, every day.",
  },
  {
    handle: "junodelta",
    posts: 6, tags: 1,
    replies: [40, 120], views: [5_000, 15_000], likes: [120, 400],
    linked: true,
    note: "Reply magnet — fewer posts, real conversation on each.",
  },
  {
    handle: "ashbuilds",
    posts: 8, tags: 1,
    replies: [12, 30], views: [9_000, 26_000], likes: [180, 520],
    linked: true,
    note: "Steady mid-table.",
  },
  {
    handle: "ariascout",
    posts: 5, tags: 1,
    replies: [10, 28], views: [7_000, 21_000], likes: [140, 430],
    linked: false,
    note: "Grinding, but has never linked an X account — score accrues anyway.",
  },
  {
    handle: "leofounder",
    posts: 10, tags: 3,
    replies: [15, 35], views: [12_000, 40_000], likes: [220, 640],
    linked: true,
    note: "Tags three projects per post — every post worth a third.",
  },
  {
    handle: "kirawave",
    posts: 1, tags: 1,
    replies: [9, 9], views: [1_240_000, 1_240_000], likes: [11_800, 11_800],
    linked: true,
    note: "One viral post, 1.2M views — and it does not top the board.",
  },
  {
    handle: "ronanmint",
    posts: 9, tags: 1,
    replies: [0, 2], views: [800, 2_000], likes: [2_000, 5_000],
    linked: true,
    note: "Like farmer — thousands of likes, almost no conversation.",
  },
  {
    handle: "tobimakes",
    posts: 2, tags: 1,
    replies: [4, 11], views: [2_400, 6_100], likes: [60, 190],
    linked: true,
    note: "Long tail — turned up twice.",
  },
];

function span(rnd: () => number, [lo, hi]: [number, number]): number {
  return lo === hi ? lo : Math.round(lo + rnd() * (hi - lo));
}

/** Deterministic per-handle post stream — stable across reloads, so the board
 *  does not reshuffle between two screenshots of the same design review. */
function postsFor(p: Profile, salt = ""): PostMetrics[] {
  // The salt is PREFIXED, not appended: seedFrom is FNV-1a, which clusters
  // hard on shared PREFIXES — a suffix salt would leave every project's
  // streams nearly identical.
  const rnd = mulberry32(seedFrom(`${salt}:grind:${p.handle}`));
  return Array.from({ length: p.posts }, () => ({
    replyCount: span(rnd, p.replies),
    impressionCount: span(rnd, p.views),
    likeCount: span(rnd, p.likes),
  }));
}

function buildBoard(salt = "", take = PROFILES.length): GrindBoardRow[] {
  const streams = PROFILES.slice(0, take).map((p) => ({ p, posts: postsFor(p, salt) }));

  // The REAL scorer decides the ranking. Nothing here orders by hand.
  const ranked = aggregate(
    streams.flatMap(({ p, posts }) =>
      posts.map((metrics) => ({
        xAuthorId: p.handle,
        sigmaTagCount: p.tags,
        metrics,
      }))
    )
  );

  return ranked.map((r, i) => {
    const { p, posts } = streams.find((s) => s.p.handle === r.xAuthorId)!;
    const persona = PERSONAS.find((x) => x.username === p.handle);

    const parts = posts.reduce(
      (acc, m) => {
        const b = breakdown(m, p.tags);
        return {
          post: acc.post + b.post,
          replies: acc.replies + b.replies,
          views: acc.views + b.views,
          likes: acc.likes + b.likes,
        };
      },
      { post: 0, replies: 0, views: 0, likes: 0 }
    );

    const raw = posts.reduce(
      (acc, m) => ({
        replies: acc.replies + m.replyCount,
        views: acc.views + m.impressionCount,
        likes: acc.likes + m.likeCount,
      }),
      { replies: 0, views: 0, likes: 0 }
    );

    return {
      rank: i + 1,
      handle: p.handle,
      displayName: persona?.displayName ?? p.handle,
      avatarUrl: persona?.avatarUrl ?? "",
      badges: (persona?.badges ?? []) as UserBadge[],
      linked: p.linked,
      note: p.note,
      score: r.score,
      postCount: r.postCount,
      tagsPerPost: p.tags,
      parts: {
        post: round2(parts.post),
        replies: round2(parts.replies),
        views: round2(parts.views),
        likes: round2(parts.likes),
      },
      raw,
    };
  });
}

function round2(n: number) {
  return Math.round(n * 100) / 100;
}

export const PREVIEW_GRIND_BOARD: GrindBoardRow[] = buildBoard();

export type { GrindBoardRow };


/* ══════════════════════════════════════════════════════════════════════
   PRE-LAUNCH PROJECTS — the Grinding tab on /communities.
   Same preview-only contract as the board above.
   ══════════════════════════════════════════════════════════════════════ */

const PROJECTS: {
  id: string;
  name: string;
  ticker: string;
  hashtag: string;
  motif: ArtMotif;
  hue: number;
  pct: number;
  windowHours: number;
  hoursLeft: number;
  qualified: number;
  boardSize: number;
}[] = [
  {
    id: "orbital",
    name: "Orbital",
    ticker: "ORB",
    hashtag: "orbital",
    motif: "rings",
    hue: 196,
    pct: 8,
    windowHours: 168,
    hoursLeft: 41,
    // 40 required, 31 qualified — close, and the card has to show that.
    qualified: 31,
    boardSize: 8,
  },
  {
    id: "verdant",
    name: "Verdant",
    ticker: "VRD",
    hashtag: "verdant",
    motif: "wave",
    hue: 128,
    pct: 20,
    windowHours: 504,
    hoursLeft: 388,
    // 100 required, 12 qualified — a long way off, with time to go.
    qualified: 12,
    boardSize: 6,
  },
  {
    id: "lumen",
    name: "Lumen",
    ticker: "LMN",
    hashtag: "lumen",
    motif: "gems",
    hue: 44,
    pct: 3,
    windowHours: 72,
    hoursLeft: 6,
    // 15 required, 17 qualified — ALREADY MET, and six hours left.
    qualified: 17,
    boardSize: 5,
  },
  {
    id: "tessera",
    name: "Tessera",
    ticker: "TSR",
    hashtag: "tessera",
    motif: "grid",
    hue: 286,
    pct: 5,
    windowHours: 24,
    hoursLeft: 3,
    // 25 required, 9 qualified, three hours left — this one is going to BURN,
    // and the card should make that legible before it happens.
    qualified: 9,
    boardSize: 4,
  },
];

/* Each project renders as a REAL CommunityCardVM — the same shape
   /communities feeds CommunityGridCard — so the two grids are the same
   component, not lookalikes (founder 2026-10-15).

   ⚠️ marketCapUsd IS null ON PURPOSE. These tokens are not live, so there is
   no market cap, and formatUsdCompact(null) renders the em dash this codebase
   requires for an unknown figure — never a 0, never an invented number. If a
   pre-launch token should instead show a presale-derived valuation, that is a
   data decision and the VM already has the slot for it.

   Creators come from PERSONAS, like every other demo cohort. */
const CREATORS = ["shippingdaily", "kirawave", "leofounder", "junodelta"];

export const PREVIEW_GRIND_PROJECTS: GrindProjectVM[] = PROJECTS.map((p, i) => {
  const persona = PERSONAS.find((x) => x.username === CREATORS[i % CREATORS.length]);
  const board = buildBoard(p.id, p.boardSize);
  const card: CommunityCardVM = {
    mint: `prelaunch-${p.id}`,
    name: p.name,
    ticker: p.ticker,
    imageUrl: null,
    /* ⚠️ THIS SLOT IS THE GRINDER COUNT ON A PRE-LAUNCH CARD (founder
       2026-10-15). The card renders memberCount beside the Users glyph, above
       the diamonds — and a token that is not live has no members, so what the
       number means here is "people currently grinding for this airdrop".
       Same glyph, same seat, honest value. */
    memberCount: p.qualified + 40 + p.pct * 7,
    holderCount: 0,
    marketCapUsd: null,
    change24hPct: 0,
    ageDays: Math.max(0, Math.round((p.windowHours - p.hoursLeft) / 24)),
    gated: false,
    creator: {
      handle: persona?.username ?? "sigma",
      avatarUrl: persona?.avatarUrl ?? null,
      isReal: false,
    },
    live: false,
    badges: (persona?.badges ?? []) as UserBadge[],
    hearts: 18 + p.pct * 3,
    diamonds: 4 + p.pct,
    motif: p.motif,
    hue: p.hue,
    rank: null,
  };

  return {
    id: p.id,
    name: p.name,
    ticker: p.ticker,
    hashtag: p.hashtag,
    card,
    allocationPct: p.pct,
    tokens: tokensFor(p.pct),
    walletsRequired: walletsRequiredFor(p.pct),
    walletsQualified: p.qualified,
    // The fixture has no chain and no snapshot, so its "latched" threshold is
    // its own sample count — the real reader reads published snapshots.
    thresholdMet: p.qualified >= walletsRequiredFor(p.pct),
    // Every fixture farms in the open (the mode anyone can take part in).
    mode: "OPEN",
    windowHours: p.windowHours,
    hoursLeft: p.hoursLeft,
    participants: card.memberCount,
    // Every fixture's window is open (hoursLeft > 0), so none has left the
    // tab. `live` means "the window has closed" since 2026-10-17 (types.ts).
    live: false,
    // The preview chip's one source (PreLaunchTab): a fixture says it is one
    // wherever it renders, and a real row never carries this.
    sample: true,
    // DERIVED from the board, never hand-set: the rail's number and the
    // board's rows are then the same claim, and tuning the weights moves
    // both together.
    bio: persona?.bio ?? null,
    creatorBadges: (persona?.badges ?? []) as UserBadge[],
    totalPoints: Math.round(
      board.reduce((n, r) => n + r.score, 0)
    ),
    board,
  };
});

/** The demo cohort for the REAL /communities route — DEMO_MODE only, the
 *  same contract as demoSyndicates(). Empty with the flag off. */
export function demoGrindProjects(): GrindProjectVM[] {
  if (!DEMO_MODE) return [];
  /* ⚠️ THE MIGRATION IS A FILTER (founder 2026-10-16: "pre-launch tokens need
     to migrate to the communities tab once they go live").

     There is no move to perform — the migration IS this filter plus the
     Communities list's own query. Everything that travels with a token (its
     room, its chat history, its members, its hashtag and the airdrop board
     those points were earned on) travels because all of it is keyed on the
     MINT. Nothing is copied and nothing is rebuilt; only which tab lists it
     changes.

     2026-10-17 (§3.5a): `live` now means the AIRDROP WINDOW HAS CLOSED, not
     "trading" — a real campaign trades from its first day while its window
     runs for up to 21 more, so "not trading yet" would have excluded every
     real row. The real reader (lib/grind/preLaunch.ts) applies the same rule
     in its query. Every fixture's window is open, so this removes nothing. */
  return PREVIEW_GRIND_PROJECTS.filter((p) => !p.live);
}

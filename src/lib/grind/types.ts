// Grind view-model types — shared by the real leaderboard and the preview
// demo, so that NEITHER has to import the other.
//
// This file exists for one structural reason: GrindLeaderboard must never
// import lib/grind/demo. A `import type` would be erased at compile time and
// carry no demo data, but it would still READ as the real component depending
// on the preview fixture, and the rule ("mock data only on the preview route")
// is easier to keep when it is impossible to break rather than merely
// unlikely. See X_AUTHORIZATION_SPEC.md §7.

import type { UserBadge } from "@/components/org/BadgeIcon";
import type { CommunityCardVM } from "@/lib/communities/discovery";

export type GrindBoardRow = {
  rank: number;
  handle: string;
  displayName: string;
  avatarUrl: string;
  badges: UserBadge[];
  /** false → a real grinder with no Sigma account yet (spec §7). */
  linked: boolean;
  /** Preview-only annotation; empty on real rows. */
  note: string;
  score: number;
  postCount: number;
  tagsPerPost: number;
  /** Per-tier contribution, summed over the author's posts (spec §2.2). */
  parts: { post: number; replies: number; views: number; likes: number };
  /** Raw totals, so a surface can show what the compression acted on. */
  raw: { replies: number; views: number; likes: number };
};

/** A pre-launch token running the marketing allocation — what the Grinding
 *  tab on /communities lists. Not live yet; grindable now.
 *
 *  The THRESHOLD and the fine print belong on this card, never on the
 *  leaderboard beside it (founder 2026-10-15): the board ranks people, the
 *  card states the deal. */
export type GrindProjectVM = {
  id: string;
  name: string;
  ticker: string;
  /** The grind hashtag — what holders tag on X. Not the ticker. */
  hashtag: string;
  /** The IDENTICAL community token card this project renders as (founder
   *  2026-10-15). Not a lookalike: PreLaunchTab hands this straight to
   *  CommunityGridCard, so the Pre-launch grid and the Communities grid are
   *  the same component with the same data shape. The only addition is the
   *  green magnifier. */
  card: CommunityCardVM;
  /** Whole percent, 1-20. */
  allocationPct: number;
  /** pct x 10,000,000 — EXTRA supply on top of the billion. */
  tokens: number;
  /** pct x 5 qualifying wallets. Miss it and the allocation BURNS. */
  walletsRequired: number;
  walletsQualified: number;
  windowHours: number;
  hoursLeft: number;
  participants: number;
  /** Once the token is LIVE it leaves the Pre-launch tab and is found under
   *  Communities instead. Nothing moves — the room, chat, members, hashtag
   *  and board are all keyed on the mint, which does not change at launch;
   *  only which list matches it does. */
  live: boolean;
  /** COMBINED TOTAL POINTS across everyone grinding this hashtag — the
   *  figure the Top Pre-launches rail ranks on (founder 2026-10-16). Sum of
   *  the project's own board, so the rail and the board can never tell
   *  different stories about the same project. */
  totalPoints: number;
  /** Creator bio — the header's blurb line (founder 2026-10-16). */
  bio: string | null;
  /** Creator's affiliate / delta / verification badges for the header's
   *  identity row. Same UserBadge[] every other surface renders. */
  creatorBadges: UserBadge[];
  board: GrindBoardRow[];
};

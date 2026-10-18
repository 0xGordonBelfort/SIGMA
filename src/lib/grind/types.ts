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
  /* The breakdown below is the preview's (lib/grind/demo runs the real
     scorer per post, so the design review can read the weights). A REAL row
     leaves it absent: GrindScore stores the total and the post count, not the
     per-tier split, and no surface renders it (the board is identity, rank,
     score — founder 2026-10-15). Absent, never zero — zeros would be a
     breakdown nobody measured. */
  tagsPerPost?: number;
  /** Per-tier contribution, summed over the author's posts (spec §2.2). */
  parts?: { post: number; replies: number; views: number; likes: number };
  /** Raw totals, so a surface can show what the compression acted on. */
  raw?: { replies: number; views: number; likes: number };
};

/** The claim a pre-launch board offers (review fix, 2026-10-17): the
 *  campaign's ticker — /api/marketing/proof's key — its mint, and how the
 *  campaign is named ("#tag"). ClaimAffordance renders it only for a wallet
 *  that has a leaf in the published snapshot. */
export type GrindClaimVM = { ticker: string; mint: string; label: string };

/** A token running pre-launch marketing (retitled 2026-10-17; code keeps
 *  `marketing`) whose AIRDROP WINDOW IS OPEN — what the Pre-launch tab on
 *  /communities lists. Real rows come from src/lib/grind/preLaunch.ts (the
 *  campaigns the composer registers, converged 2026-10-17, §3.5a); the
 *  DEMO_MODE / preview fixture comes from lib/grind/demo and never mixes
 *  with them.
 *
 *  "Pre-launch" names the airdrop window, not the market: a real campaign's
 *  window opens at creation and its token trades within a day, so every real
 *  row is trading while it farms.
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
  /** Payable wallets the NEXT snapshot would carry (countPayableWalletsFor —
   *  the poll's own planner). A would-be count, so every surface labels it
   *  "would qualify at the next snapshot": the chain counts only what a
   *  published snapshot asserts, and a deferred publish (GATE_NOT_ON_CHAIN,
   *  GRIND_PULL_INCOMPLETE) can leave this above the threshold while the
   *  allocation burns. Never the met/at-risk signal — `thresholdMet` is. */
  walletsQualified: number;
  /** The threshold as the CHAIN latched it, read without RPC (review fix,
   *  2026-10-17): true ⇔ some PUBLISHED MarketingSnapshot of the campaign
   *  asserted participantCount ≥ thresholdWallets — exactly the publish at
   *  which the program sets `threshold_met`, which then never unsets. The
   *  peek's met / at-risk tone comes from this, never from walletsQualified.
   *  The fixture sets it from its own sample counts. */
  thresholdMet: boolean;
  /** Who can be paid — the founder's INTENT (MarketingCampaign.mode). OPEN:
   *  any scorer who connected X, minus wallets the creator removed on chain;
   *  WHITELIST: only wallets the creator approved on chain ("Whitelist —
   *  only dashboard-approved wallets participate", founder 2026-10-17).
   *  Founder-curated is never listed (§3.10 #13). The peek, the board and
   *  Connect X say which, so a whitelist is never presented as open to
   *  anyone who connects X. */
  mode: "OPEN" | "WHITELIST";
  /** The signed-in viewer launched this coin. The founder set is never paid
   *  from its own allocation (the program refuses allocation.founder; the
   *  poll drops every wallet of the creator), so these surfaces never tell
   *  the creator "Counted". Absent / false for everyone else and the
   *  fixture. */
  viewerIsCreator?: boolean;
  /** What the board's Claim asks for — real campaigns only; the fixture has
   *  nothing to claim. */
  claim?: GrindClaimVM;
  windowHours: number;
  hoursLeft: number;
  /** People FARMING the hashtag — every scored author, Sigma account or not
   *  (the rail's "{n} farming"). Not walletsQualified: only an author who
   *  connected X and holds a Solana wallet is payable. */
  participants: number;
  /** The airdrop WINDOW HAS CLOSED (redefined 2026-10-17, §3.5a — it used
   *  to mean "the token is trading", which every real campaign is from its
   *  first day). A closed window leaves the Pre-launch tab and the token is
   *  found under Communities only. Nothing moves — the room, chat, members,
   *  hashtag and board are all keyed on the mint; only which list matches it
   *  does. */
  live: boolean;
  /** ISO instant the window closes (the allocation's claim_end, else the
   *  registered GrindHashtag window). Real rows carry it so the room's
   *  countdown ticks to the chain's clock; the fixture derives it from
   *  hoursLeft. */
  closesAt?: string;
  /** Payable wallets past the snapshot leaf cap (MAX_SNAPSHOT_LEAVES) — earned, not in the
   *  next snapshot (countPayableWalletsFor). The board says so when it is
   *  not 0. Absent on the fixture. */
  cut?: number;
  /** Fixture rows (lib/grind/demo) — the preview chip renders only where
   *  this is set, never on a real row. */
  sample?: boolean;
  /** COMBINED TOTAL POINTS across everyone grinding this hashtag — the
   *  figure the Top Pre-launches rail ranks on (founder 2026-10-16). Sum of
   *  the project's own board, so the rail and the board can never tell
   *  different stories about the same project. On a real row it is summed
   *  over EVERY scored author, so it stays the board's total even where the
   *  list ships no rows (see `board`). */
  totalPoints: number;
  /** Creator bio — the header's blurb line (founder 2026-10-16). */
  bio: string | null;
  /** Creator's affiliate / delta / verification badges for the header's
   *  identity row. Same UserBadge[] every other surface renders. */
  creatorBadges: UserBadge[];
  /** Ranked people. On the /communities LIST a real row carries its board
   *  only where the tab itself shows it (a chat-off card docks the trading
   *  view with the board); a chat-on card's board loads in its room. The
   *  room's own read (getPreLaunchProject) always carries it. */
  board: GrindBoardRow[];
};

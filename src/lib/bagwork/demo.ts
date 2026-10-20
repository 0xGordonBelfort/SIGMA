// Bag Work — demo bounties + Top Earners (demo-switch / empty-DB fallback only).
//
// ── COHERENCE ────────────────────────────────────────────────────────────
// Every poster, earner and payee here is one of the CANONICAL personas from
// src/lib/mock-content.ts (@tobimakes, @kirawave, @junodelta, @shippingdaily,
// @leofounder, @ariascout, @ashbuilds, @ronanmint), and every token reward is
// a real row from FAKE_SIGMA_LAUNCHES (same mint, same artwork, same price the
// Terminal quotes). The board previously ran its own parallel cast
// (@sigmastudio, @djheat, @copychief, @diamondhands…) that appears nowhere
// else in the product — a demo dies faster on two casts than on emptiness.
//
// Avatars + badges are read straight off the persona record, so a face on a
// bounty card is the same face on the leaderboard and in For You.
//
// ── HONESTY ──────────────────────────────────────────────────────────────
// Every row is `{ demo: true }` with a "demo-" id, so BountyCard's heart is
// local-only and BagWorkPageLayout.onAction refuses every write ("Sample
// bounty — post a real one to try this"). No demo row carries a poster wallet
// and none is on-chain-escrowed, so nothing here can be mistaken for money
// that actually moved.
//
// EVERY builder takes a required `demo` (the viewer's demo switch) and
// short-circuits to empty when it is false. The call sites (getBounties /
// leaderboard.ts) already gate, so this is belt-and-braces: with the switch
// off the board renders exactly the honest empty state it does today, even
// if a future caller forgets the guard.
//
// Multi-winner shape: slot counts + a viewerClaim on the rows that simulate
// "you" working.

import { DEMO_SOL_USD } from "@/lib/portfolio/demoStory";
import { PERSONAS, getPersonaByHandle } from "@/lib/mock-content";
import { FAKE_SIGMA_LAUNCHES } from "@/components/launchpad/fakeLaunches";
import { toRaw, rawToNumber, displayCompact } from "./format";
import { buildRewardVM } from "./reward";
import { heartCount, diamondReward } from "./engagement";
import type {
  BountyCurrency,
  BountyStatus,
  BountyUserVM,
  BountyVM,
  HighestOpenVM,
  RecentPayoutVM,
  RewardVM,
  TopEarnerVM,
  ViewerClaimVM,
} from "./types";

/** Poster VM for a canonical persona — real avatar, real badges, real handle.
 *  Falls back to a bare row only if a handle is ever renamed in mock-content
 *  (which is owned elsewhere), so a typo degrades instead of crashing. */
function persona(handle: string): BountyUserVM {
  const p = getPersonaByHandle(handle);
  if (!p) {
    return { id: `demo-${handle}`, username: handle, displayName: null, avatarUrl: null, badges: [] };
  }
  return {
    id: p.id,
    username: p.username,
    displayName: p.displayName,
    avatarUrl: p.avatarUrl,
    badges: p.badges,
  };
}

/** The canonical launch row for a ticker — mint + artwork + live price, so a
 *  token-denominated reward is worth what the Terminal says it's worth. */
function launch(ticker: string) {
  return FAKE_SIGMA_LAUNCHES.find((l) => l.ticker === ticker) ?? null;
}

/** Board artwork. Seeded picsum (the same source every other fixture surface
 *  uses) so the grid is image-first instead of a wall of currency glyphs. */
function graphic(seed: string): string {
  return `https://picsum.photos/seed/sigma-bounty-${seed}/800/800`;
}

const now = () => Date.now();
const iso = (ms: number) => new Date(now() + ms).toISOString();
const ago = (ms: number) => new Date(now() - ms).toISOString();
const MIN = 60_000;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/* SOL/USD comes from THE ONE DEMO MONEY STORY (lib/portfolio/demoStory —
 * imported above), not a local constant. This file used to carry its own
 * `const DEMO_SOL_USD = 150`, so a 3.5 SOL bounty was worth $525 on the board
 * while /portfolio and /dashboard priced the identical SOL at $152. One
 * number now drives the board, the portfolio and the Diamond market's wallet.
 * Only ever used to fill RewardVM.usd on DEMO rows — the real board reads
 * fetchSolUsd(). */

interface RewardSeed {
  currency: BountyCurrency;
  symbol: string;
  decimals: number;
  amount: number;
  mint?: string | null;
  usd?: number | null;
  imageUrl?: string | null;
}
function reward(r: RewardSeed): RewardVM {
  return buildRewardVM({
    currency: r.currency,
    mint: r.mint ?? null,
    symbol: r.symbol,
    decimals: r.decimals,
    raw: toRaw(r.amount, r.decimals),
    usd: r.usd ?? null,
    imageUrl: r.imageUrl ?? null,
  });
}

/** SOL reward priced off DEMO_SOL_USD so the card's big-dollar readout and
 *  its "3.5 SOL" chip can't disagree. */
function sol(amount: number): RewardVM {
  return reward({
    currency: "SOL",
    symbol: "SOL",
    decimals: 9,
    amount,
    usd: Math.round(amount * DEMO_SOL_USD),
  });
}

function usdc(amount: number): RewardVM {
  return reward({ currency: "USDC", symbol: "USDC", decimals: 6, amount, usd: amount });
}

/** SPL reward in a REAL fixture token — mint, artwork and USD value all come
 *  off the FAKE_SIGMA_LAUNCHES row, so `20M BONK` is worth exactly
 *  20,000,000 × the price the Terminal shows for BONK. */
function spl(ticker: string, amount: number): RewardVM {
  const l = launch(ticker);
  return reward({
    currency: "TOKEN",
    symbol: ticker,
    decimals: 6,
    amount,
    mint: l?.mint ?? null,
    usd: l && l.priceUsd > 0 ? Math.round(amount * l.priceUsd) : null,
    imageUrl: l?.logoUrl ?? l?.imageUrl ?? null,
  });
}

interface Seed {
  id: string;
  title: string;
  description: string;
  deliverables: string[];
  reward: RewardVM;
  status: BountyStatus;
  poster: BountyUserVM;
  graphicSeed: string;
  /** Listing deadline in days — the create flow's 30 / 60 / 90d field. */
  deadlineDays?: 30 | 60 | 90;
  /** How long ago the listing was posted (ms). Drives the card's "Xd ago". */
  postedAgoMs?: number;
  winners?: number;
  winnersApproved?: number;
  winnersPaid?: number;
  activeClaims?: number;
  submittedClaims?: number;
  approvedClaims?: number;
  viewerClaim?: ViewerClaimVM | null;
  featuredMint?: string | null;
  viewerIsPoster?: boolean;
  escrowStatus?: BountyVM["escrowStatus"];
}

/* ─── The board ──────────────────────────────────────────────────────────
 * Fourteen listings spanning every state the card can render:
 *
 *   OPEN, nobody on it .............. demo-clipstudio, demo-onboarding,
 *                                     demo-longevity
 *   OPEN, workers mid-window ........ demo-badges, demo-liquidity, demo-cards
 *   OPEN, submissions in review ..... demo-bonkmeme (poster = a persona),
 *                                     demo-streams (poster = YOU → "Review 4")
 *   OPEN, slots partly awarded ...... demo-bonkmeme (1/3 won), demo-i18n
 *   CLAIMED BY YOU (clock running) .. demo-thread
 *   IN REVIEW (your submission) ..... demo-goatthread
 *   APPROVED (redeem your share) .... demo-i18n
 *   PAID (redeemed, completed) ...... demo-communities, demo-dexdocs
 *   DRAFT (unfunded, poster-only) ... demo-vaultart
 */
const SEEDS: Seed[] = [
  // ── OPEN · workers on it ───────────────────────────────────────────────
  {
    id: "demo-badges",
    title: "Design 5 animated diamond-tier badges",
    description:
      "Looping Lottie/MP4 badges for the Gold, Blue and Green tiers to drop into the Diamonds showcase. Same ink/green system as the rest of the app.",
    deliverables: [
      "5 looping badges (Gold, Blue, Green + 2 variants)",
      "Source files (After Effects or Lottie JSON)",
      "Transparent background, ≤2s loop",
    ],
    reward: sol(3.5),
    status: "OPEN",
    poster: persona("tobimakes"),
    graphicSeed: "badges",
    deadlineDays: 30,
    postedAgoMs: 5 * HOUR,
    activeClaims: 2,
  },
  {
    id: "demo-bonkmeme",
    title: "Meme us to the moon: 20M $BONK for a viral clip",
    description:
      "Make a 15–30s clip that gets $BONK in front of a new room. Degen energy encouraged, keep it SFW. Top 3 clips win a share.",
    deliverables: ["15–30s vertical clip", "Post it + tag the token page", "Ticker visible on screen"],
    reward: spl("BONK", 20_000_000),
    status: "OPEN",
    poster: persona("kirawave"),
    graphicSeed: "bonkmeme",
    deadlineDays: 30,
    postedAgoMs: 19 * HOUR,
    featuredMint: launch("BONK")?.mint ?? null,
    winners: 3,
    winnersApproved: 1,
    activeClaims: 6,
    submittedClaims: 2,
  },
  {
    id: "demo-liquidity",
    title: "Write the liquidity-provider explainer for the DEX",
    description:
      "Plain-English walkthrough of adding, removing and tracking LP on the Sigma DEX. Screenshots welcome, jargon isn't.",
    deliverables: ["1,200–1,800 words", "Screenshots of each step", "One worked fee example"],
    reward: usdc(750),
    status: "OPEN",
    poster: persona("junodelta"),
    graphicSeed: "liquidity",
    deadlineDays: 60,
    postedAgoMs: 2 * DAY,
    winners: 2,
    activeClaims: 3,
  },
  {
    id: "demo-cards",
    title: "Audit every cue card for the 5-across grid",
    description:
      "Walk the Terminal, Communities and For You grids at 1440px and log anything that breaks the cue-card grammar. One row per finding.",
    deliverables: ["Spreadsheet of findings", "Screenshot per finding", "Severity column"],
    reward: sol(1.8),
    status: "OPEN",
    poster: persona("leofounder"),
    graphicSeed: "cards",
    deadlineDays: 30,
    postedAgoMs: 8 * HOUR,
    activeClaims: 4,
    submittedClaims: 1,
  },

  // ── OPEN · nobody on it yet ────────────────────────────────────────────
  {
    id: "demo-clipstudio",
    title: "Cut 10 highlight clips from last week's spaces",
    description:
      "Pull the best 30 seconds out of ten recorded rooms with Clip Studio. Captions on, ticker card at the end.",
    deliverables: ["10 clips, 9:16", "Burned-in captions", "Posted from the Clips tab"],
    reward: spl("GOAT", 900),
    status: "OPEN",
    poster: persona("ashbuilds"),
    graphicSeed: "clipstudio",
    deadlineDays: 30,
    postedAgoMs: 42 * MIN,
    featuredMint: launch("GOAT")?.mint ?? null,
  },
  {
    id: "demo-onboarding",
    title: "Rewrite the onboarding copy for first-time traders",
    description:
      "Six screens, currently written for people who already know what a bonding curve is. Make it land for someone whose first wallet is 20 minutes old.",
    deliverables: ["6 screens of copy", "Two headline options per screen", "Keep it under 40 words a screen"],
    reward: usdc(400),
    status: "OPEN",
    poster: persona("ariascout"),
    graphicSeed: "onboarding",
    deadlineDays: 90,
    postedAgoMs: 3 * DAY,
  },
  {
    id: "demo-longevity",
    title: "Design the room art for the 5am Club space",
    description:
      "One 16:9 room background plus a matching square cue-card crop. Cold, clean, early-morning. No stock gym photos.",
    deliverables: ["16:9 room background", "1:1 cue-card crop", "Source file"],
    reward: sol(0.9),
    status: "OPEN",
    poster: persona("ronanmint"),
    graphicSeed: "longevity",
    deadlineDays: 30,
    postedAgoMs: 6 * HOUR,
  },

  // ── YOUR pipeline ──────────────────────────────────────────────────────
  {
    id: "demo-thread",
    title: "Write the launch-day thread for the next Sigma presale",
    description:
      "8–12 posts, punchy, one hook and a CTA to the launchpad. Two writers win a share.",
    deliverables: ["8–12 posts", "One strong hook", "CTA to the launchpad"],
    reward: usdc(500),
    status: "OPEN",
    poster: persona("shippingdaily"),
    graphicSeed: "thread",
    deadlineDays: 30,
    postedAgoMs: 20 * HOUR,
    winners: 2,
    activeClaims: 3,
    viewerClaim: {
      id: "demo-claim-thread",
      status: "ACTIVE",
      expiresAt: iso(4 * HOUR + 37 * MIN),
      submissionUrl: null,
    },
  },
  {
    id: "demo-goatthread",
    title: "Record a 60-second walkthrough of the $GOAT token page",
    description:
      "Screen recording with voiceover: chart, holders, callouts, trade ticket. Your submission is with the poster.",
    deliverables: ["60s screen recording", "Voiceover", "1080p or better"],
    reward: spl("GOAT", 400),
    status: "OPEN",
    poster: persona("kirawave"),
    graphicSeed: "goatwalk",
    deadlineDays: 30,
    postedAgoMs: 2 * DAY,
    featuredMint: launch("GOAT")?.mint ?? null,
    winners: 2,
    submittedClaims: 2,
    viewerClaim: {
      id: "demo-claim-goat",
      status: "SUBMITTED",
      expiresAt: iso(9 * HOUR),
      submissionUrl: "https://sigma.example/submissions/goat-walkthrough",
    },
  },
  {
    id: "demo-i18n",
    title: "Translate the onboarding flow to Spanish",
    description:
      "Natural, not machine-literal. Your submission is approved — redeem your share from escrow.",
    deliverables: [
      "Translate all onboarding strings",
      "Natural, not machine-literal",
      "Keep the ticker symbols in English",
    ],
    reward: usdc(360),
    status: "OPEN",
    poster: persona("junodelta"),
    graphicSeed: "i18n",
    deadlineDays: 60,
    postedAgoMs: 4 * DAY,
    winners: 2,
    winnersApproved: 1,
    viewerClaim: {
      id: "demo-claim-i18n",
      status: "APPROVED",
      expiresAt: iso(12 * HOUR),
      submissionUrl: "https://sigma.example/submissions/onboarding-es",
    },
  },
  {
    id: "demo-streams",
    title: "Shoot a 30-second promo clip for Live Spaces",
    description:
      "Vertical 9:16, show a live room and a super-chat moment. Four submissions are in — review them to award the slots.",
    deliverables: ["30s vertical clip", "Show a live room + super chat", "No watermark"],
    reward: usdc(250),
    status: "OPEN",
    poster: persona("tobimakes"),
    graphicSeed: "streams",
    deadlineDays: 30,
    postedAgoMs: 26 * HOUR,
    winners: 2,
    activeClaims: 1,
    submittedClaims: 4,
    viewerIsPoster: true,
  },
  {
    id: "demo-vaultart",
    title: "Loot-box art for the Vault reveal animation",
    description:
      "Draft — only you can see this. Fund the escrow and it goes live on the board the moment the deposit confirms.",
    deliverables: ["3D Σ loot box", "Open + idle states", "Transparent PNG sequence"],
    reward: sol(2.4),
    status: "OPEN",
    escrowStatus: "UNFUNDED",
    poster: persona("tobimakes"),
    graphicSeed: "vaultart",
    deadlineDays: 60,
    postedAgoMs: 35 * MIN,
    viewerIsPoster: true,
  },

  // ── PAID / settled ─────────────────────────────────────────────────────
  {
    id: "demo-communities",
    title: "Seed 10 new communities with intro posts",
    description: "All slots delivered and paid out of escrow. Counts toward Top Earners.",
    deliverables: ["10 communities", "One intro post each", "No duplicate copy"],
    reward: sol(1.2),
    status: "COMPLETED",
    poster: persona("shippingdaily"),
    graphicSeed: "communities",
    deadlineDays: 30,
    postedAgoMs: 9 * DAY,
    winners: 2,
    winnersApproved: 2,
    winnersPaid: 2,
    viewerClaim: {
      id: "demo-claim-communities",
      status: "REDEEMED",
      expiresAt: ago(3 * HOUR),
      submissionUrl: "https://sigma.example/submissions/communities-seed",
    },
  },
  {
    id: "demo-dexdocs",
    title: "Document the swap route picker",
    description: "Shipped, approved and redeemed. The reward left escrow three days ago.",
    deliverables: ["Route-picker walkthrough", "Slippage + fee section", "Two annotated screenshots"],
    reward: usdc(300),
    status: "COMPLETED",
    poster: persona("leofounder"),
    graphicSeed: "dexdocs",
    deadlineDays: 30,
    postedAgoMs: 14 * DAY,
    winners: 1,
    winnersApproved: 1,
    winnersPaid: 1,
    viewerClaim: {
      id: "demo-claim-dexdocs",
      status: "REDEEMED",
      expiresAt: ago(3 * DAY),
      submissionUrl: "https://sigma.example/submissions/route-picker",
    },
  },
];

function toVM(seed: Seed): BountyVM {
  const escrowStatus =
    seed.escrowStatus ?? (seed.status === "COMPLETED" ? "RELEASED" : "FUNDED");
  const postedAgo = seed.postedAgoMs ?? 5 * HOUR;
  return {
    id: seed.id,
    title: seed.title,
    description: seed.description,
    graphicUrl: graphic(seed.graphicSeed),
    deliverables: seed.deliverables,
    featuredMint: seed.featuredMint ?? null,
    reward: seed.reward,
    status: seed.status,
    escrowStatus,
    poster: seed.poster,
    winners: seed.winners ?? 1,
    winnersApproved: seed.winnersApproved ?? 0,
    winnersPaid: seed.winnersPaid ?? 0,
    activeClaims: seed.activeClaims ?? 0,
    submittedClaims: seed.submittedClaims ?? 0,
    approvedClaims: seed.approvedClaims ?? (seed.viewerClaim?.status === "APPROVED" ? 1 : 0),
    viewerClaim: seed.viewerClaim ?? null,
    claimWindowSecs: DAY / 1000,
    completedAt: seed.status === "COMPLETED" ? ago(3 * HOUR) : null,
    // The create flow's 30 / 60 / 90-day listing deadline, measured from the
    // posted-at date so an older listing genuinely has less time left.
    listingExpiresAt: seed.deadlineDays ? iso(seed.deadlineDays * DAY - postedAgo) : null,
    createdAt: ago(postedAgo),
    onChainEscrow: false,
    posterWallet: null,
    viewerIsPoster: !!seed.viewerIsPoster,
    hearts: heartCount(seed.id),
    diamonds: diamondReward(seed.id),
    demo: true,
  };
}

const EMPTY_BOARD: { available: BountyVM[]; mine: BountyVM[] } = { available: [], mine: [] };

export function demoBounties(
  viewerId: string | null,
  demo: boolean
): { available: BountyVM[]; mine: BountyVM[] } {
  if (!demo) return EMPTY_BOARD;
  // The viewer flags on the seeds simulate "you" for a SIGNED-IN demo user.
  // With no session there is no "you" — the real loader says the same thing
  // (getBounties' toVM: `viewerIsPoster: !!viewerId && …`, viewerClaim only
  // inside `if (viewerId)`), and this fallback has to agree with it. It
  // didn't: a signed-out visitor was handed the demo pipeline as their own
  // work — "My bounties 7", a running claim countdown, Submit work and
  // "Abandon this claim" on a claim they do not hold.
  const all = SEEDS.map(toVM).map((b) =>
    viewerId ? b : { ...b, viewerIsPoster: false, viewerClaim: null }
  );
  const available = all.filter((b) => b.escrowStatus === "FUNDED" && b.status === "OPEN");
  const mine = viewerId ? all.filter((b) => b.viewerIsPoster || b.viewerClaim) : [];
  return { available, mine };
}

/** Right-rail "Highest value · Open" — DERIVED from the board above, sorted by
 *  USD, so the panel can never name a bounty at a price the card disagrees
 *  with (the old hand-written list had already drifted). */
export function demoHighestOpen(demo: boolean): HighestOpenVM[] {
  if (!demo) return [];
  return demoBounties(null, demo)
    .available.slice()
    .sort((a, b) => (b.reward.usd ?? 0) - (a.reward.usd ?? 0))
    .map((b) => ({
      id: b.id,
      title: b.title,
      rewardUsd: b.reward.usd,
      rewardCompact: b.reward.compact,
      rewardSymbol: b.reward.symbol,
    }));
}

/* ─── Settled history ────────────────────────────────────────────────────
 * One ledger, two views: PAYOUTS is the list of redeemed shares, and both
 * "Recent payouts" and "Top earners" are folded out of it — so a persona's
 * SOL total in the rail includes the payouts the rail lists above it.
 * Everyone here is a canonical persona. */
const PAYOUTS: Array<{
  handle: string;
  currency: BountyCurrency;
  symbol: string;
  decimals: number;
  amount: number;
  /** Minutes ago — newest first drives the "Recent payouts" feed. */
  minsAgo: number;
}> = [
  { handle: "kirawave", currency: "SOL", symbol: "SOL", decimals: 9, amount: 1.75, minsAgo: 18 },
  { handle: "ashbuilds", currency: "USDC", symbol: "USDC", decimals: 6, amount: 250, minsAgo: 74 },
  { handle: "junodelta", currency: "TOKEN", symbol: "BONK", decimals: 6, amount: 6_660_000, minsAgo: 130 },
  { handle: "tobimakes", currency: "SOL", symbol: "SOL", decimals: 9, amount: 3.5, minsAgo: 260 },
  { handle: "shippingdaily", currency: "USDC", symbol: "USDC", decimals: 6, amount: 500, minsAgo: 402 },
  { handle: "ronanmint", currency: "SOL", symbol: "SOL", decimals: 9, amount: 0.6, minsAgo: 640 },
  { handle: "ariascout", currency: "USDC", symbol: "USDC", decimals: 6, amount: 180, minsAgo: 900 },
  { handle: "leofounder", currency: "SOL", symbol: "SOL", decimals: 9, amount: 2, minsAgo: 1_180 },
];

function payoutUsd(p: (typeof PAYOUTS)[number]): number | null {
  if (p.currency === "SOL") return Math.round(p.amount * DEMO_SOL_USD);
  if (p.currency === "USDC") return Math.round(p.amount);
  const l = launch(p.symbol);
  return l && l.priceUsd > 0 ? Math.round(p.amount * l.priceUsd) : null;
}

export function demoRecentPayouts(demo: boolean): RecentPayoutVM[] {
  if (!demo) return [];
  return PAYOUTS.slice()
    .sort((a, b) => a.minsAgo - b.minsAgo)
    .map((p, i) => {
      const who = persona(p.handle);
      return {
        id: `demo-payout-${i}-${p.handle}`,
        username: who.username,
        displayName: who.displayName,
        avatarUrl: who.avatarUrl,
        amountUsd: payoutUsd(p),
        amountCompact: displayCompact(toRaw(p.amount, p.decimals), p.decimals),
        symbol: p.symbol,
      };
    });
}

/** Career totals per persona. `completed` is a career count (bigger than the
 *  handful of payouts listed above — the same convention mock-content's
 *  CALLOUT_RECORD uses for career call counts); the SOL/USDC columns are that
 *  persona's carried-over history PLUS the real sum of their rows in PAYOUTS,
 *  so the two rail panels never contradict each other on a single number. */
const EARNER_HISTORY: Array<{
  handle: string;
  completed: number;
  priorSol: number;
  priorUsdc: number;
  priorTokenBounties: number;
}> = [
  { handle: "kirawave", completed: 31, priorSol: 41.05, priorUsdc: 0, priorTokenBounties: 4 },
  { handle: "tobimakes", completed: 27, priorSol: 27.7, priorUsdc: 0, priorTokenBounties: 2 },
  { handle: "shippingdaily", completed: 22, priorSol: 0, priorUsdc: 8_900, priorTokenBounties: 1 },
  { handle: "junodelta", completed: 18, priorSol: 12.1, priorUsdc: 1_200, priorTokenBounties: 5 },
  { handle: "ashbuilds", completed: 15, priorSol: 6.4, priorUsdc: 2_150, priorTokenBounties: 0 },
  { handle: "leofounder", completed: 12, priorSol: 9.3, priorUsdc: 600, priorTokenBounties: 1 },
  { handle: "ariascout", completed: 9, priorSol: 0, priorUsdc: 3_420, priorTokenBounties: 0 },
  { handle: "ronanmint", completed: 6, priorSol: 4.2, priorUsdc: 0, priorTokenBounties: 2 },
];

export function demoTopEarners(demo: boolean): TopEarnerVM[] {
  if (!demo) return [];
  const rows = EARNER_HISTORY.map((h) => {
    const who = persona(h.handle);
    const theirs = PAYOUTS.filter((p) => p.handle === h.handle);
    const recentSol = theirs
      .filter((p) => p.currency === "SOL")
      .reduce((s, p) => s + rawToNumber(toRaw(p.amount, p.decimals), p.decimals), 0);
    const recentUsdc = theirs
      .filter((p) => p.currency === "USDC")
      .reduce((s, p) => s + rawToNumber(toRaw(p.amount, p.decimals), p.decimals), 0);
    const recentTokens = theirs.filter((p) => p.currency === "TOKEN").length;
    return {
      id: who.id,
      username: who.username,
      displayName: who.displayName,
      avatarUrl: who.avatarUrl,
      totalSol: Math.round((h.priorSol + recentSol) * 100) / 100,
      totalUsdc: Math.round(h.priorUsdc + recentUsdc),
      totalTokenBounties: h.priorTokenBounties + recentTokens,
      completed: h.completed,
      demo: true,
    };
  });
  // Same comparator fetchTopBountyEarners ranks on.
  return rows
    .sort(
      (a, b) =>
        b.completed - a.completed ||
        b.totalSol - a.totalSol ||
        b.totalUsdc - a.totalUsdc ||
        a.username.localeCompare(b.username)
    )
    .map((r, i) => ({ ...r, rank: i + 1 }));
}

/** Handles the demo board can put on screen. Exported for the same reason
 *  mock-content exports isDemoCohortHandle: these personas have no User row,
 *  so any surface that would LINK one must render a plain row instead. */
export const DEMO_BOUNTY_HANDLES: ReadonlySet<string> = new Set(
  PERSONAS.map((p) => p.username.toLowerCase())
);

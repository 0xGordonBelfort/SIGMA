// Syndicates — deterministic demo data + view-model types.
//
// A Syndicate is a small competitive crew (3–8 members, every member a
// Verified Badge holder) ranked on the Communities page by COMBINED 7-DAY
// PNL. This is the DEMO layer only — the real persistence shipped under the
// REBRANDED name (founder 2026-08-18: Syndicates → Frats, one unified
// category): prisma models Frat / FratMember plus POST|GET /api/frats, with
// lib/frats/demo.ts's fratFromSyndicate() adapting these view-models. There is
// no table literally named "Syndicate" and none is planned.
// As a demo layer this module follows the same
// convention as lib/communities/demo.ts: every value is CLIENT-SAFE and
// stable across reloads, and the demo cohort shows only for a viewer whose
// demo switch is on (the dev /preview route passes PREVIEW_SYNDICATES
// directly as a prop instead).
//
// People are NEVER invented here: the verified pool is derived from the
// canonical cast in lib/mock-content.ts (the demoMessages coherence rule —
// new demo people get added THERE), filtered to gold-check carriers.
//
// TODO: a real 7d PnL aggregation pipeline. (Persistence is DONE — it lives at
// /api/frats + the Frat/FratMember models. Do not build a parallel
// /api/syndicates next to it.)

import { DEMO_MODE } from "@/lib/demoMode";
import { PERSONAS, EXTRA_AUDIENCE } from "@/lib/mock-content";
import type { UserBadge } from "@/components/org/BadgeIcon";
import { mulberry32, seedFrom, type ArtMotif } from "@/lib/communities/demo";

export interface SyndicateMemberVM {
  handle: string;
  displayName: string;
  avatarUrl: string | null;
  /** The syndicate's founder (rendered first in rosters). */
  founder?: boolean;
  /** Payout destination — the member's Privy embedded wallet, resolved
   *  SERVER-SIDE from the @handle (User.embeddedWalletAddress, the
   *  communities-gate pattern). The endpoint that does that resolution is
   *  POST /api/frats — the rebranded name; there is no /api/syndicates.
   *  Always null in the demo layer: the fixture cast has no wallets and
   *  the client must never invent one. */
  payoutWallet?: string | null;
}

export interface SyndicateVM {
  id: string;
  name: string;
  tagline: string;
  /** The crew's uploaded graphic; null → seeded procedural art. */
  imageUrl?: string | null;
  /** Seed string for the CommunityArt painters (never rendered as text). */
  artSeed: string;
  motif: ArtMotif;
  hue: number;
  /** Combined 7-day PnL across all members, USD (negative = down bad). */
  pnl7dUsd: number;
  /** 7-day PnL as a % move on the crew's combined book. */
  pnl7dPct: number;
  /** 3–8 members, every one a Verified Badge holder. */
  members: SyndicateMemberVM[];
  ageDays: number;
  /** Created in THIS browser via the Create Syndicate flow (localStorage). */
  isLocal?: boolean;
}

export const SYNDICATE_MIN_MEMBERS = 3;
export const SYNDICATE_MAX_MEMBERS = 8;

/* ── Membership eligibility — THE enforcement point ─────────────────────
 * Founder rule (2026-08-17): every Syndicate member must be a PAYING
 * subscriber with the Verified badge — the Verified MATRIX Badge, or
 * higher. Concretely a member's badges must include the GREEN_MATRIX
 * subscriber badge or any gold-check badge (founder/org — the tiers
 * above Matrix). Plain ORG/DELTA affiliation without the gold check does
 * NOT qualify, and unbadged users never surface at all: the picker pool
 * below is built through this predicate, toggle/create re-check it, and
 * the real POST /api/syndicates must apply the SAME rule server-side. */
export function isSyndicateEligible(badges: UserBadge[]): boolean {
  return badges.some((b) => b.goldCheck || b.kind === "GREEN_MATRIX");
}

/* ── The eligible-member pool (member picker) ───────────────────────────
 * Every eligible carrier in the canonical cast: the hero personas plus
 * the verified-trader block in EXTRA_AUDIENCE (several of whom wear the
 * Matrix subscriber badge alongside the gold check, so the picker shows
 * the paid-verified tier the rule names). Built through
 * isSyndicateEligible — the Create flow simply never offers anyone
 * else. */
export interface VerifiedUserVM {
  handle: string;
  displayName: string;
  avatarUrl: string | null;
  badges: UserBadge[];
}

export const VERIFIED_POOL: VerifiedUserVM[] = [
  ...PERSONAS.filter((p) => isSyndicateEligible(p.badges)).map((p) => ({
    handle: p.username,
    displayName: p.displayName,
    avatarUrl: p.avatarUrl,
    badges: p.badges,
  })),
  ...EXTRA_AUDIENCE.filter((a) => isSyndicateEligible(a.badges)).map((a) => ({
    handle: a.username,
    displayName: a.displayName,
    avatarUrl: a.avatarUrl,
    badges: a.badges,
  })),
];

const poolByHandle = new Map(VERIFIED_POOL.map((u) => [u.handle, u]));

/** Build a member list from pool handles; the first handle is the founder. */
function crew(...handles: string[]): SyndicateMemberVM[] {
  return handles.map((h, i) => {
    const u = poolByHandle.get(h);
    return {
      handle: h,
      displayName: u?.displayName ?? h,
      avatarUrl: u?.avatarUrl ?? null,
      founder: i === 0,
    };
  });
}

/* ── Demo cohort — the leaderboard the beta renders ─────────────────────
 * PnL values are hand-set (not hashed) so the board tells a story: a
 * clear #1, a tight 2nd/3rd race, a mid-pack, and two crews down bad —
 * the same "positive AND negative moves" rule the communities fixture
 * follows so red states get reviewed too. */
const DEMO_SYNDICATES: SyndicateVM[] = [
  {
    id: "syn-midas-protocol",
    name: "Midas Protocol",
    tagline: "Everything we touch prints.",
    artSeed: "MIDAS",
    motif: "gems",
    hue: 150,
    pnl7dUsd: 2_412_386.42,
    pnl7dPct: 38.4,
    members: crew("tobimakes", "perpqueen", "satsdealer", "chartsurgeon", "greeksgreta", "kyokineticx"),
    ageDays: 64,
  },
  {
    id: "syn-green-room",
    name: "The Green Room",
    tagline: "Backstage before every pump.",
    artSeed: "GREENRM",
    motif: "candles",
    hue: 140,
    pnl7dUsd: 1_874_209.77,
    pnl7dPct: 21.9,
    members: crew("shippingdaily", "leofounder", "orderflow_ori", "candlemath", "kestrelco", "basisbaron", "fundingphil", "wickhunterx"),
    ageDays: 118,
  },
  {
    id: "syn-eight-figure-club",
    name: "Eight Figure Club",
    tagline: "The name is the roadmap.",
    artSeed: "EIGHTFIG",
    motif: "sigma",
    hue: 145,
    pnl7dUsd: 1_317_845.1,
    pnl7dPct: 45.2,
    members: crew("perpqueen", "kyokineticx", "chartsurgeon"),
    ageDays: 29,
  },
  {
    id: "syn-delta-command",
    name: "Delta Command",
    tagline: "Hedged. Sized. Early.",
    artSeed: "DELTACMD",
    motif: "rings",
    hue: 160,
    pnl7dUsd: 903_612.55,
    pnl7dPct: 12.6,
    members: crew("greeksgreta", "basisbaron", "fundingphil", "tobimakes", "orderflow_ori"),
    ageDays: 83,
  },
  {
    id: "syn-wick-hunters",
    name: "Wick Hunters",
    tagline: "We buy the wicks you panic-sell.",
    artSeed: "WICKHUNT",
    motif: "candles",
    hue: 135,
    pnl7dUsd: 687_930.28,
    pnl7dPct: 17.1,
    members: crew("wickhunterx", "candlemath", "satsdealer", "kestrelco"),
    ageDays: 41,
  },
  {
    id: "syn-liquidity-lords",
    name: "Liquidity Lords",
    tagline: "Depth on both sides of the book.",
    artSeed: "LIQLORDS",
    motif: "wave",
    hue: 155,
    pnl7dUsd: 412_477.61,
    pnl7dPct: 6.8,
    members: crew("orderflow_ori", "shippingdaily", "greeksgreta", "perpqueen", "candlemath"),
    ageDays: 97,
  },
  {
    id: "syn-night-shift",
    name: "The Night Shift",
    tagline: "Asia session is our session.",
    artSeed: "NIGHTSHF",
    motif: "grid",
    hue: 130,
    pnl7dUsd: 186_802.94,
    pnl7dPct: 3.4,
    members: crew("fundingphil", "kyokineticx", "chartsurgeon", "leofounder"),
    ageDays: 12,
  },
  {
    id: "syn-basis-cartel",
    name: "Basis Cartel",
    tagline: "Funding never sleeps. Neither do we.",
    artSeed: "BASISCTL",
    motif: "pixels",
    hue: 125,
    pnl7dUsd: -92_415.36,
    pnl7dPct: -2.1,
    members: crew("basisbaron", "wickhunterx", "satsdealer"),
    ageDays: 55,
  },
  {
    id: "syn-exit-liquidity",
    name: "Exit Liquidity",
    tagline: "Someone has to be it.",
    artSeed: "EXITLIQ",
    motif: "wave",
    hue: 125,
    pnl7dUsd: 54_209.18,
    pnl7dPct: 1.1,
    members: crew("satsdealer", "leofounder", "kyokineticx", "chartsurgeon", "candlemath"),
    ageDays: 20,
  },
  {
    id: "syn-rug-insurance",
    name: "Rug Insurance",
    tagline: "Underwriting degeneracy since day one.",
    artSeed: "RUGINS",
    motif: "pixels",
    hue: 120,
    pnl7dUsd: -263_128.09,
    pnl7dPct: -7.8,
    members: crew("kestrelco", "candlemath", "greeksgreta", "fundingphil"),
    ageDays: 33,
  },
];

/** The demo leaderboard cohort — only when the viewer's demo switch is on
 *  (same contract as demoCommunityCards: nothing here can leak into a
 *  switch-off render). */
export function demoSyndicates(demo: boolean): SyndicateVM[] {
  return demo ? DEMO_SYNDICATES : [];
}

/** Fixture export for the dev-only /preview route (flag-off design review). */
export const PREVIEW_SYNDICATES: SyndicateVM[] = DEMO_SYNDICATES;

/* ── Timeframes ─────────────────────────────────────────────────────────
 * The board offers the reference's 24H / 7D / 30D / ALL windows. 7D is
 * the canonical hand-set figure (the ranking metric in the spec); the
 * other windows are derived deterministically from it per syndicate so
 * switching timeframes re-ranks the board believably and identically on
 * every load. Locally created syndicates are $0 in every window. */
export type SyndicateTimeframe = "24h" | "7d" | "30d" | "all";

export const SYNDICATE_TIMEFRAMES: { key: SyndicateTimeframe; label: string }[] = [
  { key: "24h", label: "24H" },
  { key: "7d", label: "7D" },
  { key: "30d", label: "30D" },
  { key: "all", label: "ALL" },
];

export function pnlForTimeframe(
  s: SyndicateVM,
  tf: SyndicateTimeframe
): number {
  if (tf === "7d" || s.pnl7dUsd === 0) return s.pnl7dUsd;
  const rnd = mulberry32(seedFrom(`${s.id}-${tf}`));
  const mult =
    tf === "24h"
      ? 0.08 + rnd() * 0.24
      : tf === "30d"
        ? 2.4 + rnd() * 1.8
        : 4.5 + rnd() * 6.5;
  // Re-derive cents so every window reads like a real running total.
  return Math.round(s.pnl7dUsd * mult) + Math.round(rnd() * 99) / 100;
}

/** Mock "Total Syndicate Payouts · this month" figure for the board's
 *  head bubble — the viewer's demo switch, or plain `next dev` without the
 *  flag (a real figure needs a real payouts pipeline; null → no bubble). */
export function payoutsMonthUsd(demo: boolean): number | null {
  return demo || (!DEMO_MODE && process.env.NODE_ENV === "development") ? 124_590 : null;
}

/* ── The 0.15% volume pool (live ticker) ────────────────────────────────
 * Every AMM trade contributes 0.15% of volume into the community pool,
 * split 50/50 between Callouts and Syndicates. No fee indexer exists yet,
 * so the board's live box derives a deterministic demo value from the
 * wall clock — floor + elapsed × rate, calibrated so the Syndicates half
 * of the current cycle sits near the mock payouts figure ($124,590).
 * Demo/dev-gated like the payouts bubble; null → the box doesn't render.
 * TODO: real fee-pool aggregation. */
const POOL_FLOOR_USD = 8_400;
const POOL_EPOCH_MS = Date.parse("2026-08-15T00:00:00Z");
const POOL_RATE_PER_SEC = 0.93;

export function volumePoolUsdAt(nowMs: number, demo: boolean): number | null {
  if (!(demo || (!DEMO_MODE && process.env.NODE_ENV === "development"))) return null;
  const elapsedSec = Math.max(0, (nowMs - POOL_EPOCH_MS) / 1000);
  return POOL_FLOOR_USD + elapsedSec * POOL_RATE_PER_SEC;
}

/** Deterministic 24h % change per syndicate (the ticker-style delta shown
 *  beside every board row's PNL, independent of the selected window).
 *  Sign follows the crew's derived 24h dollar move; new local crews sit
 *  at 0 until they have a history. */
export function pct24hFor(s: SyndicateVM): number {
  if (s.pnl7dUsd === 0) return 0;
  const rnd = mulberry32(seedFrom(`${s.id}-pct24h`));
  const magnitude = 0.6 + rnd() * 16;
  const sign = pnlForTimeframe(s, "24h") >= 0 ? 1 : -1;
  return Math.round(sign * magnitude * 10) / 10;
}

/** Signed full-precision USD (the reference grammar): +$2,412,386.42. */
export function formatPnlUsd(n: number): string {
  const abs = Math.abs(n).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  if (n === 0) return `$${abs}`;
  // U+2212 minus — the ASCII hyphen renders half-width beside $ figures
  // in the house tabular-nums font.
  return n > 0 ? `+$${abs}` : `−$${abs}`;
}

// The Diamond Marketplace's DEMO_MODE cast — ONE cohort across all four tabs.
//
// WHY THIS FILE EXISTS. Every /diamonds surface used to run its own invented
// cast: the collectibles grid sold from @nova / @kairo / @zenith, the Vault's
// Recent Reveals showed @lumen / @apex / @titan, and the Top-10 rail showed the
// real personas — three different worlds one tab apart. A viewer who clicked
// "@titan, top holder" found a stranger who appears nowhere else in the app.
//
// So: the sellers, owners, creators and revealers on /diamonds are the SAME
// eight personas the timeline, live rooms, callout board and points leaderboard
// use (src/lib/mock-content.ts — PERSONAS). Same handle ⇒ same face, same
// badges, same follower counts, same Green-Diamond holding, everywhere.
//
// RULES THIS FILE KEEPS
//   • Every list builder is EMPTY unless DEMO_MODE. With the flag off the
//     surfaces fall back to their existing honest empty states.
//   • NO WALLET ADDRESSES. A demo persona is data, not an account; printing a
//     base58 string next to a real-looking name reads as a real wallet. The
//     seller VM's optional `wallet` / `profileUsername` stay UNSET, which is
//     also what keeps the UI from linking /profile/<handle> into a 404 (those
//     handles have no User row — see isDemoCohortHandle).
//   • Numbers are stable (no Math.random, no clock in the values) so server and
//     client render the same thing.
//
// Owned by the /diamonds surfaces. mock-content.ts is shared and NOT edited
// here — this module only READS PERSONAS.

import { DEMO_MODE } from "@/lib/demoMode";
import { EXTRA_AUDIENCE, getPersonaByHandle } from "@/lib/mock-content";
import type { UserBadge } from "@/components/org/BadgeIcon";
import type { CollectionVM } from "@/lib/collections/types";
import type { DiamondItemVM } from "@/lib/collections/demoDiamonds";
import type { DiamondBundleVM } from "./types";
import type { DiamondTier } from "./tiers";

/* ── Green-Diamond holdings — the ONE published balance per handle ────────
 *
 * Green Diamonds and PTS are different currencies, so these are NOT the
 * personas' `points` totals — but the ORDER matches the points board exactly
 * (PERSONAS sorted by points desc, then the audience extras below every hero),
 * so the same people top every board in the demo.
 *
 * This is the single source: the Top-10 rail, the hover profile card, and any
 * other surface that prints "@x holds N diamonds" must read it from here. */
export const DEMO_DIAMOND_HOLDINGS: ReadonlyArray<{ handle: string; diamonds: number }> = [
  { handle: "tobimakes", diamonds: 48_920 },
  { handle: "shippingdaily", diamonds: 41_330 },
  { handle: "kirawave", diamonds: 37_650 },
  { handle: "junodelta", diamonds: 33_120 },
  { handle: "leofounder", diamonds: 29_870 },
  { handle: "ariascout", diamonds: 26_540 },
  { handle: "ashbuilds", diamonds: 22_910 },
  { handle: "ronanmint", diamonds: 19_480 },
  // Audience extras — the same pool the live-room grids use, ranked below
  // every hero so the eight characters always hold the top of the board.
  { handle: "miradev", diamonds: 16_350 },
  { handle: "echofm", diamonds: 13_720 },
];

const HOLDING_BY_HANDLE = new Map(DEMO_DIAMOND_HOLDINGS.map((h) => [h.handle, h.diamonds]));

/** This handle's published Green-Diamond balance, or null when they aren't in
 *  the demo cohort (and ALWAYS null with the flag off — a real user named after
 *  a persona must never inherit a fixture balance). */
export function demoDiamondHolding(handle: string): number | null {
  if (!DEMO_MODE) return null;
  return HOLDING_BY_HANDLE.get(handle.toLowerCase()) ?? null;
}

/* ── Identity resolution ──────────────────────────────────────────────── */

/** What every /diamonds surface needs to draw a cohort member consistently. */
export interface CohortIdentity {
  username: string;
  displayName: string;
  avatarUrl: string;
  badges: UserBadge[];
  /** Present only for the eight hero personas (the extras carry no published
   *  follower/following counts) — surfaces fall back to their own filler. */
  followers: number | null;
  following: number | null;
}

const AUDIENCE_BY_HANDLE = new Map(EXTRA_AUDIENCE.map((a) => [a.username, a]));

/**
 * Resolve a handle against the demo cast — the eight hero PERSONAS first, then
 * the audience extras the live-room grids and the points-board padding use.
 * Null for anything off-cohort, and ALWAYS null with the flag off, so a real
 * account that happens to share a name can never inherit a fixture face.
 */
export function cohortIdentity(handle: string): CohortIdentity | null {
  if (!DEMO_MODE) return null;
  const key = handle.toLowerCase();
  const hero = getPersonaByHandle(key);
  if (hero) {
    return {
      username: hero.username,
      displayName: hero.displayName,
      avatarUrl: hero.avatarUrl,
      badges: hero.badges,
      followers: hero.followers,
      following: hero.following,
    };
  }
  const extra = AUDIENCE_BY_HANDLE.get(key);
  if (extra) {
    return {
      username: extra.username,
      displayName: extra.displayName,
      avatarUrl: extra.avatarUrl,
      badges: extra.badges,
      followers: null,
      following: null,
    };
  }
  return null;
}

/** The cohort member's avatar, so the same handle wears the same face on the
 *  rail, the reveal feed, the hover card and the timeline. Null off-cohort —
 *  callers keep their existing fallback. */
export function demoCohortAvatar(handle: string): string | null {
  return cohortIdentity(handle)?.avatarUrl ?? null;
}

/** True when this cohort member carries a badge anywhere else in the app, so a
 *  gold check on /diamonds always agrees with the badges on their posts. */
export function demoCohortVerified(handle: string): boolean {
  return (cohortIdentity(handle)?.badges.length ?? 0) > 0;
}

/* ── Seller / creator identity ────────────────────────────────────────── */

/** Build a marketplace seller from a cohort handle: real persona name, avatar
 *  and badges — and deliberately NO wallet and NO profileUsername, so nothing
 *  fabricates an address or links to a profile route that doesn't exist. */
export function cohortSeller(handle: string): DiamondBundleVM["seller"] {
  const p = cohortIdentity(handle);
  return {
    username: p?.username ?? handle,
    displayName: p?.displayName ?? null,
    avatarUrl: p?.avatarUrl ?? null,
    badges: p?.badges,
  };
}

/** Same identity in the shape the Collections/Diamonds landing cards want. */
function cohortCreator(handle: string): CollectionVM["creator"] {
  const p = cohortIdentity(handle);
  return {
    username: p?.username ?? handle,
    displayName: p?.displayName ?? null,
    avatarUrl: p?.avatarUrl ?? null,
    badges: p?.badges ?? [],
  };
}

/* ── Collections — the launchpad landing ──────────────────────────────── */

const inMin = (m: number) => new Date(Date.now() + m * 60_000).toISOString();
const inH = (h: number) => new Date(Date.now() + h * 3_600_000).toISOString();

/**
 * Secondary-market columns a launchpad board shows next to the primary mint:
 * where the collection trades NOW and how much moved in 24h. CollectionVM
 * itself has no room for them (it models the mint, not the resale), and it is
 * a shared type owned elsewhere — so they ride along as optional extras and
 * every consumer that doesn't know about them keeps working unchanged.
 */
export interface CollectionMetrics {
  /** Secondary floor, SOL. Absent ⇒ the row shows a dash, not a zero. */
  floorSol?: number;
  /** Secondary volume over the last 24h, SOL. */
  volume24hSol?: number;
}

/** A landing row: the shared mint VM plus the optional secondary columns. */
export type CohortCollectionVM = CollectionVM & CollectionMetrics;

type CollectionSeed = {
  slug: string;
  name: string;
  glyph: string;
  tier: DiamondTier | null;
  currency: CollectionVM["currency"];
  mintPrice: number;
  supply: number;
  minted: number;
  status: CollectionVM["status"];
  /** Hours from now for the LED clock (LIVE = mint window ends, UPCOMING =
   *  launch). SOLD_OUT rows pass null. */
  clockH: number | null;
  hearts: number;
  handle: string;
  description: string;
  /** Secondary floor in SOL. UPCOMING drops have not traded, so they carry
   *  none — the board shows "—" rather than inventing a market for something
   *  that hasn't minted. */
  floorSol?: number;
  /** Secondary 24h volume in SOL, paired with floorSol. */
  volume24hSol?: number;
};

// Twelve drops, each by a persona the rest of the app already talks about, and
// each themed off that persona's actual bio (Kira runs Pump Collective, Ronan
// is the cold-plunge NFT collector since 2021, Aria runs Tuesday office hours…).
const COLLECTION_SEEDS: CollectionSeed[] = [
  {
    slug: "pump-collective-s1", name: "Pump Collective S1", glyph: "🌊", tier: "gold",
    currency: "SOL", mintPrice: 0.42, supply: 500, minted: 431, status: "LIVE", clockH: 2.4,
    hearts: 1_284, handle: "kirawave", floorSol: 0.71, volume24hSol: 142.6,
    description: "Season 1 passes for the Pump Collective. Holders get the mint list first.",
  },
  {
    slug: "hot-takes", name: "Hot Takes", glyph: "🔥", tier: null,
    currency: "SOL", mintPrice: 0.18, supply: 888, minted: 604, status: "LIVE", clockH: 6.1,
    hearts: 964, handle: "tobimakes", floorSol: 0.29, volume24hSol: 88.4,
    description: "888 of the takes I didn't post on X. Hand-set type, one per card.",
  },
  {
    slug: "ship-log-genesis", name: "Ship Log Genesis", glyph: "🛠", tier: "blue",
    currency: "DIAMONDS", mintPrice: 1_800, supply: 1_000, minted: 742, status: "LIVE", clockH: 11.5,
    hearts: 812, handle: "shippingdaily", floorSol: 0.44, volume24hSol: 61.2,
    description: "One card per shipped week, minted live from the Tuesday space.",
  },
  {
    slug: "delta-signals", name: "Delta Signals", glyph: "⟁", tier: "blue",
    currency: "SOL", mintPrice: 0.65, supply: 333, minted: 318, status: "LIVE", clockH: 0.7,
    hearts: 745, handle: "junodelta", floorSol: 0.98, volume24hSol: 54.9,
    description: "Delta Labs research passes. 333 seats, closes when the clock dies.",
  },
  {
    slug: "founder-keys", name: "Founder Keys", glyph: "🔑", tier: "gold",
    currency: "SOL", mintPrice: 0.9, supply: 250, minted: 197, status: "LIVE", clockH: 19.2,
    hearts: 690, handle: "leofounder", floorSol: 1.16, volume24hSol: 47.3,
    description: "250 keys to the Sigma-native builder tooling. Two exits' worth of notes inside.",
  },
  {
    slug: "cold-plunge-club", name: "Cold Plunge Club", glyph: "🧊", tier: "blue",
    currency: "DIAMONDS", mintPrice: 950, supply: 1_500, minted: 1_106, status: "LIVE", clockH: 31.0,
    hearts: 528, handle: "ronanmint", floorSol: 0.21, volume24hSol: 29.8,
    description: "5am club membership cards. Collector since 2021, still plunging.",
  },
  {
    slug: "office-hours", name: "Office Hours", glyph: "🎤", tier: null,
    currency: "DIAMONDS", mintPrice: 400, supply: 600, minted: 0, status: "UPCOMING", clockH: 21.5,
    hearts: 402, handle: "ariascout",
    description: "Tuesday-night pitch seats. One card, one slot, no gatekeeping.",
  },
  {
    slug: "three-week-cycle", name: "Three Week Cycle", glyph: "🌀", tier: "green",
    currency: "SOL", mintPrice: 0.08, supply: 2_100, minted: 0, status: "UPCOMING", clockH: 44.0,
    hearts: 317, handle: "ashbuilds",
    description: "A drop every three weeks until something hits. This is number nine.",
  },
  {
    slug: "micro-cap-mascots", name: "Micro Cap Mascots", glyph: "🐸", tier: "green",
    currency: "DIAMONDS", mintPrice: 260, supply: 4_000, minted: 0, status: "UPCOMING", clockH: 68.5,
    hearts: 288, handle: "kirawave",
    description: "Every mascot that ever ran. Minted straight from the Trenches board.",
  },
  {
    slug: "studio-drops", name: "Studio Drops", glyph: "🎛", tier: "gold",
    currency: "SOL", mintPrice: 1.25, supply: 120, minted: 120, status: "SOLD_OUT", clockH: null,
    hearts: 1_507, handle: "tobimakes", floorSol: 2.34, volume24hSol: 118.7,
    description: "120 pieces from the studio archive. Gone in eleven minutes.",
  },
  {
    slug: "obs-notes", name: "OBS Notes", glyph: "📓", tier: "green",
    currency: "DIAMONDS", mintPrice: 320, supply: 750, minted: 750, status: "SOLD_OUT", clockH: null,
    hearts: 1_133, handle: "shippingdaily", floorSol: 0.87, volume24hSol: 73.5,
    description: "The AI-notes beta pass. Sold out during the build-in-public stream.",
  },
  {
    slug: "night-shift", name: "Night Shift", glyph: "🌒", tier: null,
    currency: "SOL", mintPrice: 0.3, supply: 400, minted: 400, status: "SOLD_OUT", clockH: null,
    hearts: 876, handle: "junodelta", floorSol: 0.52, volume24hSol: 40.1,
    description: "Recorded across forty late-night spaces. Four hundred stills, no repeats.",
  },
];

/**
 * The Collections landing rows — canonical creators, mixed launch states
 * (LIVE / UPCOMING / SOLD_OUT) so the launchpad reads like a real board.
 *
 * EMPTY unless DEMO_MODE.
 */
export function demoCohortCollections(): CohortCollectionVM[] {
  if (!DEMO_MODE) return [];
  return COLLECTION_SEEDS.map((s, i) => ({
    id: `demo-col-${i + 1}`,
    slug: s.slug,
    name: s.name,
    description: s.description,
    bannerUrl: null,
    avatarUrl: null,
    glyph: s.glyph,
    tier: s.tier,
    currency: s.currency,
    mintPrice: s.mintPrice,
    supply: s.supply,
    minted: s.minted,
    status: s.status,
    clockIso: s.clockH === null ? null : inH(s.clockH),
    hearts: s.hearts,
    // Hearts and Diamonds move together on these cards (one heart = one
    // diamond to the creator), so publishing them equal keeps the table's
    // ◆ and ♥ columns from contradicting each other.
    diamonds: s.hearts,
    verified: demoCohortVerified(s.handle),
    creator: cohortCreator(s.handle),
    viewerIsCreator: false,
    demo: true,
    floorSol: s.floorSol,
    volume24hSol: s.volume24hSol,
  }));
}

/* ── Individual diamonds — the landing's top rail ─────────────────────── */

// Owner, tier, serial, floor (SOL), hearts. Floors ladder by tier
// (gold ≫ blue ≫ green) and serials stay inside each tier's published supply
// (750 / 4,000 / 15,000 — the Vault's Rarity Table).
const DIAMOND_ITEM_SEEDS: Array<[handle: string, tier: DiamondTier, serial: number, floorSol: number, hearts: number]> = [
  ["tobimakes", "gold", 7, 5.8, 1_402],
  ["kirawave", "gold", 42, 4.6, 1_188],
  ["shippingdaily", "gold", 118, 3.9, 1_034],
  ["junodelta", "blue", 339, 2.05, 908],
  ["leofounder", "gold", 301, 3.4, 861],
  ["ronanmint", "blue", 512, 1.72, 744],
  ["ariascout", "blue", 871, 1.45, 690],
  ["ashbuilds", "green", 1_204, 0.95, 611],
  ["miradev", "blue", 1_506, 1.28, 548],
  ["echofm", "green", 2_218, 0.82, 497],
  ["kirawave", "green", 3_077, 0.74, 452],
  ["tobimakes", "blue", 2_640, 1.36, 418],
  ["shippingdaily", "green", 6_051, 0.63, 377],
  ["junodelta", "green", 9_884, 0.58, 331],
];

/**
 * The landing's diamonds rail — individual listed collectibles, newest owners
 * first by hearts. Same cohort as the grid, so a diamond you see on the rail
 * belongs to somebody you can also find selling in the Diamonds tab.
 *
 * EMPTY unless DEMO_MODE.
 */
export function demoCohortDiamondItems(): DiamondItemVM[] {
  if (!DEMO_MODE) return [];
  return DIAMOND_ITEM_SEEDS.map(([handle, tier, serial, floorSol, hearts], i) => ({
    id: `demo-di-${i + 1}`,
    name: `${tier === "gold" ? "Gold" : tier === "blue" ? "Blue" : "Green"} Diamond #${String(serial).padStart(4, "0")}`,
    tier,
    serial,
    floorSol,
    hearts,
    diamonds: hearts,
    creator: cohortCreator(handle),
    viewerIsCreator: false,
    demo: true,
  }));
}

// Pump.Max — display economics + the feed-entry adapter that maps real
// Prisma-backed TokenLaunch rows (serialized via lib/launchpad/serialize)
// into the card shape the Pump.Max surfaces render.
//
// One central place for the rules so the UI and the smart-contract glue
// all read the same numbers. If any of these change, change them HERE,
// not in the form labels.
//
// This file is import-safe from both client AND server code — keep it free
// of `next/server`, `next/headers`, Prisma, etc. Pure data + pure functions.

import type { FakePumpMaxLaunch } from "./fake-pump-max";
import type { LaunchCardData } from "./launchpad/serialize";

/* ── Constants ─────────────────────────────────────────────────── */

export const PUMP_MAX = {
  // (No creation fee — the deployed program's create_launch charges
  // nothing. The retired /pump-max CreateForm used to quote a
  // CREATION_FEE_SOL from here; don't reintroduce one.)

  /** Hard cap on how much SOL a single launch can raise. */
  MAX_RAISE_SOL: 60,

  /** Platform's flat SOL cut taken once a launch reaches max raise. */
  PLATFORM_FEE_SOL: 2,

  /** Share of token supply minted to the creator's revenue wallet. */
  CREATOR_SUPPLY_PCT: 5,

  /** Share of token supply minted to the platform treasury. */
  PLATFORM_SUPPLY_PCT: 2,

  /** Hard cap on how much SOL a single wallet can buy in. */
  MAX_BUY_PER_USER_SOL: 2,

  /**
   * "Never Down More" — the maximum drawdown a buyer can take from cost
   * basis before the bonding-curve protection kicks in and stops further
   * losses. Capped at 10%.
   */
  HAIRCUT_CAP_PCT: 10,

  /** Ticker length bounds — must match /api/launchpad/metadata's
   *  ^[A-Z0-9]{3,6}$ rule, since the create pipeline burns a grinded
   *  mint before the server validates. */
  MIN_TICKER_LENGTH: 3,
  MAX_TICKER_LENGTH: 6,

  /**
   * Default pre-sale duration (founder 2026-08-24): every raise runs 10
   * days from its on-chain create — a ~100 SOL/day pace against the
   * 1,000 SOL graduation target. The indexer stamps
   * `presaleEndsAt = liveAt + this` when it observes the create; the
   * semi modal's RAISE ENDS clock counts down to it. The on-chain
   * deadline + refund-all enforcement is a separate (pre-mainnet)
   * program change — until it ships this is display + app-layer policy.
   */
  PRESALE_DURATION_DAYS: 10,
} as const;

/** `liveAt + 10 days` — the one place the presale deadline is derived. */
export function presaleDeadlineFrom(liveAt: Date): Date {
  return new Date(
    liveAt.getTime() + PUMP_MAX.PRESALE_DURATION_DAYS * 24 * 60 * 60 * 1000
  );
}

/* ── Feed entry shape + adapter ────────────────────────────────── */

/**
 * What the Pump.Max card surfaces (PumpMaxCard, the action
 * modal, the live-room Presale drawer) render. Same shape as the
 * DEMO_MODE fixtures, extended with the fields only real DB-backed
 * launches carry.
 */
export type PumpMaxFeedEntry = FakePumpMaxLaunch & {
  /** Base58 mint of a real TokenLaunch row. Absent on DEMO_MODE
   *  fixture entries — the action modal keys real on-chain
   *  contribute/claim vs. the demo fake-success path off this. */
  mint?: string;
  /** Raise target in SOL for real launches (PUMP_MAX graduates at
   *  1000 SOL). Fixtures omit it and fall back to MAX_RAISE_SOL. */
  graduationSol?: number;
};

/**
 * Map a serialized TokenLaunch (lib/launchpad/serialize) into the
 * Pump.Max card shape. Adapter-only — the cards stay unchanged.
 */
export function launchCardToPumpMaxEntry(
  card: LaunchCardData
): PumpMaxFeedEntry {
  return {
    id: card.mint,
    mint: card.mint,
    graduationSol: card.graduationSol,
    ticker: card.ticker,
    name: card.name,
    description: card.tagline,
    backgroundUrl:
      card.imageUrl ?? card.bannerUrl ?? tickerFallbackArt(card.ticker),
    raisedSol: card.raisedSol ?? 0,
    startedAt: card.launchedAt,
    buyers: card.holders,
    // Serialized PUMP_MAX rows are PENDING ("presale") or LIVE; the
    // card union has no "graduated", so anything past presale renders
    // as live. liveStats stays undefined — we don't track ATH yet.
    phase: card.phase === "presale" ? "presale" : "live",
    creator: {
      id: card.creator,
      username: shortAddress(card.creator),
      displayName: shortAddress(card.creator),
      avatarUrl: "",
    },
  };
}

function shortAddress(addr: string): string {
  return addr.length > 12 ? `${addr.slice(0, 4)}…${addr.slice(-4)}` : addr;
}

/** Minimal inline-SVG hero for real launches without uploaded media —
 *  dark panel + ticker watermark, percent-encoded the same way the
 *  fixture art is so it renders as an <img src> data URL. */
function tickerFallbackArt(ticker: string): string {
  const t = (ticker || "?").toUpperCase().slice(0, 8);
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 900 1600">` +
    `<rect width="100%" height="100%" fill="%230b1220"/>` +
    `<text x="450" y="540" text-anchor="middle" font-family="Inter, system-ui, sans-serif" font-size="220" font-weight="900" fill="white" opacity="0.08" letter-spacing="-6">$${t}</text>` +
    `<text x="450" y="1340" text-anchor="middle" font-family="Inter, system-ui, sans-serif" font-size="140" font-weight="900" fill="white" letter-spacing="-4">$${t}</text>` +
    `</svg>`;
  return (
    "data:image/svg+xml;utf8," +
    svg
      .replace(/"/g, "%22")
      .replace(/</g, "%3C")
      .replace(/>/g, "%3E")
  );
}

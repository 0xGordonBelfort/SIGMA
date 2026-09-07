"use client";

// Tv2 token context — the single source of REAL token data for the expanded
// trade view. The page resolves a mint server-side (prisma + serializeForCard,
// the same shape every launch surface consumes) and provides it here, so the
// ~15 sub-components read one hook instead of prop-drilling.
//
// Honesty contract (inherited from serializeForCard): fields the indexer does
// not aggregate yet arrive as `null` — athUsd, diamondReward, heartCount. Read
// sites must HIDE those readouts rather than derive a plausible-looking number.

import { createContext, useContext } from "react";
import type { LaunchCardData } from "@/lib/launchpad/serialize";

/** The creator behind a launch, resolved from TokenLaunch.creatorAddress. */
export interface Tv2Creator {
  /** Wallet address the launch is attributed to (always present). */
  wallet: string;
  /** @handle — null when no Sigma user owns that wallet. */
  handle: string | null;
  displayName: string | null;
  avatarUrl: string | null;
  bannerUrl: string | null;
  followers: number;
  following: number;
}

export interface Tv2TokenData {
  /** The serialized launch — the canonical shape (LaunchCardData). */
  launch: LaunchCardData;
  creator: Tv2Creator;
  /** TokenLaunch.description — the "About" copy. Not part of LaunchCardData;
   *  null when the creator never wrote one (the card then hides the section). */
  description: string | null;
  /** Community.memberCount for this launch, or null when no community row
   *  exists yet (the card then hides the member count instead of showing 0). */
  communityMembers: number | null;
  /** REAL SOL raised into the curve, from TokenLaunch.raisedLamports.
   *  serializeForCard only surfaces raisedSol for PUMP_MAX launches, but the
   *  column is populated for fair launches too — so we read it straight off the
   *  row rather than widening the shared serializer (which /dex, /launchpad and
   *  /api/launchpad/live all depend on). */
  raisedSol: number | null;
}

const Tv2TokenContext = createContext<Tv2TokenData | null>(null);

export function Tv2TokenProvider({
  value,
  children,
}: {
  value: Tv2TokenData;
  children: React.ReactNode;
}) {
  return (
    <Tv2TokenContext.Provider value={value}>{children}</Tv2TokenContext.Provider>
  );
}

/** Full context (launch + creator). Throws outside the provider so a missed
 *  wiring fails loudly instead of silently rendering blanks. */
export function useTv2TokenData(): Tv2TokenData {
  const ctx = useContext(Tv2TokenContext);
  if (!ctx) {
    throw new Error("useTv2TokenData must be used inside <Tv2TokenProvider>");
  }
  return ctx;
}

/** The launch row — the common case. */
export function useTv2Launch(): LaunchCardData {
  return useTv2TokenData().launch;
}

export function useTv2Creator(): Tv2Creator {
  return useTv2TokenData().creator;
}

/* ── display helpers (shared by the header, chart readout + cards) ────────── */

/** "$1.2M" / "$17.2K" / "$412" — compact USD for market cap + volume. */
export function tv2Usd(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return "$0";
  if (n >= 1_000_000_000) return `$${(n / 1_000_000_000).toFixed(2)}B`;
  if (n >= 1_000_000) return `$${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `$${(n / 1_000).toFixed(n >= 10_000 ? 1 : 2)}K`;
  return `$${n.toFixed(2)}`;
}

/** Signed percent, e.g. "+92.09%" / "-11.6%". */
export function tv2Pct(n: number): string {
  const s = n >= 0 ? "+" : "";
  return `${s}${n.toFixed(2)}%`;
}

/** "3m ago" / "2h ago" / "5d ago" from an ISO timestamp. */
export function tv2Ago(iso: string): string {
  const secs = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (secs < 60) return `${secs}s ago`;
  const m = Math.floor(secs / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}

/** Truncated mint/wallet for display — "Bz3f…Sigma". */
export function tv2ShortAddr(addr: string, head = 4, tail = 5): string {
  if (!addr || addr.length <= head + tail + 1) return addr || "";
  return `${addr.slice(0, head)}…${addr.slice(-tail)}`;
}

/* ── display adapter ──────────────────────────────────────────────────────────
   Maps the REAL launch + creator onto the field names the view's sub-components
   already read, so each one only needs `const TOKEN = useTv2Display()`.

   Fields with NO backing store are explicitly null so read sites HIDE them
   (the serializeForCard honesty contract) rather than fabricate:
     • ath      — the indexer has no ATH aggregate. (TokenTradingView hashes one
                  up from the mint; we refuse to.)
     • hearts / diamonds — no per-launch aggregate is indexed.
   `chain` is hardcoded "Solana" app-wide (no column), and the community fields
   are derived from the launch the same way /c/[mint] does — the Community model
   only stores {launchId, gateMint, minHoldRaw, memberCount}. */
export interface Tv2Display {
  mint: string;
  name: string;
  ticker: string; // "$BREAD"
  chain: string;
  imageUrl: string | null;
  bannerUrl: string | null;
  tagline: string;
  address: string; // short mint
  // creator
  creator: string; // @handle when known, else short wallet
  creatorName: string;
  creatorWallet: string;
  creatorAvatarUrl: string | null;
  creatorBannerUrl: string | null;
  creatorFollowers: number;
  creatorFollowing: number;
  creatorIsResolved: boolean;
  xHandle: string | null;
  website: string | null;
  telegram: string | null;
  age: string;
  about: string | null;
  // market (raw + formatted). null formatted value => hide the readout.
  priceUsd: number;
  marketCapUsd: number;
  marketCap: string;
  change24h: number;
  change: string;
  volumeUsd24h: number;
  holders: number;
  ath: string | null;
  athPct: number | null;
  // bonding curve
  raisedSol: number | null;
  /** Presale/curve target in SOL. ZERO off Solana — Robinhood graduates at
   *  4.2 ETH and has no SOL expression, and 0 is this codebase's existing
   *  "no target" sentinel (DecksDrawer already guards `graduationSol > 0`).
   *  It is a TARGET, not a measurement: 0 means the chain has none here,
   *  which is unambiguous, unlike a measured 0. */
  graduationSol: number;
  bondingPct: number | null;
  phase: "presale" | "live" | "graduated";
  // community (derived from the launch — no dedicated store)
  communityHandle: string;
  communityMembers: number | null;
  communityImageUrl: string | null;
  communityBannerUrl: string | null;
  communityHref: string;
}

export function useTv2Display(): Tv2Display {
  const {
    launch: l,
    creator: c,
    description,
    communityMembers,
    raisedSol: raisedSolActual,
  } = useTv2TokenData();
  const handle = c.handle ? c.handle : tv2ShortAddr(c.wallet);
  const raised = raisedSolActual ?? l.raisedSol;
  const bondingPct =
    raised != null && l.graduationSol > 0
      ? Math.max(0, Math.min(100, (raised / l.graduationSol) * 100))
      : null;
  return {
    mint: l.mint,
    name: l.name,
    ticker: l.ticker.startsWith("$") ? l.ticker : `$${l.ticker}`,
    chain: "Solana",
    imageUrl: l.imageUrl,
    bannerUrl: l.bannerUrl,
    tagline: l.tagline,
    address: tv2ShortAddr(l.mint),
    creator: handle,
    creatorName: c.displayName ?? c.handle ?? tv2ShortAddr(c.wallet),
    creatorWallet: c.wallet,
    creatorAvatarUrl: c.avatarUrl,
    creatorBannerUrl: c.bannerUrl,
    creatorFollowers: c.followers,
    creatorFollowing: c.following,
    creatorIsResolved: !!c.handle,
    xHandle: l.socials?.twitter ?? null,
    website: l.socials?.website ?? null,
    telegram: l.socials?.telegram ?? null,
    age: tv2Ago(l.launchedAt),
    about: description,
    priceUsd: l.priceUsd,
    marketCapUsd: l.marketCapUsd,
    marketCap: l.marketCapUsd > 0 ? tv2Usd(l.marketCapUsd) : "—",
    change24h: l.change24h,
    change: l.marketCapUsd > 0 ? tv2Pct(l.change24h) : "—",
    volumeUsd24h: l.volumeUsd24h,
    holders: l.holders,
    // No ATH aggregate exists — hide, never fabricate.
    ath: null,
    athPct: null,
    raisedSol: raised,
    graduationSol: l.graduationSol,
    bondingPct,
    phase: l.phase,
    communityHandle: l.ticker.replace(/^\$/, "").toLowerCase(),
    communityMembers,
    communityImageUrl: l.imageUrl,
    communityBannerUrl: l.bannerUrl,
    communityHref: `/c/${l.mint}`,
  };
}

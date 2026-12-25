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
import { toFeeChain, type FeeChain } from "@/lib/launchpad/fees";
import { dexChainMeta } from "../dexScreenerData";
import {
  bondingProgressPct,
  GRADUATION_TARGET_RAW,
  NATIVE_RAW_PER_UNIT,
} from "@/lib/launchpad/bondingProgress";

/** The creator behind a launch, resolved from TokenLaunch.creatorAddress. */
export interface Tv2Creator {
  /** Wallet address the launch is attributed to (always present). */
  wallet: string;
  /** @handle — null when no Sigma user owns that wallet. */
  handle: string | null;
  displayName: string | null;
  avatarUrl: string | null;
  bannerUrl: string | null;
  /** Null = not known (no social read behind this creator), which the header
   *  prints as "—"; a 0 would read as a measured count. */
  followers: number | null;
  following: number | null;
}

export interface Tv2TokenData {
  /** The serialized launch — the canonical shape (LaunchCardData). */
  launch: LaunchCardData;
  /** Sigma launched this token (a TokenLaunch row exists). False for an
   *  external pair the DEX screener or the For You board aggregated. Drives
   *  the community CTA (create vs join), the bonding bar (an external pair
   *  is bonded by definition), the chain badge and the holder / swap row
   *  identity (founder 2026-10-23, beta items 21, 22, 24, 25). */
  isSigma: boolean;
  creator: Tv2Creator;
  /** TokenLaunch.description — the "About" copy. Not part of LaunchCardData;
   *  null when the creator never wrote one (the card then hides the section). */
  description: string | null;
  /** Community.memberCount for this launch, or null when no community row
   *  exists yet (the card then hides the member count instead of showing 0). */
  communityMembers: number | null;
  /** The REAL raise, in the RAW NATIVE UNITS OF THE LAUNCH'S OWN CHAIN —
   *  lamports on Solana, wei on Robinhood — as a decimal string.
   *
   *  ⚠️ RAW, AND A STRING, BOTH DELIBERATELY. This was `raisedSol: number`,
   *  filled by the page as `Number(row.raisedLamports) / 1e9`. That column is
   *  named for the chain that existed when it was added; the EVM indexer writes
   *  WEI into it (lib/evm/indexMarkets.ts). So a 4.2 ETH raise arrived here as
   *  4,200,000,000 and was rendered, in dollars, as a figure a billion times
   *  too large. Carrying the raw value with no unit baked into the NAME forces
   *  every reader to pick a chain, and `launch.chain` is right there.
   *
   *  String rather than bigint because this crosses the RSC boundary from the
   *  server page, and BigInt is not serializable in React props.
   *
   *  serializeForCard only surfaces raisedSol for PUMP_MAX launches, but the
   *  column is populated for fair launches too — so we read it straight off the
   *  row rather than widening the shared serializer (which /dex, /launchpad and
   *  /api/launchpad/live all depend on). */
  raisedRaw: string | null;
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
  if (n >= 1_000_000_000_000) return `$${(n / 1_000_000_000_000).toFixed(2)}T`;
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

/** "3m ago" / "2h ago" / "5d ago" from an ISO timestamp; "—" when the
 *  timestamp is unknown (an external pair with no indexed creation time —
 *  never an invented age). */
export function tv2Ago(iso: string): string {
  const at = new Date(iso).getTime();
  if (!Number.isFinite(at)) return "—";
  const secs = Math.max(0, Math.floor((Date.now() - at) / 1000));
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

/** Parse a raw-units decimal string. Returns null on anything that is not a
 *  plain integer — a malformed value must read as "unknown" (the readout
 *  hides) and never as 0, which would render a real raise as no raise. */
function safeBigInt(raw: string): bigint | null {
  if (!/^-?\d+$/.test(raw)) return null;
  try {
    return BigInt(raw);
  } catch {
    return null;
  }
}

/** Everything about a launch's bonding curve that depends on WHICH CHAIN it is
 *  on, derived in exactly one place.
 *
 *  ⚠️ THIS EXISTS BECAUSE THERE WERE SIX COPIES. `useTv2Display` and five dock
 *  components each carried their own `raised / l.graduationSol` and their own
 *  `useSolUsd()` multiply. `graduationSol` is 0 off Solana (serializeForCard),
 *  so on a Robinhood launch every one of them produced either a dead readout or
 *  a wei figure priced at the SOL rate. Fixing five of six is the shape of
 *  regression this repo keeps hitting, so there is now one function and the
 *  callers hold no arithmetic at all.
 *
 *  `raisedNative` / `graduationNative` are in WHOLE NATIVE COINS of `feeChain`
 *  and exist only to be multiplied by that chain's rate — never displayed. */
export interface Tv2CurveFacts {
  feeChain: FeeChain;
  raisedNative: number | null;
  graduationNative: number | null;
  /** 0–100, or null when it cannot be measured. Null, never 0 — a launch whose
   *  raise was never indexed is unknown, and rendering unknown as 0% is the
   *  same confident-wrong-number the USD-first rule forbids everywhere else. */
  bondingPct: number | null;
}

export function tv2CurveFacts(token: Tv2TokenData): Tv2CurveFacts {
  const l = token.launch;
  // The launch's OWN chain drives the graduation point and the unit. Both
  // differ per chain and neither is derived from the other: Solana graduates at
  // 85 SOL (Pump.fun's point), Robinhood at 4.2 ETH (Pons's). See
  // lib/launchpad/bondingProgress.ts and docs/dual-chain-curve.md.
  const feeChain = toFeeChain(l.chain);
  const raisedRawBig = token.raisedRaw != null ? safeBigInt(token.raisedRaw) : null;
  // bondingProgressPct is bigint-native and chain-keyed: it will not compare a
  // wei raise against a lamport target, which the old `raised / graduationSol`
  // did silently. `graduated` pins a bonded launch at 100 rather than letting a
  // post-graduation reserve drift report < 100%.
  const bondingPct = bondingProgressPct(feeChain, raisedRawBig, {
    graduated: l.phase === "graduated",
  });
  const perCoin = Number(NATIVE_RAW_PER_UNIT[feeChain]);
  return {
    feeChain,
    raisedNative: raisedRawBig != null ? Number(raisedRawBig) / perCoin : null,
    graduationNative:
      raisedRawBig != null ? Number(GRADUATION_TARGET_RAW[feeChain]) / perCoin : null,
    bondingPct,
  };
}

/* ── display adapter ──────────────────────────────────────────────────────────
   Maps the REAL launch + creator onto the field names the view's sub-components
   already read, so each one only needs `const TOKEN = useTv2Display()`.

   Fields with NO backing store are explicitly null so read sites HIDE them
   (the serializeForCard honesty contract) rather than fabricate:
     • ath      — the indexer has no ATH aggregate. (TokenTradingView hashes one
                  up from the mint; we refuse to.)
     • hearts / diamonds — no per-launch aggregate is indexed.
   `chain` comes from the launch row (serializeForCard stamps it server side),
   and the community fields are derived from the launch the same way /c/[mint] does — the Community model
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
  creatorFollowers: number | null;
  creatorFollowing: number | null;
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
  /** The launch's own chain, for anything that must pick a rate, a unit or an
   *  explorer. Read from launch.chain, which serializeForCard stamps server
   *  side — never assumed. */
  feeChain: FeeChain;
  /** The raise and the graduation target in WHOLE NATIVE COINS of `feeChain`
   *  (SOL or ETH), null when the launch reports no raise.
   *
   *  ⚠️ NOT FOR DISPLAY. Every figure a user sees is USD; these exist so the
   *  bonding footer can be converted at the right chain's rate, once, by the
   *  one component that holds that rate. Naming them `raisedSol` is what let a
   *  wei figure be multiplied by the SOL price. */
  raisedNative: number | null;
  graduationNative: number | null;
  bondingPct: number | null;
  phase: "presale" | "live" | "graduated";
  // community (derived from the launch — no dedicated store)
  communityHandle: string;
  communityMembers: number | null;
  communityImageUrl: string | null;
  communityBannerUrl: string | null;
  communityHref: string;
  /** The creator launched WITH a community chat — LaunchCardData.chatEnabled,
   *  absent read as on (the column's default). false → the community card
   *  offers the community page, never a "Join community" into a chat that
   *  does not exist (founder 2026-10-17, audit §9; §3.10 #19). */
  communityChat: boolean;
  /** Sigma launched this token — see Tv2TokenData.isSigma. */
  isSigma: boolean;
}

export function useTv2Display(): Tv2Display {
  const data = useTv2TokenData();
  const { launch: l, creator: c, description, communityMembers } = data;
  const handle = c.handle ? c.handle : tv2ShortAddr(c.wallet);
  const { feeChain, raisedNative, graduationNative, bondingPct } = tv2CurveFacts(data);
  return {
    mint: l.mint,
    name: l.name,
    ticker: l.ticker.startsWith("$") ? l.ticker : `$${l.ticker}`,
    // The launch's REAL chain, never a constant. This read `chain: "Solana"`
    // while serializeForCard was already stamping the true value one field
    // away, so every Robinhood token wore a Solana badge.
    // An external pair carries its own chain (base, bnb, …); feeChain folds
    // every EVM chain into one fee schedule, so it only names Sigma's two.
    // An external pair with NO chain is a bug upstream, not Solana — the
    // label says "—" rather than wearing Solana's badge (beta item 24).
    chain:
      l.chain === "robinhood"
        ? "Robinhood"
        : l.chain === "solana" || (!l.chain && data.isSigma)
          ? "Solana"
          : l.chain
            ? dexChainMeta(l.chain).label
            : "—",
    isSigma: data.isSigma,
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
    feeChain,
    raisedNative,
    graduationNative,
    bondingPct,
    phase: l.phase,
    communityHandle: l.ticker.replace(/^\$/, "").toLowerCase(),
    communityMembers,
    communityImageUrl: l.imageUrl,
    communityBannerUrl: l.bannerUrl,
    communityHref: `/c/${l.mint}`,
    communityChat: l.chatEnabled !== false,
  };
}

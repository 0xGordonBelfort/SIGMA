// Sigma Filters — the field registry (docs/sigma-filters-design-2026-11-04.md
// §3.3). THE single source of truth for every filter field: its label, the
// section it sits in, how it is entered, and — the part that matters — which
// board can actually evaluate it. The predicate skips a field a board does not
// cover; the modal disables it ("No data yet" / "Not used on this tab") and
// prints the coverage tags. Both read THIS table, so the UI can never offer a
// filter the predicate silently ignores, or vice versa.
//
// ⚠️ COVERAGE IS STAGE 1 ONLY (doc §2.3, founder accepted 2026-11-04). A field
// is "all" on a board only when that board serves a REAL value for it today.
// Mock-only sources are "none" on both boards, never "all": the Terminal route
// hardcodes views, top10Pct, insiderPct, snipers and bundlePct to 0
// (api/terminal/board/route.ts:180-183), and a filter backed by a hardcoded 0
// is a filter that lies. Twitter/Website/Telegram and the X-derived toggles
// stay "none" on the Terminal until Stage 2 removes the mapper's invented
// `x.com/<handle>` link (lib/terminal/source.ts:297, 374). Moving a field to
// Stage 2 is a one-line edit HERE, once its data is served — not before.
//
// Stage 1b (doc §6) adds a third surface, Communities → Pre-launch, so every
// cell is now (DEX, Terminal, Pre-launch list), and the Sigma Contracts
// controls — a cross-cutting set, not a column — carry the same cells.
//
// Isomorphic: no React, no storage. Types from the model are imported as
// types only, so this file has no runtime cycle with model.ts.

import type { DexChain } from "@/components/launchpad/dexScreenerData";
import type { TerminalBucket } from "@/components/launchpad/terminalData";
import type { BoundUnit } from "./parse";
import type { ChainScope, FilterTab, Surface, TabKey } from "./model";

/* ── coverage ─────────────────────────────────────────────────────────── */

/** What a board can evaluate for a field. "sigma-rows": only rows Sigma
 *  launched carry it — an external row's value is UNKNOWN, so it fails a set
 *  bound (doc §3.3 semantics 2), it is not skipped. */
export type Coverage = "all" | "sigma-rows" | "none";
export type SurfaceCoverage = Record<Surface, Coverage>;

/** Every surface that reads the store, in the order coverage tags name them. */
export const SURFACES: readonly Surface[] = ["dex", "terminal", "communities"];

/** A surface's name in coverage tags and captions. */
export const SURFACE_LABEL: Record<Surface, string> = {
  dex: "DEX",
  terminal: "Terminal",
  communities: "Pre-launch",
};

const cov = (dex: Coverage, terminal: Coverage, communities: Coverage): SurfaceCoverage => ({
  dex,
  terminal,
  communities,
});
/** Real on both token boards today; the Pre-launch list does not carry it. */
const BOTH = cov("all", "all", "none");
/** Real on every surface, the Pre-launch list included. */
const EVERY = cov("all", "all", "all");
/** No real source on any surface in Stage 1 → disabled, "No data yet". */
const NONE = cov("none", "none", "none");
/** Only the Pre-launch list carries it (the campaign's own figures). */
const PRELAUNCH = cov("none", "none", "all");

/** Which surfaces read each column tab's set (doc §3.3 "Tab routing", §6.3).
 *  The DEX board lists pools already trading, so it reads Migrated only; each
 *  Terminal column reads its own tab; the Communities Pre-launch list reads
 *  Pre-Launch alone. A field is enabled on a tab only when one of THESE
 *  readers covers it. */
export const TAB_READERS: Record<TabKey, Surface[]> = {
  newPairs: ["terminal"],
  finalStretch: ["terminal"],
  migrated: ["dex", "terminal"],
  preLaunch: ["communities"],
};

/** The tab whose set filters the DEX board's rows — every row, always. */
export const DEX_BOARD_TAB: TabKey = "migrated";

/** The tab whose set filters the Communities Pre-launch list (doc §6.3). */
export const COMMUNITIES_TAB: TabKey = "preLaunch";

/** The tab a surface's Filter button opens on and reports when it names
 *  none: the DEX → Migrated, the Terminal → New Pairs (each column passes its
 *  own), Communities → Pre-Launch. */
export const DEFAULT_TAB_FOR_SURFACE: Record<Surface, TabKey> = {
  dex: DEX_BOARD_TAB,
  terminal: "newPairs",
  communities: COMMUNITIES_TAB,
};

/** The tab whose set filters each Terminal column: New → New Pairs, Rising
 *  (bucket "mid") → Final Stretch, Graduated → Migrated. */
export const TERMINAL_BUCKET_TAB: Record<TerminalBucket, TabKey> = {
  new: "newPairs",
  mid: "finalStretch",
  graduated: "migrated",
};

/* ── chain scope (the header chain selector) ─────────────────────────── */

/** ⚠️ Hyperliquid's slug is "hyperevm" (DexChain, dexScreenerData.ts:48-54);
 *  "Hyperliquid" is only its label. */
export const CHAIN_SCOPE_LABEL: Record<ChainScope, string> = {
  all: "All chains",
  solana: "Solana",
  ethereum: "Ethereum Mainnet",
  base: "Base",
  bnb: "BNB",
  robinhood: "Robinhood",
  hyperevm: "Hyperliquid",
};

/** The selector's dropdown: All chains (the default), then every chain Sigma
 *  supports in the founder's order (2026-11-04, doc §3.4 header item 3).
 *  Nothing Sigma does not support is listed — no ARK. */
export const CHAIN_SCOPES: readonly { key: ChainScope; label: string }[] = (
  ["all", "solana", "robinhood", "bnb", "hyperevm", "base", "ethereum"] as const
).map((key) => ({ key, label: CHAIN_SCOPE_LABEL[key] }));

export function isChainScope(v: unknown): v is ChainScope {
  return typeof v === "string" && Object.prototype.hasOwnProperty.call(CHAIN_SCOPE_LABEL, v);
}

/** The native coin's ticker for a chain. */
export function nativeSymbolOf(chain: DexChain): string {
  switch (chain) {
    case "solana":
      return "SOL";
    case "bnb":
      return "BNB";
    case "hyperevm":
      return "HYPE";
    case "ethereum":
    case "base":
    case "robinhood":
      return "ETH";
  }
}

/** The first Quote Tokens chip's label (doc §3.5): SOL under All chains and
 *  Solana — other chains' natives count as OTHER there — and the scoped
 *  chain's own native coin once one non-Solana chain is scoped. */
export function nativeLabelFor(scope: ChainScope): string {
  return scope === "all" ? "SOL" : nativeSymbolOf(scope);
}

/* ── protocols ────────────────────────────────────────────────────────── */

export type ProtocolKey =
  | "sigma"
  | "pump"
  | "mayhem"
  | "bags"
  | "bonk"
  | "bonkers"
  | "riseRich"
  | "stonkfun"
  | "printr"
  | "liquid"
  | "surge"
  | "soar"
  | "moonshot"
  | "fourmeme"
  | "meteoradbc"
  | "otherDex"
  | "unknownVenue";

export type ProtocolDef = {
  key: ProtocolKey;
  label: string;
  /** DexScreener `dexId`s this chip claims on the DEX board. */
  dexIds?: readonly string[];
  /** Listed under "Show more" rather than in the main grid. */
  more?: boolean;
  /** The chip's colour when selected (text, 45% border, 9% wash) and the
   *  letter tile's fill where no glyph is drawn. The twelve Axiom-grid
   *  protocols carry the colours sampled from the founder's Axiom reference
   *  (8.webp, founder 2026-11-04: "same glyph, same color") — blue included
   *  where the protocol is blue; the glyphs are in ProtocolGlyph.tsx. */
  color: string;
  surfaces: SurfaceCoverage;
};

/** Every chip, in the doc's order (§3.5): Sigma first, then Axiom's grid row
 *  by row, then Sigma's four sourced "Show more" venues.
 *
 *  ⚠️ Venue chips are DEX-only. Every Terminal row is a Sigma launch, so the
 *  Terminal can answer "is this a Pump token?" only with "no" — it covers the
 *  Sigma chip alone, and so does the Pre-launch list, where every row is a
 *  Sigma launch too (doc §6.3). Venue data is P on the DEX: the deepest
 *  pool's dexId only, null on a database missing the 2026-10-23 SQL (doc §2.3).
 *
 *  ⚠️ Bonk stays "none" with NO dexIds: Raydium LaunchLab is a shared engine,
 *  so `launchlab` → Bonk is unverified (doc §2.3, Stage 2 verifies it). Until
 *  then a launchlab pool reads as Other DEX, which is true. Mayhem through Soar
 *  have no source at all. */
export const PROTOCOLS: readonly ProtocolDef[] = [
  { key: "sigma", label: "Sigma", color: "#22c55e", surfaces: EVERY },
  { key: "pump", label: "Pump", dexIds: ["pumpfun", "pumpswap"], color: "#73b192", surfaces: cov("all", "none", "none") },
  { key: "mayhem", label: "Mayhem", color: "#b26f7d", surfaces: NONE },
  { key: "bags", label: "Bags", color: "#507e30", surfaces: NONE },
  { key: "bonk", label: "Bonk", color: "#b8894f", surfaces: NONE },
  { key: "bonkers", label: "Bonkers", color: "#a85b47", surfaces: NONE },
  { key: "riseRich", label: "Rise Rich", color: "#dfd0ca", surfaces: NONE },
  { key: "stonkfun", label: "Stonkfun", color: "#739faf", surfaces: NONE },
  { key: "printr", label: "Printr", color: "#8b719b", surfaces: NONE },
  { key: "liquid", label: "Liquid", color: "#9bd2d5", surfaces: NONE },
  { key: "surge", label: "Surge", color: "#67ac80", surfaces: NONE },
  { key: "soar", label: "Soar", color: "#659bc0", surfaces: NONE },
  { key: "moonshot", label: "Moonshot", dexIds: ["moonshot"], color: "#cf92d0", surfaces: cov("all", "none", "none") },
  { key: "fourmeme", label: "Four.meme", dexIds: ["fourmeme"], more: true, color: "#eab308", surfaces: cov("all", "none", "none") },
  { key: "meteoradbc", label: "Meteora DBC", dexIds: ["meteoradbc"], more: true, color: "#fb7185", surfaces: cov("all", "none", "none") },
  // Any reported venue no chip above claims (and not Sigma's own pools).
  { key: "otherDex", label: "Other DEX", more: true, color: "#8b938b", surfaces: cov("all", "none", "none") },
  // No venue reported (null dexId). Passes only when this chip is selected.
  { key: "unknownVenue", label: "Unknown venue", more: true, color: "#5b625b", surfaces: cov("all", "none", "none") },
];

export const PROTOCOL_KEYS: readonly ProtocolKey[] = PROTOCOLS.map((p) => p.key);
export const PROTOCOL_BY_KEY = Object.fromEntries(PROTOCOLS.map((p) => [p.key, p])) as Record<
  ProtocolKey,
  ProtocolDef
>;
export function isProtocolKey(v: unknown): v is ProtocolKey {
  return typeof v === "string" && Object.prototype.hasOwnProperty.call(PROTOCOL_BY_KEY, v);
}

/** dexId (lowercase) → the chip that claims it. */
const PROTOCOL_BY_DEX_ID: ReadonlyMap<string, ProtocolKey> = new Map(
  PROTOCOLS.flatMap((p) => (p.dexIds ?? []).map((id) => [id, p.key] as const))
);

/** The chip a DEX venue belongs to. Sigma wins over any venue; a null venue
 *  is Unknown venue; a reported venue no chip claims is Other DEX. */
export function protocolForVenue(dexId: string | null | undefined, isSigma: boolean): ProtocolKey {
  if (isSigma) return "sigma";
  if (dexId == null || dexId === "") return "unknownVenue";
  const id = dexId.toLowerCase();
  // Sigma's own pools carry dexId "sigma" (dexScreenerData quoteFor); they
  // are Sigma's whether or not the launch join matched.
  if (id === "sigma") return "sigma";
  return PROTOCOL_BY_DEX_ID.get(id) ?? "otherDex";
}

/* ── quote tokens ─────────────────────────────────────────────────────── */

/** "sol" is the NATIVE chip: it reads SOL, or the scoped chain's native coin
 *  (nativeLabelFor). USDT, not Axiom's USD1 — USD1 has no registry key or
 *  catalogue entry anywhere in Sigma (doc §5 Q8). */
export type QuoteKey = "sol" | "usdc" | "usdt" | "stock" | "other";

export type QuoteDef = { key: QuoteKey; label: string; surfaces: SurfaceCoverage };

/** ⚠️ USDT has no Terminal registry key, so a Terminal row can never carry it:
 *  the chip is DEX-only, enabled on Migrated alone (doc §2.3). USDC and STOCK
 *  stay covered on both: the Terminal EVALUATES them — a row's quote is real
 *  data — but 0 rows carry them today (non-native pairs are off, and STRCx,
 *  the only equity quote, is refused by the quote interlock, quoteAssets.ts
 *  TRANSPORT_SUPPORT), so they just select nothing there yet. The Pre-launch
 *  list's cards carry no pool quote at all, so no chip is covered there. */
export const QUOTES: readonly QuoteDef[] = [
  { key: "sol", label: "SOL", surfaces: BOTH },
  { key: "usdc", label: "USDC", surfaces: BOTH },
  { key: "usdt", label: "USDT", surfaces: cov("all", "none", "none") },
  { key: "stock", label: "STOCK", surfaces: BOTH },
  { key: "other", label: "OTHER", surfaces: BOTH },
];
export const QUOTE_KEYS: readonly QuoteKey[] = QUOTES.map((q) => q.key);
export const QUOTE_BY_KEY = Object.fromEntries(QUOTES.map((q) => [q.key, q])) as Record<QuoteKey, QuoteDef>;
export function isQuoteKey(v: unknown): v is QuoteKey {
  return typeof v === "string" && Object.prototype.hasOwnProperty.call(QUOTE_BY_KEY, v);
}

/** A quote chip's label under a scope — only the native chip changes. */
export function quoteLabel(key: QuoteKey, scope: ChainScope): string {
  return key === "sol" ? nativeLabelFor(scope) : QUOTE_BY_KEY[key].label;
}

/* ── fields ───────────────────────────────────────────────────────────── */

export type RangeFieldKey =
  | "audit.recentVisitors"
  | "audit.age"
  | "audit.top10Pct"
  | "audit.devPct"
  | "audit.snipersPct"
  | "audit.insidersPct"
  | "audit.bundlePct"
  | "audit.holders"
  | "metrics.liquidity"
  | "metrics.volume24h"
  | "metrics.mcap"
  | "metrics.curvePct"
  | "metrics.feesPaid"
  | "metrics.txns24h"
  | "metrics.buys24h"
  | "metrics.sells24h"
  | "socials.followers"
  | "socials.following"
  | "socials.xReuses"
  | "socials.xRenames"
  | "prelaunch.countdown"
  | "prelaunch.allocation"
  | "prelaunch.walletsRequired"
  | "prelaunch.walletsQualified"
  | "prelaunch.farming"
  | "prelaunch.points";

export type ToggleFieldKey =
  | "audit.hideDevSold"
  | "socials.dexPaid"
  | "socials.twitter"
  | "socials.website"
  | "socials.telegram"
  | "socials.tiktok"
  | "socials.atLeastOne"
  | "socials.onlyLive"
  | "socials.xProfileOnly"
  | "socials.noX"
  | "socials.onlyX"
  | "prelaunch.openOnly"
  | "prelaunch.whitelistOnly"
  | "prelaunch.thresholdMet";

export type ListFieldKey =
  | "keywords.include"
  | "keywords.exclude"
  | "socials.twitterHandles"
  | "socials.sigmaHandles";

export type ChipFieldKey = "protocols" | "quotes";

export type FieldKey = RangeFieldKey | ToggleFieldKey | ListFieldKey | ChipFieldKey | "socials.hideReusedX";

/** Where a field renders. "quotes" is its own group but sits under the
 *  Protocols section tab, as in Axiom. "prelaunch" is shown on the Pre-Launch
 *  tab only (doc §6.3). */
export type FieldSection = "keywords" | "protocols" | "quotes" | "audit" | "metrics" | "socials" | "prelaunch";

/** How a field is entered:
 *  • range       — Min / Max inputs (RangeRow);
 *  • chips       — a chip grid, an inclusion set (Protocols, Quote Tokens);
 *  • toggle      — one on/off chip or switch;
 *  • list        — a ChipInput of typed values (keywords, handles);
 *  • toggle-number — Hide reused X: a switch plus its "Above" field. */
export type FieldKind = "range" | "chips" | "toggle" | "list" | "toggle-number";

export type FieldDef = {
  key: FieldKey;
  /** As displayed above the control, unit suffix included ("Liquidity ($)"). */
  label: string;
  /** Plain name, for aria labels ("Liquidity minimum") and Find-a-filter. */
  name: string;
  section: FieldSection;
  kind: FieldKind;
  unit: BoundUnit;
  surfaces: SurfaceCoverage;
  /** Longest a list field may grow. */
  cap?: number;
};

/** Per-field definitions, keyed so the type system proves every FieldKey has
 *  one. Declaration order IS display order within a section. */
const DEFS: { [K in FieldKey]: Omit<FieldDef, "key"> } = {
  // Keywords — above the section tabs (Axiom's position, doc §5 Q9).
  // Haystack: DEX ticker, name, address, creator; Terminal ticker, name,
  // creator — today's top-bar and column searches (doc §3.3 semantics 6);
  // Pre-launch ticker, name, #hashtag (doc §6.3).
  "keywords.include": { label: "Search Keywords", name: "Search Keywords", section: "keywords", kind: "list", unit: null, surfaces: EVERY, cap: 20 },
  "keywords.exclude": { label: "Exclude Keywords", name: "Exclude Keywords", section: "keywords", kind: "list", unit: null, surfaces: EVERY, cap: 20 },

  // Protocols — group coverage is the union of its chips' (PROTOCOLS). Every
  // Pre-launch row is a Sigma launch, so the list evaluates the group as the
  // Terminal does. Its cards carry no pool quote: Quote Tokens is not covered.
  protocols: { label: "Protocols", name: "Protocols", section: "protocols", kind: "chips", unit: null, surfaces: EVERY },
  quotes: { label: "Quote Tokens", name: "Quote Tokens", section: "quotes", kind: "chips", unit: null, surfaces: BOTH },

  // Audit. Recent Visitors, Top 10, Snipers, Insiders and Bundle are MOCK on
  // the Terminal (route hardcodes 0) and absent on the DEX: none/none.
  "audit.recentVisitors": { label: "Recent Visitors", name: "Recent Visitors", section: "audit", kind: "range", unit: null, surfaces: NONE },
  // DEX: pairCreatedAt (null for old pairs). Terminal: liveAt ?? createdAt.
  // Pre-launch: the card's ageDays (whole days since the community opened).
  "audit.age": { label: "Age", name: "Age", section: "audit", kind: "range", unit: "age", surfaces: EVERY },
  "audit.top10Pct": { label: "Top 10 Holders %", name: "Top 10 Holders", section: "audit", kind: "range", unit: "%", surfaces: NONE },
  "audit.devPct": { label: "Dev Holding %", name: "Dev Holding", section: "audit", kind: "range", unit: "%", surfaces: NONE },
  "audit.snipersPct": { label: "Snipers %", name: "Snipers", section: "audit", kind: "range", unit: "%", surfaces: NONE },
  "audit.insidersPct": { label: "Insiders %", name: "Insiders", section: "audit", kind: "range", unit: "%", surfaces: NONE },
  "audit.bundlePct": { label: "Bundle %", name: "Bundle", section: "audit", kind: "range", unit: "%", surfaces: NONE },
  // Terminal: holderCount (real). Pre-launch: card.holderCount. DEX: /live
  // serves it but the join drops it and the row hardcodes null — Stage 2.
  "audit.holders": { label: "Holders", name: "Holders", section: "audit", kind: "range", unit: null, surfaces: cov("none", "all", "all") },
  // Terminal carry-over; off until Stage 2 computes soldAgoMinutes (the route
  // serves null today, so the old checkbox did nothing on live data).
  "audit.hideDevSold": { label: "Hide dev-sold", name: "Hide dev-sold", section: "audit", kind: "toggle", unit: null, surfaces: NONE },

  // $ Metrics.
  // DEX only: the Terminal serves curve reserves only as a %, and graduated
  // pool reserves are not mirrored — so on New Pairs / Final Stretch it reads
  // "Not used on this tab".
  "metrics.liquidity": { label: "Liquidity ($)", name: "Liquidity", section: "metrics", kind: "range", unit: "$", surfaces: cov("all", "none", "none") },
  // Labelled 24h: the board's time range is a display control, and the
  // filter always read 24h (doc §2.4 item 3).
  "metrics.volume24h": { label: "Volume 24h ($)", name: "Volume 24h", section: "metrics", kind: "range", unit: "$", surfaces: BOTH },
  // Pre-launch: card.marketCapUsd (null until the indexer prices it).
  "metrics.mcap": { label: "Market Cap ($)", name: "Market Cap", section: "metrics", kind: "range", unit: "$", surfaces: EVERY },
  // Terminal: bondingCurvePct (real, null when unindexed). DEX: Sigma rows
  // only and only on /newest — Stage 2.
  "metrics.curvePct": { label: "B. Curve %", name: "B. Curve", section: "metrics", kind: "range", unit: "%", surfaces: cov("none", "all", "none") },
  // USD, not SOL: Sigma's display is USD. A whole-life figure needs Stage 3.
  "metrics.feesPaid": { label: "Global Fees Paid ($)", name: "Global Fees Paid", section: "metrics", kind: "range", unit: "$", surfaces: NONE },
  // DEX: txnsByWindow["24h"]. Terminal: only a LIFETIME curve count — not a
  // 24h figure, so not used until Stage 2 serves one.
  "metrics.txns24h": { label: "Txns 24h", name: "Txns 24h", section: "metrics", kind: "range", unit: null, surfaces: cov("all", "none", "none") },
  "metrics.buys24h": { label: "Num Buys 24h", name: "Num Buys 24h", section: "metrics", kind: "range", unit: null, surfaces: NONE },
  "metrics.sells24h": { label: "Num Sells 24h", name: "Num Sells 24h", section: "metrics", kind: "range", unit: null, surfaces: NONE },

  // Socials — toggles in the founder's order. All Stage 2 or later: Twitter is
  // INVENTED on the Terminal today (x.com/<handle> fallback) and Website /
  // Telegram are not serialized; the DEX join drops socials.
  "socials.dexPaid": { label: "Dex Paid", name: "Dex Paid", section: "socials", kind: "toggle", unit: null, surfaces: NONE },
  "socials.twitter": { label: "Twitter", name: "Twitter", section: "socials", kind: "toggle", unit: null, surfaces: NONE },
  "socials.website": { label: "Website", name: "Website", section: "socials", kind: "toggle", unit: null, surfaces: NONE },
  "socials.telegram": { label: "Telegram", name: "Telegram", section: "socials", kind: "toggle", unit: null, surfaces: NONE },
  "socials.tiktok": { label: "TikTok", name: "TikTok", section: "socials", kind: "toggle", unit: null, surfaces: NONE },
  "socials.atLeastOne": { label: "At Least One Social", name: "At Least One Social", section: "socials", kind: "toggle", unit: null, surfaces: NONE },
  // "Only Live", not Axiom's "Only Pump Live": Sigma's own live rooms
  // (doc §5 Q10). Stage 2 serves it from StreamToken.
  "socials.onlyLive": { label: "Only Live", name: "Only Live", section: "socials", kind: "toggle", unit: null, surfaces: NONE },
  "socials.xProfileOnly": { label: "X profile only", name: "X profile only", section: "socials", kind: "toggle", unit: null, surfaces: NONE },
  "socials.noX": { label: "No X link", name: "No X link", section: "socials", kind: "toggle", unit: null, surfaces: NONE },
  "socials.onlyX": { label: "Only X, no other links", name: "Only X, no other links", section: "socials", kind: "toggle", unit: null, surfaces: NONE },
  "socials.twitterHandles": { label: "Include Twitter Handles (up to 10)", name: "Include Twitter Handles", section: "socials", kind: "list", unit: null, surfaces: NONE, cap: 10 },
  // The founder's insert. Terminal: creator.handle, with the route's two
  // fallbacks (the wallet, "unknown") dropped by the adapter. Pre-launch: the
  // card's creator handle only when it is a real Sigma user (isReal) — never
  // the truncated wallet it falls back to. DEX: /live serves only the
  // creator's wallet — Stage 2 adds the username.
  "socials.sigmaHandles": { label: "Sigma Handles", name: "Sigma Handles", section: "socials", kind: "list", unit: null, surfaces: cov("none", "all", "all"), cap: 10 },
  // creator.followers on the Terminal is the SIGMA follower count, not X's —
  // so these have no source at all until X enrichment (Stage 3).
  "socials.followers": { label: "Twitter Followers", name: "Twitter Followers", section: "socials", kind: "range", unit: null, surfaces: NONE },
  "socials.following": { label: "Twitter Following", name: "Twitter Following", section: "socials", kind: "range", unit: null, surfaces: NONE },
  "socials.xReuses": { label: "X Reuses", name: "X Reuses", section: "socials", kind: "range", unit: null, surfaces: NONE },
  "socials.hideReusedX": { label: "Hide reused X", name: "Hide reused X", section: "socials", kind: "toggle-number", unit: null, surfaces: NONE },
  "socials.xRenames": { label: "X Renames", name: "X Renames", section: "socials", kind: "range", unit: null, surfaces: NONE },

  // Pre-Launch (doc §6.3) — the campaign's own figures, carried by the
  // Communities Pre-launch rows (GrindProjectVM) and nothing else. The section
  // shows on the Pre-Launch tab only, first.
  // Time LEFT in the airdrop window: the live closesAt, else hoursLeft —
  // re-evaluated against the clock the list passes in.
  "prelaunch.countdown": { label: "Countdown", name: "Countdown", section: "prelaunch", kind: "range", unit: "age", surfaces: PRELAUNCH },
  // allocationPct: whole percent of supply, 1–20.
  "prelaunch.allocation": { label: "Airdrop Allocation %", name: "Airdrop Allocation", section: "prelaunch", kind: "range", unit: "%", surfaces: PRELAUNCH },
  "prelaunch.walletsRequired": { label: "Wallets Required", name: "Wallets Required", section: "prelaunch", kind: "range", unit: null, surfaces: PRELAUNCH },
  // A would-be count ("would qualify at the next snapshot", types.ts) — never
  // the met signal; Threshold met below is.
  "prelaunch.walletsQualified": { label: "Wallets Qualified", name: "Wallets Qualified", section: "prelaunch", kind: "range", unit: null, surfaces: PRELAUNCH },
  // participants: everyone scored on the hashtag (the rail's "{n} farming").
  "prelaunch.farming": { label: "Farming", name: "Farming", section: "prelaunch", kind: "range", unit: null, surfaces: PRELAUNCH },
  // totalPoints: the combined board total the Top Pre-launches rail ranks on.
  "prelaunch.points": { label: "Points", name: "Points", section: "prelaunch", kind: "range", unit: null, surfaces: PRELAUNCH },
  // The campaign's mode — Open ↔ Whitelist deselect each other (withToggle).
  "prelaunch.openOnly": { label: "Open only", name: "Open only", section: "prelaunch", kind: "toggle", unit: null, surfaces: PRELAUNCH },
  "prelaunch.whitelistOnly": { label: "Whitelist only", name: "Whitelist only", section: "prelaunch", kind: "toggle", unit: null, surfaces: PRELAUNCH },
  // The chain-latched threshold (thresholdMet), never walletsQualified.
  "prelaunch.thresholdMet": { label: "Threshold met", name: "Threshold met", section: "prelaunch", kind: "toggle", unit: null, surfaces: PRELAUNCH },
};

export const FIELD_REGISTRY: readonly FieldDef[] = (Object.keys(DEFS) as FieldKey[]).map((key) => ({
  key,
  ...DEFS[key],
}));

export const FIELD_BY_KEY = Object.fromEntries(FIELD_REGISTRY.map((f) => [f.key, f])) as Record<
  FieldKey,
  FieldDef
>;

export const RANGE_FIELDS: readonly (FieldDef & { key: RangeFieldKey })[] = FIELD_REGISTRY.filter(
  (f): f is FieldDef & { key: RangeFieldKey } => f.kind === "range"
);
export const TOGGLE_FIELDS: readonly (FieldDef & { key: ToggleFieldKey })[] = FIELD_REGISTRY.filter(
  (f): f is FieldDef & { key: ToggleFieldKey } => f.kind === "toggle"
);

export function fieldsInSection(section: FieldSection): FieldDef[] {
  return FIELD_REGISTRY.filter((f) => f.section === section);
}

/** The modal's section tabs (doc §3.4). Keywords sit above them. Pre-Launch
 *  is shown on the Pre-Launch tab only, and first there (sectionTabsFor). */
export type SectionTab = "protocols" | "audit" | "metrics" | "socials" | "prelaunch";
export const SECTION_TABS: readonly { key: SectionTab; label: string }[] = [
  { key: "protocols", label: "Protocols" },
  { key: "audit", label: "Audit" },
  { key: "metrics", label: "$ Metrics" },
  { key: "socials", label: "Socials" },
  { key: "prelaunch", label: "Pre-Launch" },
];
/** The section tabs a column tab shows, in order (doc §6.3): Pre-Launch
 *  first on the Pre-Launch tab, and nowhere else. */
export function sectionTabsFor(tab: TabKey): readonly { key: SectionTab; label: string }[] {
  const general = SECTION_TABS.filter((s) => s.key !== "prelaunch");
  if (tab !== COMMUNITIES_TAB) return general;
  return [...SECTION_TABS.filter((s) => s.key === "prelaunch"), ...general];
}
/** The section tab a field's group is shown under (null: above the tabs). */
export function sectionTabOf(section: FieldSection): SectionTab | null {
  if (section === "keywords") return null;
  return section === "quotes" ? "protocols" : section;
}

/* ── per-tab coverage (doc §3.3) ──────────────────────────────────────── */

export const NO_DATA_LABEL = "No data yet";
export const NOT_ON_TAB_LABEL = "Not used on this tab";

export type TabCoverage = {
  /** Editable on this tab. */
  enabled: boolean;
  /** Why not: no board has the data anywhere ("No data yet"), or no READER
   *  of this tab has it ("Not used on this tab"). */
  reason: "no-data" | "not-on-tab" | null;
  /** Muted coverage tags for an enabled field on this tab. */
  tags: string[];
};

/** A field's (or chip's) coverage as read by `readers`: disabled with "No
 *  data yet" when no surface has it anywhere, "Not used on this tab" when
 *  none of these readers has it, else enabled with one tag naming the
 *  readers that apply it — "DEX · Terminal", "DEX: Sigma launches ·
 *  Terminal", "DEX only", "DEX: Sigma launches", "Terminal only",
 *  "Pre-launch only". */
function coverageFor(surfaces: SurfaceCoverage, readers: readonly Surface[]): TabCoverage {
  const anywhere = SURFACES.some((s) => surfaces[s] !== "none");
  if (!anywhere) return { enabled: false, reason: "no-data", tags: [] };
  const applying = readers.filter((s) => surfaces[s] !== "none");
  if (applying.length === 0) return { enabled: false, reason: "not-on-tab", tags: [] };
  // Every Terminal and Pre-launch row is a Sigma launch, so "sigma-rows"
  // reads the same as "all" there; only the DEX lists external pairs.
  const sigmaRowsDex = applying.includes("dex") && surfaces.dex === "sigma-rows";
  const parts = applying.map((s) => (s === "dex" && sigmaRowsDex ? "DEX: Sigma launches" : SURFACE_LABEL[s]));
  const tag = parts.length > 1 ? parts.join(" · ") : sigmaRowsDex ? parts[0] : `${parts[0]} only`;
  return { enabled: true, reason: null, tags: [tag] };
}

/** A field's (or chip's) effective coverage on a tab: the coverage of the
 *  boards that READ that tab. On New Pairs only the Terminal reads, so Market
 *  Cap reads "Terminal only" there even though the DEX covers it too. */
export function tabCoverage(surfaces: SurfaceCoverage, tab: TabKey): TabCoverage {
  return coverageFor(surfaces, TAB_READERS[tab]);
}

export function coverageOnTab(fieldKey: FieldKey, tab: TabKey): TabCoverage {
  return tabCoverage(FIELD_BY_KEY[fieldKey].surfaces, tab);
}
export function protocolCoverageOnTab(key: ProtocolKey, tab: TabKey): TabCoverage {
  return tabCoverage(PROTOCOL_BY_KEY[key].surfaces, tab);
}
export function quoteCoverageOnTab(key: QuoteKey, tab: TabKey): TabCoverage {
  return tabCoverage(QUOTE_BY_KEY[key].surfaces, tab);
}

/* ── Sigma Contracts (doc §6.2) ───────────────────────────────────────── */
//
// NOT A COLUMN. One set of controls per preset slot (FilterConfig.contracts),
// applied on EVERY surface whose rows carry contract facts, on top of that
// surface's own column set. Its readers are therefore every surface, and a
// control is enabled when any of them covers it — there is no "Not used on
// this tab" here; the tab names the boards it reaches instead.
//
// A row's contract is read through the ONE badge resolver every surface
// already uses (resolveTokenBadges, lib/launchpad/badges.ts; predicate.ts
// contractFromBadges): Big Red when armed; else Gold Standard when the
// resolved split's holders share is above 0 (the product rule at creation,
// legacy Gold's 0 / 0 / leg included); else no contract. Bagwork is shown at
// creation as "Coming soon" and is not selectable, so no launch carries it:
// its chip is "No data yet" on every surface.

export type ContractKey = "bigRed" | "goldStandard" | "bagwork";

export type ContractDef = { key: ContractKey; label: string; surfaces: SurfaceCoverage };

/** The chip group, in the founder's order. DEX: only the Sigma rows' joined
 *  launch facts (features.contract / features.split) carry a contract — an
 *  external pair is "no contract" and fails a narrower pick. Terminal: every
 *  entry's `features`. The Pre-launch list's cards carry no contract facts. */
export const CONTRACTS: readonly ContractDef[] = [
  { key: "bigRed", label: "Big Red", surfaces: cov("sigma-rows", "all", "none") },
  { key: "goldStandard", label: "Gold Standard", surfaces: cov("sigma-rows", "all", "none") },
  { key: "bagwork", label: "Bagwork", surfaces: NONE },
];

export const CONTRACT_KEYS: readonly ContractKey[] = CONTRACTS.map((c) => c.key);
export const CONTRACT_BY_KEY = Object.fromEntries(CONTRACTS.map((c) => [c.key, c])) as Record<
  ContractKey,
  ContractDef
>;
export const CONTRACT_LABEL = Object.fromEntries(CONTRACTS.map((c) => [c.key, c.label])) as Record<
  ContractKey,
  string
>;
export function isContractKey(v: unknown): v is ContractKey {
  return typeof v === "string" && Object.prototype.hasOwnProperty.call(CONTRACT_BY_KEY, v);
}

/** Each contract's own controls. They apply ONLY to rows of their contract —
 *  a Gold min never hides a Big Red row — and an unknown value fails its own
 *  set bound. Coverage follows the real row shapes:
 *   • Big Red buyback share: `bigRedBuybackBps` (2000–8000 bps of the pot) is
 *     on the Terminal entry (mapped from the board route); DEX rows' launch
 *     facts never carry it.
 *   • Gold holders share: the RESOLVED split's holdersBps ÷ 100 (percent of
 *     the trade) — on the DEX's Sigma rows (features.split) and the Terminal.
 *   • Golden Hour set: `goldHourUtc` (0–23; the chain's 255 = no hour) is on
 *     the Terminal entry only. */
export type ContractParamKey = "bigRed.buyback" | "gold.holders" | "gold.goldenHour";
export type ContractRangeKey = Exclude<ContractParamKey, "gold.goldenHour">;

export type ContractParamDef = {
  key: ContractParamKey;
  /** The contract whose rows it constrains. */
  contract: ContractKey;
  label: string;
  name: string;
  kind: "range" | "toggle";
  unit: BoundUnit;
  surfaces: SurfaceCoverage;
};

export const CONTRACT_PARAMS: readonly ContractParamDef[] = [
  { key: "bigRed.buyback", contract: "bigRed", label: "Buyback share %", name: "Buyback share", kind: "range", unit: "%", surfaces: cov("none", "all", "none") },
  { key: "gold.holders", contract: "goldStandard", label: "Holders share %", name: "Holders share", kind: "range", unit: "%", surfaces: cov("sigma-rows", "all", "none") },
  { key: "gold.goldenHour", contract: "goldStandard", label: "Golden Hour set", name: "Golden Hour", kind: "toggle", unit: null, surfaces: cov("none", "all", "none") },
];
export const CONTRACT_PARAM_BY_KEY = Object.fromEntries(CONTRACT_PARAMS.map((p) => [p.key, p])) as Record<
  ContractParamKey,
  ContractParamDef
>;

/** The id a Sigma Contracts control is found, highlighted and reported by
 *  (Find a filter, the Apply gate): `contracts.pick` for the chip group,
 *  `contracts.<ContractKey>` for one chip, `contracts.<ContractParamKey>`. */
export type ContractFieldId = `contracts.${"pick" | ContractKey | ContractParamKey}`;

/** A chip's coverage on the Sigma Contracts tab: every surface reads it. */
export function contractCoverage(key: ContractKey): TabCoverage {
  return coverageFor(CONTRACT_BY_KEY[key].surfaces, SURFACES);
}
/** A contract control's coverage on the Sigma Contracts tab. */
export function contractParamCoverage(param: ContractParamKey): TabCoverage {
  return coverageFor(CONTRACT_PARAM_BY_KEY[param].surfaces, SURFACES);
}

/** The chips a trader can pick (covered somewhere) — the universe the chip
 *  group toggles over, so Bagwork never enters a pick from the modal. */
export const SELECTABLE_CONTRACT_KEYS: readonly ContractKey[] = CONTRACT_KEYS.filter(
  (k) => contractCoverage(k).enabled
);

/** Does `surface` evaluate the chip group? A surface covering any chip
 *  evaluates the whole pick, because it knows each row's contract — the same
 *  rule the Protocols group follows. */
export function contractPickCovered(surface: Surface): boolean {
  return CONTRACTS.some((c) => c.surfaces[surface] !== "none");
}

/** The surfaces the Sigma Contracts set reaches (any control covered) — what
 *  the tab names. The Communities Pre-launch list is not among them, so the
 *  set is skipped there (doc §6.2). */
export const CONTRACTS_READERS: readonly Surface[] = SURFACES.filter(
  (s) => contractPickCovered(s) || CONTRACT_PARAMS.some((p) => p.surfaces[s] !== "none")
);

/** "Find a filter" (header search): fields and chips whose label matches, in
 *  display order, with the section tab to switch to — and, for a control
 *  that lives on one strip tab only (the Pre-Launch section, the Sigma
 *  Contracts controls), the strip tab to switch to first. */
export function findFilters(
  query: string
): { key: string; label: string; tab: SectionTab | null; modalTab?: FilterTab }[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const out: { key: string; label: string; tab: SectionTab | null; modalTab?: FilterTab }[] = [];
  for (const f of FIELD_REGISTRY) {
    if (!f.label.toLowerCase().includes(q)) continue;
    const tab = sectionTabOf(f.section);
    out.push(tab === "prelaunch" ? { key: f.key, label: f.label, tab, modalTab: COMMUNITIES_TAB } : { key: f.key, label: f.label, tab });
  }
  for (const p of PROTOCOLS) {
    if (p.label.toLowerCase().includes(q)) out.push({ key: `protocols.${p.key}`, label: p.label, tab: "protocols" });
  }
  for (const c of QUOTES) {
    if (c.label.toLowerCase().includes(q)) out.push({ key: `quotes.${c.key}`, label: c.label, tab: "protocols" });
  }
  for (const c of CONTRACTS) {
    if (c.label.toLowerCase().includes(q)) out.push({ key: `contracts.${c.key}`, label: c.label, tab: null, modalTab: "contracts" });
  }
  for (const p of CONTRACT_PARAMS) {
    if (p.label.toLowerCase().includes(q)) out.push({ key: `contracts.${p.key}`, label: p.label, tab: null, modalTab: "contracts" });
  }
  return out;
}

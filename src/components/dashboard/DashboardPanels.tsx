"use client";

// DashboardPanels — the presentational bodies for each Creator Dashboard tab plus
// the primitives they share (launch row, status badge, feature chips, token
// selector, the Big Red settings panel, liquidity / earnings / tools panels).
// Kept presentational: each panel takes a DashboardData slice and renders it, so
// swapping the demo fallback for real assemblers later touches only the data layer.
//
// House grammar throughout: rounded-2xl ink-800 cards, white/[0.08] hairlines,
// translate-only hover lift, tabular-nums on every figure. The Big Red panel is
// REAL: its figures are read from the chain (/api/launchpad/[mint]/bigred on
// Solana, the SigmaBigRed vault on Robinhood) and its buttons sign transactions
// through useSigma / useEvmBigRed — see the panel's own header for the rules.
import { PRESALES_SURFACED } from "@/lib/launchpad/presaleSurface";
import { useCallback, useEffect, useMemo, useState } from "react";
import { PublicKey } from "@solana/web3.js";
import { CREATOR_FEE_LABEL, DEX_CREATOR_FEE_LABEL, creatorFeeLabelFor, tierCreatorFeeLabel, tierCreatorLegWaivedFeeLabel, tierGoldHourTradeFeeLabel, tierHoldersFeeLabel, tierTradeFeeLabel, tradeFeeLabelFor } from "@/lib/launchpad/fees";
import { useLaunchFeeTier } from "@/lib/launchpad/useLaunchFeeTier";
// ── Gold panel (docs/TOKEN_CONTRACTS_SPEC.md §1.2) — chain reads + the real Save window ──
import { buildSetGoldHourInstruction, hasGoldHour, isGoldHour, secondsUntilGoldHour } from "@/lib/gold/encode";
import { untilLabelFor } from "@/components/gold/GoldRewardsBlock";
import { isGoldProgramConfigured } from "@/lib/gold/pda";
import { readGoldRewards, type GoldRewardsSnapshot } from "@/lib/gold/read";
import { formatSol, goldConnection, readGoldSignerAddress, sendGoldTx } from "@/lib/gold/send";
import Link from "next/link";
// ── Big Red: the chain-side wiring the panel signs and reads through ──
import { describeBigRedBlocker, useSigma } from "@/lib/solana/useSigma";
import {
  BIG_RED_BUYBACK_BPS_DEFAULT,
  BIG_RED_BUYBACK_BPS_MAX,
  BIG_RED_BUYBACK_BPS_MIN,
  BIG_RED_BUYBACK_BPS_STEP,
} from "@/lib/solana/programs";
import { describeTxError } from "@/lib/solana/describeTxError";
import { logsFromSendError, parseProgramErrorFromLogs } from "@/lib/solana/txErrorLogs";
import { useEvmBigRed, type EvmBigRedRead, type EvmBigRedView } from "@/lib/evm/useEvmBigRed";
import { launchpadAddress } from "@/lib/evm/launchpadConfig";
import { useEvmClaims, type EvmGoldRead, type EvmPoolBalance } from "@/lib/evm/useEvmClaims";
import { CHAINS } from "@/lib/wallets/chains";
import type { BigRedReadPayload } from "@/app/api/launchpad/[mint]/bigred/route";
import {
  ArrowRight,
  BadgeCheck,
  CandlestickChart,
  Coins,
  Droplets,
  ExternalLink,
  FileCode2,
  Flame,
  Heart,
  Info,
  Lock,
  Megaphone,
  MessageCircle,
  Plus,
  Radio,
  Repeat2,
  Settings,
  Sparkles,
  TrendingUp,
  Users,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { TokenArt } from "@/components/ui/TokenArt";
import { EarningsHero } from "./EarningsHero";
import { useUsdDisplay } from "@/lib/launchpad/usdDisplay";
import { formatUsd, formatCompactUsd } from "@/lib/portfolio/format";
import { bigRedMcapUsdAtGraduationDepth } from "@/lib/launchpad/bigRed";
import type {
  DashboardData,
  CreatorLaunchVM,
  LaunchPhase,
  LaunchFeatures,
} from "@/lib/dashboard/types";
import {
  CONTRACT_GLYPHS,
  MARKETING_GLYPH,
  splitFromFeatures,
  resolveTokenBadges,
  badgeChainFrom,
} from "@/lib/launchpad/badges";
import { useHandedOver } from "@/lib/feeSharing/useHandedOver";
// The pair asset's symbol for a quote market's figures — resolved from the
// mint the chain's QuoteConfig names, never from the DB's quoteAssetKey.
import { quoteAssetsFor } from "@/lib/launchpad/quoteAssets";
import {
  PanelMembershipTab,
  type MembershipDemo,
} from "@/components/wallet/PanelMembershipTab";
import {
  CreatorSubsCard,
  type CreatorSubsState,
} from "@/app/(app)/settings/CreatorSubsCard";
import type { DashboardTab } from "./DashboardTabs";
import { sampleEngagement } from "@/lib/dashboard/engagement";
import { CONTRACT_READ_BACK_LABEL, bigRedNotOffered, contractReadBack } from "@/lib/dashboard/readBack";
import { ZeroCapGrantCard } from "@/components/dashboard/ZeroCapGrantCard";
import { isGoldHourUtc, localHourLabel } from "@/components/launchpad/GoldHourPicker";
import { FeeShareSetup } from "@/components/feeSharing/FeeShareSetup";
import { FEE_SHARING_BIG_RED_UNAVAILABLE_COPY, isFeeSharingProgramConfiguredRaw } from "@/lib/feeSharing/constants";
import { useDemoMode } from "@/components/beta/DemoModeContext";

/* ── Local formatters ──────────────────────────────────────────────── */

function fmtPrice(n: number | null): string {
  if (n == null) return "—";
  if (n >= 1) return "$" + n.toFixed(2);
  return "$" + n.toPrecision(2);
}

// The flat-charcoal plate — byte-identical to DockSemiExpanded.tsx:469 and
// src/lib/ui/surface.ts SURFACE, so the Dashboard and the semi-expanded
// trading modals cannot drift. LITERAL HEX on purpose: TwoToneTheme already
// repaints bg-ink-800 to #151815 on (app) routes, but the -preview routes do
// NOT mount it, so an ink token renders #242429 on exactly the pages used to
// review the design. The white/[0.08] hairline this replaces was the pale
// outline sitting OVER an already-charcoal plate.
const CARD = "rounded-2xl border border-[#232723] bg-[#151815]";
// Rows FLOAT now: rounded, hover-lit, separated by the gap rather than by a
// rule. The rounding is what makes a divider unnecessary.
const ROW_HOVER =
  "rounded-lg transition-colors duration-150 hover:bg-[#1e221e]";

/* ── Shared primitives ─────────────────────────────────────────────── */

/** Thin shim over the shared TokenArt so all seven call sites in this file
 *  pick up real logos at once.
 *
 *  ⚠️ `colorRgb` IS ACCEPTED AND IGNORED. It used to BE the graphic — a hash
 *  of the mint picked one of five hues and `ticker.slice(0, 3)` was stamped
 *  on it. The founder's call is real logos where they exist and a NEUTRAL
 *  fallback where they do not, so the generated hue no longer draws anything.
 *  The prop stays so the call sites keep compiling and because other surfaces
 *  still tint with it; drop it from the VM only when nothing reads it. */
function TokenAvatar({
  ticker,
  logoUrl,
  size = 28,
}: {
  ticker: string;
  colorRgb?: string;
  logoUrl?: string | null;
  size?: number;
}) {
  return <TokenArt ticker={ticker} logoUrl={logoUrl} size={size} />;
}

const PHASE_META: Record<LaunchPhase, { label: string; rgb: string }> = {
  presale: { label: "presale", rgb: "167,139,250" },
  live: { label: "live", rgb: "251,191,36" },
  graduated: { label: "graduated", rgb: "74,222,128" },
};

function StatusBadge({ phase }: { phase: LaunchPhase }) {
  const m = PHASE_META[phase];
  return (
    <span
      className="rounded-md px-1.5 py-px text-[10px] font-bold"
      style={{ color: `rgb(${m.rgb})`, border: `1px solid rgba(${m.rgb},0.3)` }}
    >
      {m.label}
    </span>
  );
}

/** The launch-time add-ons that are NOT the contract. The contract itself
 *  (Split · Big Red) is one chip, resolved below by the one badge resolver —
 *  never read off the raw fields here, so a legacy `goldenHour` row reads
 *  "Split" (the whole leg to holders) and a legacy row with nothing set reads
 *  "Plain" (no contract glyph on its card — docs/TOKEN_CONTRACTS_SPEC.md
 *  §6.1, T4). */
const ADDON_LABELS: { key: keyof LaunchFeatures; label: string }[] = [
  { key: "degenMode", label: "Degen" },
  { key: "whitelist", label: "Whitelist" },
];

function FeatureChips({
  features,
  chain,
  quoteAssetKey,
}: {
  features: LaunchFeatures;
  chain: CreatorLaunchVM["chain"];
  quoteAssetKey?: string | null;
}) {
  const badges = resolveTokenBadges({
    teamBps: features.teamBps,
    devBps: features.devBps,
    holdersBps: features.holdersBps,
    gold: features.gold,
    goldenHour: features.goldenHour,
    bigRed: features.bigRed,
    marketing: features.marketing,
    tokenizedAgent: features.tokenizedAgent,
    quoteAssetKey,
    chain,
  });
  // The contract chip is the resolver's glyph, or "Plain" when the row is a
  // legacy one with no split, no Gold and no Big Red. "Plain" is a positive
  // statement — the creator keeps the leg and no division, reflection or
  // buyback is promised — on the one surface where the creator reads their
  // own launch, so an empty slot could not be mistaken for a chip that
  // failed to load. The add-ons below are orthogonal to the contract, so a
  // plain launch still lists its Degen / Whitelist / Agent / Stock-pair chips
  // beside it.
  const chips: { key: string; label: string }[] = [
    {
      key: "contract",
      label: badges.contract ? CONTRACT_GLYPHS[badges.contract].label : "Plain",
    },
    ...(badges.marketing ? [{ key: "marketing", label: MARKETING_GLYPH.label }] : []),
    ...(badges.agent ? [{ key: "agent", label: "Agent" }] : []),
    ...(badges.stockPair ? [{ key: "stock", label: "Stock pair" }] : []),
    ...ADDON_LABELS.filter((f) => features[f.key]).map((f) => ({ key: f.key, label: f.label })),
  ];
  return (
    <div className="flex flex-wrap gap-1">
      {chips.map((f) => (
        <span
          key={f.key}
          className="rounded-md px-1.5 py-px text-[10px] font-semibold text-ink-300"
        >
          {f.label}
        </span>
      ))}
    </div>
  );
}

function DemoChip() {
  return (
    <span data-demo-chip="" className="rounded-full border border-ink-700 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-ink-500">
      Preview data
    </span>
  );
}

function SectionHeader({
  title,
  demo,
  action,
}: {
  title: string;
  demo?: boolean;
  action?: React.ReactNode;
}) {
  return (
    <div className="mb-3 flex items-center justify-between gap-3">
      <div className="flex items-center gap-2.5">
        <h2 className="text-lg font-bold text-white">{title}</h2>
        {demo ? <DemoChip /> : null}
      </div>
      {action}
    </div>
  );
}

function EmptyState({
  icon,
  title,
  body,
  cta,
}: {
  icon: React.ReactNode;
  title: string;
  body: string;
  cta?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 rounded-2xl border border-ink-800 bg-ink-900/40 py-16 text-center">
      <span className="text-ink-500">{icon}</span>
      <div className="text-sm font-bold text-white">{title}</div>
      <div className="max-w-xs text-[13px] text-ink-500">{body}</div>
      {cta ? <div className="mt-2">{cta}</div> : null}
    </div>
  );
}

/* ── Launches table ────────────────────────────────────────────────── */

// ONE grid for the header and every row: the table owns the column tracks and
// each line (header and rows) is a `grid-cols-subgrid` spanning them all. So a
// column is sized once, from the widest of its header label and every row's
// value, and the labels sit over their values. Separate per-line grids sized
// each line on its own: the empty header cell under the `auto` actions track
// resolved to 0 while the rows' icon links made it ~104px, and every label
// slid right of its value. The fr tracks keep their min-content floor, so a
// long price never spills into the next column at phone width.
const LAUNCH_GRID_FEATURES = "grid-cols-[1.7fr_1fr_1fr_1.2fr_auto]";
const LAUNCH_GRID_HOLDERS = "grid-cols-[1.7fr_1fr_1fr_0.9fr_auto]";
const LAUNCH_LINE = "col-span-full grid grid-cols-subgrid";

function LaunchRow({
  launch,
  onManage,
  showFeatures,
}: {
  launch: CreatorLaunchVM;
  onManage: (mint: string) => void;
  showFeatures?: boolean;
}) {
  return (
    <div
      className={cn(
        LAUNCH_LINE,
        "items-center gap-3 px-4 py-3",
        ROW_HOVER
      )}
    >
      <div className="flex min-w-0 items-center gap-2.5">
        <TokenAvatar ticker={launch.ticker} logoUrl={launch.logoUrl} />
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-[13px] font-bold text-white">
            <span className="truncate">${launch.ticker}</span>
            <StatusBadge phase={launch.phase} />
          </div>
          <div className="truncate text-[11px] text-ink-500">{launch.name}</div>
        </div>
      </div>
      <div className="text-right text-[13px] tabular-nums text-white">
        {fmtPrice(launch.priceUsd)}
      </div>
      <div className="text-right">
        {launch.phase === "presale" ? (
          <span className="text-[12px] tabular-nums text-ink-400">
            {launch.graduationPct === null ? "—" : `${Math.round(launch.graduationPct)}%`}{" "}
            <span className="text-ink-600">to grad</span>
          </span>
        ) : (
          <div className="text-[13px] font-bold tabular-nums text-white">
            {formatCompactUsd(launch.marketCapUsd)}
          </div>
        )}
      </div>
      {showFeatures ? (
        <div className="min-w-0">
          <FeatureChips
            features={launch.features}
            chain={launch.chain}
            quoteAssetKey={launch.quoteAssetKey}
          />
        </div>
      ) : (
        <div className="text-right text-[12px] tabular-nums text-ink-300">
          {launch.holderCount.toLocaleString()}
        </div>
      )}
      {/* Round 31 (token management): every launch row links out to the
          token's OWN surfaces — its TradeView V2 page and its auto-created
          community — beside the in-dashboard Manage shortcut. */}
      <div className="flex items-center gap-1">
        <Link
          href={`/trade-view-v2/${encodeURIComponent(launch.mint)}`}
          aria-label={`Open ${launch.ticker} trade view`}
          title="Trade view"
          className="grid h-8 w-8 place-items-center rounded-xl text-ink-400 transition-colors hover:bg-ink-700 hover:text-white"
        >
          <CandlestickChart size={16} />
        </Link>
        <Link
          href={`/c/${encodeURIComponent(launch.mint)}`}
          aria-label={`Open ${launch.ticker} community`}
          title="Community"
          className="grid h-8 w-8 place-items-center rounded-xl text-ink-400 transition-colors hover:bg-ink-700 hover:text-white"
        >
          <Users size={16} />
        </Link>
        <button
          type="button"
          onClick={() => onManage(launch.mint)}
          aria-label={`Manage ${launch.ticker}`}
          title="Manage"
          className="grid h-8 w-8 place-items-center rounded-xl text-ink-400 transition-colors hover:bg-ink-700 hover:text-white"
        >
          <Settings size={16} />
        </button>
      </div>
    </div>
  );
}

function LaunchesTable({
  launches,
  onManage,
  showFeatures,
}: {
  launches: CreatorLaunchVM[];
  onManage: (mint: string) => void;
  showFeatures?: boolean;
}) {
  return (
    <div
      className={cn(
        CARD,
        "grid gap-y-0.5 overflow-hidden p-1.5",
        showFeatures ? LAUNCH_GRID_FEATURES : LAUNCH_GRID_HOLDERS
      )}
    >
      <div
        className={cn(
          LAUNCH_LINE,
          "gap-3 px-4 py-2 text-[10px] uppercase tracking-[0.08em] text-ink-600"
        )}
      >
        {/* min-w-0 on every label: a header label must not set its column's
            floor (the rows' values do), or at phone width the token column
            collapses and the avatar runs under the price. A short label that
            is wider than its column spills into the gap; Token truncates. */}
        <span className="min-w-0 truncate">Token</span>
        <span className="min-w-0 whitespace-nowrap text-right">Price</span>
        <span className="min-w-0 whitespace-nowrap text-right">Mcap</span>
        <span className={cn("min-w-0 whitespace-nowrap", showFeatures ? "" : "text-right")}>
          {showFeatures ? "Features" : "Holders"}
        </span>
        <span />
      </div>
      {launches.map((l) => (
        <LaunchRow key={l.mint} launch={l} onManage={onManage} showFeatures={showFeatures} />
      ))}
    </div>
  );
}

/* ── Token selector (per-token panels) ─────────────────────────────── */

/** A creator can launch the same ticker more than once, and a pill reading
 *  only "$E2EB" five times cannot say which launch a Gold save or a Big Red
 *  fire targets. When the ticker repeats among this creator's launches, the
 *  pill carries a short mint beside it; every pill carries the name and full
 *  mint as its tooltip. null = the ticker is unique, nothing to add. */
function shortMintIfTickerRepeats(l: CreatorLaunchVM, launches: CreatorLaunchVM[]): string | null {
  const repeats = launches.some((o) => o.mint !== l.mint && o.ticker === l.ticker);
  return repeats ? `${l.mint.slice(0, 4)}…${l.mint.slice(-4)}` : null;
}

function TokenPillLabel({ launch, launches }: { launch: CreatorLaunchVM; launches: CreatorLaunchVM[] }) {
  const short = shortMintIfTickerRepeats(launch, launches);
  return (
    <>
      ${launch.ticker}
      {short ? <span className="text-[11px] font-semibold tabular-nums text-ink-500">{short}</span> : null}
    </>
  );
}

function TokenSelector({
  launches,
  selected,
  onSelect,
}: {
  launches: CreatorLaunchVM[];
  selected: string;
  onSelect: (mint: string) => void;
}) {
  return (
    // max-w-full: an inline-flex box sizes to its content, so without a cap
    // overflow-x-auto never engages and five pills push a 390px page wide.
    <div className="mb-4 inline-flex max-w-full items-center gap-1 overflow-x-auto rounded-2xl border border-ink-700 bg-ink-850 p-1">
      {launches.map((l) => {
        const active = l.mint === selected;
        return (
          <button
            key={l.mint}
            type="button"
            onClick={() => onSelect(l.mint)}
            title={`${l.name} · ${l.mint}`}
            className={cn(
              "inline-flex h-8 shrink-0 items-center gap-2 rounded-xl px-3 text-[13px] font-bold transition-colors",
              active ? "bg-ink-700 text-white" : "text-ink-400 hover:text-white"
            )}
          >
            <TokenAvatar ticker={l.ticker} logoUrl={l.logoUrl} size={18} />
            <TokenPillLabel launch={l} launches={launches} />
          </button>
        );
      })}
    </div>
  );
}

/* ── Big Red Button panel (headline) — REAL, read from the chain ─────────
 *
 * Every figure here is the chain's: the pot is the vault's balance, the split
 * is BigRedState.buyback_bps, the trigger is target_sol, the latch is
 * auto_fired, read through GET /api/launchpad/[mint]/bigred (Solana) or the
 * SigmaBigRed vault's own getters (Robinhood, useEvmBigRed). The three
 * buttons sign real transactions; a disabled button carries the program's
 * own gate as its title (planBigRedFire / canAutoFire), never a generic
 * "pending". When the ids are unset or the read fails, the panel says so and
 * shows no number — a zero pot is the fabrication this replaced.
 *
 * ⚠️ The DB's bigRedBuybackBps is NOT read here. It is what the creator asked
 * for at launch; the chain's value is what fires. They agree unless a
 * configure was sent from outside the app, and the chain wins. */

export type BigRedBusy = null | "fire" | "topup" | "reclaim" | "configure" | "pull" | "sweep" | "redeem" | "withdraw" | "withdrawtokens" | "setpool";

function lamportsToSol(raw: string): number {
  return Number(BigInt(raw)) / 1e9;
}
function fmtNative(amount: number, symbol: string): string {
  const digits = amount >= 1 ? 3 : 4;
  return `${amount.toFixed(digits)} ${symbol}`;
}
function fmtUnits(raw: string, decimals: number): string {
  const n = Number(BigInt(raw)) / 10 ** decimals;
  return n.toLocaleString(undefined, { maximumFractionDigits: Math.min(decimals, 4) });
}

/** One line for a thrown action error — TxError-shaped errors get the
 *  describeTxError sentence; anything else its message. */
function describeActionError(e: unknown): string {
  if (e && typeof e === "object" && "code" in e && "message" in e) {
    return describeTxError(e as { code: string; message: string; programError?: never });
  }
  return e instanceof Error ? e.message : String(e);
}

function unavailableCopy(payload: BigRedReadPayload): { title: string; body: string } {
  switch (payload.reason) {
    case "PROGRAM_NOT_CONFIGURED":
      return {
        title: "Big Red is not configured in this environment",
        body: `The program ids are unset: ${(payload.missingEnvKeys ?? []).join(", ") || "see .env.example"}. Nothing can be read or signed until they are.`,
      };
    case "MARKET_NOT_FOUND":
      return {
        title: "No on-chain market for this token",
        body: "This cluster has never seen the launch — the mint may be on another network, or the create transaction never landed.",
      };
    case "BIG_RED_STATE_MISSING":
      return {
        title: "This launch predates Big Red",
        body: "Its market has no Big Red state account, so there is no vault to fill, fire or reclaim.",
      };
    case "QUOTE_CONFIG_UNREADABLE":
      return {
        title: "Cannot establish the market's pair asset",
        body: "The QuoteConfig account exists but did not decode; refusing to guess whether the pot is SOL or the pair asset.",
      };
    case "CHAIN_READ_FAILED":
      return {
        title: "The chain did not answer",
        body: payload.error ? `RPC error: ${payload.error}` : "RPC read failed; retry in a moment.",
      };
    case "FIXTURE":
      return { title: "Demo launch", body: "A preview token has no chain state to read." };
    default:
      return { title: "Unavailable", body: payload.reason ?? "Unknown reason." };
  }
}

/** Read-only Big Red digest for the creator Overview. Selects its token and
 *  hands off to the Big Red tab — it never fires anything, and deliberately
 *  carries no arcade cap, so the page has exactly ONE of those. */
function BigRedSummaryCard({
  launch,
  preview,
  onOpen,
}: {
  launch: CreatorLaunchVM;
  preview?: boolean;
  onOpen: () => void;
}) {
  const usd = useUsdDisplay(launch.chain);
  return (
    <button
      type="button"
      onClick={onOpen}
      className={cn(
        CARD,
        "flex w-full flex-wrap items-center gap-3 p-3 text-left transition-colors hover:bg-[#1e221e] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
      )}
    >
      <TokenAvatar ticker={launch.ticker} logoUrl={launch.logoUrl} size={32} />
      <span className="min-w-0">
        <span className="flex items-center gap-2">
          <span className="h-2 w-2 shrink-0 rounded-full bg-[#fb3b3b] shadow-[0_0_0_3px_rgba(251,59,59,0.18)]" />
          <span className="truncate text-[14px] font-black text-white">
            ${launch.ticker}
          </span>
        </span>
        <span className="mt-0.5 block text-[11px] text-ink-500">
          {launch.bigRed.enabled ? "Enabled" : "Disabled"} ·{" "}
          {launch.bigRed.mode === "TARGET_MCAP" && launch.bigRed.targetMcapUsd
            ? `auto-fire at ${formatCompactUsd(launch.bigRed.targetMcapUsd)}`
            : "manual only"}
        </span>
      </span>
      <span className="ml-auto flex items-center gap-2.5">
        <span className="text-right">
          <span className="block text-[10.5px] text-ink-500">
            Pot · ${launch.ticker}
          </span>
          {/* The server fill carries no pot (potNative is 0 with no read
              behind it); the Big Red tab reads the vault from the chain.
              Outside the demo the figure is WITHHELD, never a confident $0. */}
          <span className="block text-[14px] font-extrabold tabular-nums text-white">
            {preview ? usd.compact(launch.bigRed.potNative) : "\u2014"}
          </span>
          {preview ? null : (
            <span className="block text-[10px] leading-snug text-ink-600">read on the Big Red tab</span>
          )}
        </span>
        {preview ? <DemoChip /> : null}
        <ArrowRight size={15} className="shrink-0 text-ink-500" />
      </span>
    </button>
  );
}

export function BigRedPanel({
  data,
  selected,
  onSelect,
  preview,
}: {
  data: DashboardData;
  /** Mint of the token the button is armed for. */
  selected: string;
  onSelect: (mint: string) => void;
  /** True when the figures (e.g. accrued pot) are demo rather than real. */
  preview?: boolean;
}) {
  // ── ONE BUTTON, NOT ONE PER TOKEN (founder, 2026-10-09) ──────────────
  // This panel used to be rendered through PerTokenPanel, which meant every
  // token got its own Big Red Button and the page carried as many as the
  // creator had launches. It now owns its own token control: ONE button, and
  // the creator highlights which token it is armed for.
  //
  // ⚠️ EVERY FIGURE BELOW READS OFF `launch`, NEVER OFF `selected`. The two
  // can disagree — `selected` is a mint string that may not resolve (a stale
  // selection, an empty string on first mount), and the fallback below
  // silently substitutes the first launch. Binding a figure to the string
  // instead of the resolved object is precisely how a number from one token
  // ends up next to another token's name.
  const launch = useMemo(
    () => data.launches.find((l) => l.mint === selected) ?? data.launches[0],
    [data.launches, selected]
  );

  // ⚠️ REPORT THE SUBSTITUTION BACK UP. If `selected` did not resolve, the
  // panel is showing a DIFFERENT token than the parent thinks is selected —
  // the selector would highlight nothing while the button is armed for
  // something. Telling the parent re-synchronises the highlight with the
  // figures, which is the whole no-wrong-button-risk requirement.
  useEffect(() => {
    if (launch && launch.mint !== selected) onSelect(launch.mint);
  }, [launch, selected, onSelect]);

  if (!launch) {
    return (
      <EmptyState
        icon={<Flame size={22} />}
        title="No launches yet"
        body="Big Red redirects the dev share on a token you launched."
      />
    );
  }

  return (
    <BigRedCard
      // Remount on token change so the chain read, the unsaved split draft,
      // the top-up input and any notice are discarded rather than carried to
      // another token's vault — the fresh mount re-reads its own state.
      key={launch.mint}
      launch={launch}
      launches={data.launches}
      onSelect={onSelect}
      preview={preview}
    />
  );
}

/** What a press came back with. `did` names the press that worked. */
type BigRedNotice = { kind: "ok"; did: Exclude<BigRedBusy, null>; text: string } | { kind: "err"; text: string } | null;

/** Big Red's engine: what the chain holds, the one runner every press goes
 *  through, and what each press sends. BigRedCard draws it for a desktop and
 *  components/rewards/phone/BigRed.tsx for a phone; neither decides anything
 *  about it. */
export function useBigRed(launch: CreatorLaunchVM, preview?: boolean) {
  // ⚠️ launch.chain, NOT "solana". The pot is NATIVE-denominated — lamports on
  // Solana, wei on Robinhood — and a Robinhood pot converted at the SOL rate
  // is a fabricated figure. See src/lib/dashboard/types.ts potNative.
  const usd = useUsdDisplay(launch.chain);
  const sigma = useSigma();
  const evm = useEvmBigRed();
  // The READ alone in refresh's deps — a stable useCallback — never the whole
  // hook object, so a re-render cannot re-trigger the chain read.
  const evmReadVault = evm.read;
  const isSolana = launch.chain === "solana";

  const [read, setRead] = useState<BigRedReadPayload | null>(null);
  // Sigma's OWN route failed (an HTTP error with no payload, an empty or
  // unparseable body) — not the chain. Kept apart from `read` so it is never
  // shown as "Unavailable · Unknown reason." or as an RPC error.
  const [serverError, setServerError] = useState<string | null>(null);
  const [evmRead, setEvmRead] = useState<EvmBigRedRead | null>(null);
  const [loading, setLoading] = useState(!preview);
  const [busy, setBusy] = useState<BigRedBusy>(null);
  const [notice, setNotice] = useState<BigRedNotice>(null);
  const [topUpInput, setTopUpInput] = useState("");
  const [splitDraft, setSplitDraft] = useState<number | null>(null);

  const refresh = useCallback(async () => {
    if (preview) return;
    setLoading(true);
    try {
      if (isSolana) {
        const res = await fetch(`/api/launchpad/${launch.mint}/bigred`, { cache: "no-store" });
        // The route answers a payload on 200, 400 and 503 alike (an
        // unavailable read is still a read). Anything without a boolean
        // `available` — a 500 `{error}`, `{}`, a truncated body — is the
        // server failing, and is never cast to a payload.
        const body: unknown = await res.json().catch(() => null);
        if (!body || typeof (body as { available?: unknown }).available !== "boolean") {
          setRead(null);
          setServerError(`HTTP ${res.status}${body ? "" : ", unreadable response"}`);
          return;
        }
        setServerError(null);
        setRead(body as BigRedReadPayload);
      } else {
        setEvmRead(await evmReadVault(launch.mint as `0x${string}`));
      }
    } catch (e) {
      if (isSolana) {
        // fetch itself threw: the request never reached Sigma's server.
        setRead(null);
        setServerError(e instanceof Error ? e.message : String(e));
        return;
      }
      setRead({
        mint: launch.mint,
        available: false,
        reason: "CHAIN_READ_FAILED",
        error: e instanceof Error ? e.message : String(e),
        fetchedAt: new Date().toISOString(),
      });
    } finally {
      setLoading(false);
    }
  }, [preview, isSolana, launch.mint, evmReadVault]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  /** Run one wallet action, then re-read the chain so the figures move. True
   *  once it went through. */
  const act = useCallback(
    async (kind: Exclude<BigRedBusy, null>, fn: () => Promise<{ signature?: string; txHash?: string }>, done: string): Promise<boolean> => {
      setBusy(kind);
      setNotice(null);
      try {
        const r = await fn();
        const ref = r.signature ?? r.txHash ?? "";
        setNotice({ kind: "ok", did: kind, text: `${done}${ref ? ` · ${ref.slice(0, 8)}…` : ""}` });
        await refresh();
        return true;
      } catch (e) {
        setNotice({ kind: "err", text: describeActionError(e) });
        return false;
      } finally {
        setBusy(null);
      }
    },
    [refresh]
  );

  /** What the vault has waiting for it on Robinhood Chain, brought to it: all
   *  of it, or only until it holds `enough`. */
  const gather = async (v: EvmBigRedView, enough: bigint | null) => {
    let has = v.balanceWei;
    if (v.pool && v.poolClaimableWei > 0n && (enough === null || has < enough)) {
      await evm.claimFromPool(v.vault);
      has += v.poolClaimableWei;
    }
    if (v.claimableWei > 0n && (enough === null || has < enough)) {
      await evm.pull(v.vault);
      has += v.claimableWei;
    }
    return has;
  };
  /** Several transactions, one after the other: where one stops, what the ones
   *  before it did is read again. */
  const steps = async <T,>(run: () => Promise<T>): Promise<T> => {
    try {
      return await run();
    } catch (e) {
      void refresh();
      throw e;
    }
  };

  const eligible = launch.phase !== "presale";
  // "Exactly one contract" (founder, 2026-10-17): a Gold Standard launch is
  // not offered Big Red here, though the chain would accept the arming.
  const readBack = contractReadBack(launch.features);
  const onSolana = {
    fire: () =>
      act("fire", () => sigma.executeBigRed(new PublicKey(launch.mint)), "Fired — buyback and liquidity delivered to your wallet"),
    topUp: (amount: bigint) => act("topup", () => sigma.topUpBigRed(new PublicKey(launch.mint), amount), "Pot topped up"),
    reclaim: () => act("reclaim", () => sigma.reclaimBigRed(new PublicKey(launch.mint)), "Pot reclaimed to your wallet"),
    /** The pot out, whatever Big Red is set to, and Big Red left as it is. */
    withdraw: () =>
      act("reclaim", () => sigma.reclaimBigRed(new PublicKey(launch.mint), { whileOn: true }), "Pot withdrawn to your wallet"),
    configure: (enabled: boolean, buybackBps: number, targetSol: bigint) =>
      act(
        "configure",
        async () => {
          const r = await sigma.configureBigRed(new PublicKey(launch.mint), { enabled, buybackBps, targetSol });
          // Mirror the chain onto the launch row so the AUTO keeper scans
          // (or stops scanning) it. The route re-reads BigRedState itself;
          // a failed sync is retried by the next configure, never fatal.
          await fetch(`/api/launchpad/${launch.mint}/bigred`, { method: "POST" }).catch(() => undefined);
          return r;
        },
        enabled ? "Big Red configured on chain" : "Big Red disabled on chain"
      ),
  };
  const onRobinhood = {
    // AUTO when the vault says its trigger is met: permissionless, and it
    // closes the one-shot latch — the keeper's own call, from here as the
    // fallback. Otherwise MANUAL, which is creator-only and leaves the
    // latch alone.
    fire: (vault: `0x${string}`, auto: boolean) =>
      act(
        "fire",
        () => evm.fire(vault, { auto }),
        auto ? "Fired the armed trigger — the vault bought back and seeded liquidity" : "Fired — the vault bought back and seeded liquidity"
      ),
    /** The creator's own fire. What is waiting is brought in first, as much of
     *  it as one fire can spend. */
    fireAll: (v: EvmBigRedView) =>
      act(
        "fire",
        () =>
          steps(async () => {
            await gather(v, v.fireCapWei);
            return evm.fire(v.vault, { auto: false });
          }),
        "Fired — the vault bought back and seeded liquidity"
      ),
    /** Everything the pot holds and has waiting, to the creator's wallet. */
    withdrawAll: (v: EvmBigRedView) =>
      act("withdraw", () => steps(async () => evm.withdrawQuote(v.vault, await gather(v, null))), "Pot withdrawn to your wallet"),
    setPool: (vault: `0x${string}`, pool: `0x${string}`) => act("setpool", () => evm.setPool(vault, pool), "Pool connected — the vault can fire"),
    topUp: (vault: `0x${string}`, wei: bigint) => act("topup", () => evm.topUp(vault, wei), "Vault topped up"),
    pull: (vault: `0x${string}`) => act("pull", () => evm.pull(vault), "Accrued dev share pulled into the vault"),
    sweepPool: (vault: `0x${string}`) => act("sweep", () => evm.claimFromPool(vault), "Pool-accrued dev share swept into the vault"),
    withdraw: (vault: `0x${string}`, wei: bigint) => act("withdraw", () => evm.withdrawQuote(vault, wei), "Pot withdrawn to your wallet"),
    withdrawTokens: (vault: `0x${string}`, raw: bigint) =>
      act("withdrawtokens", () => evm.withdrawTokens(vault, raw), `Bought-back $${launch.ticker} withdrawn to your wallet`),
    redeem: (vault: `0x${string}`, shares: bigint) => act("redeem", () => evm.removeLiquidityToCreator(vault, shares), "LP redeemed to your wallet"),
  };
  return {
    usd,
    isSolana,
    walletAddress: isSolana ? sigma.walletAddress : evm.walletAddress,
    read,
    serverError,
    evmRead,
    loading,
    busy,
    notice,
    topUpInput,
    setTopUpInput,
    splitDraft,
    setSplitDraft,
    refresh,
    eligible,
    readBack,
    onSolana,
    onRobinhood,
  };
}

function BigRedCard({
  launch,
  launches,
  onSelect,
  preview,
}: {
  launch: CreatorLaunchVM;
  launches: CreatorLaunchVM[];
  onSelect: (mint: string) => void;
  /** True when the launch itself is demo data (DEMO_MODE) — the chain is not read. */
  preview?: boolean;
}) {
  const {
    usd,
    isSolana,
    walletAddress,
    read,
    serverError,
    evmRead,
    loading,
    busy,
    notice,
    topUpInput,
    setTopUpInput,
    splitDraft,
    setSplitDraft,
    refresh,
    eligible,
    readBack,
    onSolana,
    onRobinhood,
  } = useBigRed(launch, preview);
  const headingShortMint = shortMintIfTickerRepeats(launch, launches);

  return (
    <div className="space-y-3">
      {/* ── Token control. ALWAYS RENDERED, even for a single launch. ──
          It used to be gated on `launches.length > 1`, which left a creator
          with one token reading its ticker only as 12px grey text in the
          header — on the one control in the app that spends money. The
          highlight IS the answer to "which token am I acting on". */}
      <div
        data-panel-part="tokens"
        role="radiogroup"
        aria-label="Token this Big Red Button is armed for"
        className="inline-flex max-w-full items-center gap-1 overflow-x-auto rounded-xl border border-[#232723] bg-[#0e100e] p-1"
      >
        {launches.map((l) => {
          const active = l.mint === launch.mint;
          return (
            <button
              key={l.mint}
              type="button"
              role="radio"
              aria-checked={active}
              onClick={() => onSelect(l.mint)}
              title={`${l.name} · ${l.mint}`}
              className={cn(
                "inline-flex h-8 shrink-0 items-center gap-2 rounded-lg px-2.5 text-[13px] font-bold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white",
                active
                  ? "bg-[#242824] text-white ring-1 ring-inset ring-[#fb3b3b]/55"
                  : "text-ink-400 opacity-70 hover:text-white hover:opacity-100"
              )}
            >
              <TokenAvatar ticker={l.ticker} logoUrl={l.logoUrl} size={18} />
              <TokenPillLabel launch={l} launches={launches} />
            </button>
          );
        })}
      </div>

      <div data-panel-part="title" className="flex flex-wrap items-center gap-2.5">
        <span className="h-2.5 w-2.5 rounded-sm bg-[#fb3b3b] shadow-[0_0_0_3px_rgba(251,59,59,0.18)]" />
        <h2 className="text-lg font-bold text-white">Big Red Button</h2>
        <span className="text-[12px] text-ink-500" title={`${launch.name} · ${launch.mint}`}>
          · ${launch.ticker}
          {headingShortMint ? ` ${headingShortMint}` : ""}
        </span>
        {/* The launch's one contract, read back off the row (founder
            2026-10-17; lib/dashboard/readBack.ts). */}
        <span
          className="rounded-md bg-ink-900 px-1.5 py-px text-[10px] font-bold uppercase tracking-wider text-ink-400"
          title="The contract this launch was created with"
        >
          {CONTRACT_READ_BACK_LABEL[readBack]}
        </span>
        <span className="ml-auto flex items-center gap-2">
          {preview ? <DemoChip /> : null}
          {!preview ? (
            <button
              type="button"
              onClick={() => void refresh()}
              disabled={loading}
              className="rounded-lg border border-ink-700 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-ink-400 hover:text-white disabled:opacity-50"
              title="Re-read the vault and state from the chain"
            >
              {loading ? "Reading…" : "Refresh"}
            </button>
          ) : null}
        </span>
      </div>

      {readBack === "goldStandard" ? (
        <p className="max-w-xl text-[13px] leading-relaxed text-ink-400">
          This launch is Gold Standard — its holders share is its contract — so Big Red isn&rsquo;t offered on it.
        </p>
      ) : null}
      {readBack === "zeroCap" ? (
        <p className="max-w-xl text-[13px] leading-relaxed text-ink-400">
          This launch is Zero Capital — the creator grant is its contract — so Big Red isn&rsquo;t offered on it,
          as the create card said. Your grant is under My launches.
        </p>
      ) : null}

      {!eligible ? (
        <EmptyState
          icon={<Flame size={22} />}
          title={`$${launch.ticker} is still on a fixed presale`}
          body="Big Red redirects your dev share, so it activates once your token is trading — not during a fixed presale."
        />
      ) : preview ? (
        <PreviewBigRedCard launch={launch} usd={usd} />
      ) : isSolana ? (
        <SolanaBigRedCard
          launch={launch}
          goldStandard={bigRedNotOffered(readBack)}
          notOfferedLabel={CONTRACT_READ_BACK_LABEL[readBack]}
          usd={usd}
          read={read}
          serverError={serverError}
          onRetry={() => void refresh()}
          loading={loading}
          busy={busy}
          notice={notice}
          walletAddress={walletAddress}
          topUpInput={topUpInput}
          setTopUpInput={setTopUpInput}
          splitDraft={splitDraft}
          setSplitDraft={setSplitDraft}
          onFire={onSolana.fire}
          onTopUp={onSolana.topUp}
          onReclaim={onSolana.reclaim}
          onConfigure={onSolana.configure}
        />
      ) : (
        <RobinhoodBigRedCard
          launch={launch}
          usd={usd}
          read={evmRead}
          loading={loading}
          busy={busy}
          notice={notice}
          walletAddress={walletAddress as string | null}
          topUpInput={topUpInput}
          setTopUpInput={setTopUpInput}
          onFire={onRobinhood.fire}
          onSetPool={onRobinhood.setPool}
          onTopUp={onRobinhood.topUp}
          onPull={onRobinhood.pull}
          onSweepPool={onRobinhood.sweepPool}
          onWithdraw={onRobinhood.withdraw}
          onWithdrawTokens={onRobinhood.withdrawTokens}
          onRedeem={onRobinhood.redeem}
        />
      )}

      {/* Fee sharing lives beside Big Red because the two exclude each other
          on chain: a creator who skipped the post-launch step sets it up
          here, and anyone can distribute a locked list. Solana only; its
          state is read from the chain by the component itself, and a change
          there re-reads this card (a handed-over launch withholds Big Red).
          NOT mounted where the fee program id is unset — the create console's
          rule: a creator is shown nothing rather than a card about a program
          that is not there (no config can exist without the id, so nothing
          readable is hidden). */}
      {isSolana && eligible && isFeeSharingProgramConfiguredRaw() ? (
        <FeeShareSetup mint={launch.mint} ticker={launch.ticker} preview={preview} onChainChange={() => void refresh()} surface="dashboard" />
      ) : null}

      <BigRedContractsCard chain={launch.chain} />
    </div>
  );
}

/* ── Preview (DEMO_MODE) — fixture figures, labelled, nothing to sign ───── */

function PreviewBigRedCard({ launch, usd }: { launch: CreatorLaunchVM; usd: ReturnType<typeof useUsdDisplay> }) {
  // The VM's split is nullable (no DB mirror of buyback_bps until the row
  // carries one); a demo fixture sets it, a fixture that does not gets "—".
  const buyback = launch.bigRed.buybackPct;
  const lp = buyback === null ? null : 100 - buyback;
  return (
    <div className={cn(CARD, "p-5")}>
      <p data-panel-part="words" className="max-w-md text-[13px] leading-relaxed text-ink-400">
        Preview figures from the demo fixture. A demo launch has no vault on chain, so the buttons below have
        nothing to sign.
      </p>
      {buyback !== null && lp !== null ? (
        <SplitBar buyback={buyback} lp={lp} />
      ) : (
        <div className="mt-5 text-[11px] text-ink-500">Split — (not set on this fixture)</div>
      )}
      <div className="mt-5 grid gap-3 sm:grid-cols-2">
        <Stat label="Trigger" value={launch.bigRed.mode === "TARGET_MCAP" && launch.bigRed.targetMcapUsd ? `${formatCompactUsd(launch.bigRed.targetMcapUsd)} market cap` : "Manual only"} />
        <Stat label="Accrued pot (demo)" value={usd.compact(launch.bigRed.potNative)} />
      </div>
      <div data-panel-part="acts" className="mt-4 flex flex-wrap gap-2">
        <ActionButton primary icon={<Flame size={15} />} label="Fire now" disabled title="Demo launch — nothing on chain to sign" />
        <ActionButton icon={<Plus size={15} />} label="Top up" disabled title="Demo launch — nothing on chain to sign" />
        <ActionButton icon={<Lock size={15} />} label="Reclaim" disabled title="Demo launch — nothing on chain to sign" />
      </div>
    </div>
  );
}

/* ── Solana ─────────────────────────────────────────────────────────────── */

/** What a Solana launch's Big Red state means, and what it lets the reader do:
 *  worked out once, for the card below and for the phone's drawer. */
export function bigRedOnSolana({
  launch,
  view: v,
  usd,
  walletAddress,
  splitDraft,
  goldStandard,
}: {
  launch: CreatorLaunchVM;
  view: NonNullable<BigRedReadPayload["view"]>;
  usd: ReturnType<typeof useUsdDisplay>;
  walletAddress: string | null;
  /** The share picked and not saved; null while none is. */
  splitDraft: number | null;
  goldStandard: boolean;
}) {
  const isCreator = !!walletAddress && walletAddress === v.creator;
  const isQuote = v.denomination === "quote";
  // ⚠️ ON A QUOTE MARKET, "SOL" FIGURES ARE NOT SOL. On a pool with a PoolQuote
  // the DEX counts `Pool.sol_reserves` in QUOTE BASE UNITS (sigma-dex
  // state.rs: "rather than lamports"), and execute_big_red compares
  // `target_sol` against that same field — so on a stock-paired market the
  // trigger, the reserves, the pot and the fireable slice are ALL in the pair
  // asset. The pot already said so; the trigger and the reserves printed
  // lamportsToSol + "SOL" and fabricated a denomination on the flagship
  // custom-pair markets. One formatter for every reserves-denominated figure,
  // labelled with the registry symbol of the mint the QuoteConfig names (the
  // chain's mint — the DB's quoteAssetKey is what the creator ASKED for, and
  // the chain wins here as everywhere on this card), or the short mint when
  // the registry does not know it. `fmtUnits` scales by the chain's decimals,
  // so the magnitude stays right if the program ever admits a non-9dp quote.
  const quoteMint = v.quote?.quoteMint ?? null;
  const pairLabel = quoteMint
    ? (quoteAssetsFor("solana").find((a) => a.address === quoteMint)?.symbol ??
      `${quoteMint.slice(0, 4)}…${quoteMint.slice(-4)}`)
    : "SOL";
  const fmtInMarketUnit = (raw: string): string =>
    isQuote ? `${fmtUnits(raw, v.quote?.decimals ?? 0)} ${pairLabel}` : fmtNative(lamportsToSol(raw), "SOL");
  const chainBps = v.state.buybackBps;
  // Never armed: disabled with buyback_bps 0 (the slider starts at 1%, so
  // 0 is never picked: this is "no split was ever written", not a 0/100 split).
  // A handed-over state also reads 0 but hides the split entirely. The draft
  // is seeded at the default and the label never calls it "on chain".
  const notArmed = !v.state.enabled && !v.state.handedOver && chainBps === 0;
  const draftBps = splitDraft ?? (notArmed ? BIG_RED_BUYBACK_BPS_DEFAULT : chainBps);
  const buyback = draftBps / 100;
  const lp = 100 - buyback;
  const potNative = isQuote ? null : lamportsToSol(v.pot.raw);
  const fireableNative = isQuote ? null : lamportsToSol(v.pot.fireable);
  const targetSol = BigInt(v.state.targetSol);
  const autoArmed = targetSol > 0n && !v.state.autoFired;
  // What every configure from this panel sends as `target_sol`. The AUTO latch
  // is terminal: execute_big_red sets `auto_fired` and leaves `target_sol` as
  // it was, and configure_big_red refuses `auto_fired && target_sol != 0`
  // (BigRedAutoAlreadyFired) — so echoing the chain's stale target back would
  // fail inside the program AFTER the creator has signed, and Disable failing
  // also walls off Reclaim (which needs `!enabled` on a live pool). Zero loses
  // nothing once the one-shot has fired; manual fires do not read the target.
  const configureTargetSol = v.state.autoFired ? 0n : targetSol;
  // What the chain's reserves figure MEANS as a cap at graduation-depth
  // liquidity — read back from `target_sol`, not from the DB's typed cap, so
  // a row armed under a stale conversion shows the trigger it actually has.
  // The minted supply is the denominator and the VM carries no marketing bps,
  // so a marketing launch withholds the figure rather than guessing.
  const impliedCapUsd =
    targetSol > 0n && !isQuote && usd.nativeUsd != null && !launch.features?.marketing
      ? bigRedMcapUsdAtGraduationDepth({ targetLamports: targetSol, solUsd: usd.nativeUsd })
      : null;

  const canAuto = v.plan.canAutoFire;
  const canManual = isCreator && v.plan.canManualFire;
  const splitChanged = splitDraft !== null && splitDraft !== chainBps;
  const splitInRange = draftBps >= BIG_RED_BUYBACK_BPS_MIN && draftBps <= BIG_RED_BUYBACK_BPS_MAX;
  // Big Red redirects the DEV share (fee-split pivot, O3). A split launch can
  // carry Gold (the holders share) AND Big Red; what it cannot do is redirect
  // a dev share of 0 (the program refuses BigRedNothingToRedirect). A LEGACY
  // Gold mint — no split columns on the row — is the retired create_launch_gold
  // kind, which configure_big_red still refuses (GoldMarket). Disable stays
  // available either way: it is the way back off a flag that landed before
  // the refusal was wired, and it unblocks Reclaim.
  const legacyGold = launch.features.devBps === undefined && Boolean(launch.features.gold || launch.features.goldenHour);
  const devShareIsZero = launch.features.devBps === 0;
  const enableBlocked = (legacyGold || devShareIsZero) && !v.state.enabled;
  // The product rule over the chain's: a Gold Standard launch (holders > 0,
  // or the legacy whole-leg Gold row above) is not OFFERED Big Red at all —
  // the Enable button is withheld rather than greyed, and so is the top-up of
  // a pot that cannot fire while Big Red is off (review spec#14).
  // …and the chain's own: once the creator fees are handed to a fee sharing
  // config, configure_big_red refuses every call (CreatorFeesHandedOver) and
  // a pot could never fire, so arming, the split and the top-up are withheld
  // with the reason. Reclaim stays — a pot left from before is still theirs.
  const handedOver = v.state.handedOver;
  const notOffered = (goldStandard || handedOver) && !v.state.enabled;
  return {
    isCreator,
    isQuote,
    pairLabel,
    fmtInMarketUnit,
    chainBps,
    notArmed,
    draftBps,
    buyback,
    lp,
    potNative,
    fireableNative,
    targetSol,
    autoArmed,
    configureTargetSol,
    impliedCapUsd,
    canAuto,
    canManual,
    splitChanged,
    splitInRange,
    devShareIsZero,
    enableBlocked,
    handedOver,
    notOffered,
  };
}

function SolanaBigRedCard(props: {
  launch: CreatorLaunchVM;
  /** The read-back says Gold Standard: Big Red is not offered (no Enable, no
   *  top-up of a pot that would never fire). Disable / Reclaim stay for a row
   *  the chain already carries Big Red on. */
  goldStandard: boolean;
  /** The contract's label for the withheld-control titles ("Gold Standard",
   *  "Zero Capital") — the read-back decides which contracts withhold. */
  notOfferedLabel: string;
  usd: ReturnType<typeof useUsdDisplay>;
  read: BigRedReadPayload | null;
  /** Sigma's route failed (not the chain) — see BigRedCard. */
  serverError: string | null;
  onRetry: () => void;
  loading: boolean;
  busy: BigRedBusy;
  notice: BigRedNotice;
  walletAddress: string | null;
  topUpInput: string;
  setTopUpInput: (v: string) => void;
  splitDraft: number | null;
  setSplitDraft: (v: number | null) => void;
  onFire: () => void;
  onTopUp: (amount: bigint) => void;
  onReclaim: () => void;
  onConfigure: (enabled: boolean, buybackBps: number, targetSol: bigint) => void;
}) {
  const { launch, usd, read, loading, busy, notice, walletAddress } = props;
  if (!read && loading) {
    return (
      <div className={cn(CARD, "p-5 text-[13px] text-ink-400")}>Reading the vault and Big Red state from the chain…</div>
    );
  }
  if (props.serverError) {
    return (
      <div className={cn(CARD, "p-5")}>
        <div className="text-[14px] font-bold text-white">Couldn&apos;t reach Sigma&apos;s server</div>
        <p className="mt-1 max-w-md text-[13px] leading-relaxed text-ink-400">
          The Big Red read did not come back ({props.serverError}). Nothing here was read from the chain.
        </p>
        <div className="mt-3">
          <ActionButton icon={<Repeat2 size={13} />} label="Retry" title="Read Big Red again" onClick={props.onRetry} small />
        </div>
      </div>
    );
  }
  if (!read) {
    return <div className={cn(CARD, "p-5 text-[13px] text-ink-400")}>No chain read yet.</div>;
  }
  if (!read.available || !read.view) {
    const c = unavailableCopy(read);
    return (
      <div className={cn(CARD, "p-5")}>
        <div className="text-[14px] font-bold text-white">{c.title}</div>
        <p className="mt-1 max-w-md text-[13px] leading-relaxed text-ink-400">{c.body}</p>
      </div>
    );
  }

  const v = read.view;
  const {
    isCreator,
    isQuote,
    pairLabel,
    fmtInMarketUnit,
    chainBps,
    notArmed,
    draftBps,
    buyback,
    lp,
    potNative,
    fireableNative,
    targetSol,
    autoArmed,
    configureTargetSol,
    impliedCapUsd,
    canAuto,
    canManual,
    splitChanged,
    splitInRange,
    devShareIsZero,
    enableBlocked,
    handedOver,
    notOffered,
  } = bigRedOnSolana({ launch, view: v, usd, walletAddress, splitDraft: props.splitDraft, goldStandard: props.goldStandard });

  // Why each button is off — the program's gate, as its title.
  const fireTitle = !walletAddress
    ? "Connect your Sigma wallet to fire"
    : canAuto
      ? "The automatic trigger is met — anyone may crank this fire"
      : !isCreator
        ? "Only the token's creator can fire manually"
        : v.plan.canManualFire
          ? `Fires now: ${fmtInMarketUnit(v.pot.fireable)} of the pot, ${buyback}/${lp} buyback/liquidity`
          : v.plan.manualBlockers.map(describeBigRedBlocker).join(" ");
  const reclaimTitle = !walletAddress
    ? "Connect your Sigma wallet"
    : !isCreator
      ? "Only the token's creator can reclaim the pot"
      : v.plan.reclaimable
        ? "Returns the pot (and any token or LP residue) to your wallet"
        : "The pot cannot be reclaimed while Big Red is enabled on a live pool — fire it, or disable Big Red first";
  const notOfferedTitle = handedOver
    ? FEE_SHARING_BIG_RED_UNAVAILABLE_COPY
    : `Big Red isn't offered on a ${props.notOfferedLabel} launch`;

  const parseTopUp = (): bigint | null => {
    const n = Number(props.topUpInput);
    if (!Number.isFinite(n) || n <= 0) return null;
    const decimals = isQuote ? (v.quote?.decimals ?? 0) : 9;
    return BigInt(Math.round(n * 10 ** decimals));
  };
  const topUpAmount = parseTopUp();

  return (
    <div className={cn(CARD, "p-5")}>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <p data-panel-part="words" className="max-w-md text-[13px] leading-relaxed text-ink-400">
          {/* SCOPED TO SOLANA: this card renders the Solana vault, and the
              label is the Solana leg. Robinhood's card names its own. */}
          Routes your dev share of the <b className="text-ink-200">{CREATOR_FEE_LABEL} creator leg (Solana)</b> into a
          vault that buys back your token and adds two-sided liquidity through the Sigma DEX — both delivered
          to your wallet. The total trade fee never changes; Big Red only redirects your dev share.
        </p>
        <span
          className={cn(
            "rounded-lg px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider",
            v.state.enabled ? "bg-green-400/15 text-green-400" : "bg-ink-900 text-ink-500"
          )}
          title="BigRedState.enabled, read from the chain"
        >
          {v.state.enabled ? "Enabled on chain" : "Disabled on chain"}
        </span>
      </div>

      {handedOver ? (
        <div className="mt-4 flex items-start gap-2 rounded-xl border border-ink-700 bg-ink-900/50 p-3 text-[11px] leading-relaxed text-ink-400" role="status">
          <Info size={14} className="mt-0.5 shrink-0 text-ink-500" />
          <span>
            {FEE_SHARING_BIG_RED_UNAVAILABLE_COPY} Arming, the split and top-ups are off; a pot left from before can
            still be reclaimed.
          </span>
        </div>
      ) : null}

      {/* Split — the chain's buyback_bps; the slider is a draft until saved.
          Hidden once handed over: the field then holds a flag, not a share. */}
      <div className={cn("mt-5", handedOver && "hidden")}>
        <div className="mb-1.5 flex items-center justify-between text-[11px] text-ink-500">
          <span>
            Buyback ↔ liquidity split{" "}
            {notArmed
              ? splitChanged
                ? "(not armed · unsaved draft)"
                : "(not armed · default shown)"
              : splitChanged
                ? "(unsaved draft)"
                : "(on chain)"}
          </span>
          <span className="tabular-nums text-ink-400">
            {buyback}% / {lp}%
          </span>
        </div>
        <SplitBar buyback={buyback} lp={lp} />
        <input
          type="range"
          min={BIG_RED_BUYBACK_BPS_MIN / 100}
          max={BIG_RED_BUYBACK_BPS_MAX / 100}
          step={BIG_RED_BUYBACK_BPS_STEP / 100}
          value={Math.min(BIG_RED_BUYBACK_BPS_MAX / 100, Math.max(BIG_RED_BUYBACK_BPS_MIN / 100, buyback))}
          onChange={(e) => props.setSplitDraft(Number(e.target.value) * 100)}
          // Saving a split sends configure_big_red(enabled=true) — an arming,
          // so it is withheld exactly where Enable is.
          disabled={!isCreator || busy !== null || notOffered}
          aria-label="Buyback share"
          className="w-full accent-[#fb3b3b] disabled:opacity-40"
          title={isCreator ? "Drag, then Save split to write it on chain" : "Only the creator can change the split"}
        />
        <div className="mt-1.5 flex items-center justify-between gap-2 text-[11px] text-ink-400">
          <span>
            <span className="text-[#fb7185]">●</span> {buyback}% buyback → your wallet ·{" "}
            <span className="text-[#a78bfa]">●</span> {lp}% liquidity → your LP
          </span>
          {isCreator && splitChanged && !notOffered ? (
            <ActionButton
              icon={<Settings size={13} />}
              label={busy === "configure" ? "Saving…" : "Save split"}
              disabled={busy !== null || !splitInRange}
              title={
                !splitInRange
                  ? "The buyback share must stay between 1% and 100%"
                  : v.state.autoFired
                    ? "configure_big_red with this split; the automatic trigger has already fired (one-shot), so it is written as cleared — manual fires continue"
                    : "configure_big_red with this split (the trigger is unchanged)"
              }
              onClick={() => props.onConfigure(true, draftBps, configureTargetSol)}
              small
            />
          ) : null}
        </div>
      </div>

      {/* Trigger · pot · pool */}
      <div className="mt-5 grid gap-3 sm:grid-cols-3">
        <Stat
          label="Auto-fire trigger"
          value={
            targetSol > 0n
              ? `${fmtInMarketUnit(v.state.targetSol)} in the pool`
              : "Manual only"
          }
          sub={
            targetSol > 0n
              ? v.state.autoFired
                ? "Fired — one-shot, latched"
                : v.plan.thresholdMet
                  ? "Reached — anyone may crank"
                  : impliedCapUsd !== null
                    ? `≈ ${formatCompactUsd(impliedCapUsd)} cap at graduation-depth liquidity${
                        launch.bigRed.targetMcapUsd
                          ? ` · set from ${formatCompactUsd(launch.bigRed.targetMcapUsd)} at launch`
                          : ""
                      }`
                    : launch.bigRed.targetMcapUsd
                      ? `Set from a ${formatCompactUsd(launch.bigRed.targetMcapUsd)} cap at launch`
                      : "Armed"
              : undefined
          }
        />
        <Stat
          label={isQuote ? "Accrued pot (pair asset)" : "Accrued pot"}
          value={isQuote ? fmtUnits(v.pot.raw, v.quote?.decimals ?? 0) : usd.compact(potNative)}
          sub={
            isQuote
              ? "Paid in the market's pair asset"
              : `${fmtNative(potNative ?? 0, "SOL")} · one fire deploys ${fmtNative(fireableNative ?? 0, "SOL")}`
          }
        />
        <Stat
          label="DEX pool"
          value={v.pool ? (v.pool.graduated ? "Live" : "Seeded, not graduated") : "Not yet"}
          sub={
            v.pool
              ? `${fmtInMarketUnit(v.pool.solReserves)} reserves · ${v.pool.largeTier ? "LARGE" : "STANDARD"} tier`
              : "Big Red fires against the pool after graduation"
          }
        />
      </div>

      {/* Actions — real. */}
      <div data-panel-part="acts" className="mt-4 flex flex-wrap items-center gap-2">
        <ActionButton
          primary
          icon={<Flame size={15} />}
          label={busy === "fire" ? "Firing…" : autoArmed && canAuto ? "Fire (auto trigger met)" : "Fire now"}
          disabled={busy !== null || notOffered || !(canAuto || canManual)}
          title={notOffered ? notOfferedTitle : fireTitle}
          onClick={props.onFire}
        />
        <div className="inline-flex items-stretch overflow-hidden rounded-xl ring-1 ring-inset ring-white/5">
          <input
            type="number"
            min={0}
            step="any"
            inputMode="decimal"
            placeholder={isQuote ? "amount" : "SOL"}
            value={props.topUpInput}
            onChange={(e) => props.setTopUpInput(e.target.value)}
            disabled={busy !== null || notOffered || !walletAddress}
            aria-label={isQuote ? "Top-up amount in the pair asset" : "Top-up amount in SOL"}
            className="w-24 bg-ink-900/70 px-3 text-[13px] tabular-nums text-white placeholder:text-ink-600 focus:outline-none disabled:opacity-50"
          />
          <ActionButton
            icon={<Plus size={15} />}
            label={busy === "topup" ? "Sending…" : "Top up"}
            disabled={busy !== null || notOffered || !walletAddress || topUpAmount === null}
            title={
              notOffered
                ? notOfferedTitle
                : !walletAddress
                ? "Connect your Sigma wallet"
                : topUpAmount === null
                  ? "Enter an amount above zero"
                  : `top_up_big_red — anyone may refuel the pot; it fires on the next ${targetSol > 0n ? "trigger or manual press" : "manual press"}`
            }
            onClick={() => topUpAmount !== null && props.onTopUp(topUpAmount)}
            flush
          />
        </div>
        <ActionButton
          icon={<Lock size={15} />}
          label={busy === "reclaim" ? "Reclaiming…" : "Reclaim"}
          disabled={busy !== null || !isCreator || !v.plan.reclaimable}
          title={reclaimTitle}
          onClick={props.onReclaim}
        />
        {isCreator && !notOffered ? (
          <ActionButton
            icon={<Settings size={15} />}
            label={busy === "configure" ? "Saving…" : v.state.enabled ? "Disable Big Red" : "Enable Big Red"}
            disabled={busy !== null || enableBlocked}
            title={
              v.state.enabled
                ? v.state.autoFired
                  ? "configure_big_red(enabled=false): your dev share goes to your fee vault again (claim it from Your fee vaults); the pot becomes reclaimable. The automatic trigger has already fired (one-shot), so it is written as cleared"
                  : "configure_big_red(enabled=false): your dev share goes to your fee vault again (claim it from Your fee vaults); the pot becomes reclaimable"
                : enableBlocked
                  ? devShareIsZero
                    ? "This launch gives the dev 0 bps of the creator leg, so Big Red has nothing to redirect (the program refuses BigRedNothingToRedirect). The split was locked at creation"
                    : "This is a legacy Gold launch — its whole creator leg reflects to holders, so Big Red cannot be enabled on it (the program refuses GoldMarket). The destination was chosen at creation"
                  : v.state.autoFired
                  ? "configure_big_red(enabled=true) with the split shown; the automatic trigger has already fired (one-shot), so Big Red re-enables as manual only"
                  : "configure_big_red(enabled=true) with the split shown and the current trigger"
            }
            onClick={() =>
              props.onConfigure(
                !v.state.enabled,
                v.state.enabled ? chainBps : splitInRange ? draftBps : BIG_RED_BUYBACK_BPS_DEFAULT,
                configureTargetSol
              )
            }
          />
        ) : null}
      </div>

      {notice ? (
        <div
          className={cn(
            "mt-3 rounded-xl px-3 py-2 text-[12px]",
            notice.kind === "ok" ? "bg-green-400/10 text-green-300" : "bg-rose-500/10 text-rose-300"
          )}
          role="status"
        >
          {notice.text}
        </div>
      ) : null}

      {/* Guardrails — the program's, stated as the program applies them. */}
      <div data-panel-part="words" className="mt-4 flex items-start gap-2 rounded-xl border border-ink-700 bg-ink-900/50 p-3 text-[11px] leading-relaxed text-ink-400">
        <Info size={14} className="mt-0.5 shrink-0 text-ink-500" />
        <span>
          On-chain guardrails: each fire is capped at 0.5% of pool depth (the rest carries forward); auto-fire
          is one-shot and STANDARD-tier pools only (large pools fire manually); a manual fire needs a pot above
          the anti-spam floor. {v.mintInfo.hooked ? "This mint carries Sigma's transfer hook; the fire forwards its accounts for both the pool and the vault." : ""}
          {isQuote ? ` This market is paired to ${pairLabel}, so the pot, the trigger, the pool reserves and every top-up are in that asset.` : ""}
        </span>
      </div>
    </div>
  );
}

/* ── Robinhood ──────────────────────────────────────────────────────────── */

function RobinhoodBigRedCard(props: {
  launch: CreatorLaunchVM;
  usd: ReturnType<typeof useUsdDisplay>;
  read: EvmBigRedRead | null;
  loading: boolean;
  busy: BigRedBusy;
  notice: BigRedNotice;
  walletAddress: string | null;
  topUpInput: string;
  setTopUpInput: (v: string) => void;
  onFire: (vault: `0x${string}`, auto: boolean) => void;
  onSetPool: (vault: `0x${string}`, pool: `0x${string}`) => void;
  onTopUp: (vault: `0x${string}`, wei: bigint) => void;
  onPull: (vault: `0x${string}`) => void;
  onSweepPool: (vault: `0x${string}`) => void;
  onWithdraw: (vault: `0x${string}`, wei: bigint) => void;
  onWithdrawTokens: (vault: `0x${string}`, raw: bigint) => void;
  onRedeem: (vault: `0x${string}`, shares: bigint) => void;
}) {
  const { usd, read, loading, busy, notice, walletAddress } = props;
  if (!read && loading) {
    return <div className={cn(CARD, "p-5 text-[13px] text-ink-400")}>Reading the vault from Robinhood Chain…</div>;
  }
  if (!read) return <div className={cn(CARD, "p-5 text-[13px] text-ink-400")}>No chain read yet.</div>;
  if (!read.available) {
    return (
      <div className={cn(CARD, "p-5")}>
        <div className="text-[14px] font-bold text-white">
          {read.reason === "LAUNCHPAD_NOT_DEPLOYED" ? "Robinhood launchpad not deployed" : read.reason === "NO_VAULT" ? "No Big Red vault for this token" : "The chain did not answer"}
        </div>
        <p className="mt-1 max-w-md text-[13px] leading-relaxed text-ink-400">{read.detail}</p>
      </div>
    );
  }
  const v = read.view;
  const isCreator = !!walletAddress && walletAddress.toLowerCase() === v.creator.toLowerCase();
  const buyback = v.buybackBps / 100;
  const lp = 100 - buyback;
  const potEth = Number(v.balanceWei) / 1e18;
  const tokensHeld = Number(v.tokensHeldRaw) / 1e18;
  const tokensHeldLabel = `${tokensHeld.toLocaleString("en-US", { maximumFractionDigits: tokensHeld >= 1000 ? 0 : 4 })} $${props.launch.ticker}`;
  const accruedSub = [
    v.claimableWei > 0n ? `${fmtNative(Number(v.claimableWei) / 1e18, "ETH")} on the curve` : null,
    v.poolClaimableWei > 0n ? `${fmtNative(Number(v.poolClaimableWei) / 1e18, "ETH")} on the pool` : null,
  ].filter(Boolean);
  const parseTopUp = (): bigint | null => {
    const n = Number(props.topUpInput);
    if (!Number.isFinite(n) || n <= 0) return null;
    return BigInt(Math.round(n * 1e6)) * 10n ** 12n;
  };
  const topUpWei = parseTopUp();
  const fireTitle = !walletAddress
    ? "Connect your Sigma wallet"
    : !v.pool
      ? v.marketPool
        ? "Connect the pool first — the vault cannot fire until its creator points it at the pool"
        : "No pool yet — the vault fires against the AMM after graduation"
      : !isCreator
        ? "Only the token's creator can fire manually"
        : v.balanceWei === 0n
          ? v.claimableWei > 0n || v.poolClaimableWei > 0n
            ? "The vault holds nothing yet — pull or sweep the accrued fees into it first"
            : "The vault holds nothing to fire — pull accrued fees or top it up"
          : "fire(manual) — buys back and seeds liquidity at the vault's split; the one-shot automatic trigger stays armed";
  // The keeper's own call, from here as the fallback: permissionless, closes the
  // one-shot. Its OWN button, so the creator keeps manual firing whatever the
  // trigger says — one button deciding for them took the manual path away.
  const autoTitle = !walletAddress
    ? "Connect your Sigma wallet"
    : "fire(auto) — the trigger is met: anyone may send it, and it closes the one-shot. The keeper normally sends it; this is the fallback.";

  return (
    <div className={cn(CARD, "p-5")}>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <p data-panel-part="words" className="max-w-md text-[13px] leading-relaxed text-ink-400">
          Routes your <b className="text-ink-200">dev share of the creator leg (Robinhood)</b> into the SigmaBigRed
          vault, which buys back your token and seeds liquidity on the Sigma pool. The bought-back tokens
          and the LP shares stay in the vault until you withdraw them below. After graduation your dev share
          accrues on the pool — sweep it into the vault before firing. The total trade fee never changes; Big
          Red only redirects your dev share. The split is immutable on this chain: it was set at creation.
        </p>
        <span className="rounded-lg bg-green-400/15 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-green-400">
          Vault live
        </span>
      </div>
      <SplitBar buyback={buyback} lp={lp} />
      <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat
          label="Auto-fire trigger"
          value={v.autoTriggerMarketCapWei > 0n ? `${usd.compact(Number(v.autoTriggerMarketCapWei) / 1e18)} market cap` : "Manual only"}
          sub={
            v.autoTriggerMarketCapWei > 0n
              ? `${fmtNative(Number(v.autoTriggerMarketCapWei) / 1e18, "ETH")} on chain · ` +
                (v.autoFired
                ? "Fired — one-shot, latched"
                : v.canAutoFire
                  ? "Reached — the keeper fires it; anyone may"
                  : !v.pool
                    ? "Waits for the pool to be connected"
                    : "Armed")
              : undefined
          }
        />
        <Stat
          label="Vault balance"
          value={usd.compact(potEth)}
          sub={`${fmtNative(potEth, "ETH")} · ${accruedSub.length > 0 ? `${accruedSub.join(" + ")} accrued, not yet in the vault` : "all accrued fees in the vault"}`}
        />
        <Stat label="Bought back, held" value={tokensHeldLabel} sub={v.tokensHeldRaw > 0n ? "In the vault — withdraw to your wallet" : "Nothing bought back yet"} />
        <Stat
          label="Pool"
          value={v.pool ? "Connected" : v.marketPool ? "Not connected" : "Not yet"}
          sub={
            v.pool
              ? `${v.firings} firing(s) · LP shares ${v.poolShares.toString()}`
              : v.marketPool
                ? "Graduated — connect the pool so the vault can fire"
                : "The pool exists after graduation"
          }
        />
      </div>
      <div data-panel-part="acts" className="mt-4 flex flex-wrap items-center gap-2">
        <ActionButton
          primary
          icon={<Flame size={15} />}
          label={busy === "fire" ? "Firing…" : "Fire now"}
          disabled={busy !== null || !walletAddress || !v.pool || !isCreator || v.balanceWei === 0n}
          title={fireTitle}
          onClick={() => props.onFire(v.vault, false)}
        />
        {v.canAutoFire ? (
          <ActionButton
            icon={<Flame size={15} />}
            label={busy === "fire" ? "Firing…" : "Fire auto trigger"}
            disabled={busy !== null || !walletAddress}
            title={autoTitle}
            onClick={() => props.onFire(v.vault, true)}
          />
        ) : null}
        {!v.pool && v.marketPool ? (
          <ActionButton
            icon={<Droplets size={15} />}
            label={busy === "setpool" ? "Connecting…" : "Connect pool"}
            disabled={busy !== null || !isCreator}
            title={
              !isCreator
                ? "Only the token's creator can connect the vault to its pool"
                : "setPool — one-shot: points the vault at the pool graduation seeded, so it can fire"
            }
            onClick={() => props.onSetPool(v.vault, v.marketPool!)}
          />
        ) : null}
        <div className="inline-flex items-stretch overflow-hidden rounded-xl ring-1 ring-inset ring-white/5">
          <input
            type="number"
            min={0}
            step="any"
            inputMode="decimal"
            placeholder="ETH"
            value={props.topUpInput}
            onChange={(e) => props.setTopUpInput(e.target.value)}
            disabled={busy !== null || !walletAddress}
            aria-label="Top-up amount in ETH"
            className="w-24 bg-ink-900/70 px-3 text-[13px] tabular-nums text-white placeholder:text-ink-600 focus:outline-none disabled:opacity-50"
          />
          <ActionButton
            icon={<Plus size={15} />}
            label={busy === "topup" ? "Sending…" : "Top up"}
            disabled={busy !== null || !walletAddress || topUpWei === null}
            title={!walletAddress ? "Connect your Sigma wallet" : topUpWei === null ? "Enter an amount above zero" : "Sends ETH to the vault's receive()"}
            onClick={() => topUpWei !== null && props.onTopUp(v.vault, topUpWei)}
            flush
          />
        </div>
        <ActionButton
          icon={<Repeat2 size={15} />}
          label={busy === "pull" ? "Pulling…" : "Pull fees"}
          disabled={busy !== null || !walletAddress || v.claimableWei === 0n}
          title={v.claimableWei === 0n ? "Nothing accrued on the curve for the vault right now" : "pull() — permissionless: moves the vault's accrued dev share from the curve into the vault"}
          onClick={() => props.onPull(v.vault)}
        />
        {v.poolClaimableWei > 0n ? (
          <ActionButton
            icon={<Repeat2 size={15} />}
            label={busy === "sweep" ? "Sweeping…" : "Sweep pool fees"}
            disabled={busy !== null || !walletAddress || !v.pool}
            title={
              !v.pool
                ? "Connect the pool first — the vault sweeps only the pool it is pointed at"
                : "claimFromPool() — permissionless: moves the dev share the pool credited to the vault into the vault"
            }
            onClick={() => props.onSweepPool(v.vault)}
          />
        ) : null}
        <ActionButton
          icon={<Lock size={15} />}
          label={busy === "withdraw" ? "Withdrawing…" : "Reclaim"}
          disabled={busy !== null || !isCreator || v.balanceWei === 0n}
          title={!isCreator ? "Only the token's creator can withdraw the vault" : v.balanceWei === 0n ? "The vault is empty" : "withdrawQuote(balance) — returns the vault's ETH to your wallet"}
          onClick={() => props.onWithdraw(v.vault, v.balanceWei)}
        />
        {v.poolShares > 0n ? (
          <ActionButton
            icon={<Droplets size={15} />}
            label={busy === "redeem" ? "Redeeming…" : "Redeem LP"}
            disabled={busy !== null || !isCreator}
            title={!isCreator ? "Only the token's creator can redeem the vault's LP" : "removeLiquidityToCreator — redeems the LP the fires bought and sends both sides to your wallet"}
            onClick={() => props.onRedeem(v.vault, v.poolShares)}
          />
        ) : null}
        {v.tokensHeldRaw > 0n ? (
          <ActionButton
            icon={<Coins size={15} />}
            label={busy === "withdrawtokens" ? "Withdrawing…" : "Withdraw tokens"}
            disabled={busy !== null || !isCreator}
            title={
              !isCreator
                ? "Only the token's creator can withdraw the vault's tokens"
                : `withdrawTokens(${tokensHeldLabel}) — sends the bought-back tokens to your wallet`
            }
            onClick={() => props.onWithdrawTokens(v.vault, v.tokensHeldRaw)}
          />
        ) : null}
      </div>
      {notice ? (
        <div className={cn("mt-3 rounded-xl px-3 py-2 text-[12px]", notice.kind === "ok" ? "bg-green-400/10 text-green-300" : "bg-rose-500/10 text-rose-300")} role="status">
          {notice.text}
        </div>
      ) : null}
      <div data-panel-part="words" className="mt-4 flex items-start gap-2 rounded-xl border border-ink-700 bg-ink-900/50 p-3 text-[11px] leading-relaxed text-ink-400">
        <Info size={14} className="mt-0.5 shrink-0 text-ink-500" />
        <span>
          On-chain guardrails: each fire is capped at 0.5% of pool depth; auto-fire is one-shot; the split is
          immutable. Robinhood Chain actions sign from your embedded Sigma wallet.
        </span>
      </div>
    </div>
  );
}

/* ── Shared bits for the Big Red cards ──────────────────────────────────── */

function SplitBar({ buyback, lp }: { buyback: number; lp: number }) {
  return (
    <div className="mt-5 mb-2 flex h-2.5 overflow-hidden rounded-md bg-ink-900">
      <div style={{ width: `${buyback}%`, background: "#fb3b3b" }} />
      <div style={{ width: `${lp}%`, background: "#a78bfa" }} />
    </div>
  );
}

function Stat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div data-panel-part="stat" className="rounded-xl bg-ink-900/70 p-3">
      <div className="text-[11px] text-ink-500">{label}</div>
      <div className="mt-0.5 text-[14px] font-bold tabular-nums text-white">{value}</div>
      {sub ? <div className="mt-0.5 text-[11px] text-ink-500">{sub}</div> : null}
    </div>
  );
}

function ActionButton({
  label,
  icon,
  primary,
  disabled,
  title,
  onClick,
  small,
  flush,
}: {
  label: string;
  icon: React.ReactNode;
  primary?: boolean;
  disabled?: boolean;
  /** The honest reason when disabled; what the click does when enabled. */
  title: string;
  onClick?: () => void;
  small?: boolean;
  /** Inside an input group: no own rounding. */
  flush?: boolean;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      title={title}
      onClick={onClick}
      className={cn(
        "inline-flex items-center gap-1.5 text-[13px] font-bold transition-colors disabled:cursor-not-allowed disabled:opacity-60",
        flush ? "rounded-none px-3 py-2" : small ? "rounded-lg px-2.5 py-1 text-[11px]" : "rounded-xl px-4 py-2",
        primary
          ? "bg-[#fb3b3b] text-white hover:bg-[#ff5252] disabled:hover:bg-[#fb3b3b]"
          : "bg-ink-900/70 text-ink-300 ring-1 ring-inset ring-white/5 hover:bg-ink-700 hover:text-white disabled:hover:bg-ink-900/70"
      )}
    >
      {icon}
      {label}
    </button>
  );
}

/* ── Big Red contracts card ───────────────────────────────────────────────
 * The on-chain programs behind the button. The Solana ids are REAL — read
 * from NEXT_PUBLIC_SIGMA_PROGRAM_ID / _DEX_PROGRAM_ID, the same env the trade
 * paths sign against. Big Red is no separate program: Phase C merged it into
 * sigma-launchpad (configure / top_up / execute / reclaim live at the
 * launchpad id), so its row IS the launchpad's. Robinhood's vault contract
 * (SigmaBigRed) is deployed by the launchpad's factory at createLaunch; until
 * the EVM launchpad address is set, that row says so. */

const EXPLORER_CLUSTER = "?cluster=devnet";

function shortId(id: string): string {
  return id.length <= 12 ? id : `${id.slice(0, 4)}…${id.slice(-4)}`;
}

function ContractRow({
  name,
  note,
  id,
  href,
  pending,
}: {
  name: string;
  note: string;
  /** Program / contract id, or null for a not-yet-deployed one (renders the
   *  `pending` label instead of an explorer link). */
  id: string | null;
  href?: (id: string) => string;
  pending?: string;
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3">
      <div className="min-w-0 flex-1">
        <div className="text-[13px] font-bold text-white">{name}</div>
        <div className="text-[11px] text-ink-500">{note}</div>
      </div>
      {id ? (
        <a
          href={href ? href(id) : `https://explorer.solana.com/address/${id}${EXPLORER_CLUSTER}`}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 font-mono text-[11px] font-semibold tabular-nums text-ink-300 transition-colors hover:bg-ink-700 hover:text-white"
          title={id}
        >
          {shortId(id)}
          <ExternalLink size={11} className="shrink-0" />
        </a>
      ) : (
        <span className="rounded-lg border border-amber-400/35 px-2 py-0.5 text-[10px] font-bold text-amber-400">
          {pending ?? "Deploy pending"}
        </span>
      )}
    </div>
  );
}

export function BigRedContractsCard({ chain }: { chain: CreatorLaunchVM["chain"] }) {
  const launchpadId = process.env.NEXT_PUBLIC_SIGMA_PROGRAM_ID || null;
  const dexId = process.env.NEXT_PUBLIC_SIGMA_DEX_PROGRAM_ID || null;
  const evmLaunchpad = launchpadAddress();
  return (
    <div data-panel-part="contracts" className={cn(CARD, "space-y-0.5 overflow-hidden p-1.5")}>
      <div data-panel-part="title" className="flex items-center gap-2 px-4 py-3">
        <FileCode2 size={15} className="text-ink-400" />
        <span className="text-[13px] font-bold text-white">Contracts</span>
        <span className="ml-auto text-[10px] font-bold uppercase tracking-wider text-ink-500">
          {chain === "robinhood" ? "Robinhood Chain" : "Devnet"}
        </span>
      </div>
      {chain === "robinhood" ? (
        <ContractRow
          name="Sigma launchpad (SigmaBondingCurve)"
          note="Bonding curve + creator fees; deploys each launch's SigmaBigRed vault through its factory"
          id={evmLaunchpad}
          // The registry's explorer for the ACTIVE network (testnet on beta),
          // never a hardcoded host.
          href={(id) => `${CHAINS.robinhood.explorerTxUrl.replace(/\/tx\/$/, "")}/address/${id}`}
          pending="Not deployed — NEXT_PUBLIC_SIGMA_LAUNCHPAD_EVM unset"
        />
      ) : (
        <>
          <ContractRow
            name="Sigma launchpad program"
            // SCOPED, like the card above it: this row lists the SOLANA id,
            // so CREATOR_FEE_LABEL (the Solana leg) is the right number here.
            note={`Bonding curve + creator fees — Big Red's source is the dev share of the ${CREATOR_FEE_LABEL} Solana creator leg; configure / top_up / execute / reclaim_big_red live here`}
            id={launchpadId}
          />
          <ContractRow
            name="Sigma DEX (AMM) program"
            note="Post-graduation pools — the fire's buyback and two-sided liquidity run through it"
            id={dexId}
          />
        </>
      )}
    </div>
  );
}

/* ── Liquidity panel (phase-driven) ────────────────────────────────── */

export function LiquidityPanel({
  launch,
  preview,
}: {
  launch: CreatorLaunchVM;
  /** True when pool / curve figures are demo rather than real. */
  preview?: boolean;
}) {
  // (No useUsdDisplay here: this component renders no converted figure. The
  // binding that used to sit on this line was unused — the only `usd.` in its
  // body is inside the comment below explaining why the raise is NOT printed.)
  // The tier the pool TRADES at, read from the chain (reserves, not the row):
  // the creator-fee sentence and the "Fee tier" stat below follow it. And the
  // handover: once the creator fees are handed over, the creator swap fee is
  // paid to the fee sharing list, not to the creator reading this tab.
  const tier = useLaunchFeeTier(preview ? null : launch.mint, launch.chain);
  const handedOver = useHandedOver(launch.chain === "solana" && !preview ? launch.mint : null);
  if (launch.phase !== "graduated") {
    // Pre-graduation: no AMM pool yet — show curve progress.
    // NULL is "not measured", not zero. A bar pinned at 0% for a market that
    // has actually raised money is the same confident-wrong-number the rest of
    // this file fails closed on.
    const pct = launch.graduationPct;
    return (
      <div className={cn(CARD, "p-5")}>
        <div className="flex items-center gap-2 text-[15px] font-bold text-white">
          <Droplets size={18} className="text-violet-300" /> Bonding curve · ${launch.ticker}
          {preview ? <span className="ml-auto"><DemoChip /></span> : null}
        </div>
        <p className="mt-1.5 text-[13px] text-ink-400">
          AMM liquidity unlocks at graduation. Until then this token trades on its
          bonding curve.
        </p>
        <div className="mt-4">
          <div className="mb-1.5 flex items-center justify-between text-[12px]">
            <span className="text-ink-400">Progress to graduation</span>
            <span className="font-bold tabular-nums text-white">{pct === null ? "—" : `${Math.round(pct)}%`}</span>
          </div>
          <div className="h-2.5 overflow-hidden rounded-full bg-ink-900">
            <div className="h-full rounded-full bg-green-400" style={{ width: `${pct ?? 0}%` }} />
          </div>
          <div className="mt-1.5 text-[11px] text-ink-500">
            {/* The native pair that used to be here was rendered through the USD
                formatter — usd.compact(85) prints "$85" for eighty-five SOL —
                and the target was Solana's on every chain. The percent above is
                unitless and chain-correct; naming the chain's own point is the
                honest way to say what it is a percent OF, and it puts no raw
                native amount on the surface. */}
            to graduation on {launch.chain === "robinhood" ? "Robinhood" : "Solana"}
          </div>
        </div>
      </div>
    );
  }

  const pool = launch.pool;
  // The chain's tier when it has answered with a pool tier; else the indexed
  // pool's; else unknown. Never a dash while the chain has said which.
  const feeTierName = tier.stage === "dex" && launch.chain === "solana" ? (tier.id === "dex_large" ? "LARGE" : "STANDARD") : pool ? pool.feeTier : null;
  return (
    <div className="space-y-4">
      {preview ? (
        <div className="flex justify-end">
          <DemoChip />
        </div>
      ) : null}
      <div className="grid gap-2.5 sm:grid-cols-3">
        <MiniStat label="Pool TVL" value={pool ? formatCompactUsd(pool.tvlUsd) : "—"} />
        <MiniStat
          label="Fee tier"
          value={feeTierName ?? "—"}
          valueClass={feeTierName ? "text-green-400" : "text-ink-400"}
        />
        <MiniStat
          label="Your LP position"
          value={pool && pool.myLpUsd > 0 ? formatUsd(pool.myLpUsd) : "None"}
        />
      </div>
      <div className={cn(CARD, "p-5")}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="text-[14px] font-bold text-white">Manage liquidity · ${launch.ticker}</div>
            <div className="mt-0.5 text-[12px] text-ink-400">
              Add or withdraw your own LP. Two-sided liquidity.
            </div>
          </div>
          <div className="flex gap-2">
            <Link
              href="/launchpad"
              className="inline-flex items-center gap-1.5 rounded-xl bg-green-400 px-4 py-2 text-[13px] font-bold text-green-950 transition-transform duration-150 will-change-transform hover:-translate-y-px active:scale-[0.97]"
            >
              <Plus size={15} /> Add
            </Link>
            <Link
              href="/launchpad"
              className="inline-flex items-center gap-1.5 rounded-xl bg-ink-700 px-4 py-2 text-[13px] font-bold text-white transition-transform duration-150 will-change-transform hover:-translate-y-px active:scale-[0.97]"
            >
              Remove
            </Link>
          </div>
        </div>
        <div className="mt-4 flex items-start gap-2 rounded-xl border border-ink-700 bg-ink-900/50 p-3 text-[11px] leading-relaxed text-ink-400">
          <Lock size={14} className="mt-0.5 shrink-0 text-ink-500" />
          {handedOver ? (
            <span>
              The initial graduation liquidity is permanently locked and can&apos;t be withdrawn. The{" "}
              {tierCreatorFeeLabel(tier)} creator swap fee on it is paid to the fee sharing list, not to you. Only LP
              you add yourself is withdrawable.
            </span>
          ) : (
            <span>
              The initial graduation liquidity is permanently locked — you earn the{" "}
              {tierCreatorFeeLabel(tier)} creator swap fee on it but can&apos;t withdraw it. Only LP
              you add yourself (or via Big Red) is withdrawable.
            </span>
          )}
        </div>
      </div>
    </div>
  );
}

function MiniStat({
  label,
  value,
  valueClass,
}: {
  label: string;
  value: string;
  valueClass?: string;
}) {
  return (
    <div data-panel-part="stat" className="rounded-2xl bg-ink-900/60 p-3.5">
      <div className="text-[11px] text-ink-500">{label}</div>
      <div className={cn("mt-1 text-[18px] font-extrabold tabular-nums", valueClass ?? "text-white")}>
        {value}
      </div>
    </div>
  );
}

/* ── Earnings panel ────────────────────────────────────────────────── */

export function EarningsPanel({
  data,
  creatorSubsDemo,
}: {
  data: DashboardData;
  /** Dev previews only — freezes the creator-subs card on canned data. */
  creatorSubsDemo?: CreatorSubsState;
}) {
  const e = data.earnings;
  // Which chain's fee labels the note below may quote. This panel aggregates
  // EVERY launch, so there is no single chain in scope, and the bare
  // CREATOR_FEE_LABEL is the Solana leg — quoting it at a creator whose launches
  // are on Robinhood is the conflation fees.ts warns about. One chain across
  // all launches → that chain's labels; mixed or none → words, no rate.
  const first = data.launches[0];
  const chain = first && data.launches.every((l) => l.chain === first.chain) ? first.chain : null;
  const creatorLeg = chain
    ? `the ${creatorFeeLabelFor(chain)} creator leg of the ${tradeFeeLabelFor(chain)} total`
    : "your creator leg of the total fee";
  return (
    <section>
      {/* ⚠️ THE TOTAL USED TO BE THE LAST THING IN THIS SECTION — a 22px
          figure in a thin row BELOW the three legs, under a header, at the
          bottom of a tab. The number a creator opens this page for was the
          quietest thing on it. EarningsHero inverts that: total first and
          largest, legs beneath it, and the Preview marker scaled up to match
          so the prominence does not outrun the provenance. */}
      <EarningsHero earnings={e} dexFeeLabel={DEX_CREATOR_FEE_LABEL} />
      {/* THE LAST PLACE THE OLD FEE MODEL SURVIVED, ONE MORE TIME. This note was
          written against the program that routed the whole fee to the treasury
          in one transfer, and it kept saying so for three months after
          split_trade_fee (sigma-launchpad lib.rs, 2026-09-06) made the split
          real: the creator leg leaves on every curve buy and sell — to the
          creator (Solana pushes it to the wallet; the Robinhood curve credits
          `claimable[creator]` for the creator to pull), to the Big Red vault or
          the Gold vault when that destination was chosen, to nobody in Gold's
          hour — while the LP and Sigma legs ride on the Market PDA /
          `*FeeReserve` until graduation. Big Red is a REDIRECT of the creator's
          own leg, not how curve income is "realized". Labels only, never a
          typed rate: verify-usd-surfaces §8a reads this file. */}
      <div className="mt-3 flex items-start gap-2 rounded-xl border border-ink-700 bg-ink-900/50 p-3 text-[11px] leading-relaxed text-ink-400">
        <Info size={14} className="mt-0.5 shrink-0 text-ink-500" />
        <span>
          Bonding-curve trades pay {creatorLeg} on every buy and sell, divided by the split
          you locked at creation: the team share to your team wallet, the holders share to the
          Gold vault (waived during the Gold hour — traders keep it, while the team wallet and
          you are still paid), and your dev share to you (straight to your wallet on Solana,
          claimable from the curve on Robinhood) or to your Big Red vault when it is armed. The
          liquidity and Sigma legs are held on the curve until graduation, not paid out per
          trade. Curve creator fees aren&apos;t counted above yet: like DEX creator fees they
          settle per trade and are never ledgered, which is why the DEX figure is estimated
          from volume, not a ledger.
        </span>
      </div>

      <RobinhoodPayoutsCard launches={data.launches.filter((l) => l.chain === "robinhood")} />

      {/* ── Creator revenue (round 31): recurring subscription income —
          the REAL settings card (GET/PUT /api/creator-subs/settings)
          reused verbatim, with its 93%-net split spelled out beside it. */}
      <div className="mt-8">
        <SectionHeader title="Creator revenue" />
        <div className="grid gap-3 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
          <CreatorSubsCard demo={creatorSubsDemo} />
          <div className={cn(CARD, "p-4")}>
            <div className="text-[13px] font-bold text-white">Revenue split</div>
            <dl className="mt-2.5 space-y-2 text-[12px]">
              <div className="flex items-center justify-between">
                <dt className="text-ink-400">You keep</dt>
                <dd className="font-extrabold tabular-nums text-green-400">93%</dd>
              </div>
              <div className="flex items-center justify-between">
                <dt className="text-ink-400">Platform fee</dt>
                <dd className="font-bold tabular-nums text-ink-300">7%</dd>
              </div>
              <div className="flex items-center justify-between">
                <dt className="text-ink-400">Settlement</dt>
                <dd className="font-bold text-ink-300">USDC · on-chain, per payment</dd>
              </div>
            </dl>
            <p className="mt-3 text-[11px] leading-relaxed text-ink-500">
              Subscriber payments settle straight to your Sigma Wallet — no
              payout schedule, no minimum. Price changes never touch existing
              subscribers.
            </p>
          </div>
        </div>
      </div>
    </section>
  );
}

/* ── Robinhood payouts ─────────────────────────────────────────────────
 * The EVM venues never push a fee share: the curve and each graduated pool
 * credit `claimable[...]` and wait for the owner to call claim(). This card
 * reads those balances for the creator's embedded wallet and withdraws them —
 * the curve once (one balance across every market: your dev share on each
 * launch without Big Red, plus any launch naming you as its team wallet), and
 * each graduated launch's pool on its own. A Big Red launch's dev share is the
 * VAULT's, not yours — it is on the Big Red tab. */

function fmtQuote(raw: bigint, quote: `0x${string}`): string {
  if (quote.toLowerCase() === "0x0000000000000000000000000000000000000000") return fmtNative(Number(raw) / 1e18, "ETH");
  const asset = quoteAssetsFor("robinhood").find((a) => a.address === quote.toLowerCase());
  return asset ? `${fmtUnits(raw.toString(), asset.decimals)} ${asset.symbol}` : `${raw.toString()} (raw quote units)`;
}

function RobinhoodPayoutsCard({ launches }: { launches: CreatorLaunchVM[] }) {
  const claims = useEvmClaims();
  const { walletAddress, readCurveClaimable, readPoolClaimable, claimCurve, claimPool } = claims;
  const [curveWei, setCurveWei] = useState<bigint | null>(null);
  const [pools, setPools] = useState<Array<{ launch: CreatorLaunchVM; bal: EvmPoolBalance }>>([]);
  const [readError, setReadError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ kind: "ok" | "err"; text: string } | null>(null);
  const mintsKey = launches.map((l) => l.mint).join(",");

  const refresh = useCallback(async () => {
    if (!walletAddress || !claims.available) return;
    try {
      setCurveWei(await readCurveClaimable(walletAddress));
      const evmLaunches = launches.filter((l) => /^0x[0-9a-fA-F]{40}$/.test(l.mint));
      const reads = await Promise.all(
        evmLaunches.map(async (l) => {
          try {
            const bal = await readPoolClaimable(l.mint as `0x${string}`, walletAddress);
            return bal ? { launch: l, bal } : null;
          } catch {
            return null;
          }
        })
      );
      setPools(reads.filter((r): r is { launch: CreatorLaunchVM; bal: EvmPoolBalance } => r !== null));
      setReadError(null);
    } catch (e) {
      setReadError(e instanceof Error ? e.message : String(e));
    }
    // `launches` is keyed by its mints: a new array with the same tokens must
    // not re-read the chain.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [walletAddress, claims.available, readCurveClaimable, readPoolClaimable, mintsKey]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const run = async (key: string, fn: () => Promise<{ txHash: string }>, done: string) => {
    setBusy(key);
    setNotice(null);
    try {
      const r = await fn();
      setNotice({ kind: "ok", text: `${done} · ${r.txHash.slice(0, 10)}…` });
      await refresh();
    } catch (e) {
      setNotice({ kind: "err", text: describeActionError(e) });
    } finally {
      setBusy(null);
    }
  };

  // Nothing to say to a creator with no Robinhood launch and no curve balance.
  if (launches.length === 0 && (curveWei === null || curveWei === 0n)) return null;

  return (
    <div className={cn(CARD, "mt-3 p-4")}>
      <div className="flex flex-wrap items-center gap-2">
        <Coins size={15} className="text-ink-400" />
        <span className="text-[13px] font-bold text-white">Robinhood payouts</span>
        <span className="ml-auto text-[10px] font-bold uppercase tracking-wider text-ink-500">Claimable on chain</span>
      </div>
      {!claims.available ? (
        <p className="mt-2 text-[12px] leading-relaxed text-ink-400">
          {claims.unavailableReason ?? "The Robinhood launchpad is not deployed in this environment."}
        </p>
      ) : !walletAddress ? (
        <p className="mt-2 text-[12px] leading-relaxed text-ink-400">
          Your Sigma Robinhood wallet isn&apos;t connected yet — balances are credited to the wallet that created the launch.
        </p>
      ) : readError ? (
        <p className="mt-2 text-[12px] leading-relaxed text-ink-400">Couldn&apos;t read your balances right now ({readError}).</p>
      ) : (
        <div className="mt-3 space-y-2">
          <div className="flex flex-wrap items-center gap-3 rounded-xl bg-ink-900/70 p-3">
            <div className="min-w-0 flex-1">
              <div className="text-[11px] text-ink-500">Bonding curve · every launch, dev and team shares</div>
              <div className="mt-0.5 text-[14px] font-bold tabular-nums text-white">
                {curveWei === null ? "Reading…" : fmtNative(Number(curveWei) / 1e18, "ETH")}
              </div>
            </div>
            <ActionButton
              icon={<Coins size={15} />}
              label={busy === "curve" ? "Claiming…" : "Claim"}
              disabled={busy !== null || !curveWei}
              title={!curveWei ? "Nothing accrued on the curve for your wallet" : "claim() — sends your whole curve balance to your wallet"}
              onClick={() => void run("curve", claimCurve, "Curve fees claimed to your wallet")}
            />
          </div>
          {pools.map(({ launch, bal }) => (
            <div key={launch.mint} className="flex flex-wrap items-center gap-3 rounded-xl bg-ink-900/70 p-3">
              <div className="min-w-0 flex-1">
                <div className="text-[11px] text-ink-500">${launch.ticker} pool · after graduation</div>
                <div className="mt-0.5 text-[14px] font-bold tabular-nums text-white">{fmtQuote(bal.claimableRaw, bal.quote)}</div>
              </div>
              <ActionButton
                icon={<Coins size={15} />}
                label={busy === bal.pool ? "Claiming…" : "Claim"}
                disabled={busy !== null || bal.claimableRaw === 0n}
                title={bal.claimableRaw === 0n ? "Nothing accrued on this pool for your wallet" : "claim() on the pool — sends your balance to your wallet"}
                onClick={() => void run(bal.pool, () => claimPool(bal.pool), `$${launch.ticker} pool fees claimed to your wallet`)}
              />
            </div>
          ))}
        </div>
      )}
      {notice ? (
        <div className={cn("mt-3 rounded-xl px-3 py-2 text-[12px]", notice.kind === "ok" ? "bg-green-400/10 text-green-300" : "bg-rose-500/10 text-rose-300")} role="status">
          {notice.text}
        </div>
      ) : null}
    </div>
  );
}

/* ── Tools panel ───────────────────────────────────────────────────── */
// No Callouts tile (founder 2026-12-07): "Remove Create Callout — callouts
// are retired, everything is a thesis market now." Coin wording became token
// the same day ("Rename Create Coin to Create Token … Apply this globally").

const TOOLS: {
  icon: typeof Radio;
  rgb: string;
  title: string;
  desc: string;
  href: string;
}[] = [
  { icon: Radio, rgb: "251,113,133", title: "Go live", desc: "Start a stream or Space, accept Super Chats", href: "/streams/new" },
  { icon: TrendingUp, rgb: "74,222,128", title: "Thesis markets", desc: "Create and resolve markets on your token", href: "/prediction-markets" },
  { icon: Users, rgb: "167,139,250", title: "Organization", desc: "Manage your org profile and badge", href: "/orgs" },
  { icon: Plus, rgb: "74,222,128", title: "Launch a token", desc: PRESALES_SURFACED ? "Create a new token or pre-sale" : "Create a new token", href: PRESALES_SURFACED ? "/launchpad?create=presale" : "/launchpad?create=coin" },
];

export function ToolsPanel() {
  return (
    <section>
      <SectionHeader title="Creator tools" />
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {TOOLS.map((t) => {
          const Icon = t.icon;
          return (
            <Link
              key={t.title}
              href={t.href}
              className={cn(
                CARD,
                "group flex items-start gap-3 p-4 transition-transform duration-150 ease-out will-change-transform hover:-translate-y-0.5"
              )}
            >
              <span
                className="grid h-9 w-9 shrink-0 place-items-center rounded-xl"
                style={{ background: `rgba(${t.rgb},0.14)`, color: `rgb(${t.rgb})` }}
              >
                <Icon size={18} />
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1 text-[14px] font-bold text-white">
                  {t.title}
                  <ArrowRight
                    size={14}
                    className="text-ink-500 transition-transform group-hover:translate-x-0.5"
                  />
                </div>
                <div className="mt-0.5 text-[12px] leading-snug text-ink-400">{t.desc}</div>
              </div>
            </Link>
          );
        })}
      </div>
    </section>
  );
}

/* ── Composite panels ──────────────────────────────────────────────── */

export function OverviewPanel({
  data,
  onTab,
  onManage,
}: {
  data: DashboardData;
  onTab: (t: DashboardTab) => void;
  onManage: (mint: string) => void;
}) {
  // Headline Big Red highlight = the first launch that has it enabled, else the
  // first graduated (eligible) launch, else the first launch.
  const highlight =
    data.launches.find((l) => l.bigRed.enabled) ??
    data.launches.find((l) => l.phase === "graduated") ??
    data.launches[0];

  return (
    <div className="space-y-4">
      {/* Profit first. This sat at the very bottom of the page behind a tab;
          the founder's note is that it is the number people care about most,
          so it opens the overview. */}
      <EarningsHero earnings={data.earnings} dexFeeLabel={DEX_CREATOR_FEE_LABEL} />

      <section>
        <SectionHeader
          title="My launches"
          demo={data.demo}
          action={
            <button
              type="button"
              onClick={() => onTab("tokens")}
              className="inline-flex items-center gap-1 text-[13px] font-semibold text-green-400 hover:text-green-300"
            >
              Manage all <ArrowRight size={14} />
            </button>
          }
        />
        {data.launches.length > 0 ? (
          <LaunchesTable launches={data.launches} onManage={onManage} />
        ) : (
          <EmptyState
            icon={<Coins size={22} />}
            title="No launches yet"
            body="Launch your first token to start managing it here."
            cta={
              <Link
                href="/launchpad"
                className="inline-flex items-center gap-1.5 rounded-xl bg-green-400 px-4 py-2 text-[13px] font-bold text-green-950"
              >
                <Plus size={15} /> Create token
              </Link>
            }
          />
        )}
      </section>

      {highlight ? (
        <section>
          <SectionHeader
            title="Big Red Button"
            action={
              <button
                type="button"
                onClick={() => onTab("bigred")}
                className="inline-flex items-center gap-1 text-[13px] font-semibold text-green-400 hover:text-green-300"
              >
                Open settings <ArrowRight size={14} />
              </button>
            }
          />
          {/* ⚠️ A SUMMARY, NOT A SECOND BUTTON. This used to mount the whole
              BigRedPanel inline, so the Overview carried a fully interactive
              Big Red for a token picked by a heuristic (first enabled, else
              first graduated, else first) while the Big Red TAB carried
              another one for the token the creator actually selected. Two
              live buttons, two different tokens, one page — exactly the
              wrong-button risk the founder named. The single interactive
              button now lives in the tab; this is a read-only card that
              selects the token and goes there. */}
          <BigRedSummaryCard
            launch={highlight}
            preview={data.demo}
            onOpen={() => onManage(highlight.mint)}
          />
        </section>
      ) : null}
    </div>
  );
}

export function TokensPanel({
  data,
  onManage,
}: {
  data: DashboardData;
  onManage: (mint: string) => void;
}) {
  return (
    <section>
      <SectionHeader
        title="My launches"
        demo={data.demo}
        action={
          <span className="text-sm font-semibold text-ink-400">
            {data.launches.length} tokens
          </span>
        }
      />
      {data.launches.length > 0 ? (
        <>
          <LaunchesTable launches={data.launches} onManage={onManage} showFeatures />
          {/* Zero Capital: the composer's card says "claim it from your
              dashboard when it unlocks" — THIS is where. One card per launch
              that carries a grant, reading the grant row and the market off
              chain so the button states Locked / Claimable / Claimed before
              any prompt. */}
          {data.launches
            .filter((l) => Boolean(l.features.zeroCapGrant))
            .map((l) => (
              <ZeroCapGrantCard key={l.mint} launch={l} preview={data.demo} />
            ))}
        </>
      ) : (
        <EmptyState
          icon={<Coins size={22} />}
          title="No launches yet"
          body="Launch your first token to start managing it here."
        />
      )}
    </section>
  );
}

/** Per-token panel wrapper with the token selector (used by Liquidity + Big Red). */
export function PerTokenPanel({
  data,
  selected,
  onSelect,
  render,
}: {
  data: DashboardData;
  selected: string;
  onSelect: (mint: string) => void;
  render: (launch: CreatorLaunchVM) => React.ReactNode;
}) {
  const launch = useMemo(
    () => data.launches.find((l) => l.mint === selected) ?? data.launches[0],
    [data.launches, selected]
  );
  if (!launch) {
    return (
      <EmptyState
        icon={<Sparkles size={22} />}
        title="No launches yet"
        body="This panel manages a token you've launched."
      />
    );
  }
  return (
    <div>
      {data.launches.length > 1 ? (
        <TokenSelector launches={data.launches} selected={launch.mint} onSelect={onSelect} />
      ) : null}
      {/* key on the mint so a panel with local state (BigRedPanel toggle/slider)
          remounts and re-seeds from the newly selected token's intent. */}
      <div key={launch.mint}>{render(launch)}</div>
    </div>
  );
}

/* ── Membership panel (round 31) ───────────────────────────────────
 * The wallet popover's Membership tab, re-homed as a full dashboard
 * section (the popover button was removed in round 31). The inner
 * component is REAL — it reads GET /api/me/subscriptions and performs
 * the same cancel / renew / team-management actions as before. It was
 * designed at wallet-panel width, so it sits in a constrained card
 * beside an explainer column rather than stretching edge-to-edge. */

export function MembershipPanel({
  membershipDemo,
}: {
  /** Dev previews only — freezes the tab on canned data (no fetch). */
  membershipDemo?: MembershipDemo;
}) {
  return (
    <section>
      <SectionHeader title="Membership" />
      <div className="grid items-start gap-3 lg:grid-cols-[minmax(0,420px)_minmax(0,1fr)]">
        <div className={cn(CARD, "p-4")}>
          <div className="mb-3 flex items-center gap-2">
            <BadgeCheck size={15} className="text-green-400" />
            <span className="text-[13px] font-bold text-white">Your badges</span>
          </div>
          <PanelMembershipTab demo={membershipDemo} />
        </div>
        <div className={cn(CARD, "p-4")}>
          <div className="text-[13px] font-bold text-white">Why it matters here</div>
          <ul className="mt-2.5 space-y-2 text-[12px] leading-relaxed text-ink-400">
            <li>
              <b className="text-ink-200">Creator subscriptions</b> require a live
              Matrix badge or an active Gold org — manage the entitlement here,
              price your subs under Earnings.
            </li>
            <li>
              <b className="text-ink-200">Diamond multiplier</b> — Gold org owners
              earn 2× Diamond Points on every engagement.
            </li>
            <li>
              <b className="text-ink-200">Delta seats</b> ride an org&apos;s Gold
              plan — seat members carry the org&apos;s badge at no extra cost.
            </li>
          </ul>
          <Link
            href="/renew"
            className="mt-3 inline-flex items-center gap-1 text-[12px] font-semibold text-green-400 hover:text-green-300"
          >
            Browse badges <ArrowRight size={13} />
          </Link>
        </div>
      </div>
    </section>
  );
}

/* ── Gold panel (docs/TOKEN_CONTRACTS_SPEC.md §1.2) ───────────────
 * Per-token controls for a GOLD launch — the merged Holders + Golden Hour
 * contract. Everything numeric is a CHAIN read (src/lib/gold/read.ts): the
 * total reflected to holders, the holders enrolled, the eligible supply and
 * the hour the program currently holds. "Save window" is REAL: it signs
 * `set_gold_hour` with the creator's connected wallet, then mirrors the hour
 * into TokenLaunch.goldHourUtc through PATCH /api/launchpad/[mint]/gold-hour,
 * which re-reads the chain before it writes. Honest states for every way the
 * read can come back empty: program id unset, a Robinhood launch (the EVM
 * twin owns its hour), a flagged launch with no config on chain yet. */

/** The panel's engine: what the chain holds, who may move the hour, and what a
 *  save signs. GoldPanel below draws it for a desktop and
 *  components/rewards/phone/GoldHour.tsx for a phone; neither drawing decides
 *  any of it. `preview` is true when the launch itself is demo data. */
export function useGoldHour(launch: CreatorLaunchVM, preview?: boolean) {
  // Gold = a holders share above 0, read through the ONE badge resolver
  // (the split, or a legacy whole-leg Gold/Golden Hour flag). Founder,
  // 2026-11-17: a token that isn't Gold gets no Gold panel at all — no stats,
  // no hour picker, no window — whatever a stray GoldConfig on chain says.
  const isGold =
    (resolveTokenBadges({ ...launch.features, chain: badgeChainFrom(launch.chain) }).split?.holdersBps ?? 0) > 0;
  // The launch's locked split, when the row carries one (fee-split pivot):
  // the copy below prices the HOLDERS share and the hour's waiver from it. A
  // pre-pivot Gold launch has none and reads the legacy whole-leg copy.
  const goldSplit = splitFromFeatures(launch.features);
  const configured = isGoldProgramConfigured();
  const solana = launch.chain === "solana";
  // Fee sharing: once the creator leg is handed to a locked list, holders
  // earn nothing new and the hour waives the WHOLE creator fee instead of
  // the holders share — the copy below has to say that, not the split's rule.
  // `sawFrozen`: the chain itself refused a save with HourFrozenAtHandover.
  // The handover read is cached for about a minute, so right after a
  // handover it can still say "no"; the chain's refusal is the better fact.
  const [sawFrozen, setSawFrozen] = useState(false);
  const handedOverRead = useHandedOver(solana && !preview ? launch.mint : null);
  const handedOver = handedOverRead || sawFrozen;
  // The hour is FROZEN at the handover (founder, 2026-11-16): the Gold
  // program refuses set_gold_hour once the creator fees are handed over, so
  // this panel offers no save it knows will be refused. Solana only — fee
  // sharing does not exist on Robinhood, and `handedOver` is never true there.
  const hourLocked = solana && handedOver;
  // The tier the coin TRADES at — the figures below are the pool's, not the
  // bonding curve's, once it graduates (0.30% total past the cliff).
  const tier = useLaunchFeeTier(preview ? null : launch.mint, launch.chain);
  // undefined = loading; null = no GoldConfig on chain for this mint.
  const [snap, setSnap] = useState<GoldRewardsSnapshot | null | undefined>(undefined);
  const [readError, setReadError] = useState<string | null>(null);
  // The picker's starting pick only — never shown as a figure until a chain
  // read answers (the editor below is withheld until then). 255 in the row
  // is "no hour" and is never a pick.
  const [hour, setHour] = useState<number>(isGoldHourUtc(launch.goldHourUtc) ? launch.goldHourUtc : 18);
  // A coin with NO hour on chain has nothing to show in the picker: the
  // starting value above is a fallback, so until the creator picks one the
  // select, the window and the strip show no hour at all (never 18:00 as if
  // it were the coin's). Reset per launch — the panel is not keyed by mint.
  const [pickedFor, setPickedFor] = useState<string | null>(null);
  const pickedByUser = pickedFor === launch.mint;
  // Bumped by "Retry" after a failed chain read.
  const [readNonce, setReadNonce] = useState(0);
  const [saving, setSaving] = useState(false);
  // `short` is the phone's own wording, where it has one.
  const [saveNote, setSaveNote] = useState<{ tone: "ok" | "err"; text: string; short?: string } | null>(null);
  // What Sigma's row holds (TokenLaunch.goldHourUtc). Starts from the prop
  // and moves only when the mirror PATCH succeeds, so a failed mirror leaves
  // a visible "Sync to Sigma" action instead of a silently stale column.
  const [mirroredHour, setMirroredHour] = useState<number | null>(launch.goldHourUtc ?? null);
  const [syncing, setSyncing] = useState(false);
  const fmtH = (h: number) => `${String(h).padStart(2, "0")}:00`;
  const nowSecs = Math.floor(Date.now() / 1000);
  // ── Robinhood: the hour lives on the SigmaGoldToken itself ──
  // `goldHourUtc` is the live hour and `setGoldHour` (creator-only) moves it;
  // the row's column only mirrors it, through the gold-hour route, which
  // reads the token back before writing. undefined = loading; null = not
  // readable as a Gold token.
  const evmClaims = useEvmClaims();
  const { readGold: readEvmGold, setGoldHour: setEvmGoldHour, walletAddress: evmWallet } = evmClaims;
  const [evmGold, setEvmGold] = useState<EvmGoldRead | null | undefined>(undefined);
  const [evmGoldError, setEvmGoldError] = useState<string | null>(null);
  // Locked: the picker shows the hour the chain holds, never an unsaved pick
  // made before the handover answer arrived.
  const lockedChainHour = hourLocked ? (snap?.config.hourUtc ?? null) : null;
  useEffect(() => {
    if (lockedChainHour !== null && lockedChainHour <= 23) setHour(lockedChainHour);
  }, [lockedChainHour]);
  const evmMint = !solana && /^0x[0-9a-fA-F]{40}$/.test(launch.mint) ? (launch.mint as `0x${string}`) : null;

  useEffect(() => {
    let alive = true;
    if (solana || preview || !evmMint || !evmClaims.available) {
      setEvmGold(null);
      return () => {
        alive = false;
      };
    }
    readEvmGold(evmMint, null)
      .then((g) => {
        if (!alive) return;
        setEvmGold(g);
        setEvmGoldError(null);
        if (isGoldHourUtc(g.hourUtc)) setHour(g.hourUtc);
      })
      .catch((e: Error) => {
        if (!alive) return;
        setEvmGoldError(e.message);
        setEvmGold(null);
      });
    return () => {
      alive = false;
    };
  }, [solana, preview, evmMint, evmClaims.available, readEvmGold]);

  useEffect(() => {
    let alive = true;
    if (!configured || !solana || preview) {
      setSnap(null);
      return () => {
        alive = false;
      };
    }
    let mintPk: PublicKey;
    try {
      mintPk = new PublicKey(launch.mint);
    } catch {
      setSnap(null);
      return () => {
        alive = false;
      };
    }
    setSnap(undefined);
    setReadError(null);
    readGoldRewards(goldConnection(), mintPk, null)
      .then((s) => {
        if (!alive) return;
        setSnap(s);
        setReadError(null);
        // 255 is the chain's "no hour": never a pick, never printed as a time.
        if (s && s.config.hourUtc <= 23) setHour(s.config.hourUtc);
      })
      .catch((e: Error) => {
        if (!alive) return;
        setReadError(e.message);
        setSnap(null);
      });
    return () => {
      alive = false;
    };
  }, [launch.mint, configured, solana, preview, readNonce]);

  const chainHour = solana ? (snap?.config.hourUtc ?? null) : (evmGold?.hourUtc ?? null);
  // NO HOUR (the Gold config holds 255): the coin never discounts. Nothing
  // below may print 255 as a time, count down to it, draw its window or
  // promise a waiver. `chainNoHour` is the Solana chain SAYING so — never a
  // read that has not answered.
  const chainHasHour = chainHour !== null && chainHour <= 23;
  const chainNoHour = solana && !!snap && !chainHasHour;
  // Handed over with no hour: nothing can be set any more, so the picker,
  // the window and the strip go. Not handed over: the chain still accepts
  // set_gold_hour, so the picker stays and a pick is a real, saveable change.
  const noHourForGood = chainNoHour && hourLocked;
  // No hour on chain and nothing picked yet: no figure, no save.
  const noPick = chainNoHour && !pickedByUser;
  const dirty = chainHour !== null && hour !== chainHour && !noPick;
  const endHour = (hour + 1) % 24;
  const signer = solana ? readGoldSignerAddress() : evmWallet;
  const chainCreator = solana ? (snap ? snap.config.creator.toBase58() : null) : (evmGold?.creator ?? null);
  const hasChainRead = solana ? !!snap : !!evmGold;
  const isCreator =
    hasChainRead &&
    signer != null &&
    chainCreator != null &&
    (solana ? chainCreator === signer : chainCreator.toLowerCase() === signer.toLowerCase());

  /**
   * Mirror an hour the chain already holds into Sigma's row. The route reads
   * the chain back through its own RPC, which can trail the wallet's receipt
   * by a block: a 409 HOUR_MISMATCH or a 503 CHAIN_UNREADABLE right after a
   * confirmed write is lag, so it is retried with backoff before it is shown.
   */
  const mirrorHour = async (h: number): Promise<{ ok: true } | { ok: false; detail: string }> => {
    const delays = [0, 2000, 4000];
    let detail = "";
    for (const wait of delays) {
      if (wait) await new Promise((r) => setTimeout(r, wait));
      let res: Response;
      try {
        res = await fetch(`/api/launchpad/${launch.mint}/gold-hour`, {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ hourUtc: h }),
        });
      } catch (e) {
        detail = (e as Error).message;
        continue;
      }
      if (res.ok) {
        setMirroredHour(h);
        return { ok: true };
      }
      const body = (await res.json().catch(() => null)) as { error?: string; message?: string } | null;
      detail = body?.message ?? body?.error ?? String(res.status);
      const transient = res.status === 503 || res.status >= 500 || (res.status === 409 && body?.error === "HOUR_MISMATCH");
      if (!transient) break;
    }
    return { ok: false, detail };
  };

  const syncToSigma = async () => {
    if (chainHour === null) return;
    setSyncing(true);
    setSaveNote(null);
    try {
      const r = await mirrorHour(chainHour);
      setSaveNote(
        r.ok
          ? { tone: "ok", text: `Sigma's records now show ${fmtH(chainHour)}–${fmtH((chainHour + 1) % 24)} UTC.`, short: "Saved" }
          : { tone: "err", text: `Not mirrored to Sigma's records: ${r.detail}`, short: "Couldn't show it yet. Try again." }
      );
    } finally {
      setSyncing(false);
    }
  };

  const saveEvm = async () => {
    if (!evmMint || !evmGold || !evmWallet) return;
    setSaving(true);
    setSaveNote(null);
    try {
      const { txHash } = await setEvmGoldHour(evmMint, hour);
      // The chain moved; mirror it. The route reads goldHourUtc() back off
      // the token and refuses anything else (lag is retried in mirrorHour).
      const r = await mirrorHour(hour);
      setEvmGold(await readEvmGold(evmMint, null));
      if (!r.ok) {
        setSaveNote({
          tone: "err",
          text: `Hour set on chain (${txHash.slice(0, 10)}…) but not mirrored to Sigma's records: ${r.detail}. Use Sync to Sigma to retry.`,
          short: "Saved. Your coin's page still shows the old hour.",
        });
      } else {
        setSaveNote({ tone: "ok", text: `Window saved: ${fmtH(hour)}–${fmtH(endHour)} UTC (${txHash.slice(0, 10)}…)`, short: "Saved" });
      }
    } catch (e) {
      setSaveNote({ tone: "err", text: describeActionError(e) });
    } finally {
      setSaving(false);
    }
  };

  const save = async () => {
    if (!solana) return saveEvm();
    if (!snap || !signer || hourLocked) return;
    setSaving(true);
    setSaveNote(null);
    try {
      const mintPk = new PublicKey(launch.mint);
      const ix = buildSetGoldHourInstruction({ mint: mintPk, creator: new PublicKey(signer), hourUtc: hour });
      const sig = await sendGoldTx([ix], signer);
      // The chain moved; mirror it. A refusal here is reported, not hidden —
      // the hour IS set on chain either way, and the route says why it would
      // not record it.
      const r = await mirrorHour(hour);
      const fresh = await readGoldRewards(goldConnection(), mintPk, null);
      setSnap(fresh);
      if (!r.ok) {
        setSaveNote({
          tone: "err",
          text: `Hour set on chain (${sig.slice(0, 8)}…) but not mirrored to Sigma's records: ${r.detail}. Use Sync to Sigma to retry.`,
          short: "Saved. Your coin's page still shows the old hour.",
        });
      } else {
        setSaveNote({ tone: "ok", text: `Window saved: ${fmtH(hour)}–${fmtH(endHour)} UTC (${sig.slice(0, 8)}…)`, short: "Saved" });
      }
    } catch (e) {
      // The Gold program's own refusal, in words (describeTxError's row),
      // rather than `custom program error: 0x177a`.
      const logs = logsFromSendError(e);
      const programError = parseProgramErrorFromLogs(logs);
      if (programError?.name === "HourFrozenAtHandover") setSawFrozen(true);
      setSaveNote({
        tone: "err",
        text: programError
          ? describeTxError({ code: "SEND_FAILED", message: (e as Error).message, programError })
          : (e as Error).message,
      });
    } finally {
      setSaving(false);
    }
  };

  return {
    isGold, goldSplit, configured, solana, handedOver, hourLocked, tier, snap, readError, setReadNonce,
    hour, setHour, setPickedFor, saving, saveNote, mirroredHour, syncing, fmtH, nowSecs, evmClaims,
    evmGold, evmGoldError, chainHour, chainHasHour, chainNoHour, noHourForGood, noPick, dirty, endHour,
    signer, chainCreator, hasChainRead, isCreator, syncToSigma, save,
  };
}

export function GoldPanel({
  launch,
  preview,
}: {
  launch: CreatorLaunchVM;
  /** True when the launch itself is demo data. */
  preview?: boolean;
}) {
  const {
    isGold, goldSplit, configured, solana, handedOver, hourLocked, tier, snap, readError, setReadNonce,
    hour, setHour, setPickedFor, saving, saveNote, mirroredHour, syncing, fmtH, nowSecs, evmClaims,
    evmGold, evmGoldError, chainHour, chainHasHour, chainNoHour, noHourForGood, noPick, dirty, endHour,
    signer, chainCreator, hasChainRead, isCreator, syncToSigma, save,
  } = useGoldHour(launch, preview);

  // Not Gold: the panel is hidden entirely, before any chain read is shown.
  if (!isGold) {
    return (
      <div className="space-y-3">
        <GoldHeader launch={launch} preview={preview} />
        <EmptyState
          icon={<Coins size={22} />}
          title="Gold isn't enabled on this launch"
          body={`Gold is chosen at creation — the creator's fee leg reflects to ${solana ? "enrolled holders" : "holders, pro-rata by balance"}, and one UTC hour a day it isn't charged at all. It can't be switched on after launch.`}
        />
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <GoldHeader launch={launch} preview={preview} />

      {/* Chain figures — or the honest reason there are none. */}
      {!solana ? (
        preview ? (
          <div data-panel-part="words" className={cn(CARD, "p-4 text-[12px] leading-relaxed text-ink-400")}>
            <Info size={14} className="mr-1.5 inline-block align-[-2px] text-ink-500" />
            Preview data — there is no market on chain to read.
          </div>
        ) : !evmClaims.available ? (
          <div className={cn(CARD, "p-4 text-[12px] leading-relaxed text-ink-400")}>
            <Info size={14} className="mr-1.5 inline-block align-[-2px] text-ink-500" />
            {evmClaims.unavailableReason ?? "The Robinhood launchpad is not deployed in this environment."}
          </div>
        ) : evmGoldError ? (
          <div className={cn(CARD, "p-4 text-[12px] leading-relaxed text-ink-400")}>
            <Info size={14} className="mr-1.5 inline-block align-[-2px] text-ink-500" />
            Couldn&apos;t read this token&apos;s Gold contract on Robinhood Chain right now ({evmGoldError}).
          </div>
        ) : evmGold === undefined ? (
          <div className={cn(CARD, "p-4 text-[12px] text-ink-500")}>Reading the chain…</div>
        ) : evmGold === null ? (
          <div className={cn(CARD, "p-4 text-[12px] leading-relaxed text-ink-400")}>
            <Info size={14} className="mr-1.5 inline-block align-[-2px] text-ink-500" />
            This token&apos;s Gold contract could not be read on Robinhood Chain.
          </div>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2">
            {!hasGoldHour(evmGold.hourUtc) ? (
              <MiniStat label="Hour on chain" value="No hour" />
            ) : (
            <MiniStat
              label={
                isGoldHour(nowSecs, evmGold.hourUtc)
                  ? "Hour on chain · live now"
                  : `Hour on chain · next ${untilLabelFor(secondsUntilGoldHour(nowSecs, evmGold.hourUtc))}`
              }
              value={`${fmtH(evmGold.hourUtc)}–${fmtH((evmGold.hourUtc + 1) % 24)} UTC`}
              valueClass="text-amber-300"
            />
            )}
            <MiniStat label="Not yet reflected to holders" value={fmtNative(Number(evmGold.freshWei) / 1e18, "ETH")} />
          </div>
        )
      ) : !configured ? (
        <div className={cn(CARD, "p-4 text-[12px] leading-relaxed text-ink-400")}>
          <Info size={14} className="mr-1.5 inline-block align-[-2px] text-ink-500" />
          NEXT_PUBLIC_SIGMA_GOLD_PROGRAM_ID is not set in this environment, so the chain can&apos;t be read and the window can&apos;t be saved.
        </div>
      ) : preview ? (
        <div data-panel-part="words" className={cn(CARD, "p-4 text-[12px] leading-relaxed text-ink-400")}>
          <Info size={14} className="mr-1.5 inline-block align-[-2px] text-ink-500" />
          Preview data — there is no market on chain to read.
        </div>
      ) : readError ? (
        <div className={cn(CARD, "flex flex-wrap items-center gap-2 p-4 text-[12px] leading-relaxed text-ink-400")}>
          <span className="min-w-0 flex-1">
            <Info size={14} className="mr-1.5 inline-block align-[-2px] text-ink-500" />
            Couldn&apos;t read this market&apos;s Gold config right now ({readError}).
          </span>
          <ActionButton
            icon={<Repeat2 size={13} />}
            label="Retry"
            title="Read the Gold config again"
            onClick={() => setReadNonce((n) => n + 1)}
            small
          />
        </div>
      ) : snap === undefined ? (
        <div className={cn(CARD, "p-4 text-[12px] text-ink-500")}>Reading the chain…</div>
      ) : snap === null ? (
        <div className={cn(CARD, "p-4 text-[12px] leading-relaxed text-ink-400")}>
          <Info size={14} className="mr-1.5 inline-block align-[-2px] text-ink-500" />
          Marked Gold in Sigma&apos;s records, but no Gold config exists on chain for this mint yet — the launch may still be confirming, or it predates the Gold program.
        </div>
      ) : (
        <div className="grid gap-3 sm:grid-cols-3">
          <MiniStat label="Reflected to holders" value={formatSol(snap.totalReflected)} />
          <MiniStat label="Holders enrolled" value={snap.config.holders.toLocaleString("en-US")} />
          {chainNoHour ? (
            <MiniStat label="Hour on chain" value="No hour" />
          ) : (
            <MiniStat
              label={
                isGoldHour(nowSecs, snap.config.hourUtc)
                  ? "Hour on chain · live now"
                  : `Hour on chain · next ${untilLabelFor(secondsUntilGoldHour(nowSecs, snap.config.hourUtc))}`
              }
              value={`${fmtH(snap.config.hourUtc)}–${fmtH((snap.config.hourUtc + 1) % 24)} UTC`}
              valueClass="text-amber-300"
            />
          )}
          {/* Fees that land while no enrolled wallet holds a balance are not
              reflected to anyone: the program lets them wait, and the first
              eligible wallet takes them whole. Their own line, never folded
              into "Reflected to holders" — beside "Holders enrolled: 0" that
              figure would be a lie. */}
          {snap.waiting > 0n ? (
            <p className="text-[12px] leading-relaxed text-ink-400 sm:col-span-3">
              <Info size={14} className="mr-1.5 inline-block align-[-2px] text-ink-500" />
              {formatSol(snap.waiting)} of creator fees is in the vault but not reflected yet: no enrolled wallet holds a
              balance, so it waits and goes in full to the first one that does.
            </p>
          ) : null}
        </div>
      )}

      {/* The copy, the picker, the window and the strip wait for a chain read.
          Before one answers (or when it failed, or there is nothing to read)
          the only hour this panel has is the picker's starting value — a
          fallback, not a fact — and it is never shown as a window. A demo
          launch keeps the editor under its Preview label. */}
      {hasChainRead || preview ? (
      <div className={cn(CARD, "p-5")}>
        <p data-panel-part="words" className="max-w-md text-[13px] leading-relaxed text-ink-400">
          {/* Every figure here is a fees.ts label, never typed: this panel renders
              Robinhood launches too (0.7 creator leg, 0.6 in the hour), and
              verify-usd-surfaces §8a refuses a typed rate on a fee surface. */}
          {/* Split-aware (2026-10-11): on a split launch the HOLDERS share of the
              leg reflects and the hour waives that share only; a legacy Gold
              launch (no split) reflects the whole leg and the hour waives it
              all. Both figures come from the row's split, never typed. */}
          {handedOver && chainNoHour ? (
            <>
              ${launch.ticker}&apos;s creator fees are handed to a fee sharing list, so nothing new reflects to
              holders. This coin has no creator&apos;s hour, so traders pay the {tierTradeFeeLabel(tier)} total at
              every hour.
            </>
          ) : chainNoHour ? (
            <>
              ${launch.ticker} has no creator&apos;s hour: traders pay the {tierTradeFeeLabel(tier)} total at every
              hour, and nothing is waived. The chain still accepts an hour until the creator fees are handed over.
              Setting one is one-way: an hour can be moved afterwards but never removed.{" "}
              {/* What an hour set NOW would waive depends on the holders
                  share: nothing when it is 0, that share when the split has
                  one, the whole leg on a legacy (no split) Gold launch. */}
              {goldSplit && goldSplit.holdersBps === 0 ? (
                <>
                  With no holders share it waives nothing today; if the creator fees are later handed to a fee
                  sharing list, the whole creator fee is waived in that hour every day, for good.
                </>
              ) : goldSplit ? (
                <>
                  Once set, the holders share isn&apos;t charged in that hour every day: traders pay{" "}
                  {tierGoldHourTradeFeeLabel(tier, goldSplit)}. If the creator fees are later handed to a fee sharing
                  list, the whole creator fee is waived in that hour instead, for good.
                </>
              ) : (
                <>
                  Once set, the creator leg isn&apos;t charged in that hour every day: traders pay{" "}
                  {tierCreatorLegWaivedFeeLabel(tier)}.
                </>
              )}
            </>
          ) : handedOver ? (
            <>
              ${launch.ticker}&apos;s creator fees are handed to a fee sharing list, so nothing new reflects to
              holders. One hour every day the whole creator fee <b className="text-ink-200">isn&apos;t charged at all</b>:
              traders pay {tierCreatorLegWaivedFeeLabel(tier)} instead of{" "}
              {tierTradeFeeLabel(tier)}, the list is paid nothing for trades made in that hour, and nobody
              receives the difference.
            </>
          ) : goldSplit ? (
            <>
              The holders share of every creator fee on ${launch.ticker} — {tierHoldersFeeLabel(tier, goldSplit)} of
              the {tierTradeFeeLabel(tier)} total — reflects to{" "}
              {solana ? "enrolled holders in SOL" : "holders, pro-rata by balance, in ETH"}. One
              hour every day that share <b className="text-ink-200">isn&apos;t charged at all</b>: traders pay{" "}
              {tierGoldHourTradeFeeLabel(tier, goldSplit)}, the team wallet and you are paid as usual, and nobody
              receives the difference. Pick when.
            </>
          ) : (
            <>
              Every creator fee on ${launch.ticker} — the {tierCreatorFeeLabel(tier)} leg of the{" "}
              {tierTradeFeeLabel(tier)} total — reflects to{" "}
              {solana ? "enrolled holders in SOL" : "holders, pro-rata by balance, in ETH"}.
              One hour every day the creator leg <b className="text-ink-200">isn&apos;t charged at all</b>: traders
              pay {tierCreatorLegWaivedFeeLabel(tier)}, and nobody receives the difference. Pick when.
            </>
          )}
        </p>

        <div className={cn("mt-5 grid gap-3 sm:grid-cols-3", noHourForGood && "hidden")}>
          <div className="rounded-xl p-3">
            <label htmlFor="gold-start" className="text-[11px] text-ink-500">
              Daily start (UTC)
            </label>
            <select
              id="gold-start"
              value={noPick ? "" : hour}
              disabled={hourLocked}
              onChange={(e) => {
                setHour(Number(e.target.value));
                setPickedFor(launch.mint);
              }}
              className="mt-1 w-full rounded-lg border border-ink-700 bg-ink-900 px-2 py-1.5 text-[14px] font-bold tabular-nums text-white outline-none focus:border-amber-400/50 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {noPick ? (
                <option value="" disabled>
                  No hour · pick one
                </option>
              ) : null}
              {Array.from({ length: 24 }, (_, h) => (
                <option key={h} value={h}>
                  {/* Today's offset, as the create picker reads it — a
                      January anchor would be an hour off all summer. */}
                  {fmtH(h)} UTC · {localHourLabel(h)} local
                </option>
              ))}
            </select>
          </div>
          <div className="rounded-xl p-3">
            <div className="text-[11px] text-ink-500">Duration</div>
            <div className="mt-1.5 text-[14px] font-bold text-white">
              1 hour <span className="text-[11px] font-semibold text-ink-500">(fixed)</span>
            </div>
          </div>
          <div className="rounded-xl p-3">
            <div className="text-[11px] text-ink-500">{chainNoHour ? "If saved" : dirty ? "New window" : "Window"}</div>
            <div className={cn("mt-1.5 text-[14px] font-bold tabular-nums", noPick ? "text-ink-500" : "text-amber-300")}>
              {noPick ? "—" : `${fmtH(hour)}–${fmtH(endHour)} UTC`}
            </div>
          </div>
        </div>

        {/* 24h strip — the hour band visualized. Square ends per the branding gate. */}
        <div className={cn("mt-5", noHourForGood && "hidden")}>
          <div className="mb-1.5 flex items-center justify-between text-[11px] text-ink-500">
            <span>{chainNoHour ? "24h schedule · if saved" : "24h schedule"}</span>
            <span className={cn("tabular-nums", noPick ? "text-ink-500" : "text-amber-300/90")}>
              {noPick ? "—" : `${fmtH(hour)}–${fmtH(endHour)}`}
            </span>
          </div>
          <div className="flex h-2.5 overflow-hidden rounded-md bg-ink-900">
            {noPick ? null : (
              <>
                <div style={{ width: `${(hour / 24) * 100}%` }} />
                <div className="rounded-sm bg-amber-400" style={{ width: `${(1 / 24) * 100}%` }} />
              </>
            )}
          </div>
          <div className="mt-1 flex justify-between text-[10px] tabular-nums text-ink-600">
            <span>00:00</span>
            <span>12:00</span>
            <span>24:00</span>
          </div>
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-2">
          {/* Handed over: the chain refuses every move of the hour from here
              on, so there is no save to offer — only the reason. */}
          {noHourForGood ? (
            <span className="text-[12px] leading-relaxed text-ink-400">
              This coin has no creator&apos;s hour, and none can be added now that the creator fees are handed over.
            </span>
          ) : null}
          {noHourForGood ? null : (
          <>
          {hourLocked ? (
            <span className="text-[12px] leading-relaxed text-ink-400">
              The hour was locked when the creator fees were handed over, and it can no longer be moved.
            </span>
          ) : (
            <button
              type="button"
              disabled={!hasChainRead || !isCreator || !dirty || saving}
              onClick={save}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-amber-400/15 px-4 text-[13px] font-bold text-amber-300 ring-1 ring-inset ring-amber-400/40 transition hover:bg-amber-400/25 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Coins size={15} /> {saving ? "Saving…" : "Save window"}
            </button>
          )}
          </>
          )}
          {!hourLocked && hasChainRead && !signer ? <span className="text-[11px] text-ink-500">Connect the creator wallet to save.</span> : null}
          {!hourLocked && hasChainRead && signer && !isCreator && chainCreator ? (
            <span className="text-[11px] text-ink-500">Only the creator wallet ({chainCreator.slice(0, solana ? 4 : 6)}…) can move the hour.</span>
          ) : null}
          {!hourLocked && hasChainRead && isCreator && !dirty && !chainNoHour ? <span className="text-[11px] text-ink-500">This is the hour on chain.</span> : null}
          {!hourLocked && chainNoHour ? (
            <span className="text-[11px] text-ink-500">No hour is set on chain. Saving sets the one picked above; it can be moved later, never removed.</span>
          ) : null}
          {/* The chain and Sigma's row disagree (a mirror that failed after a
              confirmed setGoldHour). Re-mirror the chain's hour; no signing. */}
          {hasChainRead && isCreator && !preview && chainHour !== null && chainHasHour && mirroredHour !== chainHour ? (
            <button
              type="button"
              disabled={syncing || saving}
              onClick={syncToSigma}
              title={`Sigma's records show ${mirroredHour === null || !isGoldHourUtc(mirroredHour) ? "no hour" : `${fmtH(mirroredHour)} UTC`}; the chain holds ${fmtH(chainHour)} UTC.`}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl px-3 text-[12px] font-semibold text-ink-200 ring-1 ring-inset ring-ink-700 transition hover:bg-ink-800 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {syncing ? "Syncing…" : "Sync to Sigma"}
            </button>
          ) : null}
          {saveNote ? (
            <span className={cn("text-[11px]", saveNote.tone === "ok" ? "text-green-400" : "text-rose-400")}>{saveNote.text}</span>
          ) : null}
        </div>

        <div data-panel-part="words" className={cn("mt-4 flex items-start gap-2 rounded-xl border border-ink-700 bg-ink-900/50 p-3 text-[11px] leading-relaxed text-ink-400", hourLocked && "hidden")}>
          <Info size={14} className="mt-0.5 shrink-0 text-ink-500" />
          <span>
            Saving signs <code>{solana ? "set_gold_hour" : "setGoldHour"}</code> with your wallet; the{" "}
            {solana ? "program" : "Gold token"} reads the window live, so it applies on the very next trade. Sigma&apos;s
            records mirror the chain afterwards and never the other way round.
          </span>
        </div>
      </div>
      ) : null}
    </div>
  );
}

function GoldHeader({
  launch,
  preview,
}: {
  launch: CreatorLaunchVM;
  preview?: boolean;
}) {
  return (
    <div data-panel-part="title" className="flex flex-wrap items-center gap-2.5">
      <Coins size={18} className="text-amber-300" />
      <h2 className="text-lg font-bold text-white">Gold</h2>
      <span className="text-[12px] text-ink-500" title={`${launch.name} · ${launch.mint}`}>
        · ${launch.ticker}
      </span>
      <span className="ml-auto flex items-center gap-2">{preview ? <DemoChip /> : null}</span>
    </div>
  );
}

/* ── Engagement panel (round 31) ───────────────────────────────────
 * Cross-token engagement rollup. HONEST data split: holder counts are
 * REAL (indexer-cached on TokenLaunch); the social counters (hearts /
 * replies / reposts / calls) have NO launch-level store yet — the
 * launch-heart API is a standing TODO — so those figures are
 * deterministic demo values (mint-seeded, stable across renders),
 * shown ONLY under the viewer's demo switch and flagged Preview;
 * with it off they render "—" until that backend lands. */

export function EngagementPanel({ data }: { data: DashboardData }) {
  // The seeded social counters are invented numbers: demo only. Holders are
  // real either way.
  const demo = useDemoMode();
  const rows = useMemo(
    () =>
      data.launches.map((l) => ({
        launch: l,
        ...(demo ? sampleEngagement(l) : { hearts: null, replies: null, reposts: null, calls: null }),
      })),
    [data.launches, demo]
  );
  const totals = useMemo(
    () => ({
      hearts: demo ? rows.reduce((a, r) => a + (r.hearts ?? 0), 0) : null,
      replies: demo ? rows.reduce((a, r) => a + (r.replies ?? 0), 0) : null,
      reposts: demo ? rows.reduce((a, r) => a + (r.reposts ?? 0), 0) : null,
      calls: demo ? rows.reduce((a, r) => a + (r.calls ?? 0), 0) : null,
      holders: rows.reduce((a, r) => a + r.launch.holderCount, 0),
    }),
    [rows, demo]
  );

  if (data.launches.length === 0) {
    return (
      <EmptyState
        icon={<Heart size={22} />}
        title="No launches yet"
        body="Engagement rolls up across the tokens you've launched."
      />
    );
  }

  return (
    <section>
      {/* Social counters have no launch-level read layer yet → flagged
          preview under the demo switch, "—" without it (holders are the one
          real column). */}
      <SectionHeader title="Engagement" demo={demo} />
      <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-5">
        <EngagementKpi icon={<Heart size={14} />} label="Hearts" value={totals.hearts} rgb="251,113,133" />
        <EngagementKpi icon={<MessageCircle size={14} />} label="Replies" value={totals.replies} rgb="96,165,250" />
        <EngagementKpi icon={<Repeat2 size={14} />} label="Reposts" value={totals.reposts} rgb="52,211,153" />
        <EngagementKpi icon={<Megaphone size={14} />} label="Calls" value={totals.calls} rgb="251,191,36" />
        <EngagementKpi icon={<Users size={14} />} label="Holders" value={totals.holders} rgb="167,139,250" real />
      </div>
      <div className={cn(CARD, "mt-4 divide-y divide-white/[0.05] overflow-hidden")}>
        <div className="grid grid-cols-[1.7fr_1fr_1fr_1fr_1fr_1fr] gap-3 px-4 py-2 text-[10px] uppercase tracking-[0.08em] text-ink-600">
          <span>Token</span>
          <span className="text-right">Hearts</span>
          <span className="text-right">Replies</span>
          <span className="text-right">Reposts</span>
          <span className="text-right">Calls</span>
          <span className="text-right">Holders</span>
        </div>
        {rows.map((r) => (
          <div
            key={r.launch.mint}
            className={cn(
              "grid grid-cols-[1.7fr_1fr_1fr_1fr_1fr_1fr] items-center gap-3 px-4 py-3",
              ROW_HOVER
            )}
          >
            <div className="flex min-w-0 items-center gap-2.5">
              <TokenAvatar ticker={r.launch.ticker} logoUrl={r.launch.logoUrl} />
              <div className="min-w-0">
                <div className="truncate text-[13px] font-bold text-white">
                  ${r.launch.ticker}
                </div>
                <div className="truncate text-[11px] text-ink-500">{r.launch.name}</div>
              </div>
            </div>
            <EngCell value={r.hearts} />
            <EngCell value={r.replies} />
            <EngCell value={r.reposts} />
            <EngCell value={r.calls} />
            <div className="text-right text-[13px] font-bold tabular-nums text-white">
              {r.launch.holderCount.toLocaleString()}
            </div>
          </div>
        ))}
      </div>
      <div className="mt-3 flex items-start gap-2 rounded-xl border border-ink-700 bg-ink-900/50 p-3 text-[11px] leading-relaxed text-ink-400">
        <Info size={14} className="mt-0.5 shrink-0 text-ink-500" />
        <span>
          Holder counts are real (indexer-cached). Hearts / replies / reposts /
          calls {demo ? "are preview figures" : "aren\u2019t tracked yet"} —
          token-level social counters land with the launch-engagement API, at
          which point this rollup reads live.
        </span>
      </div>
    </section>
  );
}

function EngagementKpi({
  icon,
  label,
  value,
  rgb,
  real,
}: {
  icon: React.ReactNode;
  label: string;
  /** null = not tracked (demo switch off) — renders "—", no Preview chip. */
  value: number | null;
  rgb: string;
  /** True when the figure has a real read layer (holders). */
  real?: boolean;
}) {
  return (
    <div className="rounded-2xl bg-ink-900/60 p-3.5">
      <div className="flex items-center gap-1.5 text-[11px] text-ink-500">
        <span style={{ color: `rgb(${rgb})` }}>{icon}</span>
        {label}
        {!real && value != null ? (
          <span className="ml-auto rounded-full border border-ink-700 px-1.5 py-px text-[9px] font-bold uppercase tracking-wider text-ink-500">
            Preview
          </span>
        ) : null}
      </div>
      <div className="mt-1.5 text-[22px] font-extrabold tabular-nums text-white">
        {value == null ? "\u2014" : value.toLocaleString()}
      </div>
    </div>
  );
}

function EngCell({ value }: { value: number | null }) {
  return (
    <div className="text-right text-[12px] tabular-nums text-ink-300">
      {value == null ? "\u2014" : value.toLocaleString()}
    </div>
  );
}

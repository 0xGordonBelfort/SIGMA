"use client";

// DashboardPanels — the presentational bodies for each Creator Dashboard tab plus
// the primitives they share (launch row, status badge, feature chips, token
// selector, the Big Red settings panel, liquidity / earnings / tools panels).
// Kept presentational: each panel takes a DashboardData slice and renders it, so
// swapping the demo fallback for real assemblers later touches only the data layer.
//
// House grammar throughout: rounded-2xl ink-800 cards, white/[0.08] hairlines,
// translate-only hover lift, tabular-nums on every figure. Big Red controls are
// interactive local state but DO NOT persist or fire on-chain — the program is not
// wired to the app yet, so the panel is "captured intent / wiring pending".
import { useEffect, useMemo, useState } from "react";
import { CREATOR_FEE_LABEL, DEX_CREATOR_FEE_LABEL } from "@/lib/launchpad/fees";
import Link from "next/link";
import {
  ArrowRight,
  BadgeCheck,
  Bot,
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
  Sun,
  TrendingUp,
  Users,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { TokenArt } from "@/components/ui/TokenArt";
import { EarningsHero } from "./EarningsHero";
import { useUsdDisplay } from "@/lib/launchpad/usdDisplay";
import { formatUsd, formatCompactUsd } from "@/lib/portfolio/format";
import type {
  DashboardData,
  CreatorLaunchVM,
  LaunchPhase,
  LaunchFeatures,
} from "@/lib/dashboard/types";
import {
  PanelMembershipTab,
  type MembershipDemo,
} from "@/components/wallet/PanelMembershipTab";
import {
  CreatorSubsCard,
  type CreatorSubsState,
} from "@/app/(app)/settings/CreatorSubsCard";
import type { DashboardTab } from "./DashboardTabs";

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
// outline sitting ON TOP of an already-charcoal plate.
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

const FEATURE_LABELS: { key: keyof LaunchFeatures; label: string }[] = [
  { key: "bigRed", label: "Big Red" },
  { key: "tokenizedAgent", label: "Agent" },
  { key: "degenMode", label: "Degen" },
  { key: "whitelist", label: "Whitelist" },
  { key: "goldenHour", label: "Golden Hour" },
  { key: "cashback", label: "Cashback" },
];

function FeatureChips({ features }: { features: LaunchFeatures }) {
  const on = FEATURE_LABELS.filter((f) => features[f.key]);
  if (on.length === 0)
    return <span className="text-[11px] text-ink-600">No add-ons</span>;
  return (
    <div className="flex flex-wrap gap-1">
      {on.map((f) => (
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
    <span className="rounded-full border border-ink-700 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-ink-500">
      Preview data
    </span>
  );
}

function PendingChip() {
  return (
    <span className="rounded-full border border-amber-400/35 px-2 py-0.5 text-[10px] font-bold text-amber-400">
      Wiring pending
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
        "grid items-center gap-3 px-4 py-3",
        showFeatures
          ? "grid-cols-[1.7fr_1fr_1fr_1.2fr_auto]"
          : "grid-cols-[1.7fr_1fr_1fr_0.9fr_auto]",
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
          <FeatureChips features={launch.features} />
        </div>
      ) : (
        <div className="text-right text-[12px] tabular-nums text-ink-300">
          {launch.holderCount.toLocaleString()}
        </div>
      )}
      {/* Round 31 (token management): every launch row links out to the
          token's OWN surfaces — its TradeView V2 page and its auto-created
          community — beside the in-dashboard Manage (Big Red) shortcut. */}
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
          title="Manage (Big Red)"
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
    <div className={cn(CARD, "space-y-0.5 overflow-hidden p-1.5")}>
      <div
        className={cn(
          "grid gap-3 px-4 py-2 text-[10px] uppercase tracking-[0.08em] text-ink-600",
          showFeatures
            ? "grid-cols-[1.7fr_1fr_1fr_1.2fr_auto]"
            : "grid-cols-[1.7fr_1fr_1fr_0.9fr_auto]"
        )}
      >
        <span>Token</span>
        <span className="text-right">Price</span>
        <span className="text-right">Mcap</span>
        <span className={showFeatures ? "" : "text-right"}>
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
    <div className="mb-4 inline-flex items-center gap-1 overflow-x-auto rounded-2xl border border-ink-700 bg-ink-850 p-1">
      {launches.map((l) => {
        const active = l.mint === selected;
        return (
          <button
            key={l.mint}
            type="button"
            onClick={() => onSelect(l.mint)}
            className={cn(
              "inline-flex h-8 shrink-0 items-center gap-2 rounded-xl px-3 text-[13px] font-bold transition-colors",
              active ? "bg-ink-700 text-white" : "text-ink-400 hover:text-white"
            )}
          >
            <TokenAvatar ticker={l.ticker} logoUrl={l.logoUrl} size={18} />
            ${l.ticker}
          </button>
        );
      })}
    </div>
  );
}

/* ── Big Red Button settings panel (headline) ──────────────────────── */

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
          <span className="block text-[14px] font-extrabold tabular-nums text-white">
            {usd.compact(launch.bigRed.potNative)}
          </span>
        </span>
        {preview ? <DemoChip /> : null}
        <PendingChip />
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
        body="Big Red redirects the creator fee on a token you launched."
      />
    );
  }

  return (
    <BigRedCard
      // Remount on token change so the local toggle/slider re-seed from the
      // newly selected token's captured intent — and so any armed state is
      // mechanically discarded rather than carried to another token.
      key={launch.mint}
      launch={launch}
      launches={data.launches}
      onSelect={onSelect}
      preview={preview}
    />
  );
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
  preview?: boolean;
}) {
  // ⚠️ launch.chain, NOT "solana". This feeds usd.compact(launch.bigRed.potNative)
  // below, and CreatorLaunchVM is multi-chain (chain: FeeChain) — a Robinhood
  // launch's pot converted at the SOL rate is a fabricated figure, not a
  // rounding error.
  // ⚠️ AND IF A ROBINHOOD POT EVER BECOMES REAL, CHECK THE FIELD NAME FIRST.
  // potNative (dashboard/types.ts) says SOL in its name. Passing launch.chain is
  // right only if the pot is NATIVE-denominated; if it stays literally SOL on
  // every chain, the name is the truth and the chain is not. Inert today —
  // the server fill hardcodes potNative: 0 and no DB column backs it.
  const usd = useUsdDisplay(launch.chain);
  // Interactive local state — reflects the captured intent, but nothing here
  // persists or fires on-chain yet (program unwired; see "Wiring pending").
  const [enabled, setEnabled] = useState(launch.bigRed.enabled);
  const [buyback, setBuyback] = useState(launch.bigRed.buybackPct);

  const eligible = launch.phase !== "presale";
  const lp = 100 - buyback;

  return (
    <div className="space-y-2.5">
      {/* ── Token control. ALWAYS RENDERED, even for a single launch. ──
          It used to be gated on `launches.length > 1`, which left a creator
          with one token reading its ticker only as 12px grey text in the
          header — on the one control in the app that spends money. The
          highlight IS the answer to "which token am I acting on". */}
      <div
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
              className={cn(
                "inline-flex h-8 shrink-0 items-center gap-2 rounded-lg px-2.5 text-[13px] font-bold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white",
                active
                  ? "bg-[#242824] text-white ring-1 ring-inset ring-[#fb3b3b]/55"
                  : "text-ink-400 opacity-70 hover:text-white hover:opacity-100"
              )}
            >
              <TokenAvatar ticker={l.ticker} logoUrl={l.logoUrl} size={18} />
              ${l.ticker}
            </button>
          );
        })}
      </div>

      {!eligible ? (
        <EmptyState
          icon={<Flame size={22} />}
          title={`$${launch.ticker} is still on a fixed presale`}
          body="Big Red redirects trading fees, so it activates once your token is trading — not during a fixed presale."
        />
      ) : (
        <div className={cn(CARD, "p-3.5")}>
          {/* ── Header: the token, stated once and large. ── */}
          <div className="mb-3 flex flex-wrap items-center gap-2.5">
            <TokenAvatar ticker={launch.ticker} logoUrl={launch.logoUrl} size={32} />
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="h-2 w-2 shrink-0 rounded-full bg-[#fb3b3b] shadow-[0_0_0_3px_rgba(251,59,59,0.18)]" />
                <h2 className="truncate text-[15px] font-black text-white">
                  ${launch.ticker}
                </h2>
              </div>
              <div className="truncate text-[11px] text-ink-500">{launch.name}</div>
            </div>
            <span className="ml-auto flex items-center gap-2">
              {preview ? <DemoChip /> : null}
              <PendingChip />
            </span>
          </div>

          {/* ⚠️ THE CORNER IS THE 200px RIGHT COLUMN, not the page corner. The
              cap lands top-right of its OWN card at lg+, and stacks last and
              full-width below that. The slider never goes in the narrow
              column — its thumb is a fixed 16px dot and it needs real track
              width to stay draggable. */}
          <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_200px]">
            <div className="min-w-0 space-y-3">
              <p className="text-[12px] leading-relaxed text-ink-400">
                {/* SCOPED TO SOLANA, deliberately. This panel lists the Solana
                    program ids below, so the honest fix is to say which
                    schedule the number belongs to rather than render a
                    chain-aware label off a chain we do not have. Robinhood's
                    creator leg is 0.60%, not 0.50%. */}
                Redirects your{" "}
                <b className="text-ink-200">{CREATOR_FEE_LABEL} creator fee (Solana)</b>{" "}
                into an automated fund that buys back ${launch.ticker} and adds
                two-sided liquidity — both delivered to your wallet.
              </p>

              {/* ── The split. ONE bar, not two. ──
                  This carried a separate two-tone bar ABOVE the range input,
                  so one number was drawn twice in two different idioms. The
                  track now IS the readout, using the app's canonical green
                  percentage drag (SimpleSwapPanel.tsx:381-410 + :227/:230) —
                  browsers do not fill a range track, hence the inline
                  linear-gradient. */}
              <div>
                <div className="mb-1.5 flex items-center justify-between text-[11px]">
                  <span className="text-ink-500">Buyback ↔ liquidity split</span>
                  <span className="tabular-nums font-bold text-ink-300">
                    {buyback}% / {lp}%
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={5}
                  value={buyback}
                  onChange={(e) => setBuyback(Number(e.target.value))}
                  disabled={!enabled}
                  aria-label={`Buyback share for $${launch.ticker}`}
                  className={cn(
                    "w-full h-1.5 rounded-full appearance-none cursor-pointer text-green-400 disabled:cursor-default disabled:opacity-40",
                    "[&::-webkit-slider-thumb]:appearance-none",
                    "[&::-webkit-slider-thumb]:h-4 [&::-webkit-slider-thumb]:w-4",
                    "[&::-webkit-slider-thumb]:rounded-full",
                    "[&::-webkit-slider-thumb]:border-2 [&::-webkit-slider-thumb]:border-black",
                    "[&::-webkit-slider-thumb]:bg-green-400",
                    "[&::-webkit-slider-thumb]:shadow-[0_0_8px_-2px_currentColor]",
                    "[&::-webkit-slider-thumb]:transition-transform",
                    "[&::-webkit-slider-thumb]:hover:scale-110",
                    "[&::-moz-range-thumb]:h-4 [&::-moz-range-thumb]:w-4",
                    "[&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-2",
                    "[&::-moz-range-thumb]:border-black [&::-moz-range-thumb]:bg-green-400"
                  )}
                  style={{
                    background: `linear-gradient(to right, rgb(74,222,128) 0%, rgb(74,222,128) ${buyback}%, rgba(255,255,255,0.10) ${buyback}%, rgba(255,255,255,0.10) 100%)`,
                  }}
                />
                {/* The two dots are the only thing naming which half is which
                    now that the two-tone bar is gone. They stay round — a
                    legend dot is not a picture. */}
                <div className="mt-1.5 flex flex-wrap justify-between gap-x-3 text-[10.5px] text-ink-400">
                  <span>
                    <span className="text-[#fb7185]">●</span> {buyback}% buyback → your wallet
                  </span>
                  <span>
                    <span className="text-[#a78bfa]">●</span> {lp}% liquidity → your LP
                  </span>
                </div>
              </div>

              {/* Both figures NAME THEIR TOKEN, so a cropped screenshot of
                  either still says which one it belongs to. */}
              <div className="grid gap-2 sm:grid-cols-2">
                <div className="rounded-lg border border-[#232723] bg-[#151815] p-2.5">
                  <div className="text-[10.5px] text-ink-500">
                    Auto-fire · ${launch.ticker}
                  </div>
                  <div className="mt-0.5 text-[13px] font-bold text-white">
                    {launch.bigRed.mode === "TARGET_MCAP" && launch.bigRed.targetMcapUsd
                      ? `${formatCompactUsd(launch.bigRed.targetMcapUsd)} market cap`
                      : "Manual only"}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setEnabled((v) => !v)}
                  role="switch"
                  aria-checked={enabled}
                  aria-label={`Big Red for $${launch.ticker}`}
                  className="flex items-center gap-2 rounded-lg border border-[#232723] bg-[#151815] p-2.5 text-left transition-colors hover:bg-[#1e221e] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block text-[10.5px] text-ink-500">Status</span>
                    <span className="mt-0.5 block text-[13px] font-bold text-white">
                      {enabled ? "Enabled" : "Disabled"}
                    </span>
                  </span>
                  <span
                    className={cn(
                      "relative h-5 w-9 shrink-0 rounded-full transition-colors",
                      enabled ? "bg-green-400" : "bg-ink-600"
                    )}
                  >
                    <span
                      className={cn(
                        "absolute top-0.5 h-4 w-4 rounded-full transition-all",
                        enabled ? "right-0.5 bg-green-950" : "left-0.5 bg-ink-300"
                      )}
                    />
                  </span>
                </button>
              </div>
            </div>

            {/* ── The cap, in the corner. ── */}
            <div className="flex flex-col gap-2 lg:items-stretch">
              <button
                type="button"
                // ⚠️ SHIPS DISABLED, AND IT MUST. The Big Red program is not
                // wired to the app and no funds move — potNative is hardcoded
                // 0 server-side. A chunky cap that LOOKS live over a program
                // that does not exist is the one way this redesign could do
                // real harm. The disabled styling is half-pressed and
                // desaturated so "inert" is visible without the tooltip.
                disabled
                aria-disabled
                title="On-chain wiring pending"
                className="arcade-cap flex w-full max-w-[200px] flex-col items-center justify-center gap-1 px-3 py-4"
              >
                {/* ⚠️ NO TokenAvatar ON THE CAP FACE. It renders
                    ticker.slice(0, 3) as its initials, so a 4+ character
                    ticker printed "GOA" directly above "$GOAT" and read as a
                    TRUNCATED TICKER on the one control that spends money.
                    Reported as exactly that. The cap says what it does and
                    which token, in full, and nothing else — the token's art
                    is already on the card header and on the selector chip
                    two inches away, so identity loses nothing. */}
                {/* #2a0a0a, not white: white on #fb3b3b is about 3.4:1. */}
                <span className="text-[15px] font-black leading-none tracking-wide text-[#2a0a0a]">
                  FIRE BIG RED
                </span>
                <span className="whitespace-nowrap text-[13px] font-extrabold leading-none text-[#2a0a0a]/85">
                  ${launch.ticker}
                </span>
              </button>

              {/* The pot sits WITH the action, so the amount being committed
                  is next to the thing that commits it. */}
              <div className="rounded-lg border border-[#232723] bg-[#151815] p-2.5">
                <div className="text-[10.5px] text-ink-500">
                  Accrued pot · ${launch.ticker}
                </div>
                {/* ⚠️ NEVER usd.compact(potNative) HERE. loadCreatorHub
                    hardcodes `potNative: 0` with the comment "No real pot
                    data source yet" — there is no vault, no column and no
                    chain read behind it. Passing that through the formatter
                    printed a confident "$0", which is indistinguishable from
                    a vault that was read and found empty. A creator reads $0
                    as "my fees went nowhere".
                    The house rule is USD-first fail-closed: an unknown figure
                    is an em dash, never a zero. When a real source lands,
                    make potNative nullable and render the number only when it
                    is non-null. */}
                <div className="mt-0.5 text-[15px] font-extrabold tabular-nums text-ink-500">
                  {"\u2014"}
                </div>
                <div className="mt-0.5 text-[10px] leading-snug text-ink-600">
                  No vault to read yet
                </div>
              </div>

              <div className="flex gap-2">
                <PendingButton icon={<Plus size={15} />} label="Top up" />
                <PendingButton icon={<Lock size={15} />} label="Reclaim" />
              </div>
            </div>
          </div>

          {/* Guardrails. The closing line must stay honest about persistence:
              the toggle and slider are local state, so switching tokens or
              navigating away discards them. Don't promise saving here until a
              backing field exists. */}
          <div className="mt-3 flex items-start gap-2 text-[10px] leading-relaxed text-ink-500">
            <Info size={13} className="mt-0.5 shrink-0" />
            <span>
              On-chain guardrails: each fire is capped at 0.5% of pool depth; auto-fire
              is one-shot and STANDARD-tier pools only (large pools fire manually).
              This split is a preview — nothing here is saved yet; storage and
              execution both unlock once the program ships.
            </span>
          </div>
        </div>
      )}

      {/* Round 31: the contracts card — the on-chain programs Big Red rides
          on. Program ids are REAL (read from the deploy env); the Big Red V2
          row is status-only until the in-place upgrade ships. */}
      <BigRedContractsCard />
    </div>
  );
}

/* ── Big Red contracts card (round 31) ─────────────────────────────
 * The on-chain programs behind the button. The launchpad + DEX ids are
 * REAL — read from NEXT_PUBLIC_SIGMA_PROGRAM_ID / _DEX_PROGRAM_ID (the
 * same env the trade paths sign against, devnet today) with explorer
 * links. Big Red V2 itself is the launchpad fork that must deploy
 * IN-PLACE as an upgrade (the DEX hardcodes the original id), so its
 * row is an honest status line until that lands. */

const EXPLORER_CLUSTER = "?cluster=devnet";

function shortId(id: string): string {
  return id.length <= 12 ? id : `${id.slice(0, 4)}…${id.slice(-4)}`;
}

function ContractRow({
  name,
  note,
  id,
}: {
  name: string;
  note: string;
  /** Program id, or null for a not-yet-deployed program (renders a
   *  status pill instead of an explorer link). */
  id: string | null;
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3">
      <div className="min-w-0 flex-1">
        <div className="text-[13px] font-bold text-white">{name}</div>
        <div className="text-[11px] text-ink-500">{note}</div>
      </div>
      {id ? (
        <a
          href={`https://explorer.solana.com/address/${id}${EXPLORER_CLUSTER}`}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 font-mono text-[11px] font-semibold tabular-nums text-ink-300 transition-colors hover:bg-ink-700 hover:text-white"
          title={id}
        >
          {shortId(id)}
          <ExternalLink size={11} className="shrink-0" />
        </a>
      ) : (
        <span className="rounded-full border border-amber-400/35 px-2 py-0.5 text-[10px] font-bold text-amber-400">
          Deploy pending
        </span>
      )}
    </div>
  );
}

function BigRedContractsCard() {
  const launchpadId = process.env.NEXT_PUBLIC_SIGMA_PROGRAM_ID || null;
  const dexId = process.env.NEXT_PUBLIC_SIGMA_DEX_PROGRAM_ID || null;
  return (
    <div className={cn(CARD, "space-y-0.5 overflow-hidden p-1.5")}>
      <div className="flex items-center gap-2 px-4 py-3">
        <FileCode2 size={15} className="text-ink-400" />
        <span className="text-[13px] font-bold text-white">Contracts</span>
        <span className="ml-auto text-[10px] font-bold uppercase tracking-wider text-ink-500">
          Devnet
        </span>
      </div>
      <ContractRow
        name="Sigma launchpad program"
        // SCOPED, like the panel above it. This card lists the SOLANA program
        // ids, so CREATOR_FEE_LABEL (0.50%) is the right number — but Big Red
        // now runs on Robinhood too at 0.60%, and an unqualified fee beside
        // "Big Red" reads as the feature's rate rather than this chain's.
        note={`Bonding curve + creator fees — Big Red's ${CREATOR_FEE_LABEL} Solana source`}
        id={launchpadId}
      />
      <ContractRow
        name="Sigma DEX (AMM) program"
        note="Post-graduation pools — receives Big Red's two-sided liquidity"
        id={dexId}
      />
      <ContractRow
        name="Big Red Button V2"
        note="Launchpad fork (buyback + LP splits) — audited ×2, ships as an in-place upgrade of the launchpad program"
        id={null}
      />
    </div>
  );
}

function PendingButton({
  label,
  icon,
  primary,
}: {
  label: string;
  icon: React.ReactNode;
  primary?: boolean;
}) {
  return (
    <button
      type="button"
      disabled
      title="On-chain wiring pending"
      className={cn(
        "inline-flex cursor-not-allowed items-center gap-1.5 rounded-xl px-4 py-2 text-[13px] font-bold opacity-60",
        primary ? "bg-[#fb3b3b] text-white" : "text-ink-300 border border-[#232723] bg-[#151815]"
      )}
    >
      {icon}
      {label}
    </button>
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
          value={pool ? pool.feeTier : "—"}
          valueClass={pool ? "text-green-400" : "text-ink-400"}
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
          <span>
            The initial graduation liquidity is permanently locked — you earn the{" "}
            {DEX_CREATOR_FEE_LABEL} creator swap fee on it but can't withdraw it. Only LP
            you add yourself (or via Big Red) is withdrawable.
          </span>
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
    <div className="rounded-2xl bg-ink-900/60 p-3.5">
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
  return (
    <section>
      {/* ⚠️ THE TOTAL USED TO BE THE LAST THING IN THIS SECTION — a 22px
          figure in a thin row BELOW the three legs, under a header, at the
          bottom of a tab. The number a creator opens this page for was the
          quietest thing on it. EarningsHero inverts that: total first and
          largest, legs beneath it, and the Preview marker scaled up to match
          so the prominence does not outrun the provenance. */}
      <EarningsHero earnings={e} dexFeeLabel={DEX_CREATOR_FEE_LABEL} />
      <div className="mt-3 flex items-start gap-2 rounded-xl border border-ink-700 bg-ink-900/50 p-3 text-[11px] leading-relaxed text-ink-400">
        <Info size={14} className="mt-0.5 shrink-0 text-ink-500" />
        <span>
          Bonding-curve trades currently pay the full fee to the platform treasury — your
          curve earnings are realized only if Big Red is on (as buyback + LP). DEX creator
          fees settle straight to your wallet per-trade, so the figure above is estimated
          from volume, not a ledger.
        </span>
      </div>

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

function EarningCard({
  label,
  value,
  tag,
  tagClass,
  note,
}: {
  label: string;
  value: string;
  tag: string;
  tagClass: string;
  note: string;
}) {
  return (
    <div className={cn(CARD, "p-4")}>
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] text-ink-500">{label}</span>
        <span className={cn("rounded-full border px-2 py-0.5 text-[9px] font-bold uppercase tracking-wider", tagClass)}>
          {tag}
        </span>
      </div>
      <div className="mt-1 text-[20px] font-extrabold tabular-nums text-white">{value}</div>
      <div className="mt-0.5 text-[11px] text-ink-500">{note}</div>
    </div>
  );
}

/* ── Tools panel ───────────────────────────────────────────────────── */

const TOOLS: {
  icon: typeof Radio;
  rgb: string;
  title: string;
  desc: string;
  href: string;
}[] = [
  { icon: Radio, rgb: "251,113,133", title: "Go live", desc: "Start a stream or Space, accept Super Chats", href: "/streams/new" },
  { icon: TrendingUp, rgb: "74,222,128", title: "Thesis markets", desc: "Create and resolve markets on your token", href: "/prediction-markets" },
  { icon: Bot, rgb: "96,165,250", title: "Tokenized agent", desc: "Configure your token's Max AI agent", href: "/launchpad?create=presale" },
  { icon: Megaphone, rgb: "251,191,36", title: "Callouts", desc: "Broadcast a callout to your holders", href: "/launchpad" },
  { icon: Users, rgb: "167,139,250", title: "Organization", desc: "Manage your org profile and badge", href: "/orgs" },
  { icon: Plus, rgb: "74,222,128", title: "Launch a token", desc: "Create a new coin or pre-sale", href: "/launchpad" },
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
        <LaunchesTable launches={data.launches} onManage={onManage} showFeatures />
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

/* ── Golden Hour panel (round 31) ──────────────────────────────────
 * Per-token timing controls for the Golden Hour add-on (1h/day window
 * with zero creator rewards — the launch-time opt-in persisted on
 * TokenLaunch.goldenHour). The ENABLED flag is real; the daily window
 * TIMING has no backing field or on-chain mirror yet, so the schedule
 * controls are captured intent (local state, "Wiring pending") in the
 * exact idiom of BigRedPanel. */

export function GoldenHourPanel({
  launch,
  preview,
}: {
  launch: CreatorLaunchVM;
  /** True when the launch itself is demo data. */
  preview?: boolean;
}) {
  // Captured-intent local state — nothing persists yet (no timing field).
  const [startHour, setStartHour] = useState(18); // UTC
  const endHour = (startHour + 1) % 24;
  const fmtH = (h: number) => `${String(h).padStart(2, "0")}:00`;

  if (!launch.features.goldenHour) {
    return (
      <div className="space-y-3">
        <GoldenHourHeader launch={launch} preview={preview} />
        <EmptyState
          icon={<Sun size={22} />}
          title="Golden Hour isn't enabled on this launch"
          body="Golden Hour is a launch-time add-on — a daily one-hour window where creator rewards drop to zero to spike volume. It can't be switched on after launch."
        />
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <GoldenHourHeader launch={launch} preview={preview} />
      <div className={cn(CARD, "p-5")}>
        <p className="max-w-md text-[13px] leading-relaxed text-ink-400">
          One hour every day, <b className="text-ink-200">creator rewards drop to
          zero</b> on ${launch.ticker} — traders keep the full spread, which
          concentrates volume into your window. Pick when it fires.
        </p>

        {/* Window picker — start hour (UTC), fixed 1h duration. */}
        <div className="mt-5 grid gap-3 sm:grid-cols-3">
          <div className="rounded-xl p-3">
            <label
              htmlFor="gh-start"
              className="text-[11px] text-ink-500"
            >
              Daily start (UTC)
            </label>
            <select
              id="gh-start"
              value={startHour}
              onChange={(e) => setStartHour(Number(e.target.value))}
              className="mt-1 w-full rounded-lg border border-ink-700 bg-ink-900 px-2 py-1.5 text-[14px] font-bold tabular-nums text-white outline-none focus:border-green-400/50"
            >
              {Array.from({ length: 24 }, (_, h) => (
                <option key={h} value={h}>
                  {fmtH(h)}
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
            <div className="text-[11px] text-ink-500">Next window</div>
            <div className="mt-1.5 text-[14px] font-bold tabular-nums text-amber-300">
              {fmtH(startHour)}–{fmtH(endHour)} UTC
            </div>
          </div>
        </div>

        {/* 24h strip — the hour band visualized. */}
        <div className="mt-5">
          <div className="mb-1.5 flex items-center justify-between text-[11px] text-ink-500">
            <span>24h schedule</span>
            <span className="tabular-nums text-amber-300/90">
              ☀ {fmtH(startHour)}–{fmtH(endHour)}
            </span>
          </div>
          <div className="flex h-2.5 overflow-hidden rounded-full bg-ink-900">
            <div style={{ width: `${(startHour / 24) * 100}%` }} />
            <div
              className="rounded-full bg-amber-400"
              style={{ width: `${(1 / 24) * 100}%` }}
            />
          </div>
          <div className="mt-1 flex justify-between text-[10px] tabular-nums text-ink-600">
            <span>00:00</span>
            <span>12:00</span>
            <span>24:00</span>
          </div>
        </div>

        <div className="mt-4 flex flex-wrap gap-2">
          {/* Neutral (non-primary) pending style — the red primary flavor
              is the Big Red panel's idiom, wrong tone for Golden Hour. */}
          <PendingButton icon={<Sun size={15} />} label="Save window" />
        </div>

        <div className="mt-4 flex items-start gap-2 rounded-xl border border-ink-700 bg-ink-900/50 p-3 text-[11px] leading-relaxed text-ink-400">
          <Info size={14} className="mt-0.5 shrink-0 text-ink-500" />
          <span>
            The Golden Hour opt-in is stored on your launch today; the daily
            window time has no field or on-chain mirror yet, so this picker only
            previews a schedule — nothing is saved until the wiring ships.
          </span>
        </div>
      </div>
    </div>
  );
}

function GoldenHourHeader({
  launch,
  preview,
}: {
  launch: CreatorLaunchVM;
  preview?: boolean;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2.5">
      <Sun size={18} className="text-amber-400" />
      <h2 className="text-lg font-bold text-white">Golden Hour</h2>
      <span className="text-[12px] text-ink-500">· ${launch.ticker}</span>
      <span className="ml-auto flex items-center gap-2">
        {preview ? <DemoChip /> : null}
        <PendingChip />
      </span>
    </div>
  );
}

/* ── Engagement panel (round 31) ───────────────────────────────────
 * Cross-token engagement rollup. HONEST data split: holder counts are
 * REAL (indexer-cached on TokenLaunch); the social counters (hearts /
 * replies / reposts / calls) have NO launch-level store yet — the
 * launch-heart API is a standing TODO — so those figures are
 * deterministic demo values (mint-seeded, stable across renders) and
 * the section is flagged Preview until that backend lands. */

/** Deterministic per-mint pseudo-count so demo figures are stable. */
function seeded(mint: string, salt: number, max: number): number {
  let h = salt;
  for (let i = 0; i < mint.length; i++) h = (h * 31 + mint.charCodeAt(i)) >>> 0;
  return h % max;
}

export function EngagementPanel({ data }: { data: DashboardData }) {
  const rows = useMemo(
    () =>
      data.launches.map((l) => ({
        launch: l,
        hearts: seeded(l.mint, 7, 4200) + Math.round(l.holderCount * 1.4),
        replies: seeded(l.mint, 13, 900) + Math.round(l.holderCount * 0.3),
        reposts: seeded(l.mint, 29, 600) + Math.round(l.holderCount * 0.2),
        calls: seeded(l.mint, 41, 160),
      })),
    [data.launches]
  );
  const totals = useMemo(
    () =>
      rows.reduce(
        (a, r) => ({
          hearts: a.hearts + r.hearts,
          replies: a.replies + r.replies,
          reposts: a.reposts + r.reposts,
          calls: a.calls + r.calls,
          holders: a.holders + r.launch.holderCount,
        }),
        { hearts: 0, replies: 0, reposts: 0, calls: 0, holders: 0 }
      ),
    [rows]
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
      {/* Social counters have no launch-level read layer yet → always
          flagged preview (holders are the one real column). */}
      <SectionHeader title="Engagement" demo />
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
          calls are preview figures — token-level social counters land with the
          launch-engagement API, at which point this rollup reads live.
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
  value: number;
  rgb: string;
  /** True when the figure has a real read layer (holders). */
  real?: boolean;
}) {
  return (
    <div className="rounded-2xl bg-ink-900/60 p-3.5">
      <div className="flex items-center gap-1.5 text-[11px] text-ink-500">
        <span style={{ color: `rgb(${rgb})` }}>{icon}</span>
        {label}
        {!real ? (
          <span className="ml-auto rounded-full border border-ink-700 px-1.5 py-px text-[9px] font-bold uppercase tracking-wider text-ink-500">
            Preview
          </span>
        ) : null}
      </div>
      <div className="mt-1.5 text-[22px] font-extrabold tabular-nums text-white">
        {value.toLocaleString()}
      </div>
    </div>
  );
}

function EngCell({ value }: { value: number }) {
  return (
    <div className="text-right text-[12px] tabular-nums text-ink-300">
      {value.toLocaleString()}
    </div>
  );
}

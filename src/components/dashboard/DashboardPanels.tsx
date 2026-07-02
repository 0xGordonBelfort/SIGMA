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
import { useMemo, useState } from "react";
import Link from "next/link";
import {
  ArrowRight,
  Bot,
  Coins,
  Droplets,
  Flame,
  Info,
  Lock,
  Megaphone,
  Plus,
  Radio,
  Settings,
  Sparkles,
  TrendingUp,
  Users,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { formatSol } from "@/lib/diamonds/format";
import { formatUsd, formatCompactUsd } from "@/lib/portfolio/format";
import type {
  DashboardData,
  CreatorLaunchVM,
  LaunchPhase,
  LaunchFeatures,
} from "@/lib/dashboard/types";
import type { DashboardTab } from "./DashboardTabs";

/* ── Local formatters ──────────────────────────────────────────────── */

function fmtPrice(n: number | null): string {
  if (n == null) return "—";
  if (n >= 1) return "$" + n.toFixed(2);
  return "$" + n.toPrecision(2);
}

const CARD = "rounded-2xl border border-white/[0.08] bg-ink-800";
const ROW_HOVER = "transition-colors duration-150 hover:bg-white/[0.03]";

/* ── Shared primitives ─────────────────────────────────────────────── */

function TokenAvatar({
  ticker,
  colorRgb,
  size = 28,
}: {
  ticker: string;
  colorRgb: string;
  size?: number;
}) {
  return (
    <span
      aria-hidden
      className="grid shrink-0 place-items-center rounded-full text-[10px] font-bold text-white"
      style={{ width: size, height: size, background: `rgb(${colorRgb})` }}
    >
      {ticker.slice(0, 3)}
    </span>
  );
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
          className="rounded-md bg-ink-900/70 px-1.5 py-px text-[10px] font-semibold text-ink-300"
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
        <TokenAvatar ticker={launch.ticker} colorRgb={launch.colorRgb} />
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
            {launch.graduationPct}% <span className="text-ink-600">to grad</span>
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
      <button
        type="button"
        onClick={() => onManage(launch.mint)}
        aria-label={`Manage ${launch.ticker}`}
        className="grid h-8 w-8 place-items-center rounded-xl text-ink-400 transition-colors hover:bg-ink-700 hover:text-white"
      >
        <Settings size={16} />
      </button>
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
    <div className={cn(CARD, "divide-y divide-white/[0.05] overflow-hidden")}>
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
            <TokenAvatar ticker={l.ticker} colorRgb={l.colorRgb} size={18} />
            ${l.ticker}
          </button>
        );
      })}
    </div>
  );
}

/* ── Big Red Button settings panel (headline) ──────────────────────── */

export function BigRedPanel({
  launch,
  preview,
}: {
  launch: CreatorLaunchVM;
  /** True when the figures (e.g. accrued pot) are demo rather than real. */
  preview?: boolean;
}) {
  // Interactive local state — reflects the captured intent, but nothing here
  // persists or fires on-chain yet (program unwired; see "Wiring pending").
  const [enabled, setEnabled] = useState(launch.bigRed.enabled);
  const [buyback, setBuyback] = useState(launch.bigRed.buybackPct);

  const eligible = launch.phase !== "presale";
  const lp = 100 - buyback;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2.5">
        <span className="h-2.5 w-2.5 rounded-full bg-[#fb3b3b] shadow-[0_0_0_3px_rgba(251,59,59,0.18)]" />
        <h2 className="text-lg font-bold text-white">Big Red Button</h2>
        <span className="text-[12px] text-ink-500">· ${launch.ticker}</span>
        <span className="ml-auto flex items-center gap-2">
          {preview ? <DemoChip /> : null}
          <PendingChip />
        </span>
      </div>

      {!eligible ? (
        <EmptyState
          icon={<Flame size={22} />}
          title="Available after the curve goes live"
          body="Big Red redirects trading fees, so it activates once your token is trading — not during a fixed presale."
        />
      ) : (
        <div className={cn(CARD, "p-5")}>
          <div className="flex flex-wrap items-start justify-between gap-4">
            <p className="max-w-md text-[13px] leading-relaxed text-ink-400">
              Redirects your <b className="text-ink-200">0.45% creator fee</b> into an
              automated fund that buys back your token and adds two-sided liquidity —
              both delivered to your wallet.
            </p>
            <button
              type="button"
              onClick={() => setEnabled((v) => !v)}
              role="switch"
              aria-checked={enabled}
              className="inline-flex items-center gap-2 text-[13px] font-bold text-white"
            >
              <span
                className={cn(
                  "relative h-5 w-9 rounded-full transition-colors",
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
              {enabled ? "Enabled" : "Disabled"}
            </button>
          </div>

          {/* Buyback ↔ liquidity split */}
          <div className="mt-5">
            <div className="mb-1.5 flex items-center justify-between text-[11px] text-ink-500">
              <span>Buyback ↔ liquidity split</span>
              <span className="tabular-nums text-ink-400">{buyback}% / {lp}%</span>
            </div>
            <div className="mb-2 flex h-2.5 overflow-hidden rounded-full bg-ink-900">
              <div style={{ width: `${buyback}%`, background: "#fb3b3b" }} />
              <div style={{ width: `${lp}%`, background: "#a78bfa" }} />
            </div>
            <input
              type="range"
              min={0}
              max={100}
              step={5}
              value={buyback}
              onChange={(e) => setBuyback(Number(e.target.value))}
              disabled={!enabled}
              aria-label="Buyback share"
              className="w-full accent-[#fb3b3b] disabled:opacity-40"
            />
            <div className="mt-1.5 flex justify-between text-[11px] text-ink-400">
              <span><span className="text-[#fb7185]">●</span> {buyback}% buyback → your wallet</span>
              <span><span className="text-[#a78bfa]">●</span> {lp}% liquidity → your LP</span>
            </div>
          </div>

          {/* Trigger + pot */}
          <div className="mt-5 grid gap-3 sm:grid-cols-2">
            <div className="rounded-xl bg-ink-900/70 p-3">
              <div className="text-[11px] text-ink-500">Auto-fire trigger</div>
              <div className="mt-0.5 text-[14px] font-bold text-white">
                {launch.bigRed.mode === "TARGET_MCAP" && launch.bigRed.targetMcapUsd
                  ? `${formatCompactUsd(launch.bigRed.targetMcapUsd)} market cap`
                  : "Manual only"}
              </div>
            </div>
            <div className="rounded-xl bg-ink-900/70 p-3">
              <div className="text-[11px] text-ink-500">Accrued pot</div>
              <div className="mt-0.5 text-[14px] font-bold tabular-nums text-white">
                {formatSol(launch.bigRed.potSol)} ◎
              </div>
            </div>
          </div>

          {/* Actions (disabled until on-chain wiring lands) */}
          <div className="mt-4 flex flex-wrap gap-2">
            <PendingButton primary icon={<Flame size={15} />} label="Fire now" />
            <PendingButton icon={<Plus size={15} />} label="Top up" />
            <PendingButton icon={<Lock size={15} />} label="Reclaim" />
          </div>

          {/* Guardrails */}
          <div className="mt-4 flex items-start gap-2 rounded-xl border border-ink-700 bg-ink-900/50 p-3 text-[11px] leading-relaxed text-ink-400">
            <Info size={14} className="mt-0.5 shrink-0 text-ink-500" />
            <span>
              On-chain guardrails: each fire is capped at 0.5% of pool depth; auto-fire
              is one-shot and STANDARD-tier pools only (large pools fire manually).
              Controls here save your intent — execution unlocks once the program ships.
            </span>
          </div>
        </div>
      )}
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
        primary ? "bg-[#fb3b3b] text-white" : "bg-ink-900/70 text-ink-300 ring-1 ring-inset ring-white/5"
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
  if (launch.phase !== "graduated") {
    // Pre-graduation: no AMM pool yet — show curve progress.
    const pct = launch.graduationPct ?? 0;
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
            <span className="font-bold tabular-nums text-white">{pct}%</span>
          </div>
          <div className="h-2.5 overflow-hidden rounded-full bg-ink-900">
            <div className="h-full rounded-full bg-green-400" style={{ width: `${pct}%` }} />
          </div>
          <div className="mt-1.5 text-[11px] tabular-nums text-ink-500">
            {formatSol(launch.raisedSol)} / {formatSol(launch.graduationSol)} ◎ raised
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
              Add or withdraw your own LP. SOL-paired, two-sided.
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
            The initial graduation liquidity is permanently locked — you earn the 0.45%
            creator swap fee on it but can't withdraw it. Only LP you add yourself (or via
            Big Red) is withdrawable.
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

export function EarningsPanel({ data }: { data: DashboardData }) {
  const e = data.earnings;
  return (
    <section>
      {/* Earnings aggregation isn't wired yet regardless of whether launches are
          real, so this section is always flagged preview. */}
      <SectionHeader title="Earnings" demo />
      <div className="grid gap-2.5 sm:grid-cols-3">
        <EarningCard
          label="Super Chats"
          value={formatUsd(e.superChatsUsd)}
          tag="Tracked"
          tagClass="text-green-400 border-green-400/30"
          note="75% creator share, paid on stream"
        />
        <EarningCard
          label="Prediction fees"
          value={formatUsd(e.predictionFeesUsd)}
          tag="Tracked"
          tagClass="text-green-400 border-green-400/30"
          note="1% of resolved market pots"
        />
        <EarningCard
          label="DEX swap fees"
          value={formatUsd(e.dexFeesUsdEst)}
          tag="Estimated"
          tagClass="text-amber-400 border-amber-400/30"
          note="0.35% paid to your wallet, not ledgered"
        />
      </div>
      <div className={cn(CARD, "mt-4 flex items-center justify-between gap-3 p-4")}>
        <div className="text-[13px] text-ink-400">Total creator earnings</div>
        <div className="text-[22px] font-extrabold tabular-nums text-white">
          {formatUsd(e.total)}
        </div>
      </div>
      <div className="mt-3 flex items-start gap-2 rounded-xl border border-ink-700 bg-ink-900/50 p-3 text-[11px] leading-relaxed text-ink-400">
        <Info size={14} className="mt-0.5 shrink-0 text-ink-500" />
        <span>
          Bonding-curve trades currently pay the full fee to the platform treasury — your
          curve earnings are realized only if Big Red is on (as buyback + LP). DEX creator
          fees settle straight to your wallet per-trade, so the figure above is estimated
          from volume, not a ledger.
        </span>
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
  { icon: TrendingUp, rgb: "74,222,128", title: "Prediction markets", desc: "Create and resolve markets on your token", href: "/prediction-markets" },
  { icon: Bot, rgb: "96,165,250", title: "Tokenized agent", desc: "Configure your token's Max AI agent", href: "/pump-max" },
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
    <div className="space-y-8">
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
          <BigRedPanel launch={highlight} preview={data.demo} />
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

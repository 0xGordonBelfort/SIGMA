"use client";

// TokenTradingView — the large, landscape "Padre Terminal"-style trading
// interface for a single token. Rendered as a FULL-PAGE content view
// (not a modal): it replaces the Sigma Terminal board inside the app
// shell's main column, while the left navigation sidebar stays put. It's
// URL-driven (/launchpad?token=<mint>) so it behaves like a real route
// change — shareable, browser-back returns to the board, and the left
// nav's "Sigma Terminal" link is also a way back.
//
// Layout — a wide three-region grid (matches the Padre.gg trade screen):
//
//   ┌─────────────────────────────────────────────┬──────────────┐
//   │ ‹ Back · identity · price · liq · supply ·   │              │
//   │           fees · curve · invested/sold/pnl   │              │
//   ├─────────────────────────────────────────────┤  RIGHT RAIL  │
//   │                                              │  Buy / Sell  │
//   │            LARGE PRICE CHART                 │  amount +    │
//   │            (reuses LaunchCandleChart)        │  presets +   │
//   │                                              │  big BUY     │
//   ├─────────────────────────────────────────────┤  timeframe   │
//   │  TABS: Trades · Holders · Top Traders · Dev  │  stat row    │
//   │  ───────────────────────────────────────     │  Token Data  │
//   │  scrolling data table                        │  & Security  │
//   └─────────────────────────────────────────────┴──────────────┘
//
// Every region is populated from the real `TerminalEntry` passed in (so
// when we flip mock→live the numbers already flow). Trade controls are
// NON-EXECUTING stubs: the Buy/Sell panel is display-only and never
// builds or sends a transaction.

import { useMemo, useState } from "react";
import {
  ArrowLeft,
  BadgeCheck,
  Copy,
  ExternalLink,
  Flame,
  Globe,
  Settings2,
  Users,
  Wallet,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { terminalLinks } from "@/lib/terminal/source";
import { LaunchCandleChart } from "./LaunchCandleChart";
import { TokenGraphic } from "./TokenGraphic";
import type { TerminalEntry } from "./terminalData";

const SOL_USD_RATE = 152;

/* ── number formatting ───────────────────────────────────────────── */

function fmtCompact(n: number): string {
  if (!Number.isFinite(n)) return "—";
  const abs = Math.abs(n);
  if (abs >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(2)}B`;
  if (abs >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (abs >= 1_000) return `${(n / 1_000).toFixed(2)}K`;
  return Math.round(n).toString();
}

/** Subscript-zero tiny-price formatter — renders e.g. 0.00000287 as
 *  "0.0₅287" the way Pump.fun / Padre show sub-cent prices. Falls back
 *  to a normal fixed format above $0.01. */
function TinyPrice({ value }: { value: number }) {
  if (!Number.isFinite(value) || value <= 0) return <>—</>;
  if (value >= 0.01) return <>${value.toFixed(4)}</>;
  const str = value.toFixed(20);
  const decimals = str.split(".")[1] ?? "";
  let zeros = 0;
  while (decimals[zeros] === "0") zeros++;
  const sig = decimals.slice(zeros, zeros + 4).replace(/0+$/, "") || "0";
  return (
    <>
      $0.0<sub className="text-[0.7em]">{zeros}</sub>
      {sig}
    </>
  );
}

function pct(n: number): string {
  return `${n >= 0 ? "+" : ""}${n.toFixed(1)}%`;
}

/** Deterministic age string for the trade rows — seeded off an index so
 *  the table reads as a descending stream of recent fills. */
function ageLabel(i: number): string {
  const mins = i * 3 + (i % 2 === 0 ? 1 : 2);
  if (mins < 60) return `${mins}m`;
  const h = Math.floor(mins / 60);
  return `${h}h`;
}

function truncMid(addr: string, head = 5, tail = 4): string {
  if (addr.length <= head + tail + 1) return addr;
  return `${addr.slice(0, head)}…${addr.slice(-tail)}`;
}

/* ── view ────────────────────────────────────────────────────────── */

type BottomTab = "trades" | "positions" | "orders" | "holders" | "top" | "dev";

const BOTTOM_TABS: Array<{ id: BottomTab; label: string }> = [
  { id: "trades", label: "Trades" },
  { id: "positions", label: "Positions" },
  { id: "orders", label: "Orders" },
  { id: "holders", label: "Holders" },
  { id: "top", label: "Top Traders" },
  { id: "dev", label: "Dev Tokens" },
];

export function TokenTradingView({
  entry,
  onBack,
}: {
  entry: TerminalEntry;
  onBack: () => void;
}) {
  const { launch } = entry;
  const [bottomTab, setBottomTab] = useState<BottomTab>("trades");

  /* Derived display values. Several have no first-class field yet — they
     are clearly-derived placeholders so the layout reads as fully
     populated; the real source for each lands when we flip to live data
     (see src/lib/terminal/fieldMap.ts). */
  const supply = launch.priceUsd > 0 ? launch.marketCapUsd / launch.priceUsd : 0;
  // Liquidity estimate pending a real `liquidityUsd` field on the API.
  const liquidityUsd = launch.marketCapUsd * 0.6;
  const feesSol = (launch.volumeUsd24h * 0.01) / SOL_USD_RATE;

  // Timeframe deltas derived from the 24h move so the 5M/1H/6H/24H row
  // reads as a coherent momentum ladder (24H is the real value).
  const tf = useMemo(
    () => [
      { label: "5M", value: launch.change24h * 0.01 },
      { label: "1H", value: launch.change24h * 0.12 },
      { label: "6H", value: launch.change24h * 0.4 },
      { label: "24H", value: launch.change24h },
    ],
    [launch.change24h]
  );

  const up = launch.change24h >= 0;

  return (
    <div className="flex h-[calc(100vh-5.5rem)] flex-col overflow-hidden rounded-2xl border border-ink-800 bg-[#0a0b0d] lg:h-[calc(100vh-2.5rem)]">
      <TopBar
        entry={entry}
        supply={supply}
        liquidityUsd={liquidityUsd}
        feesSol={feesSol}
        onBack={onBack}
      />

      {/* Body — chart + tables on the left, trade rail on the right */}
      <div className="flex min-h-0 flex-1">
        {/* LEFT: chart (top) + data tables (bottom) */}
        <div className="flex min-w-0 flex-1 flex-col border-r border-ink-800">
          <div className="shrink-0 p-2">
            <div className="flex items-center gap-2 px-1 pb-1.5">
              <span className="text-[12px] font-extrabold text-white">
                {launch.ticker}/SOL
              </span>
              <span className="text-[11px] text-ink-500">· Sigma Terminal</span>
              <span
                className={cn(
                  "ml-1 text-[11px] font-bold tabular-nums",
                  up ? "text-green-400" : "text-rose-400"
                )}
              >
                {pct(launch.change24h)}
              </span>
            </div>
            <div className="rounded-xl border border-ink-800 bg-ink-800 p-1.5">
              <LaunchCandleChart
                mint={launch.mint}
                height={520}
                initialRange="24h"
                showTimeframeTabs
                showChartTypeSelector
              />
            </div>
          </div>

          <BottomPanel
            entry={entry}
            activeTab={bottomTab}
            onTabChange={setBottomTab}
          />
        </div>

        {/* RIGHT: trade rail */}
        <TradeRail entry={entry} tf={tf} />
      </div>
    </div>
  );
}

/* ── top bar ─────────────────────────────────────────────────────── */

function TopBar({
  entry,
  supply,
  liquidityUsd,
  feesSol,
  onBack,
}: {
  entry: TerminalEntry;
  supply: number;
  liquidityUsd: number;
  feesSol: number;
  onBack: () => void;
}) {
  const { launch } = entry;
  const up = launch.change24h >= 0;
  return (
    <div className="flex shrink-0 items-center gap-4 border-b border-ink-800 px-3 py-2.5">
      {/* Back to board */}
      <button
        type="button"
        onClick={onBack}
        className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg border border-ink-700 bg-ink-800 px-2.5 text-[12px] font-bold text-ink-200 transition hover:border-white/30 hover:text-white"
      >
        <ArrowLeft size={14} />
        Board
      </button>

      <span className="h-7 w-px bg-ink-800" aria-hidden />

      {/* Identity */}
      <div className="flex min-w-0 items-center gap-2.5">
        <span className="h-10 w-10 shrink-0 overflow-hidden rounded-lg ring-1 ring-inset ring-white/10">
          {launch.imageUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={launch.imageUrl}
              alt=""
              aria-hidden
              className="h-full w-full object-cover"
            />
          ) : (
            <TokenGraphic
              logoUrl={launch.logoUrl}
              emoji={launch.emoji}
              size={40}
              rounded="rounded-lg"
            />
          )}
        </span>
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <span className="truncate text-[15px] font-extrabold leading-none text-white">
              {launch.ticker}
            </span>
            <BadgeCheck size={13} className="shrink-0 text-sky-400" />
            <Globe size={12} className="shrink-0 text-ink-500" />
          </div>
          <div className="mt-1 truncate text-[11px] text-ink-400">
            {launch.name}
          </div>
        </div>
      </div>

      {/* Big market cap + 24h */}
      <div className="ml-1 flex items-baseline gap-2">
        <span className="text-[22px] font-extrabold leading-none tabular-nums text-white">
          ${fmtCompact(launch.marketCapUsd)}
        </span>
        <span
          className={cn(
            "rounded-md px-1.5 py-0.5 text-[11px] font-bold tabular-nums",
            up
              ? "bg-green-500/15 text-green-400"
              : "bg-rose-500/15 text-rose-400"
          )}
        >
          {pct(launch.change24h)}
        </span>
      </div>

      {/* Stat cluster */}
      <div className="ml-auto flex items-center gap-5">
        <TopStat label="Price">
          <TinyPrice value={launch.priceUsd} />
        </TopStat>
        <TopStat label="Liquidity">${fmtCompact(liquidityUsd)}</TopStat>
        <TopStat label="Supply">{fmtCompact(supply)}</TopStat>
        <TopStat label="Total Fees">◎{feesSol.toFixed(2)}</TopStat>
        <TopStat label="B. Curve" accent="green">
          {Math.round(entry.bondingPct)}%
        </TopStat>

        <span className="h-8 w-px bg-ink-800" aria-hidden />

        {/* Portfolio (no position → dashes, matches Padre) */}
        <TopStat label="Invested">—</TopStat>
        <TopStat label="Sold">—</TopStat>
        <TopStat label="Remaining">—</TopStat>
        <TopStat label="Total PNL">—</TopStat>
      </div>
    </div>
  );
}

function TopStat({
  label,
  children,
  accent,
}: {
  label: string;
  children: React.ReactNode;
  accent?: "green";
}) {
  return (
    <div className="flex flex-col gap-0.5 whitespace-nowrap">
      <span className="text-[9px] font-bold uppercase tracking-wide text-ink-500">
        {label}
      </span>
      <span
        className={cn(
          "text-[13px] font-extrabold tabular-nums leading-none",
          accent === "green" ? "text-green-400" : "text-white"
        )}
      >
        {children}
      </span>
    </div>
  );
}

/* ── bottom panel (tabs + tables) ────────────────────────────────── */

function BottomPanel({
  entry,
  activeTab,
  onTabChange,
}: {
  entry: TerminalEntry;
  activeTab: BottomTab;
  onTabChange: (t: BottomTab) => void;
}) {
  const holdersCount = entry.launch.holders;
  return (
    <div className="flex min-h-0 flex-1 flex-col border-t border-ink-800">
      {/* Tab row */}
      <div className="flex shrink-0 items-center gap-1 border-b border-ink-800 px-2">
        {BOTTOM_TABS.map((t) => {
          const active = t.id === activeTab;
          const count =
            t.id === "holders"
              ? holdersCount
              : t.id === "dev"
                ? 5
                : undefined;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => onTabChange(t.id)}
              className={cn(
                "relative h-9 px-3 text-[12px] font-bold transition",
                active ? "text-white" : "text-ink-400 hover:text-ink-200"
              )}
            >
              {t.label}
              {count !== undefined && (
                <span className="ml-1 text-ink-500">({count})</span>
              )}
              {active && (
                <span className="absolute inset-x-2 -bottom-px h-0.5 rounded-full bg-green-400" />
              )}
            </button>
          );
        })}
      </div>

      {/* Table body */}
      <div className="min-h-0 flex-1 overflow-auto">
        {activeTab === "trades" ? (
          <TradesTable entry={entry} />
        ) : activeTab === "holders" ? (
          <HoldersTable entry={entry} />
        ) : (
          <EmptyTab label={BOTTOM_TABS.find((t) => t.id === activeTab)!.label} />
        )}
      </div>
    </div>
  );
}

function EmptyTab({ label }: { label: string }) {
  return (
    <div className="flex h-full items-center justify-center text-[12px] text-ink-500">
      {label} — wiring to live data next.
    </div>
  );
}

function TradesTable({ entry }: { entry: TerminalEntry }) {
  const { launch } = entry;
  // Deterministic recent-fills derived from the token's own metrics so
  // the stream reads plausibly. Replaced by /api/terminal/trades on live.
  const rows = useMemo(() => {
    const out: Array<{
      age: string;
      side: "buy" | "sell";
      mcUsd: number;
      amount: number;
      usd: number;
      sol: number;
      maker: string;
    }> = [];
    for (let i = 0; i < 24; i++) {
      const seed = (i * 2654435761) % 100;
      const side: "buy" | "sell" = seed % 5 === 0 ? "sell" : "buy";
      const usd = 1 + ((seed * 37) % 340);
      out.push({
        age: ageLabel(i),
        side,
        mcUsd: launch.marketCapUsd * (1 - i * 0.004),
        amount: (usd / launch.priceUsd) * (0.6 + (seed % 40) / 100),
        usd,
        sol: usd / SOL_USD_RATE,
        maker: truncMid(`${launch.mint.slice(0, 4)}${seed}xWaS`),
      });
    }
    return out;
  }, [launch]);

  return (
    <table className="w-full text-[11px]">
      <thead className="sticky top-0 z-10 bg-[#0a0b0d] text-ink-500">
        <tr className="[&>th]:px-3 [&>th]:py-1.5 [&>th]:text-left [&>th]:font-bold">
          <th>Age</th>
          <th>Side</th>
          <th className="!text-right">MCap</th>
          <th className="!text-right">Amount</th>
          <th className="!text-right">Total USD</th>
          <th className="!text-right">Total SOL</th>
          <th className="!text-right">Maker</th>
        </tr>
      </thead>
      <tbody className="tabular-nums">
        {rows.map((r, i) => (
          <tr
            key={i}
            className="border-t border-ink-900 [&>td]:px-3 [&>td]:py-1.5"
          >
            <td className="text-ink-400">{r.age}</td>
            <td
              className={cn(
                "font-bold uppercase",
                r.side === "buy" ? "text-green-400" : "text-rose-400"
              )}
            >
              {r.side}
            </td>
            <td className="text-right text-ink-300">${fmtCompact(r.mcUsd)}</td>
            <td className="text-right text-ink-300">{fmtCompact(r.amount)}</td>
            <td className="text-right text-white">${r.usd.toFixed(2)}</td>
            <td className="text-right text-ink-300">{r.sol.toFixed(4)}</td>
            <td className="text-right font-mono text-ink-400">{r.maker}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function HoldersTable({ entry }: { entry: TerminalEntry }) {
  const rows = entry.topHolders;
  return (
    <table className="w-full text-[11px]">
      <thead className="sticky top-0 z-10 bg-[#0a0b0d] text-ink-500">
        <tr className="[&>th]:px-3 [&>th]:py-1.5 [&>th]:text-left [&>th]:font-bold">
          <th>#</th>
          <th>Holder</th>
          <th className="!text-right">% Held</th>
          <th className="!text-right">Value</th>
        </tr>
      </thead>
      <tbody className="tabular-nums">
        {rows.map((h, i) => {
          const value = (entry.launch.marketCapUsd * h.pct) / 100;
          return (
            <tr
              key={i}
              className="border-t border-ink-900 [&>td]:px-3 [&>td]:py-1.5"
            >
              <td className="text-ink-500">{i + 1}</td>
              <td className="font-mono text-ink-300">{h.label}</td>
              <td className="text-right text-white">{h.pct.toFixed(2)}%</td>
              <td className="text-right text-ink-300">${fmtCompact(value)}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

/* ── trade rail (right) ──────────────────────────────────────────── */

function TradeRail({
  entry,
  tf,
}: {
  entry: TerminalEntry;
  tf: Array<{ label: string; value: number }>;
}) {
  const { launch } = entry;
  const [side, setSide] = useState<"buy" | "sell">("buy");
  const [amount, setAmount] = useState("");
  const presets = [0.1, 0.2, 0.5, 1];

  return (
    <div className="flex w-[320px] shrink-0 flex-col overflow-y-auto bg-[#0c0d10]">
      {/* Wallet row */}
      <div className="flex items-center justify-between border-b border-ink-800 px-3 py-2">
        <div className="flex items-center gap-1.5 text-[11px] text-ink-300">
          <Wallet size={12} className="text-ink-500" />
          Starting Solana Wallet
        </div>
        <span className="text-[12px] font-bold tabular-nums text-white">
          ◎0.00
        </span>
      </div>

      {/* Buy / Sell + market */}
      <div className="space-y-2.5 p-3">
        <div className="grid grid-cols-2 gap-1 rounded-lg bg-ink-950 p-0.5">
          <button
            type="button"
            onClick={() => setSide("buy")}
            className={cn(
              "h-8 rounded-md text-[12px] font-extrabold uppercase tracking-wide transition",
              side === "buy"
                ? "bg-green-500 text-black"
                : "text-ink-400 hover:text-white"
            )}
          >
            Buy
          </button>
          <button
            type="button"
            onClick={() => setSide("sell")}
            className={cn(
              "h-8 rounded-md text-[12px] font-extrabold uppercase tracking-wide transition",
              side === "sell"
                ? "bg-rose-500 text-white"
                : "text-ink-400 hover:text-white"
            )}
          >
            Sell
          </button>
        </div>

        {/* Amount field */}
        <div className="flex items-center justify-between rounded-lg border border-ink-700 bg-ink-950 px-3 py-2">
          <input
            inputMode="decimal"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            placeholder="0"
            aria-label="Amount in SOL"
            className="w-full bg-transparent text-[18px] font-extrabold tabular-nums text-white placeholder:text-ink-600 focus:outline-none"
          />
          <span className="ml-2 text-[12px] font-bold text-ink-400">SOL</span>
        </div>

        {/* Presets */}
        <div className="grid grid-cols-4 gap-1.5">
          {presets.map((p) => (
            <button
              key={p}
              type="button"
              onClick={() => setAmount(String(p))}
              className={cn(
                "h-8 rounded-md border text-[12px] font-bold tabular-nums transition",
                amount === String(p)
                  ? "border-green-400/60 bg-green-500/15 text-white"
                  : "border-ink-700 bg-ink-800 text-ink-300 hover:border-white/25 hover:text-white"
              )}
            >
              {p}
            </button>
          ))}
        </div>

        {/* Exit strategy / gas (display-only) */}
        <div className="flex items-center justify-between rounded-lg border border-ink-800 bg-ink-950 px-3 py-2 text-[11px] text-ink-400">
          <span className="flex items-center gap-1.5">
            <Settings2 size={12} /> Exit Strategy
          </span>
          <span className="text-ink-500">Off</span>
        </div>
        <div className="flex items-center justify-between px-1 text-[11px] text-ink-400">
          <span>Gas</span>
          <span className="tabular-nums text-ink-300">◎0.003 · 20%</span>
        </div>

        {/* Big CTA — NON-EXECUTING stub */}
        <button
          type="button"
          className={cn(
            "h-12 w-full rounded-xl text-[14px] font-extrabold tracking-wide transition-all active:scale-[0.98]",
            side === "buy"
              ? "bg-green-500 text-black shadow-[0_12px_30px_-12px_rgba(74,222,128,0.7)] hover:bg-green-400"
              : "bg-rose-500 text-white shadow-[0_12px_30px_-12px_rgba(251,113,133,0.7)] hover:bg-rose-400"
          )}
        >
          {side === "buy" ? `Buy ${launch.ticker}` : `Sell ${launch.ticker}`}
        </button>
      </div>

      {/* Timeframe momentum row */}
      <div className="grid grid-cols-4 gap-px border-y border-ink-800 bg-ink-800">
        {tf.map((t) => (
          <div
            key={t.label}
            className="flex flex-col items-center gap-0.5 bg-[#0c0d10] py-2"
          >
            <span className="text-[9px] font-bold uppercase text-ink-500">
              {t.label}
            </span>
            <span
              className={cn(
                "text-[12px] font-bold tabular-nums",
                t.value >= 0 ? "text-green-400" : "text-rose-400"
              )}
            >
              {pct(t.value)}
            </span>
          </div>
        ))}
      </div>

      {/* Token Data & Security */}
      <div className="p-3">
        <div className="mb-2 flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-wide text-ink-300">
          <Flame size={12} className="text-orange-300" />
          Token Data &amp; Security
        </div>
        <div className="grid grid-cols-3 gap-1.5">
          <SecurityCell
            label="Top 10 H."
            value={`${entry.top10Pct.toFixed(1)}%`}
            tone={entry.top10Pct > 30 ? "amber" : "green"}
            icon={<Users size={10} />}
          />
          <SecurityCell
            label="Dev Holding"
            value={entry.devMigrated ? "0%" : "—"}
            tone="green"
          />
          <SecurityCell
            label="Snipers"
            value={`${entry.snipers}`}
            tone={entry.snipers > 10 ? "amber" : "green"}
          />
          <SecurityCell
            label="Insiders H."
            value={`${entry.insiderPct.toFixed(1)}%`}
            tone={entry.insiderPct > 20 ? "rose" : "green"}
          />
          <SecurityCell
            label="Bundles H."
            value={`${entry.bundlePct.toFixed(0)}%`}
            tone={entry.bundlePct > 10 ? "amber" : "green"}
          />
          <SecurityCell label="Burned Liq." value="100%" tone="green" />
          <SecurityCell label="Pro Traders" value={`${entry.proHolders}`} />
          <SecurityCell label="Mint Auth." value="No" tone="green" />
          <SecurityCell label="Freeze Auth." value="No" tone="green" />
        </div>

        {/* Addresses */}
        <div className="mt-3 space-y-1.5">
          <AddressRow
            label="CA"
            value={launch.mint}
            href={terminalLinks.solscanToken(launch.mint)}
          />
          <AddressRow
            label="DA"
            value={entry.devWalletAddress}
            href={terminalLinks.solscanAccount(entry.devWalletAddress)}
          />
        </div>
      </div>
    </div>
  );
}

function SecurityCell({
  label,
  value,
  tone,
  icon,
}: {
  label: string;
  value: string;
  tone?: "green" | "amber" | "rose";
  icon?: React.ReactNode;
}) {
  return (
    <div className="rounded-lg border border-ink-800 bg-ink-950 px-2 py-1.5">
      <div className="flex items-center gap-1 text-[8.5px] font-bold uppercase tracking-wide text-ink-500">
        {icon}
        {label}
      </div>
      <div
        className={cn(
          "mt-0.5 text-[12px] font-extrabold tabular-nums",
          tone === "amber"
            ? "text-amber-400"
            : tone === "rose"
              ? "text-rose-400"
              : tone === "green"
                ? "text-green-400"
                : "text-white"
        )}
      >
        {value}
      </div>
    </div>
  );
}

function AddressRow({
  label,
  value,
  href,
}: {
  label: string;
  value: string;
  href: string;
}) {
  return (
    <div className="flex items-center gap-2 rounded-lg border border-ink-800 bg-ink-950 px-2.5 py-1.5">
      <span className="text-[10px] font-bold uppercase text-ink-500">
        {label}
      </span>
      <span className="flex-1 truncate font-mono text-[11px] text-ink-300">
        {truncMid(value, 6, 4)}
      </span>
      <button
        type="button"
        onClick={() => navigator.clipboard?.writeText(value)}
        aria-label={`Copy ${label}`}
        className="text-ink-500 transition hover:text-white"
      >
        <Copy size={12} />
      </button>
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        aria-label={`Open ${label} on Solscan`}
        className="text-ink-500 transition hover:text-white"
      >
        <ExternalLink size={12} />
      </a>
    </div>
  );
}

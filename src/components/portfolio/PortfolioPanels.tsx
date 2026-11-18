"use client";

// PortfolioPanels — the presentational bodies for each Portfolio tab plus the
// small primitives they share (token avatar, phase badge, holding / LP / activity
// rows, collectible card). Kept presentational: every panel takes a PortfolioData
// slice and renders it, so swapping the demo fallback for a real assembler later
// touches only the data layer, not these components.
//
// House grammar throughout: rounded-2xl ink-800 cards, hairline white/8 borders,
// translate-only hover lift, tabular-nums on every figure. The collectible media
// reuses the real TierDiamondVideo so a portfolio diamond plays the same clip it
// does on the Market.
import { useMemo, useState } from "react";
import Link from "next/link";
import {
  ArrowDownLeft,
  ArrowUpRight,
  ArrowRight,
  BadgeCheck,
  Coins,
  Droplets,
  Gem,
  Minus,
  Plus,
  Radar,
  UserPlus,
  Zap,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { TokenArt } from "@/components/ui/TokenArt";
import { TierDiamondVideo } from "@/components/diamonds/TierDiamondVideo";
import { TIERS, TIER_LIST, serialTag, type DiamondTier } from "@/lib/diamonds/tiers";
import { VAULT_COST_BY_TIER, VAULT_COST_MAX } from "@/lib/diamonds/vault";
import { useUsdDisplay } from "@/lib/launchpad/usdDisplay";
import { InlineError } from "@/components/wallet/PanelDashboardTab";
import { formatUsd, formatUsd2, formatPct, deltaColor } from "@/lib/portfolio/format";
import type {
  PortfolioData,
  TokenHoldingVM,
  LpPositionVM,
  ActivityVM,
  ActivityKind,
  PortfolioPnlVM,
  PortfolioRewardsVM,
  CollectibleVM,
  NftCollectibleVM,
} from "@/lib/portfolio/types";
import type { PortfolioTab } from "./PortfolioTabs";

/* ── Shared primitives ─────────────────────────────────────────────── */

/** Thin shim over the shared TokenArt.
 *
 *  ⚠️ THIS ONE ALREADY RENDERED REAL LOGOS — but with `rounded-avatar`, so a
 *  holding WITH a logo was round while the same holding's fallback was
 *  square. Two shapes for one slot. TokenArt uses `.avatar-square` for both.
 *  `colorRgb` is accepted and ignored; see the note in DashboardPanels. */
function TokenAvatar({
  ticker,
  logoUrl,
  size = 30,
}: {
  ticker: string;
  colorRgb?: string;
  logoUrl?: string | null;
  size?: number;
}) {
  return <TokenArt ticker={ticker} logoUrl={logoUrl} size={size} />;
}


/** "Demo" chip for sections backed by the fallback rather than real positions. */
function DemoChip() {
  return (
    <span className="rounded-full border border-ink-700 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-ink-500">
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

/* ── Token holding row ─────────────────────────────────────────────── */

export function TokenRow({
  holding,
  withPnl,
}: {
  holding: TokenHoldingVM;
  /** Show the cost-basis / P&L column. Ignored when the row carries no cost
   *  basis (the real read layer has none — see TokenHoldingVM). */
  withPnl?: boolean;
}) {
  const hasPnl =
    withPnl && holding.costBasisUsd != null && holding.pnlUsd != null;
  return (
    <div className={cn("flex items-center gap-2.5 px-3 py-2.5", ROW_HOVER)}>
      {/* 2x (founder 2026-10-11). TokenAvatar's default is 30; Top Holdings
          carries the page's largest token art at 60. */}
      <TokenAvatar
        ticker={holding.ticker}
        colorRgb={holding.colorRgb}
        logoUrl={holding.logoUrl}
        size={60}
      />
      <div className="min-w-0 flex-1">
        {/* ⚠️ NO "LIVE" PILL HERE, AND DO NOT PUT THE PHASE ONE BACK.
            This rendered <PhaseBadge phase={holding.phase} />, and
            TokenPhase is "presale" | "live" | "graduated" — the TOKEN'S
            LAUNCH PHASE. So a token that was merely trading showed a `live`
            chip beside its ticker, which reads as "this creator is live
            streaming". Two unrelated meanings on one word, and the holdings
            list is the worst place for it: the whole row is about a position,
            not a broadcast.

            WHEN A REAL LIVE PILL BELONGS HERE it is `LiveBadge`
            (components/ui/LiveBadge.tsx) — Sigma's one LIVE indicator, used
            by the live strip, stream cards and stream rooms. Not a bespoke
            span: that is how this drifted in the first place.

            ⚠️ IT CANNOT BE WIRED YET. TokenHoldingVM carries no streaming
            field at all — mint, ticker, name, logoUrl, colorRgb,
            balanceLabel, phase, prices and P&L, and nothing about whether the
            creator is broadcasting. Showing LiveBadge would need that fact on
            the view model first; until then the honest row shows no pill. */}
        <div className="flex items-center gap-1.5 text-[13px] font-bold text-white">
          <span className="truncate">${holding.ticker}</span>
        </div>
        <div className="truncate text-[12px] tabular-nums text-ink-400">{holding.balanceLabel}</div>
      </div>
      {hasPnl ? (
        <div className="hidden min-w-[192px] shrink-0 text-right sm:block">
          {/* MIN-WIDTH, NOT A FIXED w-48. Measured on /portfolio-preview: the
              BONK row needs 212px — "Avg entry $0.0000133 Initial $8,240" —
              and a hard 192px track let it overflow toward the P&L figure. A
              sub-cent entry is NORMAL here (a 620M-token bag), so the widest
              case is the common case, not an edge. The floor still holds the
              labels on one eyeline across rows, and the P&L column after this
              stays pinned to the row's right edge, so a row that grows past
              the floor shifts only its own text leftward.

              ⚠️ ONE LINE, ORIGINAL EYELINE. The previous pass stacked two
              labelled metrics and pushed the whole right-hand column down —
              "cost basis" is two words and "average entry price" is three,
              and neither fits beside its figure at this width. Reverted to
              the single 12px line it was, with both figures on it.

              Labels are the founder's: "Avg entry" first, then "Initial" —
              both ink-500 against the ink-400 figures, same font as before. */}
          <div className="whitespace-nowrap text-[12px] tabular-nums text-ink-400">
            {holding.avgEntryUsd != null && (
              <>
                <span className="text-ink-500">Avg entry</span>{" "}
                {/* Sub-cent entries are normal on a 620M-token bag, so this
                    cannot go through formatUsd's 2dp rounding — BONK at
                    $0.0000133 would print "$0.00", a wrong number rather
                    than a rounded one. */}
                {holding.avgEntryUsd < 0.01
                  ? `$${holding.avgEntryUsd.toPrecision(3)}`
                  : formatUsd2(holding.avgEntryUsd)}{" "}
              </>
            )}
            <span className="text-ink-500">Initial</span>{" "}
            {formatUsd(holding.costBasisUsd!)}
          </div>
          <div
            className={cn(
              "text-[13px] font-bold tabular-nums",
              deltaColor(holding.pnlUsd!)
            )}
          >
            {holding.pnlUsd! >= 0 ? "+" : "−"}
            {formatUsd(Math.abs(holding.pnlUsd!))}
            {holding.pnlPct != null ? (
              <span className="ml-1 font-semibold opacity-80">
                {formatPct(holding.pnlPct)}
              </span>
            ) : null}
          </div>
        </div>
      ) : null}
      <div className="text-right">
        {/* An UNPRICED holding (no indexed price yet) is a real position
            with an unknown value: "—", never a confident $0 / +0.0%. */}
        <div
          className="text-[15px] font-extrabold tabular-nums text-white"
          title={holding.unpriced ? "Not priced yet" : undefined}
        >
          {holding.unpriced ? "\u2014" : formatUsd(holding.valueUsd)}
        </div>
        {/* ⚠️ A PERCENTAGE IS A METRIC, NOT A CAPTION. 11px semibold was the
            same weight as the muted notes beside it, so the figure people
            actually scan for read as secondary text. tabular-nums so a column
            of them aligns. Same change on the LP APR below. */}
        {holding.unpriced ? (
          <div className="text-[13px] font-bold tabular-nums text-ink-500">not priced yet</div>
        ) : (
          <div className={cn("text-[13px] font-bold tabular-nums", deltaColor(holding.change24hPct))}>
            {formatPct(holding.change24hPct)}
          </div>
        )}
      </div>
    </div>
  );
}

/* ── P&L summary ───────────────────────────────────────────────────── */

/** Cost basis / unrealized / realized roll-up. Rendered only when the view
 *  model carries `pnl` — the real read layers never do, so a real portfolio
 *  shows no invented entry price. */
export function PnlSummary({ pnl }: { pnl: PortfolioPnlVM }) {
  return (
    <div className={cn(CARD, "grid gap-px overflow-hidden sm:grid-cols-4")}>
      <PnlCell label="Cost basis" value={formatUsd(pnl.costBasisUsd)} />
      <PnlCell
        label="Unrealized P&L"
        value={`${pnl.unrealizedUsd >= 0 ? "+" : "−"}${formatUsd(Math.abs(pnl.unrealizedUsd))}`}
        sub={formatPct(pnl.unrealizedPct)}
        valueClass={deltaColor(pnl.unrealizedUsd)}
      />
      <PnlCell
        label="Realized P&L"
        value={`${pnl.realizedUsd >= 0 ? "+" : "−"}${formatUsd(Math.abs(pnl.realizedUsd))}`}
        sub="lifetime, closed positions"
        valueClass={deltaColor(pnl.realizedUsd)}
      />
      <PnlCell
        label="Best / worst"
        value={`$${pnl.bestTicker} / $${pnl.worstTicker}`}
        sub="by return"
      />
    </div>
  );
}

function PnlCell({
  label,
  value,
  sub,
  valueClass,
}: {
  label: string;
  value: string;
  sub?: string;
  valueClass?: string;
}) {
  return (
    /* Literal hex for CARD's stated reason — ink-800 renders #242429 on the
       preview routes, a cool zinc beside the warm bubbles. */
    <div className="bg-[#151815] p-4">
      <div className="text-[11px] text-ink-500">{label}</div>
      <div
        className={cn(
          "mt-1 text-[18px] font-extrabold tabular-nums",
          valueClass ?? "text-white"
        )}
      >
        {value}
      </div>
      <div className="mt-0.5 text-[11px] text-ink-500">{sub ?? " "}</div>
    </div>
  );
}

/* ── Rewards & earnings strip ──────────────────────────────────────── */

/** The money the viewer EARNS rather than holds. Every figure comes from
 *  lib/portfolio/demoStory, the same module /dashboard reads, so the two pages
 *  quote one set of numbers. Hidden entirely when `rewards` is absent. */
export function RewardsStrip({ rewards }: { rewards: PortfolioRewardsVM }) {
  return (
    // ⚠️ FOUR-UP ONLY AT xl (founder, 2026-10-10: "twice as big or more. Big
    // numbers, prominent, not stretched thin"). Two-up below that, so each
    // card is wide enough to carry a 38px figure instead of four thin columns
    // sharing one row from 640px upward. "Not stretched thin" cuts both ways:
    // they must be BIG, but a 2-up at 1280 would be ~630px of mostly empty
    // card, so four-up returns at xl where the width supports it.
    <div className="grid gap-2.5 sm:grid-cols-2 xl:grid-cols-4">
      {rewards.streams.map((s) => (
        <div key={s.key} className={cn(CARD, "p-4 sm:p-5")}>
          <div className="flex items-center gap-2">
            <span
              className="avatar-square grid h-8 w-8 place-items-center"
              style={{ background: `rgba(${s.rgb},0.14)`, color: `rgb(${s.rgb})` }}
            >
              <Coins size={15} />
            </span>
            <span className="text-[12px] font-bold text-ink-300">{s.label}</span>
          </div>
          {/* Cents matter under $1,000: the Dashboard prints the recurring
              streams to the cent ($595.20 / $102.78) and a rounded "$595" here
              would read as a different number on the next page. */}
          {/* 20px -> 38px. These four ARE the profit surface; the founder's
              standing rule is that they carry the strongest weight on the
              page, and a 20px figure under an 11px label was the opposite. */}
          <div className="mt-2.5 text-[38px] font-extrabold leading-none tabular-nums text-white">
            {s.amountUsd < 1000 ? formatUsd2(s.amountUsd) : formatUsd(s.amountUsd)}
          </div>
          <div className="mt-1.5 text-[12px] font-bold" style={{ color: `rgb(${s.rgb})` }}>
            {s.period}
          </div>
          <div className="mt-1 text-[12px] leading-snug text-ink-400">{s.note}</div>
        </div>
      ))}
    </div>
  );
}

/* ── LP position row ───────────────────────────────────────────────── */

/** The two-token pair graphic on an LP row.
 *
 *  ⚠️ SQUARE, like every other token graphic (founder, 2026-10-10: "LP
 *  positions: rounded profile graphics are out — square corners"). These were
 *  the last `rounded-full` token art left on the dashboard — the TokenArt pass
 *  squared the single-token avatars and missed this pair because it is a
 *  separate component that draws two bare spans.
 *
 *  The knockout ring between them is #0e100e, the page ground, NOT ink-800:
 *  the ground moved in the same pass and a ring in the old colour would draw
 *  a visible lighter seam between the two tiles. */
function PairAvatars({ colorRgb }: { colorRgb: string }) {
  return (
    <div className="flex shrink-0">
      <span
        className="avatar-square h-7 w-7"
        style={{ background: `rgb(${colorRgb})` }}
      />
      <span className="avatar-square -ml-2 h-7 w-7 border-2 border-[#0e100e] bg-violet-400" />
    </div>
  );
}

export function LpRow({
  pos,
  withActions,
}: {
  pos: LpPositionVM;
  withActions?: boolean;
}) {
  return (
    <div className={cn("flex items-center gap-2.5 px-3 py-2.5", ROW_HOVER)}>
      <PairAvatars colorRgb={pos.colorRgb} />
      <div className="min-w-0 flex-1">
        <div className="text-[13px] font-bold text-white">{pos.ticker} pool</div>
        <div className="text-[12px] tabular-nums text-ink-400">
          Share {pos.sharePct.toFixed(2)}% ·{" "}
          {pos.feesEarnedUsd == null
            ? "fees not tracked yet"
            : `${formatUsd(pos.feesEarnedUsd)} fees`}
        </div>
      </div>
      <div className="text-right">
        <div className="text-[15px] font-extrabold tabular-nums text-white">
          {formatUsd(pos.valueUsd)}
        </div>
        <div
          className={cn(
            "text-[13px] font-bold tabular-nums",
            pos.aprPct == null ? "text-ink-500" : "text-green-400"
          )}
        >
          APR {pos.aprPct == null ? "\u2014" : `${pos.aprPct.toFixed(1)}%`}
        </div>
      </div>
      {withActions ? (
        // Add / Remove route to the Terminal's liquidity flow — same
        // destination DashboardPanels' LiquidityPanel uses for its
        // Add/Remove controls (no in-page LP flow exists yet).
        <div className="ml-1 flex items-center gap-1.5">
          <Link
            href="/launchpad"
            aria-label="Add liquidity"
            title="Add liquidity on the Terminal"
            className="grid h-8 w-8 place-items-center rounded-xl bg-ink-700/70 text-white transition-colors hover:bg-ink-700"
          >
            <Plus size={15} />
          </Link>
          <Link
            href="/launchpad"
            aria-label="Remove liquidity"
            title="Remove liquidity on the Terminal"
            className="grid h-8 w-8 place-items-center rounded-xl bg-ink-700/70 text-white transition-colors hover:bg-ink-700"
          >
            <Minus size={15} />
          </Link>
        </div>
      ) : null}
    </div>
  );
}

/* ── Activity row ──────────────────────────────────────────────────── */

const ACTIVITY_ICON: Record<
  ActivityKind,
  { icon: typeof ArrowDownLeft; rgb: string }
> = {
  buy: { icon: ArrowDownLeft, rgb: "74,222,128" },
  sell: { icon: ArrowUpRight, rgb: "251,113,133" },
  add_liquidity: { icon: Droplets, rgb: "167,139,250" },
  remove_liquidity: { icon: Droplets, rgb: "251,113,133" },
  vault_scan: { icon: Radar, rgb: "251,191,36" },
  diamond_buy: { icon: Gem, rgb: "96,165,250" },
  diamond_sell: { icon: Gem, rgb: "251,113,133" },
  // Earning rows — money arriving rather than a trade.
  super_chat: { icon: Zap, rgb: "251,191,36" },
  creator_fee: { icon: Coins, rgb: "74,222,128" },
  referral_claim: { icon: UserPlus, rgb: "45,212,191" },
  subscription: { icon: BadgeCheck, rgb: "96,165,250" },
};

export function ActivityRow({ item }: { item: ActivityVM }) {
  const meta = ACTIVITY_ICON[item.kind];
  const Icon = meta.icon;
  return (
    <div className={cn("flex items-center gap-2.5 px-3 py-2.5", ROW_HOVER)}>
      <span
        className="avatar-square grid h-8 w-8 shrink-0 place-items-center"
        style={{ background: `rgba(${meta.rgb},0.14)`, color: `rgb(${meta.rgb})` }}
      >
        <Icon size={16} />
      </span>
      <div className="min-w-0 flex-1">
        <div className="truncate text-[13px] font-bold text-white">{item.title}</div>
        <div className="truncate text-[11px] text-ink-500">{item.subtitle}</div>
      </div>
      <div className="text-right">
        {item.amountLabel ? (
          <div className="text-[12px] font-bold tabular-nums text-white">
            {item.amountLabel}
          </div>
        ) : null}
        <div className="text-[11px] text-ink-500">{item.at}</div>
      </div>
    </div>
  );
}

/* ── Collectible card (reuses the real tier clip) ──────────────────── */

export function CollectibleCard({
  tier,
  serial,
}: {
  tier: DiamondTier;
  serial: number;
}) {
  const meta = TIERS[tier];
  const [revealed, setRevealed] = useState(false);
  return (
    <div
      className="group relative overflow-hidden rounded-2xl border transition-transform duration-150 ease-out will-change-transform hover:-translate-y-0.5"
      style={{ borderColor: `rgba(${meta.rgb},0.3)` }}
      onClick={() => setRevealed((v) => !v)}
    >
      <div className="aspect-square" style={{ background: meta.cardBg }}>
        <TierDiamondVideo tier={meta} gemSize={52} />
      </div>
      <div
        className={cn(
          "absolute inset-x-0 bottom-0 flex items-center justify-between gap-2 bg-gradient-to-t from-black/80 via-black/45 to-transparent px-3 pb-2.5 pt-6 opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-focus-within:opacity-100",
          revealed && "opacity-100"
        )}
      >
        <div>
          <div className="text-[12px] font-bold" style={{ color: `rgb(${meta.rgb})` }}>
            {meta.short}
          </div>
          <div className="text-[11px] tabular-nums text-ink-500">{serialTag(serial)}</div>
        </div>
        <Link
          href="/diamonds"
          className="rounded-lg bg-ink-700/70 px-2.5 py-1 text-[11px] font-bold text-white transition-colors hover:bg-ink-700"
        >
          List
        </Link>
      </div>
    </div>
  );
}

/* ── NFT card (a piece from a Sigma collection) ────────────────────── */

const NFT_CHAIN_LABEL: Record<NftCollectibleVM["chain"], string> = {
  solana: "Solana",
  ethereum: "Ethereum",
  robinhood: "Robinhood",
};

export function NftCollectibleCard({ nft }: { nft: NftCollectibleVM }) {
  return (
    <Link
      href={nft.href}
      className="group relative block overflow-hidden rounded-2xl border border-ink-700 transition-transform duration-150 ease-out will-change-transform hover:-translate-y-0.5"
    >
      <div className="aspect-square bg-ink-850">
        {nft.imageUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={nft.imageUrl}
            alt={nft.name}
            className="h-full w-full object-cover"
            loading="lazy"
          />
        ) : (
          <div className="flex h-full w-full items-center justify-center text-ink-500">
            <Gem size={28} />
          </div>
        )}
      </div>
      <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 via-black/45 to-transparent px-3 pb-2.5 pt-6">
        <div className="truncate text-[12px] font-bold text-white">{nft.name}</div>
        <div className="truncate text-[11px] text-ink-400">
          {nft.collectionName} · {NFT_CHAIN_LABEL[nft.chain]}
        </div>
      </div>
    </Link>
  );
}

/** One card for either collectible kind. */
function AnyCollectibleCard({ c }: { c: CollectibleVM }) {
  return c.kind === "nft" ? (
    <NftCollectibleCard nft={c} />
  ) : (
    <CollectibleCard tier={c.tier} serial={c.serial} />
  );
}

/* ── Panels ────────────────────────────────────────────────────────── */

export function OverviewPanel({
  data,
  onTab,
  onRetryCollectibles,
}: {
  data: PortfolioData;
  onTab: (t: PortfolioTab) => void;
  /** Set ONLY when the collectibles read failed on its own (the other legs
   *  loaded): the strip shows that slice's error + Retry. */
  onRetryCollectibles?: () => void;
}) {
  const topTokens = data.tokens.slice(0, 3);
  const topLp = data.lpPositions.slice(0, 2);
  const recent = data.activity.slice(0, 4);
  return (
    <div className="space-y-4">
      {/* ⚠️ EARNINGS FIRST, AND WITH AN ACCENT (founder, 2026-10-09: "the
          numbers people care about most … the strongest visual weight on the
          page, not the weakest"). This section used to sit FIFTH, below top
          holdings, P&L, LP positions and recent activity — you had to scroll
          past everything to reach what you had earned.

          The green hairline and 3% wash are the one sanctioned exception to
          the flat one-tone rule. A 3% accent wash is not a second surface
          colour, so it does not reintroduce the card-on-a-darker-page
          two-tone that was just removed. Do not add a second accented
          section — the exception only works while it is the only one. */}
      {data.rewards ? (
        <section className="rounded-2xl border border-green-400/25 bg-[#151815] p-3.5">
          <div className="mb-2.5 flex flex-wrap items-end justify-between gap-x-4 gap-y-1">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-[11px] font-bold uppercase tracking-[0.14em] text-ink-400">
                  Rewards &amp; earnings
                </h3>
                {data.demo ? <DemoChip /> : null}
              </div>
              <div className="mt-1 text-[34px] font-extrabold leading-none tabular-nums text-green-400">
                {formatUsd(data.rewards.totalUsd)}
              </div>
              <div className="mt-1 text-[11px] text-ink-500">across 4 streams</div>
            </div>
          </div>
          <RewardsStrip rewards={data.rewards} />
        </section>
      ) : null}

      {/* Top holdings */}
      <section>
        <SectionHeader
          title="Top holdings"
          demo={data.demo}
          action={
            <button
              type="button"
              onClick={() => onTab("tokens")}
              className="relative inline-flex items-center gap-1 text-[13px] font-semibold text-green-400 hover:text-green-300 before:absolute before:-inset-x-1 before:-inset-y-2 before:content-['']"
            >
              View all <ArrowRight size={14} />
            </button>
          }
        />
        {topTokens.length === 0 ? (
          // Same empty copy as TokensPanel — a fresh wallet's real read
          // layers load empty arrays; a bare card frame reads as broken.
          <div className={cn(CARD, "px-6 py-10 text-center")}>
            <div className="text-sm font-semibold text-white">No token holdings yet</div>
            <div className="mt-1 text-xs text-ink-400">
              Sigma tokens you buy will show up here. Explore launches on the{" "}
              <span className="text-green-400">Terminal</span>.
            </div>
          </div>
        ) : (
          <div className={cn(CARD, "space-y-0.5 overflow-hidden p-1.5")}>
            {topTokens.map((t) => (
              <TokenRow key={t.mint} holding={t} withPnl />
            ))}
          </div>
        )}
        {data.pnl ? (
          <div className="mt-3">
            <PnlSummary pnl={data.pnl} />
          </div>
        ) : null}
      </section>

      {/* LP + recent activity */}
      <div className="grid gap-6 lg:grid-cols-2">
        <section>
          <SectionHeader
            title="LP positions"
            action={
              <button
                type="button"
                onClick={() => onTab("liquidity")}
                className="relative inline-flex items-center gap-1 text-[13px] font-semibold text-green-400 hover:text-green-300 before:absolute before:-inset-x-1 before:-inset-y-2 before:content-['']"
              >
                Manage <ArrowRight size={14} />
              </button>
            }
          />
          {topLp.length === 0 ? (
            <EmptyState
              icon={<Droplets size={22} />}
              title="No liquidity positions"
              body="Add liquidity to a graduated pool to start earning fees."
            />
          ) : (
            <div className={cn(CARD, "space-y-0.5 overflow-hidden p-1.5")}>
              {topLp.map((p) => (
                <LpRow key={p.poolId} pos={p} />
              ))}
            </div>
          )}
        </section>
        <section>
          <SectionHeader
            title="Recent activity"
            action={
              <button
                type="button"
                onClick={() => onTab("activity")}
                className="relative inline-flex items-center gap-1 text-[13px] font-semibold text-green-400 hover:text-green-300 before:absolute before:-inset-x-1 before:-inset-y-2 before:content-['']"
              >
                View all <ArrowRight size={14} />
              </button>
            }
          />
          {recent.length === 0 ? (
            <EmptyState
              icon={<Radar size={22} />}
              title="No activity yet"
              body="Your trades, liquidity moves, and Vault scans will show up here."
            />
          ) : (
            <div className={cn(CARD, "space-y-0.5 overflow-hidden p-1.5")}>
              {recent.map((a) => (
                <ActivityRow key={a.id} item={a} />
              ))}
            </div>
          )}
        </section>
      </div>

      {/* Diamonds & collectibles strip */}
      <section>
        <SectionHeader title="Diamonds & collectibles" />
        {onRetryCollectibles && (
          <div className="mb-3">
            <InlineError
              message="Couldn't load your collectibles."
              onRetry={onRetryCollectibles}
            />
          </div>
        )}
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <GreenDiamondCard greenDiamonds={data.greenDiamonds} />
          {data.collectibles.slice(0, 3).map((c) => (
            <AnyCollectibleCard key={c.id} c={c} />
          ))}
        </div>
      </section>
    </div>
  );
}

export function TokensPanel({ data }: { data: PortfolioData }) {
  return (
    <section>
      <SectionHeader
        title="Token holdings"
        demo={data.demo}
        action={
          <span className="text-sm font-semibold text-ink-400">
            {data.tokens.length} tokens
          </span>
        }
      />
      {data.pnl ? (
        <div className="mb-3">
          <PnlSummary pnl={data.pnl} />
        </div>
      ) : null}
      {data.tokens.length === 0 ? (
        <div className={cn(CARD, "px-6 py-10 text-center")}>
          <div className="text-sm font-semibold text-white">No token holdings yet</div>
          <div className="mt-1 text-xs text-ink-400">
            Sigma tokens you buy will show up here. Explore launches on the{" "}
            <span className="text-green-400">Terminal</span>.
          </div>
        </div>
      ) : (
        <div className={cn(CARD, "space-y-0.5 overflow-hidden p-1.5")}>
          {data.tokens.map((t) => (
            <TokenRow key={t.mint} holding={t} withPnl />
          ))}
        </div>
      )}
    </section>
  );
}

function GreenDiamondCard({ greenDiamonds }: { greenDiamonds: number }) {
  return (
    /* Same fill as the net-worth and rewards bubbles; the green hairline is
       what marks this one out, not a lighter plate. */
    <div className="flex flex-col rounded-2xl border border-green-400/25 bg-[#151815] p-4">
      <div className="text-[11px] font-semibold uppercase tracking-wider text-ink-500">
        Green Diamonds
      </div>
      <div className="mt-1 flex items-center gap-1.5 text-2xl font-extrabold tabular-nums text-green-400">
        <Gem size={20} />
        {greenDiamonds.toLocaleString()}
      </div>
      <div className="mb-3 mt-0.5 text-[11px] text-ink-500">
        Platform points · earned through activity
      </div>
      <Link
        href="/diamonds"
        className="mt-auto inline-flex items-center justify-center gap-1.5 rounded-xl bg-green-400 px-3 py-2 text-[13px] font-bold text-green-950 transition-transform duration-150 will-change-transform hover:-translate-y-px active:scale-[0.97]"
      >
        <Radar size={15} /> Scan the Vault
      </Link>
    </div>
  );
}

// ── Vault scan price on this panel ─────────────────────────────────────
// The scan-in price is TIERED and resolved SERVER-SIDE from the scanner's
// badges (500 gold check / 1,000 Δ or Matrix / 2,000 free — see
// lib/diamonds/vault.ts and lib/diamonds/server/vaultCost.ts). This panel is
// fed by PortfolioData, which carries no badge information, so it genuinely
// cannot know the viewer's rate — and a UI must NEVER quote a price cheaper
// than the server will charge. It therefore states the honest RANGE, both
// ends derived from the exported tier table so the copy cannot drift, and
// leaves the exact figure to the Vault itself: /diamonds resolves the charge
// with resolveVaultCharge() and DiamondVault prints "<cost> Green per scan"
// beside the scan button before anything is spent.
const VAULT_COST_MIN = Math.min(...Object.values(VAULT_COST_BY_TIER));

export function DiamondsPanel({ data }: { data: PortfolioData }) {
  return (
    <div className="space-y-6">
      {/* Earning streams sit beside the points balance: both are "what Sigma
          paid me", and these are the same figures the Creator Dashboard shows. */}
      {data.rewards ? (
        <section>
          <SectionHeader
            title="Rewards & earnings"
            demo={data.demo}
            action={
              <span className="text-sm font-semibold text-ink-400">
                {formatUsd(data.rewards.totalUsd)} across 4 streams
              </span>
            }
          />
          <RewardsStrip rewards={data.rewards} />
        </section>
      ) : null}
      <div className="grid gap-6 lg:grid-cols-[1fr_1.4fr]">
      <GreenDiamondCard greenDiamonds={data.greenDiamonds} />
      <div className="rounded-2xl border border-[#232723] bg-[#151815] p-5">
        <div className="flex items-center gap-2 text-[15px] font-bold text-white">
          <Radar size={18} className="text-green-400" /> The Vault
        </div>
        <p className="mt-1.5 max-w-md text-[13px] leading-relaxed text-ink-400">
          Scans cost {VAULT_COST_MIN.toLocaleString()}–
          {VAULT_COST_MAX.toLocaleString()} Green Diamonds depending on your
          badge — the Vault shows your exact rate before you scan. Each scan is
          a chance to reveal a rare collectible, delivered as a real cNFT to
          your wallet.
        </p>
        <div className="mt-4 grid grid-cols-3 gap-2.5">
          {TIER_LIST.map((t) => (
            <div
              key={t.tier}
              className="rounded-xl border px-3 py-2.5 text-center"
              style={{ borderColor: `rgba(${t.rgb},0.3)` }}
            >
              <div className="text-[11px] font-bold" style={{ color: `rgb(${t.rgb})` }}>
                {t.short}
              </div>
              <div className="text-[15px] font-extrabold tabular-nums text-white">
                {t.tier === "gold" ? "2%" : t.tier === "blue" ? "10%" : "38%"}
              </div>
            </div>
          ))}
        </div>
        <Link
          href="/diamonds"
          className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-ink-700 px-4 py-2 text-[13px] font-bold text-white transition-transform duration-150 will-change-transform hover:-translate-y-px active:scale-[0.97]"
        >
          Open the Vault <ArrowRight size={15} />
        </Link>
      </div>
      </div>
    </div>
  );
}

export function CollectiblesPanel({
  data,
  onRetryCollectibles,
}: {
  data: PortfolioData;
  /** Set ONLY when the collectibles read failed on its own: the panel shows
   *  the error + Retry instead of asserting "No NFTs yet". */
  onRetryCollectibles?: () => void;
}) {
  // "solana" is a FACT here, not a default: collectiblesFloorSol is SOL by construction (portfolio/types.ts)
  // — it is the DIAMOND floor. NFT pieces carry their own chain but no floor
  // (no listing source values a held piece), so they never touch this rate.
  // If an EVM floor is ever added to this surface, it needs its OWN rate.
  const usd = useUsdDisplay("solana");
  const [filter, setFilter] = useState<DiamondTier | "all" | "nft">("all");
  const visible = useMemo(
    () =>
      filter === "all"
        ? data.collectibles
        : filter === "nft"
          ? data.collectibles.filter((c) => c.kind === "nft")
          : data.collectibles.filter((c) => c.kind !== "nft" && c.tier === filter),
    [data.collectibles, filter]
  );

  const FILTERS: { key: DiamondTier | "all" | "nft"; label: string }[] = [
    { key: "all", label: "All" },
    { key: "nft", label: "NFTs" },
    { key: "gold", label: "Gold" },
    { key: "blue", label: "Blue" },
    { key: "green", label: "Green" },
  ];

  return (
    <section>
      <SectionHeader
        title="Your collectibles"
        action={
          <span className="text-sm font-semibold text-ink-400">
            {/* A 0 floor is the unknown slot (no floor feed), not a price: "—". */}
            {onRetryCollectibles ? "\u2014" : data.collectibles.length} owned · floor{" "}
            {data.collectiblesFloorSol > 0 ? usd.compact(data.collectiblesFloorSol) : "\u2014"}
          </span>
        }
      />
      <div className="mb-4 inline-flex items-center gap-1 rounded-2xl border border-ink-700 bg-ink-850 p-1">
        {FILTERS.map((f) => {
          const active = f.key === filter;
          const rgb = f.key === "all" || f.key === "nft" ? null : TIERS[f.key].rgb;
          return (
            <button
              key={f.key}
              type="button"
              onClick={() => setFilter(f.key)}
              className={cn(
                "h-8 rounded-xl px-3.5 text-[13px] font-bold transition-colors",
                active ? "text-white" : "text-ink-400 hover:text-white"
              )}
              style={
                active
                  ? rgb
                    ? { background: `rgba(${rgb},0.16)`, boxShadow: `inset 0 0 0 1px rgba(${rgb},0.45)` }
                    : { background: "#232723" }
                  : undefined
              }
            >
              {f.label}
            </button>
          );
        })}
      </div>
      {onRetryCollectibles && (
        <div className="mb-4">
          <InlineError
            message="Couldn't load your collectibles."
            onRetry={onRetryCollectibles}
          />
        </div>
      )}
      {visible.length > 0 ? (
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
          {visible.map((c) => (
            <AnyCollectibleCard key={c.id} c={c} />
          ))}
        </div>
      ) : onRetryCollectibles ? null : (
        <EmptyState
          icon={<Gem size={22} />}
          title={filter === "nft" ? "No NFTs yet" : "No collectibles in this tier"}
          body={
            filter === "nft"
              ? "Mint a piece from a Sigma collection and it shows up here."
              : "Win rare diamonds in The Vault, then they show up here."
          }
        />
      )}
    </section>
  );
}

export function LiquidityPanel({ data }: { data: PortfolioData }) {
  // ONE unvalued position makes all three ROLL-UPS unknowable: summing it as 0
  // understates the total, and a value-weighted APR and a "largest pool" are
  // both undefined without every weight. They degrade to "—" together rather
  // than one of them quietly answering off a partial set.
  const anyUnvalued = data.lpPositions.some((p) => p.valueUsd == null);
  const totalValue: number | null = anyUnvalued
    ? null
    : data.lpPositions.reduce((s, p) => s + (p.valueUsd ?? 0), 0);
  // Fees / APR are NULL where they are not tracked (the real /api/portfolio/lp
  // has no fee-accrual read layer) — one untracked row makes both roll-ups
  // unknown, the same rule as an unvalued position.
  const anyUntracked = data.lpPositions.some(
    (p) => p.feesEarnedUsd == null || p.aprPct == null
  );
  const totalFees: number | null = anyUntracked
    ? null
    : data.lpPositions.reduce((s, p) => s + (p.feesEarnedUsd ?? 0), 0);
  // Value-weighted blended APR — the honest way to roll up per-pool rates.
  const blendedApr: number | null = anyUnvalued || anyUntracked
    ? null
    : totalValue != null && totalValue > 0
      ? data.lpPositions.reduce((s, p) => s + (p.valueUsd ?? 0) * (p.aprPct ?? 0), 0) /
        totalValue
      : 0;
  // Computed, not lpPositions[0] — the real /api/portfolio/lp sorts by value but
  // this panel must not depend on that to name the biggest pool.
  const largest = anyUnvalued
    ? null
    : data.lpPositions.reduce<LpPositionVM | null>(
        (best, p) =>
          best == null || (p.valueUsd ?? 0) > (best.valueUsd ?? 0) ? p : best,
        null
      );
  return (
    <section>
      <SectionHeader
        title="Liquidity positions"
        demo={data.demo}
        action={
          <span className="text-sm font-semibold text-ink-400">
            {formatUsd(totalValue)} ·{" "}
            {totalFees == null ? "fees not tracked yet" : `${formatUsd(totalFees)} fees`}
          </span>
        }
      />
      {data.lpPositions.length > 0 ? (
        <div className={cn(CARD, "mb-3 grid gap-px overflow-hidden sm:grid-cols-4")}>
          <PnlCell label="Position value" value={formatUsd(totalValue)} sub={`${data.lpPositions.length} pools`} />
          <PnlCell
            label="Fees earned"
            value={formatUsd(totalFees)}
            sub={totalFees == null ? "not tracked yet" : "to date"}
            valueClass="text-green-400"
          />
          <PnlCell
            label="Blended APR"
            value={blendedApr == null ? "—" : `${blendedApr.toFixed(1)}%`}
            sub={anyUntracked ? "not tracked yet" : "value-weighted"}
            valueClass="text-green-400"
          />
          <PnlCell
            label="Largest pool"
            value={`$${largest?.ticker ?? "—"}`}
            sub={formatUsd(largest?.valueUsd ?? null)}
          />
        </div>
      ) : null}
      {data.lpPositions.length > 0 ? (
        <div className={cn(CARD, "space-y-0.5 overflow-hidden p-1.5")}>
          {data.lpPositions.map((p) => (
            <LpRow key={p.poolId} pos={p} withActions />
          ))}
        </div>
      ) : (
        <EmptyState
          icon={<Droplets size={22} />}
          title="No liquidity positions"
          body="Add liquidity to a graduated pool to start earning fees."
        />
      )}
    </section>
  );
}

export function ActivityPanel({ data }: { data: PortfolioData }) {
  return (
    <section>
      <SectionHeader
        title="Activity"
        demo={data.demo}
        action={
          data.activity.length > 0 ? (
            <span className="text-sm font-semibold text-ink-400">
              {data.activity.length} events
            </span>
          ) : undefined
        }
      />
      {data.activity.length === 0 ? (
        <EmptyState
          icon={<Radar size={22} />}
          title="No activity yet"
          body="Your trades, liquidity moves, and Vault scans will show up here."
        />
      ) : (
        <div className={cn(CARD, "space-y-0.5 overflow-hidden p-1.5")}>
          {data.activity.map((a) => (
            <ActivityRow key={a.id} item={a} />
          ))}
        </div>
      )}
    </section>
  );
}

function EmptyState({
  icon,
  title,
  body,
}: {
  icon: React.ReactNode;
  title: string;
  body: string;
}) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 rounded-2xl border border-ink-800 bg-ink-900/40 py-16 text-center">
      <span className="text-ink-500">{icon}</span>
      <div className="text-sm font-bold text-white">{title}</div>
      <div className="max-w-xs text-[13px] text-ink-500">{body}</div>
    </div>
  );
}

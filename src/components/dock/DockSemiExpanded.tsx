"use client";

// DockSemiExpanded — the Docking Station's SEMI-EXPANDED partial trade
// view. Clicking a cue card on the Terminal's Creators / Pre-Sales /
// Predictions tabs doesn't navigate straight to the full V2 view — it
// extends the dock (if retracted) and populates it with one of these
// views via useDockUx().setDockOverride (AppShell CSS-hides the module
// stack while an override is set). The ⤢ Expand control is the second
// click — it lands on the full TradeView V2 / MarketViewV2 exactly
// where the card click used to go.
//
// Composition is pure REUSE of live components — nothing here forks a
// swap surface:
//   • token / presale — Tv2TokenProvider wrapping the V2 right column's
//     OWN TradePanel (the r29 rail recipe, relocated into the dock)
//     under a fused price/chart card built on the REAL Tv2Chart engine.
//   • market — PredictionPriceChart + InlineTrade (the market's REAL bet
//     ticket: AMM buy form, or the wallet-signed parimutuel sheet).
//
// ── Round 40 (item 15) — partial-view redesign ────────────────────────
// The dock shell is a fixed 520px (p-3 → ~496px of content) and only
// mounts at ≥1440px, so this view is a NARROW COLUMN, not a page. The
// v2 stack (identity bubble + 3 bordered stat boxes + control-less
// chart + panel) spent ~140px on chrome before the chart even started
// and gave the user no way to change the window. This pass:
//   1. Splits identity (a slim strip) from the PRICE HEADER, and fuses
//      the price header onto the chart card — the standard trading-UI
//      shape, and ~60px shorter than the old bubble.
//   2. Gives the chart a REAL range control (1D/5D/1M/3M/1Y — the same
//      windows the full V2 offers) driving the same useTv2Series chain.
//   3. Replaces the 3 bordered stat boxes with one hairline stat strip
//      under the candles (price · 24h vol · holders).
//   4. Labels the trade ticket and surfaces the ACTIVE SLIPPAGE next to
//      that label — read-only, from the same tradePresets store the
//      submit path reads via getActivePreset(). Previously the only
//      settings affordance inside the ticket was the gear, which opens
//      the *priority fee* modal, so "what slippage will this send with"
//      was invisible in the dock.
//   5. Pre-sales get their REAL raise progress in place of the chart —
//      a pre-sale has no indexed trades, so the old mount fell through
//      to the procedural demo series and drew invented candles for it.
//
// NOTHING in the trade-submission path is touched: TradePanel and
// InlineTrade are mounted exactly as before, with the same props.
//
// ── Round 41 — PRE-SALE + PREDICTION quality pass ─────────────────────
// Founder note: "Pre-Sales should use the blue theme with the spinning
// progress wheel showing fill status. Both Pre-Sales and Predictions
// should match the quality and layout of the old mapped designs,
// including the larger header graphic, icon row with hover states, and
// full information density at the bottom with no empty gap. Pull the
// header and icon treatment from the new expanded trading page."
//
// What that meant, measured (dock inner content box = 882px tall,
// 494px wide, at a 1680×1000 viewport):
//   • Creators — 819px tall, 63px of slack. That's the bar.
//   • Pre-Sales — 616px, 267px of dead space, AND a GREEN raise bar on a
//     surface whose colour story is blue everywhere else in the app.
//   • Predictions — 440px. HALF the dock was empty.
// So this pass rebuilds only those two:
//   1. DockHeroHeader — a real header GRAPHIC (banner band + overlapping
//      art tile + kicker chip) in place of the 44px-art identity strip,
//      with the icon row fused onto its base. (Round 41 left the
//      Creators/token path on the old strip; round 42 below moved it.)
//   2. The pre-sale raise readout is now the SHARED PresaleProgressRing
//      (extracted from LaunchDetailModal + SharedLaunchRightRail, which
//      each carried a private copy) in the pre-sale blue, sized up for
//      the dock. The sweeping stroke-dashoffset transition is the
//      "spinning" fill.
//   3. Both surfaces get a HeaderGridIcon row — the exact primitive the
//      new expanded trading page uses (HeaderActionRow), now exported
//      rather than copied — so the hover Popovers behave identically.
//   4. Dense bottoms built ONLY from data the surface already carries:
//      pre-sale facts off the launch row; top traders / recent bets /
//      engagement counters off the market payload the cue grid was
//      already handed. Nothing is derived to fill space — fields with no
//      honest source (a pre-sale's price / mcap / 24h volume are all
//      literally 0 pre-launch) are omitted, not invented.
//
// ── Round 42 — avatar paint order · link tiles · token parity ─────────
// Founder note: "fix the z-index on the avatar in the Predictions
// semi-expanded modal so it renders above other elements. Add the full
// creator icon row with website, smart contract, and related links, each
// with proper hover states. Apply the same header graphic, icon set, and
// hover treatment to the Token trading modal in the docking station."
//
// Three changes, all in this file:
//   1. The hero's art tile is `relative z-10`. It rides -mt-6 into the
//      band, the band is POSITIONED (relative) and the tile was STATIC,
//      and CSS paints positioned siblings over static ones regardless of
//      DOM order — so the band's scrim was covering the avatar's top 24px
//      on all three surfaces. See the long note at the call site.
//   2. DockMarketActionRow grew the LINK tiles it never had (market page
//      / creator / on-chain escrow contract). It carried stats only.
//      A prediction market has NO socials bag, so there is deliberately
//      no X / Telegram / external-website tile — see that component.
//   3. The Creators/token branch now renders DockHeroHeader with
//      DockTokenActionRow (HeaderActionRow's FULL tile set — the token
//      can honestly offer Creator Rewards + Liquidity, which the pre-sale
//      cannot). DockIdentityStrip lost its last consumer and was deleted.
//
// ── Round 43 — NO SCROLLING, at the dock's REAL height ────────────────
// Founder note: "fix the Predictions semi-expanded modal so it doesn't
// require parallax scrolling. The 'Opened X days ago by' bubble with the
// round avatar and creator handle takes a full eye line — collapse that
// info into a compact line above the title in smaller print with a square
// rounded-corner avatar and yellow handle. Keep the engagement metrics at
// the bottom exactly where they are. Apply the same non-scrolling, fully-
// visible layout treatment to the Pre-Sales and Creators semi-expanded
// modals. For Creators, relocate the token badge so everything fits
// without scrolling."
//
// THE NUMBER THAT MATTERS, and the one rounds 41/42 were sized against
// wrongly: the shell is `min(910px, 100vh - 92px)`, so the usable inner
// box is 876px on a 1680×1000 screen but only 776px on a 1440×900 one —
// and 1440px is the width at which the dock first mounts at all. Measured
// at HEAD (172663c), against 776px:
//     Predictions  939  (+163)   Creators  931  (+155)   Pre-Sales  874 (+98)
// All three scrolled on the smaller of the two real dock sizes; two of
// them scrolled on the larger one too. TradePanel alone is 391px of the
// launch views and is UNTOUCHABLE (see the round-40 promise above), so
// every pixel came out of chrome and duplication:
//   1. DockProvenance — the founder's compact line, filling a new optional
//      `meta` slot on DockHeroHeader ABOVE the title, and carrying the
//      kicker chip that used to be pinned on the band ("relocate the token
//      badge"). That freed the band to drop 64 → 36px on all three.
//   2. Deletions of things stated TWICE on the same screen: the market's
//      "Opened … by" card (now the meta line), its `sub` volume line (the
//      Volume icon tile), the payout plate (now on the odds chips), the
//      pre-sale facts' Creator/Contract/Chain row (meta line / Contract
//      tile / a constant), DockCurveStrip (now a stat cell) and the chart's
//      "Sample shape" row (now a chip on the price header).
//   3. Compaction that changed no facts: one-line stat cells, the tagline
//      moved inside the identity column, 2.5 → 2 stack gaps, a 200 → 104px
//      candle canvas, and PredictionPriceChart's new `dense` flag.
// Result, measured the same way: 725 / 745 / 741 against 776 — every view
// fits at BOTH sizes with 31–51px to spare, and shell.scrollHeight ===
// shell.clientHeight on all 84 cards in the three tabs.
// The MarketEngagementRow strip did not move: it is still the LAST child
// of the market view, same compact variant, same props.

import { useEffect, useMemo, useState } from "react";
import dynamic from "next/dynamic";
import {
  Bell,
  Clock,
  Droplet,
  Flame,
  Globe,
  // Round 42: the creator-token row carries HeaderActionRow's full tile
  // set, which includes Creator Rewards — the one icon the pre-sale row
  // legitimately had to drop (no fee stream before launch).
  HandCoins,
  Heart,
  Link2,
  Maximize2,
  Send,
  Star,
  TrendingUp,
  UserRound,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useTradePresets } from "@/lib/launchpad/tradePresets";
import {
  Tv2TokenProvider,
  tv2Ago,
  tv2ShortAddr,
  type Tv2TokenData,
} from "@/components/launchpad/tradeViewV2/tokenContext";
import {
  tv2DemoSeries,
  tv2FmtPrice,
  TradePanel,
  type ChartUi,
} from "@/components/launchpad/tradeViewV2/TradeViewV2";
import { useTv2Series } from "@/components/launchpad/tradeViewV2/useTv2Series";
// The canonical serialized launch shape — the type DockLaunchLinkTiles
// takes so the pre-sale and token rows provably read the SAME row.
import type { LaunchCardData } from "@/lib/launchpad/serialize";
import type { Tv2CalloutRow } from "@/components/launchpad/tradeViewV2/useTv2Tables";
// The expanded trading page's icon primitive + its hover card. Exported
// (additively) from their own modules so the dock shares the SAME tiles
// and the SAME Popover rather than a look-alike. TerminalTokenRow is
// already in this file's module graph via TradeViewV2, so pulling
// Popover/XLogo from it costs the bundle nothing new.
import { HeaderGridIcon } from "@/components/launchpad/tradeViewV2/HeaderActionRow";
import { XLogo } from "@/components/launchpad/TerminalTokenRow";
import { PresaleProgressRing } from "@/components/launchpad/PresaleProgressRing";
import { DiamondGlyph } from "@/components/ui/DiamondGlyph";
import { useDiamondRewards } from "@/components/rewards/DiamondRewards";
// The app-wide heart cooldown helpers (1h `sigma:heart:<id>` localStorage
// stamp). Imported rather than re-implemented so the dock's ♥ shares one
// window with the cue cards / DEX rows for the same mint — see the long
// note on DockHeartDiamondPair.
import { onCooldown, stamp } from "@/components/launchpad/CueCardAvatar";
import type {
  LivePredictionCardData,
  LivePredictionCardOutcome,
} from "@/components/prediction-markets/LivePredictionCard";
import { PredictionPriceChart } from "@/components/prediction-markets/PredictionPriceChart";
import {
  formatCategory,
  formatUsdc,
  InlineTrade,
  Section,
  TraderRowComponent,
} from "@/components/prediction-markets/PredictionPageRightRail";
import { MarketEngagementRow } from "@/components/prediction-markets/MarketEngagementRow";

/** The V2 column's card plate (TradeViewV2's CARD constant, restated —
 *  it isn't exported and importing a string wouldn't survive review
 *  better than matching it). */
const CARD = "rounded-2xl border border-[#232723] bg-[#151815]";

// The REAL expanded-trading-view chart engine (lightweight-charts), in a
// dock-sized mount — dynamic ssr:false, the same guard every other Tv2Chart
// consumer uses (the r27 Swap adaptation precedent).
const DockTv2Chart = dynamic(
  () => import("@/components/launchpad/tradeViewV2/Tv2Chart"),
  { ssr: false, loading: () => null }
);

/** Chart height inside the dock.
 *
 *  ── Round 43 (the no-scroll pass) ───────────────────────────────────
 *  This was 200px, which was sized against the 910px shell — i.e. against
 *  a 1002px-tall viewport. The dock's real height is
 *  `min(910px, 100vh - 92px)`, so on a 1440×900 Mac (the SMALLEST screen
 *  the dock mounts on at all, since it is gated at ≥1440px) the shell is
 *  800px and the usable inner box is 776px, not 884px. Measured at HEAD,
 *  the Creators view was 931px tall there — 155px of overflow, i.e. the
 *  parallax scroll the founder is complaining about.
 *
 *  TradePanel is 391px of that 931 and is off-limits (the whole file's
 *  contract is that the trade-submission path is mounted unchanged), so
 *  the height has to come out of the chart card and the header chrome.
 *  104px is the number that makes the view fit at 1440×900 with real
 *  headroom while still drawing a legible candle body + wick; it is also
 *  in the same family as PredictionPriceChart's own COMPACT canvas (90px),
 *  which is the app's existing answer to "a chart in a narrow column".
 *  The full-size chart is one ⤢ Expand click away.
 *  MEASURED, not guessed: at 120px the Creators view came to 787px against
 *  a 776px box — still scrolling by 11px. */
const DOCK_CHART_H = 104;

/** Hero band height.
 *
 *  Round 41 set this to 64px ("the larger header graphic"). Round 43 cuts
 *  it to 36px: the band is DECORATION — a gradient (plus a banner image on
 *  the pre-sales that carry one) — and 28px × three surfaces was the
 *  cheapest 28px in the whole column. 36px is the floor, not a round
 *  number: the ⤢ Expand control is h-7 (28px) at top-1 (4px), so a
 *  shorter band would clip it against the band's own overflow-hidden. */
const HERO_BAND_H = 36;

/** The windows the full V2 offers (TV2_TF / TV2_RANGE_PARAM keys). The
 *  dock exposes the same set so expanding never changes the window under
 *  the user. */
const DOCK_RANGES = ["1D", "5D", "1M", "3M", "1Y"] as const;
type DockRange = (typeof DOCK_RANGES)[number];

/** Stable empty callouts array — the dock chart doesn't render callout
 *  bubbles, and a fresh [] each render would re-run useTv2Series' layer
 *  memo every time. */
const NO_CALLOUTS: Tv2CalloutRow[] = [];

/** The app-standard per-asset heart-cooldown key. Restated (not exported
 *  from useCardEngagement, which owns a whole page-of-cards store this
 *  file has no use for) so the dock's ♥ writes the SAME localStorage key
 *  the cue cards write — `sigma:heart:<mint>`. */
const heartKey = (id: string) => `sigma:heart:${id}`;

/* ── Formatting ─────────────────────────────────────────────────── */

function fmtUsdCompact(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return "—";
  if (n >= 1_000_000_000) return `$${(n / 1_000_000_000).toFixed(2)}B`;
  if (n >= 1_000_000) return `$${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `$${(n / 1_000).toFixed(1)}K`;
  return `$${n.toFixed(2)}`;
}

function fmtCount(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return "—";
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(Math.round(n));
}

/** "3d" / "14h" / "22m" until an ISO instant, or null once it's past. */
function fmtUntil(iso: string): string | null {
  const ms = new Date(iso).getTime() - Date.now();
  if (!Number.isFinite(ms) || ms <= 0) return null;
  const mins = Math.floor(ms / 60_000);
  if (mins < 60) return `${mins}m`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h`;
  return `${Math.floor(hrs / 24)}d`;
}

/* ── Shared dock chrome ─────────────────────────────────────────── */

/** Section label row — the dock's band header. Sits ABOVE a plate (the
 *  V2 tickets bring their own card), so it reads as a divider rather
 *  than a nested box. `right` carries the band's one metadata chip. */
function DockSectionLabel({
  children,
  right,
}: {
  children: React.ReactNode;
  right?: React.ReactNode;
}) {
  return (
    <div className="flex items-baseline justify-between gap-2 px-0.5">
      <span className="text-[10px] font-extrabold uppercase tracking-[0.16em] text-ink-500">
        {children}
      </span>
      {right}
    </div>
  );
}

/** Read-only slippage readout for the Trade band.
 *
 *  The dock's ticket is TradePanel, whose submit path applies
 *  `getActivePreset().slippagePct` as the on-chain min-out guard — but
 *  the only settings control inside it opens the PRIORITY FEE modal, so
 *  the slippage the trade will send with was invisible here. This chip
 *  subscribes to the SAME store (useTradePresets) and states it, using
 *  the exact grammar SimpleSwapPanel already uses ("20% slip"). It is
 *  display-only: editing stays in ONE place (⚡ Trade Settings) so the
 *  two can't diverge, and nothing about trade submission changes. */
function DockSlipReadout() {
  const presets = useTradePresets();
  const pct = presets.presets[presets.active].slippagePct;
  return (
    <span
      className="rounded-md border border-[#232723] bg-ink-900/70 px-1.5 py-0.5 text-[10px] font-bold tabular-nums text-ink-400"
      title={`Slippage ${pct}% — from the active ⚡ Trade Settings preset (${presets.active}). Change it there.`}
    >
      {pct}% slip
    </span>
  );
}

/** ⤢ Expand — the SECOND click: lands on the full V2 view. */
function ExpandButton({ onExpand }: { onExpand: () => void }) {
  return (
    <button
      type="button"
      data-testid="dock-semi-expand"
      aria-label="Expand to the full view"
      title="Expand"
      onClick={onExpand}
      // h-7, not h-8 (round 43): it has to clear the 36px hero band, which
      // clips its overflow. Still a 28px hit target with a 16px glyph.
      className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-ink-700 bg-ink-900/60 text-ink-300 transition-colors hover:bg-white/10 hover:text-white"
    >
      <Maximize2 className="h-4 w-4" />
    </button>
  );
}

/* ── Round 41: the HEADER GRAPHIC ───────────────────────────────────
   This replaced DockIdentityStrip — a 69px row with a 44px art square
   that, on a pre-sale or a market, was the ONLY graphic in the whole
   view, which is why both surfaces read as thin. DockHeroHeader is the
   "larger header graphic": a media band, an art tile that overlaps it,
   the kicker as a tinted chip ON the band, and the HeaderGridIcon row
   fused to the card's base so the header is one object rather than a
   strip plus a floating row.

   ROUND 42: the strip is GONE. Round 41 kept it alive purely for the
   Creators/token branch, which that round's scope excluded; now that the
   token branch renders this hero too, the strip had zero call sites, so
   it was deleted rather than left as dead code. Every dock semi view —
   token, pre-sale, market — is this one component. */

/** Tone palettes for the hero band. Pre-sale = the app-wide pre-sale
 *  blue (rgb 59,130,246 — the same hue the progress ring burns).
 *  Market = the prediction pair, YES-blue bleeding into NO-orange, so
 *  the header reads as "a market" before a single number is parsed. */
const HERO_TONES = {
  presale: {
    band: "linear-gradient(135deg, rgba(59,130,246,0.34) 0%, rgba(37,99,235,0.14) 55%, rgba(21,24,21,0) 100%)",
    chip: "border-blue-400/40 bg-blue-500/15 text-blue-200",
    ring: "ring-blue-400/35",
  },
  market: {
    band: "linear-gradient(135deg, rgba(96,165,250,0.32) 0%, rgba(129,140,248,0.16) 45%, rgba(251,146,60,0.14) 100%)",
    chip: "border-sky-400/40 bg-sky-500/15 text-sky-200",
    ring: "ring-sky-400/35",
  },
  // Round 42: the LIVE creator token, in the app's terminal green — the
  // same hue the Σ eyebrow, the bonding-curve fill and every "up" price
  // already burn. A live token is deliberately NOT pre-sale blue: the two
  // surfaces sit one tab apart in the Terminal and the band colour is the
  // fastest way to tell which one is docked.
  token: {
    band: "linear-gradient(135deg, rgba(34,197,94,0.30) 0%, rgba(74,222,128,0.14) 55%, rgba(21,24,21,0) 100%)",
    chip: "border-green-400/40 bg-green-500/15 text-green-200",
    ring: "ring-green-400/35",
  },
} as const;

function DockHeroHeader({
  tone,
  /** Wide graphic for the band. Pre-sales carry launch.bannerUrl; a
   *  prediction market has no banner column, so it renders the tinted
   *  gradient alone rather than a stretched square. */
  banner,
  art,
  kicker,
  kickerIcon,
  /** OPTIONAL provenance/meta slot — round 43. Renders on the compact line
   *  that carries the kicker chip, ABOVE the title, in smaller print than
   *  the title. Every surface fills it with what it actually knows (the
   *  market: author + opened-when; the launches: ticker + creator + age);
   *  a surface with nothing to say passes nothing and the line collapses
   *  to the kicker chip alone rather than reserving an empty row. */
  meta,
  title,
  /** ⚠️ There is no `sub` prop any more. It was the row under the title,
   *  and round 43 emptied it on every surface: the market's read
   *  "$338.1K volume" (the Volume icon tile says the same thing) and the
   *  launches' read "$WIF · @wifgang" (now the head of the meta line). With
   *  zero call sites it is deleted rather than left as a slot nobody fills
   *  — the same call round 42 made on DockIdentityStrip. `blurb` is the
   *  surviving under-title slot. */
  /** Optional chip that rides the right edge of the meta line (market #). */
  bandMeta,
  /** Free text under the identity line — a pre-sale's tagline. */
  blurb,
  /** The HeaderGridIcon row, fused onto the card's base. */
  actions,
  twoLineTitle = false,
  onExpand,
}: {
  tone: keyof typeof HERO_TONES;
  banner?: string | null;
  art: React.ReactNode;
  kicker: string;
  kickerIcon?: React.ReactNode;
  meta?: React.ReactNode;
  title: string;
  bandMeta?: React.ReactNode;
  blurb?: string | null;
  actions?: React.ReactNode;
  twoLineTitle?: boolean;
  onExpand: () => void;
}) {
  const t = HERO_TONES[tone];
  return (
    // ⚠️ NO `overflow-hidden` ON THIS ROOT, and that is a fix rather than an
    // omission. It had one, and it silently ate every hover card in the icon
    // row below: HeaderGridIcon's Popover is an in-flow absolute element
    // positioned `top-[calc(100%+8px)]`, so against an h-8 tile it begins 8px
    // BELOW the tile — measured live, 1px past this card's bottom edge — and a
    // clipping ancestor simply never painted it. The founder asked for "icon
    // row with hover states" by name, so this was the feature failing silently.
    //
    // It is also the exact failure a computed-style check CANNOT see: a clipped
    // element still reports opacity 1 and its normal transform. The test that
    // catches it is document.elementFromPoint at the popover's own centre —
    // that returned the card underneath, not the popover.
    //
    // Nothing needed the clip: the only child that must be clipped is the 64px
    // media band, which carries its own `overflow-hidden`.
    //
    // `relative z-20` is the SECOND half of the same fix, and removing the clip
    // without it fixes nothing. The popover's own `z-50` only orders it INSIDE
    // this card's stacking context, and a static card with `z-index: auto`
    // creates none — so the raise card that follows in DOM order painted
    // straight over the hover card anyway. Measured: elementFromPoint at the
    // popover's centre returned `[data-testid="dock-semi-presale-raise"]`.
    // Giving the hero a real stacking context lifts it, and everything
    // overflowing it, above its later siblings.
    <div className={cn(CARD, "relative z-20")} data-testid="dock-semi-hero">
      {/* MEDIA BAND. The scrim fades to the card plate colour so the art
          tile below can overlap it without a visible seam. 64px is the
          measured sweet spot: tall enough to read as a graphic behind the
          52–56px art tile, short enough that the pre-sale stack still
          lands inside the dock's 882px content box. */}
      {/* rounded-t-2xl is now this band's OWN job. It used to inherit the
          corner from the root's overflow-hidden; with that clip gone (see
          above) a square band would poke out past the card's rounded top. */}
      <div
        className="relative w-full overflow-hidden rounded-t-2xl"
        style={{ height: HERO_BAND_H }}
      >
        {banner && (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={banner}
            alt=""
            aria-hidden
            className="absolute inset-0 h-full w-full object-cover"
          />
        )}
        <div className="absolute inset-0" style={{ background: t.band }} />
        <div className="absolute inset-0 bg-gradient-to-t from-[#151815] via-[#151815]/30 to-transparent" />
        {/* ⚠️ THE KICKER CHIP IS NO LONGER HERE — round 43. It used to be
            pinned at left-2.5/top-2.5 ON the band, which is precisely what
            forced the band to stay tall: a 9px chip at a 10px inset plus the
            h-8 ⤢ control needs ~44px of band before anything overlaps, and
            the art tile then had to ride further to reach it. The founder's
            note for Creators — "relocate the token badge so everything fits
            without scrolling" — is exactly this move: the badge is now the
            head of the META LINE below (see the identity block), so the band
            is pure graphic and shrank 64 -> HERO_BAND_H (36px) on all three
            surfaces.
            Nothing was deleted; the chip renders the same text and icon. */}
        <div className="absolute right-2 top-1">
          <ExpandButton onExpand={onExpand} />
        </div>
        {/* ⚠️ `bandMeta` NO LONGER RENDERS ON THE BAND — round 43, and this
            is forced rather than stylistic. It used to sit bottom-right of a
            64px band; at 36px the band no longer has two vertical slots, and
            leaving it there put the market-number chip underneath the ⤢
            control (measured: chip y 14–32, button y 4–32 — a real overlap,
            and the chip would have swallowed the button's clicks). It now
            rides the right edge of the META LINE below, which is the only
            other full-width row in this header. Same chip, same content. */}
      </div>

      {/* IDENTITY — the art tile rides UP into the band (-mt-6) so the
          two read as one graphic, the pattern the full detail surfaces
          use for their hero. */}
      <div className="flex items-start gap-2.5 px-3 pb-2">
        {/* `relative z-10` is REQUIRED, not decorative. The tile is pulled
            -mt-6 (24px) into the 64px band above it, so its top quarter
            physically overlaps the band — and the band is a POSITIONED
            element (`relative`, because its scrim/chip/⤢ are absolutely
            placed inside it) while this wrapper was `position: static`.
            CSS paints positioned siblings above non-positioned ones
            REGARDLESS of DOM order, so the band's `from-[#151815]` scrim
            painted straight over the overlapping 24px of the avatar.
            Measured before the fix on the Predictions hero (1680×1000):
            avatar box y 130..186, band bottom y 154, and
            document.elementFromPoint 6px inside the avatar's top returned
            the scrim div — the avatar was NOT the topmost paint there.
            Giving the wrapper its own position + z-index puts it back on
            top. Fixed here on the SHARED hero, so the pre-sale, market and
            (round 42) creator-token headers are all corrected at once. */}
        <div className={cn("relative z-10 -mt-6 shrink-0 rounded-2xl ring-2", t.ring)}>
          {art}
        </div>
        <div className="min-w-0 flex-1 pt-0.5">
          {/* META LINE — round 43. One compact row ABOVE the title carrying
              the kicker badge and whatever provenance the surface owns.
              This is the founder's ask on Predictions ("collapse that info
              into a compact line above the title in smaller print") and the
              lever on Creators ("relocate the token badge"), and it is the
              SAME row on all three so the headers stay one system.
              It is deliberately smaller than the 15px title (10px) and it
              min-w-0/overflow-hidden so a long handle truncates instead of
              wrapping the row to two lines — a wrap here would hand back
              the height this whole pass is trying to recover. */}
          <div className="flex min-w-0 items-center gap-1.5 overflow-hidden pb-0.5">
            <span
              className={cn(
                "inline-flex shrink-0 items-center gap-1 rounded border px-1 py-px text-[9px] font-extrabold uppercase leading-[1.35] tracking-[0.12em]",
                t.chip
              )}
            >
              {kickerIcon}
              {kicker}
            </span>
            {meta}
            {bandMeta && <span className="ml-auto shrink-0">{bandMeta}</span>}
          </div>
          <div
            className={cn(
              "text-[15px] font-extrabold leading-tight text-white",
              twoLineTitle ? "line-clamp-2" : "truncate"
            )}
            title={title}
          >
            {title}
          </div>
          {/* THE TAGLINE, INSIDE the identity column — round 43. It used to
              be a full-width <p> BELOW this whole row, which meant it began
              under the 56px art tile and paid for its own px-3/pb-2 on top
              of the row's. Sitting in the text column instead, it fills the
              vertical space the art tile was already reserving: measured,
              that alone is 11px off the hero for the same sentence.
              line-clamp-1, not -2 — the second line only ever appeared on
              the longest taglines and the full copy is in the title
              attribute and one ⤢ Expand away. */}
          {blurb && (
            <div
              className="mt-0.5 line-clamp-1 text-[11px] leading-tight text-ink-400"
              title={blurb}
            >
              {blurb}
            </div>
          )}
        </div>
      </div>

      {actions && (
        <div className="border-t border-white/[0.05] px-2 py-0.5">
          {actions}
        </div>
      )}
    </div>
  );
}

/** The PROVENANCE fragment for the hero's meta line — round 43.
 *
 *  Founder note, verbatim: "The 'Opened X days ago by' bubble with the
 *  round avatar and creator handle takes a full eye line — collapse that
 *  info into a compact line above the title in smaller print with a square
 *  rounded-corner avatar and yellow handle."
 *
 *  So, literally: 10px type (the title is 15px), a 13px SQUARE tile with a
 *  3px corner radius (`rounded-[3px]` — square-with-rounded-corners, NOT
 *  the `rounded-full` circle the deleted row used), and the handle in
 *  `text-amber-300`. Amber-300 is the choice over `text-yellow-300`
 *  because it is the exact token HeaderGridIcon's `yellow` tone already
 *  burns for its icon + count, and that row sits 30px below this line on
 *  every one of these headers — two different yellows stacked that close
 *  would read as a mistake.
 *
 *  Everything is optional and everything hides when null: `avatarUrl` is
 *  nullable on both payloads (Tv2Creator.avatarUrl, createdBy.avatarUrl),
 *  and a launch whose creatorAddress matches no Sigma user has `handle:
 *  null` — in which case the caller passes the short wallet instead, which
 *  is what DockPresaleFacts already did. Nothing here is derived. */
function DockProvenance({
  avatarUrl,
  handle,
  handleTitle,
  when,
  whenTitle,
  lead,
}: {
  avatarUrl?: string | null;
  /** Rendered as @handle. */
  handle?: string | null;
  handleTitle?: string;
  /** Already-formatted age, e.g. "41d ago" / "86d". */
  when?: string | null;
  whenTitle?: string;
  /** A leading fact that belongs on this line rather than in `sub` — the
   *  launches put their $TICKER here so the sub row is free for the
   *  tagline (that swap is what pays for this line on those two views). */
  lead?: React.ReactNode;
}) {
  const initial = (handle?.[0] ?? "?").toUpperCase();
  return (
    <span className="flex min-w-0 items-center gap-1 text-[10px] font-bold leading-[1.35]">
      {lead != null && (
        <>
          <span className="shrink-0 text-ink-300">{lead}</span>
          <span className="shrink-0 text-ink-700">·</span>
        </>
      )}
      {handle && (
        <>
          {avatarUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={avatarUrl}
              alt=""
              aria-hidden
              loading="lazy"
              decoding="async"
              className="h-[13px] w-[13px] shrink-0 rounded-[3px] bg-ink-900 object-cover"
            />
          ) : (
            <span
              aria-hidden
              className="inline-flex h-[13px] w-[13px] shrink-0 items-center justify-center rounded-[3px] bg-ink-800 text-[8px] font-black text-ink-300"
            >
              {initial}
            </span>
          )}
          <span className="truncate text-amber-300" title={handleTitle}>
            @{handle}
          </span>
        </>
      )}
      {when && (
        <>
          {handle && <span className="shrink-0 text-ink-700">·</span>}
          <span className="shrink-0 text-ink-500" title={whenTitle}>
            {when}
          </span>
        </>
      )}
    </span>
  );
}

/** ♥ + ◆ pair for the pre-sale AND creator-token icon rows.
 *
 *  Lifted from HeaderActionRow's own heart/diamond behaviour rather than
 *  re-invented: the heart fires the app's REAL DiamondRewards bus (float
 *  -up, burst, diamond flight to the footer PTS counter) and the ◆ counts
 *  what this session actually credited. Neither renders a TOTAL, because
 *  no per-mint heart or diamond aggregate is indexed — serializeForCard
 *  pins heartCount/diamondReward to null — and inventing one here would
 *  reintroduce exactly the fake five-figure counts that were removed from
 *  the expanded view.
 *
 *  Round 42: `subject` ("pre-sale" | "token") is the ONLY thing that
 *  differs between the two rows, and it only reaches the hover copy — the
 *  behaviour is byte-identical, so the token branch shares this component
 *  instead of getting a second copy that would drift.
 *
 *  ── Round 43 — THE ◆ NEVER MOVED, and here is why ────────────────────
 *  The ♥ tile always did the real thing (rewards.rewardFromHeart runs the
 *  app-standard float-up + burst + two diamond flights and credits the
 *  footer PTS counter). The ◆ tile beside it did NOT: it counted a
 *  `tv2:diamond-credit` window event, and the ONLY dispatcher of that
 *  event in the whole repo is BondingBar.tsx — a TradeViewV2 component the
 *  dock never mounts. So the heart animated, the PTS counter ticked, and
 *  the ◆ next to it stayed blank forever. It was a counter listening on a
 *  wire nothing was plugged into.
 *
 *  The fix is to read the value the bus ALREADY publishes:
 *  useDiamondRewards().bonus, documented on DiamondRewardsValue as
 *  "Client-side diamonds earned this session — the footer adds this to its
 *  server `points` so the PTS counter reflects live taps". That is the
 *  same number AccountSwitcherFooter renders (`points + rewards.bonus`),
 *  so the ◆ here and the PTS counter in the left rail are now provably the
 *  same quantity — tap the ♥ and BOTH move, because there is only one
 *  source. No local tally, no second event, nothing to drift.
 *
 *  ⚠️ THE HOVER COPY CHANGED WITH IT, deliberately. `bonus` is a SESSION
 *  total across every surface, not a per-mint aggregate, so the old copy
 *  ("earned from engagement on this pre-sale") would have been a lie about
 *  a real number — worse than the blank it replaces. There is no per-mint
 *  diamond aggregate to show: serializeForCard pins diamondReward to null.
 *  So the tile now says what it is.
 *
 *  COOLDOWN: matched to the app-wide cue-card heart, not invented. That
 *  standard is a 1-hour, per-subject `sigma:heart:<id>` localStorage stamp
 *  — see useCardEngagement (HEART_COOLDOWN_MS = 60 * 60 * 1000) and the
 *  shared onCooldown/stamp helpers exported from CueCardAvatar, which the
 *  DEX screener rows already use. Replacing the old one-shot
 *  `if (hearted) return` with it means the SAME token hearted from a cue
 *  card and from the dock shares one window (same key, same storage), the
 *  dock remembers across remounts, and the user can heart again in an hour
 *  instead of never. It does NOT write the /api/cue-hearts ledger: this
 *  tile renders no total, so there is nothing here for a ledger read to
 *  reconcile against, and adding a write with no read would be a
 *  half-wired path. */
function DockHeartDiamondPair({
  subject,
  /** Cooldown subject — the launch mint. The key is deliberately the app
   *  standard `sigma:heart:<id>`, so this shares its window with every
   *  other heart on the same asset. */
  subjectId,
}: {
  subject: "pre-sale" | "token";
  subjectId: string;
}) {
  const rewards = useDiamondRewards();
  // Hydrated from localStorage on mount (SSR must render un-hearted or the
  // markup mismatches), then flipped by the tap itself.
  const [hearted, setHearted] = useState(false);
  useEffect(() => {
    setHearted(onCooldown(heartKey(subjectId)));
  }, [subjectId]);
  const sessionDiamonds = rewards?.bonus ?? 0;
  return (
    <>
      <HeaderGridIcon
        plain
        wide
        tone="rose"
        label="Likes"
        desc={
          hearted
            ? `You already hearted this ${subject} — hearts reset hourly.`
            : `Like this ${subject} — sends a Diamond to you and the creator.`
        }
        count={hearted ? "1" : undefined}
        icon={<Heart size={15} fill="currentColor" />}
        onClick={(e) => {
          // Re-read the stamp rather than trusting local state: another
          // surface (a cue card, the DEX row) may have hearted this exact
          // mint since this component mounted.
          if (onCooldown(heartKey(subjectId))) {
            setHearted(true);
            return;
          }
          stamp(heartKey(subjectId));
          setHearted(true);
          const diamondRect =
            document
              .querySelector('button[aria-label="Diamond rewards"]')
              ?.getBoundingClientRect() ?? null;
          rewards?.rewardFromHeart({
            heartRect: e.currentTarget.getBoundingClientRect(),
            diamondRect,
            creatorRect: null,
            amount: 1,
          });
        }}
      />
      <HeaderGridIcon
        plain
        wide
        tone="green"
        label="Diamond rewards"
        desc="Diamonds you have earned this session — the same running total the PTS counter in the left rail is showing."
        count={sessionDiamonds > 0 ? String(sessionDiamonds) : undefined}
        icon={<DiamondGlyph size={15} />}
      />
    </>
  );
}

/** The LAUNCH LINK TILES — Telegram · Website · X · Contract.
 *
 *  Round 42: extracted out of DockPresaleActionRow so the creator-token
 *  row renders the IDENTICAL tiles (same order, same icons, same URL
 *  normalisation, same Popover) instead of a second hand-written copy.
 *  Both rows read the same `launch.socials` bag, so a divergence here
 *  would be a bug in one of them by definition.
 *
 *  Every social tile is conditional: `socials` is a free-form JSON bag on
 *  TokenLaunch and creators routinely fill none of it, so a tile with no
 *  href must not render (a dead Globe that goes to "https://undefined" is
 *  worse than no Globe). The CONTRACT tile is unconditional because a
 *  launch row always has a mint — it is the one external link every
 *  launch, pre-sale or live, genuinely has. */
function DockLaunchLinkTiles({
  launch,
  /** Only reaches the Telegram hover copy. */
  subject,
}: {
  launch: LaunchCardData;
  subject: "pre-sale" | "token";
}) {
  const socials = launch.socials ?? {};
  return (
    <>
      {socials.telegram && (
        <HeaderGridIcon
          tone="neutral"
          label="Telegram"
          desc={`Join the Telegram community for this ${subject}.`}
          href={
            /^https?:\/\//i.test(socials.telegram)
              ? socials.telegram
              : `https://t.me/${socials.telegram.replace(/^@/, "")}`
          }
          icon={<Send size={15} />}
        />
      )}
      {socials.website && (
        <HeaderGridIcon
          tone="neutral"
          label="Website"
          desc={socials.website}
          href={
            /^https?:\/\//i.test(socials.website)
              ? socials.website
              : `https://${socials.website}`
          }
          icon={<Globe size={15} />}
        />
      )}
      {socials.twitter && (
        <HeaderGridIcon
          tone="neutral"
          label="X / Twitter"
          desc={socials.twitter}
          href={
            /^https?:\/\//i.test(socials.twitter)
              ? socials.twitter
              : `https://x.com/${socials.twitter.replace(/^@/, "")}`
          }
          icon={<XLogo size={14} />}
        />
      )}
      <HeaderGridIcon
        tone="neutral"
        label="Contract"
        desc={launch.mint}
        href={`https://solscan.io/token/${launch.mint}`}
        icon={<Link2 size={15} />}
      />
    </>
  );
}

/** Pre-sale icon row — HeaderActionRow's tile set, minus the two entries
 *  a pre-sale cannot honestly offer, plus the two it can.
 *
 *  DROPPED: "Liquidity" (there is no pool until the curve graduates —
 *  offering "add liquidity and earn a share of trading fees" on a token
 *  that has never traded is a lie) and "Creator Rewards" (the fee stream
 *  those rewards come from doesn't start until launch).
 *  ADDED: the curve-fill tile (the pre-sale's headline number, in the
 *  blue tone) and Contract → Solscan, which is the one external link a
 *  pre-sale always has. */
function DockPresaleActionRow({ token }: { token: Tv2TokenData }) {
  const l = token.launch;
  const raised = token.raisedSol ?? l.raisedSol;
  const pct =
    raised != null && l.graduationSol > 0
      ? Math.max(0, Math.min(100, (raised / l.graduationSol) * 100))
      : null;
  return (
    <div
      className="flex flex-wrap items-center gap-x-1.5 gap-y-1.5"
      data-testid="dock-semi-presale-icons"
    >
      <HeaderGridIcon
        tone="neutral"
        label="Alerts"
        desc="Get raise & launch alerts for this pre-sale."
        icon={<Bell size={15} />}
      />
      <HeaderGridIcon
        tone="neutral"
        label="Watchlist"
        desc="Add this pre-sale to your watchlist."
        icon={<Star size={15} />}
      />
      <DockLaunchLinkTiles launch={l} subject="pre-sale" />
      {pct != null && (
        <HeaderGridIcon
          wide
          tone="blue"
          label="Pre-sale fill"
          desc={`${raised?.toFixed(2)} of ${l.graduationSol.toFixed(0)} SOL committed to this pre-sale.`}
          count={`${pct.toFixed(0)}%`}
          icon={<Flame size={14} />}
        />
      )}
      <DockHeartDiamondPair subject="pre-sale" subjectId={l.mint} />
    </div>
  );
}

/** Creator-token icon row — round 42.
 *
 *  The founder's ask was that the token modal get "the same header
 *  graphic, icon set and hover treatment". The token's honest link set is
 *  RICHER than a pre-sale's, so this is HeaderActionRow's full tile list
 *  (the expanded trading page's own row) rather than the pre-sale subset:
 *  the two entries a pre-sale had to drop are both legitimate here —
 *  Creator Rewards (the fee stream is live once the token trades) and
 *  Liquidity (there is a pool). Order matches HeaderActionRow exactly:
 *    Alerts · Watchlist · Telegram · Website · X · Contract ·
 *    Creator Rewards · Liquidity · ♥ · ◆
 *  with Contract slotted after the socials, matching where the pre-sale
 *  row already puts it, so the two dock rows read as one system.
 *
 *  Both Creator Rewards and Liquidity are ACTION tiles in HeaderActionRow
 *  — no onClick, no href, hover copy only — and they stay that way here.
 *  Wiring them to real flows is out of this round's scope, and inventing a
 *  destination would be worse than the honest tooltip. */
function DockTokenActionRow({ token }: { token: Tv2TokenData }) {
  const l = token.launch;
  return (
    <div
      className="flex flex-wrap items-center gap-x-1.5 gap-y-1.5"
      data-testid="dock-semi-token-icons"
    >
      <HeaderGridIcon
        tone="neutral"
        label="Alerts"
        desc="Get price & activity alerts for this token."
        icon={<Bell size={15} />}
      />
      <HeaderGridIcon
        tone="neutral"
        label="Watchlist"
        desc="Add this token to your watchlist."
        icon={<Star size={15} />}
      />
      <DockLaunchLinkTiles launch={l} subject="token" />
      <HeaderGridIcon
        tone="green"
        label="Creator Rewards"
        desc="Smart-contract creator rewards earned from this token's activity."
        icon={<HandCoins size={15} />}
      />
      <HeaderGridIcon
        tone="blue"
        label="Liquidity"
        desc="Add liquidity to the pool and earn a share of trading fees."
        icon={<Droplet size={16} fill="currentColor" strokeWidth={1.5} />}
      />
      <DockHeartDiamondPair subject="token" subjectId={l.mint} />
    </div>
  );
}

/** Prediction icon row — the same HeaderGridIcon tiles the pre-sale and
 *  token rows use, carrying the market's REAL bundled figures (volume /
 *  liquidity / deadline / diamond reward). Each one hides when its field
 *  is null, which is the /open serializer's honesty contract:
 *  liquidityUsdc and diamondReward are nullable columns, not zeros.
 *
 *  ── Round 42: the LINK tiles ────────────────────────────────────────
 *  The founder asked for "the full creator icon row with website, smart
 *  contract, and related links". Until now this row carried STATS only,
 *  so a docked market had no way out to anything.
 *
 *  What it can honestly carry is decided entirely by
 *  LivePredictionCardData, which is a different payload from a launch's:
 *    • Market page  — `slug`. Every market has one; the page is where the
 *      long-form `description` (resolution criteria, context, sources)
 *      lives. This is the market's "website" — the Globe is pointed at
 *      the real destination rather than at nothing.
 *    • Contract     — `escrowAddress`, the per-market on-chain escrow
 *      PDA. Schema comment: "On-chain escrow (Solscan-verifiable)". This
 *      IS the smart contract, and it is `String?` — legacy AMM markets
 *      never got one — so the tile hides when it is null.
 *    • Creator      — `createdBy`, the REAL market author bundled into
 *      /open. Links to their Sigma profile. Optional on the payload
 *      (sources that don't carry it hand us null), so it hides too.
 *
 *  What it deliberately does NOT carry, and why, so nobody re-adds it:
 *  there is NO external website / X / Telegram for a prediction market.
 *  PredictionMarket has no socials JSON and no website column — those
 *  three tiles on the pre-sale/token rows read `launch.socials`, which
 *  has no analogue here. Inventing hrefs for them would put three dead
 *  links on every market, so the row carries the three real ones instead.
 *
 *  `slug` and `createdBy` are INTERNAL routes; HeaderGridIcon renders
 *  every `href` as a target=_blank anchor. That is intentional here: the
 *  dock is a persistent side column and the founder's whole point is that
 *  it does NOT navigate the page under you — opening these in a new tab
 *  keeps the docked market docked.
 *
 *  The market link is the ANCHOR form `/prediction-markets#<slug>`, which
 *  is the only permalink this app actually has — see the note at the tile
 *  itself. An earlier draft used `/prediction-markets/<slug>`, which 404s. */
function DockMarketActionRow({
  market,
  closesIn,
}: {
  market: LivePredictionCardData;
  closesIn: string | null;
}) {
  const volume = Number.parseFloat(market.volumeUsdc);
  const liq =
    market.liquidityUsdc != null
      ? Number.parseFloat(market.liquidityUsdc)
      : NaN;
  return (
    <div
      className="flex flex-wrap items-center gap-x-1.5 gap-y-1.5"
      data-testid="dock-semi-market-icons"
    >
      <HeaderGridIcon
        tone="neutral"
        label="Alerts"
        desc="Get price & resolution alerts for this market."
        icon={<Bell size={15} />}
      />
      <HeaderGridIcon
        tone="neutral"
        label="Watchlist"
        desc="Add this market to your watchlist."
        icon={<Star size={15} />}
      />
      {/* ── Links. Same slot in the row the launch rows put theirs in
          (straight after Alerts/Watchlist, before the metric tiles), so
          the three dock headers share one grammar. ── */}
      {/* ⚠️ THE HASH, NOT A PATH SEGMENT. `/prediction-markets/<slug>` does
          not exist — the (app) route group has a single
          prediction-markets/page.tsx and no [slug] directory, so that URL is
          a 404 on every market. The app's canonical market permalink is the
          anchor form, and four other consumers already build it that way:
          ExpandedMarketModal, MarketQuoteComposer, MarketEngagementRow and
          PredictionMarketCueCard. `slug` is non-optional on the payload, so
          there is deliberately no guard here — unlike its two neighbours
          below, this tile always renders. */}
      <HeaderGridIcon
        tone="neutral"
        label="Market page"
        desc="Open the full market page — resolution criteria, sources and the complete order history."
        href={`/prediction-markets#${market.slug}`}
        icon={<Globe size={15} />}
      />
      {market.createdBy && (
        <HeaderGridIcon
          tone="neutral"
          label="Creator"
          desc={`@${market.createdBy.username} created this market.`}
          href={`/profile/${market.createdBy.username}`}
          icon={<UserRound size={15} />}
        />
      )}
      {market.escrowAddress && (
        <HeaderGridIcon
          tone="neutral"
          label="Contract"
          desc={market.escrowAddress}
          href={`https://solscan.io/account/${market.escrowAddress}`}
          icon={<Link2 size={15} />}
        />
      )}
      {Number.isFinite(volume) && volume > 0 && (
        <HeaderGridIcon
          wide
          tone="green"
          label="Volume"
          desc="Total matched volume across both sides of this market."
          count={formatUsdc(market.volumeUsdc)}
          icon={<TrendingUp size={14} />}
        />
      )}
      {Number.isFinite(liq) && liq > 0 && (
        <HeaderGridIcon
          wide
          tone="blue"
          label="Liquidity"
          desc="Capital sitting in the market maker — how much size the book can absorb."
          count={formatUsdc(market.liquidityUsdc as string)}
          icon={<Droplet size={14} fill="currentColor" strokeWidth={1.5} />}
        />
      )}
      {closesIn && (
        <HeaderGridIcon
          wide
          tone="yellow"
          label="Closes"
          desc="Time left before this market stops accepting bets."
          count={closesIn}
          icon={<Clock size={14} />}
        />
      )}
      {market.diamondReward != null && market.diamondReward > 0 && (
        <HeaderGridIcon
          plain
          wide
          tone="green"
          label="Diamond rewards"
          desc="Diamond reward points granted for betting on this market."
          count={String(market.diamondReward)}
          icon={<DiamondGlyph size={15} />}
        />
      )}
    </div>
  );
}

/** One cell of a dock facts grid — a small caps label over a bold value.
 *  Shared by the pre-sale facts block and the market meta block so the
 *  two dense bottoms read as the same system. */
function DockFact({
  label,
  value,
  title,
  tone,
}: {
  label: string;
  value: React.ReactNode;
  title?: string;
  tone?: "blue";
}) {
  return (
    <div className="min-w-0 px-2 py-1.5" title={title}>
      <div className="truncate text-[9px] font-bold uppercase tracking-wide text-ink-500">
        {label}
      </div>
      <div
        className={cn(
          "mt-0.5 truncate text-[12px] font-extrabold tabular-nums",
          tone === "blue" ? "text-blue-200" : "text-white"
        )}
      >
        {value}
      </div>
    </div>
  );
}

/** One cell of the hairline stat strip under the chart.
 *
 *  Round 43: the strip is now ONE line, not two. It was a stacked
 *  label-over-value cell (9px caps + 12px number + padding = 47px of a
 *  776px column on a 1440×900 Mac); it is now label and value side by side
 *  on a single 20px baseline. Same three facts, same sources, same
 *  tabular-nums — 27px cheaper, which on the Creators view is the
 *  difference between the trade ticket sitting above the fold and below
 *  it. `title` carries the long form for the cells that have one. */
function StripStat({
  label,
  value,
  tone,
  title,
}: {
  label: string;
  value: string;
  tone?: "up" | "down";
  title?: string;
}) {
  return (
    <div
      className="flex min-w-0 items-baseline justify-center gap-1 px-1.5 py-0.5 first:justify-start last:justify-end"
      title={title}
    >
      <span className="shrink-0 text-[9px] font-bold uppercase tracking-wide text-ink-500">
        {label}
      </span>
      <span
        className={cn(
          "truncate text-[11px] font-extrabold tabular-nums",
          tone === "up"
            ? "text-[#4ade80]"
            : tone === "down"
              ? "text-[#fb7185]"
              : "text-white"
        )}
      >
        {value}
      </span>
    </div>
  );
}

/** Range pills — the chart card's window control. Small enough to sit on
 *  the price-header row at the dock's ~496px content width. */
function DockRangePills({
  value,
  onChange,
}: {
  value: DockRange;
  onChange: (r: DockRange) => void;
}) {
  return (
    <div
      className="flex shrink-0 items-center gap-0.5 rounded-lg border border-[#232723] bg-ink-950/60 p-0.5"
      role="group"
      aria-label="Chart range"
    >
      {DOCK_RANGES.map((r) => (
        <button
          key={r}
          type="button"
          onClick={() => onChange(r)}
          aria-pressed={value === r}
          className={cn(
            "h-6 rounded-md px-1.5 text-[10px] font-extrabold tabular-nums transition",
            value === r
              ? "bg-[#242824] text-white"
              : "text-ink-500 hover:text-white"
          )}
        >
          {r}
        </button>
      ))}
    </div>
  );
}

/* ── Token / presale ────────────────────────────────────────────── */

/** Fused price header + REAL chart + stat strip.
 *
 *  Data: the indexer's REAL series first (the exact useTv2Series chain
 *  the full V2 renders) for the SELECTED range, falling back to the V2's
 *  own procedural per-mint demo series so mock/preview entries — which
 *  have no indexed trades — still chart instead of sitting empty. That
 *  fallback is unchanged from v2, but it is now LABELLED ("sample") so a
 *  procedural curve is never mistaken for this token's real history. */
function DockTokenChartCard({ token }: { token: Tv2TokenData }) {
  const l = token.launch;
  const [range, setRange] = useState<DockRange>("1D");
  const mcapScale =
    l.priceUsd > 0 && l.marketCapUsd > 0 ? l.marketCapUsd : null;
  const real = useTv2Series(l.mint, range, mcapScale, NO_CALLOUTS);
  const demo = real.series == null && !real.loading;
  const series =
    real.series ??
    (real.loading
      ? null
      : tv2DemoSeries(l.mint)[range] ?? tv2DemoSeries(l.mint)["1D"]);

  // Static, control-less ChartUi for the compact mount: V2's default look
  // (candles + grid + volume + crosshair, MCap axis), no indicator/callout
  // chrome — the ⤢ Expand is where the full controls live. Only the active
  // range label tracks the pills.
  const ui = useMemo<ChartUi>(
    () => ({
      chartType: "candles",
      setChartType: () => {},
      showGrid: true,
      setShowGrid: () => {},
      showVolume: true,
      setShowVolume: () => {},
      crosshair: true,
      setCrosshair: () => {},
      indicators: [],
      toggleIndicator: () => {},
      showBubbles: false,
      setShowBubbles: () => {},
      priceMode: false,
      setPriceMode: () => {},
      scaleMode: "auto",
      setScaleMode: () => {},
      rangeLabel: range,
    }),
    [range]
  );

  const up = l.change24h >= 0;
  // Bonding-curve fill, folded into the stat strip below (round 43 — see
  // the note there). Exactly DockCurveStrip's old guard: only a LIVE
  // (pre-graduation) launch that actually carries a raise figure and a real
  // target has an honest percentage; anything else renders no cell at all
  // rather than a 0%.
  const curveRaised = token.raisedSol ?? l.raisedSol;
  const curvePct =
    l.phase === "live" && curveRaised != null && l.graduationSol > 0
      ? Math.max(0, Math.min(100, (curveRaised / l.graduationSol) * 100))
      : null;
  return (
    <div className={cn(CARD, "overflow-hidden")} data-testid="dock-semi-chart">
      {/* PRICE HEADER — market cap + 24h change on the left, the range
          control on the right. One row, ~40px, replacing the v2 bubble's
          three bordered boxes.
          Round 43: the "MARKET CAP" caption moved onto the value's own
          baseline (it was a 9px line of its own above it) and the ⚠️ SAMPLE
          badge moved up here from its own full-width row at the card's base
          — see the note at that badge. */}
      <div className="flex items-center justify-between gap-2 px-3 pb-1 pt-1.5">
        <div className="flex min-w-0 items-baseline gap-1.5">
          <span className="shrink-0 text-[9px] font-bold uppercase tracking-wide text-ink-500">
            MCap
          </span>
          <span className="truncate text-[19px] font-extrabold leading-none tabular-nums text-white">
            {fmtUsdCompact(l.marketCapUsd)}
          </span>
          <span
            className={cn(
              "shrink-0 text-[12px] font-extrabold tabular-nums",
              up ? "text-[#4ade80]" : "text-[#fb7185]"
            )}
          >
            {up ? "+" : ""}
            {l.change24h.toFixed(1)}%
          </span>
          {/* Honesty tag — the procedural fallback is DRAWN, not indexed.
              Round 41 gave this its own 22px full-width row at the bottom of
              the card, which is a whole eye line for a caveat. It is now a
              chip riding the price header: same claim, same condition, same
              wording in the tooltip, ~22px cheaper, and arguably better
              placed — it now sits next to the number it is qualifying
              rather than under the card it qualifies. */}
          {demo && (
            <span
              className="shrink-0 rounded border border-amber-400/30 bg-amber-500/10 px-1 py-px text-[8px] font-extrabold uppercase tracking-wider text-amber-300/90"
              title="Sample shape — a procedural curve, not this token's indexed trade history."
            >
              Sample
            </span>
          )}
        </div>
        <DockRangePills value={range} onChange={setRange} />
      </div>

      {/* CHART — the real lightweight-charts engine, dock-sized. */}
      <div className="px-1.5">
        <div
          className="relative w-full select-none"
          style={{ height: DOCK_CHART_H }}
          data-testid="dock-semi-tv2-chart"
        >
          {series ? (
            <DockTv2Chart series={series} ui={ui} />
          ) : (
            <div className="h-full w-full animate-pulse rounded-xl bg-ink-900/60" />
          )}
        </div>
      </div>

      {/* STAT STRIP — hairline row, no nested boxes.
          Round 43: the BONDING-CURVE fill joined it as a fourth cell. It
          used to be DockCurveStrip — a whole separate card (title row +
          progress bar + its own 2px border + the 10px stack gap ≈ 65px)
          rendered only for pre-graduation tokens, which meant the token
          view's height CHANGED with the token's phase and a bonding token
          overflowed the dock even when a graduated one didn't. The fact it
          carried (raised / target, and the % of the two) is preserved here
          in full — the number and both operands are in the cell and its
          tooltip. What is genuinely gone is the 6px progress BAR, which was
          a second rendering of the same percentage; the full bonding bar is
          one ⤢ Expand click away in TradeViewV2. */}
      <div
        className={cn(
          "mt-1 grid divide-x divide-white/[0.05] border-t border-white/[0.05] px-1",
          curvePct != null ? "grid-cols-4" : "grid-cols-3"
        )}
      >
        <StripStat label="Price" value={tv2FmtPrice(l.priceUsd)} />
        <StripStat label="24h Vol" value={fmtUsdCompact(l.volumeUsd24h)} />
        <StripStat label="Holders" value={fmtCount(l.holders)} />
        {curvePct != null && (
          <StripStat
            label="Curve"
            value={`${curvePct.toFixed(0)}%`}
            title={`Bonding curve — ${curveRaised?.toFixed(2)} of ${l.graduationSol.toFixed(0)} SOL raised.`}
          />
        )}
      </div>
    </div>
  );
}

/** Pre-sale raise card — REAL raisedSol / graduationSol. Stands in for
 *  the chart on a pre-sale, which by definition has no trade history:
 *  the v2 mount fell through to the procedural demo series and drew
 *  invented candles for a token that has never traded.
 *
 *  Round 41: the readout is now the SHARED PresaleProgressRing in the
 *  pre-sale BLUE, sized 104 for the dock's 494px column. The flat bar it
 *  replaces was a GREEN gradient with a green glow — the one place in the
 *  app where a pre-sale wore the live-token colour, and the thing the
 *  founder called out first. The ring's stroke-dashoffset transition is
 *  the sweep: the arc animates to its fill position on mount and re-sweeps
 *  whenever the raise moves, instead of a bar snapping to a width.
 *
 *  The left column states the same three SOL figures the full pre-sale
 *  detail surface leads with (raised / goal / still needed) so expanding
 *  never contradicts the dock. All three are the launch row's own
 *  numbers; `remaining` is goal − raised, not an estimate. */
function DockPresaleRaiseCard({ token }: { token: Tv2TokenData }) {
  const l = token.launch;
  const raised = token.raisedSol ?? l.raisedSol ?? 0;
  const goal = l.graduationSol > 0 ? l.graduationSol : null;
  const pct = goal ? Math.max(0, Math.min(100, (raised / goal) * 100)) : null;
  const remaining = goal ? Math.max(0, goal - raised) : null;
  return (
    // Round 43: p-3 -> px-3 py-1.5 and the ring 104 -> 80. The ring is still
    // the sweeping PresaleProgressRing in pre-sale blue (round 41's whole
    // point); it is just sized for a 776px column instead of an 884px one.
    <div
      className={cn(CARD, "flex items-center gap-3 px-3 py-1.5")}
      data-testid="dock-semi-presale-raise"
    >
      <div className="min-w-0 flex-1">
        <div className="text-[9px] font-bold uppercase tracking-wide text-ink-500">
          Raised
        </div>
        <div className="flex items-baseline gap-1.5">
          <span
            className="text-[26px] font-extrabold leading-none tabular-nums text-white"
            style={{ textShadow: "0 0 16px rgba(59,130,246,0.45)" }}
          >
            {raised.toFixed(2)}
          </span>
          <span className="text-[11px] font-extrabold uppercase tracking-wider text-blue-300">
            SOL
          </span>
        </div>
        {/* Goal / still-needed: was a 2-column stacked label-over-value
            grid (two 9px captions on their own lines). Same two figures,
            same derivation (`remaining` is goal − raised, not an estimate),
            now inline on their own baselines. */}
        <div className="mt-1.5 flex flex-col gap-0.5">
          <div className="flex items-baseline gap-1.5">
            <span className="shrink-0 text-[9px] font-bold uppercase tracking-wide text-ink-500">
              Goal
            </span>
            <span className="text-[12px] font-extrabold tabular-nums text-ink-200">
              {goal ? `${goal.toFixed(0)} SOL` : "—"}
            </span>
          </div>
          <div className="flex items-baseline gap-1.5">
            <span className="shrink-0 text-[9px] font-bold uppercase tracking-wide text-ink-500">
              Still needed
            </span>
            <span className="text-[12px] font-extrabold tabular-nums text-blue-200">
              {remaining != null ? `${remaining.toFixed(0)} SOL` : "—"}
            </span>
          </div>
        </div>
      </div>
      {pct != null && goal != null && (
        <PresaleProgressRing
          pct={pct}
          target={goal}
          size={80}
          strokeWidth={8}
          glowBlur={10}
          valueSize={22}
          valueGlowBlur={12}
          valueGlowAlpha={0.7}
          caption="filled"
        />
      )}
    </div>
  );
}

/** Pre-sale facts — the dense lower block, built ONLY from fields the
 *  launch row actually carries.
 *
 *  What is deliberately NOT here: price, market cap and 24h volume. A
 *  pre-sale hasn't traded, and the serializer says so literally —
 *  demoPresaleRowToLaunch comments "A pre-sale has no market yet — zeros,
 *  never a fabricated price", and real PUMP_MAX rows are the same shape.
 *  Rendering "$0.00" three times would have filled the gap while telling
 *  the user nothing, so the block carries what IS known instead:
 *  participation, age, who is behind it, and where the contract lives.
 *
 *  ── Round 43: the SECOND ROW is gone, and nothing was lost with it ────
 *  It read Creator · Contract · Chain, and all three had moved elsewhere
 *  on this same screen by round 42:
 *    • Creator  — now the ◻@handle on the hero's meta line, in the exact
 *      treatment the founder specified for Predictions, avatar included.
 *      (That line ALSO carries the age, so this block's AGE cell is the
 *      only genuine duplication left; it is kept because the meta line
 *      truncates first and the cell carries the full timestamp tooltip.)
 *    • Contract — the Link2 tile in the icon row 40px above, whose hover
 *      card states the full mint and whose href is the Solscan page. This
 *      cell only ever showed a 4…4 truncation of it.
 *    • Chain    — a constant. Every launch on this platform is Solana;
 *      the Solscan link it sat next to says so by definition.
 *  That is 41px recovered for zero facts. */
function DockPresaleFacts({ token }: { token: Tv2TokenData }) {
  const l = token.launch;
  return (
    <div className={cn(CARD, "overflow-hidden")} data-testid="dock-semi-presale-facts">
      <div className="grid grid-cols-3 divide-x divide-white/[0.05]">
        <DockFact label="Holders" value={fmtCount(l.holders)} />
        {/* tv2Ago returns "79d ago"; the cell already says AGE, so the
            suffix is dropped rather than reading "AGE 79d ago". */}
        <DockFact
          label="Age"
          value={tv2Ago(l.launchedAt).replace(" ago", "")}
          title={new Date(l.launchedAt).toLocaleString()}
        />
        <DockFact
          label="Launch"
          value={l.kind === "max" ? "Pump Max" : "Fair"}
          title={
            l.kind === "max"
              ? "Sigma Pre-Sale (PUMP_MAX): the raise fills a fixed SOL target before the token trades."
              : "Fair launch: the curve is live from mint."
          }
        />
      </div>
    </div>
  );
}

/* ⚠️ DockCurveStrip WAS HERE and is deliberately gone (round 43). It was a
   whole card — title row + 6px progress bar + border + the 10px stack gap,
   ~65px — that rendered ONLY for pre-graduation tokens, which is why the
   Creators view's height depended on the docked token's phase. Its number
   now lives in DockTokenChartCard's stat strip as the "Curve" cell (with
   raised/target in the tooltip), so the view is phase-invariant and the
   fact survived. See the note at that strip. */

export function DockTokenSemiView({
  token,
  presale = false,
  onExpand,
}: {
  /** Prepared by the Terminal via its entryToTv2Token mapper — the same
   *  value the r29 rail fed Tv2TokenProvider. */
  token: Tv2TokenData;
  presale?: boolean;
  /** Navigate to the full TradeView V2 (?v2=<mint>). */
  onExpand: () => void;
}) {
  const l = token.launch;
  // A pre-sale has no trade history to chart — treat the tab's flag and
  // the row's own phase as equivalent signals.
  const isPresale = presale || l.phase === "presale";
  const c = token.creator;
  // ── Round 43: the identity SUB row collapsed into the META line. ───
  // It used to be its own 14px row under the title reading
  // "$WIF · @wifgang", with the tagline on a THIRD row below that. All
  // three facts are still here; the ticker and the creator just moved up
  // onto the meta line (the same compact line the founder specified for
  // Predictions), which frees the sub row for the tagline and takes a
  // whole text row out of the hero.
  //
  // The handle: `c.handle` is the Sigma user that owns the launch's
  // creatorAddress and is NULL when no user does — in which case we show
  // the SHORT wallet, exactly what DockPresaleFacts' Creator cell did. It
  // is never fabricated.
  //
  // ⚠️ `l.creator` IS DELIBERATELY NOT IN THIS CHAIN, and an adversarial
  // pass is why. It looks like a handle but serializeForCard declares it
  // `creator: string` and assigns `row.creatorAddress ?? "anon"` — a
  // NON-NULLABLE FULL WALLET on real rows. Putting it before the fallback
  // made `?? tv2ShortAddr(...)` unreachable in production and printed a raw
  // 44-character address into a 10px truncating span. It reads correctly
  // only in DEMO_MODE, where the fixtures happen to put handles in that
  // field — which is exactly how it survived review on the preview servers.
  const identityMeta = (
    <DockProvenance
      lead={`$${l.ticker}`}
      avatarUrl={c.avatarUrl}
      handle={c.handle ?? tv2ShortAddr(c.wallet ?? l.creator)}
      handleTitle={c.wallet}
      when={tv2Ago(l.launchedAt).replace(" ago", "")}
      whenTitle={new Date(l.launchedAt).toLocaleString()}
    />
  );
  // ── Round 42: ONE hero for BOTH branches. ─────────────────────────
  // Round 41 gave the hero to the pre-sale only, because that round was
  // scoped to Pre-Sales + Predictions and the founder had not asked for
  // the token surface yet. That scope is now lifted ("apply the same
  // header graphic, icon set and hover treatment to the Token trading
  // modal"), so the token gets the identical component — not a look-alike
  // — and the 44px DockIdentityStrip it used to render is DELETED rather
  // than left behind as dead code (it had exactly one call site: this
  // branch).
  //
  // The art is hoisted because it is now byte-identical for both: the
  // strip's 44px rounded-xl tile was sized for a 69px row and would have
  // looked lost against the 64px band, so the token adopts the hero's
  // 56px rounded-2xl tile. The RING around it comes from the tone table,
  // which is why the tile itself no longer carries its own border.
  const heroArt = l.imageUrl ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={l.imageUrl}
      alt=""
      aria-hidden
      className="block h-14 w-14 rounded-2xl bg-ink-900 object-cover"
    />
  ) : (
    <span
      aria-hidden
      className="flex h-14 w-14 items-center justify-center rounded-2xl bg-ink-900 text-[26px]"
    >
      {l.emoji}
    </span>
  );
  return (
    <Tv2TokenProvider value={token}>
      {/* hero header → price/chart card → trade band → the V2 ticket.
          gap-2 (8px), not gap-2.5: four children means three gaps, and on
          a 1440×900 Mac the dock's usable box is 776px — see the DOCK_CHART_H
          note. Whitespace is the first thing to give when the alternative
          is the founder scrolling to reach the ticket. */}
      <div className="flex flex-col gap-2" data-testid="dock-semi-token">
        <DockHeroHeader
          // Green band for a live token, blue for a pre-sale — the two
          // sit one Terminal tab apart, so the band colour is the fastest
          // read of which one is docked.
          tone={isPresale ? "presale" : "token"}
          banner={l.bannerUrl}
          art={heroArt}
          kicker={isPresale ? "Pre-Sale" : "Creator Token"}
          kickerIcon={isPresale ? <Flame size={10} /> : <TrendingUp size={10} />}
          meta={identityMeta}
          title={l.name}
          // The tagline is the launch's own one-liner; it is honest for a
          // live token too. It now occupies the row the ticker/creator sub
          // used to hold — see identityMeta.
          blurb={l.tagline}
          actions={
            isPresale ? (
              <DockPresaleActionRow token={token} />
            ) : (
              <DockTokenActionRow token={token} />
            )
          }
          onExpand={onExpand}
        />

        {isPresale ? (
          <>
            <DockPresaleRaiseCard token={token} />
            <DockPresaleFacts token={token} />
          </>
        ) : (
          // The bonding-curve strip that used to sit under this card is now
          // the chart card's fourth stat cell (round 43).
          <DockTokenChartCard token={token} />
        )}

        {/* ── The swap — the V2 right column's OWN ticket, mounted
            unchanged. The band above it names it and states the
            slippage its submit path will apply. ── */}
        <DockSectionLabel right={<DockSlipReadout />}>
          {isPresale ? "Contribute" : "Trade"}
        </DockSectionLabel>
        <TradePanel />
      </div>
    </Tv2TokenProvider>
  );
}

/* ── Prediction market ──────────────────────────────────────────── */

function outcomePct(o: LivePredictionCardOutcome | undefined): string {
  const p = o ? Number.parseFloat(o.currentPrice) : NaN;
  return Number.isFinite(p) ? `${Math.round(p * 100)}¢` : "—";
}

/** The multiple a side pays per $1 at its current price, or null when the
 *  price is missing or outside (0,1) — 1/price is only meaningful inside
 *  it. Not a new number: PredictionBuyForm computes `maxPayout = stake /
 *  price`, so at the current price a $1 stake returns 1/price. */
function outcomePayout(o: LivePredictionCardOutcome | undefined): number | null {
  const p = o ? Number.parseFloat(o.currentPrice) : NaN;
  return Number.isFinite(p) && p > 0 && p < 1 ? 1 / p : null;
}

/** YES / NO price pair — the market's equivalent of the token card's
 *  price header. Two large, colour-coded chips instead of the v2's
 *  8px-tall subtitle text. Display only: betting happens in the
 *  InlineTrade ticket below, which owns the side selection.
 *
 *  ── Round 43: the PAYOUT moved onto this card ────────────────────────
 *  Round 41 put "Yes pays 5.26× / $5.26 per $1" in its own bordered card
 *  down in the density block — a second two-column YES/NO plate, 53px plus
 *  the 10px stack gap, restating the same two prices this card already
 *  leads with. Both facts belong on one line: the price IS the payout,
 *  inverted. Fusing them is 63px back for zero information, and it puts
 *  the multiple next to the cent price a bettor is reading it against
 *  instead of 500px below it. DockPayoutCell is deleted. */
function DockOutcomePair({
  yes,
  no,
}: {
  yes: LivePredictionCardOutcome | undefined;
  no: LivePredictionCardOutcome | undefined;
}) {
  const yesPay = outcomePayout(yes);
  const noPay = outcomePayout(no);
  return (
    <div className="grid grid-cols-2 gap-2" data-testid="dock-semi-odds">
      <div className="rounded-xl border border-[#4ade80]/25 bg-[#4ade80]/[0.07] px-3 py-1.5">
        <div className="text-[9px] font-extrabold uppercase tracking-[0.16em] text-[#4ade80]/80">
          Yes
        </div>
        <div className="flex items-baseline gap-1.5">
          <span className="text-[20px] font-extrabold leading-tight tabular-nums text-[#86efac]">
            {outcomePct(yes)}
          </span>
          <span
            className="truncate text-[10px] font-bold tabular-nums text-[#4ade80]/70"
            title={
              yesPay != null
                ? `A $1 Yes bet returns $${yesPay.toFixed(2)} if this market resolves Yes.`
                : undefined
            }
          >
            {yesPay != null ? `pays ${yesPay.toFixed(2)}×` : "no price"}
          </span>
        </div>
      </div>
      <div className="rounded-xl border border-[#fb7185]/25 bg-[#fb7185]/[0.07] px-3 py-1.5 text-right">
        <div className="text-[9px] font-extrabold uppercase tracking-[0.16em] text-[#fb7185]/80">
          No
        </div>
        <div className="flex items-baseline justify-end gap-1.5">
          <span
            className="truncate text-[10px] font-bold tabular-nums text-[#fb7185]/70"
            title={
              noPay != null
                ? `A $1 No bet returns $${noPay.toFixed(2)} if this market resolves No.`
                : undefined
            }
          >
            {noPay != null ? `pays ${noPay.toFixed(2)}×` : "no price"}
          </span>
          <span className="text-[20px] font-extrabold leading-tight tabular-nums text-[#fda4af]">
            {outcomePct(no)}
          </span>
        </div>
      </div>
    </div>
  );
}

/** Recent-bet row — the market's `recentActivity` preview, rendered in
 *  the same rhythm as TraderRowComponent above it so the two stacked
 *  lists read as one leaderboard block rather than two widgets.
 *
 *  There is no exported component for this shape (the cue card draws its
 *  own inline strip), so this is the one small row this file defines
 *  itself; every value on it comes straight off CardActivityPreview. */
function DockActivityRow({
  entry,
}: {
  entry: NonNullable<LivePredictionCardData["recentActivity"]>[number];
}) {
  // Round 43: 22px avatar → 19px and py-1.5 → py-1, which pulls the row
  // from 34px to ~27px — the same rhythm as the TraderRowComponent rows
  // stacked directly above it, which have always been ~25px. The two lists
  // read as one block now instead of the lower one being noticeably airier.
  return (
    <div className="flex items-center gap-2 rounded-md px-2 py-1">
      {entry.avatarUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={entry.avatarUrl}
          alt=""
          aria-hidden
          loading="lazy"
          decoding="async"
          className="h-[19px] w-[19px] shrink-0 rounded-md bg-ink-900 object-cover ring-1 ring-blue-400/60"
        />
      ) : (
        <span className="inline-flex h-[19px] w-[19px] shrink-0 items-center justify-center rounded-md bg-ink-800 text-[10px] font-bold text-ink-200 ring-1 ring-blue-400/60">
          {(entry.username[0] ?? "?").toUpperCase()}
        </span>
      )}
      <span className="min-w-0 flex-1 truncate text-[12px] font-bold text-white">
        @{entry.username}
      </span>
      <span
        className={cn(
          "rounded px-1 py-0.5 text-[9px] font-extrabold uppercase tracking-wider",
          entry.side === "YES"
            ? "bg-blue-500/20 text-blue-300"
            : "bg-orange-500/20 text-orange-300"
        )}
      >
        {entry.side}
      </span>
      <span className="text-[11px] font-bold tabular-nums text-white">
        {formatUsdc(entry.stakeUsdc)}
      </span>
      <span className="w-10 text-right text-[10px] tabular-nums text-ink-500">
        {tv2Ago(entry.createdAt).replace(" ago", "")}
      </span>
    </div>
  );
}

/** The market's dense lower half — the block that used to be 442px of
 *  nothing.
 *
 *  Every row is REAL and already in hand: `topTraders` and
 *  `recentActivity` are bundled into the /open payload precisely so a
 *  card can render a mini leaderboard without a per-card fetch (see
 *  getOpenMarkets), and MarketEngagementRow is the app's genuine
 *  engagement strip — the same component the expanded market modal and
 *  every cue card mount, posting to the real /engagement endpoint and
 *  subscribing to the market's realtime channel. Nothing here is a
 *  display-only look-alike, and nothing renders when its list is empty:
 *  a brand-new market shows the meta block alone rather than two empty
 *  section headers. */
function DockMarketDensity({
  market,
  onReply,
}: {
  market: LivePredictionCardData;
  onReply?: () => void;
}) {
  const traders = market.topTraders ?? [];
  const activity = market.recentActivity ?? [];
  return (
    // Round 43: two children now, not four — the payout plate moved onto
    // the odds card at the top of the view and the provenance row moved
    // onto the hero's meta line. What is left is the activity block and,
    // LAST and unchanged, the engagement strip.
    <div className="flex flex-col gap-2" data-testid="dock-semi-market-density">
      {/* Top traders + recent bets share ONE plate — two sections, one
          border, so the pair reads as a single activity block and the
          column doesn't spend 26px on a second card's chrome. */}
      <div className={cn(CARD, "px-2 py-1.5")}>
        <Section title="Top traders">
          {traders.length === 0 ? (
            // The expanded modal's exact copy for the same state — a
            // brand-new market genuinely has no leaderboard, and saying
            // so beats an invented one.
            <p className="px-2 py-2 text-center text-[12px] text-ink-400">
              No bets on this market yet.
            </p>
          ) : (
            traders.slice(0, 3).map((t, i) => (
              <TraderRowComponent
                key={`${t.username}-${i}`}
                rank={i + 1}
                // CardTraderPreview → TraderRow. The row component reads
                // username / avatarUrl / side / stakeUsdc / pnlPct only;
                // the remaining TraderRow fields have no source on this
                // payload, so they carry neutral values rather than
                // invented ones (and nothing renders them).
                trader={{
                  userId: t.username,
                  username: t.username,
                  displayName: null,
                  avatarUrl: t.avatarUrl,
                  side: t.side,
                  stakeUsdc: t.stakeUsdc,
                  pnlUsdc: "0",
                  pnlPct: t.pnlPct,
                  betCount: 0,
                }}
              />
            ))
          )}
        </Section>
        {activity.length > 0 && (
          <div className="mt-1.5 border-t border-white/[0.05] pt-1.5">
            {/* Two rows, not three: the payload carries 3, but the third
                pushed the engagement strip below the dock's fold. The
                cut is a display cap on a list, not a data claim. */}
            <Section title="Recent bets">
              {activity.slice(0, 2).map((a, i) => (
                <DockActivityRow key={`${a.username}-${i}`} entry={a} />
              ))}
            </Section>
          </div>
        )}
      </div>

      {/* ⚠️ THE "OPENED 41d · BY ◯@junodelta" ROW WAS HERE and is gone by
          founder instruction — round 43, verbatim: "The 'Opened X days ago
          by' bubble with the round avatar and creator handle takes a full
          eye line — collapse that info into a compact line above the title
          in smaller print with a square rounded-corner avatar and yellow
          handle." It was a full-width CARD (42px + the 10px stack gap) for
          two facts. BOTH facts moved, none were dropped: they are now the
          `meta` line of DockHeroHeader, rendered by DockProvenance —
          square 13px tile, amber-300 handle, "opened 41d ago" on the same
          line, 10px type against the title's 15px. Deleted here rather than
          hidden, so the 52px is genuinely recovered instead of duplicated. */}

      {/* The REAL engagement strip — heart / repost / comment / callout /
          ◆ / ⋮, wired to the same endpoint + realtime channel every other
          market surface uses. Compact variant for the 494px column. */}
      <div className={cn(CARD, "px-2 py-1.5")}>
        <MarketEngagementRow
          market={market}
          variant="compact"
          onReply={onReply}
        />
      </div>
    </div>
  );
}

/* ⚠️ DockPayoutCell WAS HERE. Its two cells are now the "pays N.NN×" text
   on DockOutcomePair's YES and NO chips — same arithmetic (1/price, guarded
   to (0,1) exactly as before), one card instead of two. See that component. */

export function DockMarketSemiView({
  market,
  hidePaper = false,
  onExpand,
}: {
  market: LivePredictionCardData;
  /** Terminal embed reads paper-free (round 18). */
  hidePaper?: boolean;
  /** Take over the embed with the full MarketViewV2. */
  onExpand: () => void;
}) {
  // Local outcome copy so a successful bet's fresh prices render
  // immediately (the same merge MarketViewV2 performs).
  const [localOutcomes, setLocalOutcomes] = useState(market.outcomes);
  useEffect(() => {
    setLocalOutcomes(market.outcomes);
    // Re-seed when the docked market swaps.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [market.id]);

  const yes =
    localOutcomes.find((o) => o.label.toUpperCase() === "YES") ??
    localOutcomes[0];
  const no =
    localOutcomes.find((o) => o.label.toUpperCase() === "NO") ??
    localOutcomes[1];

  const closesIn = fmtUntil(market.closesAt);
  // "41d ago" — the market's REAL createdAt, formatted by the same tv2Ago
  // the deleted meta row used. `createdAt` is optional on the payload
  // (sources that don't carry it hand us null), so this is null-able and
  // the line simply omits the fact rather than printing a dash.
  const openedAgo = market.createdAt ? tv2Ago(market.createdAt) : null;

  return (
    // gap-2 (8px), not gap-2.5 — see the DOCK_CHART_H note for why every
    // gap in this column had to be re-costed against a 776px inner box.
    <div className="flex flex-col gap-2" data-testid="dock-semi-market">
      {/* Round 41: the hero graphic + icon row replace the 44px identity
          strip. Markets have no banner column, so the band renders the
          YES-blue → NO-orange gradient alone. */}
      <DockHeroHeader
        tone="market"
        art={
          market.imageUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={market.imageUrl}
              alt=""
              aria-hidden
              className="block h-14 w-14 rounded-2xl bg-ink-900 object-cover"
            />
          ) : (
            <span
              aria-hidden
              className="flex h-14 w-14 items-center justify-center rounded-2xl bg-ink-900 text-[20px] font-extrabold text-blue-300"
            >
              ?
            </span>
          )
        }
        kicker={formatCategory(market.category) || "Prediction"}
        // THE PROVENANCE LINE — the founder's job-1 ask. The two facts off
        // the deleted "Opened … by" card, in 10px type against the 15px
        // title, with the square rounded tile and the amber handle.
        // `createdBy` is optional on LivePredictionCardData, so a market
        // whose source doesn't bundle an author renders the age alone (and
        // a market with neither renders the kicker chip alone) — nothing is
        // filled in.
        meta={
          market.createdBy || openedAgo ? (
            <DockProvenance
              avatarUrl={market.createdBy?.avatarUrl}
              handle={market.createdBy?.username}
              handleTitle={
                market.createdBy
                  ? `@${market.createdBy.username} created this market.`
                  : undefined
              }
              when={openedAgo ? `opened ${openedAgo}` : null}
              whenTitle={
                market.createdAt
                  ? new Date(market.createdAt).toLocaleString()
                  : undefined
              }
            />
          ) : undefined
        }
        title={market.question}
        twoLineTitle
        // ⚠️ NO `sub`. It read "$338.1K volume" — the SAME figure the
        // Volume tile in the icon row 30px below already carries (both are
        // market.volumeUsdc; that tile hides when the market has none, so
        // the sub's "No volume yet" fallback was the only thing lost, and
        // an absent volume tile says the same thing). One 16px row for a
        // number stated twice on the same header was the cheapest cut on
        // this surface, and it is what pays for the provenance line above.
        bandMeta={
          market.displayNumber ? (
            <span className="rounded-md border border-white/15 bg-black/45 px-1.5 py-0.5 text-[10px] font-extrabold tabular-nums text-white/85 backdrop-blur-sm">
              {market.displayNumber}
            </span>
          ) : undefined
        }
        actions={<DockMarketActionRow market={market} closesIn={closesIn} />}
        onExpand={onExpand}
      />

      {/* Odds header — the market's price readout. */}
      <DockOutcomePair yes={yes} no={no} />

      {/* Compact price history — the market's real chart component.
          `dense` is a round-43 display-only flag on that component (padding
          + the legend), NOT a data change: the legend it suppresses is
          "Yes 19% · No 81%", which is the identical pair of prices the odds
          card 8px above renders at 20px. Two readouts of one number, and
          the smaller one was costing 23px. */}
      <PredictionPriceChart
        slug={market.slug}
        fallbackOutcomes={localOutcomes}
        activity={[]}
        dense
      />

      {/* ── The REAL bet ticket — AMM buy form / parimutuel sheet,
          mounted unchanged. ── */}
      {/* The deadline sits on the ticket's band, not in the identity
          line — it's the constraint on the bet, not on the market. */}
      <DockSectionLabel
        right={
          <span className="rounded-md border border-[#232723] bg-ink-900/70 px-1.5 py-0.5 text-[10px] font-bold tabular-nums text-ink-400">
            {closesIn ? `closes in ${closesIn}` : "closed"}
          </span>
        }
      >
        Trade
      </DockSectionLabel>
      <div className={cn(CARD, "p-3")} data-testid="dock-semi-market-trade">
        <InlineTrade
          marketId={market.id}
          market={market}
          hidePaper={hidePaper}
          outcomes={localOutcomes}
          onSuccess={(result) =>
            setLocalOutcomes((prev) =>
              prev.map((o) => {
                const updated = result.market.outcomes.find(
                  (u) => u.id === o.id
                );
                return updated
                  ? { ...o, currentPrice: updated.currentPrice }
                  : o;
              })
            )
          }
        />
      </div>

      {/* ── Round 41: the dense bottom. Top traders · recent bets · the
          real engagement strip — all from the payload the cue grid already
          handed us. (Round 43 moved the payout plate up onto the odds card
          and the provenance row up onto the hero; the engagement strip is
          untouched and is still the LAST thing in this column, which is a
          founder rule.) ── */}
      <DockMarketDensity market={market} />
    </div>
  );
}

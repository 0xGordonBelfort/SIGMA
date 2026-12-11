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
// when we flip mock→live the numbers already flow). The Buy/Sell ticket
// EXECUTES real on-chain swaps — with the active preset's slippage passed
// through as the on-chain min-out guard — for real DB-backed launches once
// NEXT_PUBLIC_SIGMA_PROGRAM_ID is configured. For mock entries or an
// unconfigured env it keeps the historical display-only behavior and never
// builds or sends a transaction.

import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  BadgeCheck,
  Bell,
  Camera,
  CircleDollarSign,
  Copy,
  Crosshair,
  Droplet,
  ExternalLink,
  Flame,
  Globe,
  Heart,
  Maximize2,
  Megaphone,
  Mic,
  Plus,
  Repeat2,
  Search,
  Send,
  Settings2,
  Star,
  Users,
  Wallet,
  X,
  Zap,
} from "lucide-react";
import { PublicKey } from "@solana/web3.js";
import { cn } from "@/lib/utils";
import {
  AGENT_GLYPH,
  CONTRACT_GLYPHS,
  MARKETING_GLYPH,
  badgeChainFrom,
  badgeInfoFor,
  handedOverBadgeInfo,
  HANDED_OVER_RECIPIENT_NOTE,
  chainPillFor,
  resolveTokenBadges,
  splitFromFeatures,
  type BadgeGlyph,
} from "@/lib/launchpad/badges";
import { ChainPill } from "./ChainPill";
import { StockPairChip } from "./StockPairChip";
import { useTradingSolanaWallet } from "@/lib/wallet/activeWallet";
import { useTokenTrade } from "@/lib/solana/useTokenTrade";
import { useReferrerWallet } from "@/lib/solana/useReferrerWallet";
import { useSolUsd } from "@/lib/launchpad/useSolUsd";
import { isLiveTerminal, terminalLinks } from "@/lib/terminal/source";
import { BondingCurveBar, DiamondGlyph as BondDiamondGlyph } from "./BondingCurveBar";
import { LaunchCandleChart } from "./LaunchCandleChart";
import { flashItemToast } from "./standardItemActions";
import {
  CreatorBadges,
  CreatorPfp,
  FEATURE_INFO,
  Popover,
  XLogo,
} from "./TerminalTokenRow";
import { DiamondGlyph } from "@/components/ui/DiamondGlyph";
import { useDiamondRewards } from "@/components/rewards/DiamondRewards";
import { RepostEntryMenu } from "./RepostEntryMenu";
import { useTokenQuote } from "./useTokenQuote";
import {
  CreateCalloutComposer,
  type CalloutSubject,
} from "./CreateCalloutComposer";
import { generateChartCallouts } from "@/lib/launchpad/chartCallouts";
import {
  PRESET_IDS,
  setActivePreset,
  setInstantBuy,
  toggleSniper,
  updatePreset,
  useTradePresets,
  type PresetId,
} from "@/lib/launchpad/tradePresets";
import {
  CalloutPopover,
  type SelectedCallout,
} from "./CalloutDetailModal";
// Live Trading View feeds — reused verbatim so the bottom-panel tabs match
// the live room exactly (RecentTradesBody = live trade rows, CalloutsList =
// live callout cards). RecentTradesBody's "cards" variant wraps each row in
// the same bubble/card chrome CalloutsList uses.
import { RecentTradesBody } from "./TradingDataPanel";
import { CalloutsList } from "./CalloutsList";
// Per-token "Live Chat" — the SAME Kick-style fast chat the live room uses,
// seeded per mint so every token has its own dedicated room.
import { KickStyleChatBody } from "./KickStyleChat";
// Per-token live-room signal (backend: StreamToken index) → the two header
// bubbles: the pulsating "Creator is Live" pill + the "N live now" count.
import { useLiveRooms } from "./useLiveRooms";
import { buildLiveSpaces } from "./liveSpaces";
import { LiveSpacesDrawer } from "./LiveSpacesDrawer";
import { useLiveRoom } from "@/components/liveroom/LiveRoomController";
import { useDemoMode } from "@/components/beta/DemoModeContext";
// Canonical revenue model — the single source of truth for every fee tier
// (1.30% bonding / 1.30% DEX <$15M / 0.30% DEX ≥$15M) and how it splits.
import {
  resolveFeeTier,
  toFeeChain,
  computeTradeFeesForTier,
  computeTradeFeeAmounts,
  feeLabel,
} from "@/lib/launchpad/fees";
import type { TerminalEntry } from "./terminalData";
import { GoldRewardsBlock } from "@/components/gold/GoldRewardsBlock";
import { useLaunchGoldHour } from "@/lib/gold/useLaunchGoldHour";
import { useHandedOver, useHandover } from "@/lib/feeSharing/useHandedOver";
import { getConnection } from "@/lib/solanaConfig";
import { isDexConfigured } from "@/lib/solana/dexPrograms";
import { fetchDexPoolState } from "@/lib/solana/dexPoolState";
import { TIER_REREAD_MS, useLaunchFeeTierState } from "@/lib/launchpad/useLaunchFeeTier";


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

/** A raw Solana (base58) or EVM (0x…) address rather than a Sigma handle. */
function looksLikeWalletAddress(s: string): boolean {
  return /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s) || /^0x[0-9a-fA-F]{40}$/.test(s);
}

function truncMid(addr: string, head = 5, tail = 4): string {
  if (addr.length <= head + tail + 1) return addr;
  return `${addr.slice(0, head)}…${addr.slice(-tail)}`;
}

/* ── view ────────────────────────────────────────────────────────── */

type BottomTab =
  | "trades"
  | "callouts"
  | "positions"
  | "orders"
  | "holders"
  | "top"
  | "dev"
  | "fees"
  | "chat";

const BOTTOM_TABS: Array<{ id: BottomTab; label: string }> = [
  { id: "trades", label: "Trades" },
  { id: "callouts", label: "Recent Callouts" },
  { id: "positions", label: "Positions" },
  { id: "orders", label: "Orders" },
  { id: "holders", label: "Holders" },
  { id: "top", label: "Top Traders" },
  { id: "dev", label: "Dev Tokens" },
  { id: "fees", label: "Fees" },
  { id: "chat", label: "Live Chat" },
];

export function TokenTradingView({
  entry,
  onBack,
  onAddLiquidity,
}: {
  entry: TerminalEntry;
  onBack: () => void;
  /** Open the Add Liquidity modal for this token's pool (swap-side liquidity
   *  area). Wired by the launchpad page to the existing pool deep-link flow. */
  onAddLiquidity?: (mint: string) => void;
}) {
  const { launch } = entry;
  const [bottomTab, setBottomTab] = useState<BottomTab>("trades");
  // The viewer's demo switch: the seeded chart callouts, the derived
  // liquidity estimate and the 5M/1H/6H momentum fractions are demo content.
  const demo = useDemoMode();
  // The row's split as the badge resolver reads it (a legacy Gold / Golden
  // Hour row becomes 0 / 0 / leg) — gates the Rewards to holders block.
  const goldBadges = resolveTokenBadges({
    ...entry.features,
    chain: badgeChainFrom(launch.chain),
  });

  // ── Chart toolbar actions (audit 2026-08-10: all four buttons were
  //    drawn dead — no onClick at all). Screenshot + Fullscreen follow
  //    SwapChartPanel's working recipes; Indicators + settings say
  //    "coming soon" honestly (house grammar) until the chart grows them.
  const chartCardRef = useRef<HTMLDivElement>(null);
  const [chartFullscreen, setChartFullscreen] = useState(false);
  useEffect(() => {
    const onChange = () =>
      setChartFullscreen(document.fullscreenElement === chartCardRef.current);
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);
  const toggleChartFullscreen = () => {
    if (document.fullscreenElement) document.exitFullscreen?.();
    else chartCardRef.current?.requestFullscreen?.();
  };
  // SwapChartPanel's screenshot recipe — the largest canvas is the price
  // pane (lightweight-charts stacks several); export it as a PNG download.
  const screenshotChart = () => {
    const root = chartCardRef.current;
    const canvases = root ? Array.from(root.querySelectorAll("canvas")) : [];
    if (canvases.length === 0) {
      flashItemToast("Chart is still rendering — try again in a second");
      return;
    }
    const best = canvases.reduce((a, b) =>
      a.width * a.height >= b.width * b.height ? a : b
    );
    try {
      const url = best.toDataURL("image/png");
      const a = document.createElement("a");
      a.href = url;
      a.download = `${launch.ticker}-chart.png`;
      a.click();
    } catch {
      flashItemToast("Couldn't export the chart image");
    }
  };

  // Chart callouts (PFP bubbles) + the detail popover they open.
  const callouts = useMemo(
    () => generateChartCallouts(launch.mint, demo),
    [launch.mint, demo]
  );
  const calloutMarkers = useMemo(
    () =>
      callouts.map((c) => ({
        id: c.id,
        avatarUrl: c.avatarUrl,
        at: c.at,
        name: c.name,
      })),
    [callouts]
  );
  const [selectedCallout, setSelectedCallout] = useState<SelectedCallout | null>(
    null
  );
  const onCalloutClick = (
    id: string,
    info: {
      mcFraction: number;
      calledAtMc: number | null;
      atSec: number;
      anchorX: number;
      anchorY: number;
    }
  ) => {
    const co = callouts.find((c) => c.id === id);
    if (co)
      setSelectedCallout({
        ...co,
        calledAtMc: info.calledAtMc ?? launch.marketCapUsd * info.mcFraction,
        atSec: info.atSec,
        anchorX: info.anchorX,
        anchorY: info.anchorY,
      });
  };

  /* Derived display values. Several have no first-class field yet — they
     are clearly-derived placeholders so the layout reads as fully
     populated; the real source for each lands when we flip to live data
     (see src/lib/terminal/fieldMap.ts). */
  const supply = launch.priceUsd > 0 ? launch.marketCapUsd / launch.priceUsd : 0;
  // Liquidity estimate pending a real `liquidityUsd` field on the API — an
  // invented 60% of market cap, so demo only; "—" (null) otherwise.
  const liquidityUsd = demo ? launch.marketCapUsd * 0.6 : null;

  // Timeframe deltas derived from the 24h move so the 5M/1H/6H/24H row
  // reads as a coherent momentum ladder (24H is the real value). The three
  // derived cells are fixed fractions of the 24h move — demo only; otherwise
  // they read "—" and only 24H is shown as a number.
  const tf = useMemo(
    () => [
      { label: "5M", value: demo ? launch.change24h * 0.01 : null },
      { label: "1H", value: demo ? launch.change24h * 0.12 : null },
      { label: "6H", value: demo ? launch.change24h * 0.4 : null },
      { label: "24H", value: launch.change24h },
    ],
    [launch.change24h, demo]
  );

  const up = launch.change24h >= 0;

  return (
    <>
    {/* Base height is dvh, not vh: 100vh is the LARGE mobile viewport, and with
        `overflow-hidden` on this shell the part that fell under the browser
        chrome was clipped outright rather than merely scrolled past. lg: stays vh. */}
    <div className="@container flex h-[calc(100dvh-5.5rem)] flex-col overflow-hidden rounded-2xl border border-ink-800 bg-ink-900 lg:h-[calc(100vh-2.5rem)]">
      <TopBar
        entry={entry}
        supply={supply}
        liquidityUsd={liquidityUsd}
        onBack={onBack}
        onAddLiquidity={onAddLiquidity}
      />

      {/* Body — chart + tables on the left, trade rail on the right */}
      {/* MOBILE: the rail is a 280px shrink-0 sibling, so at 375 the chart
          and data tables were left with ~95px. Stack below md instead.
          max-md: (not `flex-col md:flex-row`) so the desktop cascade is
          byte-identical — flex-row is already the default. */}
      {/* max-md:overflow-y-auto — the shell above is a FIXED height with
          overflow-hidden, so once the rail stacks under the chart the two
          together exceed it and the rail's bottom half was simply clipped
          away. The body becomes the scroller on mobile; unchanged in a row. */}
      <div className="flex min-h-0 flex-1 max-md:flex-col max-md:overflow-y-auto">
        {/* LEFT: chart (top) + data tables (bottom) */}
        {/* max-md:flex-none — stacked, `flex-1` resolves its 0% basis against a
            column with no free space left (the shrink-0 rail takes it all) and
            this whole column collapsed to 0px, hiding the chart and the data
            tables outright. flex-none makes it size to its content instead. */}
        <div className="@container flex min-w-0 flex-1 flex-col border-r border-ink-800 max-md:flex-none">
          <div className="shrink-0 p-2">
            <div className="flex items-center gap-2 px-1 pb-1.5">
              <span className="text-[12px] font-extrabold text-white">
                {launch.ticker}/USD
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

              {/* Standard chart toolbar tools (timeframe + type live on the
                  chart itself). Screenshot + Fullscreen are real; the other
                  two say so honestly until the chart grows them. */}
              <div className="ml-auto flex items-center gap-1">
                <ChartToolBtn
                  label="Indicators"
                  desc="Add RSI, EMAs & more overlays."
                  onClick={() => flashItemToast("Indicator overlays — coming soon")}
                >
                  <span className="text-[11px] font-bold italic">f(x)</span>
                </ChartToolBtn>
                <ChartToolBtn
                  label="Chart settings"
                  desc="Timeframe & chart type are on the chart; more options soon."
                  onClick={() =>
                    flashItemToast(
                      "Timeframe & chart type live on the chart — more settings coming soon"
                    )
                  }
                >
                  <Settings2 size={13} />
                </ChartToolBtn>
                <ChartToolBtn
                  label="Screenshot chart"
                  desc="Download the current chart as a PNG."
                  onClick={screenshotChart}
                >
                  <Camera size={13} />
                </ChartToolBtn>
                <ChartToolBtn
                  label={chartFullscreen ? "Exit fullscreen" : "Fullscreen"}
                  desc="Expand the chart to fill the screen."
                  onClick={toggleChartFullscreen}
                >
                  <Maximize2 size={13} />
                </ChartToolBtn>
              </div>
            </div>
            <div
              ref={chartCardRef}
              className={cn(
                "rounded-xl border border-ink-800 bg-ink-800 p-1.5",
                // Fullscreened element: keep the card chrome, center the
                // fixed-height chart in the black letterbox.
                chartFullscreen &&
                  "flex h-screen w-screen flex-col justify-center rounded-none"
              )}
            >
              <LaunchCandleChart
                mint={launch.mint}
                height={520}
                initialRange="24h"
                showTimeframeTabs
                showChartTypeSelector
              />
            </div>
          </div>

          {/* Rewards to holders — renders only for a Gold market (the chain
              says so), with real Enroll / Claim; one import, one block. The
              row's locked split tells it which share reflects (the holders
              share on a split launch; the whole leg on a pre-pivot Gold one).
              Mounted only for a row that says it reflects — the resolver's
              split pays holders (a holders share, or a pre-pivot Gold /
              Golden Hour row read as 0 / 0 / leg), the same reading as
              TradeViewV2's GoldRewardsCard — so a Big Red coin (holders 0)
              never wears the block. */}
          {(goldBadges.split?.holdersBps ?? 0) > 0 ? (
            <GoldRewardsBlock
              mint={launch.mint}
              ticker={launch.ticker}
              chain={launch.chain}
              split={splitFromFeatures(entry.features)}
            />
          ) : null}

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

      {/* Chart-callout floating popover */}
      <CalloutPopover
        callout={selectedCallout}
        token={{
          ticker: launch.ticker,
          priceUsd: launch.priceUsd,
          marketCapUsd: launch.marketCapUsd,
        }}
        onClose={() => setSelectedCallout(null)}
      />
    </>
  );
}

/* ── bonding-curve milestone diamonds — fly-to-counter ───────────────
 * A diamond that flies from the bonding-curve bar to the header diamond
 * balance (top-right). Same neon gem glyph + travel motion the Live Room
 * uses (EngagementCounters / LaunchDetailModal), so the explosion reads
 * identically everywhere. */
interface FlyD {
  id: number;
  x: number;
  y: number;
  dx: number;
  dy: number;
  size: number;
  delay: number;
  duration: number;
}
// Matches the heart→diamond reward fly (FLY_DURATION=1500 in DiamondRewards),
// so the bonding-curve explosion travels at the same calmer speed everywhere.
const FLY_MS = 1500;
function FlyDiamondFx({ d }: { d: FlyD }) {
  const [go, setGo] = useState(false);
  useEffect(() => {
    let r2 = 0;
    const r1 = requestAnimationFrame(() => {
      r2 = requestAnimationFrame(() => setGo(true));
    });
    return () => {
      cancelAnimationFrame(r1);
      cancelAnimationFrame(r2);
    };
  }, []);
  return (
    <span
      className="absolute text-green-300"
      style={{
        left: d.x,
        top: d.y,
        transform: go
          ? `translate(calc(-50% + ${d.dx}px), calc(-50% + ${d.dy}px)) scale(0.5) rotate(220deg)`
          : "translate(-50%, -50%) scale(1) rotate(0deg)",
        opacity: go ? 0.12 : 1,
        transition: `transform ${d.duration}ms cubic-bezier(0.45, 0, 0.2, 1) ${d.delay}ms, opacity ${d.duration}ms ease-in ${d.delay}ms`,
        willChange: "transform, opacity",
        filter: "drop-shadow(0 0 8px rgba(74,222,128,0.9))",
      }}
      aria-hidden
    >
      <BondDiamondGlyph size={d.size} />
    </span>
  );
}

/* ── top bar ─────────────────────────────────────────────────────── */

function TopBar({
  entry,
  supply,
  liquidityUsd,
  onBack,
  onAddLiquidity,
}: {
  entry: TerminalEntry;
  supply: number;
  /** null = no real liquidity figure → "—". */
  liquidityUsd: number | null;
  onBack: () => void;
  onAddLiquidity?: (mint: string) => void;
}) {
  const { launch } = entry;
  const up = launch.change24h >= 0;
  const [watched, setWatched] = useState(false);
  // Live-room signal for the top-middle "Live Spaces" button. The list
  // (creator room + community rooms, each with a listener count) backs both
  // the button's pulsing badge and the bottom drawer it opens. The badge
  // shows TOTAL listeners across all rooms (not the number of rooms).
  const live = useLiveRooms(launch.mint, launch.creator);
  const demo = useDemoMode();
  const spaces = useMemo(
    () => buildLiveSpaces(launch, live, demo),
    [launch, live, demo]
  );
  const { openRoom } = useLiveRoom();
  const [spacesOpen, setSpacesOpen] = useState(false);
  const liveSpacesBtnRef = useRef<HTMLButtonElement>(null);
  const totalListeners = spaces.totalListeners;
  const hasLiveSpaces = !!spaces.creator || spaces.community.length > 0;
  const router = useRouter();
  // The drawer's "+" → open the Create Live Space form pre-filled for this
  // token: tag its @handle/ticker and carry the creator wallet so the form
  // can pre-select Creator vs Community against the connected wallet.
  const startLiveSpace = () => {
    const params = new URLSearchParams({
      tagMint: launch.mint,
      tagHandle: launch.creator,
      tagTicker: launch.ticker,
    });
    if (launch.creatorWallet) params.set("creatorWallet", launch.creatorWallet);
    router.push(`/streams/new?${params.toString()}`);
  };
  // Heart → diamond reward bus (burst + fly to the footer PTS counter),
  // same as the Q-card hearts. Null when rendered outside the provider.
  const rewards = useDiamondRewards();
  const [hearted, setHearted] = useState(false);
  const creatorBubbleRef = useRef<HTMLDivElement>(null);

  // Engagement counts shown beside the Heart & Diamond tiles. Demo: a
  // placeholder, deterministic per token. Switch off: the launch's real heart
  // count when it carries one (else the count is hidden), and the diamond
  // tile starts at 0 — a session counter of what was credited here.
  const seed = (launch.ticker + launch.creator)
    .split("")
    .reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);
  const likeCount: number | null = demo
    ? 200 + (seed % 9_800)
    : typeof launch.heartCount === "number"
      ? launch.heartCount
      : null;
  // Diamond balance is state so the bonding-curve milestone rewards can fly
  // into it and bump it up as the curve climbs (matches the Live Room).
  const [diamondCount, setDiamondCount] = useState(() =>
    demo ? 50 + ((seed >>> 5) % 4_950) : 0
  );
  // Bonding-curve milestone diamonds in flight toward the diamond balance.
  const [flyDiamonds, setFlyDiamonds] = useState<FlyD[]>([]);
  const flyIdRef = useRef(0);
  // Spawn a burst of diamonds at the bonding bar that fly RIGHT toward the
  // header diamond balance, then credit the balance on arrival. `originRect`
  // is the bonding bar's on-screen rect (from BondingCurveBar.onMilestone).
  const flyMilestoneToBalance = (amount: number, originRect: DOMRect | null) => {
    if (!originRect) return;
    const counter = document
      .querySelector('button[aria-label="Diamond rewards"]')
      ?.getBoundingClientRect();
    const ox = originRect.left + originRect.width / 2;
    const oy = originRect.top + originRect.height / 2;
    // Target the diamond balance (top-right); fall back to drifting right.
    const tx = counter ? counter.left + counter.width / 2 : ox + 220;
    const ty = counter ? counter.top + counter.height / 2 : oy - 40;
    const count = amount >= 1000 ? 16 : amount >= 300 ? 12 : amount >= 50 ? 8 : 6;
    const items: FlyD[] = [];
    for (let i = 0; i < count; i++) {
      const x = ox + (Math.random() - 0.5) * 40;
      const y = oy + (Math.random() - 0.5) * 22;
      items.push({
        id: ++flyIdRef.current,
        x,
        y,
        dx: tx - x,
        dy: ty - y,
        size: 12 + Math.round(Math.random() * 8),
        delay: Math.round(Math.random() * 200),
        duration: FLY_MS + Math.round(Math.random() * 260),
      });
    }
    setFlyDiamonds((prev) => [...prev, ...items]);
    const ids = new Set(items.map((it) => it.id));
    // Credit the balance once the diamonds arrive, then clear the spent fx.
    window.setTimeout(() => setDiamondCount((c) => c + amount), FLY_MS + 200);
    window.setTimeout(
      () => setFlyDiamonds((prev) => prev.filter((d) => !ids.has(d.id))),
      FLY_MS + 600
    );
  };
  // ATH proximity (0..100 = how close the price is to its all-time high).
  // Demo: deterministic from a fresh slice of `seed`. Switch off: only from
  // the launch's real ATH price (real rows carry null → the meter hides).
  // Capped at 100 (an ATH can never be exceeded). Drives the header's ATH
  // meter + its sparkler.
  const athPct: number | null = demo
    ? Math.min(100, 40 + ((seed >>> 13) % 61))
    : typeof launch.athUsd === "number" && launch.athUsd > 0 && launch.priceUsd > 0
      ? Math.min(100, (launch.priceUsd / launch.athUsd) * 100)
      : null;
  // The actual all-time-high market cap = current ÷ proximity (so the bar's
  // "ATH $X" label reads like Pump.fun's). athPct is never 0 when set.
  const athUsd = athPct ? (launch.marketCapUsd * 100) / athPct : null;
  // Repost — UI-only for now: one repost (with undo), reflected in the count.
  const [reposted, setReposted] = useState(false);
  const repostCount = 50 + ((seed >>> 9) % 1_950) + (reposted ? 1 : 0);
  // React — real wiring: opens the Clip Studio in reaction mode over the token.
  const { openReact, composer: reactComposer } = useTokenQuote();

  // Call — quick callout on this token via the standard composer (pre-scoped).
  // `called` flips the Call icon green once a callout is recorded.
  const [callOpen, setCallOpen] = useState(false);
  const [called, setCalled] = useState(false);
  const callSubject: CalloutSubject = {
    kind: "TOKEN",
    id: launch.mint,
    name: launch.name,
    sublabel: launch.ticker,
    imageUrl: launch.imageUrl,
    emoji: launch.emoji,
    // Same launch.marketCapUsd this view already displays — so the composer
    // names the baseline the call is stamped at, and says so honestly when
    // the launch has none (0).
    marketCapUsd: launch.marketCapUsd,
  };

  // Feature glyphs — mirror the Quick-Buy Q-cards (same single-teardrop
  // liquidity glyph + the shared FEATURE_INFO descriptions on hover).
  //
  // The contract glyph is the badge resolver's ONE badge (Split · Big Red —
  // docs/TOKEN_CONTRACTS_SPEC.md §6.1, T4), the same call every card surface
  // makes, so this header can never show a different contract than the row
  // that opened it. A legacy PLAIN launch (no split, no Gold, no Big Red →
  // null) gets no contract tile at all — the creator keeps the leg, and a
  // tile would promise a division, a reflection or a buyback the chain never
  // pays. The Split tile's copy prints THIS row's three shares (badgeInfoFor).
  // Marketing and the Tokenized Agent are orthogonal to the contract and show
  // whenever the token has them; the pair marker is STOCK for an equity
  // quote, USDC for a stable pair.
  const badges = resolveTokenBadges({
    ...entry.features,
    chain: badgeChainFrom(launch.chain),
  });
  // A handed-over coin's split no longer pays (the creator leg goes whole to
  // a fee sharing list), so its contract tile says that instead.
  const handedOver = useHandedOver(badges.contract ? launch.mint : null);
  // The tier the coin TRADES at, read from the chain: the tile's sentence
  // prints a total only once that read has answered (`known`) — on a large
  // pool the total is not the bonding one, and an unread tier prints none.
  const contractTier = useLaunchFeeTierState(badges.contract ? launch.mint : null, toFeeChain(launch.chain));
  const tileTier = contractTier.known ? contractTier.tier : null;
  const glyphTile = (g: BadgeGlyph, desc: string) => ({
    tone: g.tone,
    label: g.label,
    desc,
    icon: <g.icon size={16} />,
  });
  const featureGlyphs: {
    tone: "green" | "rose" | "yellow" | "gold" | "blue" | "neutral";
    label: string;
    desc: string;
    icon: React.ReactNode;
  }[] = [
    ...(badges.stockPair
      ? [
          {
            tone: "neutral" as const,
            label: "Stock pair",
            desc: FEATURE_INFO["Stock pair"],
            icon: <StockPairChip variant="glyph" size={16} />,
          },
        ]
      : entry.features.pairUsdc
        ? [
            {
              tone: "blue" as const,
              label: "USDC pair",
              desc: FEATURE_INFO["USDC pair"],
              icon: <CircleDollarSign size={16} />,
            },
          ]
        : []),
    ...(badges.agent ? [glyphTile(AGENT_GLYPH, FEATURE_INFO["Tokenized Agent"])] : []),
    ...(badges.marketing
      ? [glyphTile(MARKETING_GLYPH, FEATURE_INFO[MARKETING_GLYPH.label])]
      : []),
    ...(badges.contract
      ? [
          glyphTile(
            CONTRACT_GLYPHS[badges.contract],
            handedOver
              ? handedOverBadgeInfo(badges.contract, tileTier)
              : badgeInfoFor(badges.contract, badges.chain, badges.split, tileTier)
          ),
        ]
      : []),
  ];

  // Social links — hover shows the actual URL. Fall back to a handle-derived
  // URL when a channel isn't set so the hover still reads as a real link.
  const xUrl = launch.socials?.twitter ?? `https://x.com/${launch.creator}`;
  const webUrl =
    launch.socials?.website ?? `https://${launch.ticker.toLowerCase()}.fun`;
  const tgUrl = launch.socials?.telegram ?? `https://t.me/${launch.creator}`;
  const cleanUrl = (u: string) =>
    u.replace(/^https?:\/\//, "").replace(/\/$/, "");

  return (
    <>
    <div className="relative flex shrink-0 items-stretch gap-3 border-b border-ink-800 bg-ink-900 px-3 py-2.5 @[1480px]:gap-4">
      {/* Top-middle "Live Spaces" button — horizontally centered over the
          header. A charcoal rounded rectangle (the chart surface color) with
          a white mic + a green pulsing badge showing TOTAL listeners across
          every live room for this token. Tapping opens the Live Spaces
          dropdown that slides down from the button (creator room up top in
          green, community rooms below in blue). */}
      {hasLiveSpaces && (
        <div className="pointer-events-none absolute inset-x-0 top-2.5 z-20 flex justify-center">
          <div className="pointer-events-auto flex items-stretch gap-2">
            <div className="relative">
              <button
                ref={liveSpacesBtnRef}
                type="button"
                onClick={() => setSpacesOpen((v) => !v)}
                // "listeners", matching the drawer this opens (round 39's one
                // word for everyone in a room) — not the older wording.
                aria-label={`Live Spaces — ${totalListeners} ${
                  totalListeners === 1 ? "listener" : "listeners"
                } for $${launch.ticker}`}
                title={`${totalListeners} ${
                  totalListeners === 1 ? "listener" : "listeners"
                } in live spaces for $${launch.ticker}`}
                className="relative inline-flex h-full items-center gap-2.5 whitespace-nowrap rounded-2xl bg-ink-800 px-6 py-2 text-[15px] font-bold text-white ring-1 ring-inset ring-white/5 transition hover:bg-ink-700 active:scale-[0.98]"
              >
                <Mic size={18} className="shrink-0 text-white" />
                <span className="whitespace-nowrap">Live Spaces</span>
              </button>
              {totalListeners > 0 && (
                <span className="pointer-events-none absolute -right-1.5 -top-1.5 inline-flex h-[22px] min-w-[22px] items-center justify-center">
                  <span
                    className="absolute inline-flex h-full w-full rounded-full bg-green-400 opacity-60 animate-ping"
                    aria-hidden
                  />
                  <span className="relative inline-flex h-[22px] min-w-[22px] items-center justify-center rounded-full bg-green-400 px-1.5 text-[11px] font-extrabold tabular-nums text-black ring-2 ring-ink-900">
                    {totalListeners > 999 ? "999+" : totalListeners}
                  </span>
                </span>
              )}
            </div>
            {/* Start a Live Space — same charcoal/white aesthetic as the Live
                Spaces button. Opens the Create Live Space form pre-filled. */}
            <button
              type="button"
              onClick={startLiveSpace}
              aria-label={`Start a Live Space for $${launch.ticker}`}
              title={`Start a Live Space for $${launch.ticker}`}
              className="inline-flex aspect-square h-full shrink-0 items-center justify-center rounded-2xl bg-ink-800 text-white ring-1 ring-inset ring-white/5 transition hover:bg-ink-700 active:scale-[0.98]"
            >
              <Plus size={20} />
            </button>
          </div>
        </div>
      )}
      <LiveSpacesDrawer
        open={spacesOpen}
        onClose={() => setSpacesOpen(false)}
        ticker={launch.ticker}
        spaces={spaces}
        anchorRef={liveSpacesBtnRef}
        // Join the room that was CLICKED. This used to drop the room and open
        // the token modal in Trading View with no live source at all, so a
        // real space listed here could never be entered from it. Same opener
        // as TradeViewV2's scoped drawer; a demo row (no streamId) opens as
        // its space-<handle> demo room.
        onJoin={(room) => {
          setSpacesOpen(false);
          openRoom(room.streamId ?? `space-${room.handle}`, {
            surface: "modal",
            meta: {
              title: room.title ?? `@${room.handle}'s space`,
              hostName: room.displayName ?? room.handle,
              hostUsername: room.handle,
              hostUserId: room.hostUserId ?? undefined,
              hostAvatarUrl: room.avatarUrl ?? null,
              listenerCount: room.listeners,
            },
          });
        }}
        onCreate={() => {
          setSpacesOpen(false);
          startLiveSpace();
        }}
      />

      {/* Back — small circular arrow, very top-left. */}
      <button
        type="button"
        onClick={onBack}
        aria-label="Back to board"
        title="Back"
        className="inline-flex h-9 w-9 shrink-0 items-center justify-center self-start rounded-full border border-ink-700 bg-ink-800 text-ink-200 transition hover:border-white/30 hover:text-white active:scale-90"
      >
        <ArrowLeft size={16} />
      </button>

      {/* Token graphic — large, on the left, with the Q-card hover full-art
          expansion (group/img → Popover). The chain pill sits in its
          bottom-right corner, on the un-clipped wrapper, as on every other
          token graphic (spec §6.1). */}
      <div className="group/img relative h-[92px] w-[92px] shrink-0 @[1480px]:h-[116px] @[1480px]:w-[116px]">
        <ChainPill chain={chainPillFor(launch.chain)} />
        <div className="relative h-full w-full overflow-hidden rounded-2xl bg-ink-800 ring-1 ring-inset ring-white/10">
          {launch.imageUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={launch.imageUrl}
              alt=""
              aria-hidden
              className="absolute inset-0 h-full w-full object-cover"
            />
          ) : (
            <span
              className="absolute inset-0 flex items-center justify-center text-[64px] leading-none"
              aria-hidden
            >
              {launch.emoji}
            </span>
          )}
        </div>
        <Popover className="left-0 top-[calc(100%+6px)] w-48">
          <div className="relative h-48 w-full overflow-hidden rounded-lg bg-ink-900 ring-1 ring-inset ring-white/10">
            {launch.imageUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={launch.imageUrl}
                alt=""
                aria-hidden
                className="absolute inset-0 h-full w-full object-cover"
              />
            ) : (
              <span className="absolute inset-0 flex items-center justify-center text-[88px]" aria-hidden>
                {launch.emoji}
              </span>
            )}
          </div>
          <div className="mt-2 text-[12px] font-extrabold text-white">{launch.name}</div>
          <div className="text-[10px] text-ink-400">${launch.ticker}</div>
        </Popover>
      </div>

      {/* Left column — name + big market cap on top (mcap directly under the
          name), core stats on the bottom (creator-row) eyeline. */}
      <div className="flex min-w-0 flex-col justify-between gap-3 self-stretch py-0.5">
        {/* Identity + big market cap. */}
        <div className="min-w-0">
          <div className="flex min-w-0 items-center gap-1.5">
            <span className="truncate text-[15px] font-extrabold leading-none text-white">
              {launch.ticker}
            </span>
            <BadgeCheck size={14} className="shrink-0 text-sky-400" />
            <span className="truncate text-[12px] text-ink-400">{launch.name}</span>
          </div>
          <div className="mt-1.5 flex items-baseline gap-2">
            <span className="text-[28px] font-extrabold leading-none tabular-nums text-white @[1480px]:text-[36px]">
              ${fmtCompact(launch.marketCapUsd)}
            </span>
            <span
              className={cn(
                "rounded-md px-1.5 py-0.5 text-[12px] font-bold tabular-nums",
                up ? "bg-green-500/15 text-green-400" : "bg-rose-500/15 text-rose-400"
              )}
            >
              {pct(launch.change24h)}
            </span>
          </div>
        </div>

        {/* Core stats — labels align on one clean top line. The bonding-curve
            cell's progress bubble is a few px taller than the plain stats, so
            we top-align (items-start) and let the whole row grow to fit it,
            rather than letting that taller cell shove its own label upward.
            Lower-priority stats progressively reveal as the window widens so
            the header never overlaps on smaller desktops. */}
        <div className="flex items-start gap-4 @[1480px]:gap-6">
          <TopStat label="Price">
            <TinyPrice value={launch.priceUsd} />
          </TopStat>
          <TopStat label="Liquidity">
            {liquidityUsd == null ? "—" : `$${fmtCompact(liquidityUsd)}`}
          </TopStat>
          <TopStat label="Supply" className="hidden @[1120px]:flex">
            {fmtCompact(supply)}
          </TopStat>
          <TopStat label="Holders" className="hidden @[1480px]:flex">
            {fmtCompact(launch.holders)}
          </TopStat>
          {/* Bonding curve — FAR RIGHT of the stats row, sitting between Holders
              and the ATH bar (which begins the creator row to its right).
              While the token is still ON the curve (<100% and not graduated)
              it shows the live-room bonding visualization: a low-opacity green
              progress bubble that fills as it bonds, 10K diamond bursts, and a
              graduation finale at 100%. Once fully bonded the whole green
              treatment is gone and it's the plain stat — exactly as before. */}
          {entry.bondingPct !== null && entry.bondingPct < 100 && entry.bucket !== "graduated" ? (
            <div className="hidden @[900px]:flex">
              <BondingCurveBar
                seed={launch.mint}
                // Demo keeps its simulated climb; otherwise the bar rests at
                // the REAL % printed in it rather than at 0.
                progress={demo ? undefined : entry.bondingPct}
                metrics={`${Math.round(entry.bondingPct)}%`}
                onMilestone={(_milestone, diamonds, originRect) =>
                  flyMilestoneToBalance(diamonds, originRect)
                }
              />
            </div>
          ) : (
            <TopStat label="B. Curve" accent="green" className="hidden @[900px]:flex">
              {entry.bondingPct === null ? "—" : `${Math.round(entry.bondingPct)}%`}
            </TopStat>
          )}
        </div>
      </div>

      {/* Right column. Top eyeline: every icon in one clean horizontal line.
          Bottom eyeline: the creator row, dropped via justify-between to align
          with the stats on the left. */}
      <div className="ml-auto flex shrink-0 flex-col items-end justify-between self-stretch">
        {/* All remaining icons — one horizontal line above the creator row. */}
        <div className="flex items-center justify-end gap-1.5">
          {/* Liquidity — the EXACT Quick-Buy Q-card hover bubble (group/liquidity
              trigger + invisible hover bridge so the bubble stays open while the
              cursor crosses onto it) with a FUNCTIONAL "Add Liquidity" button
              that opens the swap-side liquidity area + the Add Liquidity modal
              for this token's pool. */}
          <span className="group/liquidity relative inline-flex">
            <button
              type="button"
              aria-label="Add Liquidity"
              // Same action as the hover card's CTA below — the icon used
              // to be click-dead (hover-only reveal), which also left
              // keyboard users with no path to the liquidity flow.
              onClick={() => onAddLiquidity?.(launch.mint)}
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg ring-1 ring-inset transition bg-sky-500/15 ring-sky-400/40 text-sky-300 hover:bg-sky-500/25"
            >
              <Droplet size={16} fill="currentColor" strokeWidth={1.5} />
            </button>
            {/* hover bridge so the cursor can reach the card */}
            <span
              aria-hidden
              className="pointer-events-none absolute right-0 top-full z-40 h-3 w-60 group-hover/liquidity:pointer-events-auto"
            />
            <Popover className="right-0 top-[calc(100%+8px)] w-60 p-4">
              <div className="flex items-center gap-2">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-sky-500/15 text-sky-300 ring-1 ring-inset ring-sky-400/30">
                  <Droplet size={15} fill="currentColor" strokeWidth={1.5} />
                </span>
                <div className="min-w-0">
                  <div className="text-[12px] font-extrabold text-white leading-none">
                    Your liquidity
                  </div>
                  <div className="mt-0.5 text-[10px] text-ink-400 leading-none">
                    ${launch.ticker} pool
                  </div>
                </div>
              </div>
              <div className="mt-3 text-[10.5px] leading-snug text-ink-300">
                Add liquidity to the ${launch.ticker} pool and earn a share of
                trading fees.
              </div>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onAddLiquidity?.(launch.mint);
                }}
                className="relative z-10 mt-3 w-full rounded-lg bg-sky-500 px-3.5 py-2 text-[12px] font-extrabold text-black transition-all duration-150 hover:bg-sky-400 active:scale-[0.98] shadow-[0_4px_14px_-4px_rgba(56,189,248,0.7)]"
              >
                Add Liquidity
              </button>
            </Popover>
          </span>
          {featureGlyphs.map((f) => (
            <HeaderGridIcon
              key={f.label}
              tone={f.tone}
              label={f.label}
              desc={f.desc}
              icon={f.icon}
            />
          ))}
          <HeaderGridIcon
            tone="neutral"
            label="X / Twitter"
            desc={cleanUrl(xUrl)}
            href={xUrl}
            icon={<XLogo size={14} />}
          />
          <HeaderGridIcon
            tone="neutral"
            label="Website"
            desc={cleanUrl(webUrl)}
            href={webUrl}
            icon={<Globe size={15} />}
          />
          <HeaderGridIcon
            tone="neutral"
            label="Telegram"
            desc={cleanUrl(tgUrl)}
            href={tgUrl}
            icon={<Send size={15} />}
          />
          <HeaderGridIcon
            tone="neutral"
            label="Search on Sigma"
            desc="Find any token, market, or creator across Sigma."
            icon={<Search size={15} />}
          />
          <HeaderGridIcon
            tone="neutral"
            label="Alerts"
            desc="Get price & activity alerts for this token."
            icon={<Bell size={15} />}
          />
          {/* Heart + Diamond — same height as the small icons, wider to fit
              their counts. */}
          <HeaderGridIcon
            wide
            tone="rose"
            label="Likes"
            desc="Like this token — sends a Diamond to you and the creator."
            count={
              likeCount === null
                ? undefined
                : fmtCompact(likeCount + (hearted ? 1 : 0))
            }
            icon={<Heart size={14} fill="currentColor" />}
            onClick={(e) => {
              if (hearted) return;
              setHearted(true);
              // Standard reward: heart floats up here; the Diamond pill
              // explodes; one diamond flies to the footer counter (user) and
              // one to the creator bubble (the recipient).
              const diamondRect =
                document
                  .querySelector('button[aria-label="Diamond rewards"]')
                  ?.getBoundingClientRect() ?? null;
              rewards?.rewardFromHeart({
                heartRect: e.currentTarget.getBoundingClientRect(),
                diamondRect,
                creatorRect:
                  creatorBubbleRef.current?.getBoundingClientRect() ?? null,
                amount: 1,
              });
            }}
          />
          <HeaderGridIcon
            wide
            tone="green"
            label="Diamond rewards"
            desc="Diamond reward points earned from engagement on this token."
            count={fmtCompact(diamondCount)}
            icon={<DiamondGlyph size={14} />}
          />
        </div>

        {/* Creator row — ATH meter → Call → Watchlist star → Repost →
            Creator bubble. The creator bubble is the widest element on the
            far right (full Buy-column width). items-stretch → all share its
            height. */}
        <div className="flex items-stretch gap-1.5">
          {/* All-Time-High meter — green progress bar + sparkler tip + value. */}
          {athPct !== null && athUsd !== null && (
            <AthMeter pct={athPct} athUsd={athUsd} />
          )}

          {/* Call — icon only; opens the same Create Callout modal as the
              left-nav Create button, and turns green once you've called. */}
          <button
            type="button"
            onClick={() => setCallOpen(true)}
            aria-label="Create a callout on this token"
            aria-pressed={called}
            title={called ? "Called" : "Make a callout"}
            className={cn(
              "flex items-center justify-center rounded-xl border px-3 transition active:scale-95",
              called
                ? "border-green-400/50 bg-ink-800 text-green-300"
                : "border-ink-700 bg-ink-800 text-white hover:border-white/30"
            )}
          >
            <Megaphone size={17} />
          </button>

          {/* Watchlist star. */}
          <button
            type="button"
            onClick={() => setWatched((w) => !w)}
            aria-label={watched ? "Remove from watchlist" : "Add to watchlist"}
            aria-pressed={watched}
            title={watched ? "Remove from watchlist" : "Add to watchlist"}
            className={cn(
              "flex items-center justify-center rounded-xl border px-3 transition active:scale-95",
              watched
                ? "border-amber-400/50 bg-amber-500/15 text-amber-300"
                : "border-ink-700 bg-ink-800 text-ink-200 hover:border-white/30 hover:text-white"
            )}
          >
            <Star size={17} fill={watched ? "currentColor" : "none"} />
          </button>

          {/* Repost — opens the standard Repost / Quote post menu, with count. */}
          <RepostEntryMenu
            label={`@${launch.creator}`}
            onRepost={() => setReposted((r) => !r)}
            onQuote={() => setReposted(true)}
            onReact={() => openReact(launch)}
          />

          {/* Creator bubble — far right, full Buy-column width (320px). */}
          <div
            ref={creatorBubbleRef}
            className="flex w-56 items-center gap-2.5 rounded-xl border border-ink-700 bg-ink-800 px-3 py-2 @[1120px]:w-64 @[1480px]:w-80"
          >
            <CreatorPfp handle={launch.creator} size={34} rounded="rounded-lg" />
            <div className="flex min-w-0 flex-1 items-center gap-1.5">
              <span className="min-w-0 truncate text-[13px] font-extrabold text-white">
                @{launch.creator}
              </span>
              {/* Badges are looked up by Sigma handle; a creator shown by
                  wallet has none to probe (the route 404s on an address).
                  The demo switch still wears the seeded fixture badges —
                  that path never probes the route. */}
              {looksLikeWalletAddress(launch.creator) && !demo ? null : (
                <CreatorBadges handle={launch.creator} size={13} />
              )}
              {/* Hidden on smaller desktops so the @handle keeps full room. */}
              <span className="ml-auto hidden shrink-0 text-[10px] font-semibold uppercase tracking-wide text-ink-500 @[1480px]:block">
                Token creator
              </span>
            </div>
            {/* The "Creator is Live" pill now lives top-middle (see the live
                cluster at the top of the header) — removed from here to avoid
                a duplicate. */}
          </div>
        </div>
      </div>
    </div>

      <CreateCalloutComposer
        open={callOpen}
        onClose={() => setCallOpen(false)}
        subjects={[callSubject]}
      />

      {/* Clip Studio in reaction mode — opened from the repost menu's
          React action. Lazy: nothing mounts until the first open. */}
      {reactComposer}

      {/* Bonding-curve milestone diamonds flying toward the balance. Portaled
          to <body> so they aren't clipped by the token-view's overflow-hidden
          root, and positioned in viewport coords. */}
      {flyDiamonds.length > 0 &&
        createPortal(
          <div className="pointer-events-none fixed inset-0 z-[300]">
            {flyDiamonds.map((d) => (
              <FlyDiamondFx key={d.id} d={d} />
            ))}
          </div>,
          document.body
        )}
    </>
  );
}

function TopStat({
  label,
  children,
  accent,
  className,
}: {
  label: string;
  children: React.ReactNode;
  accent?: "green";
  className?: string;
}) {
  return (
    <div className={cn("flex flex-col gap-1 whitespace-nowrap", className)}>
      <span className="text-[11px] font-bold uppercase tracking-wide text-ink-500">
        {label}
      </span>
      <span
        className={cn(
          "text-[16px] font-extrabold tabular-nums leading-none",
          accent === "green" ? "text-green-400" : "text-white"
        )}
      >
        {children}
      </span>
    </div>
  );
}

// Per-particle sparkler config: angle (--a), distance (--d), size (--s),
// stagger (--delay) + loop (--dur). A radial fan off the bar's leading tip.
const ATH_SPARKS = [
  { a: "-90deg", d: "12px", s: "2.5px", delay: "0ms", dur: "820ms" },
  { a: "-52deg", d: "14px", s: "2px", delay: "120ms", dur: "1000ms" },
  { a: "-18deg", d: "13px", s: "3px", delay: "300ms", dur: "760ms" },
  { a: "22deg", d: "11px", s: "2px", delay: "60ms", dur: "920ms" },
  { a: "58deg", d: "9px", s: "2.5px", delay: "440ms", dur: "700ms" },
  { a: "-126deg", d: "10px", s: "2px", delay: "560ms", dur: "880ms" },
  { a: "-68deg", d: "8px", s: "3px", delay: "240ms", dur: "1060ms" },
] as const;

/** All-Time-High meter — Pump.fun style: a thin GREEN progress bar that fills
 *  as the price nears its ATH, a glowing leading tip with an always-on green
 *  sparkler, and the ATH value ("ATH $16.6M") to the right. Lives in the
 *  items-stretch creator row; `items-center` keeps the thin bar on the eyeline.
 *  The spark layer is absolute + pointer-events-none so its spill is purely
 *  visual and never shifts the row. */
function AthMeter({ pct, athUsd }: { pct: number; athUsd: number }) {
  const clamped = Math.max(0, Math.min(100, pct)); // ATH can't be exceeded
  return (
    <div
      // mr-1 (4px) on top of the row's 6px gap → ~10px between the ATH bar
      // and the Call button. Hidden on smaller desktops (where the header
      // would otherwise crowd) and full-length on wide screens.
      className="mr-1 hidden shrink-0 items-center gap-2 @[1120px]:flex"
      title={`Trading at ${clamped.toFixed(0)}% of all-time high`}
    >
      {/* Track + green fill */}
      <div className="relative h-2 w-[120px] rounded-full bg-ink-700 @[1480px]:w-[182px]">
        <div
          className="absolute inset-y-0 left-0 rounded-full bg-gradient-to-r from-green-500 to-green-400"
          style={{ width: `${clamped}%`, boxShadow: "0 0 8px rgba(74,222,128,0.45)" }}
        >
          {/* Glowing leading tip — always pulsing. */}
          <span className="sigma-ath-tip absolute right-0 top-1/2 h-2 w-2 -translate-y-1/2 translate-x-1/2 rounded-full bg-green-200" />
          {/* Sparkler — always on, anchored to the tip. */}
          <span
            aria-hidden
            className="pointer-events-none absolute right-0 top-1/2 z-10 -translate-y-1/2 translate-x-1/2"
          >
            {ATH_SPARKS.map((sp, i) => (
              <span
                key={i}
                className="sigma-ath-spark"
                style={
                  {
                    ["--a"]: sp.a,
                    ["--d"]: sp.d,
                    ["--s"]: sp.s,
                    ["--delay"]: sp.delay,
                    ["--dur"]: sp.dur,
                  } as React.CSSProperties
                }
              />
            ))}
          </span>
        </div>
      </div>
      {/* ATH value to the right — the number is the prominent element. */}
      <span className="flex items-baseline gap-1 whitespace-nowrap leading-none">
        <span className="text-[10px] font-extrabold uppercase tracking-wide text-ink-500">
          ATH
        </span>
        <span className="text-[19px] font-extrabold tabular-nums text-white">
          ${fmtCompact(athUsd)}
        </span>
      </span>
    </div>
  );
}

/** Hover tooltip — a title + optional description that appears on hover.
 *  The card renders in a body PORTAL (fixed positioned) so it escapes any
 *  ancestor `overflow` clipping (e.g. the trade rail's scroll container) and
 *  is clamped to the viewport so it never gets cut off at a screen edge. */
function Tip({
  label,
  desc,
  children,
  className,
}: {
  label: string;
  desc?: string;
  children: React.ReactNode;
  className?: string;
}) {
  const wrapRef = useRef<HTMLSpanElement>(null);
  const [anchor, setAnchor] = useState<{ cx: number; top: number } | null>(
    null
  );
  const open = () => {
    const r = wrapRef.current?.getBoundingClientRect();
    if (r) setAnchor({ cx: r.left + r.width / 2, top: r.bottom + 7 });
  };
  const close = () => setAnchor(null);
  return (
    <span
      ref={wrapRef}
      className={cn("relative inline-flex", className)}
      onMouseEnter={open}
      onMouseLeave={close}
      onFocus={open}
      onBlur={close}
    >
      {children}
      {anchor && <TipCard cx={anchor.cx} top={anchor.top} label={label} desc={desc} />}
    </span>
  );
}

/** The floating tooltip card — fixed-positioned in a body portal, horizontally
 *  clamped so it stays fully on-screen regardless of the trigger's position. */
function TipCard({
  cx,
  top,
  label,
  desc,
}: {
  cx: number;
  top: number;
  label: string;
  desc?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [left, setLeft] = useState(cx);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const w = el.offsetWidth;
    const pad = 12;
    setLeft(
      Math.max(pad, Math.min(cx - w / 2, window.innerWidth - pad - w))
    );
  }, [cx]);
  return createPortal(
    <div
      ref={ref}
      style={{ position: "fixed", left, top }}
      className="animate-sigma-pop-in pointer-events-none z-[300] w-max max-w-[210px] rounded-lg border border-ink-700 bg-ink-900 px-2.5 py-1.5 text-left shadow-[0_12px_30px_-12px_rgba(0,0,0,0.9)]"
    >
      <span className="block text-[11px] font-bold text-white">{label}</span>
      {desc && (
        <span className="mt-0.5 block text-[10px] leading-snug text-ink-400">
          {desc}
        </span>
      )}
    </div>,
    document.body
  );
}

/** A uniform header icon tile — every header icon (feature glyphs, socials,
 *  search/alerts, heart, diamond) renders through this so they are all the
 *  exact same size & shape. Mirrors the Quick Trade Q-card badge style: a
 *  colored rounded tile with an inset ring. Renders as a link when `href` is
 *  given, otherwise a button. */
function HeaderGridIcon({
  icon,
  label,
  desc,
  tone = "neutral",
  href,
  onClick,
  wide,
  count,
}: {
  icon: React.ReactNode;
  label: string;
  /** Descriptive hover line (what the icon does / its URL), Q-card style. */
  desc?: string;
  tone?: "green" | "rose" | "yellow" | "gold" | "blue" | "neutral";
  href?: string;
  onClick?: (e: React.MouseEvent<HTMLButtonElement>) => void;
  /** Twice-as-wide tile that shows a count next to the glyph. */
  wide?: boolean;
  count?: string;
}) {
  const toneCls = {
    green: "bg-green-500/15 ring-green-400/40 text-green-300",
    rose: "bg-rose-500/15 ring-rose-400/40 text-rose-300",
    yellow: "bg-amber-500/15 ring-amber-400/40 text-amber-300",
    // The badge system's Gold — amber, the same tile the legacy yellow drew.
    gold: "bg-amber-500/15 ring-amber-400/40 text-amber-300",
    blue: "bg-sky-500/15 ring-sky-400/40 text-sky-300",
    neutral:
      "bg-ink-800 ring-ink-700 text-ink-300 hover:text-white hover:ring-white/30",
  }[tone];
  const cls = cn(
    "inline-flex h-8 items-center justify-center rounded-lg ring-1 ring-inset transition",
    wide ? "w-16 gap-1" : "w-8",
    toneCls
  );
  const inner = (
    <>
      {icon}
      {wide && count != null && (
        <span className="text-[11px] font-extrabold tabular-nums">{count}</span>
      )}
    </>
  );
  // Hover uses the EXACT Quick-Buy Q-card design: a `group/feat` trigger + the
  // shared <Popover> card (colored icon + bold white label + description
  // paragraph), identical to FeatureIcon on the cards. The icon's popover
  // color/glow mirrors FeatureIcon's tone map.
  const pop = {
    green: { fg: "text-green-300", glow: "rgba(74,222,128,0.55)" },
    rose: { fg: "text-rose-300", glow: "rgba(248,113,113,0.55)" },
    yellow: { fg: "text-yellow-300", glow: "rgba(250,204,21,0.55)" },
    gold: { fg: "text-amber-300", glow: "rgba(251,191,36,0.55)" },
    blue: { fg: "text-sky-300", glow: "rgba(56,189,248,0.55)" },
    neutral: { fg: "text-ink-200", glow: "rgba(255,255,255,0.22)" },
  }[tone];
  return (
    <span className="group/feat relative inline-flex">
      {href ? (
        <a
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={label}
          className={cls}
        >
          {inner}
        </a>
      ) : (
        <button type="button" onClick={onClick} aria-label={label} className={cls}>
          {inner}
        </button>
      )}
      {/* hover bridge so the cursor can cross the gap onto the card without it
          closing — matches the Quick-Buy Q-card hover behavior. */}
      <span
        aria-hidden
        className="pointer-events-none absolute right-0 top-full z-40 h-3 w-52 group-hover/feat:pointer-events-auto"
      />
      <Popover className="right-0 top-[calc(100%+8px)] w-52 p-3">
        <div className="flex items-center gap-2">
          <span
            className={pop.fg}
            style={{ filter: `drop-shadow(0 0 6px ${pop.glow})` }}
          >
            {icon}
          </span>
          <span className="text-[12px] font-extrabold text-white">{label}</span>
        </div>
        {desc && (
          <p className="mt-1.5 text-[10.5px] leading-snug text-ink-300">{desc}</p>
        )}
      </Popover>
    </span>
  );
}

/** Compact chart-toolbar icon button. */
function ChartToolBtn({
  children,
  label,
  desc,
  onClick,
}: {
  children: React.ReactNode;
  label: string;
  desc?: string;
  onClick?: () => void;
}) {
  return (
    <Tip label={label} desc={desc}>
      <button
        type="button"
        aria-label={label}
        onClick={onClick}
        className="inline-flex h-7 min-w-7 items-center justify-center rounded-md border border-ink-700 bg-ink-900 px-1.5 text-ink-300 transition hover:border-white/30 hover:text-white"
      >
        {children}
      </button>
    </Tip>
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
  // Expand modal — opens a large, centered overlay with the same tabs + data
  // for a roomier read. Shares activeTab so the two stay in sync.
  const [expanded, setExpanded] = useState(false);
  return (
    <div className="flex min-h-0 flex-1 flex-col border-t border-ink-800">
      <BottomTabBar
        activeTab={activeTab}
        onTabChange={onTabChange}
        holdersCount={entry.launch.holders}
        trailing={
          <button
            type="button"
            onClick={() => setExpanded(true)}
            title="Expand data panel"
            aria-label="Expand data panel"
            className="ml-1 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-ink-400 transition hover:bg-white/[0.06] hover:text-white"
          >
            <Maximize2 size={14} />
          </button>
        }
      />
      <BottomTabBody entry={entry} activeTab={activeTab} />
      {expanded && (
        <BottomTabsModal
          entry={entry}
          activeTab={activeTab}
          onTabChange={onTabChange}
          onClose={() => setExpanded(false)}
        />
      )}
    </div>
  );
}

/** The bottom-panel tab row — shared by the inline panel and the expand
 *  modal. `trailing` renders pinned on the far right (the expand button when
 *  inline). The tab strip scrolls horizontally if it can't fit. */
function BottomTabBar({
  activeTab,
  onTabChange,
  holdersCount,
  trailing,
}: {
  activeTab: BottomTab;
  onTabChange: (t: BottomTab) => void;
  holdersCount: number;
  trailing?: ReactNode;
}) {
  return (
    <div className="flex shrink-0 items-center border-b border-ink-800 px-2">
      <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
        {BOTTOM_TABS.map((t) => {
          const active = t.id === activeTab;
          const count =
            t.id === "holders" ? holdersCount : t.id === "dev" ? 5 : undefined;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => onTabChange(t.id)}
              className={cn(
                "relative h-9 shrink-0 whitespace-nowrap px-3 text-[12px] font-bold transition",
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
      {trailing}
    </div>
  );
}

/** The bottom-panel content for the active tab — holders sub-filters + the
 *  table/feed body. Shared by the inline panel and the expand modal. */
function BottomTabBody({
  entry,
  activeTab,
}: {
  entry: TerminalEntry;
  activeTab: BottomTab;
}) {
  const [holderFilter, setHolderFilter] = useState<string>("all");
  const HOLDER_FILTERS = ["All", "Mine", "Dev", "KOL", "Tracked"];
  return (
    <>
      {/* Holders sub-filters */}
      {activeTab === "holders" && (
        <div className="flex shrink-0 items-center gap-1.5 border-b border-ink-900 px-3 py-1.5">
          {HOLDER_FILTERS.map((f) => {
            const on = holderFilter === f.toLowerCase();
            return (
              <button
                key={f}
                type="button"
                onClick={() => setHolderFilter(f.toLowerCase())}
                className={cn(
                  "rounded-md px-2.5 py-1 text-[11px] font-bold transition",
                  on
                    ? "bg-green-500/15 text-green-300 ring-1 ring-inset ring-green-400/40"
                    : "text-ink-400 hover:bg-white/[0.05] hover:text-white"
                )}
              >
                {f}
              </button>
            );
          })}
        </div>
      )}

      {/* Body. The Live Chat manages its own scroll + pinned composer, so it
          gets a flex-col wrapper rather than the shared overflow-auto one. */}
      <div
        className={cn(
          "min-h-0 flex-1",
          activeTab === "chat" ? "flex flex-col" : "overflow-auto"
        )}
      >
        {activeTab === "trades" ? (
          <RecentTradesBody launch={entry.launch} variant="cards" />
        ) : activeTab === "callouts" ? (
          <CalloutsList launch={entry.launch} />
        ) : activeTab === "holders" ? (
          <HoldersTable entry={entry} />
        ) : activeTab === "fees" ? (
          <FeesPanel entry={entry} />
        ) : activeTab === "chat" ? (
          <KickStyleChatBody
            launchMint={entry.launch.mint}
            hostUsername={entry.launch.creator}
            hostAvatarUrl={
              entry.launch.mockHost?.avatarUrl ??
              entry.launch.imageUrl ??
              null
            }
          />
        ) : (
          <EmptyTab label={BOTTOM_TABS.find((t) => t.id === activeTab)!.label} />
        )}
      </div>
    </>
  );
}

/** Expand modal — a large, centered overlay holding the full tab bar + body
 *  for a more comfortable read. Backdrop click / X / Esc all close it. */
function BottomTabsModal({
  entry,
  activeTab,
  onTabChange,
  onClose,
}: {
  entry: TerminalEntry;
  activeTab: BottomTab;
  onTabChange: (t: BottomTab) => void;
  onClose: () => void;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return createPortal(
    <div
      className="fixed inset-0 z-[200] flex items-center justify-center p-4 sm:p-8"
      role="dialog"
      aria-modal="true"
      aria-label={`${entry.launch.ticker} data`}
    >
      <div
        className="absolute inset-0 bg-black/70 backdrop-blur-sm"
        onClick={onClose}
      />
      <div className="@container relative flex h-[80vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-ink-700 bg-ink-900 shadow-[0_30px_80px_-20px_rgba(0,0,0,0.9)]">
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-ink-800 px-4 py-2.5">
          <span className="flex items-center gap-1.5 text-[13px] font-extrabold text-white">
            {entry.launch.ticker}
            <span className="font-bold text-ink-500">· Data</span>
          </span>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="inline-flex h-7 w-7 items-center justify-center rounded-md text-ink-400 transition hover:bg-white/[0.06] hover:text-white"
          >
            <X size={16} />
          </button>
        </div>
        <BottomTabBar
          activeTab={activeTab}
          onTabChange={onTabChange}
          holdersCount={entry.launch.holders}
        />
        <BottomTabBody entry={entry} activeTab={activeTab} />
      </div>
    </div>,
    document.body
  );
}

function EmptyTab({ label }: { label: string }) {
  return (
    <div className="flex h-full items-center justify-center text-[12px] text-ink-500">
      {label} — wiring to live data next.
    </div>
  );
}

function HoldersTable({ entry }: { entry: TerminalEntry }) {
  const rows = entry.topHolders;
  // No holder split (an unindexed launch, or a live row whose breakdown is
  // empty) → the same honest placeholder HoldersList uses.
  if (rows.length === 0) {
    return (
      <div className="flex h-full items-center justify-center px-6 py-10 text-center">
        <div className="max-w-[16rem] text-xs text-ink-400">
          Holder data comes online once on-chain indexing is live for this
          token.
        </div>
      </div>
    );
  }
  return (
    <table className="w-full text-[11px]">
      <thead className="sticky top-0 z-10 bg-ink-900 text-ink-500">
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

/** Fees tab — the fee a swap pays at this token's CURRENT tier plus the
 *  per-recipient breakdown. Every rate comes from the canonical revenue model
 *  (@/lib/launchpad/fees — the single source of truth), resolved live from the
 *  token's lifecycle stage + market cap:
 *    • Bonding curve            → 1.30% (130 bps)   both chains
 *    • DEX · $69K–$15M mcap     → 1.30% (130 bps)   Solana
 *    • DEX · $15M+ mcap         → 0.30% ( 30 bps)   SOLANA ONLY — the $15M
 *      cliff does not exist on Robinhood, whose pool declares a single flat
 *      SWAP_FEE_BPS and charges 1.30% at every market cap. The panel resolves
 *      the tier chain-aware a few lines below, so this ladder is the Solana
 *      ladder plus one flat EVM rate, not three tiers everywhere.
 *  Protocol-fee amounts apply the resolved rate to the token's 24h volume so
 *  the figures are always consistent with the tier the token is actually in. */
export function FeesPanel({ entry }: { entry: TerminalEntry }) {
  const { launch } = entry;
  // Live SOL/USD from the shared oracle hook — used ONLY to price the
  // network tip row; null withholds that figure (never a guessed rate).
  const { price: liveSolUsd } = useSolUsd();

  // Resolve the correct tier from status + market cap, then its canonical
  // split.
  //
  // ⚠️ hasReferrer:false NO LONGER FOLDS ANYTHING INTO THE HOUSE, and this
  // comment used to say it did ("folds the referral share into the House (the
  // published Platform gross)"). That was an accurate description of the old
  // code and became a lie when the client caught up with the chain: on every
  // venue with a creator, the 10 bps is the creator's optional TEAM WALLET,
  // carved out of the CREATOR's leg and KEPT BY THE CREATOR when none is
  // named. So hasReferrer:false is the undelegated default — the common case —
  // and it renders the creator's FULL leg (0.50% on Solana, 0.70% on
  // Robinhood) with Sigma's Platform row unchanged at 0.60% / 0.40%.
  //
  // The three rows below still sum to the total, but for the right reason now:
  // creator + house + lp IS the total on a carve-out tier (the slice is inside
  // the creator's leg, not a fourth term). They summed before too — which is
  // why the 10 bps could sit on the wrong row with the arithmetic still green.
  // There is deliberately NO team-wallet row here: this panel reports what was
  // actually paid on 24h volume, and it does not know whether any given pool
  // named one.
  // The tier the DEX actually charges, worked out the way the program does on
  // every swap: from the pool's own reserves and the mint's live supply
  // (fetchDexPoolState → poolIsLargeCap), not from the stored `large_cap` byte
  // (inert) and not from a dollar market cap (an estimate). null = not read
  // (non-Solana, no pool, unconfigured, RPC failure) and resolveFeeTier falls
  // back to estimating from market cap.
  const feeChain = toFeeChain(launch.chain);
  const [poolLargeTier, setPoolLargeTier] = useState<boolean | null>(null);
  useEffect(() => {
    setPoolLargeTier(null);
    if (feeChain !== "solana" || !isDexConfigured()) return;
    let mint: PublicKey;
    try {
      mint = new PublicKey(launch.mint);
    } catch {
      return;
    }
    let cancelled = false;
    // Re-read every minute: a pool can cross the line while this tab is open.
    // A failed read changes nothing — the last good answer stands.
    const read = () => {
      fetchDexPoolState(getConnection(), mint)
        .then((state) => {
          if (cancelled || !state) return;
          setPoolLargeTier(state.largeTier);
        })
        .catch(() => undefined);
    };
    read();
    const id = setInterval(read, TIER_REREAD_MS);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [feeChain, launch.mint]);
  const tier = resolveFeeTier(
    {
      bucket: entry.bucket,
      marketCapUsd: launch.marketCapUsd,
      // Without this the panel quoted SOLANA's split for a Robinhood token —
      // creator 0.50% where the contract pays 0.70%, and a $15M cliff the EVM
      // pool does not have.
      chain: feeChain,
    },
    poolLargeTier
  );
  // A handed-over coin pays its whole creator leg to a fee sharing
  // list — except inside its creator's hour (when it has one), where the
  // chain waives that leg and the trader keeps it. The 24h figures below are
  // priced at the ordinary rate (the day is 23 ordinary hours and one waived
  // one, and the volume is not split by hour); the RATE chip is the live one.
  const { handedOver, hourUtc: handoverHourUtc, inHour: handoverInHour } = useHandover(launch.mint);
  // NOT handed over: the creator leg is DIVIDED by the launch's locked split
  // (team / dev / holders — the same `splitFromFeatures` the board row and the
  // rewards block read), and inside the creator's hour the chain waives the
  // HOLDERS share only: the trader keeps it, team and dev are still paid. The
  // hour is read from the chain (the row's is a mirror the creator can move
  // out from under); asked only for a coin whose split gives holders a share.
  const split = handedOver ? null : splitFromFeatures(entry.features);
  const splitHour = useLaunchGoldHour(launch.mint, feeChain, !handedOver && !!split && split.holdersBps > 0);
  const splitInHour = !handedOver && splitHour.inHour;
  const breakdown = handedOver
    ? computeTradeFeesForTier(tier, { hasReferrer: false, handedOver })
    : computeTradeFeesForTier(tier, { hasReferrer: false, split });
  const liveBreakdown = handoverInHour
    ? computeTradeFeesForTier(tier, { hasReferrer: false, handedOver: true, goldHour: true })
    : splitInHour
      ? computeTradeFeesForTier(tier, { hasReferrer: false, split, goldHour: true })
      : breakdown;
  // What a swap costs right now. A handed-over coin's waived leg is already
  // out of `totalBps`; a split coin's waived holders share is still inside it
  // (`recipients.waived`), so it comes off here.
  const liveTotalBps = liveBreakdown.totalBps - liveBreakdown.recipients.waived;
  const inCreatorHour = handoverInHour || liveBreakdown.recipients.waived > 0;
  const hourText = (h: number) => `${String(h).padStart(2, "0")}:00`;
  const hourWindow = (h: number) => `${hourText(h)}–${hourText((h + 1) % 24)} UTC`;
  const volumeUsd = launch.volumeUsd24h;
  const amounts = computeTradeFeeAmounts(volumeUsd, breakdown);

  // Protocol-fee recipients — these sum to the tier total: liquidity, Sigma,
  // and the creator leg as ONE row (handed over, or a launch with no split)
  // or as its split's shares (dev, team wallet, holders — zero shares hidden).
  const splitRows = breakdown.split !== null && !handedOver;
  const rows: Array<{ label: string; note: string; bps: number; usd: number }> = [
    {
      label: "Trading Fees",
      note:
        tier.stage === "bonding"
          ? "Liquidity pool · accrues now, seeds the pool at graduation"
          : "Liquidity pool",
      bps: breakdown.recipients.lp,
      usd: amounts.recipients.lp,
    },
    {
      label: "Platform Fees",
      note: "Sigma",
      bps: breakdown.recipients.house,
      usd: amounts.recipients.house,
    },
    {
      label: "Creator Royalties",
      // Handed over: the leg is paid to the locked list, not to the creator —
      // and not at all inside the coin's creator's hour, when it has one.
      note: handedOver
        ? handoverHourUtc !== null
          ? `${HANDED_OVER_RECIPIENT_NOTE} · waived ${hourWindow(handoverHourUtc)}, the creator's hour${handoverInHour ? " (now)" : ""}`
          : HANDED_OVER_RECIPIENT_NOTE
        : splitRows
          ? `@${launch.creator} · the dev share`
          : `@${launch.creator}`,
      bps: breakdown.recipients.creator,
      usd: amounts.recipients.creator,
    },
    ...(splitRows && breakdown.recipients.team > 0
      ? [
          {
            label: "Team Wallet",
            note: "The team wallet the creator named at creation",
            bps: breakdown.recipients.team,
            usd: amounts.recipients.team,
          },
        ]
      : []),
    ...(splitRows && breakdown.recipients.holders > 0
      ? [
          {
            label: "Holder Rewards",
            // The 24h figure is priced at the ordinary rate, like the rest of
            // this panel; the note says when the share is not charged.
            note:
              splitHour.hourUtc !== null
                ? `Reflected to enrolled holders · waived ${hourWindow(splitHour.hourUtc)}, the creator's hour${splitInHour ? " (now)" : ""}`
                : "Reflected to enrolled holders",
            bps: breakdown.recipients.holders,
            usd: amounts.recipients.holders,
          },
        ]
      : []),
  ];

  // Priority fees are a NETWORK cost (a validator tip paid per transaction),
  // separate from the protocol % tiers — estimated from the lifetime trades.
  const NETWORK_FEE_PER_SWAP_SOL = 0.00005;
  const prioritySol = entry.trades * NETWORK_FEE_PER_SWAP_SOL;

  return (
    <div className="h-full overflow-y-auto px-3 py-3">
      {/* Headline — total protocol fees on 24h volume + the live tier rate. */}
      <div className="rounded-xl border border-ink-800/70 bg-white/[0.02] px-4 py-3.5">
        <div className="flex items-center justify-between gap-2">
          <span className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-ink-500">
            <CircleDollarSign size={13} className="text-green-400" />
            Total fees paid
          </span>
          <span className="inline-flex items-center gap-1 rounded-md border border-green-400/30 bg-green-500/10 px-2 py-0.5 text-[11px] font-extrabold tabular-nums text-green-300">
            {feeLabel(liveTotalBps)}
            <span className="font-bold text-green-400/70">{inCreatorHour ? "/ swap · creator's hour" : "/ swap"}</span>
          </span>
        </div>
        <div className="mt-1.5 flex items-baseline gap-2">
          <span className="text-[28px] font-black leading-none tabular-nums text-white">
            ${fmtCompact(amounts.total)}
          </span>
        </div>
        <div className="mt-1 text-[10.5px] text-ink-500">
          {tier.label} · on ${fmtCompact(volumeUsd)} 24h volume
        </div>
      </div>

      {/* Per-recipient split — sums to the tier total. */}
      <div className="mt-3 space-y-1.5">
        {rows.map((r) => (
          <FeeBreakdownRow
            key={r.label}
            label={r.label}
            note={r.note}
            bps={r.bps}
            usd={r.usd}
          />
        ))}
        {/* Priority / network fee — outside the protocol % tiers. */}
        <FeeBreakdownRow
          label="Priority Fees"
          note={
            liveSolUsd != null
              ? `Network validator tip · ~$${(
                  NETWORK_FEE_PER_SWAP_SOL * liveSolUsd
                ).toFixed(4)} per swap`
              : "Network validator tip"
          }
          chip="NETWORK"
          // An unindexed launch has no trade count to estimate from → "—".
          usd={
            liveSolUsd != null && !entry.unindexed
              ? prioritySol * liveSolUsd
              : null
          }
          muted
        />
      </div>

      <div className="px-1 py-3 text-center text-[9px] font-extrabold uppercase tracking-[0.12em] text-ink-600">
        {tier.label} · {feeLabel(liveTotalBps)} per swap{inCreatorHour ? " · creator's hour" : ""} · ${launch.ticker}
      </div>
    </div>
  );
}

/** A single row in the Fees breakdown — label + optional bps/network chip on
 *  the left, ◎ + $ amount on the right. A zero-bps fee renders an em-dash, not
 *  a fake 0 — e.g. the referral leg at the $15M+ tier, which really is 0. The
 *  example this used to give, "the liquidity fee while still on the bonding
 *  curve", can no longer occur: every bonding tier carries lp 20. */
function FeeBreakdownRow({
  label,
  note,
  bps,
  chip,
  usd,
  muted,
}: {
  label: string;
  note: string;
  bps?: number;
  chip?: string;
  /** Null = the live rate hasn't answered — the figure is withheld. */
  usd: number | null;
  muted?: boolean;
}) {
  const zero = bps === 0;
  return (
    <div
      className={cn(
        "flex items-center justify-between gap-3 rounded-lg border border-ink-800/60 px-3 py-2.5",
        muted ? "bg-ink-950/60" : "bg-ink-950"
      )}
    >
      <div className="min-w-0">
        <div className="flex items-center gap-1.5 text-[12.5px] font-bold text-white">
          {label}
          {bps !== undefined && (
            <span className="rounded bg-white/[0.06] px-1 py-0.5 text-[10px] font-extrabold tabular-nums text-ink-300">
              {feeLabel(bps)}
            </span>
          )}
          {chip && (
            <span className="rounded bg-white/[0.06] px-1 py-0.5 text-[10px] font-extrabold uppercase tracking-wide text-ink-400">
              {chip}
            </span>
          )}
        </div>
        <div className="truncate text-[10.5px] text-ink-500">{note}</div>
      </div>
      <div className="shrink-0 text-right tabular-nums">
        <div
          className={cn(
            "text-[13px] font-extrabold",
            zero ? "text-ink-500" : "text-white"
          )}
        >
          {zero || usd == null ? "—" : `$${fmtCompact(usd)}`}
        </div>
      </div>
    </div>
  );
}

/* ── trade rail (right) ──────────────────────────────────────────── */

/** Settings wheel — configure + save the three trade presets (P1/P2/P3):
 *  amount, slippage, priority fee, and the Sniper Mode toggle. Edits persist
 *  live to the shared tradePresets store (localStorage) so the quick-trade
 *  controls and the tx builder read the same values. */
function TradeSettingsMenu({
  open,
  onOpenChange,
  editId,
  onEditId,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  editId: PresetId;
  onEditId: (id: PresetId) => void;
}) {
  const presetsState = useTradePresets();
  // Live rate — the priority-fee knob STORES SOL (execution budget) but is
  // edited in dollars; entry waits ("—") while the rate is down.
  const { price: solUsd } = useSolUsd();
  const [rpc, setRpc] = useState("");
  const ref = useRef<HTMLDivElement>(null);
  const preset = presetsState.presets[editId];
  useEffect(() => {
    if (!open) return;
    const onPointer = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node))
        onOpenChange(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onOpenChange(false);
    document.addEventListener("pointerdown", onPointer);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      window.removeEventListener("keydown", onKey);
    };
  }, [open, onOpenChange]);
  return (
    <div ref={ref} className="relative">
      <Tip label="Trade presets & settings" desc="Configure & save P1/P2/P3 — amount, slippage, priority fee, Sniper Mode.">
        <button
          type="button"
          onClick={() => onOpenChange(!open)}
          aria-label="Trade presets & settings"
          aria-expanded={open}
          className={cn(
            "inline-flex h-7 w-7 items-center justify-center rounded-md border transition",
            open
              ? "border-green-400/50 bg-green-500/15 text-green-300"
              : "border-ink-700 bg-ink-900 text-ink-300 hover:border-white/30 hover:text-white"
          )}
        >
          <Settings2 size={14} />
        </button>
      </Tip>
      {open && (
          <div className="absolute right-0 top-full z-40 mt-1.5 w-[240px] rounded-xl border border-ink-700 bg-ink-800 p-3 shadow-[0_20px_50px_-16px_rgba(0,0,0,0.85)]">
            <div className="mb-2 text-[12px] font-extrabold text-white">
              Trade presets
            </div>
            {/* Preset selector — also sets the active preset. */}
            <div className="mb-3 grid grid-cols-3 gap-1 rounded-lg bg-ink-950 p-0.5">
              {PRESET_IDS.map((id) => {
                const on = editId === id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => {
                      onEditId(id);
                      setActivePreset(id);
                    }}
                    className={cn(
                      "relative h-8 rounded-md text-[12px] font-bold transition",
                      on
                        ? "bg-green-500/15 text-green-300 ring-1 ring-inset ring-green-400/40"
                        : "text-ink-400 hover:text-white"
                    )}
                  >
                    {id}
                    {presetsState.presets[id].sniper && (
                      <Crosshair
                        size={10}
                        className="absolute right-1 top-1 text-green-400"
                      />
                    )}
                  </button>
                );
              })}
            </div>

            <PresetField
              label="Buy amount (USD)"
              value={preset.amountUsd}
              onCommit={(v) => updatePreset(editId, { amountUsd: v })}
            />
            <PresetField
              label="Slippage (%)"
              value={preset.slippagePct}
              onCommit={(v) => updatePreset(editId, { slippagePct: v })}
            />
            {solUsd != null ? (
              <PresetField
                key={`fee-${editId}`}
                label="Priority fee (USD)"
                value={Number((preset.priorityFeeSol * solUsd).toFixed(2))}
                onCommit={(v) => updatePreset(editId, { priorityFeeSol: v / solUsd })}
              />
            ) : (
              <div className="mb-2.5">
                <label className="mb-1 block text-[10px] font-bold uppercase tracking-wide text-ink-500">
                  Priority fee (USD)
                </label>
                <div className="w-full rounded-lg border border-ink-700 bg-ink-950 px-2.5 py-1.5 text-[13px] font-bold tabular-nums text-ink-500">
                  — live price pending
                </div>
              </div>
            )}

            {/* Sniper Mode toggle */}
            <button
              type="button"
              onClick={() => updatePreset(editId, { sniper: !preset.sniper })}
              aria-pressed={preset.sniper}
              className="mb-1 flex w-full items-center justify-between rounded-lg border border-ink-700 bg-ink-950 px-2.5 py-2 text-[12px] font-bold text-ink-200"
            >
              <span className="inline-flex items-center gap-1.5">
                <Crosshair
                  size={13}
                  className={preset.sniper ? "text-green-400" : "text-ink-500"}
                />
                Sniper Mode
              </span>
              <span
                className={cn(
                  "relative h-4 w-7 rounded-full transition",
                  preset.sniper ? "bg-green-500" : "bg-ink-700"
                )}
              >
                <span
                  className={cn(
                    "absolute top-0.5 h-3 w-3 rounded-full bg-white transition-all",
                    preset.sniper ? "left-3.5" : "left-0.5"
                  )}
                />
              </span>
            </button>
            <p className="mb-3 text-[9.5px] leading-snug text-ink-500">
              Aggressive execution — higher priority fee + a builder tip, routed
              across Jito &amp; bloXroute so it lands fast. Saved to {editId}.
            </p>

            <label className="mb-1 block text-[10px] font-bold uppercase tracking-wide text-ink-500">
              Custom RPC
            </label>
            <input
              value={rpc}
              onChange={(e) => setRpc(e.target.value)}
              placeholder="https://your-rpc…"
              className="w-full rounded-lg border border-ink-700 bg-ink-950 px-2.5 py-1.5 text-[12px] text-white placeholder:text-ink-600 focus:border-[#4ade80]/55 focus:outline-none"
            />
          </div>
        )}
    </div>
  );
}

/** A labelled numeric preset field. Keeps a local string while typing (so
 *  decimals/partial input work), commits the parsed number on change. */
function PresetField({
  label,
  value,
  onCommit,
}: {
  label: string;
  value: number;
  onCommit: (v: number) => void;
}) {
  const [text, setText] = useState(String(value));
  // Re-sync when the underlying preset changes (e.g. switching P1→P2).
  useEffect(() => {
    setText(String(value));
  }, [value]);
  return (
    <div className="mb-2.5">
      <label className="mb-1 block text-[10px] font-bold uppercase tracking-wide text-ink-500">
        {label}
      </label>
      <input
        inputMode="decimal"
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          const n = Number(e.target.value);
          if (Number.isFinite(n)) onCommit(n);
        }}
        className="w-full rounded-lg border border-ink-700 bg-ink-950 px-2.5 py-1.5 text-[13px] font-bold tabular-nums text-white focus:border-[#4ade80]/55 focus:outline-none"
      />
    </div>
  );
}

function TradeRail({
  entry,
  tf,
}: {
  entry: TerminalEntry;
  /** null = not measured → "—". */
  tf: Array<{ label: string; value: number | null }>;
}) {
  const { launch } = entry;
  const unmeasured = entry.unindexed === true;
  const presetsState = useTradePresets();
  const active = presetsState.active;
  const activePreset = presetsState.presets[active];
  const [side, setSide] = useState<"buy" | "sell">("buy");
  // Starts empty so the Total box shows a semi-grayed "0" until the user picks
  // an amount (quick-amount buttons, typing, or switching preset).
  const [amount, setAmount] = useState("");
  // The settings popover is controlled here so the P1/P2/P3 buttons can open
  // it focused on the preset that was clicked.
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsEditId, setSettingsEditId] = useState<PresetId>(active);
  // Quick-amount chips, DOLLARS (USD-first 2026-08-23).
  const presets = [20, 50, 100, 250];
  // Live rate — sizes the on-chain SOL leg from the typed dollars and
  // states the wallet balance / gas figure in USD. Null ⇒ withheld.
  const { price: solUsd } = useSolUsd();
  // Prefill the amount when the user SWITCHES preset (P1/P2/P3). A ref tracks
  // the previous active id so the initial mount (and React StrictMode's
  // double-invoke) never fills it — the Total box stays empty / "0" on load.
  const prevActiveRef = useRef(active);
  useEffect(() => {
    if (prevActiveRef.current !== active) {
      setAmount(String(presetsState.presets[active].amountUsd));
    }
    prevActiveRef.current = active;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);

  // Real swap path. The ticket only executes for a REAL DB-backed launch
  // (live data source + a mint that parses as a pubkey) when the program
  // env is configured — mock entries / unconfigured envs keep the
  // historical non-executing ticket (the CTA click is a no-op).
  // Routes curve ↔ AMM by launch.phase — graduated tokens trade on the DEX.
  const trade = useTokenTrade(launch);
  // The TRADING wallet's SOL balance for the wallet row (lib/wallet/
  // activeWallet.ts; null while loading / signed out).
  const wallet = useTradingSolanaWallet();
  // Balance in dollars; withheld ("—") until the oracle answers — never
  // a guessed rate, never a false zero.
  const walletUsdLabel =
    wallet.solBalance == null || solUsd == null
      ? "—"
      : `$${(wallet.solBalance * solUsd).toLocaleString(undefined, {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
        })}`;
  // Referral payout wallet (?ref= link or signup referrer) — AMM swaps only.
  const referrer = useReferrerWallet();
  const mintPubkey = useMemo(() => {
    if (!isLiveTerminal) return null;
    try {
      return new PublicKey(launch.mint);
    } catch {
      return null;
    }
  }, [launch.mint]);
  const executable = trade.configured && mintPubkey !== null;
  const [submitting, setSubmitting] = useState(false);

  async function handleTrade() {
    if (!executable || !mintPubkey || submitting) return;
    // The ticket's amount is DOLLARS on BOTH sides (USD-first). The
    // on-chain leg is sized at the LIVE rate — no rate, no trade.
    const usd = Number(amount);
    if (!Number.isFinite(usd) || usd <= 0) return;
    if (solUsd == null) {
      console.error("[TokenTradingView] live SOL/USD unavailable — trade blocked");
      return;
    }
    const sol = usd / solUsd;
    if (!trade.ready) {
      try {
        await trade.connect();
      } catch (e) {
        console.error("[TokenTradingView] wallet connect failed:", e);
      }
      return;
    }
    setSubmitting(true);
    try {
      // useTokenTrade routes curve ↔ AMM by phase and owns the quote/min-out.
      const slippagePct = activePreset.slippagePct;
      if (side === "buy") {
        await trade.buy(sol, slippagePct, { referrer });
      } else {
        // SOL-worth → raw tokens at the active venue's spot (pool reserves for
        // a graduated token, curve virtual reserves otherwise).
        const tokensIn = await trade.tokensForSol(sol);
        if (tokensIn <= 0n) {
          console.error(
            "[TokenTradingView] no live market / amount too small for",
            launch.mint
          );
          return;
        }
        await trade.sell(tokensIn, slippagePct, { referrer });
      }
    } catch (e) {
      console.error(`[TokenTradingView] ${side} failed:`, e);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    // max-md:w-full — the body row stacks below md (see the shell above), so
    // the rail spans the column instead of holding a 280px track that left the
    // chart ~95px at 375. max-md: rather than `w-full md:w-[280px]` so the
    // @[1000px]/@[1300px] container tiers keep winning unchanged at >=md.
    <div className="flex w-[280px] shrink-0 flex-col overflow-y-auto bg-ink-900 max-md:w-full @[1000px]:w-[300px] @[1300px]:w-[320px]">
      {/* Trade profiles + tools */}
      <div className="flex items-center justify-between border-b border-ink-800 px-3 py-2">
        <div className="flex items-center gap-1">
          {PRESET_IDS.map((p) => {
            const pr = presetsState.presets[p];
            return (
              <Tip
                key={p}
                label={`Preset ${p}`}
                desc={`$${pr.amountUsd} · ${pr.slippagePct}% slippage${
                  pr.sniper ? " · Sniper" : ""
                }`}
              >
                <button
                  type="button"
                  onClick={() => {
                    // Clicking a preset only selects it; the settings wheel
                    // is the only thing that opens the editor.
                    setActivePreset(p);
                    setSettingsEditId(p);
                  }}
                  aria-pressed={active === p}
                  className={cn(
                    "inline-flex h-7 min-w-[28px] items-center justify-center rounded-md px-2 text-[11px] font-bold transition",
                    active === p
                      ? "bg-green-500/15 text-green-300 ring-1 ring-inset ring-green-400/40"
                      : "text-ink-400 hover:bg-white/[0.05] hover:text-white"
                  )}
                >
                  {p}
                </button>
              </Tip>
            );
          })}
          {/* Sniper crosshair — toggles Sniper Mode on the active preset. */}
          <Tip
            label="Sniper Mode"
            desc="Aggressive execution for the active preset: higher priority fee + builder tip, routed across Jito & bloXroute."
          >
            <button
              type="button"
              onClick={() => toggleSniper()}
              aria-label="Toggle Sniper Mode"
              aria-pressed={activePreset.sniper}
              className={cn(
                "ml-1 inline-flex h-7 w-7 items-center justify-center rounded-md transition active:scale-90",
                activePreset.sniper
                  ? "text-green-400"
                  : "text-ink-500 hover:text-green-300"
              )}
            >
              <Crosshair
                size={16}
                strokeWidth={2.5}
                style={
                  activePreset.sniper
                    ? { filter: "drop-shadow(0 0 6px rgba(74,222,128,0.75))" }
                    : undefined
                }
              />
            </button>
          </Tip>
        </div>
        <TradeSettingsMenu
          open={settingsOpen}
          onOpenChange={setSettingsOpen}
          editId={settingsEditId}
          onEditId={setSettingsEditId}
        />
      </div>

      {/* Wallet — the REAL Privy embedded-wallet SOL balance. A static row
          now (the old chevron implied a wallet switcher that never
          existed; there's only the one embedded wallet). */}
      <div
        title="Connected wallet (Privy)"
        className="flex items-center justify-between border-b border-ink-800 px-3 py-2.5 text-left"
      >
        <span className="flex items-center gap-1.5 text-[12px] font-bold text-ink-200">
          <Wallet size={13} className="text-green-400" />
          Main Wallet
        </span>
        <span className="flex items-center gap-1 text-[12px] font-bold tabular-nums text-white">
          {walletUsdLabel}
        </span>
      </div>

      {/* Buy / Sell */}
      <div className="space-y-2.5 p-3">
        <div className="flex items-center gap-1.5">
          <div className="grid flex-1 grid-cols-2 gap-1 rounded-lg bg-ink-950 p-0.5">
            <button
              type="button"
              onClick={() => setSide("buy")}
              title="Buy this token"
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
              title="Sell this token"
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
        </div>

        {/* Total — the big SOL amount is the hero of the box (large + heavy,
            a semi-grayed "0" when empty), with a small, secondary "TOTAL"
            label tucked into the bottom-left corner. Box height unchanged. */}
        <div className="relative flex h-20 flex-col justify-center rounded-lg border border-ink-700 bg-ink-950 px-3">
          <div className="flex items-baseline gap-1.5">
            <input
              inputMode="decimal"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="0"
              aria-label="Amount in USD"
              className="min-w-0 flex-1 bg-transparent text-right text-[44px] font-black leading-none tracking-tight tabular-nums text-white placeholder:text-ink-600 focus:outline-none"
            />
            <span className="shrink-0 text-[13px] font-extrabold uppercase tracking-wide text-ink-400">
              USD
            </span>
          </div>
          <span className="pointer-events-none absolute bottom-1.5 left-3 text-[10px] font-bold uppercase tracking-wide text-ink-500">
            Total
          </span>
        </div>

        {/* Presets */}
        <div className="grid grid-cols-4 gap-1.5">
          {presets.map((p) => (
            <button
              key={p}
              type="button"
              onClick={() => setAmount(String(p))}
              title={`Set amount to $${p}`}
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

        {/* Instant Buy — default-on quick-buy mode (distinct from the
            advanced Sniper Mode, which lives in the settings wheel). */}
        <button
          type="button"
          onClick={() => setInstantBuy(!presetsState.instantBuy)}
          aria-pressed={presetsState.instantBuy}
          title="One-tap buying at the active preset amount. Sniper Mode (advanced fast execution) is in the settings wheel."
          className="flex w-full items-center justify-between rounded-lg border border-ink-700 bg-ink-950 px-3 py-2 text-[12px] font-bold text-ink-200 transition hover:border-white/20"
        >
          <span className="inline-flex items-center gap-1.5">
            <Zap
              size={13}
              className={presetsState.instantBuy ? "text-green-400" : "text-ink-500"}
              fill={presetsState.instantBuy ? "currentColor" : "none"}
            />
            Instant Buy
          </span>
          <span
            className={cn(
              "relative h-4 w-7 rounded-full transition",
              presetsState.instantBuy ? "bg-green-500" : "bg-ink-700"
            )}
          >
            <span
              className={cn(
                "absolute top-0.5 h-3 w-3 rounded-full bg-white transition-all",
                presetsState.instantBuy ? "left-3.5" : "left-0.5"
              )}
            />
          </span>
        </button>

        {/* Exit strategy / gas (display-only) */}
        <div className="flex items-center justify-between rounded-lg border border-ink-800 bg-ink-950 px-3 py-2 text-[11px] text-ink-400">
          <span className="flex items-center gap-1.5">
            <Settings2 size={12} /> Exit Strategy
          </span>
          <span className="text-ink-500">Off</span>
        </div>
        <div className="flex items-center justify-between px-1 text-[11px] text-ink-400">
          <span>Gas</span>
          {activePreset.sniper ? (
            <span className="inline-flex items-center gap-1 font-bold text-green-400">
              <Crosshair size={11} /> Sniper mode active
            </span>
          ) : (
            <span className="tabular-nums text-ink-300">
              {solUsd != null
                ? `$${(activePreset.priorityFeeSol * solUsd).toFixed(2)}`
                : "—"}{" "}
              · {activePreset.slippagePct}% slip
            </span>
          )}
        </div>

        {/* Big CTA — executes the real on-chain swap for DB-backed launches
            once the program is configured; mock entries keep the no-op
            ticket. Disabled (attribute only — the button has no distinct
            disabled styling) while a send is in flight. */}
        <button
          type="button"
          onClick={handleTrade}
          disabled={submitting}
          title={`${side === "buy" ? "Buy" : "Sell"} ${launch.ticker}${
            activePreset.sniper ? " · Sniper execution" : ""
          }`}
          className={cn(
            "inline-flex h-12 w-full items-center justify-center gap-2 rounded-xl text-[14px] font-extrabold tracking-wide transition-all active:scale-[0.98]",
            side === "buy"
              ? "bg-green-500 text-black hover:bg-green-400"
              : "bg-rose-500 text-white hover:bg-rose-400"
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
            className="flex flex-col items-center gap-0.5 bg-ink-900 py-2"
          >
            <span className="text-[9px] font-bold uppercase text-ink-500">
              {t.label}
            </span>
            <span
              className={cn(
                "text-[12px] font-bold tabular-nums",
                t.value == null
                  ? "text-ink-500"
                  : t.value >= 0
                    ? "text-green-400"
                    : "text-rose-400"
              )}
            >
              {t.value == null ? "—" : pct(t.value)}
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
        {/* An unindexed entry (a real launch with no indexer behind it,
            terminalEntryFromLaunch with the demo switch off) has no measured
            holder / risk figures — those cells read "—" instead of a 0, and
            the dev-holding / LP-burn / authority checks read "—" rather than
            a green verdict no read stands behind. */}
        <div className="grid grid-cols-3 gap-1.5">
          <SecurityCell
            label="Top 10 H."
            value={unmeasured ? "—" : `${entry.top10Pct.toFixed(1)}%`}
            tone={unmeasured ? undefined : entry.top10Pct > 30 ? "amber" : "green"}
            icon={<Users size={10} />}
          />
          <SecurityCell
            label="Dev Holding"
            value={unmeasured ? "—" : entry.devMigrated ? "0%" : "—"}
            tone={unmeasured ? undefined : "green"}
          />
          <SecurityCell
            label="Snipers"
            value={unmeasured ? "—" : `${entry.snipers}`}
            tone={unmeasured ? undefined : entry.snipers > 10 ? "amber" : "green"}
          />
          <SecurityCell
            label="Insiders H."
            value={unmeasured ? "—" : `${entry.insiderPct.toFixed(1)}%`}
            tone={unmeasured ? undefined : entry.insiderPct > 20 ? "rose" : "green"}
          />
          <SecurityCell
            label="Bundles H."
            value={unmeasured ? "—" : `${entry.bundlePct.toFixed(0)}%`}
            tone={unmeasured ? undefined : entry.bundlePct > 10 ? "amber" : "green"}
          />
          <SecurityCell
            label="Burned Liq."
            value={unmeasured ? "—" : "100%"}
            tone={unmeasured ? undefined : "green"}
          />
          <SecurityCell
            label="Pro Traders"
            value={unmeasured ? "—" : `${entry.proHolders}`}
          />
          <SecurityCell
            label="Mint Auth."
            value={unmeasured ? "—" : "No"}
            tone={unmeasured ? undefined : "green"}
          />
          <SecurityCell
            label="Freeze Auth."
            value={unmeasured ? "—" : "No"}
            tone={unmeasured ? undefined : "green"}
          />
        </div>

        {/* Addresses */}
        <div className="mt-3 space-y-1.5">
          <AddressRow
            label="CA"
            value={launch.mint}
            href={terminalLinks.solscanToken(launch.mint)}
          />
          {/* No dev wallet known (an unindexed launch with no creator
              wallet) → no row, rather than a Solscan link to nothing. */}
          {entry.devWalletAddress && (
            <AddressRow
              label="DA"
              value={entry.devWalletAddress}
              href={terminalLinks.solscanAccount(entry.devWalletAddress)}
            />
          )}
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

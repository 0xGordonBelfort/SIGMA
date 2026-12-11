"use client";

// ModalRightColumn — the LaunchDetailModal's companion side
// panel. Dynamic content based on the active viewMode.
//
// Layouts per viewMode:
//   • "trading":
//       Two rounded-3xl green-ringed bubbles:
//         [ Chat 60% ]
//         [ Swap 40% ]
//   • "video" / "voice":
//       Chart (top) → Swap (middle) → Chat (bottom) stack — the
//       EXACT shape the SharedLaunchRightRail on the main Sigma
//       Creator token page uses: bonding-curve row above the
//       chart, ATH bar below it, then the SimpleSwapPanel and
//       TokenChatHoldersPanel. Voice Chat and Full Video share
//       this rail so the right column reads identical to the
//       main page (and stays identical when the user flips
//       between modes — only the modal's center area changes).

import {
  Suspense,
  lazy,
  memo,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { ChevronDown, Wallet } from "lucide-react";
import { cn } from "@/lib/utils";
import { useDemoMode } from "@/components/beta/DemoModeContext";
import { tokenChatRoomKey, useRoomThread } from "@/lib/chat/useRoomThread";
import { flashItemToast } from "./standardItemActions";
import { NoWalletError, TxError } from "@/lib/solana/useSigma";
import { useTokenTrade } from "@/lib/solana/useTokenTrade";
import { getActivePreset } from "@/lib/launchpad/tradePresets";
import { useSolUsd } from "@/lib/launchpad/useSolUsd";
import type { ChartRange } from "@/lib/launchpad/useTokenChart";
// Lazy-load the chart to keep the heavy TradingView lightweight-
// charts bundle out of the initial modal mount. Trading View mode
// renders the chart in the main center area (already lazy via its
// own chunk); the right-column rails in Full Video + Voice Chat
// mount it through this lazy wrapper so the mode switch doesn't
// stall the main thread while the chart bundle parses.
const LaunchCandleChart = lazy(() =>
  import("./LaunchCandleChart").then((m) => ({
    default: m.LaunchCandleChart,
  }))
);

const CHART_FALLBACK = (
  <div
    className="w-full rounded-xl border border-ink-700 bg-ink-950 animate-pulse"
    style={{ height: 200 }}
    aria-label="Loading chart"
  />
);
import { SimpleSwapPanel } from "./SimpleSwapPanel";
import { TokenChatHoldersPanel } from "./TokenChatHoldersPanel";
import { TokenGraphic } from "./TokenGraphic";
import {
  BondingCurveRow,
  AthBar,
  ChartTimeframeCycle,
} from "./SharedLaunchRightRail";
import { DataViewDropdown, RecentTradesBody } from "./TradingDataPanel";
import { HoldersList } from "./HoldersList";
import { TrendingTokensList } from "./TokenChatHoldersPanel";
import { CalloutsList } from "./CalloutsList";
import {
  LiveChatBody,
  pravatarFor,
} from "@/components/prediction-markets/MarketChatNewsPanel";
import { MarketEngagementRow } from "@/components/prediction-markets/MarketEngagementRow";
import { launchToPredictionShape } from "@/lib/launchpad/launchToPredictionShape";
import type { StageRole } from "@/components/stream/MobileLiveLayout";
import type { FakeSigmaLaunch } from "./fakeLaunches";

/** Swap-bubble mode in the live Trading modal's right column.
 *  Flips between the standard buy/sell flow and a presale
 *  Contribute body. Predictions get their own dedicated bet modal
 *  (opened from the prediction card itself), so they don't live in
 *  the swap surface anymore. */
export type ModalSwapMode = "trade" | "presale";

/** Identity passed up when the host invites a Live Chat author onto the
 *  stage. */
export interface StageInvitee {
  userId: string;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
}

export type ModalRightColumnViewMode = "trading" | "video" | "voice";

interface ModalRightColumnProps {
  launch: FakeSigmaLaunch;
  viewMode: ModalRightColumnViewMode;
  /** Token the SWAP trades. Defaults to `launch`; the live Trading
   *  View points it at whatever token is selected in the DEX drawer
   *  ("Trade"), so the right rail is one live swap that follows the
   *  selection. The chart + chat stay on the modal's own launch. */
  swapLaunch?: FakeSigmaLaunch;
  /** When true (the swap is showing a DEX-selected token), the swap
   *  renders in the brighter "active" green. */
  swapHighlight?: boolean;
  /** Host action — invite a Live Chat author onto the stage as a
   *  speaker or co-host. Wired into the Live Chat rows' ⋯ menu. */
  onInviteToStage?: (invitee: StageInvitee, role: StageRole) => void;
  /** Active mode for the swap bubble. Trade (default) renders the
   *  standard Buy/Sell SimpleSwapPanel; Presale renders the blue
   *  Contribute body. */
  swapMode?: ModalSwapMode;
  onSwapModeChange?: (m: ModalSwapMode) => void;
}

// Shared chrome for the Trading View bubble family: rounded-3xl
// + green-ringed shadow. Extracted once so it isn't duplicated.
// Full Video + Voice Chat intentionally do NOT use this — they
// mirror the SharedLaunchRightRail's `rounded-2xl border-ink-700
// bg-ink-900/60` chrome instead so the modal's right column reads
// like the main Sigma Creator token page rail.
const MODAL_BUBBLE_STYLE: React.CSSProperties = {
  transform: "translateZ(0)",
  contain: "layout style paint",
  isolation: "isolate",
  boxShadow:
    "0 24px 60px rgba(0, 0, 0, 0.7), 0 0 0 1px rgba(74, 222, 128, 0.15)",
};

function ModalBubble({
  className,
  children,
}: {
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div
      className={cn(
        "rounded-3xl border border-ink-600 bg-ink-800 overflow-hidden",
        className
      )}
      style={MODAL_BUBBLE_STYLE}
    >
      {children}
    </div>
  );
}

export function ModalRightColumn({
  launch,
  viewMode,
  swapLaunch,
  swapHighlight,
  onInviteToStage,
  swapMode = "trade",
  onSwapModeChange,
}: ModalRightColumnProps) {
  // The token the swap trades — follows the DEX selection when set.
  const swapTarget = swapLaunch ?? launch;
  if (viewMode === "voice") {
    // Voice Chat — bespoke 3-box right column:
    //   • Top    — DATA box with dropdown (Recent Trades / Holders /
    //              Trending / Recent Calls). User-selected view
    //              renders below the dropdown in the same box.
    //   • Middle — Chart.
    //   • Bottom — Swap.
    // The Live Chat lives in the modal's NEW LEFT column in voice
    // mode (see ModalLeftColumn), so the right column here trades
    // chat for the data box.
    return (
      <ModalRightColumnVoiceRail
        launch={launch}
        swapTarget={swapTarget}
        swapHighlight={swapHighlight}
      />
    );
  }
  if (viewMode === "video") {
    // Full Video — same SharedLaunchRightRail shape the main Sigma
    // Creator page uses: Chart (with overlaid timeframe pill) → Swap
    // → Chat. Chrome matches the page rail exactly so flipping
    // between the page and the Full Video modal feels continuous.
    return (
      <ModalRightColumnRail
        launch={launch}
        swapTarget={swapTarget}
        swapHighlight={swapHighlight}
        onInviteToStage={onInviteToStage}
      />
    );
  }

  // Default: Trading View — Chat 60% + Swap 40% using the modal's
  // rounded-3xl green-ringed bubble chrome.
  return (
    <div
      className="hidden lg:flex relative shrink-0 flex-col gap-3"
      style={{ width: 320, height: "min(920px, 96vh)" }}
      aria-label="Live chat and swap"
    >
      {/* Chat — top 60%. flex-[3] paired with the swap's
          flex-[2] divides the gap-adjusted height in a 3:2
          ratio (= 60% / 40%) so the gap between bubbles
          doesn't push either out of view. Body is the SHARED
          LiveChatBubble — same dropdown (Live Chat / Fast Chat /
          Calls) the Voice Chat left column uses, so the chat
          surface is consistent across modes. */}
      <ModalBubble className="flex-[3] min-h-0 flex flex-col">
        <LiveChatBubble launch={launch} />
      </ModalBubble>
      {/* Swap — bottom 40%. Body switches between the default
          buy/sell flow and the blue Presale Contribute body, both
          driven by which card the user picked in the bottom drawer.
          Predictions don't live here — they open their own
          dedicated bet modal from the card itself. */}
      <ModalBubble className="flex-[2] min-h-0 overflow-y-auto">
        {swapMode === "presale" ? (
          <PresaleContributeBody launch={swapTarget} />
        ) : (
          <SimpleSwapPanel launch={swapTarget} highlight={swapHighlight} />
        )}
      </ModalBubble>
    </div>
  );
}

/** Chart → Swap → Chat rail used by the modal in Full Video AND
 *  Voice Chat modes. Mirrors SharedLaunchRightRail's pinned-launch
 *  shape so the modal and the main Sigma page share one rail
 *  language. Owns its own chart timeframe so the cycle pill works
 *  inside the modal context. */
function ModalRightColumnRail({
  launch,
  swapTarget,
  swapHighlight,
  onInviteToStage,
}: {
  launch: FakeSigmaLaunch;
  swapTarget: FakeSigmaLaunch;
  swapHighlight?: boolean;
  onInviteToStage?: (invitee: StageInvitee, role: StageRole) => void;
}) {
  // Per-rail timeframe — the overlaid pill on the chart cycles
  // through it. Default matches SharedLaunchRightRail's "24h".
  const [railRange, setRailRange] = useState<ChartRange>("24h");
  const isPresale = launch.kind === "max" && launch.phase === "presale";
  return (
    <div
      className="hidden lg:flex relative shrink-0 flex-col gap-3"
      style={{ width: 320, height: "min(920px, 96vh)" }}
      aria-label="Chart, swap, and chat"
    >
      {/* CHART REGION — bonding curve · chart · ATH bar. Same
          ordering + chrome SharedLaunchRightRail uses. Live tokens
          get the bonding/ATH rows; presales show just the chart. */}
      <div className="shrink-0 space-y-2">
        {!isPresale && <BondingCurveRow launch={launch} />}
        <div className="relative">
          <Suspense fallback={CHART_FALLBACK}>
            <LaunchCandleChart
              mint={launch.mint}
              height={200}
              range={railRange}
              onRangeChange={setRailRange}
            />
          </Suspense>
          <ChartTimeframeCycle
            value={railRange}
            onChange={setRailRange}
            className="absolute top-2 left-2 z-10"
          />
        </div>
        {!isPresale && <AthBar launch={launch} />}
      </div>

      {/* SWAP — middle. Same compact SimpleSwapPanel the main page
          rail uses. Follows the DEX selection via `swapTarget`. */}
      <div className="shrink-0 rounded-2xl border border-ink-700 bg-ink-900/60 backdrop-blur-sm overflow-hidden">
        <SimpleSwapPanel
          launch={swapTarget}
          compact
          highlight={swapHighlight}
        />
      </div>

      {/* CHAT — bottom. flex-1 absorbs the remaining vertical
          space so the chart + swap above get their natural
          heights. Same TokenChatHoldersPanel the main page rail
          uses, with the Callouts second tab for parity. */}
      <div className="flex-1 min-h-0 rounded-2xl border border-ink-700 bg-ink-900/60 backdrop-blur-sm overflow-hidden flex flex-col">
        <TokenChatHoldersPanel
          launch={launch}
          secondTab="calls"
          onInviteToStage={onInviteToStage}
        />
      </div>
    </div>
  );
}

/** Voice Chat right column — 3 stacked boxes:
 *    • DATA — dropdown-controlled view (Recent Trades · Holders ·
 *             Trending · Recent Calls). Sits at the top, flex-1 so
 *             the dataset fills whatever vertical room the chart +
 *             swap below don't claim.
 *    • CHART — middle box with overlaid timeframe pill, sized to a
 *             fixed `height: 200` so the swap below always has its
 *             natural height.
 *    • SWAP — bottom box, compact SimpleSwapPanel.
 *  The DATA box owns the dropdown; the chart in the middle is the
 *  modal's per-launch chart (NOT cross-linked to the data view) so
 *  this rail mirrors what the user is testing: a stacked data /
 *  chart / swap surface in voice mode. */
type VoiceDataView = "trades" | "holders" | "trending" | "calls";

const VOICE_DATA_OPTIONS: Array<{ id: VoiceDataView; label: string }> = [
  { id: "trades", label: "Recent Trades" },
  { id: "holders", label: "Holders" },
  { id: "trending", label: "Trending" },
  { id: "calls", label: "Recent Calls" },
];

function ModalRightColumnVoiceRail({
  launch,
  swapTarget,
  swapHighlight,
}: {
  launch: FakeSigmaLaunch;
  swapTarget: FakeSigmaLaunch;
  swapHighlight?: boolean;
}) {
  const [dataView, setDataView] = useState<VoiceDataView>("trades");
  const [railRange, setRailRange] = useState<ChartRange>("24h");

  return (
    <div
      className="hidden lg:flex relative shrink-0 flex-col gap-3"
      style={{ width: 320, height: "min(920px, 96vh)" }}
      aria-label="Data, chart, and swap"
    >
      {/* DATA BUBBLE — top. Mirrors the Live Chat bubble's chrome
          exactly: rounded-2xl + ink border + backdrop-blur, plus a
          header row separated from the body by a border-b. The
          header carries the DataViewDropdown (which view is on)
          and acts as the bubble's "title bar," same role the chat-
          style dropdown plays in the left column. flex-1 absorbs
          leftover vertical space so the chart + swap below stay at
          their natural heights. */}
      <div className="flex-1 min-h-0 rounded-2xl border border-ink-700 bg-ink-900/60 backdrop-blur-sm overflow-hidden flex flex-col">
        <div className="shrink-0 flex items-center justify-between gap-2 px-3 py-2 border-b border-ink-700/60">
          <DataViewDropdown
            options={VOICE_DATA_OPTIONS}
            value={dataView}
            onChange={setDataView}
          />
        </div>
        <div className="flex-1 min-h-0 overflow-hidden">
          {dataView === "trades" ? (
            <RecentTradesBody launch={launch} />
          ) : dataView === "holders" ? (
            <HoldersList launch={launch} />
          ) : dataView === "trending" ? (
            <TrendingTokensList />
          ) : (
            <CalloutsList launch={launch} />
          )}
        </div>
      </div>

      {/* CHART BUBBLE — middle. Same chat-bubble chrome (rounded-2xl
          + ink border + backdrop-blur). Header row carries the
          "Chart" label on the left and the ChartTimeframeCycle pill
          on the right — lifted OUT of the overlay so the
          affordance is part of the bubble's chrome, not floating on
          top of candles. Body is the actual chart, padded so the
          candles don't kiss the bubble edges. */}
      <div className="shrink-0 rounded-2xl border border-ink-700 bg-ink-900/60 backdrop-blur-sm overflow-hidden flex flex-col">
        <div className="shrink-0 flex items-center justify-between gap-2 px-3 py-2 border-b border-ink-700/60">
          <span className="text-[11px] font-extrabold uppercase tracking-widest text-ink-300">
            Chart
          </span>
          <ChartTimeframeCycle
            value={railRange}
            onChange={setRailRange}
          />
        </div>
        <div className="shrink-0 px-2 pt-2 pb-1">
          <Suspense fallback={CHART_FALLBACK}>
            <LaunchCandleChart
              mint={launch.mint}
              height={200}
              range={railRange}
              onRangeChange={setRailRange}
            />
          </Suspense>
        </div>
      </div>

      {/* SWAP BUBBLE — bottom. Same chat-bubble chrome. Header
          row carries the "Swap" label; the body holds the compact
          SimpleSwapPanel. Header gives the bubble a visual anchor
          so it reads as a card, not just a floating swap surface. */}
      <div className="shrink-0 rounded-2xl border border-ink-700 bg-ink-900/60 backdrop-blur-sm overflow-hidden flex flex-col">
        <div className="shrink-0 flex items-center justify-between gap-2 px-3 py-2 border-b border-ink-700/60">
          <span className="text-[11px] font-extrabold uppercase tracking-widest text-ink-300">
            Swap
          </span>
        </div>
        <SimpleSwapPanel
          launch={swapTarget}
          compact
          highlight={swapHighlight}
        />
      </div>
    </div>
  );
}

/** Voice Chat LEFT column — full-height Live Chat panel.
 *
 *  Chrome: rounded-2xl ink-bordered backdrop-blur card matching the
 *  right-column boxes. Width 320px matches the right column for
 *  symmetry around the voice center.
 *
 *  Content: NO tabs (Calls now lives in the right column's data-
 *  view dropdown). The header carries a chat-STYLE dropdown that
 *  picks between two renderings of the same conversation:
 *    • "Live Chat" — the full LiveChatBody (avatars, replies,
 *      reactions, threaded UX). Standard live-room treatment.
 *    • "Fast Chat" — Kick-style one-line stream: just
 *      `@handle: text`, color-coded handles, no PFPs, denser
 *      vertical rhythm and a faster simulator so the chat
 *      visibly scrolls. Built for high-velocity rooms where the
 *      full LiveChatBody feels too slow.
 *
 *  Engagement footer (Like / Repost / Comment counts) stays pinned
 *  to the bottom across both styles so the column has a consistent
 *  metric strip regardless of which chat treatment is active. */
export function ModalLeftColumn({
  launch,
  widened = false,
}: {
  launch: FakeSigmaLaunch;
  /** The frame's Expand Modal state — 676px instead of 520, so this
   *  column needs ~156px more viewport before it fits beside the trio. */
  widened?: boolean;
}) {
  return (
    <div
      // min-[1250px], not lg: in Voice Chat mode this column joins a
      // 320+520+320 shrink-0 trio (~1216px min with gaps) — at lg widths
      // the three clipped both edges. With the widened (676px) frame the
      // trio needs ~1372px, hence the higher tier. Chat stays reachable
      // below either tier via the room's own drawer.
      className={
        widened
          ? "hidden min-[1410px]:flex relative shrink-0 flex-col"
          : "hidden min-[1250px]:flex relative shrink-0 flex-col"
      }
      style={{ width: 320, height: "min(920px, 96vh)" }}
      aria-label="Live chat"
    >
      <div className="flex-1 min-h-0 rounded-2xl border border-ink-700 bg-ink-900/60 backdrop-blur-sm overflow-hidden flex flex-col">
        <LiveChatBubble launch={launch} />
      </div>
    </div>
  );
}

/** Shared chat bubble used by BOTH the Voice Chat left column AND
 *  the Trading View right column's top bubble. Owns the chat-style
 *  state + the dropdown header + the per-style body + the
 *  engagement footer. Outer chrome (rounded corners, border, bg)
 *  is supplied by the parent's wrapper. */
function LiveChatBubble({ launch }: { launch: FakeSigmaLaunch }) {
  const [style, setStyle] = useState<ChatStyle>("standard");
  const market = useMemo(() => launchToPredictionShape(launch), [launch]);
  return (
    <>
      {/* Header — full-width dropdown. The active view's name
          (Live Chat / Fast Chat / Calls) reads as the bubble's
          TITLE on the left; a single chevron on the right opens
          the picker. No pill toggle or live-pulse — the chevron
          alone signals "switch view." */}
      <ChatStyleDropdown value={style} onChange={setStyle} />

      {/* Body — switches between the three chat views. Standard
          and Fast share the same per-mint conversation adapter so
          the modal stays self-consistent (same data, different
          rendering). Calls swaps in the CalloutsList — same
          component the right column's "Recent Calls" data view
          uses, so the in-modal call feed is byte-identical. */}
      <div className="flex-1 min-h-0 flex flex-col">
        {style === "standard" ? (
          <LiveChatBody
            market={market}
            hideEngagement
            // The token's REAL chat room (D10) — shared with Fast Chat below.
            roomKey={tokenChatRoomKey(launch.mint, launch.kind === "max")}
          />
        ) : style === "fast" ? (
          <KickStyleChatBody
            launchMint={launch.mint}
            hostUsername={launch.creator}
            hostAvatarUrl={
              launch.mockHost?.avatarUrl ?? launch.imageUrl ?? null
            }
          />
        ) : (
          <CalloutsList launch={launch} />
        )}
      </div>

      {/* Engagement footer — pinned across all three views, same
          metric strip the standard TokenChatHoldersPanel footer
          uses. Kept here so it doesn't reset when the user flips
          chat views. */}
      <div className="shrink-0 border-t border-ink-800 bg-ink-950/80 px-4 py-3">
        <MarketEngagementRow market={market} hideReply />
      </div>
    </>
  );
}

/* ── Chat style dropdown ──────────────────────────────────────── */

type ChatStyle = "standard" | "fast" | "calls";

const CHAT_STYLE_OPTIONS: Array<{ id: ChatStyle; label: string }> = [
  { id: "standard", label: "Live Chat" },
  { id: "fast", label: "Fast Chat" },
  { id: "calls", label: "Calls" },
];

function ChatStyleDropdown({
  value,
  onChange,
}: {
  value: ChatStyle;
  onChange: (next: ChatStyle) => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    function onDocPointer(e: PointerEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("pointerdown", onDocPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDocPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);
  const activeLabel =
    CHAT_STYLE_OPTIONS.find((o) => o.id === value)?.label ??
    CHAT_STYLE_OPTIONS[0].label;
  return (
    // Bubble header — "Live Chat" title on the left, Live pulse +
    // small circular dropdown trigger on the right. Same chip
    // family the modal's other top-right cluster uses (h-7 round
    // chrome on bg-black/65 with border-white/15) so this header
    // reads as part of the same control language. Click the
    // chevron chip to open the picker.
    <div className="shrink-0 flex items-center justify-between gap-2 px-3 py-2 border-b border-ink-700/60">
      <span className="text-[12px] font-extrabold uppercase tracking-wider text-white">
        Live Chat
      </span>
      <div className="flex items-center gap-2">
        <span className="inline-flex items-center gap-1 text-[9px] uppercase font-extrabold tracking-wider text-ink-300">
          <span className="relative flex h-1.5 w-1.5">
            <span className="absolute inline-flex h-full w-full rounded-full bg-rose-400 opacity-75 animate-ping" />
            <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-rose-400" />
          </span>
          Live
        </span>
        <div ref={ref} className="relative">
          <button
            type="button"
            onClick={() => setOpen((o) => !o)}
            aria-haspopup="listbox"
            aria-expanded={open}
            aria-label={`Chat view — ${activeLabel}`}
            title={`Chat view: ${activeLabel}`}
            className={cn(
              "h-7 w-7 rounded-full inline-flex items-center justify-center bg-black/65 backdrop-blur border border-white/15 text-white/85 hover:bg-black/85 hover:text-white transition",
              open && "bg-black/85 text-white"
            )}
          >
            <ChevronDown
              size={12}
              className={cn(
                "transition-transform",
                open && "rotate-180"
              )}
            />
          </button>
          {open && (
            <div
              role="listbox"
              aria-label="Chat view"
              className="absolute right-0 top-full mt-1.5 z-30 p-1 rounded-xl bg-black/95 backdrop-blur-md border border-ink-700 shadow-xl shadow-black/60 min-w-[160px]"
            >
              {CHAT_STYLE_OPTIONS.map((opt) => {
                const selected = opt.id === value;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    role="option"
                    aria-selected={selected}
                    onClick={() => {
                      onChange(opt.id);
                      setOpen(false);
                    }}
                    className={cn(
                      "w-full text-left px-2.5 h-8 rounded-lg text-[11px] font-extrabold uppercase tracking-wider transition",
                      selected
                        ? "bg-green-500/20 text-green-200"
                        : "text-ink-300 hover:text-white hover:bg-ink-800"
                    )}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/* ── Kick-style fast chat ─────────────────────────────────────── */

/** Kick-style handle palette:
 *    • REGULAR users get a deterministic per-handle pick from a
 *      MUTED multi-color set — same idea Kick / Twitch use to
 *      let viewers tell speakers apart at a glance without any
 *      single handle dominating the eye. All colors live in the
 *      same lightness band (~70%) and the same low-saturation
 *      band so the stream stays calm; no neon, no hot.
 *    • SPECIAL users (host + team / co-hosts / verified) bypass
 *      the palette and render in Sigma green so the eye snaps
 *      to them in a fast scroll.
 *  The user's own messages ("you") render in pure white. */
const KICK_HANDLE_REGULAR_PALETTE = [
  "#a3b0c8", // cool gray-blue
  "#b8a99a", // warm sand
  "#9fb89e", // sage
  "#c5a3b3", // dusty rose
  "#a8b1d2", // muted lavender
  "#c8b495", // muted gold
  "#9eb3b8", // muted teal
  "#b59f8a", // warm taupe
] as const;
const KICK_HANDLE_SPECIAL = "#86efac"; // Sigma green
const KICK_HANDLE_YOU = "#ffffff"; // pure white

/** Usernames marked as "special" regardless of host. Includes the
 *  co-hosts + speakers from the voice roster so the Fast Chat
 *  highlights the same people the speaker grid highlights — one
 *  consistent visual signal across the modal. */
const KICK_SPECIAL_USERNAMES = new Set<string>([
  "alphavega",   // co-host
  "degenpriest", // co-host
  "chartwitch",  // speaker
  "mevmoth",     // speaker
  "lurkerlord",  // speaker
]);

const KICK_USERNAMES = [
  "nightshade",
  "stormrider",
  "calypsa",
  "voltage",
  "junipr",
  "rookwave",
  "marina_q",
  "ToastGato",
  "Reflecting-Gravity",
  "candleeater",
  "wagmiwizard",
  "alphagator",
  "scamspotter",
  "memeworm",
  "lurkerlord",
];

const KICK_MESSAGES = [
  "LFG",
  "send it",
  "this is the one",
  "buying the dip",
  "MC pumping",
  "+10% in 5 minutes wtf",
  "host is so right",
  "delete this",
  "scam",
  "early early early",
  "$500 in",
  "wen moon",
  "fud is loud, smart money quiet",
  "bonding curve almost full",
  "diamond hands only",
  "this server is cooking",
  "imagine selling",
  "love the alpha",
  "chart looks bullish af",
  "1m mc next",
  "🚀🚀🚀",
  "GM",
  "best room of the day",
  "let's gooo",
  "tipping the host",
  "calls are landing",
];

interface KickMessage {
  id: string;
  username: string;
  text: string;
  /** Pre-computed @handle color and PFP URL so the row renderer
   *  doesn't recompute (or allocate fresh URL strings) on every
   *  re-render. Set once at seed / simulator time. */
  color: string;
  /** null → the row draws its monogram tile (no stock face stands in for
   *  a person outside demo). */
  avatarUrl: string | null;
}

function hashUsername(u: string): number {
  let h = 0;
  for (let i = 0; i < u.length; i++) h = (h * 31 + u.charCodeAt(i)) | 0;
  return Math.abs(h);
}

/** Pick the @handle color for a Fast Chat message — Kick-style rule:
 *    • "you" → pure white
 *    • host OR member of `KICK_SPECIAL_USERNAMES` → Sigma green
 *    • everyone else → deterministic per-handle pick from the
 *      MUTED multi-color regular palette. Same hash maps the same
 *      handle to the same color every render, so a viewer can
 *      track a specific person across the stream — same UX
 *      affordance Kick / Twitch chat give. */
function colorForUsername(
  username: string,
  hostUsername: string
): string {
  if (username === "you") return KICK_HANDLE_YOU;
  if (
    username === hostUsername ||
    KICK_SPECIAL_USERNAMES.has(username)
  ) {
    return KICK_HANDLE_SPECIAL;
  }
  return KICK_HANDLE_REGULAR_PALETTE[
    hashUsername(username) % KICK_HANDLE_REGULAR_PALETTE.length
  ];
}

/** Resolve the small square PFP source for a Fast Chat row.
 *  Host gets their real face; with the viewer's demo switch on everyone
 *  else (including "you") gets a deterministic pravatar so the avatar is
 *  stable per handle across renders. Otherwise null → the monogram tile. */
function avatarForFastChat(
  username: string,
  hostUsername: string,
  hostAvatarUrl: string | null,
  demo: boolean
): string | null {
  if (username === hostUsername && hostAvatarUrl) return hostAvatarUrl;
  return demo ? pravatarFor(username, 28) : null;
}

/** Memo'd single Fast Chat row. The KickStyleChatBody's simulator
 *  re-renders the body every ~2.2s, and React reconciles by key —
 *  but without memo, every row still walks JSX assembly for no DOM
 *  change. Memoizing by `message` reference (which is stable for
 *  unchanged rows) keeps the per-tick render bound to just the new
 *  row + (if backlog is at the cap) the one being trimmed off the
 *  top. */
const KickStyleRow = memo(function KickStyleRow({
  message,
}: {
  message: KickMessage;
}) {
  return (
    <div className="flex items-start gap-1.5 text-[12px] leading-tight break-words">
      {/* Rumble-style mini PFP — 14px rounded-square right before
          the @handle. Small enough to keep the chat fast and
          dense, large enough to give the line a visual anchor.
          `loading="lazy"` + explicit width/height keep the
          browser from blocking on all pravatar.cc fetches at once
          and pin layout before image load. */}
      {message.avatarUrl ? (
        /* eslint-disable-next-line @next/next/no-img-element */
        <img
          src={message.avatarUrl}
          alt=""
          aria-hidden
          loading="lazy"
          decoding="async"
          width={14}
          height={14}
          className="h-3.5 w-3.5 rounded-sm shrink-0 bg-ink-800 object-cover mt-px"
        />
      ) : (
        <span
          aria-hidden
          className="h-3.5 w-3.5 rounded-sm shrink-0 bg-ink-800 mt-px grid place-items-center text-[8px] font-extrabold uppercase text-ink-300"
        >
          {message.username.charAt(0)}
        </span>
      )}
      <span className="min-w-0">
        <span
          className="font-extrabold"
          style={{ color: message.color }}
        >
          @{message.username}
        </span>
        <span className="text-ink-200">: {message.text}</span>
      </span>
    </div>
  );
});

function KickStyleChatBody({
  launchMint,
  hostUsername,
  hostAvatarUrl,
}: {
  launchMint: string;
  /** The room's host — their @handle renders in Sigma green so
   *  the eye picks them out of the fast stream. */
  hostUsername: string;
  /** The host's real avatar — surfaces in the small Rumble-style
   *  PFP next to their @handle when they speak. Falls back to
   *  the launch image when mockHost has no avatar. */
  hostAvatarUrl: string | null;
}) {
  // Tightened tunables vs. the original recipe:
  //   • Initial seed 40 → 20 — half the rows on first paint, so
  //     voice mode mounts faster.
  //   • Simulator 1.4s → 2.2s — still feels alive, but throttles
  //     re-renders + new DOM rows.
  //   • Backlog cap 120 → 80 — tighter ceiling so the DOM never
  //     balloons over a long session.
  // Per-message `color` + `avatarUrl` are pre-computed at seed /
  // simulator time so the row render is pure JSX assembly with no
  // string allocation or hash work.
  const SEED_COUNT = 20;
  const SIMULATOR_MS = 2200;
  const BACKLOG_CAP = 80;
  const demo = useDemoMode();

  // Deterministic seed for the initial backlog so the chat doesn't
  // start empty when the user flips into Fast Chat — gives an
  // illusion of "I just walked into a busy room."
  const initial = useMemo<KickMessage[]>(() => {
    let seed = 0;
    for (let i = 0; i < launchMint.length; i++) {
      seed = (seed * 31 + launchMint.charCodeAt(i)) >>> 0;
    }
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 0x100000000;
    };
    // Pool includes the room host so they appear in the Fast Chat
    // stream alongside everyone else — picked up by the green
    // treatment via colorForUsername.
    // The seeded stream puts words in the REAL creator's mouth (the pool
    // literally includes hostUsername, and KICK_MESSAGES contains "scam",
    // "+10% in 5 minutes wtf"). That is a demo-only affordance: with the
    // viewer's demo switch off the room starts empty and only real messages
    // appear.
    if (!demo) return [];
    const pool = [hostUsername, ...KICK_USERNAMES];
    const out: KickMessage[] = [];
    for (let i = 0; i < SEED_COUNT; i++) {
      const username = pool[Math.floor(rand() * pool.length)];
      out.push({
        id: `seed-${launchMint}-${i}`,
        username,
        text: KICK_MESSAGES[Math.floor(rand() * KICK_MESSAGES.length)],
        color: colorForUsername(username, hostUsername),
        avatarUrl: avatarForFastChat(username, hostUsername, hostAvatarUrl, demo),
      });
    }
    return out;
  }, [launchMint, hostUsername, hostAvatarUrl, demo]);
  const [messages, setMessages] = useState<KickMessage[]>(initial);
  useEffect(() => {
    setMessages(initial);
  }, [initial]);

  // Throttled simulator — appends a new row every ~2.2s. Includes
  // the host in the rotation so the room's voice surfaces
  // periodically. Per-message color + avatar are pre-computed so
  // the row render stays a pure JSX assembly.
  useEffect(() => {
    // Same reason as the seed above: this interval invents messages under
    // real usernames (the host included). The viewer's demo switch only.
    if (!demo) return;
    const pool = [hostUsername, ...KICK_USERNAMES];
    const mintHash = hashUsername(launchMint);
    let i = 0;
    const id = window.setInterval(() => {
      setMessages((prev) => {
        const username = pool[(i + mintHash) % pool.length];
        const next: KickMessage = {
          id: `sim-${launchMint}-${Date.now()}-${i}`,
          username,
          text: KICK_MESSAGES[(i * 7) % KICK_MESSAGES.length],
          color: colorForUsername(username, hostUsername),
          avatarUrl: avatarForFastChat(username, hostUsername, hostAvatarUrl, demo),
        };
        i++;
        // Cap the backlog so the DOM doesn't grow unbounded over
        // long sessions — drop the oldest off the top.
        const trimmed =
          prev.length >= BACKLOG_CAP ? prev.slice(-BACKLOG_CAP + 1) : prev;
        return [...trimmed, next];
      });
    }, SIMULATOR_MS);
    return () => window.clearInterval(id);
  }, [launchMint, hostUsername, hostAvatarUrl, demo]);

  // ── The real room (D10, founder 2026-12-11) ─────────────────────────
  // The composer appended "you" to local state and nothing else
  // (sweep-dead-clicks-06). With the viewer's demo switch off this is now
  // the token's REAL chat — the same room the dock ticket and /c/[mint] use
  // (tokenChatRoomKey), shared with this modal's Live Chat view — and a send
  // is a real post; a refusal (join first, gated, chat off) says so.
  const serverMode = !demo;
  const thread = useRoomThread(serverMode ? tokenChatRoomKey(launchMint) : null);
  useEffect(() => {
    if (!serverMode) return;
    setMessages(
      thread.rows.slice(-BACKLOG_CAP).map((r) => ({
        id: r.id,
        username: r.sender.handle,
        text: r.body,
        color: colorForUsername(r.sender.handle, hostUsername),
        avatarUrl:
          r.sender.avatarUrl ??
          avatarForFastChat(r.sender.handle, hostUsername, hostAvatarUrl, demo),
      }))
    );
  }, [serverMode, thread.rows, hostUsername, hostAvatarUrl, demo, BACKLOG_CAP]);

  const scrollRef = useRef<HTMLDivElement | null>(null);
  // Auto-scroll to bottom on every new message (Kick / Twitch UX —
  // always pinned to the latest unless the user has scrolled up).
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [messages.length]);

  // ── Draft input ──
  // Self-managed draft + send so the Fast Chat surface is a real
  // chat (not a one-way readout). Sent messages append to the
  // local backlog under the "you" handle so the user sees their
  // own line appear instantly. Wire to the real socket when the
  // chat backend lands.
  const [draft, setDraft] = useState("");
  // Pre-compute "you"'s avatar + color once — used on every send.
  const youAvatar = useMemo(
    () => avatarForFastChat("you", hostUsername, hostAvatarUrl, demo),
    [hostUsername, hostAvatarUrl, demo]
  );
  const youColor = useMemo(
    () => colorForUsername("you", hostUsername),
    [hostUsername]
  );
  function send() {
    const t = draft.trim();
    if (!t) return;
    if (serverMode) {
      if (thread.sending) return;
      if (thread.status === "blocked" && thread.blocked) {
        flashItemToast(thread.blocked);
        return;
      }
      void thread.send(t).then((r) => {
        if (r.ok) setDraft("");
        else flashItemToast(r.message);
      });
      return;
    }
    setMessages((prev) => [
      ...prev,
      {
        id: `you-${Date.now()}`,
        username: "you",
        text: t,
        color: youColor,
        avatarUrl: youAvatar,
      },
    ]);
    setDraft("");
  }

  return (
    // Two-row layout: scrollable message list (flex-1) on top,
    // pinned composer (shrink-0) at the bottom. Matches the shape
    // of LiveChatBody so the engagement footer at the column wrapper
    // sits flush below either chat style.
    <div className="flex-1 min-h-0 flex flex-col">
      <div
        ref={scrollRef}
        className="flex-1 min-h-0 overflow-y-auto px-3 py-2 space-y-1 font-sans"
        style={{ scrollbarWidth: "thin" }}
      >
        {messages.length === 0 && (
          <p className="py-6 text-center text-[12px] text-ink-500">
            No messages yet.
          </p>
        )}
        {messages.map((m) => (
          <KickStyleRow key={m.id} message={m} />
        ))}
      </div>

      {/* Composer — sticky to the bottom of the chat body. Same
          input recipe LiveChatBody uses (rounded pill input +
          green-pill Send button) so the two chat styles share a
          composer language. Enter sends; the button is also a
          plain click target. */}
      <div className="shrink-0 px-3 pb-2 pt-2 border-t border-ink-800/60">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            send();
          }}
          className="flex items-center gap-2"
        >
          <input
            type="text"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="Send a message…"
            aria-label="Send a fast-chat message"
            className="flex-1 min-w-0 h-8 px-3 rounded-full bg-ink-950 border border-ink-700 text-[12px] text-white placeholder:text-ink-400 focus:outline-none focus:border-green-400/70 transition"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
          />
          <button
            type="submit"
            disabled={!draft.trim()}
            aria-label="Send"
            className={cn(
              "shrink-0 h-8 px-3 rounded-full text-[11px] font-extrabold uppercase tracking-wider transition",
              draft.trim()
                ? "bg-green-500 text-black hover:bg-green-400"
                : "bg-ink-800 text-ink-500 cursor-not-allowed"
            )}
            style={
              draft.trim()
                ? { boxShadow: "0 8px 22px -10px rgba(74,222,128,0.65)" }
                : undefined
            }
          >
            Send
          </button>
        </form>
      </div>
    </div>
  );
}

/** Presale Contribute body. Mirrors SimpleSwapPanel's corner
 *  grammar exactly — ticker + token graphic bottom-left, Σ brand
 *  mark bottom-right — but in a blue palette. The top-right
 *  cluster shows the creator's avatar + @handle + "Presale"
 *  caption (occupying the slot SimpleSwapPanel uses for its
 *  Buy/Sell pill). The middle (BIG amount, presets, slider,
 *  progress bar, CTA) is unchanged. */
function PresaleContributeBody({ launch }: { launch: FakeSigmaLaunch }) {
  const [amount, setAmount] = useState<string>("");
  // Real contribution path — the same useTokenTrade stack SimpleSwapPanel
  // (the sibling swap body in this very bubble) executes through. A presale
  // contribution is a curve buy with no tokens-out leg (minTokensOut: 0n).
  const trade = useTokenTrade(launch);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  // Reset whenever the drawer points the body at a different launch so
  // prior input doesn't bleed forward (mirrors SimpleSwapPanel).
  useEffect(() => {
    setAmount("");
    setError(null);
    setSuccess(null);
  }, [launch.mint]);
  const raised = launch.raisedSol ?? 0;
  const goal = launch.graduationSol ?? 1;
  const pct = Math.min(100, (raised / goal) * 100);
  // USD-first (founder 2026-08-23): the typed contribution is DOLLARS;
  // the on-chain SOL leg is sized at submit via the live oracle.
  const { price: solUsd } = useSolUsd();
  const numeric = Number(amount) || 0;
  const valid = Number.isFinite(numeric) && numeric > 0;

  async function handleSubmit() {
    if (!trade.ready) {
      try {
        await trade.connect();
      } catch (e) {
        setError(
          e instanceof Error
            ? `Wallet connect failed: ${e.message}`
            : "Wallet connect failed."
        );
      }
      return;
    }
    if (!valid) return;
    if (!trade.configured) {
      setError(
        `Launchpad not configured (${trade.missingEnvKeys.join(", ")}).`
      );
      return;
    }
    setSubmitting(true);
    setError(null);
    setSuccess(null);
    try {
      // Whitelist-Only Bonding Curve gate — the same pre-flight
      // SimpleSwapPanel runs before curve buys. No-op for non-gated
      // launches (returns allowed:true).
      if (!trade.isAmm && trade.walletAddress) {
        const gate = await checkPresaleWhitelist(
          launch.mint,
          trade.walletAddress
        );
        if (!gate.allowed) {
          setError(
            gate.reason || "This coin's bonding curve is whitelist-only."
          );
          return;
        }
      }
      // Dollars → SOL at the LIVE rate; no rate ⇒ no contribution.
      if (solUsd == null || solUsd <= 0) {
        setError("Live price unavailable — try again in a moment.");
        return;
      }
      // A PRESALE_FIXED contribution has no tokens-out leg → no slippage
      // guard (minTokensOut: 0n), same as every sibling presale surface.
      const result = await trade.buy(numeric / solUsd, getActivePreset().slippagePct, {
        minTokensOut: 0n,
      });
      setSuccess(result.signature);
      setAmount("");
    } catch (e) {
      if (e instanceof NoWalletError) {
        setError("Wallet not ready. Reconnect and try again.");
      } else if (e instanceof TxError) {
        setError(`${e.code}: ${e.message}`);
      } else {
        setError(e instanceof Error ? e.message : "Contribution failed.");
      }
    } finally {
      setSubmitting(false);
    }
  }

  const ctaLabel = !trade.ready
    ? "Connect wallet to trade"
    : submitting
      ? "Sending tx…"
      : "Contribute";
  const ctaDisabled = trade.ready && (!valid || submitting);
  const max = 750; // \$750 ceiling per contribution (≈ the old 5 SOL cap)
  const sliderPct = Math.max(0, Math.min(100, (numeric / max) * 100));
  const presets: Array<{ label: string; value: number }> = [
    // $10 / $100 / $500 / Max — the house preset ladder. ⚠️ THE FOURTH RUNG IS
    // "Max", NOT $1,000: `max` above is the $750 per-contribution ceiling, so a
    // $1,000 preset would render a button that cannot be submitted. A preset
    // the form rejects is worse than one fewer preset.
    { label: "$10", value: 10 },
    { label: "$100", value: 100 },
    { label: "$500", value: 500 },
    { label: "Max", value: max },
  ];
  const creatorAvatar =
    launch.mockHost?.avatarUrl ?? launch.imageUrl ?? null;
  return (
    <div className="h-full flex flex-col p-4 space-y-3">
      {/* Top-right cluster — creator avatar + @handle + "Presale"
          caption underneath. Sits in the slot SimpleSwapPanel
          uses for its Buy/Sell pill, so the corner-grammar of the
          two surfaces matches. The top-left is intentionally
          empty — the panel's ticker identifier lives in the
          bottom-left footer, mirroring SimpleSwapPanel. */}
      <div className="flex items-start justify-end">
        <div
          className="inline-flex items-center gap-2 min-w-0"
          aria-label={`Creator @${launch.creator} presale`}
        >
          <div className="flex flex-col items-end min-w-0 leading-tight">
            <span className="text-[12px] font-extrabold text-white truncate">
              @{launch.creator}
            </span>
            <span className="text-[9px] font-extrabold uppercase tracking-[0.14em] text-blue-300">
              Presale
            </span>
          </div>
          <span
            className="inline-flex items-center justify-center h-8 w-8 rounded-md bg-ink-900 ring-1 ring-blue-400/45 overflow-hidden shrink-0"
            aria-hidden
          >
            {creatorAvatar ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={creatorAvatar}
                alt=""
                className="h-full w-full object-cover"
              />
            ) : (
              <span className="text-[12px] font-extrabold text-blue-200">
                {launch.creator.slice(0, 1).toUpperCase()}
              </span>
            )}
          </span>
        </div>
      </div>

      {/* Big borderless amount display — mirrors SimpleSwapPanel's
          centerpiece. Click anywhere to focus the hidden input
          beneath the visible number. */}
      <label className="relative block rounded-2xl bg-ink-950 px-3 py-3 cursor-text">
        <div className="flex items-center justify-center gap-2">
          <span
            className={cn(
              "text-[44px] leading-none font-extrabold tabular-nums",
              amount === "" ? "text-ink-500" : "text-white"
            )}
          >
            {numeric.toFixed(numeric === Math.floor(numeric) ? 1 : 2)}
          </span>
          <span className="text-[16px] leading-none font-extrabold uppercase tracking-wider text-blue-300">
            USD
          </span>
        </div>
        <input
          type="number"
          inputMode="decimal"
          step="0.01"
          min="0"
          max={max}
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          aria-label="Contribution amount in USD"
          className="absolute inset-0 opacity-0 cursor-text"
        />
      </label>

      {/* Preset chips — matches SimpleSwapPanel's quick-pick row. */}
      <div className="flex items-center justify-between gap-2 px-1">
        {presets.map((p) => {
          const selected = amount !== "" && Number(amount) === p.value;
          return (
            <button
              key={p.label}
              type="button"
              onClick={() => setAmount(String(p.value))}
              className={cn(
                "text-[13px] font-extrabold tabular-nums transition active:scale-[0.97]",
                selected ? "text-white" : "text-ink-300 hover:text-white"
              )}
            >
              {p.label}
            </button>
          );
        })}
      </div>

      {/* Drag slider — blue accent. */}
      <div className="px-1">
        <input
          type="range"
          min={0}
          max={max}
          step={1}
          value={Math.min(max, Math.max(0, numeric))}
          onChange={(e) => setAmount(e.target.value)}
          aria-label="Contribution amount slider"
          className={cn(
            "w-full h-1.5 rounded-full appearance-none cursor-pointer text-blue-400",
            "[&::-webkit-slider-thumb]:appearance-none",
            "[&::-webkit-slider-thumb]:h-4 [&::-webkit-slider-thumb]:w-4",
            "[&::-webkit-slider-thumb]:rounded-full",
            "[&::-webkit-slider-thumb]:bg-blue-400",
            "[&::-webkit-slider-thumb]:border-2 [&::-webkit-slider-thumb]:border-black",
            "[&::-moz-range-thumb]:h-4 [&::-moz-range-thumb]:w-4",
            "[&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:bg-blue-400",
            "[&::-moz-range-thumb]:border-2 [&::-moz-range-thumb]:border-black"
          )}
          style={{
            background: `linear-gradient(to right, rgb(96,165,250) 0%, rgb(96,165,250) ${sliderPct}%, rgb(22,24,28) ${sliderPct}%, rgb(22,24,28) 100%)`,
          }}
        />
      </div>

      {/* Raised / goal progress row — small caption + thin bar. */}
      <div className="space-y-1.5">
        <div className="flex items-baseline justify-between gap-2 text-[10px] tabular-nums">
          <span className="text-ink-400 uppercase font-extrabold tracking-wider">
            Raised
          </span>
          <span className="text-blue-300 font-extrabold">
            {solUsd != null
              ? `$${Math.round(raised * solUsd).toLocaleString()} / $${Math.round(
                  goal * solUsd
                ).toLocaleString()}`
              : "— / —"}{" "}
            · {pct.toFixed(0)}%
          </span>
        </div>
        <div className="h-1.5 rounded-full bg-ink-800 overflow-hidden border border-ink-700/70">
          <div
            className="h-full rounded-full"
            style={{
              width: `${pct}%`,
              background:
                "linear-gradient(90deg, rgba(59,130,246,0.95), rgba(96,165,250,0.85))",
              boxShadow: "0 0 6px rgba(59,130,246,0.5)",
            }}
          />
        </div>
      </div>

      {/* CTA — blue pill, same size + shape as SimpleSwapPanel's
          Place Trade CTA, just blue. mt-auto pushes it down so the
          footer row below sits at the bubble's bottom edge. Now a REAL
          contribution: connect → whitelist gate → trade.buy (curve,
          minTokensOut 0n), with SimpleSwapPanel's CTA state grammar. */}
      <button
        type="button"
        onClick={handleSubmit}
        disabled={ctaDisabled}
        className={cn(
          "mt-auto w-full h-12 rounded-xl text-[13px] font-extrabold uppercase tracking-wider transition inline-flex items-center justify-center gap-2",
          ctaDisabled
            ? "bg-ink-800 text-ink-500 cursor-not-allowed border border-ink-700"
            : "bg-blue-500 hover:bg-blue-400 text-white active:scale-[0.98]"
        )}
        style={
          ctaDisabled
            ? undefined
            : { boxShadow: "0 10px 28px -10px rgba(59,130,246,0.65)" }
        }
      >
        {!trade.ready && <Wallet size={14} />}
        {ctaLabel}
      </button>

      {/* Inline status banners — same grammar as SimpleSwapPanel. */}
      {error && (
        <div className="rounded-lg border border-rose-400/45 bg-rose-500/10 px-2.5 py-1.5 text-[10px] text-rose-200 font-bold">
          {error}
        </div>
      )}
      {success && (
        <div className="rounded-lg border border-green-400/55 bg-green-500/15 px-2.5 py-1.5 text-[10px] text-green-200 font-bold font-mono break-all">
          tx: {success.slice(0, 24)}…
        </div>
      )}

      {/* Footer row — token graphic + $TICKER bottom-left, Σ +
          "Sigma" wordmark bottom-right. Same shape, same size,
          same spacing as SimpleSwapPanel's footer so the two
          surfaces read as one design system. Only the colour
          family flips green → blue. */}
      <div className="flex items-center justify-between pt-3">
        <div
          className="inline-flex items-center gap-1.5 min-w-0"
          aria-label={`Token ${launch.ticker}`}
        >
          <TokenGraphic
            logoUrl={launch.logoUrl}
            emoji={launch.emoji}
            size={20}
            rounded="rounded-md"
          />
          <span className="text-[12px] font-extrabold uppercase tracking-[0.1em] text-white truncate">
            ${launch.ticker}
          </span>
        </div>
        <div
          className="inline-flex items-center gap-1.5"
          aria-label="Sigma"
        >
          <span
            className="inline-flex items-center justify-center h-5 w-5 rounded-md border border-blue-400 text-blue-300 text-[12px] font-extrabold leading-none"
            style={{ textShadow: "0 0 6px rgba(59,130,246,0.6)" }}
            aria-hidden
          >
            Σ
          </span>
          <span
            className="text-[10px] uppercase font-extrabold tracking-[0.18em] text-blue-300"
            style={{ textShadow: "0 0 6px rgba(59,130,246,0.55)" }}
          >
            Sigma
          </span>
        </div>
      </div>
    </div>
  );
}

/** Ask the server whether `wallet` may buy on `mint`'s bonding curve
 *  (Whitelist-Only Bonding Curve gate). Local mirror of the module-
 *  private helper in SimpleSwapPanel / TradeViewV2 — fails OPEN on
 *  any network/parse error so a transient outage never blocks normal
 *  trading; the on-chain program remains the final arbiter either way. */
async function checkPresaleWhitelist(
  mint: string,
  walletAddr: string
): Promise<{ allowed: boolean; reason: string }> {
  try {
    const res = await fetch(
      `/api/launchpad/whitelist/check?mint=${encodeURIComponent(
        mint
      )}&wallet=${encodeURIComponent(walletAddr)}`
    );
    if (!res.ok) return { allowed: true, reason: "" };
    const body = (await res.json()) as { allowed?: boolean; reason?: string };
    return { allowed: body.allowed !== false, reason: body.reason ?? "" };
  } catch {
    return { allowed: true, reason: "" };
  }
}


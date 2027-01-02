"use client";

// ContentSlot — THE ONE genuinely new component in the new Live Room.
//
// A single panel that sits ABOVE the speaker grid and switches on a
// `mode` prop. It is styled to match the room aesthetic (rounded-xl
// dark ink panel, subtle border, ~198px tall) using the exact
// ink/green hexes the rest of the room uses:
//   • bg        #18181B (ink-900) / #242429 (ink-800)
//   • border    #34343C (ink-700)
//   • green      #4ade80
//   • muted text #8B98A5 / #CFD9DE
//   • font       Inter (inherited from the root layout)
//
// Modes:
//   'video'      → dark panel, centered <Video/> + "Host camera / HLS"
//   'chart'      → the shared TradingView candlestick chart + search bar
//   'videochart' → the video with the chart's data (candles/volume/axes)
//                  overlaid at full opacity on a transparent chart canvas
// (Pinned + Super Chat content now live in the pull-down ContentDrawer.)

// Demo furniture is the ROOM's call (the viewer's demo switch AND not a real
// space), read at render — never a module constant.
import { useRoomDemoFurniture } from "../roomDemo";
import { useRouter } from "next/navigation";
import { createPortal } from "react-dom";
import { terminalLinks } from "@/lib/terminal/source";
import {
  CreateCalloutComposer,
  type CalloutSubject,
} from "@/components/launchpad/CreateCalloutComposer";
import { ArtImg } from "@/components/ui/ArtImg";
import { BondingBar } from "@/components/launchpad/tradeViewV2/BondingBar";
import { bondingPctOf } from "@/lib/clip-studio";
import {
  memo,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type RefObject,
  type PointerEvent as ReactPointerEvent,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import {
  Video,
  VideoOff,
  MoreVertical,
  Minus,
  PinOff,
  Send,
  PictureInPicture2,
  Search,
  MonitorUp,
  ChevronRight,
  X,
  Maximize2,
  Minimize2,
  Zap,
  Inbox,
  Megaphone,
  ArrowLeftRight,
  BarChart3,
  Wallet,
  Users,
  Crosshair,
  Globe,
  Twitter,
  MessageSquare,
  ArrowUpRight,
  ArrowDownRight,
  Repeat2,
  Quote,
  Pin,
  Check,
  Heart,
} from "lucide-react";
import { pravatarFor } from "@/components/prediction-markets/MarketChatNewsPanel";
import { DiamondGlyph } from "@/components/ui/DiamondGlyph";
import { calculateCalloutReward } from "@/lib/launchpad/callouts";
import { formatPoints } from "@/lib/points";
import { BadgeRow, type UserBadge } from "@/components/org/BadgeIcon";
import { cn } from "@/lib/utils";
// The shared lightweight-charts chart (candles/line + EMA/RSI indicators)
// used across the app — rendered directly here so chartType + indicators
// flow through from the reused control dropdowns.
import {
  TradingViewCandles,
  type ChartType,
  type ChartIndicators,
} from "@/components/charts/TradingViewCandles";
// The creator-token semi-view's OWN metric primitives, imported rather than
// re-implemented so the two surfaces cannot format the same number two ways.
import {
  // ALIASED: this file already has a local fmtUsdCompact with different
  // rules ($45 vs $45.00, and no "—" guard) feeding nine pre-existing cells
  // on the pinned bubbles. Those keep their formatter; the NEW metric row
  // uses the modal's, which is what "match its metrics layout exactly"
  // requires — and which is why this is an alias rather than a merge.
  fmtUsdCompact as dockFmtUsdCompact,
  fmtCount,
  StripStat,
  // THE dock's semi-expanded trading card — the fused MCap/24h price header +
  // the REAL lightweight-charts canvas + the Price/24h Vol/Holders strip, as
  // ONE component. Founder 2026-08-11: the live room's CANDLESTICK chart must
  // BE this card, not a look-alike ("Do not build a new version. Just reuse the
  // existing implementation."). It is mounted below on candles for both
  // live-room charts. Its top-right DockRangePills are suppressed here
  // (hideRangePills) — this surface owns the window instead, see cardRange.
  DockTokenChartCard,
  // The card's OWN window vocabulary — and the only vocabulary its series
  // resolves (TV2_RANGE_PARAM / TV2_TF / RANGE_BUCKETS are all keyed on
  // exactly these five). ChartSurface now owns the value and offers this list
  // in the top-left arrow tool while the card is up, so the label and the
  // fetched window can never diverge.
  DOCK_RANGES,
  type DockRange,
} from "@/components/dock/DockSemiExpanded";
import { tv2FmtPrice } from "@/components/launchpad/tradeViewV2/TradeViewV2";
// ⚠️ THE REASON THE FIRST ATTEMPT AT THIS THREW AT RUNTIME. DockTokenChartCard
// takes a `token` prop, but its chart leg (→ Tv2Chart → useTv2Display →
// useTv2TokenData) reads REACT CONTEXT, not that prop: unwrapped it dies with
// "useTv2TokenData must be used inside <Tv2TokenProvider>". The dock modal
// supplies the provider; the live room has to bring its own — hence both of
// these, plus the fixture→context adapter beneath them.
import {
  Tv2TokenProvider,
  type Tv2TokenData,
} from "@/components/launchpad/tradeViewV2/tokenContext";
// FakeSigmaLaunch → Tv2TokenData. Types-only imports, so this costs the room's
// bundle nothing; see the file header for why it does NOT build on the
// TV2_DEMO_TOKEN fixture the way its TerminalEntry sibling does.
import { fakeLaunchToTv2Token } from "@/components/launchpad/fakeLaunchToTv2Token";
// The EXACT launchpad chart controls reused verbatim: the three top-left
// dropdowns (drawing tools / chart type / indicators) + the interactive
// drawing overlay.
import {
  ChartDrawingToolsDropdown,
  ChartTypeSelector,
  ChartToolsSelector,
  ChartDrawingLayer,
  DEFAULT_INDICATORS_STATE,
  DEFAULT_DRAWING_COLOR,
  type DrawingTool,
  type Drawing,
} from "@/components/launchpad/LaunchCandleChart";

// The 1/2/3/4 video layout — rendered in Video mode once the host accepts
// participants for video from the Requests tab.
import { VideoStageGrid, type VideoParticipant } from "../stage/VideoStageGrid";
// Shared camera-off fallback — one contract for every face slot in the room.
import { CamAvatar } from "../stage/CamAvatar";
// Full token universe (DEX + Launchpad) for the chart's ticker search typeahead.
import {
  FAKE_SIGMA_LAUNCHES,
  type FakeSigmaLaunch,
} from "@/components/launchpad/fakeLaunches";
// Public "someone else sent a Super Chat" notification (slides across the top
// of the video, then into the drawer).
import {
  SuperChatSlideIn,
  type IncomingSuperChat,
} from "../money/SuperChatSlideIn";
// The host's "Super Chat Screen Slides" switch — written by the ⋯ menu's Max AI
// section, read here. Suppresses the SLIDE ONLY, never the Super Chat.
import { useSuperChatSlides } from "@/lib/liveroom/useSuperChatSlides";
// The app-standard static green line chart (same one on the cue cards / Decks
// drawer) — used for the pinned token/chart bubbles.
import { Sparkline } from "@/components/streams/Sparkline";
// Host advertisement player — plays full-panel over the video board.
import { AdPlayerOverlay, type AdPlaybackOptions } from "../ads/AdPlayerOverlay";
import type { LiveAd } from "@/lib/liveroom/useLiveAds";
// The overlay canvas contract + the fit rule (one source of truth, shared with
// the upload UI and the bench fixtures).
import {
  OVERLAY_BASE_ASPECT,
  overlayObjectFit,
} from "@/lib/liveroom/useCustomOverlays";
import type { DeckTarget } from "../decks/deckTarget";
import { useLiveChat } from "../chat/liveChatStore";
import { useQuickBuy, writeQuickBuy } from "@/lib/quickbuy";
import { useDiamondRewards } from "@/components/rewards/DiamondRewards";
// THE app's one creator hover bubble (Follow + profile link) — the same one
// the cue cards and the timeline callout header mount.
import { CreatorProfileHoverBubble } from "@/components/cuecards/CreatorProfileHoverBubble";
import { claimHeartReward, heartRewardKey } from "@/lib/heartCooldown";
// THE shared callouts reader — the same hook the trade view and every other
// callout surface uses. See the panel's note on why this is not a local fetch.
import { useTv2CalloutsFeed } from "@/components/launchpad/tradeViewV2/useTv2Tables";
import { useSolUsd, useNativeUsd } from "@/lib/launchpad/useSolUsd";
import { usePhoneLayout } from "@/components/feed/home/usePhoneLayout";
import { toFeeChain } from "@/lib/launchpad/fees";

export type ContentMode =
  | "video"
  | "chart"
  | "videochart"
  | "streamer"
  | "streamer2"
  | "streamer3"
  | "streamer4"
  // Camera + Screen Share: one SMALL mid-shot cam pane on the left (green
  // Sigma border) beside a LARGE screen share — broadcast proportions, with a
  // pixel world-swirl underlay behind the whole frame.
  | "camshare"
  // Full-Bleed Cam + Share (30/70): the OPPOSITE treatment to `camshare` —
  // camera 30% left, screen share 70% right, edge to edge. No borders, no
  // rings, no inset, no gap, no underlay: the two surfaces ARE the panel.
  | "camsharefull"
  // Dual Host + Screen Share (25/50/25): the same full-bleed treatment as
  // `camsharefull`, but three ways — a mid-shot host on the left 25%, the
  // screen share as the 50% hero in the middle, a second mid-shot host on the
  // right 25%. Edge to edge: no borders, no rings, no inset, no gaps.
  | "camsharedual"
  // Four Mid-Shot Grid: four EQUAL green-bordered cam boxes in one horizontal
  // row across the center, over a rippled dot-matrix underlay.
  | "quadcam"
  | "screenshare"
  | "sigma";

// Chart identity for the ContentSlot's Chart / Video + Chart modes. Just the
// bits CandlestickChart needs — a stable seed (drives the synthetic OHLC
// shape), direction, and last price — plus the ticker for the search field.
export type ChartToken = {
  seed: string;
  up: boolean;
  priceUsd?: number;
  ticker: string;
  /* ── The creator-token modal's metric set, carried onto the room's chart
     (founder 2026-08-07: "match its metrics layout exactly"). All four are
     the attached launch row's OWN figures — the room fabricates none of
     them, and each cell renders "—" through the shared formatters when its
     field is absent (a pinned custom ticker has no launch row). ── */
  marketCapUsd?: number;
  change24h?: number;
  volumeUsd24h?: number;
  holders?: number;
  /** Mint of the attached launch — the key the trades endpoint is keyed on.
   *  Absent for a pinned custom ticker, which is why the bubble overlay
   *  simply does not fetch for one. */
  mint?: string;
  /** The HOST's wallet (their Privy/embedded address, else the launch's
   *  creator address). The bubble overlay renders ONLY this wallet's
   *  trades — it is "the host's buys and sells", not the whole tape. */
  hostWallet?: string | null;
};

/** One of the host's fills, as the bubble overlay needs it. */
type HostTrade = {
  id: string;
  side: "buy" | "sell";
  /** SOL size of the fill — what the hover tooltip states. */
  sol: number;
  usd: number | null;
  at: number;
};

/**
 * The host's buys and sells over the chart (founder).
 *
 * ⚠️ REAL FILLS ONLY. It reads GET /api/launchpad/[mint]/trades — the same
 * endpoint the token page's trade tape uses — and keeps only rows whose
 * traderAddress matches the host's wallet. There is no fallback: no mint, no
 * wallet, an empty table or a failed request all render NOTHING. A chart that
 * invented a green bubble would be asserting the host bought something.
 *
 * ⚠️ BUBBLES ARE PLACED BY TIME, NOT BY PRICE. The room's chart is
 * TradingViewCandles and this overlay sits outside it, so it has no access to
 * the price scale — x is the fill's position across the fetched window, y is a
 * fixed band. It is a timeline of the host's fills over the chart, and the
 * tooltip carries the number; it does not claim to mark the candle it filled
 * at.
 */
function HostTradeBubbles({
  mint,
  hostWallet,
}: {
  mint: string;
  hostWallet: string;
}) {
  const [trades, setTrades] = useState<HostTrade[]>([]);
  const [hover, setHover] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setTrades([]);
    fetch(`/api/launchpad/${encodeURIComponent(mint)}/trades`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { solUsd?: number | null; trades?: unknown[] } | null) => {
        if (cancelled || !d?.trades) return;
        const want = hostWallet.toLowerCase();
        const solUsd = typeof d.solUsd === "number" ? d.solUsd : null;
        const rows: HostTrade[] = [];
        for (const raw of d.trades) {
          const t = raw as Record<string, unknown>;
          if (String(t.traderAddress ?? "").toLowerCase() !== want) continue;
          const side = String(t.side ?? "").toLowerCase();
          if (side !== "buy" && side !== "sell") continue;
          const sol = Number(t.solLamports ?? 0) / 1e9;
          if (!Number.isFinite(sol) || sol <= 0) continue;
          const at = new Date(String(t.createdAt ?? "")).getTime();
          if (!Number.isFinite(at)) continue;
          rows.push({
            id: String(t.id ?? `${side}-${at}`),
            side,
            sol,
            usd: solUsd != null ? sol * solUsd : null,
            at,
          });
        }
        setTrades(rows);
      })
      .catch(() => {
        /* leave it empty — an outage must not draw a fill that did not happen */
      });
    return () => {
      cancelled = true;
    };
  }, [mint, hostWallet]);

  if (trades.length === 0) return null;
  const times = trades.map((t) => t.at);
  const min = Math.min(...times);
  const max = Math.max(...times);
  const span = max - min || 1;

  return (
    <div
      className="absolute inset-0 z-[109] pointer-events-none"
      data-testid="liveroom-trade-bubbles"
    >
      {trades.map((t) => {
        const pct = ((t.at - min) / span) * 100;
        const buy = t.side === "buy";
        return (
          <div
            key={t.id}
            // FOCUSABLE, not hover-only: a tooltip that is the sole carrier of
            // the fill size has to be reachable without a pointer. Focus and
            // blur mirror enter and leave exactly.
            tabIndex={0}
            role="button"
            className="absolute -translate-x-1/2 pointer-events-auto rounded-full outline-none focus-visible:ring-2 focus-visible:ring-white/60"
            style={{ left: `${4 + pct * 0.92}%`, top: buy ? "58%" : "72%" }}
            onMouseEnter={() => setHover(t.id)}
            onMouseLeave={() => setHover((h) => (h === t.id ? null : h))}
            onFocus={() => setHover(t.id)}
            onBlur={() => setHover((h) => (h === t.id ? null : h))}
          >
            <span
              data-testid={`trade-bubble-${t.side}`}
              className={cn(
                "flex h-5 w-5 items-center justify-center rounded-full border text-[12px] font-extrabold leading-none shadow-[0_1px_4px_rgba(0,0,0,0.6)]",
                buy
                  ? "border-green-300/70 bg-green-500/85 text-black"
                  : "border-rose-300/70 bg-rose-500/85 text-black"
              )}
              aria-label={`${buy ? "Buy" : "Sell"}${
                t.usd != null
                  ? ` $${t.usd.toLocaleString(undefined, { maximumFractionDigits: 2 })}`
                  : ""
              }`}
            >
              {buy ? "+" : "−"}
            </span>
            {hover === t.id && (
              <div
                role="tooltip"
                data-testid="trade-bubble-tooltip"
                className="absolute bottom-full left-1/2 mb-1 -translate-x-1/2 whitespace-nowrap rounded-lg border border-ink-700 bg-black/95 px-2 py-1 text-[10px] font-bold text-white shadow-xl"
              >
                {buy ? "Buy" : "Sell"}{" "}
                {t.usd != null
                  ? `$${t.usd.toLocaleString(undefined, { maximumFractionDigits: 2 })}`
                  : "—"}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

// Taller video box: the top cluster now sits in normal flow directly
// above this panel (small pt-2 cushion), so a bigger height closes the
// old top gap without pushing the title down.
const PANEL_HEIGHT_PX = 288;

// Exact hexes (mirrors the room's ink/green scale).
const INK_900 = "#18181B";
const INK_800 = "#242429";
const INK_700 = "#34343C";
const MUTED = "#8B98A5";

export function ContentSlot({
  mode,
  paused = false,
  chart,
  videoParticipants,
  videoHost,
  hostCameraOn = false,
  onToggleHostCamera,
  drawerOpen = false,
  onToggleDrawer,
  recordingOverlay,
  videoOverlayUrl,
  incomingSuperChat,
  receivedSuperChats,
  onReadSuperChat,
  overlaySuperChat,
  onOverlayDone,
  activeAd,
  onAdEnded,
  adOptions,
  onOpenDeck,
  fullscreen = false,
  onToggleFullscreen,
  fastChatOpen = false,
  onToggleFastChat,
  canToggleFastChat = true,
  canPin = true,
  token,
  backgroundUrl,
}: {
  mode: ContentMode;
  /** The Go Live graphic (Stream.backgroundUrl). In Video mode with no
   *  participants and the camera off it replaces the host PFP placeholder
   *  (beta item 14); the parent drops it once the host switches mode. */
  backgroundUrl?: string | null;
  /** The room is parked (minimized). Detaches the heavy Sigma app-share iframe
   *  so a backgrounded room isn't running a second full app instance. */
  paused?: boolean;
  /** Token backing the Chart / Video + Chart modes (null → fallback seed). */
  chart?: ChartToken | null;
  /** The room's attached token (full record). When set, the pull-down drawer
   *  gains the Drawer / Callouts / Recent Trades / Metrics tabs. */
  token?: FakeSigmaLaunch | null;
  /** Participants accepted for video (Requests → "Video"). When non-empty the
   *  Video mode renders the 1/2/3/4 <VideoStageGrid/> instead of the
   *  placeholder. */
  videoParticipants?: VideoParticipant[];
  /** The host — their PFP is the default Video-mode placeholder (and the video
   *  shown behind the Video + Chart overlay). */
  videoHost?: { username: string; avatarUrl: string | null };
  /** Whether the host's camera is on (PFP → live). */
  hostCameraOn?: boolean;
  /** Toggle the host camera (renders the bottom-left button on the solo view). */
  onToggleHostCamera?: () => void;
  /** Pull-down content drawer (Super Chats / Pinned / …) over the video. */
  drawerOpen?: boolean;
  onToggleDrawer?: () => void;
  /** REC bubble shown at the BOTTOM-RIGHT of the video while a clip records.
   *  When set, a pulsing red capture ring frames the panel too. */
  recordingOverlay?: ReactNode;
  /** A host's active branded overlay (a Preset picked from the ⋯ → Overlays
   *  menu). Rendered as a full-panel image over the video, under the UI chrome
   *  (name bubbles / camera buttons / drawer). null = no overlay. */
  videoOverlayUrl?: string | null;
  /** A Super Chat from SOMEONE ELSE — slides in across the top of the video and
   *  into the drawer. Bump its id to replay. null = nothing incoming. */
  incomingSuperChat?: IncomingSuperChat | null;
  /** Super Chats already received (filed into the drawer's Super Chats pager,
   *  newest first) — merged ahead of the mock DRAWER_SUPERCHATS. */
  receivedSuperChats?: IncomingSuperChat[];
  /** Manual "read this aloud with Max AI" — fired by the Σ logo on any Super
   *  Chat message (the slide-in + every drawer card). Bypasses the auto-read
   *  toggle (an explicit tap = consent). */
  onReadSuperChat?: (sc: {
    username: string;
    amountUsd: number;
    message: string;
  }) => void;
  /** When "Show Super Chats as Overlay" is on, the Super Chat to type out as a
   *  banner over the video (a fresh id restarts the typewriter). null = none. */
  overlaySuperChat?: IncomingSuperChat | null;
  /** Fired once the typewriter banner finishes + fades, so the parent can clear
   *  `overlaySuperChat`. */
  onOverlayDone?: () => void;
  /** A host advertisement to play full-panel over the video board (pauses the
   *  live feed). null = nothing playing. */
  activeAd?: LiveAd | null;
  /** Fired when the ad finishes (video ended / image window elapsed / Skip) so
   *  the parent can clear `activeAd` and return to the live feed. */
  onAdEnded?: () => void;
  /** Creator ad-playback policy (skippable + skip-gate seconds) + the active
   *  ad's queue position — threaded to every AdPlayerOverlay mount. */
  adOptions?: AdPlaybackOptions;
  /** Clicking a pinned/overlay bubble deep-links into the Decks (DEX) drawer at
   *  the matching tab + item — the frictionless "engage/buy" path. */
  onOpenDeck?: (target: DeckTarget) => void;
  /** Theater/fullscreen mode — the video board expands to fill the whole room
   *  frame (which itself fills the viewport). Overlays (Fast Chat + pinned
   *  bubbles) reflow because they are positioned as fractions of the board. */
  fullscreen?: boolean;
  /** Toggle fullscreen (the hover-reveal expand button, bottom-right of video). */
  onToggleFullscreen?: () => void;
  /** Whether the Kick-style Fast Chat overlay is shown on the video (toggled by
   *  the + button in the Live Chat drawer header). */
  fastChatOpen?: boolean;
  /** Toggle Fast Chat — surfaced as a control INSIDE the video in fullscreen, so
   *  the overlay can be turned on/off without leaving fullscreen (the drawer's +
   *  is covered by the expanded video). */
  onToggleFastChat?: () => void;
  /** Whether the viewer may toggle Fast Chat (host / co-host). Audience members
   *  can SEE the overlay but not turn it on/off, so the fullscreen toggle is
   *  hidden for them — mirrors the gated + button in the drawer header. */
  canToggleFastChat?: boolean;
  /** Whether the viewer may PIN/UNPIN content into the room's drawer —
   *  a broadcast control (it changes what every viewer sees), so it is
   *  host/co-host only. Same audience-gating rule as canToggleFastChat:
   *  the audience must never get broadcast/moderation controls. */
  canPin?: boolean;
}) {
  const demoFurniture = useRoomDemoFurniture();
  const panelRef = useRef<HTMLDivElement>(null);
  // Streamer Modes render the ad behind their own facecams, so the full-panel
  // ad overlay is suppressed for them (see the AdPlayerOverlay render below).
  // Camera + Screen Share and the Four Mid-Shot Grid follow the SAME contract
  // — they mount their own AdPlayerOverlay at z-0, under the cam boxes — so
  // they belong in this set too, or the ad would paint twice (once behind the
  // cams, once over the whole panel).
  const isStreamerMode =
    mode === "streamer" ||
    mode === "streamer2" ||
    mode === "streamer3" ||
    mode === "streamer4" ||
    mode === "camshare" ||
    mode === "camsharefull" ||
    mode === "camsharedual" ||
    mode === "quadcam";
  // The open 3-dot menu (with the position to anchor it next to the tapped
  // button), and the bubble currently pinned over the video.
  const [cardMenu, setCardMenu] = useState<{
    item: OverlayItem;
    style: CSSProperties;
  } | null>(null);
  // Overlays pinned on top of the video via a card's "Overlay" action. Multiple
  // are supported + STACK; each is a compact, draggable bubble with its own
  // position + minimized state (managed here so drag/minimize survive a temporary
  // hide during a Super Chat slide). Capped at MAX_VIDEO_OVERLAYS.
  const [overlays, setOverlays] = useState<ActiveOverlay[]>([]);
  const overlayCounter = useRef(0);
  // The Super Chat currently expanded into the full-message modal (clicking a
  // Super Chat card / overlay opens it; the modal's Σ reads it aloud).
  const [expandedSuperChat, setExpandedSuperChat] = useState<{
    username: string;
    amountUsd: number;
    message: string;
  } | null>(null);
  const addOverlay = (item: OverlayItem) => {
    const key = (overlayCounter.current += 1);
    setOverlays((prev) => {
      const capped = prev.length >= MAX_VIDEO_OVERLAYS ? prev.slice(1) : prev;
      // Cascade each new bubble down-right a touch so stacked overlays don't
      // land exactly on top of one another. Positions are FRACTIONS of the board
      // (0..1) so a bubble keeps its relative spot when the video goes fullscreen.
      const step = capped.length % 6;
      return [
        ...capped,
        {
          key,
          item,
          x: 0.03 + step * 0.05,
          y: 0.05 + step * 0.05,
          minimized: false,
        },
      ];
    });
  };
  /* ── "Super Chat Screen Slides" (⋯ → Max AI, host-only) ────────────────
     OFF suppresses the SLIDE ONLY. `incomingSuperChat` is deliberately left
     alone: the parent still fires it, still files it into the drawer's Super
     Chats pager, still reads it aloud, still awards diamonds. Nothing about the
     Super Chat is swallowed — only the 52px bar that flies across the video.

     `slideActive` (not the raw prop) is what the rest of the panel reacts to,
     because two things currently get out of the SLIDE's way: the Video + Chart
     tile chrome (`superChatActive`) and the draggable overlay bubbles
     (`hidden`). With slides off there is no bar to make room for, so making
     them duck anyway would leave the room visibly reacting to an animation that
     never plays. The typewriter overlay keeps its own independent claim on both
     — it is a separate Max AI toggle and this switch must not touch it. */
  const { enabled: superChatSlides } = useSuperChatSlides();
  const slideActive = superChatSlides && !!incomingSuperChat;

  // Ids removed from the pagers via the ⋮ menu's Unpin action.
  const [dismissed, setDismissed] = useState<string[]>([]);
  // Charts pinned (by ticker) via the chart's pin dot → shown in the drawer's
  // Pinned pager as pinned-item cards.

  /* Whether the chart's top-left arrow is expanded, mirrored up out of
     ChartSurface. Its ONLY job is to get the expand/fullscreen button out of
     the ticker-search pill's corner — see the button's own comment below and
     ChartSurface's `onControlsOpenChange`. */
  const [chartControlsOpen, setChartControlsOpen] = useState(false);

  /* ── The launch row behind the room's CANDLESTICK view ─────────────────
     `chart` is a ChartToken — a seed, a direction, a ticker and a handful of
     loose metrics. The dock's trading card needs the WHOLE launch row.

     `token` IS that row: the room's attached token, already passed here for
     the drawer's Callouts / Trades / Metrics tabs, and the very object
     `activeChart` is projected from — so it cannot disagree with the chart.
     Prefer it, always.

     Only when the room has no attached row do we fall back to resolving the
     symbol against the SAME fixture universe the chart's own ticker search
     reads (FAKE_SIGMA_LAUNCHES, imported here since that search shipped). By
     ticker, because a ChartToken carries no mint for a pinned custom symbol.
     ⚠️ THE FALLBACK IS NOT THE PRIMARY PATH ON PURPOSE. A lookup would find
     the fixture the room's token was DERIVED from, not the token itself — the
     bench's own preview rows override ticker + marketCapUsd on a fixture
     clone, so a by-ticker (or by-mint) lookup would have printed the seed
     fixture's market cap on a card sitting directly under the room's bonding
     bar showing a different one.
     No row either way → undefined → ChartSurface draws bare candles as before.
     `.find` on a module-level constant returns a STABLE object reference, so
     this needs no memo to keep the card's own useMemo from re-running. */
  const chartLaunch =
    token ??
    // The fixture fallback is demo furniture: a real space never charts a
    // fixture row's figures under a symbol it merely shares.
    (demoFurniture && chart?.ticker
      ? FAKE_SIGMA_LAUNCHES.find(
          (l) => l.ticker.toUpperCase() === chart.ticker.toUpperCase()
        )
      : undefined);

  /* ── Host's branded overlay: the aspect-aware fit ──────────────────────
     The overlay must fill the panel 1:1 with no letterbox in the modal and
     dock, and scale to fullscreen without letterboxing OR distorting. Both at
     once is only possible if the CROP absorbs the difference, and only if the
     crop lands on bleed instead of on content — which is what safeAreaPct
     buys. So the fit is computed, not hardcoded: `cover` while the crop stays
     inside the bleed budget, `contain` once it would start eating the safe
     area. The full derivation lives with the rule in useCustomOverlays.
     Both shapes are MEASURED rather than assumed: the box because fullscreen
     is the viewer's screen, the asset because overlays saved before this
     existed can be any shape and must keep rendering whole. */
  const overlayActive = !!videoOverlayUrl && mode === "video";
  // The asset's own shape, learned on load and KEYED TO ITS URL, so switching
  // presets can never paint one overlay using another's aspect. Until it loads
  // — and for a viewBox-only SVG that reports no intrinsic size — the
  // documented 27:16 authoring grid is the right assumption.
  const [overlayAsset, setOverlayAsset] = useState<{
    url: string;
    aspect: number;
  } | null>(null);
  const overlayAssetAspect =
    overlayAsset && overlayAsset.url === videoOverlayUrl
      ? overlayAsset.aspect
      : OVERLAY_BASE_ASPECT;
  // The BOX's shape: a locked 27:16 in the modal and dock, but the viewer's
  // whole screen in fullscreen, so it has to be measured. Measure the IMG, not
  // the panel — they differ by the panel's 1px border (the img is `inset-0`,
  // i.e. the padding box: 484 × 286 inside a 486 × 288 panel), and the img's
  // box is the one object-fit actually fills. It is also exactly the box the
  // video underneath occupies, which is what "1:1 with the video frame" means.
  const overlayImgRef = useRef<HTMLImageElement>(null);
  const [overlayPanelAspect, setOverlayPanelAspect] =
    useState(OVERLAY_BASE_ASPECT);
  useEffect(() => {
    const el = overlayImgRef.current;
    // No overlay → no observer at all; nothing to keep in sync.
    if (!overlayActive || !el) return;
    const measure = () => {
      const { width, height } = el.getBoundingClientRect();
      if (width <= 0 || height <= 0) return; // hidden / not laid out yet
      const next = width / height;
      // Bail unless the SHAPE actually moved. A ResizeObserver fires on every
      // pixel of a window drag; returning `prev` makes React skip the render,
      // so a resize that keeps the aspect costs nothing.
      setOverlayPanelAspect((prev) =>
        Math.abs(prev - next) < 0.0005 ? prev : next
      );
    };
    measure(); // immediately — don't wait for the observer's first callback
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [overlayActive, fullscreen]);
  const overlayFit = overlayObjectFit(overlayAssetAspect, overlayPanelAspect);

  // Anchor the action sheet next to the 3-dot button (in panel coordinates,
  // so it isn't clipped by the card/carousel overflow). Opens up or down
  // depending on room.
  const openMenuAt = (item: OverlayItem, rect: DOMRect) => {
    const panel = panelRef.current;
    const menuH = 88; // 2-item host menu (Overlay / Unpin)
    let style: CSSProperties = { right: 8, top: 8 };
    if (panel) {
      const p = panel.getBoundingClientRect();
      // Effective render scale — see ChatDrawer.openMsgMenuAt: the docked
      // room is transform-scaled, so gBCR deltas are in scaled px.
      const s = panel.offsetWidth ? p.width / panel.offsetWidth : 1;
      const openUp = rect.bottom + menuH * s > p.bottom;
      style = {
        right: Math.max(6, (p.right - rect.right) / s),
        top: openUp
          ? Math.max(6, (rect.top - p.top) / s - menuH - 4)
          : (rect.bottom - p.top) / s + 4,
      };
    }
    setCardMenu({ item, style });
  };

  return (
    <div
      // ORIGINAL LAYOUT (founder 2026-08-10): the panel is a fixed 288 and
      // does NOT flex. Fitting a small screen is handled by ONE uniform
      // scale on the whole 520×910 composition (LiveRoomController), so
      // nothing here ever reflows.
      className={fullscreen ? "absolute inset-0 z-[55]" : "px-4 pt-3 shrink-0"}
    >
      <div
        ref={panelRef}
        className={cn(
          "group/panel relative w-full overflow-hidden",
          fullscreen ? "h-full rounded-none" : "rounded-xl"
        )}
        style={{
          height: fullscreen ? "100%" : PANEL_HEIGHT_PX,
          background: INK_900,
          border: fullscreen ? "none" : `1px solid ${INK_700}80`, // ink-700 @ ~50%
        }}
      >
        {mode === "video" &&
          (videoParticipants && videoParticipants.length > 0 ? (
            <VideoStageGrid participants={videoParticipants} />
          ) : (
            <VideoPanel
              host={videoHost}
              cameraOn={hostCameraOn}
              onToggleCamera={onToggleHostCamera}
              backgroundUrl={backgroundUrl}
            />
          ))}
        {mode === "streamer" && (
          <StreamerLayout
            participants={videoParticipants}
            ad={activeAd}
            onAdEnded={onAdEnded}
            adOptions={adOptions}
          />
        )}
        {mode === "streamer2" && (
          <StreamerLayout2
            participants={videoParticipants}
            ad={activeAd}
            onAdEnded={onAdEnded}
            adOptions={adOptions}
          />
        )}
        {mode === "streamer3" && (
          <StreamerLayout3
            participants={videoParticipants}
            ad={activeAd}
            onAdEnded={onAdEnded}
            adOptions={adOptions}
          />
        )}
        {mode === "streamer4" && (
          <StreamerLayout4
            participants={videoParticipants}
            ad={activeAd}
            onAdEnded={onAdEnded}
            adOptions={adOptions}
          />
        )}
        {mode === "camshare" && (
          <CamShareLayout
            participants={videoParticipants}
            ad={activeAd}
            onAdEnded={onAdEnded}
            adOptions={adOptions}
          />
        )}
        {mode === "camsharefull" && (
          <FullBleedCamShareLayout
            participants={videoParticipants}
            ad={activeAd}
            onAdEnded={onAdEnded}
            adOptions={adOptions}
          />
        )}
        {mode === "camsharedual" && (
          <DualHostShareLayout
            participants={videoParticipants}
            ad={activeAd}
            onAdEnded={onAdEnded}
            adOptions={adOptions}
          />
        )}
        {mode === "quadcam" && (
          <QuadCamRowLayout
            participants={videoParticipants}
            ad={activeAd}
            onAdEnded={onAdEnded}
            adOptions={adOptions}
          />
        )}
        {mode === "screenshare" && <PlainScreenShareLayout />}
        {mode === "sigma" && <SigmaAppShareLayout paused={paused} />}
        {/* ChartSurface stays MOUNTED for ALL modes so its state — the
            searched ticker, timeframe, chart type, indicators, drawings, and
            the pin-dot sync — survives even when you pass THROUGH Video /
            Streamer. When the active mode isn't a chart mode it's kept sized
            (absolute inset-0, so lightweight-charts always has real
            dimensions) but invisible + inert, so it never unmounts. Unmounting
            was what reset the ticker on a Chart→Video→Chart round-trip and left
            the pin dot desynced from the drawer's pinned card. Toggling
            Chart ↔ Video + Chart still only flips the `overlay` prop. */}
        <div
          className={
            mode === "chart" || mode === "videochart"
              ? "absolute inset-0"
              : "absolute inset-0 opacity-0 pointer-events-none"
          }
          inert={mode !== "chart" && mode !== "videochart"}
        >
          <ChartSurface
            chart={chart}
            overlay={mode === "videochart"}
            active={mode === "chart" || mode === "videochart"}
            // THE SAME array Video mode renders — not a second source and not a
            // re-filter — so Video and Video + Chart show exactly the same
            // cameras, in the same order, at the same moment.
            videoParticipants={videoParticipants}
            videoHost={videoHost}
            hostCameraOn={hostCameraOn}
            superChatActive={slideActive || !!overlaySuperChat}
            // ── THE ONE INTENDED DIFFERENCE FROM THE DEX DRAWER'S CHART ─────
            // Everything else about this chart is now the drawer's treatment,
            // unconditionally and with no prop: the same line + candle
            // engines, the same in-flow 43px bottom metrics, the same
            // top-left collapsible arrow group with the chart tools inside it,
            // the same 12px corners and px-4 padding.
            // THIS is what the room has and the drawer does not (founder
            // 2026-08-15): collapsed, the top-right shows the drawer's
            // low-opacity ticker; expand the arrow and the ticker fades out
            // while the ticker-SEARCH pill fades in, in its place. The drawer
            // is bound to one token and stays `hideSearch`, so it never has
            // anything to swap and never passes this.
            searchReplacesTickerOnExpand
            // …and THIS is what keeps that swap from landing on top of the
            // panel's own expand button, which shares the corner the search
            // pill takes. The button is a sibling of this surface, so the
            // state has to come up here for it to move.
            onControlsOpenChange={setChartControlsOpen}
            // CANDLES → the Docking Station's own semi-expanded trading card,
            // mounted whole (founder 2026-08-11). Line is untouched.
            candleLaunch={chartLaunch}
          />
        </div>

        {/* Host's active branded overlay (a Preset from ⋯ → Overlays). Full
            panel image over the VIDEO screen only (never over Chart / Video +
            Chart / Streamer, where it would bury the chart or screen-share).
            z-[5] keeps it above the camera feed but BELOW the LIVE badge +
            camera toggle (z-10) and every other control, so the host can always
            see and reach them. pointer-events-none so it never eats taps. */}
        {/* The fit is COMPUTED (see the block above the return), never
            hardcoded: `cover` so a 27:16 overlay fills the 27:16 modal and
            dock panel exactly 1:1 — contain and cover are the same thing at
            equal aspects — and so fullscreen fills edge-to-edge with no
            letterbox, dropping only bleed; `contain` on an extreme mismatch
            where cover would cut into the safe area. Never `fill`: stretching
            is distortion, which is exactly what this must not do.
            SVG sources scale with no softening at any of those sizes because
            the browser rasterises vector at the painted size × DPR. */}
        {videoOverlayUrl && mode === "video" && (
          <img
            ref={overlayImgRef}
            src={videoOverlayUrl}
            alt=""
            aria-hidden
            data-overlay-fit={overlayFit}
            onLoad={(e) => {
              const { naturalWidth: w, naturalHeight: h } = e.currentTarget;
              // An SVG with only a viewBox reports 0 — keep the base-grid
              // assumption rather than dividing by zero.
              if (w > 0 && h > 0)
                setOverlayAsset({ url: videoOverlayUrl, aspect: w / h });
            }}
            className="pointer-events-none absolute inset-0 z-[5] h-full w-full"
            style={{ objectFit: overlayFit, borderRadius: "inherit" }}
          />
        )}

        {/* Overlays pinned on top of the video via a card's "Overlay" action —
            compact, DRAGGABLE bubbles that STACK. Hidden while the drawer is
            open. While a Super Chat is sliding across the top (or typing as the
            overlay), every bubble fades out so it's out of the way, then fades
            back once the Super Chat finishes. They live inside the video panel,
            so a screenshot captures them (real recording/clip compositing into
            the outgoing stream is a production follow-up). */}
        {!drawerOpen &&
          overlays.map((ov) => (
            <DraggableOverlay
              key={ov.key}
              data={ov}
              panelRef={panelRef}
              scale={fullscreen ? 1.3 : 1}
              hidden={slideActive || !!overlaySuperChat}
              onMove={(x, y) =>
                setOverlays((prev) =>
                  prev.map((o) => (o.key === ov.key ? { ...o, x, y } : o))
                )
              }
              onToggleMinimize={() =>
                setOverlays((prev) =>
                  prev.map((o) =>
                    o.key === ov.key ? { ...o, minimized: !o.minimized } : o
                  )
                )
              }
              onClose={() =>
                setOverlays((prev) => prev.filter((o) => o.key !== ov.key))
              }
              onActivate={() => {
                // Clicking (not dragging) an overlay: a Super Chat opens the
                // full-message modal; a pinned item deep-links into the Decks
                // drawer so the viewer can engage/buy instantly.
                if (ov.item.kind === "superchat") {
                  setExpandedSuperChat({
                    username: ov.item.sc.username,
                    amountUsd: ov.item.sc.amountUsd,
                    message: ov.item.sc.message,
                  });
                } else {
                  onOpenDeck?.(pinnedToTarget(ov.item.item));
                }
              }}
            />
          ))}

        {/* Kick-style Fast Chat — a transparent, continuously-scrolling chat
            overlay on the video, toggled by the + in the Live Chat header. It is
            draggable + resizable and positioned as a FRACTION of the board, so
            it reflows automatically when the video expands to fullscreen. Hidden
            (kept mounted) while the pull-down content drawer covers the video. */}
        {fastChatOpen && (
          <FastChatOverlay
            panelRef={panelRef}
            fullscreen={fullscreen}
            hidden={drawerOpen}
          />
        )}

        {/* Bottom-right control cluster. Not fullscreen: just the expand button,
            revealed on hover (pointer-events gated OFF while invisible so a blind
            corner click can't sneak into fullscreen with a drawer open behind).
            Fullscreen: a Fast Chat toggle sits above the collapse button so the
            Kick-style overlay can be turned on/off WITHOUT leaving fullscreen
            (the drawer's + is buried under the expanded video). */}
        {/* ── AND IT GETS OUT OF THE SEARCH BAR'S WAY (founder 2026-08-15) ──
            "When the arrow is expanded and the search bar appears in the top
             right, move the expand/fullscreen button to the bottom left so it
             doesn't overlap with the search bar."

            The search pill is 144.6×32 at `right-2 top-2`; this cluster is
            32×32 at the SAME `top-2 right-2`. They were genuinely stacked —
            the button won on z-order and ate the right end of the field,
            which is where the ticker text sits.

            BOTTOM-LEFT is the only free corner while the chart is expanded:
            top-left is the arrow + tool group, top-right is the search, and
            bottom-right is where the pin dot lives. `items-end` flips to
            `items-start` with it so the stack stays edge-aligned.

            ⚠️ bottom-[55px], NOT bottom-2 — MEASURED, not guessed. The stat
            strip is 43px tall and spans the FULL width, so the literal bottom
            corner is inside it: at bottom-2 this button landed on top of the
            Price cell (verified at 1440×790 — a 32px button over a 43px strip
            whose left cell is the one it covers). 55px is not a new number
            either; it is exactly what the pin dot at the opposite corner
            already uses to clear the same strip, so the two bottom controls
            now sit on one eye line above the metrics rather than each
            inventing their own clearance.

            Gated on the chart modes as well as the flag, because this cluster
            is panel chrome shared by all nine content modes — Video, Streamer
            and the rest must keep their button exactly where it has always
            been, and `chartControlsOpen` can still be true from a previous
            visit to the chart. */}
        <div
          className={cn(
            "absolute z-30 flex flex-col gap-1.5",
            chartControlsOpen && (mode === "chart" || mode === "videochart")
              ? "bottom-[55px] left-2 items-start"
              : "top-2 right-2 items-end"
          )}
        >
          {fullscreen && onToggleFastChat && canToggleFastChat && (
            <button
              type="button"
              onClick={onToggleFastChat}
              aria-label="Toggle Fast Chat overlay"
              aria-pressed={fastChatOpen}
              title={fastChatOpen ? "Hide Fast Chat" : "Show Fast Chat"}
              className={cn(
                "h-8 w-8 rounded-lg inline-flex items-center justify-center backdrop-blur-sm transition active:scale-95",
                fastChatOpen
                  ? "bg-green-500 text-black shadow-[0_0_10px_rgba(74,222,128,0.5)]"
                  : "bg-black/55 text-white/85 hover:bg-black/75 hover:text-white"
              )}
            >
              <Zap size={16} fill={fastChatOpen ? "currentColor" : "none"} />
            </button>
          )}
          {onToggleFullscreen && (
            <button
              type="button"
              onClick={onToggleFullscreen}
              aria-label={
                fullscreen ? "Exit fullscreen" : "Expand to fullscreen"
              }
              aria-pressed={fullscreen}
              title={fullscreen ? "Exit fullscreen" : "Fullscreen"}
              className={cn(
                "h-8 w-8 rounded-lg inline-flex items-center justify-center bg-black/55 text-white/85 backdrop-blur-sm transition hover:bg-black/75 hover:text-white active:scale-95 focus-visible:opacity-100 focus-visible:pointer-events-auto",
                fullscreen
                  ? "opacity-100"
                  // Touch never fires hover, and this is the ONLY control that
                  // expands the panel — without the hover:none escape hatch it
                  // is unreachable on a phone. Hover devices are unchanged.
                  : "opacity-0 pointer-events-none group-hover/panel:opacity-100 group-hover/panel:pointer-events-auto [@media(hover:none)]:opacity-100 [@media(hover:none)]:pointer-events-auto"
              )}
            >
              {fullscreen ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
            </button>
          )}
        </div>

        {/* Pull-down drawer with the Super Chat + Pinned pagers (+ token tabs). */}
        <ContentDrawer
          open={drawerOpen}
          onToggle={onToggleDrawer}
          token={token}
          // The card ⋮ holds only broadcast actions now (Overlay / Unpin,
          // host / co-host only), so the audience gets no ⋮ at all rather
          // than one that opens an empty menu.
          onOpenMenu={canPin ? openMenuAt : undefined}
          dismissed={dismissed}
          receivedSuperChats={receivedSuperChats}
          onReadSuperChat={onReadSuperChat}
          onExpandSuperChat={setExpandedSuperChat}
          onOpenDeck={onOpenDeck}
          canBroadcast={canPin}
        />

        {/* Public "someone else sent a Super Chat" notification — slides across
            the top of the video, then shrinks up into the drawer. Suppressed
            while the drawer is OPEN (same convention as the overlay bubbles) so
            it doesn't overlap the drawer header + the freshly-filed card. Also
            suppressed while the typewriter overlay is active for a chat, so the
            two treatments never stack on top of each other at the same spot —
            "Show as Overlay" replaces the slide-in for that chat. Its Σ logo
            manually reads the chat aloud with Max AI. */}
        {/* …and suppressed entirely while "Super Chat Screen Slides" is OFF.
            NOT MOUNTED — no zero-opacity bar, no aria-live announcement. The
            Super Chat itself is untouched: it still lands in the drawer pager,
            still reads aloud, still awards. */}
        {!drawerOpen && !overlaySuperChat && superChatSlides && (
          <SuperChatSlideIn
            sc={incomingSuperChat ?? null}
            onRead={onReadSuperChat}
          />
        )}

        {/* "Show Super Chats as Overlay" typewriter — types each incoming Super
            Chat across the top of the video (Max AI overlay). Always mounted so
            its lifecycle completes + clears even if the drawer opens mid-type;
            hidden over the chart-only mode and while the drawer is open. */}
        <SuperChatTypewriterOverlay
          superChat={overlaySuperChat ?? null}
          onDone={onOverlayDone}
          hidden={drawerOpen || mode === "chart"}
        />

        {/* ⋮ action sheet — anchored next to the button, at panel level. */}
        {cardMenu && (
          <CardActionSheet
            style={cardMenu.style}
            canBroadcast={canPin}
            onClose={() => setCardMenu(null)}
            onOverlay={() => {
              addOverlay(cardMenu.item);
              setCardMenu(null);
              if (drawerOpen) onToggleDrawer?.();
            }}
            onUnpin={() => {
              const it = cardMenu.item;
              setDismissed((prev) => [
                ...prev,
                it.kind === "superchat" ? it.sc.id : it.item.id,
              ]);
              setCardMenu(null);
            }}
            // No onDm: every row this sheet opens on is demo furniture (the
            // seeded pins and Super Chats, the simulator's incoming ones),
            // and a fixture's invented words never go to a real inbox. Pass
            // one when a real pinned item exists.
          />
        )}

        {/* Clip recording — a pulsing red capture ring frames the video and the
            REC bubble pins to the BOTTOM-LEFT, raised above the bottom-left
            @handle name bubble so it never covers a speaker's handle/badges. */}
        {recordingOverlay && (
          <>
            <div
              className="pointer-events-none absolute inset-0 z-40 rounded-xl animate-pulse"
              style={{ boxShadow: "inset 0 0 0 2px rgba(239,68,68,0.75)" }}
              aria-hidden
            />
            <div className="absolute bottom-10 left-2 z-40">
              {recordingOverlay}
            </div>
          </>
        )}

        {/* Host advertisement — in normal layouts it plays FULL-PANEL over the
            board (z-50, above the drawers) as a commercial, pausing the feed.
            In Streamer Modes the ad is rendered INSIDE the streamer layout,
            BEHIND the facecams (so the hosts stay visible reacting), so we skip
            this full-panel overlay there. Keyed by id so switching ads restarts
            the player; clears back to the feed on end / Skip. */}
        {activeAd && !isStreamerMode && (
          <AdPlayerOverlay
            key={activeAd.id}
            ad={activeAd}
            onEnded={() => onAdEnded?.()}
            {...adOptions}
          />
        )}

        {/* Super Chat expand modal — the full, untruncated message. Its Σ logo
            (top-right) reads it aloud; clicking the card/overlay only opens this. */}
        {expandedSuperChat && (
          <SuperChatExpandModal
            sc={expandedSuperChat}
            onClose={() => setExpandedSuperChat(null)}
            onRead={onReadSuperChat}
          />
        )}
      </div>
    </div>
  );
}

/* ── Super Chat expand modal — full message, in-panel ─────────────────────
   Clicking a Super Chat (drawer card or on-video overlay) opens this small
   modal with the FULL, untruncated message. The Σ logo (top-right) is the ONLY
   thing that triggers Max AI to read it aloud — clicking the message itself
   never speaks. Scoped to the ContentSlot panel (no body portal). */
function SuperChatExpandModal({
  sc,
  onClose,
  onRead,
}: {
  sc: { username: string; amountUsd: number; message: string };
  onClose: () => void;
  onRead?: (sc: {
    username: string;
    amountUsd: number;
    message: string;
  }) => void;
}) {
  return (
    <div
      className="absolute inset-0 z-[55] flex items-center justify-center p-3"
      role="dialog"
      aria-modal="true"
      aria-label="Super Chat"
    >
      <div
        className="absolute inset-0 bg-black/65 backdrop-blur-sm"
        onClick={onClose}
        aria-hidden
      />
      <div
        className="relative flex max-h-[88%] w-full max-w-[300px] flex-col overflow-hidden rounded-2xl border"
        style={{
          background: "rgba(10,14,11,0.98)",
          borderColor: "rgba(74,222,128,0.4)",
          boxShadow: "0 12px 40px rgba(0,0,0,0.6)",
        }}
      >
        <div className="flex shrink-0 items-center gap-2.5 px-3 pt-3 pb-2">
          <div
            className="flex shrink-0 items-center justify-center overflow-hidden"
            style={{
              width: 34,
              height: 34,
              borderRadius: 9,
              background: "#122117",
              boxShadow: "inset 0 0 0 1px rgba(74,222,128,0.35)",
            }}
          >
            <span style={{ fontSize: 14, fontWeight: 800, color: "#86efac" }}>
              {sc.username.slice(0, 1).toUpperCase()}
            </span>
          </div>
          <div className="min-w-0 flex-1">
            <div
              className="tabular-nums"
              style={{ fontSize: 15, fontWeight: 800, color: "#86efac" }}
            >
              ${sc.amountUsd.toFixed(2)}
            </div>
            <div className="truncate text-[11px] text-ink-400">
              @{sc.username}
            </div>
          </div>
          {/* Σ read-aloud — the ONLY voice trigger. */}
          {onRead && (
            <button
              type="button"
              onClick={() => onRead(sc)}
              aria-label="Read this Super Chat aloud with Maxx AI"
              title="Read aloud with Maxx AI"
              className="shrink-0 inline-flex items-center justify-center transition active:scale-90 hover:brightness-125"
              style={{
                width: 26,
                height: 26,
                borderRadius: 7,
                background: "#000",
                color: "#86efac",
                boxShadow:
                  "0 0 0 1.5px #4ade80, 0 0 8px rgba(74,222,128,0.5), inset 0 0 4px rgba(74,222,128,0.25)",
              }}
            >
              <svg
                viewBox="0 0 100 100"
                width={16}
                height={16}
                style={{ display: "block" }}
                aria-hidden
              >
                <text
                  x={50}
                  y={48}
                  textAnchor="middle"
                  dominantBaseline="central"
                  fontSize={100}
                  fontWeight={900}
                  fontFamily="Inter, sans-serif"
                  fill="currentColor"
                >
                  Σ
                </text>
              </svg>
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="shrink-0 inline-flex h-7 w-7 items-center justify-center rounded-full text-ink-300 transition hover:bg-white/10 hover:text-white"
          >
            <X size={16} />
          </button>
        </div>
        {/* Full, untruncated message. */}
        <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-3.5 pt-1">
          <p
            className="whitespace-pre-wrap break-words text-[13px] leading-relaxed"
            style={{ color: INK_300 }}
          >
            {sc.message}
          </p>
        </div>
      </div>
    </div>
  );
}

/* ── Super Chat typewriter overlay ("Show Super Chats as Overlay") ─────
   A green terminal-style banner that types a Super Chat character-by-character
   across the top of the video, holds it for a read window, then fades. Ported
   from the old room's tickerBanner (typing 32ms/char → linger 4s → fade 300ms).
   Self-contained: a new `superChat` id restarts it; `onDone` clears the parent
   state once the fade completes. `hidden` keeps it MOUNTED (so the lifecycle
   always finishes + clears) while rendering nothing. */
function SuperChatTypewriterOverlay({
  superChat,
  onDone,
  hidden,
}: {
  superChat: IncomingSuperChat | null;
  onDone?: () => void;
  hidden?: boolean;
}) {
  const [banner, setBanner] = useState<{
    id: string;
    full: string;
    visible: number;
    phase: "typing" | "lingering" | "fading";
  } | null>(null);
  // Keep onDone in a ref so the phase effect doesn't re-run just because the
  // parent passed a fresh closure this render.
  const onDoneRef = useRef(onDone);
  onDoneRef.current = onDone;
  // Start a fresh banner whenever a new Super Chat id arrives (clear on null).
  const lastIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (!superChat) {
      lastIdRef.current = null;
      setBanner(null);
      return;
    }
    if (lastIdRef.current === superChat.id) return;
    lastIdRef.current = superChat.id;
    const full = `$${superChat.amountUsd} from @${superChat.username} — ${superChat.message}`;
    setBanner({ id: superChat.id, full, visible: 0, phase: "typing" });
  }, [superChat]);
  // Three-phase driver: type one char every 32ms, hold the finished line for
  // 4s, then fade over 300ms and clear + notify the parent.
  useEffect(() => {
    if (!banner) return;
    if (banner.phase === "typing") {
      if (banner.visible >= banner.full.length) {
        setBanner((c) =>
          c && c.id === banner.id ? { ...c, phase: "lingering" } : c
        );
        return;
      }
      const t = window.setTimeout(() => {
        setBanner((c) =>
          c && c.id === banner.id ? { ...c, visible: c.visible + 1 } : c
        );
      }, 32);
      return () => window.clearTimeout(t);
    }
    if (banner.phase === "lingering") {
      const t = window.setTimeout(() => {
        setBanner((c) =>
          c && c.id === banner.id ? { ...c, phase: "fading" } : c
        );
      }, 4000);
      return () => window.clearTimeout(t);
    }
    // fading — wait out the CSS opacity transition, then unmount + notify.
    const t = window.setTimeout(() => {
      setBanner((c) => (c && c.id === banner.id ? null : c));
      onDoneRef.current?.();
    }, 300);
    return () => window.clearTimeout(t);
  }, [banner]);

  if (!banner || hidden) return null;
  return (
    <div
      className={cn(
        "pointer-events-none absolute left-3 right-3 z-[36] flex justify-center transition-opacity duration-300",
        banner.phase === "fading" ? "opacity-0" : "opacity-100"
      )}
      style={{ top: 10 }}
      aria-live="polite"
    >
      <div
        className="max-w-full rounded-xl bg-black/75 backdrop-blur-md border border-green-500/40 px-3 py-1.5"
        style={{
          boxShadow:
            "0 0 12px rgba(74, 222, 128, 0.35), 0 4px 14px rgba(0, 0, 0, 0.55)",
        }}
      >
        <div className="text-[12px] font-mono font-bold text-green-300 tabular-nums break-words leading-snug">
          {banner.full.slice(0, banner.visible)}
          {banner.visible < banner.full.length && (
            <span className="inline-block w-[2px] h-3 bg-green-300 animate-pulse align-middle ml-0.5" />
          )}
        </div>
      </div>
    </div>
  );
}

/* ── content drawer — pulls down over the video ─────────────────────── */

export const DRAWER_SUPERCHATS = [
  {
    id: "s1",
    username: "leofounder",
    amountUsd: 50,
    message: "buy the dip legends 🌊 straight to Valhalla from here",
    warn: true,
  },
  {
    id: "s2",
    username: "shippingdaily",
    amountUsd: 10,
    message: "welcome everyone to the space! big things coming 🚀",
    warn: false,
  },
  {
    id: "s3",
    username: "junodelta",
    amountUsd: 25,
    message: "roadmap question — when's the next drop landing?",
    warn: false,
  },
];

/* One pinned item per LOCKED bubble type (approved 2026-07-12, artifact
   806b0267 v7-final-lock) + the POST type carried over from the old drawer. */
export type PinnedItem =
  | {
      kind: "token";
      id: string;
      ticker: string;
      title: string;
      sub: string;
      mc: string;
      deltaPct: number;
    }
  | {
      kind: "presale";
      id: string;
      title: string;
      sub: string;
      pct: number;
      raised: string;
      /** @handle of the presale creator (rendered in blue). */
      creator?: string;
    }
  | {
      kind: "pool";
      id: string;
      title: string;
      sub: string;
      tvl: string;
      /** @handle of the pool creator (rendered in blue). */
      creator?: string;
    }
  | {
      kind: "market";
      id: string;
      question: string;
      sub: string;
      pct: number;
      side: "YES" | "NO";
      /** @handle of the market creator (rendered in blue). */
      creatorHandle?: string;
    }
  | { kind: "max"; id: string; question: string; answer: string }
  | {
      kind: "post";
      id: string;
      username: string;
      displayName: string;
      createdAtRel: string;
      body: string;
      /** Affiliate / org badges shown beside the @handle. */
      badges?: UserBadge[];
    };

export const DRAWER_PINNED: PinnedItem[] = [
  {
    kind: "token",
    id: "t1",
    ticker: "SIGMA",
    title: "$SIGMA",
    sub: "Sigma Live · #1 Trending",
    mc: "$1.84B",
    deltaPct: -3.2,
  },
  {
    kind: "presale",
    id: "pr1",
    title: "$ANCR",
    sub: "Anchor Harbor · ends in 2d",
    pct: 62,
    raised: "$46K/$75K",
    creator: "anchorharbor",
  },
  {
    kind: "pool",
    id: "pl1",
    title: "GRIND-SOL",
    sub: "0.30% fee · APR 14.2%",
    tvl: "$2.4M",
    creator: "grindlord",
  },
  {
    kind: "market",
    id: "m1",
    question: "Will $SIGMA cross $3M market cap today?",
    sub: "Crypto · Vol $8K · 2h 40m left",
    pct: 63,
    side: "YES",
    creatorHandle: "juno",
  },
  {
    kind: "max",
    id: "mx1",
    question: "Is the room hitting 2K listeners?",
    answer: "On current join rate — yes, within the hour.",
  },
  {
    kind: "post",
    id: "p1",
    username: "ashbuilds",
    displayName: "Jax",
    createdAtRel: "2m",
    body: "gm degens — $SIGMA about to send. pinned for the room 🚀 drop your wallets 👇",
    badges: [
      { kind: "ORG", orgSlug: "sigma", orgName: "Sigma", badgeUrl: null, goldCheck: true },
      { kind: "DELTA", orgSlug: "sigma", orgName: "Sigma", badgeUrl: null },
    ],
  },
];

type OverlayItem =
  | { kind: "superchat"; sc: (typeof DRAWER_SUPERCHATS)[number] }
  | { kind: "pinned"; item: PinnedItem };

// A card overlaid on the video — a compact draggable bubble with its own
// position (px from the panel's top-left) + minimized state. Multiple stack.
type ActiveOverlay = {
  key: number;
  item: OverlayItem;
  /** Top-left position as a FRACTION of the board (0..1) — so a dragged bubble
   *  keeps its relative spot when the video expands to fullscreen. */
  x: number;
  y: number;
  minimized: boolean;
};
// Cap so the video is never fully buried; adding past the cap drops the oldest.
const MAX_VIDEO_OVERLAYS = 6;

/* ⋮ / ⋯ action sheet — the LOCKED pinned-item menu set: Overlay · Unpin ·
   Send via DM (the census ItemActionsMenu options — NOT the Post/Quote set).
   Send via DM renders only with an `onDm` handler. It used to be wired to
   "close the menu", a silent no-op that read as sent; today no caller passes
   one (see the mount), so the item is hidden rather than faked.
   Rendered at PANEL level (a sibling of the bubbles, never inside the
   hover-transformed bubble), so the hover lift's transform can't re-anchor
   it — same effect as portaling to document.body. */
function CardActionSheet({
  style,
  onClose,
  onOverlay,
  onUnpin,
  onDm,
  canBroadcast = true,
}: {
  style: CSSProperties;
  onClose: () => void;
  onOverlay: () => void;
  onUnpin: () => void;
  /** The real Share-via-DM flow (useShareDM) for this item. No handler, no
   *  item. */
  onDm?: () => void;
  /** Overlay + Unpin change what EVERY viewer sees — host/co-host only
   *  (the locked audience-gating rule). Send via DM is personal and would
   *  be available to everyone. With neither, the caller must not open the
   *  sheet at all (ContentSlot withholds the ⋮ from the audience). */
  canBroadcast?: boolean;
}) {
  return (
    <>
      <div className="absolute inset-0 z-40" onClick={onClose} aria-hidden />
      <div
        role="menu"
        className="absolute z-50 min-w-[190px] rounded-xl border border-white/15 shadow-2xl py-1"
        style={{ ...style, background: "#242429" }}
      >
        {canBroadcast && (
          <>
            <button
              type="button"
              role="menuitem"
              onClick={onOverlay}
              className="w-full flex items-center gap-2.5 px-3 py-2 text-[13px] font-semibold text-green-300 hover:bg-green-500/10 transition text-left"
            >
              <PictureInPicture2 size={15} className="text-green-300 shrink-0" />
              Overlay
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={onUnpin}
              className="w-full flex items-center gap-2.5 px-3 py-2 text-[13px] font-semibold text-ink-100 hover:bg-white/10 transition text-left"
            >
              <PinOff size={15} className="text-ink-300 shrink-0" />
              Unpin
            </button>
          </>
        )}
        {onDm && (
          <button
            type="button"
            role="menuitem"
            onClick={onDm}
            className="w-full flex items-center gap-2.5 px-3 py-2 text-[13px] font-semibold text-ink-100 hover:bg-white/10 transition text-left"
          >
            <Send size={15} className="text-ink-300 shrink-0" />
            Send via DM
          </button>
        )}
      </div>
    </>
  );
}

/* Title/sub/name for a pinned item in the video-overlay bubble. */
function pinnedOverlayText(item: PinnedItem): {
  name: string;
  title: string;
  sub: string;
} {
  switch (item.kind) {
    case "token":
      return { name: item.ticker, title: item.title, sub: item.sub };
    case "presale":
      return {
        name: item.title.replace("$", ""),
        title: item.title,
        sub: item.sub,
      };
    case "pool":
      return { name: item.title, title: item.title, sub: item.sub };
    case "market":
      return { name: "M", title: item.question, sub: item.sub };
    case "max":
      return { name: "Σ", title: item.question, sub: item.answer };
    case "post":
      return { name: item.username, title: item.displayName, sub: item.body };
  }
}

/* Map a pinned item → the Decks-drawer deep link a click on it should open, so
   the viewer lands straight on the tradeable item (token chart, presales, etc.). */
function pinnedToTarget(item: PinnedItem): DeckTarget {
  // Bare ticker from a "$TICK" / "GRIND-SOL" style title.
  const strip = (s: string) => s.replace(/^\$/, "").split(/[-/ ]/)[0].trim();
  switch (item.kind) {
    case "token":
      return { kind: "token", ticker: item.ticker };
    case "presale":
      return { kind: "presale", ticker: strip(item.title) };
    case "pool":
      return { kind: "pool", ticker: strip(item.title) };
    case "market":
      return { kind: "thesis" };
    case "max":
    case "post":
      // No specific token → open the Creator Tokens tab to browse/trade.
      return { kind: "token" };
  }
}

/* A "clickable card" that lives inside a horizontal drag-scroll Carousel: a
   real click activates, but a mouse drag-swipe (pointer moved > 6px) must NOT —
   otherwise finishing a swipe would spuriously fire the click. Also gives the
   card keyboard activation (Enter/Space) for its role="button". Spread the
   returned handlers onto the card body. */
function useTapActivate(activate?: () => void) {
  const g = useRef({ x: 0, y: 0, moved: false });
  return {
    onPointerDown: (e: ReactPointerEvent) => {
      g.current = { x: e.clientX, y: e.clientY, moved: false };
    },
    onPointerMove: (e: ReactPointerEvent) => {
      if (
        !g.current.moved &&
        Math.abs(e.clientX - g.current.x) + Math.abs(e.clientY - g.current.y) >
          6
      ) {
        g.current.moved = true;
      }
    },
    onClick: () => {
      if (activate && !g.current.moved) activate();
    },
    onKeyDown: (e: ReactKeyboardEvent) => {
      if (activate && (e.key === "Enter" || e.key === " ")) {
        e.preventDefault();
        activate();
      }
    },
  };
}

/* ── Fast Chat (Kick-style) ──────────────────────────────────────────────
   A transparent, continuously-scrolling chat overlay ON the video, toggled by
   the + in the Live Chat drawer header. Distinct from the drawer chat: no
   avatars, bright colored handles, compact rows with a legibility shadow + a
   soft top fade. Draggable (header) + resizable (corner grip); its box is stored
   as a FRACTION of the board so it reflows automatically when the video expands
   to fullscreen. Its messages come from the SHARED liveChatStore, so it stays in
   lockstep with the chat drawer's Live tab. */
const FAST_CHAT_COLORS = [
  "#4ade80",
  "#60a5fa",
  "#f472b6",
  "#fbbf24",
  "#a78bfa",
  "#34d399",
  "#f87171",
  "#22d3ee",
  "#fb923c",
  "#c084fc",
];
function fastChatColor(user: string): string {
  let h = 0;
  for (let i = 0; i < user.length; i++) h = (h * 31 + user.charCodeAt(i)) >>> 0;
  return FAST_CHAT_COLORS[h % FAST_CHAT_COLORS.length];
}

function FastChatOverlay({
  panelRef,
  fullscreen,
  hidden,
}: {
  panelRef: RefObject<HTMLDivElement | null>;
  fullscreen: boolean;
  hidden?: boolean;
}) {
  // Box as fractions of the board (0..1) → reflows on fullscreen for free.
  const [box, setBox] = useState({ fx: 0.04, fy: 0.24, fw: 0.52, fh: 0.58 });
  // The SHARED live-chat log — identical to the chat drawer's Live tab, so a
  // message sent in either surface (and the ambient stream) shows in both.
  const msgs = useLiveChat();
  const scrollRef = useRef<HTMLDivElement>(null);

  // Ambient ticker — always stick to the newest (the body has no user scroll,
  // so there is nothing to fight; it just streams).
  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [msgs]);

  // Move (drag the body) + resize (the top-left grip, anchored to the box's
  // bottom-right corner). Both update the fractional box via one gesture ref.
  const MIN_W = 0.26;
  const MIN_H = 0.16;
  const gesture = useRef<{
    mode: "move" | "resize" | null;
    startX: number;
    startY: number;
    box: typeof box;
  }>({ mode: null, startX: 0, startY: 0, box });

  const onDown =
    (mode: "move" | "resize") => (e: ReactPointerEvent<HTMLElement>) => {
      if (e.button !== 0) return;
      // Ignore a second pointer while a gesture is already live so the single
      // shared gesture ref can't be clobbered and send the box jumping.
      if (gesture.current.mode) return;
      e.stopPropagation();
      gesture.current = { mode, startX: e.clientX, startY: e.clientY, box };
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        /* ignore */
      }
    };
  const onGestureMove = (e: ReactPointerEvent<HTMLElement>) => {
    const g = gesture.current;
    const panel = panelRef.current;
    if (!g.mode || !panel) return;
    const p = panel.getBoundingClientRect();
    const dxF = (e.clientX - g.startX) / p.width;
    const dyF = (e.clientY - g.startY) / p.height;
    if (g.mode === "move") {
      const fx = Math.max(0, Math.min(g.box.fx + dxF, 1 - g.box.fw));
      const fy = Math.max(0, Math.min(g.box.fy + dyF, 1 - g.box.fh));
      setBox((b) => ({ ...b, fx, fy }));
    } else {
      // Top-left grip: keep the bottom-right corner fixed, move the top-left.
      const brX = g.box.fx + g.box.fw;
      const brY = g.box.fy + g.box.fh;
      const fx = Math.max(0, Math.min(g.box.fx + dxF, brX - MIN_W));
      const fy = Math.max(0, Math.min(g.box.fy + dyF, brY - MIN_H));
      setBox({ fx, fy, fw: brX - fx, fh: brY - fy });
    }
  };
  const onGestureUp = (e: ReactPointerEvent<HTMLElement>) => {
    gesture.current.mode = null;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
  };

  const fontPx = fullscreen ? 15 : 12;

  return (
    // No border, no background, no header — just transparent chat text. The whole
    // box is grab-to-move; the top-left grip resizes it. Sits light in the corner.
    <div
      onPointerDown={onDown("move")}
      onPointerMove={onGestureMove}
      onPointerUp={onGestureUp}
      onPointerCancel={onGestureUp}
      className={cn(
        "group/fc absolute z-[15] cursor-grab touch-none select-none overflow-hidden transition-opacity duration-300 active:cursor-grabbing",
        hidden && "pointer-events-none opacity-0"
      )}
      style={{
        left: `${box.fx * 100}%`,
        top: `${box.fy * 100}%`,
        width: `${box.fw * 100}%`,
        height: `${box.fh * 100}%`,
      }}
    >
      {/* Scrolling messages — fully transparent, no avatars, bright handles, a
          soft top fade. Body-drag moves the whole overlay (no manual scroll). */}
      <div
        ref={scrollRef}
        className="h-full overflow-hidden py-1 pl-2.5 pr-2 space-y-0.5"
        style={{
          maskImage:
            "linear-gradient(180deg, transparent 0, #000 22px, #000 100%)",
          WebkitMaskImage:
            "linear-gradient(180deg, transparent 0, #000 22px, #000 100%)",
        }}
      >
        {msgs.map((m) => (
          <div
            key={m.id}
            className="leading-snug break-words"
            style={{
              fontSize: fontPx,
              textShadow: "0 1px 2px rgba(0,0,0,0.95), 0 0 3px rgba(0,0,0,0.9)",
            }}
          >
            <span
              className="font-extrabold"
              style={{ color: fastChatColor(m.username) }}
            >
              @{m.username}
            </span>
            <span className="text-white/95">: {m.body}</span>
          </div>
        ))}
      </div>

      {/* Subtle resize grip — top-left corner. Dips brighter on hover; drag to
          resize (bottom-right stays put). */}
      <div
        onPointerDown={onDown("resize")}
        onPointerMove={onGestureMove}
        onPointerUp={onGestureUp}
        onPointerCancel={onGestureUp}
        title="Drag to resize"
        aria-label="Resize Fast Chat"
        className="absolute left-0 top-0 h-[15px] w-[15px] cursor-nwse-resize touch-none opacity-45 transition-opacity duration-150 group-hover/fc:opacity-90"
        style={{
          background:
            "linear-gradient(315deg, transparent 56%, rgba(255,255,255,0.7) 56%, rgba(255,255,255,0.7) 64%, transparent 64%, transparent 75%, rgba(255,255,255,0.7) 75%, rgba(255,255,255,0.7) 83%, transparent 83%)",
          filter: "drop-shadow(0 0 2px rgba(0,0,0,0.9))",
        }}
      />
    </div>
  );
}

/* The bubble pinned on top of the video after choosing "Overlay". */
/* A single overlay pinned over the video — a compact bubble the host can DRAG
   anywhere in the panel. Hovering reveals Minimize + Close; minimized collapses
   to a small avatar pill (click to restore). `hidden` fades it out (kept mounted
   so its position/minimized state survive) while a Super Chat owns the top. */
function DraggableOverlay({
  data,
  panelRef,
  hidden,
  scale = 1,
  onMove,
  onToggleMinimize,
  onClose,
  onActivate,
}: {
  data: ActiveOverlay;
  panelRef: RefObject<HTMLDivElement | null>;
  hidden?: boolean;
  /** Size multiplier — bubbles grow in fullscreen so they stay legible. */
  scale?: number;
  /** Move handler — receives the new top-left as FRACTIONS of the board (0..1). */
  onMove: (x: number, y: number) => void;
  onToggleMinimize: () => void;
  onClose: () => void;
  /** A click (press without a drag) — opens the deep-link / Super Chat modal. */
  onActivate?: () => void;
}) {
  const { item, x, y, minimized } = data;
  const green = item.kind === "superchat";
  const pin = green ? null : pinnedOverlayText(item.item);
  const name = green ? item.sc.username : (pin as NonNullable<typeof pin>).name;

  const ref = useRef<HTMLDivElement>(null);
  const drag = useRef({
    active: false,
    grabX: 0,
    grabY: 0,
    moved: false,
    downX: 0,
    downY: 0,
    // Latest position (board fractions) during a drag — committed to state
    // once, on pointer-up, so the gesture itself never re-renders ContentSlot.
    lastFx: 0,
    lastFy: 0,
  });

  const onPointerDown = (e: ReactPointerEvent) => {
    const el = ref.current;
    if (!el || e.button !== 0) return;
    const r = el.getBoundingClientRect();
    drag.current = {
      active: true,
      grabX: e.clientX - r.left,
      grabY: e.clientY - r.top,
      moved: false,
      downX: e.clientX,
      downY: e.clientY,
      lastFx: data.x,
      lastFy: data.y,
    };
    try {
      el.setPointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
  };
  const onPointerMove = (e: ReactPointerEvent) => {
    if (!drag.current.active) return;
    // Past a small threshold this becomes a DRAG (not a click) — start moving.
    if (
      !drag.current.moved &&
      Math.abs(e.clientX - drag.current.downX) +
        Math.abs(e.clientY - drag.current.downY) >
        4
    ) {
      drag.current.moved = true;
    }
    if (!drag.current.moved) return;
    const el = ref.current;
    const panel = panelRef.current;
    if (!el || !panel) return;
    const p = panel.getBoundingClientRect();
    // Visual size (offset* is the pre-transform layout size; multiply by the
    // fullscreen scale so the clamp keeps the SCALED bubble fully in-frame).
    // dockS: the docked room's whole-panel transform scale — p is measured in
    // that scaled space, so the bubble's visual size must be too.
    const dockS = panel.offsetWidth ? p.width / panel.offsetWidth : 1;
    const w = el.offsetWidth * scale * dockS;
    const h = el.offsetHeight * scale * dockS;
    const nx = Math.max(
      4,
      Math.min(e.clientX - p.left - drag.current.grabX, p.width - w - 4)
    );
    const ny = Math.max(
      4,
      Math.min(e.clientY - p.top - drag.current.grabY, p.height - h - 4)
    );
    // Store as a fraction of the board so the position survives a resize.
    const fx = nx / p.width;
    const fy = ny / p.height;
    // Move the element DIRECTLY via its style during the gesture — NOT via React
    // state — so a drag doesn't setState on every pointermove and re-render the
    // whole ContentSlot at pointer frequency. The final position is lifted to
    // state once, in endDrag.
    el.style.left = `${fx * 100}%`;
    el.style.top = `${fy * 100}%`;
    drag.current.lastFx = fx;
    drag.current.lastFy = fy;
  };
  const endDrag = (e: ReactPointerEvent) => {
    const wasActive = drag.current.active;
    const wasMoved = drag.current.moved;
    drag.current.active = false;
    try {
      ref.current?.releasePointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
    // A press with no meaningful movement is a CLICK → activate (deep-link the
    // pinned item, or expand a Super Chat). A real drag just repositioned it —
    // commit the final position to state once here (the moves themselves only
    // touched the element's style).
    if (wasActive && wasMoved) {
      onMove(drag.current.lastFx, drag.current.lastFy);
    } else if (wasActive && !wasMoved) {
      onActivate?.();
    }
  };

  // Keep the bubble fully in-frame when the fullscreen scale changes (and on
  // mount, which also clamps the initial cascade position): a scaled-up bubble
  // near an edge would otherwise overflow the panel's overflow-hidden and hide
  // its close/minimize controls. Re-clamp the stored fraction with the SAME
  // scaled-size math as the drag handler. Deps intentionally only [scale] so a
  // normal drag (which already clamps) never re-triggers this.
  useEffect(() => {
    const el = ref.current;
    const panel = panelRef.current;
    if (!el || !panel) return;
    const p = panel.getBoundingClientRect();
    if (!p.width || !p.height) return;
    // Same dockS factor as the drag handler: p is measured in the docked
    // room's transform-scaled space, so the bubble's visual size must be
    // too, or this effect re-clamps against phantom bounds and commits a
    // wrongly-yanked position.
    const dockS = panel.offsetWidth ? p.width / panel.offsetWidth : 1;
    const w = el.offsetWidth * scale * dockS;
    const h = el.offsetHeight * scale * dockS;
    const maxX = Math.max(0, (p.width - w - 4) / p.width);
    const maxY = Math.max(0, (p.height - h - 4) / p.height);
    const cx = Math.min(x, maxX);
    const cy = Math.min(y, maxY);
    if (cx !== x || cy !== y) onMove(cx, cy);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scale]);

  const avatar = (
    <div
      className="shrink-0 bg-ink-700 flex items-center justify-center overflow-hidden"
      style={{
        width: 26,
        height: 26,
        borderRadius: 7,
        border: `2px solid ${green ? "#4ade80" : "#536471"}`,
      }}
    >
      <span className="text-white font-bold" style={{ fontSize: 11 }}>
        {name.slice(0, 1).toUpperCase()}
      </span>
    </div>
  );

  return (
    <div
      ref={ref}
      className={cn(
        "group absolute z-20 pointer-events-auto touch-none select-none cursor-grab active:cursor-grabbing transition-opacity duration-300",
        hidden && "opacity-0 pointer-events-none"
      )}
      style={{
        left: `${x * 100}%`,
        top: `${y * 100}%`,
        maxWidth: "74%",
        transform: scale !== 1 ? `scale(${scale})` : undefined,
        transformOrigin: "top left",
      }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
    >
      {minimized ? (
        // Minimized — a small avatar pill; click to restore (stopPropagation on
        // pointerdown so it never starts a drag / fires the activate click).
        <button
          type="button"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={onToggleMinimize}
          aria-label="Expand overlay"
          title="Expand"
          className="block"
        >
          {avatar}
        </button>
      ) : (
        <div
          className="relative rounded-xl border px-2.5 py-1.5 flex items-center gap-2 backdrop-blur-sm"
          style={
            green
              ? {
                  background: "rgba(74,222,128,0.2)",
                  borderColor: "rgba(74,222,128,0.6)",
                }
              : {
                  background: "rgba(0,0,0,0.72)",
                  borderColor: "rgba(83,100,113,0.7)",
                }
          }
        >
          {avatar}
          <div className="flex-1 min-w-0">
            {green ? (
              <>
                <div className="text-[11px] font-extrabold text-green-300 tabular-nums leading-tight">
                  ${item.sc.amountUsd.toFixed(2)}
                  <span className="text-green-200/80 font-semibold ml-1">
                    · @{item.sc.username}
                  </span>
                </div>
                <div className="text-[11px] text-green-100 truncate leading-tight">
                  {item.sc.message}
                </div>
              </>
            ) : (
              <>
                <div className="text-[11px] font-bold text-white truncate leading-tight">
                  {pin?.title}
                  {item.kind === "pinned" && item.item.kind === "post" && (
                    <span className="text-ink-400 font-normal ml-1">
                      @{item.item.username}
                    </span>
                  )}
                </div>
                <div className="text-[11px] text-ink-200 truncate leading-tight">
                  {pin?.sub}
                </div>
              </>
            )}
          </div>

          {/* Hover controls — minimize + close. Pinned to the top-right corner,
              revealed on hover of the bubble. stopPropagation on pointerdown so
              tapping a control never starts a drag. */}
          <div className="absolute -top-2.5 -right-2.5 hidden group-hover:flex items-center gap-1">
            <button
              type="button"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={onToggleMinimize}
              aria-label="Minimize overlay"
              title="Minimize"
              className="h-5 w-5 inline-flex items-center justify-center rounded-full bg-black/80 ring-1 ring-white/20 text-white/85 hover:text-white transition"
            >
              <Minus size={12} aria-hidden />
            </button>
            <button
              type="button"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={onClose}
              aria-label="Close overlay"
              title="Close"
              className="h-5 w-5 inline-flex items-center justify-center rounded-full bg-black/80 ring-1 ring-white/20 text-white/85 hover:text-white transition"
            >
              <X size={12} aria-hidden />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/* ════════════════════════════════════════════════════════════════════
   LOCKED pinned-bubble system (approved 2026-07-12, artifact 806b0267,
   v7-final-lock; heights revised per user 2026-07-10).
   Grammar: 88px slide · rgba(0,0,0,.8) + blur · white/10 inset hairline
   (green + -1px lift on hover) · 48px borderless art · title 13/800 +
   identity pill · sub 10.5 ink-400 · right stat · ⋮.
   Exceptions: the TOKEN bubble is 101px (+15%) with the CREATOR pill in
   the top-right corner and the MC stacked under the ticker beside the
   art; Super Chat is the thinner 70px bubble with the finalized 15px Σ.
   ════════════════════════════════════════════════════════════════════ */

const INK_300 = "#CFD9DE";

/* ── 7-segment LCD — inline SVG, no font. Locked geometry: 100-unit cell,
      56-wide digits, pill segments (rx 7), ghost segments at .09 behind
      every digit, group skewX(-6). ─────────────────────────────────── */
const LCD_SEGS: Record<string, [number, number, number, number]> = {
  A: [10, 0, 36, 14],
  B: [42, 8, 14, 38],
  C: [42, 54, 14, 38],
  D: [10, 86, 36, 14],
  E: [0, 54, 14, 38],
  F: [0, 8, 14, 38],
  G: [10, 43, 36, 14],
};
const LCD_DIGITS: Record<string, string> = {
  "0": "ABCDEF",
  "1": "BC",
  "2": "ABGED",
  "3": "ABCDG",
  "4": "FGBC",
  "5": "AFGCD",
  "6": "AFGEDC",
  "7": "ABC",
  "8": "ABCDEFG",
  "9": "ABCFGD",
};

function SevenSegLCD({
  value,
  color,
  height = 15,
}: {
  value: string;
  color: string;
  height?: number;
}) {
  const CHAR_W = 56;
  const GAP = 14;
  const PAD = 12; // headroom so the skew never clips the leftmost glyph
  const chars = value.split("");
  const w = chars.length * (CHAR_W + GAP) - GAP + PAD * 2;
  return (
    <svg
      viewBox={`0 0 ${w} 100`}
      height={height}
      width={(height * w) / 100}
      aria-hidden
      style={{ display: "block" }}
    >
      <g transform={`translate(${PAD},0) skewX(-6)`}>
        {chars.map((ch, i) => {
          const x = i * (CHAR_W + GAP);
          if (ch === "%") {
            return (
              <g
                key={i}
                transform={`translate(${x},0)`}
                stroke={color}
                strokeWidth={10}
                fill="none"
              >
                <circle cx={13} cy={19} r={11} />
                <circle cx={43} cy={81} r={11} />
                <line x1={5} y1={94} x2={51} y2={6} strokeLinecap="round" />
              </g>
            );
          }
          const on = LCD_DIGITS[ch] ?? "";
          return (
            <g key={i} transform={`translate(${x},0)`} fill={color}>
              {Object.entries(LCD_SEGS).map(([seg, [sx, sy, sw, sh]]) => (
                <rect
                  key={seg}
                  x={sx}
                  y={sy}
                  width={sw}
                  height={sh}
                  rx={7}
                  opacity={on.includes(seg) ? 1 : 0.09}
                />
              ))}
            </g>
          );
        })}
      </g>
    </svg>
  );
}

/* ── identity pill — 7.5/800 uppercase, icon + label colored per type. ── */
type PillType = "creator" | "presale" | "pool" | "market" | "max" | "post";

const PILL_META: Record<
  PillType,
  { icon: string; label: string; color: string; pulse?: boolean }
> = {
  creator: { icon: "◎", label: "CREATOR", color: "#86efac" },
  presale: { icon: "●", label: "PRESALE", color: "#93c5fd", pulse: true },
  pool: { icon: "💧", label: "POOL", color: "#7dd3fc" },
  market: { icon: "📈", label: "MARKET", color: "#fdba74" },
  max: { icon: "✦", label: "MAXX AI", color: "#86efac" },
  // POST wasn't in the locked six — grammar extended to pinned user posts.
  post: { icon: "📌", label: "POST", color: INK_300 },
};

function IdentityPill({ type }: { type: PillType }) {
  const m = PILL_META[type];
  return (
    <span
      className="shrink-0 inline-flex items-center gap-1 uppercase"
      style={{
        fontSize: 7.5,
        fontWeight: 800,
        letterSpacing: "0.12em",
        padding: "2px 6px",
        borderRadius: 5,
        background: "rgba(255,255,255,0.05)",
        boxShadow: "inset 0 0 0 1px rgba(255,255,255,0.1)",
        color: m.color,
        lineHeight: 1.2,
      }}
    >
      <span
        aria-hidden
        className={m.pulse ? "animate-pulse" : undefined}
        style={{ fontSize: 7 }}
      >
        {m.icon}
      </span>
      {m.label}
    </span>
  );
}

/* ── middle-column text lines. IMPORTANT (locked-spec bug fix): truncating
      spans MUST be display:block or the ellipsis silently fails. ────── */
function TitleLine({
  children,
  pill,
  size = 13,
  weight = 800,
  clamp2 = false,
}: {
  children: ReactNode;
  /** Omit when the pill renders elsewhere (token bubble: top-right corner). */
  pill?: PillType;
  size?: number;
  weight?: number;
  /** Two-line question titles (market / Max AI) — fits the 88px bubble. */
  clamp2?: boolean;
}) {
  return (
    <div
      className={clamp2 ? "flex items-start" : "flex items-center"}
      style={{ gap: 6 }}
    >
      <span
        className={clamp2 ? undefined : "truncate"}
        style={{
          display: clamp2 ? "-webkit-box" : "block",
          ...(clamp2
            ? {
                WebkitBoxOrient: "vertical" as const,
                WebkitLineClamp: 2,
                overflow: "hidden",
              }
            : null),
          minWidth: 0,
          fontSize: size,
          fontWeight: weight,
          color: "#fff",
          lineHeight: 1.25,
        }}
      >
        {children}
      </span>
      {pill && <IdentityPill type={pill} />}
    </div>
  );
}

function SubLine({
  children,
  style,
}: {
  children: ReactNode;
  style?: CSSProperties;
}) {
  return (
    <span
      className="truncate"
      style={{
        display: "block",
        fontSize: 10.5,
        color: MUTED,
        marginTop: 3,
        lineHeight: 1.3,
        ...style,
      }}
    >
      {children}
    </span>
  );
}

/* ── 88px bubble shell — hover: green hairline + slight -1px lift. The ⋮
      menu opens at PANEL level (outside this transformed element). ──── */
function PinnedBubble({
  art,
  mid,
  stat,
  underlay,
  corner,
  topLeft,
  height = 88,
  onOpenMenu,
  menuLabel = "Pinned item options",
  rightAction,
  onActivate,
}: {
  art: ReactNode;
  mid: ReactNode;
  stat?: ReactNode;
  /** Absolutely-positioned decor under the content (token wave spark). */
  underlay?: ReactNode;
  /** Pinned to the bubble's top-right corner (token: CREATOR pill). */
  corner?: ReactNode;
  /** Pinned to the bubble's top-LEFT corner (market/pool/presale: kind badge,
   *  per review — badge top-left, ⋮ menu top-right, metric bottom-right). */
  topLeft?: ReactNode;
  /** 88 locked; the token bubble runs 101 (+15%) per user. */
  height?: number;
  onOpenMenu?: (rect: DOMRect) => void;
  menuLabel?: string;
  /** Replaces the ⋮ entirely (the chart-pin card's × unpin). */
  rightAction?: ReactNode;
  /** Clicking the bubble body deep-links into the Decks drawer (the ⋮ / × still
   *  stopPropagation so they never trigger this). */
  onActivate?: () => void;
}) {
  const [hover, setHover] = useState(false);
  const tap = useTapActivate(onActivate);
  return (
    <div className="snap-start snap-always shrink-0 w-full">
      <div
        onMouseEnter={() => setHover(true)}
        onMouseLeave={() => setHover(false)}
        {...tap}
        role={onActivate ? "button" : undefined}
        tabIndex={onActivate ? 0 : undefined}
        className={cn(
          "relative flex items-center overflow-hidden",
          onActivate && "cursor-pointer"
        )}
        style={{
          height,
          borderRadius: 12,
          gap: 12,
          padding: "0 14px",
          background: "rgba(0,0,0,0.8)",
          backdropFilter: "blur(8px)",
          WebkitBackdropFilter: "blur(8px)",
          boxShadow: hover
            ? "inset 0 0 0 1px rgba(74,222,128,0.35)"
            : "inset 0 0 0 1px rgba(255,255,255,0.1)",
          transform: hover ? "translateY(-1px)" : "none",
          transition: "box-shadow 180ms ease, transform 180ms ease",
        }}
      >
        {underlay}
        {corner && (
          <div className="absolute" style={{ top: 8, right: 10, zIndex: 2 }}>
            {corner}
          </div>
        )}
        {topLeft && (
          <div className="absolute" style={{ top: 8, left: 10, zIndex: 3 }}>
            {topLeft}
          </div>
        )}
        {/* 48×48 borderless art canvas. */}
        <div
          className="relative shrink-0 overflow-hidden"
          style={{ width: 48, height: 48, borderRadius: 10 }}
        >
          {art}
        </div>
        <div className="relative flex-1 min-w-0" style={{ paddingRight: 4 }}>
          {mid}
        </div>
        {/* Right column: the stat pins to the TOP-right, the ⋮ menu (or the
            chart card's × unpin) pins to the BOTTOM-right corner. */}
        <div
          className="relative shrink-0 self-stretch flex flex-col items-end justify-between"
          style={{ paddingTop: 11, paddingBottom: 9 }}
        >
          <div
            className="flex flex-col items-end text-right"
            style={{ gap: 2 }}
          >
            {stat}
          </div>
          {rightAction ??
            (onOpenMenu && (
              <button
                type="button"
                aria-label={menuLabel}
                onClick={(e) => {
                  e.stopPropagation();
                  onOpenMenu(e.currentTarget.getBoundingClientRect());
                }}
                className="inline-flex items-center justify-center text-ink-500 hover:text-white transition"
                style={{ width: 20, height: 20 }}
              >
                <MoreVertical size={16} aria-hidden />
              </button>
            ))}
        </div>
      </div>
    </div>
  );
}

/* ⋮ kebab for the top-right corner slot — shared by the pinned market / pool /
   presale / post bubbles (review: "proper 3 dot menu in the top right"). Calls
   `onOpen` (the drawer's Overlay/Unpin/Send-DM sheet) when wired; renders as a
   no-op affordance in the review catalog so the ⋮ is still visible. */
function PinnedMenuBtn({
  onOpen,
  label,
}: {
  onOpen?: (rect: DOMRect) => void;
  label: string;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={(e) => {
        e.stopPropagation();
        onOpen?.(e.currentTarget.getBoundingClientRect());
      }}
      className="inline-flex items-center justify-center text-ink-500 hover:text-white transition"
      style={{ width: 20, height: 20 }}
    >
      <MoreVertical size={16} aria-hidden />
    </button>
  );
}

/* ── 48px art placeholders (canvas/gradient per the locked spec). ────── */

// A static, active-looking green series (up + down movement) for the pinned
// token/chart bubbles — same visual idiom as the cue-card sparklines.
const TOKEN_SPARK = [5, 7, 6, 9, 7, 10, 8, 11, 9, 12, 10, 13];

function TokenArt({ label = "Σ" }: { label?: string }) {
  // TOKEN_SPARK is a constant, not this token's series — it decorates the art
  // only in a demo room; elsewhere the art is the plate and its label.
  const demo = useRoomDemoFurniture();
  return (
    <>
      <div
        className="absolute inset-0 flex items-center justify-center"
        style={{
          background:
            "linear-gradient(135deg, #0e2417 0%, #14532d 55%, #052e16 100%)",
        }}
      >
        <span style={{ fontSize: 20, fontWeight: 900, color: "#86efac" }}>
          {label}
        </span>
      </div>
      {/* Static green line chart hugging the art's bottom edge — the SAME
          app-standard Sparkline used on the cue cards (Pump.fun style): just a
          green line with up/down movement, no sliding/carousel. */}
      {demo && (
        <Sparkline
          points={TOKEN_SPARK}
          strokeWidth={1.5}
          className="absolute inset-x-0 bottom-0 h-4"
        />
      )}
    </>
  );
}

function PresaleArt() {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src="/Anchor.jpg"
      alt=""
      className="absolute inset-0 h-full w-full object-cover"
    />
  );
}

function PoolArt() {
  return (
    <div
      className="absolute inset-0 flex items-center justify-center"
      style={{ background: "linear-gradient(135deg, #082f49, #0c4a6e)" }}
    >
      {/* Overlapping pair coins — GRIND / SOL. */}
      <span
        className="flex items-center justify-center rounded-full"
        style={{
          width: 21,
          height: 21,
          background: "#166534",
          color: "#bbf7d0",
          fontSize: 10,
          fontWeight: 900,
          zIndex: 1,
        }}
      >
        G
      </span>
      <span
        className="flex items-center justify-center rounded-full"
        style={{
          width: 21,
          height: 21,
          background: "#4c1d95",
          color: "#ddd6fe",
          fontSize: 10,
          fontWeight: 900,
          marginLeft: -6,
          boxShadow: "0 0 0 1.5px #0c4a6e",
        }}
      >
        S
      </span>
    </div>
  );
}

function MarketArt() {
  return (
    <div
      className="absolute inset-0 flex items-center justify-center"
      style={{ background: "linear-gradient(135deg, #431407, #7c2d12)" }}
    >
      <span style={{ fontSize: 19 }} aria-hidden>
        📈
      </span>
    </div>
  );
}

/* Matrix-green particle FACE placeholder for Max AI (per the Max vision —
   particle face, not the orb). Hand-placed dots: oval outline + eyes + mouth. */
const MAX_FACE_DOTS: [number, number, number, number][] = [
  // outline (oval)
  [18, 7, 0.9, 0.5],
  [23.5, 8.8, 0.9, 0.5],
  [27.5, 13, 0.9, 0.5],
  [29, 19, 0.9, 0.5],
  [27.5, 25, 0.9, 0.5],
  [23.5, 29.2, 0.9, 0.5],
  [18, 31, 0.9, 0.5],
  [12.5, 29.2, 0.9, 0.5],
  [8.5, 25, 0.9, 0.5],
  [7, 19, 0.9, 0.5],
  [8.5, 13, 0.9, 0.5],
  [12.5, 8.8, 0.9, 0.5],
  // eyes
  [14, 17, 1.6, 1],
  [22, 17, 1.6, 1],
  // mouth
  [14.5, 24, 0.9, 0.9],
  [16.3, 25.3, 0.9, 0.9],
  [18, 25.8, 0.9, 0.9],
  [19.7, 25.3, 0.9, 0.9],
  [21.5, 24, 0.9, 0.9],
  // scatter noise
  [11, 13, 0.55, 0.3],
  [25, 12, 0.55, 0.3],
  [18, 12.5, 0.55, 0.3],
  [15, 21, 0.55, 0.3],
  [21, 21, 0.55, 0.3],
];

function MaxArt() {
  return (
    <div className="absolute inset-0" style={{ background: "#020604" }}>
      <svg
        viewBox="0 0 36 36"
        className="absolute inset-0 h-full w-full"
        aria-hidden
      >
        {MAX_FACE_DOTS.map(([x, y, r, o], i) => (
          <circle key={i} cx={x} cy={y} r={r} fill="#4ade80" opacity={o} />
        ))}
      </svg>
    </div>
  );
}

function LetterArt({ name }: { name: string }) {
  return (
    <div className="absolute inset-0 flex items-center justify-center bg-ink-700">
      <span style={{ fontSize: 18, fontWeight: 800, color: "#fff" }}>
        {name.slice(0, 1).toUpperCase()}
      </span>
    </div>
  );
}

/* ── one pinned bubble per locked type ───────────────────────────────── */
export function PinnedItemBubble({
  item,
  onOpenMenu,
  onOpenDeck,
}: {
  item: PinnedItem;
  onOpenMenu?: (item: OverlayItem, rect: DOMRect) => void;
  /** Clicking the card deep-links into the Decks drawer at the matching item. */
  onOpenDeck?: (target: DeckTarget) => void;
}) {
  const open = onOpenMenu
    ? (rect: DOMRect) => onOpenMenu({ kind: "pinned", item }, rect)
    : undefined;
  const activate = onOpenDeck
    ? () => onOpenDeck(pinnedToTarget(item))
    : undefined;
  switch (item.kind) {
    case "token": {
      const up = item.deltaPct >= 0;
      return (
        <PinnedBubble
          height={101}
          art={<TokenArt />}
          onOpenMenu={open}
          onActivate={activate}
          corner={<IdentityPill type="creator" />}
          mid={
            <>
              <TitleLine>{item.title}</TitleLine>
              {/* MC stacked under the ticker, beside the art (per user). */}
              <div
                className="flex items-center"
                style={{ gap: 6, marginTop: 3 }}
              >
                <span
                  className="tabular-nums"
                  style={{
                    fontSize: 15,
                    fontWeight: 800,
                    color: "#fff",
                    lineHeight: 1.05,
                  }}
                >
                  {item.mc}
                </span>
                {/* 24h change — a colored pill so it reads at a glance. */}
                <span
                  className="tabular-nums"
                  style={{
                    fontSize: 10.5,
                    fontWeight: 800,
                    lineHeight: 1,
                    padding: "1.5px 5px",
                    borderRadius: 5,
                    background: up
                      ? "rgba(74,222,128,0.16)"
                      : "rgba(248,113,113,0.16)",
                    color: up ? "#86efac" : "#fda4af",
                  }}
                >
                  {up ? "▲" : "▼"} {Math.abs(item.deltaPct).toFixed(1)}%
                </span>
                <span
                  style={{
                    fontSize: 8.5,
                    fontWeight: 700,
                    color: "#71717a",
                    letterSpacing: "0.06em",
                    lineHeight: 1,
                  }}
                >
                  MC
                </span>
              </div>
              <SubLine>{item.sub}</SubLine>
            </>
          }
        />
      );
    }
    case "presale":
      return (
        <PinnedBubble
          art={<PresaleArt />}
          onActivate={activate}
          topLeft={<IdentityPill type="presale" />}
          corner={<PinnedMenuBtn onOpen={open} label="Pinned presale options" />}
          mid={
            <>
              <TitleLine>{item.title}</TitleLine>
              <SubLine>
                {item.creator && (
                  <>
                    <span className="font-semibold text-blue-400">
                      @{item.creator}
                    </span>
                    {" · "}
                  </>
                )}
                {item.sub}
              </SubLine>
            </>
          }
          rightAction={
            <div className="flex items-center" style={{ gap: 6 }}>
              <span
                className="text-ink-500 tabular-nums"
                style={{ fontSize: 9, fontWeight: 700 }}
              >
                {item.raised}
              </span>
              <SevenSegLCD
                value={`${item.pct}%`}
                color="rgba(96,165,250,0.62)"
              />
            </div>
          }
        />
      );
    case "pool":
      return (
        <PinnedBubble
          art={<PoolArt />}
          onActivate={activate}
          topLeft={<IdentityPill type="pool" />}
          corner={<PinnedMenuBtn onOpen={open} label="Pinned pool options" />}
          mid={
            <>
              <TitleLine>{item.title}</TitleLine>
              <SubLine>
                {item.creator && (
                  <>
                    <span className="font-semibold text-blue-400">
                      @{item.creator}
                    </span>
                    {" · "}
                  </>
                )}
                {item.sub}
              </SubLine>
            </>
          }
          rightAction={
            <div className="flex items-baseline" style={{ gap: 5 }}>
              <span
                className="text-ink-500"
                style={{ fontSize: 9, fontWeight: 700 }}
              >
                TVL
              </span>
              <span
                className="tabular-nums"
                style={{
                  fontSize: 14,
                  fontWeight: 800,
                  color: "#fff",
                  lineHeight: 1.1,
                }}
              >
                {item.tvl}
              </span>
            </div>
          }
        />
      );
    case "market": {
      // GLOBAL RULE: the % (and side label) are colored by the WINNING side.
      const yes = item.side === "YES";
      const lcd = yes ? "rgba(74,222,128,0.62)" : "rgba(248,113,113,0.62)";
      const label = yes ? "#4ade80" : "#f87171";
      return (
        <PinnedBubble
          art={<MarketArt />}
          onActivate={activate}
          topLeft={<IdentityPill type="market" />}
          corner={<PinnedMenuBtn onOpen={open} label="Pinned market options" />}
          mid={
            <>
              <TitleLine size={11.5} weight={700} clamp2>
                {item.question}
              </TitleLine>
              <SubLine>
                {item.creatorHandle && (
                  <>
                    <span className="font-semibold text-blue-400">
                      @{item.creatorHandle}
                    </span>
                    {" · "}
                  </>
                )}
                {item.sub}
              </SubLine>
            </>
          }
          rightAction={
            <div className="flex items-center" style={{ gap: 5 }}>
              <span style={{ fontSize: 9, fontWeight: 800, color: label }}>
                {item.side}
              </span>
              <SevenSegLCD value={`${item.pct}%`} color={lcd} />
            </div>
          }
        />
      );
    }
    case "max":
      return (
        <PinnedBubble
          art={<MaxArt />}
          onOpenMenu={open}
          onActivate={activate}
          mid={
            <>
              <TitleLine pill="max" size={11.5} weight={700} clamp2>
                {item.question}
              </TitleLine>
              {/* Answer preview behind a 2px green thread-bar. */}
              <SubLine
                style={{
                  borderLeft: "2px solid #4ade80",
                  paddingLeft: 6,
                  color: INK_300,
                }}
              >
                {item.answer}
              </SubLine>
            </>
          }
        />
      );
    case "post":
      return (
        <PinnedBubble
          art={<LetterArt name={item.username} />}
          onActivate={activate}
          corner={<PinnedMenuBtn onOpen={open} label="Pinned post options" />}
          mid={
            <>
              {/* Author line: displayName + affiliate badges, blue @handle · time. */}
              <div
                className="flex items-center"
                style={{ gap: 5, paddingRight: 22 }}
              >
                <span
                  className="truncate"
                  style={{
                    display: "block",
                    minWidth: 0,
                    fontSize: 13,
                    fontWeight: 800,
                    color: "#fff",
                    lineHeight: 1.2,
                  }}
                >
                  {item.displayName}
                </span>
                {item.badges && item.badges.length > 0 && (
                  <BadgeRow badges={item.badges} size={13} />
                )}
                <span
                  className="shrink-0"
                  style={{ fontSize: 11, fontWeight: 700, color: "#60a5fa" }}
                >
                  @{item.username}
                </span>
                <span
                  className="shrink-0"
                  style={{ fontSize: 10.5, color: MUTED }}
                >
                  · {item.createdAtRel}
                </span>
              </div>
              {/* Body — legible: brighter ink + 2-line clamp (was muted 1-line). */}
              <span
                style={{
                  display: "-webkit-box",
                  WebkitBoxOrient: "vertical" as const,
                  WebkitLineClamp: 2,
                  overflow: "hidden",
                  fontSize: 11.5,
                  color: INK_300,
                  marginTop: 3,
                  lineHeight: 1.35,
                }}
              >
                {item.body}
              </span>
            </>
          }
        />
      );
  }
}

/* ── Super Chat bubble — the 52px THIN slide, green ring, finalized Σ. ── */
export function SuperChatCard({
  sc,
  onOpenMenu,
  onRead,
  onExpand,
}: {
  sc: (typeof DRAWER_SUPERCHATS)[number];
  onOpenMenu?: (item: OverlayItem, rect: DOMRect) => void;
  /** Tapping the Σ logo reads THIS Super Chat aloud with Max AI. */
  onRead?: (sc: {
    username: string;
    amountUsd: number;
    message: string;
  }) => void;
  /** Clicking the card BODY opens the full-message modal (NOT the voice — that's
   *  the Σ logo only). */
  onExpand?: (sc: {
    username: string;
    amountUsd: number;
    message: string;
  }) => void;
}) {
  const tap = useTapActivate(
    onExpand
      ? () =>
          onExpand({
            username: sc.username,
            amountUsd: sc.amountUsd,
            message: sc.message,
          })
      : undefined
  );
  return (
    <div className="snap-start snap-always shrink-0 w-full">
      <div
        {...tap}
        role={onExpand ? "button" : undefined}
        tabIndex={onExpand ? 0 : undefined}
        className={cn(
          "relative flex items-center overflow-hidden",
          onExpand && "cursor-pointer"
        )}
        style={{
          height: 70, // 52 × 1.35 per user — height only, contents unchanged
          borderRadius: 12,
          gap: 10,
          padding: "0 12px",
          background: "rgba(10,14,11,0.85)",
          backdropFilter: "blur(8px)",
          WebkitBackdropFilter: "blur(8px)",
          boxShadow: "inset 0 0 0 1px rgba(74,222,128,0.28)",
        }}
      >
        {/* 32px letter avatar. */}
        <div
          className="shrink-0 flex items-center justify-center overflow-hidden"
          style={{
            width: 32,
            height: 32,
            borderRadius: 8,
            background: "#122117",
            boxShadow: "inset 0 0 0 1px rgba(74,222,128,0.35)",
          }}
        >
          <span style={{ fontSize: 13, fontWeight: 800, color: "#86efac" }}>
            {sc.username.slice(0, 1).toUpperCase()}
          </span>
        </div>
        <div className="flex-1 min-w-0">
          <div
            className="flex items-baseline"
            style={{ gap: 5, paddingRight: 44 }}
          >
            <span
              className="tabular-nums shrink-0"
              style={{
                fontSize: 12,
                fontWeight: 800,
                color: "#86efac",
                textShadow: "0 0 8px rgba(74,222,128,0.45)",
              }}
            >
              ${sc.amountUsd.toFixed(2)}
            </span>
            <span
              className="truncate"
              style={{
                display: "block",
                minWidth: 0,
                fontSize: 11,
                fontWeight: 600,
                color: MUTED,
              }}
            >
              · @{sc.username}
            </span>
            {sc.warn && (
              <span className="shrink-0" style={{ fontSize: 9 }} aria-hidden>
                ⚠️
              </span>
            )}
          </div>
          {/* Two-line clamp — the 70px bubble fits a second message line
              (display:-webkit-box; inline spans silently drop the ellipsis). */}
          <span
            style={{
              display: "-webkit-box",
              WebkitBoxOrient: "vertical" as const,
              WebkitLineClamp: 2,
              overflow: "hidden",
              fontSize: 11,
              color: INK_300,
              marginTop: 2,
              paddingRight: 44,
              lineHeight: 1.35,
            }}
          >
            {sc.message}
          </span>
        </div>

        {/* Σ (Max AI) logo — FINAL spec: 15px tile, radius 5, black bg, 1.5px
            green ring + glow, 11px SVG glyph. Tapping it manually reads THIS
            Super Chat aloud with Max AI (bypasses the auto-read toggle — an
            explicit tap is consent). Falls back to a decorative badge when no
            read handler is wired. */}
        {onRead ? (
          <button
            type="button"
            aria-label="Read this Super Chat aloud with Maxx AI"
            title="Read aloud with Maxx AI"
            onClick={(e) => {
              e.stopPropagation();
              onRead({
                username: sc.username,
                amountUsd: sc.amountUsd,
                message: sc.message,
              });
            }}
            className="absolute flex items-center justify-center transition active:scale-90 hover:brightness-125"
            style={{
              top: 7,
              right: 8,
              width: 15,
              height: 15,
              borderRadius: 5,
              background: "#000",
              color: "#86efac",
              zIndex: 3,
              boxShadow:
                "0 0 0 1.5px #4ade80, 0 0 6px rgba(74,222,128,0.45), inset 0 0 3px rgba(74,222,128,0.2)",
            }}
          >
            <svg
              viewBox="0 0 100 100"
              width={11}
              height={11}
              style={{ display: "block" }}
              aria-hidden
            >
              <text
                x={50}
                y={48}
                textAnchor="middle"
                dominantBaseline="central"
                fontSize={100}
                fontWeight={900}
                fontFamily="Inter, sans-serif"
                fill="currentColor"
              >
                Σ
              </text>
            </svg>
          </button>
        ) : (
          <span
            aria-hidden
            className="absolute flex items-center justify-center"
            style={{
              top: 7,
              right: 8,
              width: 15,
              height: 15,
              borderRadius: 5,
              background: "#000",
              color: "#86efac",
              boxShadow:
                "0 0 0 1.5px #4ade80, 0 0 6px rgba(74,222,128,0.45), inset 0 0 3px rgba(74,222,128,0.2)",
            }}
          >
            <svg
              viewBox="0 0 100 100"
              width={11}
              height={11}
              style={{ display: "block" }}
            >
              <text
                x={50}
                y={48}
                textAnchor="middle"
                dominantBaseline="central"
                fontSize={100}
                fontWeight={900}
                fontFamily="Inter, sans-serif"
                fill="currentColor"
              >
                Σ
              </text>
            </svg>
          </span>
        )}

        {/* Vertical ⋮ — bottom-right, above the message text. Matches the
            Pinned-item cards' ⋮ so both drawer pagers share one menu style,
            including the rule that no handler means no ⋮ (never a button
            that taps into nothing). */}
        {onOpenMenu && (
          <button
            type="button"
            aria-label="Super chat options"
            onClick={(e) => {
              e.stopPropagation();
              onOpenMenu(
                { kind: "superchat", sc },
                e.currentTarget.getBoundingClientRect()
              );
            }}
            className="absolute inline-flex items-center justify-center rounded text-ink-500 hover:text-white hover:bg-white/10 transition"
            style={{ bottom: 4, right: 6, width: 20, height: 20, zIndex: 2 }}
          >
            <MoreVertical size={15} aria-hidden />
          </button>
        )}
      </div>
    </div>
  );
}

/* Pinned CHART card (chart pin-dot) — restyled onto the same 88px grammar
   so it doesn't break the carousel's visual rhythm; × unpins. */
export function ChartPinCard({
  ticker,
  onUnpin,
  onActivate,
}: {
  ticker: string;
  onUnpin: () => void;
  /** Clicking the card jumps to that ticker's chart in the DEX drawer. */
  onActivate?: () => void;
}) {
  return (
    <PinnedBubble
      art={
        <div
          className="absolute inset-0"
          style={{
            background: "linear-gradient(160deg,#0c1a13 0%,#08120c 100%)",
            boxShadow: "inset 0 0 0 1px rgba(74,222,128,0.18)",
          }}
        >
          {/* An ACTUAL small green line chart as the graphic (per review): the
              standard green Sparkline filled across the whole 48px art canvas,
              not a ticker-letter tile with a sparkline strip stuck at the base. */}
          <Sparkline
            points={TOKEN_SPARK}
            strokeWidth={1.75}
            className="absolute inset-x-1.5 inset-y-2"
          />
        </div>
      }
      corner={<IdentityPill type="creator" />}
      onActivate={onActivate}
      mid={
        <>
          <TitleLine>${ticker}</TitleLine>
          <SubLine>Live chart pinned to the room</SubLine>
        </>
      }
      rightAction={
        // × (not a ⋮): this control unpins IMMEDIATELY. Wearing the sibling
        // cards' kebab icon for a destructive one-shot was the surprise —
        // the icon now matches the behavior the code always had.
        <button
          type="button"
          aria-label={`Unpin ${ticker} chart`}
          title={`Unpin ${ticker} chart`}
          onClick={(e) => {
            e.stopPropagation();
            onUnpin();
          }}
          className="relative shrink-0 -mr-1 inline-flex items-center justify-center rounded-md text-ink-500 hover:text-white transition"
          style={{ width: 20, height: 28 }}
        >
          <X size={15} aria-hidden />
        </button>
      }
    />
  );
}

/* One-card-at-a-time horizontal pager. Swipes on touch; on desktop it also
   supports mouse drag-to-scroll and clickable dots (the scrollbar is hidden
   by `pump-max-feed`, so there'd otherwise be nothing to grab). Each section
   swipes independently; the drawer never scrolls vertically. */
function Carousel({ count, children }: { count: number; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState(0);
  const drag = useRef({ down: false, moved: false, startX: 0, startScroll: 0 });

  // Slide positions come from the DOM, NOT clientWidth: the strip has a flex
  // gap (and horizontal padding), so the real stride is width + gap. Using
  // clientWidth landed every goTo a few px off its mandatory snap point —
  // Chrome then wedges off-snap and silently drops later smooth scrollTo()s.
  const stride = (el: HTMLDivElement) => {
    const kids = el.children;
    return kids.length > 1
      ? (kids[1] as HTMLElement).offsetLeft -
          (kids[0] as HTMLElement).offsetLeft
      : Math.max(1, el.clientWidth);
  };
  const slideLeft = (el: HTMLDivElement, i: number) => {
    const kids = el.children;
    if (!kids.length) return 0;
    const first = (kids[0] as HTMLElement).offsetLeft;
    const kid = kids[Math.max(0, Math.min(kids.length - 1, i))] as HTMLElement;
    return kid.offsetLeft - first;
  };
  const indexAt = (el: HTMLDivElement) =>
    Math.round(el.scrollLeft / stride(el));

  const syncActive = () => {
    const el = ref.current;
    if (!el) return;
    setActive(Math.max(0, Math.min(count - 1, indexAt(el))));
  };

  // rAF tween instead of scrollTo({behavior:"smooth"}): native smooth scroll
  // is a silent no-op in some Chromium environments (and instant under
  // reduced-motion), which left the dots dead. Snap is suspended for the
  // tween so mandatory snapping doesn't fight the intermediate positions.
  const anim = useRef<number | null>(null);
  const animateTo = (el: HTMLDivElement, left: number) => {
    if (anim.current !== null) cancelAnimationFrame(anim.current);
    const from = el.scrollLeft;
    const delta = left - from;
    if (Math.abs(delta) < 1) return;
    const t0 = performance.now();
    const D = 260;
    el.style.scrollSnapType = "none";
    const step = (t: number) => {
      const p = Math.min(1, (t - t0) / D);
      el.scrollLeft = from + delta * (1 - Math.pow(1 - p, 3));
      if (p < 1) {
        anim.current = requestAnimationFrame(step);
      } else {
        anim.current = null;
        el.style.scrollSnapType = "";
      }
    };
    anim.current = requestAnimationFrame(step);
  };
  const goTo = (i: number) => {
    const el = ref.current;
    if (!el) return;
    animateTo(el, slideLeft(el, i));
  };

  // Mouse wheel → horizontal scroll. Attached natively (non-passive) so we
  // can preventDefault the page scroll; snaps to the nearest card after the
  // wheel stops.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let snapBack: number | null = null;
    const onWheel = (e: WheelEvent) => {
      if (el.scrollWidth <= el.clientWidth) return;
      const delta =
        Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      if (delta === 0) return;
      e.preventDefault();
      el.style.scrollSnapType = "none";
      el.scrollLeft += delta;
      if (snapBack) window.clearTimeout(snapBack);
      snapBack = window.setTimeout(() => {
        el.style.scrollSnapType = "";
        const kids = el.children;
        const strideW =
          kids.length > 1
            ? (kids[1] as HTMLElement).offsetLeft -
              (kids[0] as HTMLElement).offsetLeft
            : Math.max(1, el.clientWidth);
        const i = Math.max(
          0,
          Math.min(kids.length - 1, Math.round(el.scrollLeft / strideW))
        );
        const first = kids.length ? (kids[0] as HTMLElement).offsetLeft : 0;
        const left = kids.length
          ? (kids[i] as HTMLElement).offsetLeft - first
          : 0;
        animateTo(el, left);
      }, 120);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      el.removeEventListener("wheel", onWheel);
      if (snapBack) window.clearTimeout(snapBack);
      // Cancel any in-flight tween rAF so it can't run after unmount.
      if (anim.current !== null) cancelAnimationFrame(anim.current);
    };
  }, []);

  // Re-clamp the active index + scroll offset whenever the item count changes
  // (e.g. a pinned chart is unpinned) — the browser has already clamped
  // scrollLeft to the new content, so snap to the nearest remaining card and
  // fix the active dot, which otherwise stays past the end (no dot lit).
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const max = Math.max(0, count - 1);
    const i = Math.min(indexAt(el), max);
    el.scrollLeft = slideLeft(el, i);
    setActive(i);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [count]);

  return (
    <>
      <div
        ref={ref}
        onScroll={syncActive}
        onPointerDown={(e) => {
          // Mouse-drag only; touch uses native scrolling. No pointer capture
          // + a small threshold so taps on the 3-dot / cards still fire.
          if (e.pointerType === "touch") return;
          const el = ref.current;
          if (!el) return;
          drag.current = {
            down: true,
            moved: false,
            startX: e.clientX,
            startScroll: el.scrollLeft,
          };
        }}
        onPointerMove={(e) => {
          if (!drag.current.down) return;
          const el = ref.current;
          if (!el) return;
          const dx = e.clientX - drag.current.startX;
          if (!drag.current.moved && Math.abs(dx) < 4) return;
          drag.current.moved = true;
          el.style.scrollSnapType = "none";
          el.scrollLeft = drag.current.startScroll - dx;
        }}
        onPointerUp={() => {
          if (!drag.current.down) return;
          const wasMoved = drag.current.moved;
          drag.current.down = false;
          const el = ref.current;
          if (!el) return;
          if (wasMoved) {
            el.style.scrollSnapType = "";
            goTo(indexAt(el));
          }
        }}
        onPointerLeave={() => {
          drag.current.down = false;
        }}
        className="flex gap-2 overflow-x-auto snap-x snap-mandatory pump-max-feed select-none cursor-grab active:cursor-grabbing"
        style={{
          overscrollBehaviorX: "contain",
          scrollSnapType: "x mandatory",
        }}
      >
        {children}
      </div>
      {count > 1 && (
        <div className="flex items-center justify-center gap-1.5 mt-2">
          {Array.from({ length: count }).map((_, i) => (
            <button
              key={i}
              type="button"
              aria-label={`Go to item ${i + 1}`}
              onClick={() => goTo(i)}
              className="rounded-full transition-all duration-200"
              style={{
                width: i === active ? 14 : 6,
                height: 6,
                padding: 0,
                border: "none",
                cursor: "pointer",
                background: i === active ? "#86efac" : "rgba(255,255,255,0.3)",
              }}
            />
          ))}
        </div>
      )}
    </>
  );
}

/* ── Token-linked drawer tabs (top-right icon strip) ──────────────────── */

type DrawerTab = "drawer" | "callouts" | "trades" | "metrics";
const DRAWER_TABS: { id: DrawerTab; label: string; icon: typeof Inbox }[] = [
  { id: "drawer", label: "Drawer", icon: Inbox },
  { id: "callouts", label: "Callouts", icon: Megaphone },
  { id: "trades", label: "Recent Trades", icon: ArrowLeftRight },
  { id: "metrics", label: "Metrics", icon: BarChart3 },
];

// Deterministic 0..1 stream seeded off a string (SSR-stable — no Math.random).
function seededStream(seed: string, n: number): number[] {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  h = h || 1;
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    h = (h * 1103515245 + 12345) >>> 0;
    out.push((h % 1_000_000) / 1_000_000);
  }
  return out;
}

const B58 = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz123456789";
// A deterministic base58-looking wallet stub, abbreviated (7xKq…9fPa).
function fakeWallet(seed: string): string {
  const r = seededStream(seed, 8);
  const pick = (v: number) => B58[Math.floor(v * B58.length)];
  return `${r.slice(0, 4).map(pick).join("")}…${r.slice(4, 8).map(pick).join("")}`;
}

function fmtUsdCompact(n: number): string {
  if (n >= 1e9) return `$${(n / 1e9).toFixed(2)}B`;
  if (n >= 1e6) return `$${(n / 1e6).toFixed(2)}M`;
  if (n >= 1e3) return `$${(n / 1e3).toFixed(1)}K`;
  return `$${Math.round(n)}`;
}
function fmtInt(n: number): string {
  return n.toLocaleString();
}

// Derive the full metrics set from the token — real fields where the fixture
// has them (mcap / volume / holders / socials / change), the rest seeded off
// the mint so each token reads distinct but stable.
// Known-holder @handles for the Top holders roster (paired with a seeded
// pravatar + org badges). Dev / LP rows stay anonymous wallets.
const HOLDER_HANDLES = [
  "nightshade",
  "voltage",
  "kyber_blue",
  "papa_solana",
  "calypsa",
  "marina_q",
  "rookwave",
  "delta_one",
  "junipr",
  "stormrider",
];
function deriveTokenMetrics(token: FakeSigmaLaunch, demo: boolean) {
  // Holder ROWS are seeded fiction (invented handles, invented balances,
  // some wearing gold checks). The numeric metrics below are derived from
  // the token itself and stay; only the invented people are withheld —
  // see the holders array at the end of this function.
  const r = seededStream(token.mint, 34);
  const devPct = +(1 + r[0] * 7).toFixed(1); // 1.0–8.0%
  const devSold = r[1] > 0.62;
  const devSoldPct = devSold ? Math.round(15 + r[2] * 70) : 0;
  const holders = token.holders;
  const unique = Math.round(holders * (0.78 + r[3] * 0.17)); // 78–95%
  const clusters = Math.round(r[4] * 4); // 0–4
  const snipers = Math.round(r[5] * 22); // 0–22
  const liquidityUsd = Math.round(token.marketCapUsd * (0.08 + r[6] * 0.14));
  const nameStart = Math.floor(r[14] * HOLDER_HANDLES.length);
  const topHolders = Array.from({ length: 6 }, (_, i) => {
    const pct = +Math.max(
      0.4,
      (7.5 - i * 1.1) * (0.55 + r[7 + i] * 0.7)
    ).toFixed(1);
    const tag =
      i === 0 && r[13] > 0.5
        ? "LP"
        : i === 1 && devPct > 4
          ? "Dev"
          : pct > 4
            ? "Whale"
            : null;
    // Identity: Dev / LP holders stay anon wallets; most others are known
    // @handles with seeded org badges (gold check / Δ affiliate).
    // The invented @handle (and the seeded gold check / Δ that ride with
    // it) only exist in a demo room (`demo`, the room's demoFurniture).
    // Otherwise every row stays an anonymous wallet — the numbers are
    // token-derived, but attaching a fabricated PERSON to them, badged as
    // verified, is the part that lies.
    const named =
      demo && tag !== "Dev" && tag !== "LP" && r[20 + i] > 0.22;
    const username = named
      ? HOLDER_HANDLES[(nameStart + i) % HOLDER_HANDLES.length]
      : null;
    const bs = r[26 + i]; // badge seed
    const badges: UserBadge[] = named
      ? [
          ...(bs > 0.4
            ? [
                {
                  orgSlug: "sigma",
                  orgName: "Sigma",
                  badgeUrl: null,
                  goldCheck: true,
                },
              ]
            : []),
          ...(bs > 0.68
            ? [
                {
                  kind: "DELTA" as const,
                  orgSlug: "sigma",
                  orgName: "Sigma",
                  badgeUrl: null,
                },
              ]
            : []),
        ]
      : [];
    return {
      wallet: fakeWallet(`${token.mint}-h${i}`),
      pct,
      tag,
      username,
      badges,
    };
  });
  return {
    devPct,
    devSold,
    devSoldPct,
    holders,
    unique,
    clusters,
    snipers,
    liquidityUsd,
    topHolders,
    marketCapUsd: token.marketCapUsd,
    volumeUsd24h: token.volumeUsd24h,
    change24h: token.change24h,
  };
}

// A compact label/value stat tile.
function MetricStat({
  label,
  value,
  tone = "default",
}: {
  label: string;
  value: string;
  tone?: "default" | "green" | "rose";
}) {
  return (
    <div className="rounded-lg border border-ink-700 bg-ink-950/60 px-2.5 py-1.5">
      <div className="text-[9px] font-bold uppercase tracking-wide text-ink-500">
        {label}
      </div>
      <div
        className={cn(
          "text-[13px] font-extrabold tabular-nums leading-tight mt-0.5",
          tone === "green"
            ? "text-green-300"
            : tone === "rose"
              ? "text-rose-300"
              : "text-white"
        )}
      >
        {value}
      </div>
    </div>
  );
}

function LinkChip({
  icon: Icon,
  label,
  href,
}: {
  icon: typeof Globe;
  label: string;
  href?: string;
}) {
  const enabled = !!href;
  const cls =
    "inline-flex items-center gap-1.5 h-7 px-2.5 rounded-lg border text-[11px] font-bold transition";
  const inner = (
    <>
      <Icon size={12} className="shrink-0" />
      {label}
    </>
  );
  return enabled ? (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className={cn(
        cls,
        "border-ink-700 bg-ink-800/70 text-ink-100 hover:text-white hover:border-white/30"
      )}
    >
      {inner}
    </a>
  ) : (
    <span
      className={cn(
        cls,
        "border-ink-800 bg-ink-900/60 text-ink-600 cursor-not-allowed"
      )}
      aria-disabled
      title="Not linked"
    >
      {inner}
    </span>
  );
}

function SectionLabel({ children }: { children: ReactNode }) {
  return (
    <div className="text-[10px] font-extrabold uppercase tracking-widest text-ink-400 mb-1.5 px-0.5">
      {children}
    </div>
  );
}

// METRICS tab — the full token intel readout.
function TokenMetricsPanel({
  token,
  onOpenMenu,
}: {
  token: FakeSigmaLaunch;
  onOpenMenu: (rect: DOMRect, label: string) => void;
}) {
  // Liquidity, unique holders, the dev wallet, the cluster / sniper scan and
  // the top-holder rows are SEEDED off the mint (no indexer behind them), so
  // they render only in a demo room; elsewhere they read "—" / not indexed,
  // and the token's own market figures stand alone.
  const demo = useRoomDemoFurniture();
  const m = deriveTokenMetrics(token, demo);
  const changePos = m.change24h >= 0;
  // USD-first, at THIS token's OWN chain's rate. BondingBar used to multiply
  // by useSolUsd() itself — correct only while every launch was on Solana, and
  // FakeSigmaLaunch.chain can be "robinhood". `raisedSol`/`graduationSol` on a
  // fixture are whole native coins of that chain, so the conversion is the
  // rate; the naming is the fixture's, not a claim about the unit.
  const metricsChain = toFeeChain(token.chain);
  const { price: metricsNativeUsd } = useNativeUsd(metricsChain);
  const curveRaised =
    token.raisedSol == null
      ? null
      : { usd: metricsNativeUsd != null ? token.raisedSol * metricsNativeUsd : null };
  const curveRemaining =
    token.raisedSol == null || !(token.graduationSol > 0)
      ? null
      : {
          usd:
            metricsNativeUsd != null
              ? Math.max(0, token.graduationSol - token.raisedSol) * metricsNativeUsd
              : null,
        };
  return (
    <div className="h-full overflow-y-auto pr-0.5 space-y-3">
      {/* Curve / ATH — the real BondingBar (TradeViewV2's), controlled by
          the house bonding formula, flipping to its gold ATH treatment once
          graduated. fliers=false: its milestone diamond portal targets the
          TV2 header and would paint over the room at z-[300]. athValue only
          renders when the token carries a REAL ATH — never fabricated. */}
      <section>
        <SectionLabel>
          {token.phase === "graduated" ? "All-time high" : "Bonding curve"}
        </SectionLabel>
        <BondingBar
          seed={token.mint}
          mode={token.phase === "graduated" ? "ath" : "bonding"}
          progress={token.phase === "graduated" ? null : bondingPctOf(token)}
          raised={curveRaised}
          remaining={curveRemaining}
          athValue={
            token.athUsd != null && token.athUsd > 0
              ? fmtUsdCompact(token.athUsd)
              : undefined
          }
          fliers={false}
        />
      </section>
      {/* Market row */}
      <section>
        <SectionLabel>Market</SectionLabel>
        <div className="grid grid-cols-2 gap-1.5">
          <MetricStat
            label="Market cap"
            value={fmtUsdCompact(m.marketCapUsd)}
          />
          <MetricStat
            label="Liquidity"
            value={demo ? fmtUsdCompact(m.liquidityUsd) : "—"}
          />
          <MetricStat
            label="24h volume"
            value={fmtUsdCompact(m.volumeUsd24h)}
          />
          <MetricStat
            label="24h change"
            value={`${changePos ? "+" : ""}${m.change24h.toFixed(1)}%`}
            tone={changePos ? "green" : "rose"}
          />
        </div>
      </section>

      {/* Holders + safety */}
      <section>
        <SectionLabel>Holders &amp; safety</SectionLabel>
        <div className="grid grid-cols-2 gap-1.5">
          <div className="rounded-lg border border-ink-700 bg-ink-950/60 px-2.5 py-1.5">
            <div className="flex items-center gap-1 text-[9px] font-bold uppercase tracking-wide text-ink-500">
              <Users size={10} /> Holders
            </div>
            <div className="text-[13px] font-extrabold tabular-nums text-white leading-tight mt-0.5">
              {fmtInt(m.holders)}
            </div>
            {demo && (
              <div className="text-[10px] text-ink-400 tabular-nums">
                {fmtInt(m.unique)} unique
              </div>
            )}
          </div>
          <div className="rounded-lg border border-ink-700 bg-ink-950/60 px-2.5 py-1.5">
            <div className="flex items-center gap-1 text-[9px] font-bold uppercase tracking-wide text-ink-500">
              <Wallet size={10} /> Dev wallet
            </div>
            <div className="text-[13px] font-extrabold tabular-nums text-white leading-tight mt-0.5">
              {demo ? `${m.devPct}%` : "—"}
            </div>
            {demo ? (
              <div
                className={cn(
                  "text-[10px] font-bold tabular-nums",
                  m.devSold ? "text-rose-300" : "text-green-300"
                )}
              >
                {m.devSold ? `Sold ${m.devSoldPct}%` : "Holding · not sold"}
              </div>
            ) : (
              <div className="text-[10px] text-ink-500">Not indexed yet</div>
            )}
          </div>
          <div className="rounded-lg border border-ink-700 bg-ink-950/60 px-2.5 py-1.5 col-span-2 flex items-center gap-2">
            <Crosshair size={13} className="text-orange-300 shrink-0" />
            {!demo ? (
              <div className="flex-1 text-[11px] font-bold text-ink-400">
                Cluster &amp; sniper scan not indexed yet
              </div>
            ) : (
              <>
                <div className="flex-1 text-[11px] font-bold text-ink-100">
                  {m.clusters} cluster{m.clusters === 1 ? "" : "s"} · {m.snipers}{" "}
                  sniper{m.snipers === 1 ? "" : "s"} detected
                </div>
                <span
                  className={cn(
                    "text-[10px] font-extrabold uppercase tracking-wider px-1.5 py-0.5 rounded",
                    m.clusters + (m.snipers > 12 ? 1 : 0) >= 3
                      ? "bg-rose-500/15 text-rose-300"
                      : m.clusters >= 1 || m.snipers > 6
                        ? "bg-amber-500/15 text-amber-300"
                        : "bg-green-500/15 text-green-300"
                  )}
                >
                  {m.clusters + (m.snipers > 12 ? 1 : 0) >= 3
                    ? "High"
                    : m.clusters >= 1 || m.snipers > 6
                      ? "Watch"
                      : "Clean"}
                </span>
              </>
            )}
          </div>
        </div>
      </section>

      {/* Links */}
      <section>
        <SectionLabel>Links</SectionLabel>
        <div className="flex flex-wrap gap-1.5">
          <LinkChip
            icon={Globe}
            label="Website"
            href={token.socials?.website}
          />
          <LinkChip icon={Twitter} label="X" href={token.socials?.twitter} />
          <LinkChip
            icon={Send}
            label="Telegram"
            href={token.socials?.telegram}
          />
          <LinkChip icon={MessageSquare} label="Discord" href={undefined} />
        </div>
      </section>

      {/* Top holders — each row: rank · square-rounded PFP · @handle (+ gold
          check / Δ affiliate badges) · truncated wallet · % held. */}
      <section>
        <SectionLabel>Top holders</SectionLabel>
        <div className="rounded-lg border border-ink-700 bg-ink-950/60 divide-y divide-white/5">
          {!demo && (
            <div className="px-2 py-3 text-center text-[11px] text-ink-500">
              Top holders aren&apos;t indexed in rooms yet.
            </div>
          )}
          {(demo ? m.topHolders : []).map((h, i) => (
            <div
              key={h.wallet + i}
              className="flex items-center gap-2 px-2 py-1.5"
              title={`#${i + 1} · ${h.wallet}`}
            >
              <span className="w-3.5 text-[10px] font-extrabold tabular-nums text-ink-500 text-right shrink-0">
                {i + 1}
              </span>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={pravatarFor(h.username ?? h.wallet, 64)}
                alt=""
                aria-hidden
                loading="lazy"
                decoding="async"
                className="shrink-0 rounded-md object-cover bg-ink-900"
                style={{ width: 26, height: 26 }}
              />
              <div className="min-w-0 flex-1 flex flex-col leading-tight">
                <span className="flex items-center min-w-0 text-[12px] font-extrabold text-white">
                  <span className="truncate">
                    {h.username ? `@${h.username}` : h.wallet}
                  </span>
                  {h.badges.length > 0 && (
                    <BadgeRow badges={h.badges} size={12} />
                  )}
                </span>
                {h.username && (
                  <span className="font-mono text-[10px] text-ink-500 truncate">
                    {h.wallet}
                    {h.tag ? ` · ${h.tag}` : ""}
                  </span>
                )}
              </div>
              {!h.username && h.tag && (
                <span
                  className={cn(
                    "shrink-0 text-[9px] font-extrabold uppercase tracking-wider px-1.5 py-0.5 rounded",
                    h.tag === "Dev"
                      ? "bg-rose-500/15 text-rose-300"
                      : h.tag === "LP"
                        ? "bg-sky-500/15 text-sky-300"
                        : "bg-white/10 text-ink-200"
                  )}
                >
                  {h.tag}
                </span>
              )}
              <span className="shrink-0 text-[12px] font-extrabold tabular-nums text-white">
                {h.pct}%
              </span>
              <ItemMenuBtn
                onOpen={(rect) =>
                  onOpenMenu(rect, h.username ? `@${h.username}` : h.wallet)
                }
              />
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

/* ── Shared 5-option ⋮ menu for the Callouts + Recent Trades rows ──────── */

// The single per-row action menu — Post · Quote Post · Send via DM · Pin ·
// Overlay (Overlay is the green broadcast action, set off by a divider, same
// grammar as the room's other menus). Anchored in drawer coordinates + rendered
// at drawer level so it's never clipped by the scrollers.
const TOKEN_ROW_ACTIONS: {
  key: string;
  label: string;
  icon: typeof Repeat2;
}[] = [
  { key: "post", label: "Post", icon: Repeat2 },
  { key: "quote", label: "Quote Post", icon: Quote },
  { key: "dm", label: "Send via DM", icon: Send },
  { key: "pin", label: "Pin", icon: Pin },
];

// The ⋮ trigger — reports its rect so the shared menu anchors beside it.
function ItemMenuBtn({ onOpen }: { onOpen: (rect: DOMRect) => void }) {
  return (
    <button
      type="button"
      aria-label="Options"
      aria-haspopup="menu"
      onClick={(e) => {
        e.stopPropagation();
        onOpen(e.currentTarget.getBoundingClientRect());
      }}
      className="h-7 w-7 shrink-0 -mr-1 rounded-full inline-flex items-center justify-center text-ink-400 hover:text-white hover:bg-white/10 transition"
    >
      <MoreVertical size={15} />
    </button>
  );
}

function TokenItemMenu({
  style,
  onAction,
  onClose,
  canBroadcast,
}: {
  style: CSSProperties;
  onAction: (key: string) => void;
  onClose: () => void;
  /** Audience-gating rule: Pin + Overlay are broadcast grammar — host/mod
   *  only, same as CardActionSheet's canBroadcast wiring. */
  canBroadcast: boolean;
}) {
  const rows = canBroadcast
    ? TOKEN_ROW_ACTIONS
    : TOKEN_ROW_ACTIONS.filter((a) => a.key !== "pin");
  return (
    <>
      <div className="absolute inset-0 z-40" onClick={onClose} aria-hidden />
      <div
        role="menu"
        className="absolute z-50 min-w-[184px] rounded-xl border border-white/15 shadow-2xl py-1"
        style={{ ...style, background: "#242429" }}
      >
        {rows.map(({ key, label, icon: Icon }) => (
          <button
            key={key}
            type="button"
            role="menuitem"
            onClick={() => onAction(key)}
            className="w-full flex items-center gap-2.5 px-3 py-2 text-[13px] font-semibold text-ink-100 hover:bg-white/10 transition text-left"
          >
            <Icon size={15} className="text-ink-300 shrink-0" />
            {label}
          </button>
        ))}
        {canBroadcast && (
          <>
            <div className="my-1 mx-2 h-px bg-white/10" aria-hidden />
            <button
              type="button"
              role="menuitem"
              onClick={() => onAction("overlay")}
              className="w-full flex items-center gap-2.5 px-3 py-2 text-[13px] font-semibold text-green-300 hover:bg-green-500/10 transition text-left"
            >
              <PictureInPicture2 size={15} className="text-green-300 shrink-0" />
              Overlay
            </button>
          </>
        )}
      </div>
    </>
  );
}

// CALLOUTS tab — matches the app-wide CalloutsList card design (square-rounded
// PFP · @handle · "called at $X MC · age" · multiplier badge · diamond reward),
// with the room's 5-option ⋮ menu on the end.
/* ⚠️ deriveCallouts IS DELETED (founder 2026-08-16: "real callouts from the
   backend, not mock data"). It produced eight seeded rows — invented handles
   from a CALLER_NAMES table, pravatar stock photos, no thesis — gated on
   DEMO_MODE, so the Callouts surface showed made-up callers behind the flag
   and an empty list with it off. TokenCalloutsPanel now reads the app's own
   callout system through useTv2Callouts. */

/** Heart on a callout — the app-wide diamond reward, not a local counter.
 *
 *  ⚠️ IT MOUNTS THE SHARED BUS, it does not re-implement it. `rewards
 *  .rewardFromHeart` is the same call PostCard, BountyCard and the live cards
 *  make: the heart flutters, the ◆ chip explodes, one diamond flies to the
 *  viewer's counter and one to the creator. The DIRECTION the founder asked for
 *  — down and left — is emergent rather than authored: the provider picks the
 *  last VISIBLE registered counter, which is the bottom-left nav PTS pill.
 *
 *  The bus is NULL outside a DiamondRewardsProvider, so every call is
 *  optional-chained — a surface that does not mount it gets no FX rather than
 *  a crash.
 *
 *  `canPersist` is the honesty gate. `deriveCallouts` rows are seeded fiction
 *  with ids like "<mint>-call-3" that match no Callout row, and the demo
 *  by-mint path returns "demo-callout-…" ids that match none either. Hearting
 *  those must not POST: the route would 404, and minting real diamonds against
 *  invented content is precisely the class of bug this codebase has spent the
 *  day removing. Fixture rows still animate — the FX is local and costs
 *  nothing — they simply never call the server. */
function CalloutHeartButton({
  calloutId,
  handle,
  canPersist,
  initialHearts,
}: {
  calloutId: string;
  handle: string;
  canPersist: boolean;
  /** Baseline count off the wire (Callout.heartCount / the demo seed).
   *  Null when the wire predates the field — the count is then simply not
   *  printed rather than shown as a fabricated 0. */
  initialHearts: number | null;
}) {
  const rewards = useDiamondRewards();
  const btnRef = useRef<HTMLButtonElement>(null);
  const [hearted, setHearted] = useState(false);
  // Optimistic +1 on the reader's own tap — the server's increment rides the
  // same POST the tap already sends.
  const count = initialHearts != null ? initialHearts + (hearted ? 1 : 0) : null;

  const fire = () => {
    if (hearted) return;
    setHearted(true);
    // App-standard 60-minute window, claimed only once the tap can actually
    // animate — so a tap that would have been swallowed never burns it.
    const heartRect = btnRef.current?.getBoundingClientRect() ?? null;
    // The bus REQUIRES an origin rect (DiamondRewards.tsx:125) — without one
    // there is nowhere for the diamond to fly FROM, so skip the FX rather than
    // cast a null through and have it launch from 0,0.
    if (heartRect && claimHeartReward(heartRewardKey("callout", calloutId, null))) {
      rewards?.rewardFromHeart({
        heartRect,
        /* NULL, and deliberately. This argument is the card's OWN ◆ counter —
           the first diamond's destination — and the bus documents that a
           surface without one must pass null "rather than aimed back at the
           heart". The only candidate here was a ref on the heart's own glyph,
           INSIDE the heart button, which made the diamond fly to itself. The
           callout card has no ◆ counter (the ◆ on it is a static "earned"
           figure, not a live balance), so that leg is skipped. */
        diamondRect: null,
        // No creator element on this row to fly to — the handle is the closest
        // thing, and it is inside the same card, so the bus skips that leg
        // rather than aiming at something arbitrary.
        creatorRect: null,
        amount: 1,
      });
    }
    if (!canPersist) return;
    // The REAL +1 for both parties happens server-side; the animation above is
    // only the feedback. A rejection (cooldown, self-heart, 404) leaves the
    // heart lit — it is a like, not a purchase, and un-lighting it under the
    // user's finger reads as a bug.
    void fetch(`/api/callouts/${calloutId}/heart`, { method: "POST" }).catch(
      () => {}
    );
  };

  return (
    <button
      ref={btnRef}
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        fire();
      }}
      aria-label={hearted ? `Hearted ${handle}` : `Heart ${handle}'s call`}
      aria-pressed={hearted}
      title={hearted ? "Hearted" : "Heart this call"}
      data-testid="callout-heart"
      className={cn(
        "shrink-0 inline-flex items-center justify-center h-6 px-1.5 rounded-md transition",
        hearted
          ? "text-rose-300"
          : "text-ink-500 hover:text-rose-300 hover:bg-white/[0.06]"
      )}
    >
      <span className="inline-flex">
        <Heart size={13} fill={hearted ? "currentColor" : "none"} />
      </span>
      {count != null && (
        <span className="ml-1 text-[11px] font-bold tabular-nums leading-none">
          {count}
        </span>
      )}
    </button>
  );
}

/** Characters of thesis kept on the card (founder 2026-08-16). Past this the
 *  text is cut and the full take lives behind the magnifier. */
const THESIS_PREVIEW_CHARS = 50;

/** The green magnifier beside a callout's thesis — hover it for the whole take.
 *
 *  ⚠️ THE BUBBLE IS PORTALED TO document.body, and that is not decoration. This
 *  panel is `overflow-y-auto`, so a tooltip positioned inside the card is
 *  CLIPPED by the scroll container — a case this repo has hit before, where
 *  raising z-index never helps because the clip happens at paint. Fixed
 *  positioning off a measured rect is the fix that works.
 *
 *  ⚠️ IT ALSO HAS TO SWALLOW ITS OWN CLICKS. The callout card is a click target
 *  now (tap it and the token's chart opens), so a tap on the magnifier — or
 *  anywhere in the portaled bubble, which propagates back along the REACT tree
 *  — would otherwise open a chart the reader never asked for. */
export function ThesisPeek({
  text,
  onCall,
  align = "right",
}: {
  text: string;
  /** Opens the Create Call composer about THIS card's token (founder
   *  2026-08-17). Absent when the row has no mint — the button then simply
   *  does not render, rather than opening a composer about nothing. */
  onCall?: () => void;
  /** Which way the bubble opens from the icon. "right" (default) = the
   *  bubble's LEFT edge sits on the icon (the callout list's shipped
   *  behaviour); "left" = its RIGHT edge sits on the icon, for hosts that
   *  place the magnifier at a row's right end (the dock's audit drawer). */
  align?: "right" | "left";
}) {
  const btnRef = useRef<HTMLButtonElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const closeTimer = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (closeTimer.current) window.clearTimeout(closeTimer.current);
    },
    []
  );

  const open = () => {
    if (closeTimer.current) {
      window.clearTimeout(closeTimer.current);
      closeTimer.current = null;
    }
    const r = btnRef.current?.getBoundingClientRect();
    if (!r) return;
    const W = 260;
    const M = 8;
    const GAP = 8;
    // Clamp into the viewport on both axes, and flip above the icon when there
    // is no room below — the panel scrolls, so a card can sit anywhere.
    const left = Math.min(
      Math.max(M, align === "left" ? r.right - W : r.left),
      window.innerWidth - W - M
    );
    const below = r.bottom + GAP;
    // Height is unknown before paint; 132 is the cap set by max-h below.
    const top =
      below + 132 <= window.innerHeight ? below : Math.max(M, r.top - 132 - GAP);
    setPos({ left, top });
  };
  const scheduleClose = () => {
    closeTimer.current = window.setTimeout(() => setPos(null), 120);
  };

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        // Hover is the founder's ask; focus does the same so the take is
        // reachable without a pointer.
        onMouseEnter={open}
        onMouseLeave={scheduleClose}
        onFocus={open}
        onBlur={scheduleClose}
        onClick={(e) => e.stopPropagation()}
        aria-label="Read the full thesis"
        data-testid="thesis-peek"
        className="mt-[1px] shrink-0 inline-flex h-[15px] w-[15px] items-center justify-center rounded text-green-300/90 hover:text-green-200 transition"
      >
        <Search size={11} strokeWidth={2.75} />
      </button>
      {pos &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            role="tooltip"
            data-testid="thesis-peek-bubble"
            onMouseEnter={open}
            onMouseLeave={scheduleClose}
            onClick={(e) => e.stopPropagation()}
            style={{ left: pos.left, top: pos.top, width: 260 }}
            /* ⚠️ A WHITE HAIRLINE, NOT AN INK ONE (founder 2026-08-16: "a very
               faint, subtle border so it's easier to see against the
               background"). It already had `border-ink-700` — #34343C against
               a #18181B fill, dark on dark, which is exactly why the edge read
               as absent. Alpha on white instead, so the border lifts off
               WHATEVER is behind the bubble: it floats over cards, the chart
               canvas and live video, and a fixed dark hex only works against
               one of those. 12% is a hairline — visible at the edge, invisible
               as a frame.

               ⚠️ THE FILL WAS SILENTLY MISSING, AND THAT IS THE REAL REASON
               THIS BUBBLE WAS HARD TO READ. It said `bg-ink-900/97`, and 97 is
               not on Tailwind's opacity scale — an off-scale slash value
               generates NO RULE AT ALL rather than erroring, so the bubble had
               a fully transparent background and was nothing but an 8px
               backdrop-blur. Bracket syntax is required for an arbitrary
               opacity. Verified against the stylesheet: the `/97` rule did not
               exist. */
            className="fixed z-[210] max-h-[152px] overflow-y-auto rounded-xl border border-white/[0.12] bg-ink-900/[0.97] px-3 py-2 text-[11.5px] leading-snug text-ink-200 shadow-2xl backdrop-blur"
          >
            {/* Header: what this bubble IS, and the reply affordance (founder
                2026-08-17: a "Thesis" label top-left, a Call button top-right
                that opens the composer with this token selected). */}
            <div className="mb-1.5 flex items-center justify-between gap-2">
              <span className="text-[9px] font-extrabold uppercase tracking-[0.14em] text-ink-500">
                Thesis
              </span>
              {onCall && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setPos(null); // the composer takes over; the peek closes
                    onCall();
                  }}
                  data-testid="thesis-call-btn"
                  className="inline-flex h-5 items-center gap-1 rounded-md bg-green-500/15 px-1.5 text-[10px] font-extrabold uppercase tracking-wide text-green-300 ring-1 ring-inset ring-green-400/30 transition hover:bg-green-500/25 hover:text-green-200"
                >
                  <Megaphone size={10} />
                  Call
                </button>
              )}
            </div>
            {text}
          </div>,
          document.body
        )}
    </>
  );
}

/** A row as this panel renders it — the shape both sources normalize into. */
type PanelCallout = {
  id: string;
  username: string;
  avatarUrl: string | null;
  calledAtMc: number;
  multiple: number;
  ageSec: number;
  quote: string | null;
};

export function TokenCalloutsPanel({
  token,
  onOpenMenu,
  onOpenToken,
  pendingMint,
}: {
  /** The token in view, or NULL to show recent calls across every token
   *  (founder 2026-08-16). Null is a MODE, not a missing prop: the panel is
   *  contextual with a chart open and a browsable feed without one, so
   *  "nothing selected" is a state worth rendering rather than an error. */
  token: FakeSigmaLaunch | null;
  onOpenMenu: (rect: DOMRect, label: string) => void;
  /* ── THE CARD BODY'S CLICK (founder 2026-08-16) ───────────────────────────
     "Clicking anywhere on a callout card except the heart button, three-dot
      menu, or any hover bubble should link that token, open its chart in the
      DEX drawer, and close the callouts panel."

     Handed UP to the drawer rather than done here, for one hard reason: the
     successful click is itself what UNMOUNTS this panel (the drawer's body
     renders `detail` ahead of the tab), so any resolve-state kept locally
     would evaporate mid-flight. The drawer owns the sequence; this panel only
     reports which mint was tapped.

     OPTIONAL, and omission is the gate: the two non-drawer mounts of this
     panel (ContentSlot's own preview and the cue-card review catalog) pass
     nothing and stay completely inert — no role, no tabIndex, no pointer
     cursor. */
  onOpenToken?: (mint: string) => void;
  /** The mint whose chart is being resolved right now. Resolution can take a
   *  real network round trip, and a card that looks inert for its duration
   *  reads as a dead tap — so the tapped card says it is working. */
  pendingMint?: string | null;
}) {
  /* ── THE APP'S OWN CALLOUT SYSTEM, NOT A SECOND ONE ─────────────────────
     Founder 2026-08-16: "pipe directly into our existing callout system —
     real callouts from the backend, not mock data. Use the same data
     structures and endpoints as the rest of the callout system."

     So this mounts `useTv2Callouts`, the SHARED read hook every other callout
     surface uses (it wraps GET /api/callouts/by-mint and returns
     `Tv2CalloutRow`). Not a private fetch of the same URL — a second reader of
     one endpoint is how two surfaces end up disagreeing about the same call.

     ⚠️ `deriveCallouts` IS GONE FROM THIS PANEL. It was seeded fiction —
     invented handles, pravatar stock photos, no thesis — gated on DEMO_MODE,
     which meant this tab showed made-up callers behind the flag and NOTHING
     with it off. Real callers or an honest empty state; no third option. */
  const { rows, loading, error } = useTv2CalloutsFeed(token?.mint ?? null);
  const callouts = rows;
  // A stock face stands in for a caller with no avatar only in a demo room;
  // elsewhere the caller gets their initial.
  const demo = useRoomDemoFurniture();
  /* The Create Call composer, opened from a thesis bubble's Call button with
     that card's token pre-selected — the app's OWN composer (the one the
     left-nav Create menu and the token page open), not a room-local copy, so
     the post lands on the timeline through the same POST /api/callouts every
     other call takes. */
  const [callSubject, setCallSubject] = useState<CalloutSubject | null>(null);
  /* Both bubbles navigate. router.push, not <Link>: this card is a
     role="button" region, and a real <a> inside it is the nested-interactive
     trap this repo already documents. Same call SpeakerTile makes from inside
     the room (SpeakerTile.tsx:86). */
  const router = useRouter();

  /* Loading / error / empty are STATED, not papered over with fixtures — the
     same rule the rest of the callout surfaces follow. An empty list here is
     a real fact about the token ("nobody has called it"), and it is worth
     more than eight invented handles. */
  if (loading && callouts.length === 0) {
    return (
      <div className="flex h-full items-center justify-center px-6 text-center">
        <div className="text-[11px] text-ink-500">Loading callouts…</div>
      </div>
    );
  }
  if (error && callouts.length === 0) {
    return (
      <div className="flex h-full items-center justify-center px-6 text-center">
        <div className="text-[11px] text-ink-500">
          {token
            ? `Couldn't load callouts for $${token.ticker}.`
            : "Couldn't load recent callouts."}
        </div>
      </div>
    );
  }
  if (callouts.length === 0) {
    return (
      <div className="flex h-full items-center justify-center px-6 text-center">
        <div>
          <div className="text-[13px] font-semibold text-ink-300">
            No callouts yet
          </div>
          <div className="mt-1 text-[11px] leading-snug text-ink-500">
            {token
              ? `Nobody has called $${token.ticker} yet. Calls made on it will show up here.`
              : "No calls have been made yet. Recent calls across every token will show up here."}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="h-full overflow-y-auto pr-0.5">
      {/* pt-4 gives the first callout a clear gap below the tab icons. */}
      <div className="flex flex-col gap-1.5 pt-4 pb-2">
        {callouts.map((c) => {
          const handle = `@${c.handle}`;
          // `mult` arrives pre-formatted ("2.4x") or NULL when the multiple is
          // genuinely unmeasurable — no oracle price, or a call that predates a
          // usable market cap. Null renders as "—", never as 1×, which would be
          // a claim rather than a measurement.
          const multNum = c.mult ? parseFloat(c.mult) : null;
          const up = multNum != null && multNum >= 1;
          // % since the call. A 1× multiple is 0% — the same measurement, the
          // other unit — so this is derived from `multNum` rather than fetched
          // or recomputed from caps, which would let the two drift.
          const pctSinceCall = multNum != null ? (multNum - 1) * 100 : null;
          // Both halves required: a host that wired the callback, and a row
          // that actually knows which token it is about.
          const interactive = !!onOpenToken && !!c.mint;
          const pending = interactive && pendingMint === c.mint;
          return (
            <div
              key={c.key}
              /* ── CARD BODY = OPEN THE CALLED TOKEN ─────────────────────────
                 Interactive only when the host wired `onOpenToken` AND the row
                 knows its mint. A row without a mint stays inert rather than
                 guessing from the ticker: two launches can share a ticker, and
                 charting the wrong one under a bolt armed to buy it is worse
                 than not responding to the tap.

                 A <div role="button">, never a <button>: the card CONTAINS
                 real buttons (♥, ⋯) and a nested button is invalid markup that
                 hydrates badly — the trap this repo hit before. */
              {...(interactive
                ? {
                    role: "button" as const,
                    tabIndex: 0,
                    "aria-label": `Open ${
                      c.tokenName ?? c.tokenTicker ?? "token"
                    } chart`,
                    "aria-busy": pending || undefined,
                  }
                : {})}
              onClick={
                interactive
                  ? (e) => {
                      /* ⚠️ THE PORTAL GUARD, AND IT IS LOAD-BEARING. The hover
                         bubbles render their profile card through createPortal
                         into document.body. That escapes the DOM tree but NOT
                         React's synthetic event system — a click on the card's
                         Follow button still propagates along the REACT tree to
                         this handler. It is not a DOM descendant of this div,
                         so contains() is false and the click is rejected.
                         (Same idiom as PostCard.tsx:752 and FeedTabs.tsx:948.)

                         The ♥ and ⋯ stop propagation at the source, so they
                         never arrive here at all. */
                      if (!e.currentTarget.contains(e.target as Node)) return;
                      /* A drag that SELECTS the caller's thesis ends as a
                         click on this card. Opening a chart out from under a
                         half-made selection — and, for a host, retargeting the
                         room with it — is not what that gesture asked for. */
                      if (!window.getSelection()?.isCollapsed) return;
                      onOpenToken?.(c.mint!);
                    }
                  : undefined
              }
              onKeyDown={
                interactive
                  ? (e) => {
                      // Enter on a focused ♥ or ⋯ must heart / open the menu,
                      // NOT also open the chart. Neither stops keyboard
                      // propagation, so the card checks the target itself.
                      if (e.target !== e.currentTarget) return;
                      if (e.key !== "Enter" && e.key !== " ") return;
                      e.preventDefault();
                      onOpenToken?.(c.mint!);
                    }
                  : undefined
              }
              className={cn(
                "rounded-xl border border-ink-800/70 bg-white/[0.02] hover:bg-white/[0.05] hover:border-ink-700 transition-colors px-2.5 py-2",
                interactive &&
                  "cursor-pointer focus:outline-none focus-visible:ring-1 focus-visible:ring-green-400/70",
                pending && "opacity-60"
              )}
            >
              {/* ── TOP LEFT: WHAT WAS CALLED ───────────────────────────────
                  The token leads the card (founder 2026-08-16). It used to be
                  the caller's avatar here, which made every row look like a
                  post by a person rather than a call on a token — and in the
                  recent feed, where consecutive rows are different tokens, the
                  token is the first thing a reader needs.
                  Hover on the graphic OR the ticker opens the same profile
                  bubble the cue cards use. */}
              <div className="flex items-center gap-2">
                <CreatorProfileHoverBubble
                  creator={{
                    handle: (c.tokenTicker ?? c.subjectName ?? "").replace(
                      /^\$/,
                      ""
                    ),
                    avatarUrl: c.tokenImageUrl,
                    isReal: true,
                  }}
                  /* ⚠️ THIS HANDLE IS A TICKER, NOT A USERNAME. The shared
                     hover card otherwise renders a `/profile/<handle>` anchor
                     (TradeViewV2.tsx:371), and `/profile/WIF` is a guaranteed
                     404 — the profile route does a bare username lookup and
                     calls notFound(). Dropping the anchor is the honest
                     option; a token has no user profile to link to. */
                  handleIsResolved={false}
                  /* ── TOKEN IDENTITY → THE TOKEN'S OWN PAGE ────────────────
                     Founder 2026-08-16 asked a bubble click to open "that
                     person's profile" instead of the card action. A token is
                     not a person and has NO profile in this app, so the honest
                     equivalent is its community page — `/c/<mint>`, which
                     source.ts documents as 1:1 with the mint and is where a
                     token's identity actually lives. Built through
                     terminalLinks rather than by hand, as that file requires.

                     Not the token's CREATOR either: the wire carries a wallet
                     address, not a handle (serialize.ts:82), the relation is
                     nullable, and every fixture creator name is invented — so
                     there is no real person to route to. */
                  onActivate={
                    c.mint
                      ? () => router.push(terminalLinks.community(c.mint!))
                      : undefined
                  }
                  className="inline-flex min-w-0 shrink items-center gap-2"
                >
                  {c.tokenImageUrl ? (
                    <span aria-hidden className="block shrink-0 overflow-hidden rounded-lg bg-ink-900" style={{ width: 38, height: 38 }}>
                      <ArtImg src={c.tokenImageUrl} loading="lazy" decoding="async" className="block h-full w-full object-cover" />
                    </span>
                  ) : (
                    /* No artwork → a lettered tile, never a broken image. */
                    <span
                      aria-hidden
                      className="shrink-0 inline-flex items-center justify-center rounded-lg bg-ink-800 text-[15px] font-extrabold text-ink-300"
                      style={{ width: 38, height: 38 }}
                    >
                      {(c.tokenName ?? c.tokenTicker ?? "?")
                        .replace(/^\$/, "")
                        .slice(0, 1)}
                    </span>
                  )}
                  {/* ── NAME LEADS, TICKER SITS BESIDE IT (founder
                      2026-08-16) ─────────────────────────────────────────────
                      The title is the token's NAME; the ticker follows on the
                      same line in a muted tone so it reads as a qualifier
                      rather than as a second title.
                      ⚠️ FALLS BACK TO THE TICKER AS THE TITLE when there is no
                      name — a call whose launch row is gone, or the demo
                      cohort, which is keyed by ticker only. Inventing a
                      display name there would put a fabricated token name on
                      the card, so the ticker simply takes the lead and the
                      muted copy is dropped rather than repeating it. */}
                  <span className="min-w-0 flex items-baseline gap-1.5">
                    <span className="text-[15px] font-extrabold text-white truncate">
                      {c.tokenName ?? c.tokenTicker ?? "—"}
                    </span>
                    {c.tokenName && c.tokenTicker ? (
                      <span className="shrink-0 text-[12px] font-bold text-ink-400">
                        {c.tokenTicker}
                      </span>
                    ) : null}
                  </span>
                </CreatorProfileHoverBubble>
                <span className="ml-auto shrink-0 text-[10px] text-ink-500 tabular-nums">
                  {c.time}
                </span>
                <ItemMenuBtn onOpen={(rect) => onOpenMenu(rect, handle)} />
              </div>

              {/* ── THE FIGURES, PROMINENT ──────────────────────────────────
                  Called-at market cap and the multiple, on their own line at
                  full white / full tint instead of buried in the byline. The
                  multiple keeps its tinted pill — it is the card's verdict —
                  but at 14px against the old 12px, and the cap now reads as a
                  value with a caption rather than as a caption. */}
              <div className="mt-1.5 flex items-baseline gap-1.5">
                {/* ⚠️ "CALLED AT", NOT "MCap" (founder 2026-08-16). The bare
                    label was ambiguous on a card that also reports a multiple:
                    it reads as the token's CURRENT cap, when it is the cap at
                    the moment of the call — the baseline the whole row is
                    measured from. Saying so is the difference between a number
                    and a claim. */}
                {/* ── BOTH CAPS, AND THE ORDER IS THE POINT ────────────────
                    NOW first and largest — "a slightly bigger focus on where
                    the token currently sits" — with the called-at cap beside
                    it as the baseline the multiple and the % are measured
                    from. Two figures, one line: the pair IS the story the card
                    tells, and separating them would make the reader hold one
                    number in their head to understand the other. */}
                <span className="shrink-0 text-[9px] font-bold uppercase tracking-wide text-ink-400">
                  Now
                </span>
                <span className="text-[17px] font-extrabold tabular-nums text-white truncate">
                  {c.currentPrice ?? "—"}
                </span>
                <span className="shrink-0 text-[9px] font-bold uppercase tracking-wide text-ink-500">
                  Called
                </span>
                <span className="text-[12.5px] font-bold tabular-nums text-ink-300 truncate">
                  {c.price ?? "—"}
                </span>
                {/* SINCE THE CALL — the same measurement the multiple carries,
                    in the unit people actually quote gains in. 2.4x IS +140%;
                    both are shown because the multiple is the app's own
                    vocabulary (it drives the reward) and the percentage is
                    everyone else's. Derived, never a second source: one is
                    literally (m − 1) × 100 of the other, so they cannot
                    disagree. Absent when the multiple is unmeasurable. */}
                {pctSinceCall != null ? (
                  <span
                    className={cn(
                      "ml-auto shrink-0 text-[13px] font-extrabold tabular-nums",
                      up ? "text-green-300" : "text-rose-300"
                    )}
                  >
                    {pctSinceCall >= 0 ? "+" : ""}
                    {Math.abs(pctSinceCall) >= 100
                      ? Math.round(pctSinceCall)
                      : pctSinceCall.toFixed(1)}
                    %
                  </span>
                ) : null}
                <span
                  className={cn(
                    "shrink-0 text-[14px] font-extrabold tabular-nums px-2 py-0.5 rounded-lg",
                    pctSinceCall == null && "ml-auto",
                    up
                      ? "text-green-300 bg-green-500/[0.16]"
                      : "text-rose-300 bg-rose-500/[0.16]"
                  )}
                >
                  {c.mult ?? "—"}
                </span>
              </div>
              {/* THESIS / QUOTE — the caller's own words, when the row is a
                  REAL callout. `deriveCallouts` is a seeded fixture and carries
                  none, so this simply does not render there rather than
                  inventing a thesis and attributing it to someone. */}
              {c.note ? (
                /* ── THESIS, CUT TO ONE LINE (founder 2026-08-16) ──────────
                   "Truncate the thesis to 50 characters in the main view …
                    hover the green magnifying glass for the full thesis."
                   Cards stay the same height however long the take is. The
                   `truncate` is belt-and-braces on top of the character cut:
                   50 characters of a wide glyph run can still overflow a
                   narrow card, and a wrapped second line would defeat the
                   point of cutting it at all. */
                <div className="mt-1.5 flex items-start gap-1.5">
                  <ThesisPeek
                    text={c.note}
                    onCall={
                      c.mint
                        ? () =>
                            setCallSubject({
                              kind: "TOKEN",
                              id: c.mint!,
                              name: c.tokenName ?? c.tokenTicker ?? "Token",
                              sublabel: c.tokenTicker,
                              imageUrl: c.tokenImageUrl,
                              // The REAL current cap off this row's own wire
                              // read, or none — never a formatted string
                              // parsed back, never a guess.
                              marketCapUsd: c.currentMcUsd,
                            })
                        : undefined
                    }
                  />
                  <p className="min-w-0 flex-1 truncate text-[11.5px] leading-snug text-ink-300">
                    {c.note.length > THESIS_PREVIEW_CHARS
                      ? `${c.note.slice(0, THESIS_PREVIEW_CHARS).trimEnd()}…`
                      : c.note}
                  </p>
                  {/* Earned rides the THESIS line, opposite it (founder
                      2026-08-17, round two) — thesis left, figure right. */}
                  {multNum != null ? (
                    <span
                    title="Diamonds this call earned its caller, from its multiple"
                    className="ml-auto shrink-0 inline-flex items-center gap-1 text-[10.5px] font-bold tabular-nums text-green-300/80"
                  >
                    <span className="font-semibold text-ink-500">Earned</span>
                    <DiamondGlyph size={11} />
                    {formatPoints(calculateCalloutReward(multNum))}
                  </span>
                  ) : null}
                </div>
              ) : null}

              {/* ── BOTTOM ROW — earned-on-this-call, and the heart ─────────
                  ⚠️ NOT A LIVE DIAMOND COUNTER (founder 2026-08-16: "remove
                  the diamond counter… you can show how many diamonds the
                  caller earned from that specific call (based on the
                  multiple)"). This is exactly that and nothing else: a pure
                  function of THIS call's multiple, `calculateCalloutReward` —
                  the same engine that pays the caller. It does not tick, it is
                  not the caller's balance, and it is labelled "earned" so it
                  cannot be read as one. Absent when the multiple is
                  unmeasurable, because the reward is then unknown rather than
                  zero.

                  The heart sits at the bottom RIGHT, out of the identity row
                  where it competed with the ⋯ for the same corner. */}
              {/* Earned's home is the thesis line (above); a quote-less call
                  still states it, on its own right-aligned line, so the figure
                  never silently disappears with the prose. */}
              {multNum != null && !c.note ? (
                <div className="mt-1.5 flex justify-end">
                  <span
                    title="Diamonds this call earned its caller, from its multiple"
                    className="inline-flex items-center gap-1 text-[10.5px] font-bold tabular-nums text-green-300/80"
                  >
                    <span className="font-semibold text-ink-500">Earned</span>
                    <DiamondGlyph size={11} />
                    {formatPoints(calculateCalloutReward(multNum))}
                  </span>
                </div>
              ) : null}
              {/* ── BOTTOM (founder 2026-08-17): caller chip bottom-LEFT —
                  the same corner every other drawer bubble now parks its
                  creator in — heart + count bottom-RIGHT. */}
              <div className="mt-1.5 flex items-center gap-2">
                <CreatorProfileHoverBubble
                  creator={{
                    handle: c.handle,
                    avatarUrl: c.avatarUrl,
                    isReal: true,
                  }}
                  /* The caller IS a person, and `handle` is their real
                     User.username on both callout routes — so this is the one
                     bubble on the card whose profile link is genuine, and the
                     click goes straight there. /profile is a dock-hosted
                     route, so a docked room stays docked across it. */
                  onActivate={() =>
                    router.push(`/profile/${encodeURIComponent(c.handle)}`)
                  }
                  className="inline-flex min-w-0 shrink items-center gap-1.5"
                >
                  {c.avatarUrl || demo ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={c.avatarUrl ?? pravatarFor(c.handle, 48)}
                      alt=""
                      aria-hidden
                      loading="lazy"
                      decoding="async"
                      className="shrink-0 rounded-md object-cover bg-ink-900"
                      style={{ width: 18, height: 18 }}
                    />
                  ) : (
                    <span
                      aria-hidden
                      className="grid shrink-0 place-items-center rounded-md bg-ink-800 text-[9px] font-extrabold text-ink-300"
                      style={{ width: 18, height: 18 }}
                    >
                      {c.handle.slice(0, 1).toUpperCase()}
                    </span>
                  )}
                  <span className="text-[11.5px] font-extrabold text-green-300 truncate">
                    {handle}
                  </span>
                </CreatorProfileHoverBubble>
                <div className="ml-auto shrink-0">
                  <CalloutHeartButton
                    calloutId={c.key}
                    handle={handle}
                    initialHearts={c.hearts}
                    // Demo rows come back with `demo-callout-…` ids that match
                    // no Callout row; hearting one must never POST, or a
                    // fabricated caller would mint real diamonds.
                    canPersist={!c.key.startsWith("demo-callout-")}
                  />
                </div>
              </div>
            </div>
          );
        })}
      </div>
      <div className="px-1 py-1.5 text-center text-[9px] uppercase font-extrabold tracking-[0.12em] text-ink-600">
        {/* The footer states WHICH set is on screen, so a browsable feed is
            never mistaken for "these are this token's callers". */}
        {callouts.length} {callouts.length === 1 ? "call" : "calls"} ·{" "}
        {token ? `$${token.ticker}` : "recent"}
      </div>
      <CreateCalloutComposer
        open={callSubject !== null}
        onClose={() => setCallSubject(null)}
        subjects={callSubject ? [callSubject] : []}
      />
    </div>
  );
}

// RECENT TRADES tab — a live-style buy/sell tape. Each row now leads with the
// trader's square-rounded PFP and ends with the room's 5-option ⋮ menu.
const TRADE_WALLET_SEEDS = ["t0", "t1", "t2", "t3", "t4", "t5", "t6", "t7"];
function TokenTradesPanel({
  token,
  onOpenMenu,
}: {
  token: FakeSigmaLaunch;
  onOpenMenu: (rect: DOMRect, label: string) => void;
}) {
  // Three independent seeded values per row (side / size / jitter) so trade size
  // isn't correlated with age.
  // An invented buy/sell tape reads as live market activity, which is the
  // most misleading thing on this panel — so outside a demo room (a real
  // space included, demo switch or not) there is no tape at all and the
  // panel shows its empty state.
  const demo = useRoomDemoFurniture();
  const n = demo ? TRADE_WALLET_SEEDS.length : 0;
  const r = seededStream(token.mint + "trades", Math.max(n, 1) * 3);
  const trades = (demo ? TRADE_WALLET_SEEDS : []).map((s, i) => {
    const buy = r[i] > 0.42;
    // USD-first: the fixture generates DOLLARS directly — the old
    // hardcoded ~168 SOL rate is gone with the SOL display.
    const usd = Math.round(30 + r[i + n] * 2000);
    return {
      wallet: fakeWallet(`${token.mint}-${s}`),
      buy,
      usd,
      secs: i * 7 + Math.round(r[i + 2 * n] * 6) + 2,
    };
  });
  return (
    <div className="h-full overflow-y-auto pr-0.5">
      {/* Individual rounded cards — matches the Callouts tab's cleaner style
          (pt-4 cushion below the tab icons). */}
      <div className="flex flex-col gap-1.5 pt-4 pb-2">
        {trades.map((t, i) => (
          <div
            key={t.wallet + i}
            className="rounded-xl border border-ink-800/70 bg-white/[0.02] hover:bg-white/[0.05] hover:border-ink-700 transition-colors px-2.5 py-2"
          >
            <div className="flex items-center gap-2">
              {/* Trader PFP — square with rounded corners. */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={pravatarFor(t.wallet, 72)}
                alt=""
                aria-hidden
                loading="lazy"
                decoding="async"
                className="shrink-0 rounded-md object-cover bg-ink-900"
                style={{ width: 34, height: 34 }}
              />
              <div className="min-w-0 flex-1 flex flex-col leading-tight">
                <span
                  className={cn(
                    "inline-flex items-center gap-0.5 text-[12px] font-extrabold",
                    t.buy ? "text-green-300" : "text-rose-300"
                  )}
                >
                  {t.buy ? (
                    <ArrowUpRight size={12} />
                  ) : (
                    <ArrowDownRight size={12} />
                  )}
                  {t.buy ? "Buy" : "Sell"}
                </span>
                <span className="text-[10px] font-mono text-ink-500 truncate mt-0.5">
                  {t.wallet} · {t.secs}s ago
                </span>
              </div>
              <div className="shrink-0 text-right leading-tight">
                <span className="block text-[13px] font-extrabold tabular-nums text-white">
                  {fmtUsdCompact(t.usd)}
                </span>
              </div>
              <ItemMenuBtn
                onOpen={(rect) =>
                  onOpenMenu(rect, `${t.buy ? "Buy" : "Sell"} · ${t.wallet}`)
                }
              />
            </div>
          </div>
        ))}
      </div>
      <div className="px-1 py-1.5 text-center text-[9px] uppercase font-extrabold tracking-[0.12em] text-ink-600">
        {trades.length} recent trades · ${token.ticker}
      </div>
    </div>
  );
}

function ContentDrawer({
  open,
  onToggle,
  token,
  onOpenMenu,
  dismissed = [],
  receivedSuperChats = [],
  onReadSuperChat,
  onExpandSuperChat,
  onOpenDeck,
  canBroadcast = false,
}: {
  open: boolean;
  onToggle?: () => void;
  /** Host/mod only — gates the token-row ⋮ menu's Pin + Overlay broadcast
   *  actions (locked audience-gating rule). */
  canBroadcast?: boolean;
  /** The room's attached token. When set, the drawer shows the Drawer /
   *  Callouts / Recent Trades / Metrics tab strip (top-right). */
  token?: FakeSigmaLaunch | null;
  onOpenMenu?: (item: OverlayItem, rect: DOMRect) => void;
  /** Tickers pinned from the chart's pin dot → rendered as pinned-item cards. */
  /** Ids removed via the ⋮ menu's Unpin action. */
  dismissed?: string[];
  /** Super Chats received from other viewers, newest first. */
  receivedSuperChats?: IncomingSuperChat[];
  /** Manual "read this aloud with Max AI" for a drawer Super Chat card. */
  onReadSuperChat?: (sc: {
    username: string;
    amountUsd: number;
    message: string;
  }) => void;
  /** Clicking a Super Chat card body → open the full-message modal. */
  onExpandSuperChat?: (sc: {
    username: string;
    amountUsd: number;
    message: string;
  }) => void;
  /** Clicking a pinned card / chart → deep-link into the Decks drawer. */
  onOpenDeck?: (target: DeckTarget) => void;
}) {
  // Received Super Chats sit NEWEST-first ahead of the mock seed; mapped to the
  // drawer card shape (the seed carries a `warn` flag).
  // DRAWER_SUPERCHATS is demo furniture exactly like DRAWER_PINNED below —
  // invented DOLLAR AMOUNTS ($50 / $25 / $10) attributed to invented @handles.
  // Rendering fabricated money into every real room reads as real revenue that
  // never happened, so the seed is demo-only; a real room shows only the Super
  // Chats it actually received.
  const demo = useRoomDemoFurniture();
  const superChats = [
    ...receivedSuperChats.map((s) => ({ ...s, warn: false })),
    ...(demo ? DRAWER_SUPERCHATS : []),
  ].filter((s) => !dismissed.includes(s.id));
  // DRAWER_PINNED is demo furniture — invented pins including a GOLD-VERIFIED
  // "gm degens … drop your wallets 👇" post attributed to a made-up Sigma-badged
  // account. Shipping that into every real room is a scam-solicitation pattern
  // wearing official verification, so it is demo-only; a real room shows only
  // what its host actually pinned.
  const pinnedItems = (demo ? DRAWER_PINNED : []).filter(
    (p) => !dismissed.includes(p.id)
  );
  // Token-linked tab strip (top-right). Only rendered when a token is attached;
  // "drawer" is the original Super Chats + Pinned view.
  const [drawerTab, setDrawerTab] = useState<DrawerTab>("drawer");
  // Shared 5-option ⋮ menu for the Callouts / Recent Trades rows, anchored in
  // drawer coordinates, plus a confirmation toast so every action reads as done.
  const drawerRef = useRef<HTMLDivElement>(null);
  const [itemMenu, setItemMenu] = useState<{
    style: CSSProperties;
    label: string;
  } | null>(null);
  const [drawerToast, setDrawerToast] = useState<string | null>(null);
  const drawerToastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const showDrawerToast = (msg: string) => {
    setDrawerToast(msg);
    if (drawerToastTimer.current) clearTimeout(drawerToastTimer.current);
    drawerToastTimer.current = setTimeout(() => setDrawerToast(null), 1900);
  };
  const openItemMenuAt = (rect: DOMRect, label: string) => {
    const root = drawerRef.current;
    const menuH = 240;
    let style: CSSProperties = { right: 8, top: 8 };
    if (root) {
      const p = root.getBoundingClientRect();
      // Effective render scale — see openMenuAt above: the docked room is
      // transform-scaled, so gBCR deltas are in scaled px but this style
      // lands in the drawer's unscaled space.
      const s = root.offsetWidth ? p.width / root.offsetWidth : 1;
      const openUp = rect.bottom + menuH * s > p.bottom;
      style = {
        right: Math.max(6, (p.right - rect.right) / s),
        top: openUp
          ? Math.max(6, (rect.top - p.top) / s - menuH - 4)
          : (rect.bottom - p.top) / s + 4,
      };
    }
    setItemMenu({ style, label });
  };
  const runItemAction = (key: string) => {
    const label = itemMenu?.label ?? "";
    // These row menus (Callouts / Recent Trades / Metrics) have NO backing
    // action yet — they used to flash a green-check "Posted …" / "Pinned …"
    // confirmation for something that never happened. Say so plainly
    // instead (the house coming-soon grammar) until each is wired.
    const noun =
      key === "post"
        ? "Post"
        : key === "quote"
          ? "Quote post"
          : key === "dm"
            ? "Send via DM"
            : key === "pin"
              ? "Pin"
              : "Overlay";
    showDrawerToast(
      `${noun}${label ? ` ${label}` : ""} — not available in rooms yet`
    );
    setItemMenu(null);
  };
  // Clear the menu + toast when the drawer closes; clear the timer on unmount.
  useEffect(() => {
    if (!open) {
      setItemMenu(null);
      setDrawerToast(null);
    }
  }, [open]);
  // Close any open row menu when switching tabs so it can't dangle with a stale
  // anchor / label over a different panel.
  useEffect(() => {
    setItemMenu(null);
  }, [drawerTab]);
  useEffect(
    () => () => {
      if (drawerToastTimer.current) clearTimeout(drawerToastTimer.current);
    },
    []
  );
  return (
    <div
      ref={drawerRef}
      className="absolute top-0 inset-x-0 z-30 overflow-hidden flex flex-col"
      style={{
        // COMPLETELY invisible until opened by the top-bar arrow: height 0 +
        // overflow-hidden = no trim, no grabber bar, no border over the video.
        height: open ? "100%" : 0,
        transition: "height 320ms cubic-bezier(0.4, 0, 0.2, 1)",
        background: "transparent",
        // Don't intercept taps to the video / chart tools while closed.
        pointerEvents: open ? "auto" : "none",
        // visibility:hidden (not just height:0) so the collapsed cards'
        // 3-dot / carousel buttons leave the keyboard tab order + a11y tree —
        // otherwise Tab would land on invisible controls inside aria-hidden.
        visibility: open ? "visible" : "hidden",
      }}
      aria-hidden={!open}
    >
      {/* Charcoal, blurred scrim BEHIND the drawer content. The drawer itself
          stays transparent — this separate layer dims + blurs the video/chart
          underneath so the Super Chat / Pinned cards read clearly, while some
          of it still bleeds through. Tinted with the app's charcoal bg
          (INK_900 #18181B = rgb(24,24,27)) rather than pure black, so over the
          (charcoal) video it reads as the same background (no two-toned black
          patch) and over a chart it dims cohesively. zIndex:-1 keeps it behind
          the in-flow cards but (as a child of the z-30 drawer) above the
          video. */}
      <div
        className="absolute inset-0 pointer-events-none"
        aria-hidden
        style={{
          zIndex: -1,
          background:
            "linear-gradient(180deg, rgba(24,24,27,0.74) 0%, rgba(24,24,27,0.5) 100%)",
          backdropFilter: "blur(6px)",
          WebkitBackdropFilter: "blur(6px)",
        }}
      />
      {/* Close handle — a subtle transparent grip, only meaningful once the
          drawer is open (clipped to nothing while closed). Tap to close. */}
      <button
        type="button"
        onClick={onToggle}
        aria-label="Close drawer"
        aria-expanded={open}
        tabIndex={open ? 0 : -1}
        className="w-full shrink-0 flex items-center justify-center cursor-pointer"
        style={{ height: 22, background: "transparent" }}
      >
        <span
          style={{
            width: 38,
            height: 4,
            borderRadius: 999,
            background: "rgba(255,255,255,0.35)",
          }}
        />
      </button>

      {/* Token tab strip — four rounded-square icons, top-right. Only when a
          token is linked. "Drawer" is the original Super Chats + Pinned view;
          the others surface token intel. */}
      {token && (
        <div className="absolute top-1.5 right-2 z-10 flex items-center gap-1">
          {DRAWER_TABS.map(({ id, label, icon: Icon }) => {
            const active = drawerTab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setDrawerTab(id)}
                aria-label={label}
                aria-pressed={active}
                title={label}
                className={cn(
                  "h-6 w-6 rounded-md inline-flex items-center justify-center border transition",
                  active
                    ? "bg-green-500 text-black border-green-400"
                    : "bg-ink-800/80 text-ink-300 border-ink-700 hover:text-white hover:border-white/30"
                )}
              >
                <Icon size={13} />
              </button>
            );
          })}
        </div>
      )}

      {/* Content (clipped while collapsed). With a token linked the tab strip
          switches between the original Drawer view and the token panels; the
          Super Chats section is nudged down ~5px to clear the tab icons. */}
      <div
        className="flex-1 min-h-0 overflow-hidden px-3 pb-3 flex flex-col gap-3"
        style={token ? { marginTop: 5 } : undefined}
      >
        {token && drawerTab === "metrics" ? (
          <TokenMetricsPanel token={token} onOpenMenu={openItemMenuAt} />
        ) : token && drawerTab === "callouts" ? (
          <TokenCalloutsPanel token={token} onOpenMenu={openItemMenuAt} />
        ) : token && drawerTab === "trades" ? (
          <TokenTradesPanel token={token} onOpenMenu={openItemMenuAt} />
        ) : (
          <>
            {/* Super Chats — one card at a time, swipe left/right. */}
            {superChats.length > 0 && (
              <section>
                <div className="text-[10px] font-extrabold uppercase tracking-widest text-green-300/80 mb-1.5 px-0.5">
                  Super Chats
                </div>
                <Carousel count={superChats.length}>
                  {superChats.map((sc) => (
                    <SuperChatCard
                      key={sc.id}
                      sc={sc}
                      onOpenMenu={onOpenMenu}
                      onRead={onReadSuperChat}
                      onExpand={onExpandSuperChat}
                    />
                  ))}
                </Carousel>
              </section>
            )}

            {/* Pinned — one card at a time, swipe left/right (separate line). */}
            {pinnedItems.length > 0 && (
              <section>
                <div className="text-[10px] font-extrabold uppercase tracking-widest text-ink-400 mb-1.5 px-0.5">
                  Pinned
                </div>
                <Carousel count={pinnedItems.length}>
                  {pinnedItems.map((item) => (
                    <PinnedItemBubble
                      key={item.id}
                      item={item}
                      onOpenMenu={onOpenMenu}
                      onOpenDeck={onOpenDeck}
                    />
                  ))}
                </Carousel>
              </section>
            )}

            {/* Honest empty state. Both sections above are conditional, so a
                room with no Super Chats received and nothing pinned would
                otherwise open the drawer onto a blank blurred scrim with no
                explanation. Says what the drawer is for instead. */}
            {superChats.length === 0 && pinnedItems.length === 0 && (
                <div className="flex-1 min-h-0 flex flex-col items-center justify-center px-6 text-center">
                  <div className="text-[13px] font-semibold text-ink-300">
                    Nothing pinned yet
                  </div>
                  <div className="mt-1 text-[11px] leading-snug text-ink-500">
                    Super Chats sent to this room and anything the host pins
                    will show up here.
                  </div>
                </div>
              )}
          </>
        )}
      </div>

      {/* Shared ⋮ menu for the Callouts / Recent Trades rows (drawer-anchored,
          rendered here so it's never clipped by the panel scrollers). */}
      {itemMenu && (
        <TokenItemMenu
          style={itemMenu.style}
          onAction={runItemAction}
          onClose={() => setItemMenu(null)}
          canBroadcast={canBroadcast}
        />
      )}

      {/* Action confirmation toast — bottom-center of the drawer. */}
      {drawerToast && (
        <div
          className="pointer-events-none absolute bottom-3 left-1/2 z-[60] -translate-x-1/2"
          role="status"
          aria-live="polite"
        >
          <span className="inline-flex items-center gap-1.5 rounded-full border border-green-400/40 bg-ink-800/95 px-3.5 py-2 text-[12px] font-semibold text-white shadow-2xl backdrop-blur">
            <Check size={14} className="text-green-300" />
            {drawerToast}
          </span>
        </div>
      )}
    </div>
  );
}

/* ── video ────────────────────────────────────────────────────────── */

function VideoPanel({
  host,
  cameraOn = false,
  onToggleCamera,
  backgroundUrl,
}: {
  /** The host's identity — their profile picture is the default placeholder. */
  host?: { username: string; avatarUrl: string | null };
  /** The Go Live graphic — preferred over the PFP while the camera is off. */
  backgroundUrl?: string | null;
  /** Camera on → the PFP is treated as the live feed (mock: no real camera). */
  cameraOn?: boolean;
  /** When provided, a camera toggle button renders bottom-left. */
  onToggleCamera?: () => void;
}) {
  // Match the grid tile: turning the camera ON asks first (the mock stand-in
  // for the browser permission prompt); turning it OFF is immediate.
  const [askCameraOn, setAskCameraOn] = useState(false);
  return (
    <div
      className="group/vpanel relative h-full w-full overflow-hidden"
      style={{ background: INK_900 }}
    >
      {backgroundUrl && !cameraOn ? (
        // The graphic the host added when going live (beta item 14) — the
        // space's cover until the host switches to chart or video.
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={backgroundUrl}
          alt=""
          aria-hidden
          data-testid="liveroom-go-live-graphic"
          className="absolute inset-0 h-full w-full object-cover"
        />
      ) : host ? (
        // Host PFP = the default placeholder; stands in for the live feed when
        // the camera is on (the preview has no real camera). <CamAvatar/> keeps
        // the first-initial layer permanently underneath, so a null / blank /
        // dead avatarUrl degrades to the initial instead of the broken-image
        // glyph the raw <img> used to show.
        <CamAvatar
          src={host.avatarUrl}
          name={host.username}
          // Camera-off dimming rides the `dim` scrim (drawn ABOVE the photo),
          // never `opacity` on the photo — a translucent photo let the
          // first-initial fallback beneath it ghost through the picture.
          dim={cameraOn ? 0 : 0.1}
          initialClassName="font-black"
          initialStyle={{ fontSize: 64 }}
        />
      ) : (
        // Fallback (no host provided, e.g. the video-behind-chart layer).
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-2">
          <div
            className="h-12 w-12 rounded-full flex items-center justify-center"
            style={{ background: INK_800, border: `1px solid ${INK_700}` }}
          >
            <Video size={22} style={{ color: MUTED }} />
          </div>
          <span className="text-[13px] font-semibold" style={{ color: MUTED }}>
            Host camera / HLS
          </span>
        </div>
      )}

      {/* LIVE badge — the camera is on. */}
      {host && cameraOn && (
        <span className="absolute top-3 left-3 z-10 inline-flex items-center gap-1.5 rounded-md bg-black/60 px-2 py-1 text-[10px] font-extrabold uppercase tracking-widest text-white">
          <span
            className="h-1.5 w-1.5 rounded-full bg-green-400 animate-pulse"
            style={{ boxShadow: "0 0 6px rgba(74,222,128,1)" }}
          />
          Live
        </span>
      )}

      {/* Camera toggle — bottom-left of the host's video window. Off → asks
          before activating the feed; on → turns off immediately. */}
      {onToggleCamera && (
        <button
          type="button"
          onClick={() => {
            if (cameraOn) onToggleCamera();
            else setAskCameraOn(true);
          }}
          aria-pressed={cameraOn}
          aria-label={cameraOn ? "Turn camera off" : "Turn camera on"}
          title={cameraOn ? "Turn camera off" : "Turn camera on"}
          className={cn(
            // Only appears on hover of the owner's own video (opacity gate);
            // focus-visible keeps it keyboard-reachable. On touch there is no
            // hover, but pointer-events stay live — so without the hover:none
            // escape hatch this is an INVISIBLE but tappable camera toggle.
            "absolute bottom-3 left-3 z-10 h-9 w-9 rounded-full inline-flex items-center justify-center border backdrop-blur transition opacity-0 group-hover/vpanel:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100",
            cameraOn
              ? "bg-green-500/25 border-green-400 text-green-100"
              : "bg-black/60 border-white/25 text-white hover:bg-black/75"
          )}
        >
          {cameraOn ? <Video size={16} /> : <VideoOff size={16} />}
        </button>
      )}

      {/* "Turn on your camera?" prompt — same stand-in as the grid tiles. */}
      {onToggleCamera && askCameraOn && !cameraOn && (
        <div
          className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-3 px-4 text-center bg-black/75 backdrop-blur-sm"
          role="dialog"
          aria-label="Turn on your camera?"
        >
          <div className="text-white font-semibold text-[15px] leading-tight">
            Turn on your camera?
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setAskCameraOn(false)}
              className="rounded-full px-3.5 py-1.5 text-[12px] font-bold text-white/80 bg-white/10 hover:bg-white/20 transition"
            >
              Not now
            </button>
            <button
              type="button"
              onClick={() => {
                setAskCameraOn(false);
                onToggleCamera();
              }}
              className="rounded-full px-3.5 py-1.5 text-[12px] font-bold text-black bg-green-400 hover:bg-green-300 transition inline-flex items-center gap-1"
            >
              <Video size={14} strokeWidth={2.5} />
              Turn on
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/* ── streamer mode ───────────────────────────────────────────────────── */

// Facecam AREA — the camera surface every Streamer Mode overlays on / sits
// beside the screen share. It reuses the room's responsive VideoStageGrid, so
// it dynamically adjusts for up to 4 co-hosts / speakers:
//   1 → fills the box · 2 → split · 3 → one big + two stacked · 4 → 2×2.
// `orientation="portrait"` flips the 2- and 3-cam splits to STACK vertically
// (used by Mode 3's tall left column). When nobody's on camera yet it shows the
// "Facecam" placeholder. This is the SINGLE source of the streamer camera
// surface, so all three layouts share the exact same behavior.
function FacecamArea({
  participants,
  orientation = "landscape",
  compact = false,
}: {
  participants?: VideoParticipant[];
  orientation?: "landscape" | "portrait" | "row";
  compact?: boolean;
}) {
  const has = participants && participants.length > 0;
  return (
    <div
      className="relative h-full w-full overflow-hidden"
      style={{ background: INK_800 }}
    >
      {has ? (
        <VideoStageGrid
          participants={participants}
          orientation={orientation}
          compact={compact}
        />
      ) : (
        <div className="h-full w-full flex flex-col items-center justify-center gap-1.5">
          <Video size={22} style={{ color: MUTED }} />
          <span className="text-[11px] font-bold" style={{ color: MUTED }}>
            Facecam
          </span>
        </div>
      )}
    </div>
  );
}

// Shared main area for the streamer layouts — the screen share fills its box.
function ScreenShareMain() {
  return (
    <div className="absolute inset-0 flex flex-col items-center justify-center gap-2">
      <div
        className="h-12 w-12 rounded-xl flex items-center justify-center"
        style={{ background: INK_800, border: `1px solid ${INK_700}` }}
      >
        <MonitorUp size={22} style={{ color: MUTED }} />
      </div>
      <span className="text-[13px] font-semibold" style={{ color: MUTED }}>
        Screen share
      </span>
    </div>
  );
}

// Streamer Mode: screen share fills the panel + ONE facecam PiP pinned
// bottom-right (OBS / Twitch style). The PiP holds up to 4 cams responsively.
function StreamerLayout({
  participants,
  ad,
  onAdEnded,
  adOptions,
}: {
  participants?: VideoParticipant[];
  ad?: LiveAd | null;
  onAdEnded?: () => void;
  adOptions?: AdPlaybackOptions;
}) {
  return (
    <div className="relative h-full w-full" style={{ background: INK_900 }}>
      {/* Screen share OR — when an ad is playing — the ad, BEHIND the facecam
          (z-0), so the host stays visible reacting to it. */}
      {ad ? (
        <AdPlayerOverlay
          key={ad.id}
          ad={ad}
          onEnded={() => onAdEnded?.()}
          zClassName="z-0"
          skipInset
          {...adOptions}
        />
      ) : (
        <ScreenShareMain />
      )}
      <div
        className="absolute bottom-2 right-2 z-10 rounded-lg overflow-hidden shadow-lg"
        style={{
          width: 160,
          height: 99,
          border: "1.5px solid rgba(255,255,255,0.22)",
        }}
      >
        <FacecamArea participants={participants} />
      </div>
    </div>
  );
}

// Streamer Mode 2: screen share fills the panel + a full-width facecam STRIP
// along the bottom. The strip holds up to 4 cams responsively — a row that
// splits / grids as more people join.
function StreamerLayout2({
  participants,
  ad,
  onAdEnded,
  adOptions,
}: {
  participants?: VideoParticipant[];
  ad?: LiveAd | null;
  onAdEnded?: () => void;
  adOptions?: AdPlaybackOptions;
}) {
  return (
    <div className="relative h-full w-full" style={{ background: INK_900 }}>
      {ad ? (
        <AdPlayerOverlay
          key={ad.id}
          ad={ad}
          onEnded={() => onAdEnded?.()}
          zClassName="z-0"
          skipInset
          {...adOptions}
        />
      ) : (
        <ScreenShareMain />
      )}
      <div
        className="absolute inset-x-2 bottom-2 z-10 rounded-lg overflow-hidden shadow-lg"
        style={{ height: 116, border: "1.5px solid rgba(255,255,255,0.22)" }}
      >
        {/* row: cams line up as equal side-by-side columns (a vertical divider
            between each) so a 3rd/4th cam splits vertically, not stacked. */}
        <FacecamArea participants={participants} orientation="row" />
      </div>
    </div>
  );
}

// Streamer Mode 3: a 50/50 vertical split down the middle — the LEFT half is
// the facecam area (two video squares stacked, up to 4 responsive via the
// portrait grid) and the RIGHT half is dedicated to the screen share / desktop
// view. While an ad plays it fills the panel BEHIND the facecams (z-0), so the
// right half shows the commercial and the hosts (left) stay visible reacting.
function StreamerLayout3({
  participants,
  ad,
  onAdEnded,
  adOptions,
}: {
  participants?: VideoParticipant[];
  ad?: LiveAd | null;
  onAdEnded?: () => void;
  adOptions?: AdPlaybackOptions;
}) {
  return (
    <div
      className="relative h-full w-full flex gap-0.5"
      style={{ background: INK_900 }}
    >
      {ad && (
        <AdPlayerOverlay
          key={ad.id}
          ad={ad}
          onEnded={() => onAdEnded?.()}
          zClassName="z-0"
          skipInset
          {...adOptions}
        />
      )}
      {/* LEFT — facecams (portrait: 2 cams stack vertically) */}
      <div
        className="relative z-10 h-full w-1/2 overflow-hidden rounded-lg"
        style={{ border: "1.5px solid rgba(255,255,255,0.18)" }}
      >
        <FacecamArea participants={participants} orientation="portrait" />
      </div>
      {/* RIGHT — screen share / desktop (hidden while an ad plays behind, so the
          ad shows through the right half). */}
      {!ad && (
        <div
          className="relative z-10 h-full w-1/2 overflow-hidden rounded-lg"
          style={{
            background: INK_800,
            border: "1.5px solid rgba(255,255,255,0.18)",
          }}
        >
          <ScreenShareMain />
        </div>
      )}
    </div>
  );
}

// World-map geometry, computed ONCE at module load (pure + deterministic, so
// there's no reason to recompute the ~2500-cell land loop on every render). The
// land dots come from rough continent ellipses over an equirectangular grid, so
// there's no external asset; brighter/greener toward the center for the glow.
const WORLD_MAP = (() => {
  const W = 360;
  const H = 180;
  const STEP = 5;
  // Rough continent ellipses [cx, cy, rx, ry] in the 360×180 (lon×lat) space.
  const LAND: [number, number, number, number][] = [
    [66, 52, 40, 30], // North America
    [54, 32, 16, 12], // NW Canada / Alaska
    [120, 28, 12, 10], // Greenland
    [104, 122, 20, 34], // South America
    [186, 50, 20, 16], // Europe
    [196, 104, 27, 36], // Africa
    [266, 54, 58, 33], // Asia
    [250, 88, 15, 14], // India / SE Asia
    [312, 138, 22, 13], // Australia
  ];
  const inLand = (x: number, y: number) =>
    LAND.some(
      ([cx, cy, rx, ry]) => ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1
    );
  const dots: { x: number; y: number; green: boolean }[] = [];
  for (let y = STEP; y < H; y += STEP) {
    for (let x = STEP; x < W; x += STEP) {
      if (!inLand(x, y)) continue;
      const dx = (x - 180) / 180;
      const dy = (y - 84) / 90;
      dots.push({ x, y, green: Math.sqrt(dx * dx + dy * dy) < 0.5 });
    }
  }
  return { W, H, dots };
})();

// Dark, glowing dotted WORLD MAP backdrop for Streamer Mode 4 — a futuristic,
// broadcast-newsroom look in the Sigma green + gray scheme. memo(): it takes no
// props and its output never changes, so it renders ONCE and is skipped on every
// subsequent ContentSlot re-render (e.g. overlay drags / Super Chat slides) —
// no per-frame recompute or 700-node reconciliation.
const WorldMapBackdrop = memo(function WorldMapBackdrop() {
  const { W, H, dots } = WORLD_MAP;
  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      preserveAspectRatio="xMidYMid slice"
      className="absolute inset-0 h-full w-full"
      aria-hidden
    >
      <defs>
        <radialGradient id="wm-glow" cx="50%" cy="44%" r="62%">
          <stop offset="0%" stopColor="rgba(74,222,128,0.20)" />
          <stop offset="45%" stopColor="rgba(74,222,128,0.05)" />
          <stop offset="100%" stopColor="rgba(0,0,0,0)" />
        </radialGradient>
      </defs>
      <rect x="0" y="0" width={W} height={H} fill="#0b0d0e" />
      <rect x="0" y="0" width={W} height={H} fill="url(#wm-glow)" />
      {/* graticule (lat/long grid) */}
      <g stroke="rgba(139,152,165,0.10)" strokeWidth="0.4">
        {Array.from({ length: 11 }, (_, i) => (
          <line key={`v${i}`} x1={i * 36} y1="0" x2={i * 36} y2={H} />
        ))}
        {Array.from({ length: 6 }, (_, i) => (
          <line key={`h${i}`} x1="0" y1={i * 36} x2={W} y2={i * 36} />
        ))}
      </g>
      {/* land dots */}
      <g>
        {dots.map((d, i) => (
          <circle
            key={i}
            cx={d.x}
            cy={d.y}
            r={1.15}
            fill={d.green ? "rgba(74,222,128,0.55)" : "rgba(120,140,135,0.35)"}
          />
        ))}
      </g>
    </svg>
  );
});

// Streamer Mode 4: THREE mid-shot cam frames in ONE horizontal row across the
// centre of a dark glowing world-map backdrop (green + gray, newsroom style).
//
// It used to float the three boxes at upper-middle / bottom-left / bottom-right
// on fixed 196×112 rects. The founder killed that arrangement for one concrete
// reason: the Super Chat ticker lands at top:8 and is 52px tall, and the upper
// box started at top:12 — so an incoming Super Chat sat straight across the top
// speaker's face. The row is centred instead, which puts every frame clear of
// the ticker band with no per-mode special-casing.
//
// The row is <MidShotCamRow/>, the SAME component the Four Mid-Shot Grid uses,
// so "matching the style of the four mid-shot grid" is structural rather than
// copied numbers: equal `flex:1 1 0` frames, the canonical stage-green ring,
// and the identical height / gap / inset. Only the backdrop and the frame count
// tell the two modes apart. Like every streamer mode, an ad plays BEHIND the
// frames so the hosts stay visible reacting to it.
function StreamerLayout4({
  participants,
  ad,
  onAdEnded,
  adOptions,
}: {
  participants?: VideoParticipant[];
  ad?: LiveAd | null;
  onAdEnded?: () => void;
  adOptions?: AdPlaybackOptions;
}) {
  return (
    <div
      className="relative h-full w-full overflow-hidden"
      style={{ background: INK_900 }}
    >
      <WorldMapBackdrop />
      {ad && (
        <AdPlayerOverlay
          key={ad.id}
          ad={ad}
          onEnded={() => onAdEnded?.()}
          zClassName="z-0"
          skipInset
          {...adOptions}
        />
      )}
      {/* Left · middle · right. The LAST frame takes the tail (slice(2)) so a
          4th on-camera speaker still appears (FacecamArea grids up to 4)
          instead of being silently dropped — the same idiom the Four Mid-Shot
          Grid uses for its 4th slot. */}
      <MidShotCamRow
        slots={[
          participants?.slice(0, 1),
          participants?.slice(1, 2),
          participants?.slice(2),
        ]}
      />
    </div>
  );
}

/* ── Camera + Screen Share · Four Mid-Shot Grid ───────────────────────────
 * Two broadcast layouts that reuse the EXACT same camera surface as every
 * streamer mode — <FacecamArea/> → <VideoStageGrid/>, fed the room's single
 * `videoParticipants` array (NewLiveRoomPreview.videoGridParticipants: the
 * host plus every stage participant with video accepted, each carrying its own
 * cameraOn / speaking / onToggleCamera). Nothing here filters or invents
 * participants, so both layouts auto-populate with hosts, co-hosts and
 * speakers exactly like Video mode and Streamer Modes 1-4 do.
 */

// The room's canonical "on stage" green — the SpacesTile / MaxCoHostTile pair
// of `ring-2 ring-green-500/70` (= a 2px rgba(34,197,94,0.7) ring, green-500 at
// 70%) plus this two-layer halo. NOTE the ring layer is replicated as the first
// box-shadow layer on purpose: an inline `boxShadow` REPLACES Tailwind's ring
// composite (`ring-*` is itself a box-shadow), so writing the glow inline would
// otherwise silently drop the ring. Same green, one property.
const STAGE_GREEN_RING =
  "0 0 0 2px rgba(34, 197, 94, 0.7), 0 0 8px rgba(74, 222, 128, 0.45), 0 0 16px rgba(74, 222, 128, 0.22)";

// Pixel "world swirl" geometry for the Camera + Screen Share underlay —
// computed ONCE at module load (pure + deterministic, same discipline as
// WORLD_MAP above, so the ~900-cell spiral loop never re-runs on a render).
// A logarithmic spiral of grid-snapped squares: the pixelated sibling of the
// dotted world map, in the same Sigma green + gray scheme.
const PIXEL_SWIRL = (() => {
  const W = 480;
  const H = 288;
  const CELL = 8; // square size — the "pixelated" grain
  const CX = W * 0.5;
  const CY = H * 0.5;
  const ARMS = 5;
  const STEPS = 220;
  const seen = new Set<string>();
  const cells: { x: number; y: number; o: number; green: boolean }[] = [];
  for (let a = 0; a < ARMS; a++) {
    const phase = (a / ARMS) * Math.PI * 2;
    for (let s = 0; s < STEPS; s++) {
      const t = s / STEPS;
      const r = 8 + 230 * t * t; // slow core, fast outer sweep
      const th = phase + t * Math.PI * 2.7;
      // Wobble breaks the arm into a nebula instead of a clean wire.
      const wob = Math.sin(t * 19 + phase * 3) * 7;
      // Elliptical squash so the swirl reads right in a wide 5:3 panel.
      const gx = Math.round((CX + r * Math.cos(th) * 1.08 + wob) / CELL) * CELL;
      const gy =
        Math.round((CY + r * Math.sin(th) * 0.6 + wob * 0.5) / CELL) * CELL;
      if (gx < -CELL || gy < -CELL || gx > W || gy > H) continue;
      const key = `${gx},${gy}`;
      if (seen.has(key)) continue;
      seen.add(key);
      cells.push({ x: gx, y: gy, o: 0.46 - 0.36 * t, green: t < 0.62 });
    }
  }
  return { W, H, CELL, cells };
})();

// Camera + Screen Share underlay: a deep gradient wash + the pixel swirl.
// memo(): props-free and its output never changes, so it renders once and is
// skipped on every subsequent ContentSlot re-render (overlay drags, Super Chat
// slides, chat ticks). Pure CSS/SVG — no network asset, no rAF loop.
const SwirlBackdrop = memo(function SwirlBackdrop() {
  const { W, H, CELL, cells } = PIXEL_SWIRL;
  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      preserveAspectRatio="xMidYMid slice"
      className="absolute inset-0 h-full w-full"
      aria-hidden
    >
      <defs>
        <linearGradient id="sw-wash" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#0a0f0d" />
          <stop offset="52%" stopColor="#101417" />
          <stop offset="100%" stopColor="#0b0e12" />
        </linearGradient>
        <radialGradient id="sw-core" cx="50%" cy="50%" r="58%">
          <stop offset="0%" stopColor="rgba(74,222,128,0.26)" />
          <stop offset="40%" stopColor="rgba(56,189,248,0.07)" />
          <stop offset="100%" stopColor="rgba(0,0,0,0)" />
        </radialGradient>
      </defs>
      <rect x="0" y="0" width={W} height={H} fill="url(#sw-wash)" />
      <rect x="0" y="0" width={W} height={H} fill="url(#sw-core)" />
      <g>
        {cells.map((c, i) => (
          <rect
            key={i}
            x={c.x}
            y={c.y}
            width={CELL - 1.4}
            height={CELL - 1.4}
            rx={1}
            fill={
              c.green
                ? `rgba(74,222,128,${c.o.toFixed(3)})`
                : `rgba(125,146,160,${(c.o * 0.85).toFixed(3)})`
            }
          />
        ))}
      </g>
    </svg>
  );
});

// Rippled dot-matrix geometry for the Four Mid-Shot Grid underlay — computed
// ONCE at module load, same as WORLD_MAP / PIXEL_SWIRL. A concentric standing
// wave over a regular grid: dots swell and thin in rings, which reads as a
// modern broadcast backdrop and stays a sibling of the world map's dot field
// rather than a foreign style.
const RIPPLE_FIELD = (() => {
  const W = 480;
  const H = 288;
  const STEP = 12;
  const dots: { x: number; y: number; r: number; green: boolean }[] = [];
  for (let y = STEP / 2; y < H; y += STEP) {
    for (let x = STEP / 2; x < W; x += STEP) {
      const dx = (x - W / 2) / W;
      const dy = (y - H / 2) / H;
      const d = Math.sqrt(dx * dx + dy * dy);
      const wave = 0.5 + 0.5 * Math.sin(d * 27 - 1.1);
      const r = 0.55 + 2.15 * wave * (1 - Math.min(d * 1.15, 1));
      if (r <= 0.32) continue;
      dots.push({
        x,
        y,
        r: Math.round(r * 100) / 100,
        green: wave > 0.6 && d < 0.44,
      });
    }
  }
  return { W, H, STEP, dots };
})();

// Four Mid-Shot Grid underlay: gradient wash + a 45° hairline lattice + the
// ripple dot field. memo() for the same reason as the other two backdrops.
const RippleBackdrop = memo(function RippleBackdrop() {
  const { W, H, dots } = RIPPLE_FIELD;
  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      preserveAspectRatio="xMidYMid slice"
      className="absolute inset-0 h-full w-full"
      aria-hidden
    >
      <defs>
        <linearGradient id="rp-wash" x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stopColor="#0d1114" />
          <stop offset="100%" stopColor="#080a0c" />
        </linearGradient>
        <linearGradient id="rp-band" x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stopColor="rgba(74,222,128,0.00)" />
          <stop offset="50%" stopColor="rgba(74,222,128,0.13)" />
          <stop offset="100%" stopColor="rgba(74,222,128,0.00)" />
        </linearGradient>
      </defs>
      <rect x="0" y="0" width={W} height={H} fill="url(#rp-wash)" />
      {/* 45° hairline lattice */}
      <g stroke="rgba(139,152,165,0.075)" strokeWidth="0.5">
        {Array.from({ length: 33 }, (_, i) => (
          <line
            key={`d${i}`}
            x1={i * 24 - H}
            y1="0"
            x2={i * 24}
            y2={H}
          />
        ))}
      </g>
      {/* centre band — puts the light exactly where the cam row sits */}
      <rect x="0" y={H * 0.24} width={W} height={H * 0.52} fill="url(#rp-band)" />
      <g>
        {dots.map((d, i) => (
          <circle
            key={i}
            cx={d.x}
            cy={d.y}
            r={d.r}
            fill={
              d.green ? "rgba(74,222,128,0.5)" : "rgba(125,146,160,0.28)"
            }
          />
        ))}
      </g>
    </svg>
  );
});

// The SHARED surface of the two Camera + Screen Share panes — the whole point
// of the fix, so it is ONE object both panes spread:
//   • height   — identical for the cam and the share (the reference has the
//                webcam pane and the shared screen ending on the same lines,
//                top and bottom). 72% leaves the frame visible above/below,
//                which is where — and the ONLY place where — the swirl pattern
//                is meant to read. Only the WIDTHS differ (cam minor, share
//                hero).
//   • boxShadow — the room's one on-stage green (STAGE_GREEN_RING), same value
//                on both, so neither pane has a border the other lacks. No
//                second green, no white hairline.
//   • background — OPAQUE INK_900. This is the underlay fix: the share pane
//                used to be rgba(36,36,41,0.82), i.e. 18% see-through, so the
//                SwirlBackdrop showed straight through the "screen". The
//                backdrop belongs to the outer frame only; both panes are
//                solid surfaces sitting ON it.
const CAMSHARE_PANE = {
  height: "72%",
  background: INK_900,
  boxShadow: STAGE_GREEN_RING,
} as const;

// Camera + Screen Share: the broadcast proportion from the reference — a SMALL
// portrait mid-shot camera pane on the LEFT (the minor pane, ~30% of the row)
// beside the screen share as the HERO on the RIGHT, BOTH the same height and
// both wearing the same green Sigma stage ring. The pixel world-swirl sits
// behind them in the outer frame and does NOT show through either pane (see
// CAMSHARE_PANE). Widths are percentages, not fixed px, so the same proportion
// survives the fullscreen expand. The cam pane runs `orientation="portrait"`,
// so a 2nd cam stacks under the 1st inside the narrow column instead of
// squeezing side by side; 3 and 4 fall back to the grid's own splits. While an
// ad plays it fills the frame BEHIND the cams (z-0) exactly like the streamer
// modes, and the share box steps aside so the commercial is what the room sees.
function CamShareLayout({
  participants,
  ad,
  onAdEnded,
  adOptions,
}: {
  participants?: VideoParticipant[];
  ad?: LiveAd | null;
  onAdEnded?: () => void;
  adOptions?: AdPlaybackOptions;
}) {
  return (
    <div
      className="relative h-full w-full overflow-hidden"
      style={{ background: INK_900 }}
    >
      <SwirlBackdrop />
      {ad && (
        <AdPlayerOverlay
          key={ad.id}
          ad={ad}
          onEnded={() => onAdEnded?.()}
          zClassName="z-0"
          skipInset
          {...adOptions}
        />
      )}
      <div className="absolute inset-0 z-10 flex items-center gap-2.5 px-3">
        {/* LEFT — the MINOR camera pane. */}
        <div
          className="relative shrink-0 overflow-hidden rounded-lg"
          style={{ ...CAMSHARE_PANE, width: "30%" }}
        >
          <FacecamArea
            participants={participants}
            orientation="portrait"
            compact
          />
        </div>
        {/* RIGHT — the HERO screen share. Same ScreenShareMain element the
            plain Screen Share mode uses, so there is only ever ONE share
            surface in the room. Hidden while an ad plays behind. */}
        {!ad && (
          <div
            className="relative flex-1 min-w-0 overflow-hidden rounded-lg"
            style={CAMSHARE_PANE}
          >
            <ScreenShareMain />
          </div>
        )}
      </div>
    </div>
  );
}

// Full-Bleed Cam + Share (30/70) — the TWELFTH content mode, and deliberately
// the OPPOSITE treatment to `camshare` above, which keeps its green Sigma
// rings, its inset frame and its swirl underlay (all founder-approved; nothing
// here touches it).
//
// This one is edge to edge: the camera takes the LEFT 30% of the content width
// and the screen share the RIGHT 70%, the two panes meeting on a single seam
// with NO gap, NO inset from the panel, NO rounded corners, NO ring and NO
// border on either side. There is no underlay either — with both panes bleeding
// to the edges there is no frame left for one to show through.
//
// Both surfaces are the EXISTING ones, per the reuse rule: the camera side is
// <FacecamArea/> → <VideoStageGrid/> (the single streamer/camshare camera
// surface, fed the room's one `videoParticipants` array, so it populates with
// hosts / co-hosts / speakers identically and shows the "Facecam" placeholder
// when nobody is on camera), and the share side is <PlainScreenShareLayout/> —
// literally the component the plain `screenshare` mode renders, not a second
// share surface. `orientation="portrait"` matches camshare's narrow column: a
// 2nd cam stacks UNDER the 1st in the 30% column instead of being squeezed
// side by side.
//
// Ads follow the streamer-mode contract (this mode is in `isStreamerMode`, so
// the panel-level overlay is suppressed): the ad fills the frame at z-0 behind
// the cameras and the share pane steps aside, so the room sees the commercial
// while the hosts stay visible reacting to it.
function FullBleedCamShareLayout({
  participants,
  ad,
  onAdEnded,
  adOptions,
}: {
  participants?: VideoParticipant[];
  ad?: LiveAd | null;
  onAdEnded?: () => void;
  adOptions?: AdPlaybackOptions;
}) {
  return (
    <div
      className="relative h-full w-full overflow-hidden"
      style={{ background: INK_900 }}
    >
      {ad && (
        <AdPlayerOverlay
          key={ad.id}
          ad={ad}
          onEnded={() => onAdEnded?.()}
          zClassName="z-0"
          skipInset
          {...adOptions}
        />
      )}
      {/* No gap / no padding on the row, and no radius / ring / border on
          either child — that IS the full-bleed brief. */}
      <div className="absolute inset-0 z-10 flex">
        {/* LEFT — camera, 30% of the content width, flush to the left edge. */}
        <div
          className="relative h-full shrink-0 overflow-hidden"
          style={{ width: "30%" }}
        >
          <FacecamArea
            participants={participants}
            orientation="portrait"
            compact
          />
        </div>
        {/* RIGHT — screen share, the remaining 70%, flush to the right edge.
            Hidden while an ad plays behind (same rule as camshare). */}
        {!ad && (
          <div className="relative h-full min-w-0 flex-1 overflow-hidden">
            <PlainScreenShareLayout />
          </div>
        )}
      </div>
    </div>
  );
}

// Dual Host + Screen Share (25/50/25) — the THIRTEENTH content mode, and the
// three-way sibling of `camsharefull` directly above. Same full-bleed contract,
// nothing new invented: a mid-shot host on the LEFT 25%, the screen share as
// the 50% hero in the MIDDLE, a second mid-shot host on the RIGHT 25%. The
// three panes meet on two seams with NO gap, NO inset, NO rounded corners, NO
// ring and NO border on any of them, and there is no underlay — with all three
// bleeding to the edges there is no frame left for one to show through.
//
// Every surface is an EXISTING one, per the reuse rule: the two host panes are
// <FacecamArea/> → <VideoStageGrid/> (the one camera surface every streamer
// mode draws) and the middle is <PlainScreenShareLayout/> — literally the
// component the plain `screenshare` mode renders, NOT a second share surface.
// `orientation="portrait"` matches the narrow columns: a 2nd cam inside one
// pane stacks UNDER the 1st instead of being squeezed side by side.
//
// ALLOCATION — one array, no second source and no re-filter. The panes slice
// the room's single `videoParticipants` (NewLiveRoomPreview.videoGridParticipants:
// host first, then everyone with video on, capped at 4) by INDEX:
//   • 0 participants → both panes show FacecamArea's "Facecam" placeholder, so
//     the 25/50/25 split still reads before anyone is on camera.
//   • 1 → participant 1 fills the LEFT pane; the RIGHT stays "Facecam".
//   • 2 → participant 1 LEFT, participant 2 RIGHT — the named case.
//   • 3+ → participant 1 LEFT and the TAIL (slice(1)) in the RIGHT pane, where
//     the portrait grid stacks them (2 → top/bottom, 3 → big + two, capped at
//     4 by VideoStageGrid). Nobody is silently dropped — exactly the tail idiom
//     Streamer Mode 4 and the Four Mid-Shot Grid already use for their last
//     slot.
//
// Ads follow the streamer-mode contract (this mode is in `isStreamerMode`, so
// the panel-level overlay is suppressed): the ad fills the frame at z-0 behind
// the cameras and the share pane steps aside, so the room sees the commercial
// while both hosts stay visible reacting to it.
function DualHostShareLayout({
  participants,
  ad,
  onAdEnded,
  adOptions,
}: {
  participants?: VideoParticipant[];
  ad?: LiveAd | null;
  onAdEnded?: () => void;
  adOptions?: AdPlaybackOptions;
}) {
  const left = participants?.slice(0, 1);
  const right = participants?.slice(1);
  return (
    <div
      className="relative h-full w-full overflow-hidden"
      style={{ background: INK_900 }}
    >
      {ad && (
        <AdPlayerOverlay
          key={ad.id}
          ad={ad}
          onEnded={() => onAdEnded?.()}
          zClassName="z-0"
          skipInset
          {...adOptions}
        />
      )}
      {/* No gap / no padding on the row, and no radius / ring / border on any
          child — that IS the full-bleed brief. */}
      <div className="absolute inset-0 z-10 flex">
        {/* LEFT — host 1, 25% of the content width, flush to the left edge. */}
        <div
          className="relative h-full shrink-0 overflow-hidden"
          style={{ width: "25%" }}
        >
          <FacecamArea participants={left} orientation="portrait" compact />
        </div>
        {/* MIDDLE — the screen-share hero, 50%. Hidden while an ad plays behind
            (same rule as camshare / camsharefull), so the ad shows through the
            middle while both host panes stay live. `flex-1` would give it the
            leftover width either way; the explicit 50% keeps the ratio exact
            and independent of whether the right pane is rendered. */}
        {!ad && (
          <div
            className="relative h-full shrink-0 overflow-hidden"
            style={{ width: "50%" }}
          >
            <PlainScreenShareLayout />
          </div>
        )}
        {/* RIGHT — host 2 (plus the tail), the remaining 25%, flush to the
            right edge. min-w-0 + flex-1 so it always closes the row exactly,
            with or without the middle pane. */}
        <div className="relative h-full min-w-0 flex-1 overflow-hidden">
          <FacecamArea participants={right} orientation="portrait" compact />
        </div>
      </div>
    </div>
  );
}

// THE mid-shot cam row — one horizontal band of EQUAL green-ringed frames
// centred in the panel. Shared by the Four Mid-Shot Grid (4 frames) and
// Streamer Mode 4 (3 frames), which is what makes the founder's "matching the
// style of the four mid-shot grid" literally true instead of a look-alike: the
// frames, their ring, their height, the gap and the inset all come from here,
// so the two modes can never drift apart.
//
// The frames are FIXED, not participant-driven (`flex: 1 1 0` each, so they are
// always equal width) and fill left-to-right as people turn their cameras on.
// An unfilled slot shows FacecamArea's "Facecam" placeholder, which is what
// makes the row read as an n-way broadcast split even before anyone is live.
// The WHO is still decided entirely upstream by `videoGridParticipants`.
//
// `height: 56%` centred is also the ticker-clearance rule: the Super Chat
// slide-in occupies the top 60px of the panel, and centring a 56%-tall row
// keeps the frames' top edge below that band at every panel height the room
// uses, including fullscreen (the taller the panel, the bigger the margin).
function MidShotCamRow({ slots }: { slots: (VideoParticipant[] | undefined)[] }) {
  return (
    <div className="absolute inset-0 z-10 flex items-center justify-center gap-1.5 px-2.5">
      {slots.map((slot, i) => (
        <div
          key={i}
          className="relative min-w-0 overflow-hidden rounded-lg"
          style={{
            flex: "1 1 0",
            height: "56%",
            boxShadow: STAGE_GREEN_RING,
          }}
        >
          <FacecamArea participants={slot} compact />
        </div>
      ))}
    </div>
  );
}

// Four Mid-Shot Grid: FOUR equal green-ringed mid-shot frames in ONE horizontal
// row across the center of the frame, over the ripple pattern. Slot n takes
// participant n, and the last slot takes the tail (slice(3)) so a 5th
// on-camera speaker still lands somewhere instead of being silently dropped —
// the same index-slice idiom Streamer Mode 4 uses for its three frames.
function QuadCamRowLayout({
  participants,
  ad,
  onAdEnded,
  adOptions,
}: {
  participants?: VideoParticipant[];
  ad?: LiveAd | null;
  onAdEnded?: () => void;
  adOptions?: AdPlaybackOptions;
}) {
  const slots = [0, 1, 2, 3].map((i) =>
    i === 3 ? participants?.slice(3) : participants?.slice(i, i + 1)
  );
  return (
    <div
      className="relative h-full w-full overflow-hidden"
      style={{ background: INK_900 }}
    >
      <RippleBackdrop />
      {ad && (
        <AdPlayerOverlay
          key={ad.id}
          ad={ad}
          onEnded={() => onAdEnded?.()}
          zClassName="z-0"
          skipInset
          {...adOptions}
        />
      )}
      <MidShotCamRow slots={slots} />
    </div>
  );
}

// Plain Screen Share: the whole panel is the screen share — no facecam boxes.
// (When an ad is active the panel-level AdPlayerOverlay covers it, same as the
// non-streamer modes.)
function PlainScreenShareLayout() {
  return (
    <div className="relative h-full w-full" style={{ background: INK_900 }}>
      <ScreenShareMain />
    </div>
  );
}

// Sigma: screen-share the ACTUAL Sigma app (the 4U / main interface) so the host
// can navigate the live app on-stream. The iframe points at /feed — the main
// app, NOT the live room — so there's no recursive video of the room itself.
// It's rendered at a DESKTOP viewport width (BASE_W) and scaled down to fit, so
// the app shows its full desktop chrome (left nav, no bottom mobile nav) — a
// clean "share of the whole desktop app" instead of a zoomed-in mobile view.
const SIGMA_SHARE_BASE_W = 1280;
function SigmaAppShareLayout({ paused = false }: { paused?: boolean }) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState({ scale: 0.4, h: 800 });
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const measure = () => {
      const w = el.clientWidth;
      const h = el.clientHeight;
      if (w <= 0 || h <= 0) return;
      const scale = w / SIGMA_SHARE_BASE_W;
      const logicalH = Math.ceil(h / scale);
      setBox((prev) =>
        prev.scale === scale && prev.h === logicalH
          ? prev
          : { scale, h: logicalH }
      );
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return (
    <div
      className="relative flex h-full w-full flex-col"
      style={{ background: INK_900 }}
    >
      {/* Fake browser chrome — reads as "screen sharing the Sigma app". */}
      <div
        className="flex h-6 shrink-0 items-center gap-1.5 px-2"
        style={{ background: INK_800, borderBottom: `1px solid ${INK_700}` }}
      >
        <span
          className="h-2 w-2 rounded-full"
          style={{ background: "#ff5f57" }}
        />
        <span
          className="h-2 w-2 rounded-full"
          style={{ background: "#febc2e" }}
        />
        <span
          className="h-2 w-2 rounded-full"
          style={{ background: "#28c840" }}
        />
        <span
          className="ml-2 truncate text-[9px] font-semibold"
          style={{ color: MUTED }}
        >
          app.sigma.so/feed
        </span>
        <span className="ml-auto inline-flex items-center gap-1 text-[8px] font-extrabold uppercase tracking-wider text-green-300">
          <span className="h-1.5 w-1.5 rounded-full bg-green-400" />
          Sharing
        </span>
      </div>
      {/* Desktop app render, scaled to fit. Same-origin → the logged-in session
          renders /feed; links inside navigate the live app. NOT the room.
          When the room is PARKED (minimized) the iframe src drops to about:blank
          so a backgrounded room isn't running a whole second app instance
          (its polling/timers/React tree); it reloads /feed on restore. */}
      <div ref={wrapRef} className="relative min-h-0 flex-1 overflow-hidden">
        <iframe
          src={paused ? "about:blank" : "/feed"}
          title="Sigma — live app screen share"
          className="absolute left-0 top-0 border-0"
          style={{
            width: SIGMA_SHARE_BASE_W,
            height: box.h,
            transform: `scale(${box.scale})`,
            transformOrigin: "top left",
          }}
        />
      </div>
    </div>
  );
}

/* ── chart (real TradingView candlesticks + reused TA tooling) ───────── */

// Normalize a searched symbol → bare uppercase ticker (drops $, spaces,
// punctuation; capped at 10 chars).
function normTicker(s: string): string {
  return s
    .replace(/[^a-zA-Z0-9]/g, "")
    .toUpperCase()
    .slice(0, 10);
}

// Deterministic up/down bias for a pinned custom ticker (so different pinned
// symbols don't all render green). The room's own token keeps its real bias.
function tickerUp(t: string): boolean {
  let h = 0;
  for (let i = 0; i < t.length; i++) h = (h * 31 + t.charCodeAt(i)) >>> 0;
  return h % 2 === 0;
}

/* ── THE CHART CONTROLS' SKIN (founder 2026-08-16) ────────────────────────
   "Change their color from black to match the blended style of the arrow so
    they blend into the chart background."

   The three tool triggers ship as `bg-black/70 backdrop-blur-md
   border-ink-700 text-ink-100` (LaunchCandleChart.tsx:479/803/1444) — bright
   plates sitting ON the chart. This is the arrow's treatment, verbatim, so the
   arrow and the tools it opens read as one control instead of two designs.

   `cn` is twMerge-backed, so these genuinely REPLACE the conflicting base
   classes rather than piling up behind them. backdrop-blur-none is explicit
   for the same reason it was dropped from the arrow: there is nothing to blur
   once the fill matches the canvas behind it, and it was a compositing layer
   over a surface that repaints every tick.

   ⚠️ SHARED, NOT PASTED THREE TIMES. Three copies is how the fourth tool ships
   black. */
const CHART_TOOL_SKIN =
  "bg-[#1d1d22]/90 backdrop-blur-none border-white/[0.07] text-ink-400 " +
  "hover:text-white hover:border-white/20 hover:bg-[#1d1d22]";

// Timeframe cycle: the visible label + the value fed to TradingViewCandles
// (its CANDLE_COUNT keys are lowercase 1m/5m/15m/1h/4h/24h/7d, so each label
// maps to a real, distinct candle density).
const TIMEFRAMES: { label: string; tf: string }[] = [
  { label: "1m", tf: "1m" },
  { label: "5m", tf: "5m" },
  { label: "15m", tf: "15m" },
  { label: "1H", tf: "1h" },
  { label: "4H", tf: "4h" },
  { label: "1D", tf: "24h" },
  { label: "All", tf: "7d" },
];

/* ChartSurface — the shared candlestick chart + the three reused launchpad
   control dropdowns (drawing tools / chart type / indicators, top-left) + the
   interactive drawing overlay, plus a ticker search you can pin (top-right).
   Rendered for BOTH 'chart' (opaque charcoal canvas) and 'videochart' (data
   at full opacity over a transparent canvas, floating on the video) modes. */
export function ChartSurface({
  chart,
  overlay,
  active = true,
  videoParticipants,
  videoHost,
  hostCameraOn = false,
  superChatActive = false,
  initialChartType = "candles",
  hideSearch = false,
  scrollFriendly = false,
  searchReplacesTickerOnExpand = false,
  portalMenus = false,
  candleLaunch,
  onControlsOpenChange,
  tradeMarks,
}: {
  chart?: ChartToken | null;
  /* ── THIS SESSION'S FILLS, PINNED TO THE SERIES (founder 2026-08-16) ──────
     "When a Quick Buy or Quick Sell executes, show the trade directly on the
      chart line (not floating next to it)."

     Passed straight THROUGH to the engine, deliberately: only the engine holds
     the price scale, and the marker this replaces sat outside it on a fixed
     band precisely because it could not reach one. Omitted ⇒ no overlay.
     ⚠️ STRUCTURAL, NOT `import type { DeckBuyMarker }`. DecksDrawer imports
     ChartSurface from this file, so importing its type back would close a
     module cycle. The shape is DeckBuyMarker's; tsc still checks the call
     site against it. */
  tradeMarks?: {
    mint: string;
    ticker: string;
    side: "buy" | "sell";
    at: number;
    solIn: number;
    signature?: string;
    simulated?: boolean;
  }[];
  overlay?: boolean;
  /** Chart type the surface opens on. The DEX detail sheet passes "line" to get
   *  the green line chart; the room's Chart mode keeps the "candles" default. */
  initialChartType?: ChartType;
  /** Hide the ticker-search field. The DEX detail sheet is bound to ONE token
   *  (its metrics + Buy button), so it must not let you re-chart a different
   *  symbol; the room's Chart mode keeps the search. */
  hideSearch?: boolean;
  /** The surface lives in a vertically SCROLLABLE sheet (the DEX detail, where
   *  the chart fills the viewport and stats sit below the fold). Frees the
   *  vertical wheel + touch-drag so the sheet can scroll to the stats, while
   *  keeping crosshair / drag-pan / pinch. The room's full-panel Chart mode
   *  leaves this off. */
  scrollFriendly?: boolean;
  /** ── THE ONE INTENDED ROOM/DRAWER DIFFERENCE (founder 2026-08-15) ────────
   *
   *  "When the collapsible arrow is EXPANDED, the low-opacity ticker in the
   *   top right DISAPPEARS and the SEARCH BAR appears in its place. Collapsed,
   *   the room shows the ticker exactly like the drawer."
   *
   *  ONE prop, because it is ONE behaviour: this surface's top-right corner is
   *  shared by two readouts that can never be up at the same time, and this
   *  flag says "cross-fade them with the arrow". Collapsed → the drawer's
   *  ticker watermark, same 13px/800 white/60 glyphs, same plot-edge anchor.
   *  Expanded → the ticker steps aside and the ticker-search pill takes the
   *  corner (the search's own `controlsOpen` gating is unchanged; this is what
   *  gives it something to swap WITH).
   *
   *  ⚠️ DELIBERATELY NOT FOLDED INTO ANOTHER FLAG. Every other room/drawer
   *  divergence was collapsed in this same pass — the corner arrow, the inline
   *  MCap header and the in-flow stat strip used to hang off one `cornerControls`
   *  boolean and are now simply how this surface draws, everywhere. This is the
   *  single remaining difference, so it gets a name that says exactly what it
   *  does at the call site rather than riding on a flag that means something
   *  else.
   *
   *  ROOM ONLY. The drawer is bound to one token, hides the search entirely
   *  (`hideSearch`) and keeps its watermark as a sibling of this surface — it
   *  has nothing to swap, so it never passes this. */
  searchReplacesTickerOnExpand?: boolean;
  /** Fires when the top-left arrow opens or closes.
   *
   *  WHY THIS LEAVES THE COMPONENT AT ALL: expanding the arrow puts the
   *  ticker-search pill in the top-right corner — and the panel's
   *  expand/fullscreen button lives at that exact `top-2 right-2` spot. It is
   *  a SIBLING of this surface (ContentSlot's panel chrome, shared by all nine
   *  content modes), so it cannot read this state and cannot be moved from in
   *  here. The panel listens and relocates its own button.
   *
   *  Called from the toggle handler, NOT from an effect: effect-derived state
   *  lands one commit late, which would leave the button sitting under the
   *  search pill for a frame on every open. */
  onControlsOpenChange?: (open: boolean) => void;
  /** Render the chart-type dropdown's panel through a <body> portal (fixed,
   *  z-[210]) instead of in flow. ONLY the deck drawer's card detail passes
   *  this: there the chart lives in a `overflow-y-auto` region with the Buy
   *  CTA as a `shrink-0` footer directly beneath, which clipped the panel and
   *  covered its bottom row (the timeframe) with the Buy button — a dead
   *  option on top of a purchase CTA. The room's Chart mode has no clipping
   *  ancestor and keeps the in-flow panel it has always had. */
  portalMenus?: boolean;
  /** The launch row backing the CANDLESTICK view (founder 2026-08-11).
   *
   *  When present AND the surface is on candles, this surface stops drawing
   *  candles of its own and mounts the DOCK'S SEMI-EXPANDED TRADING CARD —
   *  `DockTokenChartCard`, the real component, not a copy of its parts. An
   *  earlier pass rebuilt that card's MCap header + StripStat strip here by
   *  hand and was rejected ("Do not build a new version. Just reuse the
   *  existing implementation."); the hand-rolled `candleStats` prop it took is
   *  what this replaces.
   *
   *  A LAUNCH ROW, not a bag of numbers, because the card needs the whole
   *  Tv2TokenData context (its chart resolves the mint against the real series
   *  endpoint) — five formatted figures cannot feed it. LINE mode ignores this
   *  entirely: the green line chart and its corner arrow are signed off and
   *  untouched. Omit it — as a pinned custom ticker with no launch row does —
   *  and candles render bare, exactly as before. */
  candleLaunch?: FakeSigmaLaunch | null;
  /* ⚠️ `onChartTypeChange` is GONE (2026-08-13). Its only consumer was the deck
     drawer, which mirrored the chart type into local state purely to hide its
     own top-right MC chip while the dock card printed market cap top-left.
     That chip is deleted and the drawer draws no chrome of its own on this
     chart any more, so nothing outside this component needs to know which way
     the chart is drawn — the `cardActive` gate inside it already stands the
     line-mode header + strip down on candles. */
  /** True only when this chart is the ACTIVE content mode (chart/videochart).
   *  When false the surface is mounted-but-hidden (inert), so a focus-loss on
   *  the ticker input is a hide artifact — not a user commit. */
  active?: boolean;
  /** Everyone on camera — the room's ONE `videoGridParticipants` array, handed
   *  down untouched from ContentSlot. Video + Chart draws its video-behind
   *  layer from THIS, so the mode is multi-cam exactly like Video mode is
   *  (1/2/3/4 splits, capped at 4, CamAvatar PFP when a camera is off). Empty →
   *  the single-host <VideoPanel/> fallback below, same as Video mode. */
  videoParticipants?: VideoParticipant[];
  /** Host identity for the video shown behind the Video + Chart overlay — the
   *  EMPTY-state fallback only, now that the grid handles the populated case. */
  videoHost?: { username: string; avatarUrl: string | null };
  hostCameraOn?: boolean;
  /** A Super Chat is sliding/typing across the TOP of the video. While true the
   *  top chart-control bar (tools + search) fades out so it doesn't collide
   *  with the Super Chat on the same eyeline, then fades back when it clears. */
  superChatActive?: boolean;
}) {
  // The fixture universe (the typeahead, a searched symbol's launch row) and
  // the seeded candle walk are demo furniture: off, the search finds nothing,
  // and a symbol with no real series says so instead of drawing a made-up one.
  const demo = useRoomDemoFurniture();
  // Defaults to the room's attached token ticker.
  const defaultTicker = (chart?.ticker ?? "SIGMA").toUpperCase();
  // The currently-charted symbol + the (editable) ticker-field text.
  const [ticker, setTicker] = useState(defaultTicker);
  const [draft, setDraft] = useState(defaultTicker);
  // Ticker-search typeahead: results matching the draft (by ticker OR name)
  // across the whole DEX/Launchpad token universe, shown while the field is
  // focused so the user can pick a real token instead of guessing a symbol.
  const [searchFocused, setSearchFocused] = useState(false);

  /* ── FOLLOW THE ROOM'S TOKEN WHEN IT CHANGES ─────────────────────────────
     `defaultTicker` is a PROP-DERIVED value but `ticker` is STATE seeded from
     it, and in the room those two are seeded at different moments. The room's
     ChartSurface is mounted once, for the life of the room, with NO key and no
     remount on mode changes (see the wrapper comment at the room call site) —
     deliberately, so the searched symbol / timeframe / drawings survive a
     Chart → Video → Chart round-trip. But at that first mount the room has no
     attached token yet, so `chart` is null and this seeds to the "SIGMA"
     string fallback. Linking a token later moved `defaultTicker` and left
     `ticker` behind, which is the bug this fixes: `isDefault` went FALSE, so
     `cardLaunch` below stopped reading the room's own launch row and instead
     looked the stale symbol up in FAKE_SIGMA_LAUNCHES — where "SIGMA" does not
     exist (the room's $SIGMA is DecksDrawer's local SIGMA_TOKEN clone, never
     in that array). Result: null → no card → bare candles, on a room whose top
     bar was reading $BONK. Every ticker but the coincidental "SIGMA" hit it.

     Follow the default ONLY while the viewer is still ON the default. Someone
     who searched their own symbol keeps it — the canvas (seed/up/priceUsd all
     key off `isDefault`) is showing THAT token, so re-charting under them
     would be the same wrong-numbers-on-a-trading-surface hazard in reverse.
     Comparing against the PREVIOUS default, not the new one, is what makes
     that distinction possible at all.
     Adjusting state during render (rather than in an effect) is React's own
     prescription for derived state: it re-renders before committing, so the
     card and the canvas never paint one frame of the stale symbol. */
  const [syncedDefault, setSyncedDefault] = useState(defaultTicker);
  if (syncedDefault !== defaultTicker) {
    const following = ticker === syncedDefault;
    setSyncedDefault(defaultTicker);
    if (following) {
      setTicker(defaultTicker);
      // Don't stomp a half-typed search: the field is the viewer's, and
      // applyTicker() on blur will commit whatever they meant.
      if (!searchFocused) setDraft(defaultTicker);
    }
  }
  const searchMatches =
    demo && searchFocused && draft.trim()
      ? FAKE_SIGMA_LAUNCHES.filter((l) => {
          const q = draft.trim().toLowerCase();
          return (
            l.ticker.toLowerCase().includes(q) ||
            l.name.toLowerCase().includes(q)
          );
        }).slice(0, 6)
      : [];
  // Commit a picked token from the typeahead — becomes the charted symbol.
  const pickTicker = (t: string) => {
    const up = t.toUpperCase();
    setTicker(up);
    setDraft(up);
    setSearchFocused(false);
  };

  // Mirror `active` into a ref, updated during render, so the ticker input's
  // onBlur can distinguish a REAL user blur (chart visible → commit the typed
  // symbol) from a blur FORCED by the mode switch making the wrapper `inert`
  // (chart hidden → discard the half-typed draft instead of committing a
  // partial symbol + wiping drawings). Reading the ref (not the prop) is robust
  // to which handler closure React dispatches the forced blur to.
  const activeRef = useRef(active);
  activeRef.current = active;

  // Chart-control state — mirrors LaunchCandleChart so the reused dropdowns +
  // drawing overlay drive the chart exactly as they do in the launchpad.
  const [chartType, setChartType] = useState<ChartType>(initialChartType);
  // Timeframe (a CANDLE_COUNT key), default 5m. Chosen inside the chart-type
  // dropdown now.
  //
  // ⚠️ `tf` DRIVES THIS SURFACE'S OWN <TradingViewCandles/> AND NOTHING ELSE —
  // i.e. the signed-off green LINE chart and bare candles (a pinned ticker with
  // no launch row). Those are the only states where that component is mounted.
  // The moment the dock card takes over (`cardActive`) TradingViewCandles is
  // unmounted and `tf` has no consumer at all; `cardRange` below is the window
  // that matters there. Never feed a DockRange ("1D"/"1Y") into this: the
  // CANDLE_COUNT / BAR_INTERVAL_SECS tables are keyed 1m…7d and an unknown key
  // silently falls to `?? 60` bars at `?? 300`s — the label would say 1Y while
  // the canvas drew an hour.
  const [tf, setTf] = useState("5m");
  /* THE DOCK CARD'S WINDOW, hoisted here (founder 2026-08-11: "the time control
     must be handled exclusively by the extendable arrow tool in the top-left").
     The card's top-right DockRangePills are suppressed at this mount, so this
     state — offered through the arrow tool's timeframe control below — is the
     ONLY thing that can move the card's series. It feeds useTv2Series inside
     the card verbatim.

     Deliberately ONE state for the whole surface, not per-mode: the room mounts
     a single ChartSurface for both Chart and Video + Chart (only `overlay`
     flips), so the window you pick in one is still the window you are looking
     at in the other. The drawer's mount is keyed by mint, so its window resets
     per token — also correct. */
  const [cardRange, setCardRange] = useState<DockRange>("1D");
  // Expandable control bar: collapsed (default) shows just an arrow; expanded
  // reveals the dropdowns + search. Keeps the chart clean when idle.
  const [controlsOpen, setControlsOpen] = useState(false);
  /* The ⚡ store, for the Buy/Sell pair below. Subscribed rather than passed
     so this control and the header dropdown are the same state — flipping
     either one moves the bolt, and neither can show a mode the other doesn't. */
  const quickBuy = useQuickBuy();
  const [indicators, setIndicators] = useState<ChartIndicators>(
    DEFAULT_INDICATORS_STATE
  );
  const [drawingTool, setDrawingTool] = useState<DrawingTool>("crosshair");
  const [drawings, setDrawings] = useState<Drawing[]>([]);
  const [magnet, setMagnet] = useState(false);
  const [drawingColor, setDrawingColor] = useState<string>(
    DEFAULT_DRAWING_COLOR
  );

  // Pin/save the searched ticker → becomes the charted symbol.
  // Apply the typed symbol → it becomes the charted ticker (on Enter / blur).
  // Empty / all-punctuation input reverts the field to the current ticker.
  const applyTicker = () => {
    // A blur forced by hiding the chart (mode switch → wrapper becomes inert)
    // must NOT commit a half-typed draft; just revert the field to the
    // committed ticker so drawings + the charted symbol are preserved.
    if (!activeRef.current) {
      setDraft(ticker);
      return;
    }
    const t = normTicker(draft);
    if (!t) {
      setDraft(ticker);
      return;
    }
    setTicker(t);
    setDraft(t);
  };

  // Chart identity: the room token keeps its exact seed/price/bias; a pinned
  // custom ticker seeds off its own symbol.
  const isDefault = ticker === defaultTicker;
  const seed = isDefault ? (chart?.seed ?? defaultTicker) : ticker;
  const up = isDefault ? (chart?.up ?? true) : tickerUp(ticker);
  const priceUsd = isDefault ? chart?.priceUsd : undefined;

  // A genuinely NEW ticker (a real symbol switch) → clear annotations + reset
  // the pass-through tool. Keyed on `ticker`, NOT `seed`: `seed` also flips
  // when the room token attaches/detaches (mint ↔ default), and that must NOT
  // wipe the user's drawings while they're still on the same symbol.
  useEffect(() => {
    setDrawings([]);
    setDrawingTool("crosshair");
  }, [ticker]);

  /* ── THE CANDLES CARD ────────────────────────────────────────────────────
     Which launch row the dock card should show. It tracks the COMMITTED
     ticker, not just the prop: the room's chart carries a ticker search, and a
     card still reporting the room token's market cap while the canvas has been
     re-charted onto $BONK would be stating the wrong token's numbers on a
     trading surface. So — the host's row while we're on the default symbol,
     otherwise the searched symbol's row from the same fixture universe the
     typeahead itself searches, and NOTHING when the symbol has no launch row
     (a hand-typed ticker), which falls through to bare candles as before. */
  const cardLaunch = useMemo(() => {
    if (isDefault) return candleLaunch ?? null;
    if (!demo) return null;
    return (
      FAKE_SIGMA_LAUNCHES.find((l) => l.ticker.toUpperCase() === ticker) ?? null
    );
  }, [isDefault, candleLaunch, ticker, demo]);
  /* The context value AND the prop — deliberately ONE object, memoized on the
     row. DockTokenChartCard takes `token`, but its chart leg reads the same
     data back out of context via useTv2TokenData; handing the two different
     objects would let the header and the canvas disagree. */
  const cardToken: Tv2TokenData | null = useMemo(
    () => (cardLaunch ? fakeLaunchToTv2Token(cardLaunch) : null),
    [cardLaunch]
  );
  /** Candles + a resolved launch → the dock card replaces this surface's own
   *  canvas. Line is never affected. */
  const cardActive = chartType === "candles" && !!cardToken;

  /* Engine shape. The visible mark is a bare bolt — no figure, no label, the
     founder's 2026-08-13 rule for the marker this replaces — so everything
     descriptive lives in the accessible name.
     ⚠️ The name says WHEN, never "filled at". There is no fill price to state:
     y is the value this chart was drawing at that time, nothing more. */
  // USD-first: mark labels state dollars at the live rate; the figure
  // is omitted (never guessed) while the oracle is down.
  const { price: markSolUsd } = useSolUsd();
  const markOnPhone = usePhoneLayout() === true; // no "sample" is said there
  const chartTradeMarks = useMemo(
    () =>
      (tradeMarks ?? []).map((m, i) => ({
        id: m.signature ?? `${m.mint}-${m.at}-${i}`,
        at: m.at,
        side: m.side,
        // Fill facts ride along so the engine can hover-bubble the mark
        // (additive — the candles card ignores it).
        fill: { solIn: m.solIn, ticker: m.ticker, simulated: m.simulated },
        label: `${m.simulated && !markOnPhone ? "Sample " : ""}${
          m.side === "buy" ? "buy" : "sell"
        } marker — ${
          markSolUsd != null
            ? `$${String(Number((m.solIn * markSolUsd).toFixed(2)))} of `
            : ""
        }$${m.ticker}${
          m.simulated
            ? markOnPhone
              ? "."
              : ". A demo token: no transaction was created and nothing was charged."
            : m.signature
              ? `, confirmed on-chain (${m.signature.slice(0, 8)}…).`
              : "."
        } Placed at the time of the trade.`,
      })),
    [tradeMarks, markSolUsd, markOnPhone]
  );

  /* ⚠️ THE HEADER-SLIDE MACHINERY IS GONE (founder 2026-08-16).
     A ref, a width state, a `cardHeaderShifts` flag, an ARROW_LEAD_PX constant
     and a measuring effect all existed for ONE purpose: sliding the dock
     card's MCap header clear of the collapse arrow, and keeping that travel
     identical between the line chart (which pushes the header by flex reflow)
     and candles (where the header is a different subtree that cannot be
     pushed). The header itself is now removed from every chart surface —
     market cap moved into the bottom strip — so there is nothing to slide and
     nothing to measure. Deleted rather than left inert: a ref + effect that
     computes a number nobody reads is exactly the kind of code that reads as
     load-bearing to the next person. */

  /* ── WHERE THE MCap HEADER SITS — ONE ANSWER NOW ─────────────────────────
     `metricsUp` is the one gate for BOTH the header and the stat strip: a
     caller supplied the figures AND the dock card isn't already printing them.

     THE HEADER IS THE COLLAPSE ROW'S LAST FLEX CHILD, ALWAYS (founder
     2026-08-15: "the room chart adopts the drawer chart treatment … identical
     top-left collapsible arrow group"). There used to be a second placement —
     an absolute `left-2 right-2 top-2` row that only the ROOM used, with the
     control bar pushed one eye line down to 42px to clear it — selected by a
     `cornerControls` prop the drawer alone passed. That prop is GONE and that
     second row is DELETED: two arrangements of the same three glyphs is
     exactly the drift this pass exists to end.

     WHY THE DRAWER'S ARRANGEMENT IS THE ONE THAT SURVIVED:
       · the arrow keeps the actual corner (top-2, square with left-2) rather
         than spending an eye line on a 28px chip;
       · the header rides the same row, so opening the tools SLIDES it right
         instead of covering it — no fading, no chart reflow, MCap on screen
         the whole time;
       · it fits at every height. The drawer proved the tight end: 21px of
         header + 28px of arrow + 23px of strip does not stack in the 78px that
         chart used to get at 1440×790, and the arrow landed on the strip.

     WHAT THE ROOM GIVES UP BY JOINING IT: the room, unlike the drawer, still
     has a 144.6×32 ticker-search pill on that eye line. It is right-anchored
     and only visible while the controls are open, and the header — even fully
     slid — stops ~80px short of it (measured 1440×790). See the search row's
     own comment for the swap that keeps that corner honest. */
  const metricsUp = chart?.marketCapUsd != null && !cardActive;
  /* ── AND THE STAT STRIP IS IN FLOW, ALWAYS ───────────────────────────────
     Same collapse, one row lower. `stripInFlow` used to be a synonym for
     `cornerControls` — one flag that silently meant three things — so the ROOM
     could not take the founder's 2026-08-14 in-flow fix without also moving its
     arrow. Both are unconditional now, so the question does not arise.

     The strip is a ROW OF ITS OWN beneath the plot, exactly as the candles card
     has always drawn it: the canvas gives the pixels up instead of being
     painted over, and nothing has to sit behind the text. See the strip itself
     for the measurements, and for the ONE stated Video + Chart exception. */
  /* ONE definition of the header cells, rendered in exactly one place. */

  // Drawing overlay + its dropdown only apply to candles (mirrors launchpad) —
  // and NOT while the dock card is up, because the card brings its own chart
  // engine and this surface's drawing canvas is not mounted over it. Dropping
  // the dropdown too keeps the control bar honest: no tool that cannot draw.
  const showDrawing = chartType === "candles" && !cardActive;

  /* ── THE ONE TIME CONTROL ─────────────────────────────────────────────────
     Founder 2026-08-11: the card's top-right pills are gone and "the time
     control must be handled exclusively by the extendable arrow tool in the
     top-left". So the arrow tool's timeframe cycle drives BOTH engines — and
     its VOCABULARY follows whichever engine is currently drawing, because the
     two do not support the same windows and there is no honest translation
     between them:

       card up (cardActive) → DOCK_RANGES 1D/5D/1M/3M/1Y. These are literally
         the keys of TV2_RANGE_PARAM (the /chart?range= fetch), of TV2_TF (the
         procedural fallback) and of the demo RANGE_BUCKETS. Feeding "5m" into
         that chain does NOT chart five minutes — all three tables miss and
         fall back to 24h/1D, i.e. the control would say 5m over a day of
         candles. That is exactly the "label says one period, series shows
         another" failure, so the arrow tool PRESENTS THE RANGES THE SERIES
         REALLY HAS rather than inventing a mapping.

       card down (line, or bare candles with no launch row) → the original
         TIMEFRAMES 1m…All, which are real CANDLE_COUNT / BAR_INTERVAL_SECS
         keys for TradingViewCandles. Unchanged: the green line chart is
         signed off, and handing it "1Y" would silently draw 60 bars at 300s.

     The two value sets are DISJOINT (1m/5m/15m/1h/4h/24h/7d vs 1D/5D/1M/3M/1Y
     — note TIMEFRAMES' "1D" is a *label* whose value is "24h"), so routing a
     picked value by membership is unambiguous and stays correct even if the
     menu is open across a chart-type flip. */
  const timeframeOptions = cardActive
    ? DOCK_RANGES.map((r) => ({ label: r, value: r as string }))
    : TIMEFRAMES.map((t) => ({ label: t.label, value: t.tf }));
  const timeframeValue = cardActive ? cardRange : tf;
  const setTimeframe = (v: string) => {
    if ((DOCK_RANGES as readonly string[]).includes(v)) {
      setCardRange(v as DockRange);
    } else {
      setTf(v);
    }
  };
  // Is the current chart pinned to the drawer? (drives the pin-dot color)

  // Buy/Sell bubbles — DEFAULT OFF (founder). Deliberately not persisted:
  // it is an inspection overlay, not a chart preference.
  const [showTradeBubbles, setShowTradeBubbles] = useState(false);

  /* ── THE TICKER WATERMARK'S SYMBOL — REAL OR NOTHING ─────────────────────
     The drawer's watermark reads its symbol straight off the launch row it is
     charting, and refuses to print a stand-in ("a watermark whose whole job is
     'know what you are looking at' must never be able to print a placeholder
     over someone else's chart"). Same rule here, one degree harder, because
     THIS mount has a ticker search: the symbol has to be the one the canvas is
     actually drawing, not the one the room attached.

     `ticker` is exactly that — the committed search symbol, or the room token
     while nobody has searched. The only thing to exclude is the "SIGMA" STRING
     FALLBACK `defaultTicker` invents when no chart identity was supplied at
     all (an unlinked room): there, `ticker === defaultTicker === "SIGMA"` names
     nothing. A searched symbol is a real identity even on an unlinked room, so
     it prints. */
  const watermarkTicker =
    chart?.ticker || ticker !== defaultTicker ? ticker : null;

  /* ── WHERE THE PLOT ACTUALLY ENDS — MEASURED, NOT GUESSED ────────────────
     The watermark is right-aligned to the PLOT's right edge, not to this
     surface's, so it stops where the drawn series stops and never lands on the
     price-scale labels. That edge is not a constant: the two engines reserve
     different widths for the scale (measured at 1440×790, room scale 1×) —
     line → TradingViewCandles, 42px; candles → DockTokenChartCard, 58px.

     This is the DRAWER's technique, deliberately, not a second invention:
     both engines are lightweight-charts and both lay out a WIDE plot canvas
     plus a NARROW scale canvas beside it, so the widest canvas in this box IS
     the plot and its right edge is the newest point. No chart internals are
     touched and no prop is threaded back out.
     ⚠️ The drawer measures the same number off its own padded box and gets
     58/74 — its `px-4` is inside the measurement. Here the box IS the surface,
     so the number is 42/58. Both resolve to the same screen x, because an
     abspos child's `right` resolves against its containing block's padding box.

     Cheap and bounded: it only runs while the watermark is actually mounted,
     the observers coalesce into ONE rAF (a single frame, never a loop), and
     the state write no-ops when the number has not moved. ResizeObserver
     catches the room resizing; MutationObserver catches the Line↔Candles swap,
     which mounts and unmounts whole canvases without changing this box's size.
     `42` is the pre-measurement default — the line engine's own inset — so the
     first paint is already right for the mode this surface opens on. */
  const surfaceRef = useRef<HTMLDivElement | null>(null);
  const [plotInset, setPlotInset] = useState(42);
  const wantsPlotEdge = searchReplacesTickerOnExpand && !!watermarkTicker;
  useEffect(() => {
    const box = surfaceRef.current;
    if (!box || !wantsPlotEdge) return;
    let frame = 0;
    let settle = 0;
    const measure = () => {
      const b = box.getBoundingClientRect();
      if (!b.width) return;
      let widest = 0;
      let plotRight = 0;
      box.querySelectorAll("canvas").forEach((c) => {
        const r = c.getBoundingClientRect();
        if (r.width > widest) {
          widest = r.width;
          plotRight = r.right;
        }
      });
      // Reject an UNSETTLED engine: both mount their canvases before they size
      // them, and a measurement taken in that window can find only the narrow
      // scale canvas and mistake IT for the plot. A real plot canvas is most of
      // this box's width; under 40% is the chart mid-build, so keep the last
      // good value and wait for the trailing re-measure.
      if (widest < b.width * 0.4) return;
      const next = Math.max(0, Math.round(b.right - plotRight));
      setPlotInset((prev) => (prev === next ? prev : next));
    };
    const schedule = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        measure();
        clearTimeout(settle);
        settle = window.setTimeout(measure, 260);
      });
    };
    schedule();
    const ro = new ResizeObserver(schedule);
    ro.observe(box);
    const mo = new MutationObserver(schedule);
    mo.observe(box, { childList: true, subtree: true });
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(settle);
      ro.disconnect();
      mo.disconnect();
    };
  }, [wantsPlotEdge, chartType]);

  return (
    // isolate: contain the reused controls' z-[100]/z-[110] within this
    // surface so the content drawer (z-30 in the panel) still covers them.
    <div
      ref={surfaceRef}
      /* ── flex COLUMN, so the bottom stat strip can be a ROW OF ITS OWN ────
         Founder 2026-08-14, third pass: "the metrics are overlapping with the
         volume bars/time axis, and there's still a black bubble/background
         around them."

         The first two passes treated the symptom (a plate, then a scrim)
         because the strip was ABSOLUTELY POSITIONED OVER the plot — measured
         at 1440×790 on the deck drawer's line chart, the strip's box (y
         683.3→703.8) sat 18.8px INSIDE the chart's own time-axis canvas (y
         685→711). Text over canvas text of the same brightness cannot be
         separated by a shadow, which is why each pass ended up reaching for
         something opaque behind it.

         The CANDLES view has never had the problem, and the reason is
         structural, not cosmetic: DockTokenChartCard's strip is a `shrink-0`
         flex row BELOW its `flex-1` chart box, so the canvas gives up the
         height instead of being painted over. This column is what lets the
         line chart do the same — see the plot box and the strip below.

         ⚠️ SINCE 2026-08-15 THIS IS THE ROOM'S LAYOUT TOO. The exact same
         18.0px axis occlusion was measured live on the ROOM's line chart (strip
         y 471.5→494 over an axis canvas at y 476→502) for as long as the
         in-flow arrangement was gated behind the drawer-only `cornerControls`.
         The column is no longer inert for anyone: line puts one real flex item
         in it (plot) plus the strip; candles has the dock card layer instead
         and lays out exactly as the plain block did. */
      className="relative flex h-full w-full flex-col isolate"
      // #1d1d22 = the chart's own Pump.fun canvas color. The chart canvas is
      // now ALWAYS transparent (see bgColor below), so this container supplies
      // the Chart-mode backdrop — matching the old opaque-canvas look exactly.
      // In Video + Chart the VideoPanel covers this, so the video shows through.
      style={{ background: "#1d1d22" }}
    >
      {/* Video behind (Video + Chart mode only) — the SAME ternary Video mode
          uses, so this layer is multi-cam: the room's `videoParticipants` feed
          <VideoStageGrid/> (1 → full bleed, 2 → split, 3 → big + two stacked,
          4 → 2×2, capped at 4, CamAvatar profile picture for anyone whose
          camera is off), and only an EMPTY array degrades to the single-host
          <VideoPanel/>. It was that VideoPanel — which takes ONE `host` — that
          made this mode structurally single-cam.
          Stacking is untouched: this is the FIRST child of the isolate/#1d1d22
          container and every sibling below (readability scrim, chart canvas,
          control bar) is `absolute inset-0` later in DOM order, so the chart
          still paints over the cameras. */}
      {/* Video behind the chart (Video + Chart only).
          `isolate` IS LOAD-BEARING, not decoration. VideoStageGrid's tiles carry
          their own chrome — a lower-third scrim at z-10 and the @handle bubble at
          z-20 — and neither the grid (absolute, z auto) nor `.group/vtile`
          (relative, z auto) creates a stacking context. Without isolation those
          z-indices resolve against THIS surface's `isolate` context, i.e. the same
          one the chart paints in, so the handle bubbles floated ON TOP of the
          candles. One handle was tolerable when this layer was a single
          VideoPanel; at three or four tiles it is a row of blurred pills across
          the chart. Isolating the wrapper keeps every tile z-index local to the
          video layer, so the scrim, the chart canvas and the z-[110] control bar
          all still paint above it. */}
      {overlay && (
        <div className="absolute inset-0 isolate">
          {videoParticipants && videoParticipants.length > 0 ? (
            <VideoStageGrid participants={videoParticipants} />
          ) : (
            <VideoPanel host={videoHost} cameraOn={hostCameraOn} />
          )}
        </div>
      )}

      {/* Readability scrim — Video + Chart ONLY. A very subtle, low-opacity
          black gradient that sits BETWEEN the video and the chart data so the
          candles / volume / metrics stay legible over light video, while the
          video still reads clearly through (peak ~0.36 alpha). Weighted toward
          the bottom (volume + time axis) and top (price readout + axis), with a
          light middle where the video shows most. Every other mode + surface
          stays fully transparent. pointer-events-none so taps pass through. */}
      {overlay && (
        <div
          className="absolute inset-0 pointer-events-none"
          aria-hidden
          style={{
            background:
              "linear-gradient(180deg, rgba(0,0,0,0.23) 0%, rgba(0,0,0,0.09) 45%, rgba(0,0,0,0.36) 100%)",
          }}
        />
      )}

      {/* ── THE DOCK'S SEMI-EXPANDED TRADING CARD ────────────────────────────
          Candles + a resolved launch row → the live room does not draw its own
          candlesticks at all. It mounts DockTokenChartCard: the SAME component
          the Docking Station's token view renders, whole — its fused MCap/24h
          price header, its 1D/5D/1M/3M/1Y range pills, its REAL
          lightweight-charts canvas and its Price / 24h Vol / Holders strip.
          Not a rebuild of those parts; the parts came from here once and were
          rejected for exactly that reason (founder 2026-08-11).

          ⚠️ THE PROVIDER IS NOT OPTIONAL. The card takes `token` as a prop, but
          one level down Tv2Chart calls useTv2Display → useTv2TokenData, which
          reads CONTEXT and THROWS when there is none:
            "useTv2TokenData must be used inside <Tv2TokenProvider>"
          That throw is what killed the previous attempt at this — narrowing the
          prop's type did nothing, because the failure was never about the prop.
          The dock's own mount is already inside a provider; this one supplies
          its own, with the SAME memoized object in both places.

          LAYOUT: an inset-0 FLEX layer so the card — a `flex-1 min-h-0` column
          whose canvas absorbs slack — gets a real height to grow into.
          FULL BLEED to the video window (founder 2026-08-11): no padding, so
          the card meets the panel edge on all four sides in BOTH Chart and
          Video + Chart. The card's own rounded corners are squared off here
          for the same reason — a rounded card inside a square panel reads as
          a floating tile, not as the chart surface itself. z-[104] parks it
          above the video/scrim and below the control bar (z-[110]) + the
          drawer, which is how the collapse arrow and the Line/Candles toggle
          stay usable ON TOP of it — the founder's call over a bare swap. */}
      {cardActive && cardToken && (
        <div
          className={cn(
            "absolute inset-0 z-[104] flex [&>*]:rounded-none [&>*]:border-0",
            // ⚠️ THE TWO CHART MODES ARE NOT THE SAME SURFACE (founder
            // 2026-08-11: "i do want the chart visible on the video").
            //
            // Chart      → the card IS the surface. It keeps its own opaque
            //              #151815 plate, edge to edge: nothing is behind it
            //              worth seeing, and an opaque plate is what makes it
            //              read as the chart rather than as a tile.
            // Video+Chart→ the card is an OVERLAY DRAWN OVER LIVE VIDEO. The
            //              video must stay visible THROUGH it, so the plate
            //              cannot paint. `bg-transparent` on the direct child
            //              neutralises CARD's bg-[#151815] (the same
            //              direct-child mechanism that already squares the
            //              corners and drops the border two utilities up).
            //              It is the ONLY opaque layer the card owns: Tv2Chart
            //              already mounts with `background: { color:
            //              "transparent" }`, the stat strip and price header
            //              are text on nothing, and the range pills' own
            //              bg-ink-950/60 is alpha — so killing this one plate
            //              is all it takes for the cameras to read through the
            //              whole card.
            //
            // Legibility is NOT left to chance and NOT re-invented here: the
            // readability scrim two blocks up (a tuned 0.23 → 0.09 → 0.36
            // black gradient, heavier at exactly the top and bottom eye lines
            // this card puts its MCap header and its Price/24h Vol/Holders
            // strip on) already sits between the video and everything at
            // z-[104]. That is the same scrim under which this identical MCap
            // readout — the surface's own metric header, which stands down
            // while the card is up — was signed off over video.
            overlay && "[&>*]:bg-transparent"
          )}
          data-testid="liveroom-chart-dock-card"
          data-overlay={overlay ? "true" : "false"}
        >
          <Tv2TokenProvider value={cardToken}>
            {/* NO TOP-RIGHT PILLS HERE (founder 2026-08-11) — and the window
                they used to own is passed in from this surface instead, so
                removing the control did not remove the ability to change the
                range. `hideRangePills` without `range` is the failure mode the
                card itself now console.errors about. The DOCK'S OWN modal
                passes neither prop and keeps its pills. */}
            <DockTokenChartCard
              token={cardToken}
              // Same fills, the other engine. Without this the mark vanishes
              // the moment the reader flips to candles.
              tradeMarks={chartTradeMarks}
              hideRangePills
              range={cardRange}
              onRangeChange={setCardRange}
              // ── THE COLLAPSE ARROW MOVES MCap ON CANDLES TOO ────────────
              // BOTH OF THIS SURFACE'S MOUNTS SINCE 2026-08-15 (it was
              // drawer-only while `cornerControls` existed): the room wears the
              // same arrow, so its candles header slides the same way.
              // The Docking Station's OWN semi-expanded modal renders
              // DockTokenChartCard directly, never through this surface, so it
              // never sees this prop and keeps today's header exactly.
              // The distance is the control row's tool-group width, i.e. the
              // same displacement the line chart's flex reflow produces.
              // 0 — NOT undefined — while the arrow is collapsed: the card sits
              // exactly where it always has, but the prop is still PRESENT, so
              // the header keeps its transition and slides back on close the
              // same way it slid out on open.
              // ⚠️ THE COLLAPSED VALUE IS NO LONGER 0 (founder 2026-08-15).
              // With the arrow moved up to the corner on candles, MCap shares
              // its eye line, so the header carries a PERMANENT arrow-width
              // lead and the tool group's travel is added on top of it when
              // the arrow opens. 0 here would print MCap underneath the arrow.
              // Still `undefined` — not 0 — when the card is not the one
              // drawing, which is what keeps the Docking Station's own modal
              // free of any inline padding at all.
              // ── NO HEADER ON A CHART SURFACE (founder 2026-08-16) ───────
              // "Remove the Market Cap and percentage from the top of the
              //  chart completely." Market cap moved into the strip below, so
              //  the card's own header would print it twice on one surface.
              //  This also retired `headerLeadPx` and the tool-group width
              //  measurement that fed it: both existed only to slide that
              //  header clear of the collapse arrow, and there is no longer a
              //  header to slide.
              hideHeader
              // MCap · Price · 24h % — the one set every chart shows now,
              // line and candles alike, drawer and room alike.
              stripMetrics="mcapPriceChange"
              // ── THE STRIP STOPS SHRINKING ON CANDLES (founder 2026-08-15) ──
              // "Make sure the live room chart uses the exact same chart
              //  component and styling as the DEX drawer."
              //
              // It already used the same COMPONENT; this is the styling half.
              // The doubled 43px strip the founder signed off on lives in
              // ChartSurface's own StripStat copy, which only draws in LINE
              // mode. On CANDLES this card takes the whole plot over and
              // brought its own 21.5px hairline strip with it — measured 22px
              // against the drawer's 43px, labels 9px/700 vs 10px/800, values
              // 11px/800 vs 14px/900.
              //
              // The room OPENS on candles, so it never showed the doubled
              // strip at all — that is the "still looks old" report. The
              // drawer opens on line and so only revealed it on a Line⇄Candles
              // toggle, which is the separate strip-mismatch item this closes
              // at the same time. ONE mount serves both surfaces, so both are
              // fixed here; the Docking Station's own semi-expanded modal
              // mounts the card directly, never through this surface, and is
              // unchanged because it says nothing (the prop defaults to "sm").
              stripSize="lg"
            />
          </Tv2TokenProvider>
        </div>
      )}

      {/* Chart + interactive drawing overlay. In overlay (Video + Chart) mode
          the chart data sits at FULL opacity over a fully-transparent chart
          canvas (bgColor="transparent" below) so the live video reads through
          cleanly behind the candles/volume/axes — no dark chart background.
          It stays non-interactive so taps pass down to the video (drawing is a
          Chart-mode action).

          Skipped entirely while the dock card is up: two lightweight-charts
          instances would be running for one visible chart, and the hidden one
          would still be fetching + re-laying out on every resize. Flipping the
          toggle back to Line unmounts the card and brings this back — the
          green line chart itself is untouched. */}
      {!cardActive && (
      <div
        /* THE PLOT BOX — the flex COLUMN'S FIRST ITEM, on every mount since
           2026-08-15, so the stat strip below it is a real row rather than an
           overlay (the founder's 2026-08-14 fix, explained in full on the root
           element; it was gated to the drawer until this pass).
           `flex-1 min-h-0` (not h-full) is what makes the canvas SHRINK by
           the strip's own measured height instead of a number typed in here:
           add a cell, change a font, and the plot follows. With no strip
           (`metricsUp` false — an unlinked room, a hand-typed ticker) it is the
           column's only item and fills exactly the height `absolute inset-0`
           used to give it.
           Still `relative`, so <TradingViewCandles/>'s `absolute inset-0 w-full
           h-full` root and the drawing layer's `absolute inset-0 z-[100]` keep
           the same containing block they had; and still position-with-z-auto,
           so it paints in exactly the same step of this surface's stacking
           context as before — ABOVE the video layer and the readability scrim
           (both earlier in DOM, both z-auto) and under the z-[110] control bar.
           TradingViewCandles' own ResizeObserver re-applies { width, height }
           to the chart, so the time axis is re-laid-out inside the reduced box
           with no plumbing here. */
        className={cn(
          "relative min-h-0 flex-1",
          overlay && "pointer-events-none"
        )}
        aria-hidden={overlay || undefined}
      >
        {!demo ? (
          // TradingViewCandles draws a SEEDED walk (pinned to the price at
          // best), never this symbol's real history — so outside demo
          // furniture the plot says what is real instead.
          <div className="absolute inset-0 grid place-items-center px-6 text-center text-[12px] font-semibold text-ink-500">
            {cardLaunch
              ? `Switch to candles for $${ticker}'s live chart.`
              : !chart && isDefault
                ? "No token linked to this room yet."
                : `No price history for $${ticker} yet.`}
          </div>
        ) : (
          <TradingViewCandles
            tradeMarks={chartTradeMarks}
            seed={seed}
            up={up}
            priceUsd={priceUsd}
            timeframe={tf}
            chartType={chartType}
            indicators={indicators}
            showVolume={chartType !== "line"}
            interactive
            wheelScrollsPage={scrollFriendly}
            compactPrice
            // CONSTANT transparent canvas in BOTH chart modes. The backdrop
            // comes from whatever sits behind: the #1d1d22 ChartSurface
            // container (Chart mode) or the live VideoPanel (Video + Chart, so
            // the video reads through behind the candles/volume/axes).
            //
            // Why constant, NOT `overlay ? "transparent" : undefined`: bgColor is
            // a dependency of TradingViewCandles' chart-mount effect, so a
            // CHANGING value rebuilds the chart on every Chart <-> Video + Chart
            // toggle. The data-refeed effect there is keyed on [candles, volumes,
            // chartType] — not bgColor — so the rebuilt chart never gets its data
            // back and renders BLANK. Holding bgColor constant means the toggle
            // no longer re-mounts: the chart instance, its data, and drawings all
            // persist across the switch.
            bgColor="transparent"
          />
        )}
        {demo && showDrawing && (
          <ChartDrawingLayer
            activeTool={drawingTool}
            drawingColor={drawingColor}
            magnet={magnet}
            drawings={drawings}
            onDrawingsChange={setDrawings}
            className="absolute inset-0 z-[100]"
          />
        )}
      </div>
      )}

      {/* Chart control bar spanning the FULL chart width. Collapsed shows ONLY
          the arrow (top-left) — everything else hides. Expanded: [arrow]
          [crosshair][RSI][candle/line + timeframe] grouped on the left so their
          dropdowns open with room to the right, then a LARGE gap (ml-auto on the
          right group), then [search] pinned to the far right. The
          container is pointer-events-none so the empty gap passes taps through
          to the chart; each control is pointer-events-auto. The arrow's chip is
          SOLID (opaque bg) — NOT element-opacity dimmed — so the chart line
          can't bleed through it; the EXPANDED icons, search bar, and their
          menus also render at full opacity so they read clearly over any
          chart / video / timeframe. */}
      {/* ⚠️ NO METRIC HEADER OF ANY KIND LIVES ABOVE THIS CHART ANY MORE.
          Two placements were tried and both are gone: an `absolute left-2
          right-2 top-2` row (deleted 2026-08-15 with `cornerControls`), then
          the collapse row's last flex child (deleted 2026-08-16 when the
          founder asked for market cap and the percentage off the top of the
          chart entirely). The figures did not disappear — they moved DOWN into
          the strip below, where they are printed once. */}
      {/* ── STAT STRIP — MCap · Price · 24h %, through the modal's own
          StripStat. THE one metric set on every chart surface: line and
          candles, drawer and room. On candles the dock card prints the
          identical three via `stripMetrics="mcapPriceChange"`, which is why
          this block stands down there — the set no longer changes with the
          engine, only which component draws it.

          ── IN FLOW IN THE DEX DRAWER, NOT OVER THE CHART (founder 2026-08-14)
          "the bottom metrics on the green line chart in the DEX drawer still
           look messy. The metrics are overlapping with the volume bars/time
           axis, and there's still a black bubble/background around them. They
           don't blend into the chart at all."

          TWO EARLIER PASSES TREATED THE SYMPTOM AND BOTH FAILED — first a
          `bg-black/70 backdrop-blur-sm` plate (the "bubble"), then a
          text-shadow plus a soft bottom scrim, which the founder read as the
          same black background coming back. Both existed only to rescue text
          that was landing on top of other text: MEASURED at 1440×790 on the
          drawer's line chart, this strip's box (y 683.3 → 703.8) sat 18.8px
          INSIDE the chart's own 26px time-axis canvas (y 685 → 711). No
          treatment can separate 11px white glyphs from 11px grey glyphs at the
          same y; only vacating the pixels can.

          So the strip is now a ROW OF ITS OWN, exactly as it is on candles —
          DockTokenChartCard's `mt-1 grid shrink-0 grid-cols-3 divide-x …
          border-t …` under a `flex-1` chart box, which is precisely the
          "other clean chart view" the founder is comparing against. The plot
          box above (see its comment) is the flex sibling that gives up the
          height, so the canvas re-lays its time axis INSIDE the smaller box
          and the two never share a pixel again.

          WITH NOTHING BEHIND THE TEXT, NOTHING IS NEEDED BEHIND THE TEXT: no
          plate, no scrim, no ::before, no backdrop-blur, and the text-shadow
          is dropped too — it was legibility over a moving green line, and the
          strip is no longer over the line. Computed background-color is
          rgba(0, 0, 0, 0), the same value the candles strip reports. The
          `divide-x` hairlines and the `border-t` rule are cell/row structure
          and are copied from the candles strip verbatim, not a background.

          THE ROOM RAN THE OLD OVERLAY STRIP UNTIL 2026-08-15 — the plate, the
          `inset-x-2 bottom-2 z-[112]` and the 21.5px `sm` cells — because
          `stripInFlow` was a synonym for the drawer-only `cornerControls`. It
          carried the identical pathology: measured live at 1440×790 in Chart
          mode, the room's strip (y 471.5 → 494) sat 18.0px inside its own time
          axis canvas (y 476 → 502), and being opaque it HID the time labels
          rather than colliding with them. Same fix, same row, no ternary left.

          ── THE ONE STATED EXCEPTION: VIDEO + CHART (founder-signed-off rule
          "the video stays visible behind the chart"). In `overlay` the glyphs
          are the only thing between the reader and a live camera, and a plate
          is exactly what the hybrid must not have. So the strip keeps NO
          background in overlay either — it gains a TEXT-SHADOW on its glyphs
          and nothing else: no plate, no scrim, no backdrop-blur, no new
          compositing layer, no pixel of geometry.

          THAT SHADOW WAS THIS SURFACE'S OWN PRECEDENT: the top MCap header
          carried the identical `0 1px 3px rgba(0,0,0,0.85)` and was signed off
          over video at a MEASURED 1.48:1 raw contrast, with no plate, at 19px.
          That header is gone (2026-08-16) but the precedent it set is what
          this strip's shadow still rests on.

          WHY IT IS NEEDED, AND WHAT IT IS WORTH. Frame-independent worst case
          at this eye line (scrim α = 0.36, so a pure-white camera composites to
          L 0.640; the shadow's core takes the glyph's immediate surround to
          L × 0.15). WCAG contrast for the 14px/900 WHITE VALUE glyphs:

            video L (post-scrim)   no shadow   with shadow
            0.640  pure white         1.52         7.19
            0.538  brightest frame    1.79         8.03
            0.224  mid-grey           3.83        12.56
            0.017  dark frame        15.76        19.98

          Without it, a bright camera at the bottom of the tile puts the price
          at 1.5:1 — invisible. That is the cliff the old plate was covering,
          and it is the only thing the plate was actually buying: sampled
          per-pixel over this room's demo feed the plate-free band still means
          ~12.9:1, but bottoms out at 1.39:1 with 14.4% of it under 4.5:1.

          THE LABELS ARE HONEST, NOT FIXED. `text-ink-500` = rgb(83,100,113),
          L 0.1215 — a MID grey, so it fails wherever the video happens to sit
          near its own luminance, and no treatment that leaves the colour alone
          can change that. Same table for the 10px/800 label glyphs:

            0.640  4.02   →  1.17     (bright video: slightly worse)
            0.538  3.43   →  1.31
            0.224  1.60   →  2.05     (mid video: better)
            0.121  1.00   →  2.51     (the pathological match: 1.00 is
            0.017  2.56   →  3.26      literally invisible, and only the
                                       shadow lifts it off 1.00 at all)

          So the shadow raises the label's WORST case from 1.00:1 to ~2.5:1 and
          costs a little on very bright video where it already passed. It is a
          wash for the labels and decisive for the values — which is why it is
          the treatment chosen, and why the labels are called out rather than
          quietly declared fine. They are ALSO NOT A REGRESSION FROM THIS PASS:
          the room has shipped exactly these glyphs, plate-free over live video,
          on CANDLES (DockTokenChartCard's own strip — the default mode with a
          token linked) the whole time, at 94.6% of the band under 3:1.
          Recolouring StripStat's label is a founder call about a component the
          dock and the drawer share, not something to slip in here.

          WHY NONE OF IT APPLIES IN CHART MODE: there the backdrop is a constant
          #1d1d22 (L ≈ 0.011) and white measures ~19:1 either way — a shadow
          would be decoration, and Chart mode has to stay pixel-identical to the
          drawer. `overlay` is false on the drawer's mount by construction, so
          the drawer never sees this line at all. ── */}
      {metricsUp && (
        <div
          className={cn(
            // The candles card's own strip classes, verbatim. `shrink-0` so it
            // keeps its natural height while the plot box absorbs the slack;
            // `border-t` is the hairline that separates the row from the chart,
            // and it is the ONLY thing between them. No background, by design.
            "mt-1 grid shrink-0 grid-cols-3 divide-x divide-white/[0.05] border-t border-white/[0.05] px-1 transition-opacity duration-300",
            // ⚠️ POSITIONED, NOT DECORATION. An in-flow static row is painted
            // BELOW every positioned sibling in this stacking context — which
            // in Video + Chart means below the video layer and the readability
            // scrim, both `absolute inset-0` earlier in DOM. `relative` + the
            // z-index the strip has always carried puts it back on top without
            // taking it out of flow. Inert on the drawer's mount: nothing there
            // overlaps it, and z-index on a leaf row changes no pixel (verified
            // — its rect, background and cells re-measured identical).
            "relative z-[112]",
            // THE STATED VIDEO + CHART EXCEPTION — see the block above. Glyph
            // shadow only; `[&_span]` reaches StripStat's label and value
            // without giving the shared component a new prop or touching the
            // dock's own semi-expanded card.
            // Glyph shadow rescues the values against the video ITSELF.
            overlay &&
              "[&_span]:[text-shadow:0_1px_3px_rgba(0,0,0,0.85)]",
            // ⚠️ AND A MASK, IN VIDEO + CHART ONLY. A shadow was NOT enough:
            // the video tiles carry PERMANENTLY-PAINTED white name pills
            // (11px/700, text-shadow:none) at y 471.8-488.3, and this 43px
            // in-flow band spans 459-502 — so "1.85" and "$142.00M" (white
            // 14px/900) land ON "@tobimake…" and "@ariascou…" for 34x16 and
            // 50x16 px. A black halo cannot separate WHITE FROM WHITE.
            // Masking those pills was the old plate's real job — not general
            // video contrast, which is what I had assumed when removing it.
            // Scoped to `overlay`, so Chart mode and the DEX drawer stay
            // plate-free and identical. The video stays visible everywhere
            // outside this 43px band.
            overlay &&
              "rounded-lg border border-white/[0.06] bg-black/70 backdrop-blur-sm",
            superChatActive && "opacity-0"
          )}
          data-testid="liveroom-chart-strip"
          data-inflow="true"
          data-overlay={overlay ? "true" : "false"}
        >
          {/* ── TWICE AS TALL, EVERYWHERE THIS STRIP RENDERS (founder
              2026-08-15) ───────────────────────────────────────────────────
              "Make the price, 24h volume, and holders strip at the bottom of
               the green chart twice as tall and with bolder text." — then, the
              same day: "the room chart adopts the drawer chart treatment …
              identical bottom metrics."

              So `size="lg"` is unconditional here: 43.0px against 21.5, label
              10px/800 and value 14px/900. StripStat's `size` still DEFAULTS to
              "sm" and this is its only "lg" caller, which is what keeps the
              DOCK'S OWN semi-expanded modal — and the DockTokenChartCard strip
              that draws CANDLES in both of these mounts — at the 21.5px cell
              they have always had. That candles/line asymmetry is the drawer's
              own shipped state and is matched, not corrected, here.

              WHAT IT COSTS AND WHO PAYS: the strip is `shrink-0` under a
              `flex-1` plot, so the height comes straight off the CANVAS.
              Measured at 1440×790, LINE mode:
                • drawer, token linked (146.8px box): plot 121.3 →  99.8
                • ROOM  (286px box):                 plot 260   → 213
              The drawer's ~74px of price canvas is the tight end and the number
              to watch if this strip is ever asked to grow again; the room has
              187px of price canvas under the same treatment.

              NO BACKGROUND CAME WITH THE HEIGHT — the row's classes are a
              hairline and nothing else, and the extra height is padding and
              glyphs inside the cells. ── */}
          {/* MCap · Price · 24h % — IDENTICAL to what the dock card prints on
              candles (stripMetrics="mcapPriceChange"), so the strip does not
              change contents when the engine changes underneath it. Each cell
              still renders "—" through the shared formatters when its field is
              absent: a pinned custom ticker has no launch row, and inventing a
              figure on a trading surface is the one thing this strip must not
              do. */}
          <StripStat
            label="MCap"
            value={
              chart.marketCapUsd != null
                ? dockFmtUsdCompact(chart.marketCapUsd)
                : "—"
            }
            size="lg"
          />
          <StripStat
            label="Price"
            value={chart.priceUsd != null ? tv2FmtPrice(chart.priceUsd) : "—"}
            size="lg"
          />
          <StripStat
            label="24h"
            value={
              chart.change24h != null
                ? `${chart.change24h >= 0 ? "+" : ""}${chart.change24h.toFixed(1)}%`
                : "—"
            }
            tone={
              chart.change24h == null
                ? undefined
                : chart.change24h >= 0
                  ? "up"
                  : "down"
            }
            size="lg"
          />
        </div>
      )}

      {/* Host buys/sells over the chart — only when the toggle is on AND the
          chart is a real launch with a known host wallet.
          Not over the dock card: this overlay places fills by TIME across THIS
          surface's canvas, and the card's canvas is a different chart on a
          different range, so the bubbles would land on candles they have no
          relationship to. (The toggle lives in the drawing-tools dropdown,
          which is itself hidden while the card is up.) */}
      {showTradeBubbles && !cardActive && chart?.mint && chart?.hostWallet && (
        <HostTradeBubbles mint={chart.mint} hostWallet={chart.hostWallet} />
      )}

      {/* ── TICKER WATERMARK — the COLLAPSED half of the top-right corner ───
          THE ONE INTENDED ROOM/DRAWER DIFFERENCE (founder 2026-08-15): "when
          the collapsible arrow is EXPANDED, the low-opacity ticker in the top
          right DISAPPEARS and the SEARCH BAR appears in its place. Collapsed,
          the room shows the ticker exactly like the drawer."

          COLLAPSED IS THE DRAWER, EXACTLY. Same glyphs (13px/800 uppercase,
          `text-white/60` — alpha on the colour, so no plate, no scrim and no
          new compositing layer over the canvas), same first eye line, and the
          same anchor: `right: plotInset`, the MEASURED right edge of the drawn
          series, so it stops where the series stops and never lands on the
          price-scale labels in either engine. The drawer measures 58/74 off its
          padded box; this measures 42/58 off the surface itself and resolves to
          the same screen x (see the plot-edge effect above).

          OPACITY, NOT MOUNT/UNMOUNT: it cross-fades with the search pill on the
          same 300ms the arrow's own groups use, and the plot-edge measurement
          is not torn down and re-run on every toggle. pointer-events-none is
          load-bearing rather than hygiene — this sits over a chart you can pan,
          scale and crosshair, and a watermark that ate a drag would be worse
          than no watermark.

          `$` + a REAL symbol or nothing at all; see `watermarkTicker`.

          ⚠️ THE DRAWER STILL DRAWS ITS OWN, as a sibling of this surface
          (DecksDrawer's `[data-testid="deck-chart-ticker"]`), and is untouched
          by this block — it never passes the prop. It is a sibling there
          precisely because the swap needs `controlsOpen`, which only exists in
          here. The day the drawer wants the swap too, it passes
          `searchReplacesTickerOnExpand` and deletes that span.

          ⚠️ THE TWO ARE NO LONGER THE SAME STRING (founder 2026-08-16). They
          used to be identical 13px/800 white/60 so a reader could diff them at
          a glance; the ROOM's is now 19px at 18% opacity — matched to the MCap
          number's 19px in the opposite corner, and dropped to a true
          watermark's weight. The drawer keeps 13px/60%. If they are ever meant
          to converge again, this is the note that says they diverged on
          purpose rather than by drift. ── */}
      {searchReplacesTickerOnExpand && watermarkTicker && (
        <span
          aria-hidden={controlsOpen || undefined}
          className={cn(
            "pointer-events-none absolute top-1.5 z-[111] select-none text-[19px] font-extrabold uppercase tracking-wide leading-none text-white/[0.18] transition-opacity duration-300",
            controlsOpen || superChatActive ? "opacity-0" : "opacity-100"
          )}
          style={{ right: plotInset }}
          data-testid="liveroom-chart-watermark"
        >
          ${watermarkTicker}
        </span>
      )}

      {/* ── SEARCH ROW — its OWN eye line, ABOVE the toolbar (founder).
          It used to be the toolbar's last flex child (ml-auto pinned it
          right on the same line as the arrow and the three tools). It now
          sits one line up, right-anchored, so the toolbar row is just the
          arrow + the tools.

          It still RETRACTS WITH THE ARROW: the gating is unchanged —
          `inert={!controlsOpen}` plus the same opacity/pointer-events pair
          the toolbar's own groups use — so the arrow hides both rows
          together, exactly as before. Moving it did not give it an
          independent open state.

          ⚠️ IT IS NOW THE EXPANDED HALF OF A SWAP. The ticker watermark above
          owns this corner while the controls are collapsed and fades out on the
          same 300ms as this fades in, so the corner is never empty and never
          doubled. The gating did not change — the watermark was built around
          the search's existing `controlsOpen` behaviour, not the other way
          round.

          ⚠️ AND IT NOW FADES UNDER A SUPER CHAT. It was the one piece of chart
          chrome that did not: observed live at opacity 1 in the same frame as
          the control bar, the MCap header and the stat strip at 0.0998, sitting
          on the exact eye line a Super Chat slides across. Its partner
          watermark had to be gated on `superChatActive` for that reason, and
          leaving the pill ungated would have made the swap the only thing
          visible under a Super Chat. Same class, same duration as the rest. ── */}
        <div
          data-testid="liveroom-chart-search"
          inert={!controlsOpen}
          className={
          // Right-anchored on the line ABOVE the toolbar — which, since the
          // arrow moved into the corner, is the SAME eye line the collapse row
          // now uses on line charts. They do not collide: the MCap header is
          // that row's last flex child and stops ~80px short of this pill even
          // fully slid (measured 1440×790), and on candles the row drops back
          // to 42px anyway.
          "absolute right-2 top-2 z-[111] flex items-center gap-1.5 justify-end transition-opacity duration-300 " +
            (controlsOpen && !superChatActive
              ? "opacity-100 pointer-events-auto"
              : "opacity-0 pointer-events-none")
          }
        >
          {!hideSearch && (
      <div
              className="relative flex items-center gap-1.5 h-8 shrink-0 rounded-lg pl-2.5 pr-2.5 backdrop-blur-sm opacity-100"
              style={{
                background: "rgba(0,0,0,0.4)",
                border: "1px solid rgba(255,255,255,0.15)",
              }}
            >
              <Search size={13} className="shrink-0" style={{ color: MUTED }} />
              <span
                className="text-[13px] font-bold text-ink-400 select-none"
                aria-hidden
              >
                $
              </span>
              <input
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onFocus={() => setSearchFocused(true)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    // Enter picks the top match if one exists, else charts the
                    // typed symbol as-is.
                    if (searchMatches[0]) pickTicker(searchMatches[0].ticker);
                    else applyTicker();
                    (e.currentTarget as HTMLInputElement).blur();
                  }
                  if (e.key === "Escape") setSearchFocused(false);
                }}
                onBlur={() => {
                  applyTicker();
                  // Close the typeahead when focus leaves — picking a result uses
                  // onMouseDown+preventDefault so it fires BEFORE this blur, so a
                  // real pick still lands; a plain click-away just dismisses it
                  // (otherwise the committed draft self-matches and the dropdown
                  // would stay open over the chart).
                  setSearchFocused(false);
                }}
                maxLength={12}
                aria-label="Search token"
                title="Search any token across the DEX or Launchpad"
                placeholder="Search"
                className="bg-transparent outline-none text-[13px] font-bold uppercase text-white placeholder:text-ink-500 placeholder:normal-case"
                style={{ width: "10ch" }}
              />

              {/* Typeahead results — any token across the DEX / Launchpad. */}
              {searchMatches.length > 0 && (
      <div
                  role="listbox"
                  className="absolute top-full right-0 mt-1.5 w-64 max-w-[70vw] rounded-xl border border-white/15 bg-ink-900/95 backdrop-blur-md shadow-2xl py-1 overflow-hidden z-[120]"
                >
                  {searchMatches.map((l) => {
                    const up = l.ticker.toUpperCase();
                    return (
                      <button
                        key={l.ticker}
                        type="button"
                        role="option"
                        aria-selected={up === ticker}
                        // mousedown (not click) so the input's onBlur commit
                        // doesn't fire before we pick the token.
                        onMouseDown={(e) => {
                          e.preventDefault();
                          pickTicker(l.ticker);
                        }}
                        className="w-full flex items-center gap-2 px-3 py-2 text-left hover:bg-white/10 transition"
                      >
                        <span className="text-[13px] font-extrabold text-white normal-case shrink-0">
                          ${up}
                        </span>
                        <span className="flex-1 min-w-0 truncate text-[11px] font-medium text-ink-400 normal-case">
                          {l.name}
                        </span>
                        <span
                          className={cn(
                            "text-[11px] font-bold tabular-nums shrink-0",
                            l.change24h >= 0
                              ? "text-green-300"
                              : "text-rose-300"
                          )}
                        >
                          {l.change24h >= 0 ? "+" : ""}
                          {l.change24h.toFixed(1)}%
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      {/* ⚠️ NOTHING HERE DRESSES THE CANDLES ANY MORE. Two blocks used to sit
          at this spot — a hand-built MCap header and a hand-built three-cell
          StripStat strip, both reconstructions of the dock card's own chrome
          fed by a `candleStats` prop. That was the rejected approach ("Do not
          build a new version"). The card itself now renders near the top of
          this component and brings both with it, from one source. */}

      <div
        className={cn(
          "absolute left-2 right-2 z-[110] flex items-center gap-1.5 pointer-events-none transition-opacity duration-300",
          // THE ARROW OWNS THE CORNER ON LINE, ON EVERY MOUNT (founder
          // 2026-08-11 for the drawer, 2026-08-15 for the room: "identical
          // top-left collapsible arrow group"). top-2 matches left-2, so the
          // chip sits square in the corner, and the MCap header joins it on
          // THIS row as its last flex child rather than pushing it down.
          // ⚠️ top-2 ON BOTH ENGINES SINCE 2026-08-15 (founder: "Move the
          // collapsible arrow to the very top left of the chart").
          //
          // It used to drop to top-[42px] on CANDLES, one eye line down,
          // because the dock card's own MCap price header owns that corner.
          // That is why the room — which OPENS on candles — never showed the
          // arrow in the corner at all, while the drawer, which opens on line,
          // always did. Same rule, opposite-looking result, and the corner is
          // the thing the founder actually specified.
          //
          // There is nothing left to collide WITH: the MCap header was removed
          // from the top of every chart on 2026-08-16, which also retired the
          // `headerLeadPx` / ARROW_LEAD_PX lead that used to slide it clear.
          // The arrow simply owns the corner, in every engine and every state.
          "top-2",
          // A Super Chat owns the top eyeline while it slides/types — fade the
          // whole control bar out (and make it inert) until it clears, then fade
          // back in.
          superChatActive && "opacity-0 pointer-events-none"
        )}
        inert={superChatActive}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Arrow toggle — far left, ALWAYS visible. Points right when collapsed
            (expand right), rotates 180° when open. */}
        <button
          type="button"
          onClick={() => {
            // Both setters fire in ONE event, so React batches them and the
            // panel's fullscreen button clears the search corner in the SAME
            // commit the search pill appears in — see onControlsOpenChange.
            //
            // ⚠️ NOT INSIDE A setControlsOpen UPDATER. It used to be, and that
            // called the PARENT's setState from a function React is free to
            // re-invoke during render — the "Cannot update a component while
            // rendering a different component" warning this surface has been
            // logging. Reading the current value here is equivalent: the flag
            // is only ever flipped by this one click.
            const next = !controlsOpen;
            setControlsOpen(next);
            onControlsOpenChange?.(next);
          }}
          aria-label={
            controlsOpen ? "Hide chart controls" : "Show chart controls"
          }
          aria-expanded={controlsOpen}
          title={controlsOpen ? "Hide controls" : "Show controls"}
          /* ── BLENDED, AND LIFTED 5px (founder 2026-08-16) ─────────────────
             It was `bg-black/85 backdrop-blur-md border-ink-700 text-ink-200`
             — a bright chip sitting ON the chart. Now it wears the chart's own
             #1d1d22 canvas colour with a 7% hairline, so it reads as part of
             the surface until you reach for it; hover still brightens, because
             a control that never responds reads as decoration.
             The backdrop-blur went with it: there is nothing to blur once the
             fill matches what is behind it, and it was a compositing layer
             over a canvas that repaints on every tick.

             ⚠️ -translate-y-[5px], NOT a smaller `top` on the row. The row is
             `absolute left-2 right-2 top-2` and the arrow is only its FIRST
             child — the tool group and the MCap header ride the same line.
             Moving the row would lift MCap too, which is not what was asked
             and would break its alignment with the 19px watermark opposite. */
          className="shrink-0 h-7 w-7 -translate-y-[5px] inline-flex items-center justify-center rounded-lg bg-[#1d1d22]/90 border border-white/[0.07] text-ink-400 hover:text-white hover:border-white/20 hover:bg-[#1d1d22] transition pointer-events-auto"
        >
          <ChevronRight
            size={15}
            className="transition-transform duration-300"
            style={{
              transform: controlsOpen ? "rotate(180deg)" : "rotate(0deg)",
            }}
          />
        </button>

        {/* TOOL group: crosshair (drawing tools) + RSI/indicators + candle/line
            chart-type & timeframe. They EXPAND RIGHT OUT OF THE ARROW and
            stay grouped with it on the LEFT — that adjacency is the point of
            the control (the arrow opens the icons next to itself), so there
            is no ml-auto here. A previous pass read "the three tools on the
            right" as the row's right edge and pinned them there, which broke
            the arrow-to-icons relationship; the search is what holds the
            right edge, one line up. Hidden on collapse, same as before. */}
        <div
          // Its width used to be measured, to slide the MCap header out of its
          // way. That header is gone from every chart surface, so this group
          // now just expands into empty corner space and needs no ref.
          inert={!controlsOpen}
          /* ⚠️ -translate-y-[5px] MIRRORS THE ARROW (founder 2026-08-16: the
             tools "are sitting 5 pixels too low… put them on the same eye line
             as the arrow"). The arrow lifts itself by 5px rather than the row
             lifting, so anything else on the row stays 5px below it until it
             opts in the same way. Same offset, same direction, one eye line.
             Not fixed by moving the row: `absolute left-2 right-2 top-2` also
             carries the watermark/search corner, which is already aligned. */
          className={
            "flex items-center gap-1.5 min-w-0 -translate-y-[5px] transition-all duration-300 ease-out " +
            (controlsOpen
              ? "max-w-[380px] opacity-100 pointer-events-auto"
              : "max-w-0 opacity-0 pointer-events-none")
          }
        >
          {showDrawing && (
            <ChartDrawingToolsDropdown
              activeTool={drawingTool}
              onSelectTool={setDrawingTool}
              showTradeBubbles={showTradeBubbles}
              onToggleTradeBubbles={() => setShowTradeBubbles((v) => !v)}
              magnet={magnet}
              onToggleMagnet={() => setMagnet((v) => !v)}
              drawingColor={drawingColor}
              onChangeColor={setDrawingColor}
              onClearDrawings={() => setDrawings([])}
              hideChevron
              triggerClassName={cn("opacity-100", CHART_TOOL_SKIN)}
              menuClassName="opacity-100"
            />
          )}
          <ChartToolsSelector
            value={indicators}
            onChange={setIndicators}
            hideChevron
            triggerClassName={cn("opacity-100", CHART_TOOL_SKIN)}
            menuClassName="opacity-100"
          />
          {/* Chart type (candle/line) + timeframe — kept in the LEFT cluster so
              its dropdown opens with room to the right instead of running off
              the edge (the bar is narrow inside the DEX drawer).
              This timeframe cycle is now the SOLE time control on every chart
              this surface renders — see the timeframeOptions block above for
              why the list it offers changes with the engine. */}
          <ChartTypeSelector
            value={chartType}
            onChange={setChartType}
            hideChevron
            // Deck card detail only — see the prop's note. Off in the room.
            portalMenu={portalMenus}
            timeframes={timeframeOptions}
            timeframeValue={timeframeValue}
            onTimeframeChange={setTimeframe}
            triggerClassName={cn("opacity-100", CHART_TOOL_SKIN)}
            menuClassName="opacity-100"
          />
        </div>

        {/* ⚠️ THE TOP MCap · 24h HEADER IS GONE (founder 2026-08-16):
            "Remove the Market Cap and percentage from the top of the chart
             completely." Both figures now live in the BOTTOM strip, once, on
            every chart — line and candles, drawer and room. */}

      </div>

      {/* ⚠️ THE PIN-CHART DOT IS GONE (founder 2026-08-16).
          "Since opening a token in the DEX drawer now automatically links it
           and gives you quick buy access through the lightning bolt, the blue
           dot is redundant."
          It was the ONLY writer of `pinnedCharts` — `onUnpinChart` merely
          removed — so the whole chart-pin path went with it rather than being
          left as state nothing can ever populate. The drawer's Pinned pager
          is untouched and still carries `pinnedItems`. */}
    </div>
  );
}

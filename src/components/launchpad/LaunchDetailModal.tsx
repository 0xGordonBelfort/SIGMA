"use client";

// LaunchDetailModal — full launch detail in the same unified
// modal shell ExpandedMarketModal + LaunchCreateModal +
// DesktopLiveRoomModal share. Opened by clicking the Maximize2
// button in the right rail's pinned-launch header.
//
// Container chrome mirrors DesktopLiveRoomModal (per the canonical
// pattern adopted across the app):
//   - rounded-3xl, border-ink-600, bg-black, overflow-hidden
//   - transform + contain + isolation containment so future
//     fixed-positioned descendants stay scoped to the frame
//   - z-[120] backdrop, z-[140] floating close button
//   - sigma-green ring boxShadow
//
// Width cap matches LaunchCreateModal (920px on lg+) — the
// expanded view is a creation-cousin of the modal that opens
// from the page chrome, and a phone-shaped 520px container felt
// cramped for the full chart + chat stack.
//
// Layout inside the frame (vertical):
//   1. Header — emoji + name + ticker + Unpin/close + the same
//      financial summary the right-rail pinned section shows
//      (price + 24h chip OR curve fill bar for presales).
//   2. Big chart — LaunchMiniChart at ~240px (vs 90px in the rail).
//   3. ActionPanel (Trade / Contribute) — bigger version with
//      same SOL input + quick picks the right rail uses.
//   4. MarketChatNewsPanel — anchored at the bottom in its own
//      scroll region so the compose input stays in reach.

import {
  createContext,
  memo,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  lazy,
  Suspense,
  type CSSProperties,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import {
  Check,
  ChevronDown,
  Eye,
  Flame,
  Headphones,
  Layers,
  LineChart,
  Maximize2,
  Mic,
  Minimize2,
  MoreVertical,
  Pin,
  PinOff,
  Plus,
  Radio,
  Video,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useDemoMode } from "@/components/beta/DemoModeContext";
import { useSigma } from "@/lib/solana/useSigma";
import type { ChartRange } from "@/lib/launchpad/useTokenChart";
import {
  ActionBar,
  ACTION_BAR_PX,
  ACTION_BAR_BOTTOM_INSET_PX,
  ACTION_REACTION_EMOJIS,
  FixedTitleRowMenu,
  TransferHostPicker,
  ClipRecordingIndicator,
  CLIP_RECORDING_STUB_URL,
  RequestsPanel,
  type SpeakRequest,
  type StageRole,
} from "@/components/stream/MobileLiveLayout";
import { LaunchModalPresaleDrawer } from "./LaunchModalPresaleDrawer";
import { MaxStageChatDrawer } from "@/components/max/MaxStageChatDrawer";
import { MaxOrb } from "@/components/max/MaxOrb";
import { DexTokenList } from "./DexTokenList";
import { BondingCurveBar, TokenBondingMetrics } from "./BondingCurveBar";
// Lazy per-tab live-media mount for the Full Video / Voice Chat tabs — keeps
// hls.js / @livekit out of the modal bundle until the tab activates (the
// /streams caller passes `liveSource`; launchpad callers don't → mock preview).
import {
  LiveStreamTabController,
  type LiveStreamTab,
} from "@/components/streams/LiveStreamTabController";
import {
  EngagementCounters,
  EngagementFxLayer,
  seedHearts,
  seedDiamonds,
  type FlyingHeart,
  type FlyingDiamond,
  type FloatingReward,
} from "./EngagementCounters";
// LaunchDexDrawer (standalone Sigma DEX bottom sheet) is intentionally
// retained for the deferred retail-viewer experience; not wired this
// phase since the Stage Chat drawer now hosts the DEX via its altView
// segmented control.
import { HostInfoPanel } from "@/components/stream/AudioSpaceLayout";
import { SuperChatComposer } from "@/components/stream/SuperChatComposer";
import { PortalRootProvider } from "@/components/nav/PortalRootContext";
import { TIMEFRAME_TABS, ChartTimeframeTabs } from "./LaunchMiniChart";
import { LaunchCandleChart } from "./LaunchCandleChart";
import type {
  ChartType,
  ChartIndicators,
} from "@/components/charts/TradingViewCandles";
import {
  ModalRightColumn,
  ModalLeftColumn,
  type ModalSwapMode,
} from "./ModalRightColumn";
import {
  TradingDataPanel,
  DataViewDropdown,
  RecentTradesBody,
} from "./TradingDataPanel";
import { HoldersList } from "./HoldersList";
import { TrendingTokensList } from "./TokenChatHoldersPanel";
import { VerifiedCheck } from "@/components/verification/VerifiedCheck";
import { BadgeRow, type UserBadge } from "@/components/org/BadgeIcon";
import { SigmaMark } from "@/components/ui/SigmaMark";
import { PinnedItemsProvider, type PinnedItem } from "./pinnedItems";
import { flashItemToast } from "./standardItemActions";
import { OverlayItemsProvider, useOverlayItems } from "./overlayItems";
import { useOverlayDrag, type OverlayPos } from "./useOverlayDrag";
import {
  AgentPinnedBubble,
  PinnedItemsBar,
  PinnedOverlayBubble,
  PinnedTokenCard,
} from "./PinnedItemsBar";
import { AgentDashboardModal } from "./AgentDashboardModal";
import { PresaleProgressRing } from "./PresaleProgressRing";
import type { FakeSigmaLaunch } from "./fakeLaunches";
import { useSolUsd } from "@/lib/launchpad/useSolUsd";

// Clip editor — the V2 Clip Studio (drop-in prop superset of the legacy
// CreateClipModal; large module, only fetched when the clip flow opens).
const CreateClipModal = lazy(() =>
  import("@/components/clips/editor/CreateClipStudio").then((m) => ({
    default: m.CreateClipStudio,
  }))
);

// Approximate rendered height (px) of the chart overlay floated across
// the bottom of the feed (LaunchCandleChart height=190 in that overlay).
// The bottom-left handles lift by this much so the chart never covers
// them. See LiveVideoPreview's handleBottomPx + StageHandle.
const CHART_OVERLAY_HEIGHT_PX = 190;

// Engagement tuning — how diamonds travel to the counter, and the
// hearts→diamonds conversion (every 25 hearts pays the creator 2).
const DIAMOND_TRAVEL_MS = 850;
const HEARTS_PER_DIAMOND_MILESTONE = 25;
const DIAMONDS_PER_HEART_MILESTONE = 2;

// On-screen heart density control (TikTok-style). EVERY tap still counts
// toward the counter + the 25-heart diamond reward (see tapHeart); these
// only govern what's actually RENDERED so a spam-tapper can't bury the
// video. A hard ceiling caps concurrent hearts, and a min spawn interval
// smooths the stream so they don't clump. Taps that don't spawn a heart
// "merge" into the next one's size, so fast tapping still feels punchy.
const MAX_VISIBLE_HEARTS = 32; // hard ceiling on hearts on screen at once
const MIN_HEART_SPAWN_INTERVAL_MS = 45; // ≈22 rendered hearts/sec max
const MAX_HEART_MERGE = 12; // cap accrued merges so a heart can't balloon

// The "❤️" the emoji picker uses to send a heart — kept as a named
// const so the picker list + the tap interceptor can't drift apart.
const HEART_EMOJI = "❤️";

// The modal's emoji picker = the standard reaction set with a ❤️ added
// right after the crying emoji (😭). Tapping it sends a heart (routes to
// the heart counter) rather than fluttering like the other reactions.
const MODAL_REACTION_EMOJIS: readonly string[] = (() => {
  const list: string[] = [...ACTION_REACTION_EMOJIS];
  const cryingIdx = list.indexOf("😭");
  list.splice(cryingIdx >= 0 ? cryingIdx + 1 : list.length, 0, HEART_EMOJI);
  return list;
})();

// Mock audience members used to seed the "request to join video" flow
// in the Trading / Full Video views. Since the modal renders as the
// host (the creator), these stand in for viewers tapping "Request to
// Join Video" so the host can exercise Accept / Decline + the role
// picker without a second client. Avatars are stable unsplash faces,
// matching the mockHost avatar style used elsewhere in fakeLaunches.
const MOCK_VIEWERS: {
  userId: string;
  username: string;
  displayName: string;
  avatarUrl: string;
  /** Mock affiliation badges — one fully-badged viewer (gold check + Δ)
   *  so we can preview how a badged guest tile reads. */
  verified?: boolean;
  sigmaDelta?: boolean;
}[] = [
  {
    userId: "mock-viewer-nova",
    username: "novachain",
    displayName: "Nova",
    avatarUrl:
      "https://images.unsplash.com/photo-1535713875002-d1d0cf377fde?w=200&h=200&fit=crop&crop=faces&auto=format&q=80",
    verified: true,
    sigmaDelta: true,
  },
  {
    userId: "mock-viewer-degenduck",
    username: "degenduck",
    displayName: "Degen Duck",
    avatarUrl:
      "https://images.unsplash.com/photo-1438761681033-6461ffad8d80?w=200&h=200&fit=crop&crop=faces&auto=format&q=80",
  },
  {
    userId: "mock-viewer-pixel",
    username: "pixelpriest",
    displayName: "Pixel",
    avatarUrl:
      "https://images.unsplash.com/photo-1463453091185-61582044d556?w=200&h=200&fit=crop&crop=faces&auto=format&q=80",
  },
];

// Two pending requests, seeded per-launch so the host always has
// something to Accept / Decline at the top of the Max AI Stage Chat
// (and in the title-bar Requests panel).
function seedJoinRequests(mint: string): SpeakRequest[] {
  const now = Date.now();
  return MOCK_VIEWERS.slice(0, 2).map((v, i) => ({
    userId: v.userId,
    username: v.username,
    displayName: v.displayName,
    avatarUrl: v.avatarUrl,
    kind: "video" as const,
    requestedAt: now - (i + 1) * 45_000,
  }));
}

interface LaunchDetailModalProps {
  open: boolean;
  onClose: () => void;
  launch: FakeSigmaLaunch | null;
  /** Which view the modal opens in (and resets to on each open). Defaults to
   *  "trading" so existing token-card callers are unchanged. The /streams page
   *  passes "video"/"voice" for content streams (and "trading" only for token
   *  streams whose creator enabled Show-Trading-View-by-default). */
  initialViewMode?: DetailViewMode;
  /** When false, the Trading View option is hidden from the layout dropdown —
   *  used for token-less content streams that have no chart/swap to trade.
   *  Defaults true (every existing caller has a token). */
  hasTradeView?: boolean;
  /** Real media source for the Full Video tab, supplied by the /streams page
   *  (StreamsView) for a RECORDED hero item only — a live stream opens the v2
   *  room, never this modal. Carries the real DB Stream id + the egress HLS
   *  url (for the video tab). Omitted by the launchpad right-rail callers,
   *  which keep the existing mock preview.
   *    • streamId — real Stream.id → POST /api/streams/[id]/token
   *    • hlsUrl   — Stream.hlsUrl (egress .m3u8); null until egress publishes
   *    • isLive   — false for a recorded replay surfaced here (no live audio) */
  liveSource?: {
    streamId: string;
    hlsUrl: string | null;
    isLive: boolean;
  };
}

export function LaunchDetailModal({
  open,
  onClose,
  launch,
  initialViewMode = "trading",
  hasTradeView = true,
  liveSource,
}: LaunchDetailModalProps) {
  // ESC-to-close + body scroll-lock — same lifecycle every
  // modal in this codebase uses.
  useEffect(() => {
    if (!open) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    document.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [open, onClose]);

  // Portal mount (same rationale as LaunchCreateModal) — escapes
  // the launchpad page's sticky-header stacking context so the
  // modal always lands above page chrome.
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    setMounted(true);
  }, []);

  // Widen-toggle state — when true, the center modal expands
  // its width by ~30% (520 → 676px). Toggled via the "Expand
  // Modal" item inside the layout dropdown. Resets on close.
  const [widened, setWidened] = useState(false);
  // Uniform scale-to-fit factor for narrow viewports (see the effect just
  // above the render return). 1 = no-op, which is every desktop width.
  const [fitScale, setFitScale] = useState(1);
  useEffect(() => {
    if (!open) setWidened(false);
  }, [open]);

  // View-mode state — drives which body layout renders inside
  // the modal via simple conditional rendering.
  //   • "trading" — token chart + video preview + ATH bar
  //   • "video"   — full-bleed video, ActionBar floats transparent
  //   • "voice"   — Sigma voice chat center (pinned super chats,
  //                 pinned posts, parallax speakers, audience).
  //                 Self-contained; does NOT embed StreamRoom.
  // All three modes share the modal's permanent chrome (header,
  // top-right cluster, ActionBar at the bottom, right column).
  //
  // ── VOICE IS A DEMO VIEW, AND NEVER FOR A REAL STREAM ──
  // SigmaVoiceCenter is a hardcoded roster (buildSigmaVoiceRoster) over a
  // listen-only LiveKit join: nothing a viewer does there reaches the host,
  // and the people on screen never asked to be there. A real live space
  // opens in the v2 room instead (StreamsView → openRoom), so this view is
  // offered only with the viewer's demo switch on and never when a
  // liveSource is behind the modal — live OR recorded. Every liveSource is
  // a real DB Stream (StreamsView passes one only for a recording), and the
  // old `!liveSource?.isLive` test let a recording through: with the switch
  // ON, a real creator's replay got the fixture cast on stage under its
  // real host. Every way into "voice" (the initial mode, the reset on
  // open, the layout menu) goes through the clamp, so a caller that still
  // asks for it lands on Trading View or Full Video.
  const demoOn = useDemoMode();
  const voiceAllowed = demoOn && liveSource == null;
  const clampMode = useCallback(
    (m: DetailViewMode): DetailViewMode =>
      m === "voice" && !voiceAllowed ? (hasTradeView ? "trading" : "video") : m,
    [voiceAllowed, hasTradeView]
  );
  const [viewMode, setViewMode] = useState<DetailViewMode>(() =>
    clampMode(initialViewMode)
  );

  // Chart timeframe for the LIVE trading view. Lifted out of
  // LaunchMiniChart so the selector can sit on the ATH eyeline (next
  // to the shortened ATH bar) instead of as a tab strip under the
  // chart. Only used in the live trading layout — the non-live chart
  // keeps its own in-chart tabs.
  const [liveChartRange, setLiveChartRange] = useState<ChartRange>("24h");

  // LIVE Trading View main-area view, driven by the second ATH-line
  // dropdown: the chart (default) or one of the data panels. The
  // timeframe dropdown only shows over the chart.
  const [liveDataView, setLiveDataView] = useState<
    "chart" | "trades" | "holders" | "trending"
  >("chart");
  const liveMainShowsChart = liveDataView === "chart";

  // Chart timeframe for the NON-LIVE trading view. Lifted out of
  // LaunchMiniChart so the tab strip can share the TradingDataPanel
  // header row with the Recent Trades / Holders / Callouts dropdown
  // instead of sitting on its own row under the chart.
  const [tradingChartRange, setTradingChartRange] =
    useState<ChartRange>("24h");
  // Chart type + indicators for the NON-LIVE trading view. The chart
  // now sits in the main center slot (where the video lives in LIVE)
  // and gets its own Candles/Line dropdown in the top-right, plus
  // indicator overlays, mirroring the LIVE Trading View wiring. Lifted
  // here so the dropdown header stays controlled by the modal and the
  // chart picks up changes immediately.
  const [tradingChartType, setTradingChartType] =
    useState<ChartType>("candles");
  const [tradingIndicators, setTradingIndicators] = useState<ChartIndicators>({
    rsi: false,
    ema9: false,
    ema21: false,
    ema50: false,
    ema200: false,
  });

  // Containing-block ref for the OUTER modal frame — the Trading / Full
  // Video bottom-nav drawers (chat, super chat, presale) portal into
  // this via PortalRootProvider so they stay scoped to the modal
  // instead of escaping to document.body / full screen.
  const modalFrameRef = useRef<HTMLDivElement>(null);

  const [layoutMenuOpen, setLayoutMenuOpen] = useState(false);
  useEffect(() => {
    if (!open) setLayoutMenuOpen(false);
  }, [open]);

  // Super Chat composer state — opened from the Σ button in the
  // persistent bottom ActionBar shown in the Trading / Full Video
  // views (Voice/Studio get their own composer from the embedded
  // live room). Reset whenever the modal closes or swaps view.
  const [superChatOpen, setSuperChatOpen] = useState(false);
  const liveStreamId = realStreamId(launch);
  useEffect(() => {
    if (!open) setSuperChatOpen(false);
  }, [open]);

  // Tokenized Agent dashboard — opened by the creator-only Agent bubble in
  // the pinned area. Reset on close.
  const [agentDashOpen, setAgentDashOpen] = useState(false);
  useEffect(() => {
    if (!open) setAgentDashOpen(false);
  }, [open]);

  // Bottom-nav (ActionBar) wiring for the Trading / Full Video views,
  // mirroring the live room: the mic button toggles a request-to-speak
  // pending state, and the left (chat) button opens a bottom sheet —
  // Stage Chat for hosts, the Sigma DEX for viewers. The host's Stage
  // Chat needs the authenticated viewer, fetched from /api/me on open.
  const [chatOpen, setChatOpen] = useState(false);
  const [liveRequestPending, setLiveRequestPending] = useState(false);
  // Presale + Predictions panel (chart-icon button), clip flow (+ menu),
  // and floating emoji reactions (+ menu) — all wired like the live room.
  const [presaleOpen, setPresaleOpen] = useState(false);
  const [clipPhase, setClipPhase] = useState<"idle" | "recording" | "editing">(
    "idle"
  );
  const [recordedVideoUrl, setRecordedVideoUrl] = useState<string | null>(null);
  const [floatingEmojis, setFloatingEmojis] = useState<
    { id: string; left: number; emoji: string }[]
  >([]);

  // ── Engagement counters (hearts + diamonds) ──────────────────────
  // Hearts climb on video taps / the heart chip; every 25 hearts pays
  // the creator 2 diamonds. Diamonds also land from bonding-curve
  // milestone rewards. The diamond chip's ref is the fly-to target for
  // the diamond particles; flyingHearts / flyingDiamonds drive the FX
  // layer. heartsRef mirrors the total so the 25-heart milestone math
  // stays correct without depending on a possibly-stale closure.
  const heartCounterRef = useRef<HTMLButtonElement>(null);
  const diamondCounterRef = useRef<HTMLDivElement>(null);
  // Seeded only with the viewer's demo switch on (0 off).
  const [hearts, setHearts] = useState(() =>
    seedHearts(launch?.mint ?? "", demoOn)
  );
  const [diamonds, setDiamonds] = useState(() =>
    seedDiamonds(launch?.mint ?? "", demoOn)
  );
  const heartsRef = useRef(hearts);
  const [flyingHearts, setFlyingHearts] = useState<FlyingHeart[]>([]);
  const [flyingDiamonds, setFlyingDiamonds] = useState<FlyingDiamond[]>([]);
  // Sender ("You") reward chips that pop at the tap point on each
  // 25-heart milestone — the viewer's own +2, in parallel with the
  // creator's +2 that streams to the counter.
  const [floatingRewards, setFloatingRewards] = useState<FloatingReward[]>([]);
  const fxIdRef = useRef(0);
  // Heart density-control bookkeeping (see MAX_VISIBLE_HEARTS et al.):
  // how many hearts are on screen right now, when the last one spawned,
  // and how many taps have been dropped from the render awaiting a merge.
  const flyingHeartCountRef = useRef(0);
  const lastHeartSpawnAtRef = useRef(0);
  const pendingHeartMergeRef = useRef(0);
  // Re-seed when the modal swaps to a different launch.
  const launchMint = launch?.mint ?? "";
  useEffect(() => {
    const h = seedHearts(launchMint, demoOn);
    setHearts(h);
    heartsRef.current = h;
    setDiamonds(seedDiamonds(launchMint, demoOn));
    setFlyingHearts([]);
    flyingHeartCountRef.current = 0;
    pendingHeartMergeRef.current = 0;
    lastHeartSpawnAtRef.current = 0;
    setFlyingDiamonds([]);
    setFloatingRewards([]);
  }, [launchMint, demoOn]);
  const [currentUser, setCurrentUser] = useState<{
    id: string;
    username: string;
    displayName?: string | null;
    avatarUrl?: string | null;
  } | null>(null);

  // ── Request-to-Join-Video flow (Trading / Full Video views) ──────
  // Pending audience requests (seeded per-launch with mock viewers so
  // the host can exercise Accept/Decline) + the guests already promoted
  // onto the stage (drives the dynamic video split). The Requests modal
  // is opened from the title-bar 3-dot menu.
  // seedJoinRequests invents pending "let me on stage" requests from mock
  // viewers so the host can exercise Accept/Decline. Demo seam only — a real
  // creator must never see requests from people who never asked. Gated on
  // the viewer's demo switch here AND in the per-token re-seed below.
  const [joinRequests, setJoinRequests] = useState<SpeakRequest[]>(() =>
    demoOn ? seedJoinRequests(launch?.mint ?? "") : []
  );
  const [stageGuests, setStageGuests] = useState<StageGuest[]>([]);
  const [requestsModalOpen, setRequestsModalOpen] = useState(false);
  // Live mirror of the on-stage guests so the (stable) tapHeart callback
  // can credit every speaker / co-host on each heart milestone without
  // being recreated whenever the roster changes.
  const stageGuestsRef = useRef<StageGuest[]>(stageGuests);
  useEffect(() => {
    stageGuestsRef.current = stageGuests;
  }, [stageGuests]);
  // Behind-the-scenes diamond ledger for on-stage guests (co-hosts +
  // speakers). They have no on-screen counter, but each earns the same
  // 2 diamonds per 25 hearts the host does — this is the accounting seam
  // a real backend would persist (POST a diamond credit per stage member).
  // Keyed by userId; reset when the modal swaps tokens / closes.
  const stageGuestDiamondsRef = useRef<Record<string, number>>({});

  // Promote a requester / invitee onto the stage, capped at 3 guests
  // (host + 3 = the 4-tile max). Drops them from the pending list and
  // skips anyone already on stage.
  const promoteToStage = useCallback(
    (
      person: {
        userId: string;
        username: string;
        displayName: string | null;
        avatarUrl: string | null;
        verified?: boolean;
        sigmaDelta?: boolean;
      },
      role: StageRole
    ) => {
      setJoinRequests((reqs) => reqs.filter((r) => r.userId !== person.userId));
      setStageGuests((guests) => {
        if (guests.some((g) => g.userId === person.userId)) {
          // Already on stage — just update their role.
          return guests.map((g) =>
            g.userId === person.userId ? { ...g, role } : g
          );
        }
        if (guests.length >= 3) return guests;
        return [
          ...guests,
          {
            userId: person.userId,
            username: person.username,
            displayName: person.displayName,
            avatarUrl: person.avatarUrl,
            role,
            verified: person.verified,
            sigmaDelta: person.sigmaDelta,
          },
        ];
      });
    },
    []
  );
  const acceptJoinRequest = useCallback(
    (userId: string, role: StageRole) => {
      const req = joinRequests.find((r) => r.userId === userId);
      if (!req) return;
      // Carry the requester's mock affiliation badges (the seeded mock
      // viewers know theirs) onto the stage guest.
      const mock = MOCK_VIEWERS.find((v) => v.userId === userId);
      promoteToStage(
        {
          userId: req.userId,
          username: req.username,
          displayName: req.displayName,
          avatarUrl: req.avatarUrl,
          verified: mock?.verified,
          sigmaDelta: mock?.sigmaDelta,
        },
        role
      );
    },
    [joinRequests, promoteToStage]
  );
  const declineJoinRequest = useCallback((userId: string) => {
    setJoinRequests((reqs) => reqs.filter((r) => r.userId !== userId));
  }, []);
  // Re-seed the join-request flow + clear the stage when the modal
  // swaps to a different token. This effect also runs on MOUNT, so an
  // ungated seed here put the fake requests back for a real creator even
  // after the initializer above declined to — the gate has to be on both.
  useEffect(() => {
    setJoinRequests(demoOn ? seedJoinRequests(launchMint) : []);
    setStageGuests([]);
    setRequestsModalOpen(false);
    stageGuestDiamondsRef.current = {};
  }, [launchMint, demoOn]);
  // Pinned items — the modal's top pinned area. Typed via the
  // PinnedItem union so any panel can pin any content kind.
  const [pinnedItems, setPinnedItems] = useState<PinnedItem[]>([]);
  useEffect(() => {
    if (!open) {
      setChatOpen(false);
      setLiveRequestPending(false);
      setRequestsModalOpen(false);
      setPresaleOpen(false);
      setClipPhase("idle");
      setRecordedVideoUrl(null);
      setFloatingEmojis([]);
      setFlyingHearts([]);
      flyingHeartCountRef.current = 0;
      pendingHeartMergeRef.current = 0;
      lastHeartSpawnAtRef.current = 0;
      setFlyingDiamonds([]);
      setFloatingRewards([]);
      setPinnedItems([]);
      setOverlaidItems([]);
      setChartOverlay(null);
      setSwapToken(null);
      setDrawerView("chat");
      setAnswerThread(null);
      return;
    }
    let cancelled = false;
    fetch("/api/me", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!cancelled && d?.user) {
          setCurrentUser({
            id: d.user.id,
            username: d.user.username,
            displayName: d.user.displayName ?? null,
            avatarUrl: d.user.avatarUrl ?? null,
          });
        }
      })
      .catch(() => {
        // Signed out or unreachable: the viewer stays a guest in this modal.
      });
    return () => {
      cancelled = true;
    };
  }, [open]);

  const pinItem = useCallback((item: PinnedItem) => {
    // Newest-first: a freshly pinned item jumps to the front of the
    // carousel (re-pinning an existing one also moves it to the front),
    // because pinning something signals "this is what I want seen now".
    setPinnedItems((prev) => [item, ...prev.filter((p) => p.id !== item.id)]);
  }, []);
  const unpinItem = useCallback((id: string) => {
    setPinnedItems((prev) => prev.filter((p) => p.id !== id));
  }, []);
  const pinnedApi = useMemo(
    () => ({ items: pinnedItems, pin: pinItem, unpin: unpinItem }),
    [pinnedItems, pinItem, unpinItem]
  );

  // Overlay items — tokens the user chose to float over the video (from
  // the pinned carousel's Overlay action OR the DEX detail view). Shared
  // via context so PinnedTokenDrawer (which owns the video area) can
  // render the floating chips wherever the overlay is triggered from.
  const [overlaidItems, setOverlaidItems] = useState<PinnedItem[]>([]);
  // A single full-size chart floated over the video (DEX "Overlay Chart").
  const [chartOverlay, setChartOverlay] = useState<PinnedItem | null>(null);
  // Active chart type for the live Trading View. Lifted here so the
  // in-modal chart and the video-overlay copy of the chart stay in
  // sync — flipping to Line in the selector instantly switches both.
  const [liveChartType, setLiveChartType] = useState<ChartType>("candles");
  // Active indicator overlays — RSI + 9/21/50/200 EMA. Same lift-
  // for-sync rationale as liveChartType: toggling one in the Chart
  // Tools dropdown draws it on both the in-modal chart and the
  // video-overlay chart together. Volume isn't here — the candle
  // histogram is always on for the candle view.
  const [liveIndicators, setLiveIndicators] = useState<ChartIndicators>({
    rsi: false,
    ema9: false,
    ema21: false,
    ema50: false,
    ema200: false,
  });
  // The token the right-column swap trades. null = the modal's own
  // launch; the DEX drawer's "Full Trade" points it at a selected token
  // so the right rail becomes one live swap that follows the selection.
  const [swapToken, setSwapToken] = useState<FakeSigmaLaunch | null>(null);
  // Active mode for the right-column swap bubble. Trade by default;
  // flipped to Presale when the user picks a presale card in the
  // bottom drawer. Predictions don't live in the swap anymore —
  // those open the dedicated PredictionBetModal from the card.
  const [swapMode, setSwapMode] = useState<ModalSwapMode>("trade");
  // Controlled Max-drawer view so a pinned/overlaid token bubble click can
  // open the drawer straight onto its DEX tab (vs. the user manually
  // flipping the segmented control). "chat" = Stage Chat, "alt" = Sigma DEX.
  const [drawerView, setDrawerView] = useState<"chat" | "alt">("chat");
  // Max AI answer thread — the small {question, answer} modal opened when a
  // pinned/overlaid Max AI answer bubble (or its ⋯ flow) is activated. null
  // when closed.
  const [answerThread, setAnswerThread] = useState<{
    id: string;
    question: string;
    answer: string;
  } | null>(null);
  const overlayItem = useCallback((item: PinnedItem) => {
    setOverlaidItems((prev) =>
      prev.some((p) => p.id === item.id) ? prev : [...prev, item]
    );
  }, []);
  const removeOverlayItem = useCallback((id: string) => {
    setOverlaidItems((prev) => prev.filter((p) => p.id !== id));
  }, []);
  const overlayApi = useMemo(
    () => ({
      items: overlaidItems,
      overlay: overlayItem,
      removeOverlay: removeOverlayItem,
      chartOverlay,
      setChartOverlay,
      chartOverlayType: liveChartType,
      chartOverlayIndicators: liveIndicators,
    }),
    [
      overlaidItems,
      overlayItem,
      removeOverlayItem,
      chartOverlay,
      liveChartType,
      liveIndicators,
    ]
  );
  // True when THIS launch's chart is the one currently overlaid on the
  // video — drives the trading-view pin button's active/toggle state.
  const liveChartOverlayActive =
    !!chartOverlay &&
    (chartOverlay.data as FakeSigmaLaunch | undefined)?.mint === launch?.mint;

  // ── Bubble activation routing ────────────────────────────────────
  // Clicking a pinned / overlaid bubble (its ticker or body, not its ⋯
  // menu or close X) is a "take me there" gesture:
  //   • token / presale / market → open the Sigma DEX drawer on its DEX
  //     tab and point the swap at that token, so the user lands ready to
  //     trade it.
  //   • Max AI answer → open the threaded {question, answer} modal.
  const activateItem = useCallback((item: PinnedItem) => {
    if (item.kind === "agent") {
      setAgentDashOpen(true);
      return;
    }
    if (item.kind === "maxAi") {
      const d = (item.data ?? {}) as { question?: string; answer?: string };
      setAnswerThread({
        id: item.id,
        question: d.question ?? "",
        answer: d.answer ?? item.sublabel ?? item.label,
      });
      return;
    }
    // Token-like kinds carry the full FakeSigmaLaunch in `data` (the
    // pinned bubble spreads the launch). Point the swap at it (guarding
    // on a mint so a malformed payload can't blank the swap) and open the
    // DEX tab.
    const token = item.data as FakeSigmaLaunch | undefined;
    if (token?.mint) setSwapToken(token);
    setDrawerView("alt");
    setChatOpen(true);
  }, []);

  // Pin / Overlay a Max AI answer as a bubble. Both build a `maxAi`
  // PinnedItem carrying the resolved {question, answer} so clicking the
  // bubble later reopens the full thread (see activateItem above). The
  // question becomes the bubble label; the answer is the sublabel/preview.
  const maxAnswerItem = useCallback(
    (a: { id: string; question: string; answer: string }): PinnedItem => ({
      id: `maxAi:${a.id}`,
      kind: "maxAi",
      label: a.question.trim() ? a.question.trim() : "Max AI answer",
      sublabel: a.answer,
      data: { question: a.question, answer: a.answer },
    }),
    []
  );
  const pinMaxAnswer = useCallback(
    (a: { id: string; question: string; answer: string }) =>
      pinItem(maxAnswerItem(a)),
    [pinItem, maxAnswerItem]
  );
  const overlayMaxAnswer = useCallback(
    (a: { id: string; question: string; answer: string }) =>
      overlayItem(maxAnswerItem(a)),
    [overlayItem, maxAnswerItem]
  );

  // Emoji reaction (+ menu) — flutters the picked emoji up across the
  // content, same sigma-room-heart drift the live room uses. Auto-clears
  // after the 1.5s animation.
  const handleEmojiReact = (emoji: string) => {
    const id = `e-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const left = 30 + Math.random() * 40;
    setFloatingEmojis((prev) => [...prev, { id, left, emoji }]);
    window.setTimeout(() => {
      setFloatingEmojis((prev) => prev.filter((e) => e.id !== id));
    }, 1500);
  };

  // ── Engagement: hearts + diamond rewards ─────────────────────────
  // Convert a viewport (client) point into frame-local coords so the FX
  // layer (a child of the frame) positions correctly.
  const frameToLocal = useCallback((clientX: number, clientY: number) => {
    const f = modalFrameRef.current?.getBoundingClientRect();
    if (!f) return { x: clientX, y: clientY };
    return { x: clientX - f.left, y: clientY - f.top };
  }, []);

  // Fly a stream of diamonds from a source point toward the diamond
  // counter, then roll the counter up as they land.
  const awardDiamonds = useCallback(
    (amount: number, originClient: { x: number; y: number }) => {
      const f = modalFrameRef.current?.getBoundingClientRect();
      const c = diamondCounterRef.current?.getBoundingClientRect();
      const origin = frameToLocal(originClient.x, originClient.y);
      // Target the counter centre; fall back to drifting upward if the
      // counter isn't measurable (e.g. not mounted in this view).
      const target =
        f && c
          ? { x: c.left + c.width / 2 - f.left, y: c.top + c.height / 2 - f.top }
          : { x: origin.x, y: Math.max(8, origin.y - 90) };
      // More diamonds for bigger payouts (visual only — capped).
      const count =
        amount >= 1000 ? 16 : amount >= 300 ? 12 : amount >= 50 ? 8 : 5;
      const items: FlyingDiamond[] = [];
      for (let i = 0; i < count; i++) {
        const id = ++fxIdRef.current;
        const jx = (Math.random() - 0.5) * 44;
        const jy = (Math.random() - 0.5) * 30;
        const x = origin.x + jx;
        const y = origin.y + jy;
        items.push({
          id,
          x,
          y,
          dx: target.x - x,
          dy: target.y - y,
          size: 12 + Math.round(Math.random() * 8),
          delay: Math.round(Math.random() * 220),
          duration: DIAMOND_TRAVEL_MS + Math.round(Math.random() * 260),
        });
      }
      setFlyingDiamonds((prev) => [...prev, ...items]);
      const ids = new Set(items.map((it) => it.id));
      window.setTimeout(
        () => setFlyingDiamonds((prev) => prev.filter((d) => !ids.has(d.id))),
        DIAMOND_TRAVEL_MS + 260 + 220 + 120
      );
      // Roll the counter up as the diamonds arrive.
      window.setTimeout(
        () => setDiamonds((d) => d + amount),
        DIAMOND_TRAVEL_MS
      );
    },
    [frameToLocal]
  );

  // A heart tap (video surface OR the heart chip): fly a heart up toward
  // the heart counter (top-right), roll the counter in real time, and on
  // each 25-heart milestone pay BOTH parties 2 diamonds — the creator
  // (streams to the diamond counter) AND the sender (a "+2 💎 You" chip
  // at the tap point), so viewers are incentivised to send hearts.
  const tapHeart = useCallback(
    (clientX: number, clientY: number) => {
      const f = modalFrameRef.current?.getBoundingClientRect();
      const hc = heartCounterRef.current?.getBoundingClientRect();
      const { x: ox, y: oy } = frameToLocal(clientX, clientY);
      // Small spread at the origin so rapid taps don't perfectly stack.
      const x = ox + (Math.random() - 0.5) * 26;
      const y = oy + (Math.random() - 0.5) * 18;
      // Fly toward the heart counter centre; fall back to upward drift if
      // it isn't measurable.
      const target =
        f && hc
          ? { x: hc.left + hc.width / 2 - f.left, y: hc.top + hc.height / 2 - f.top }
          : { x, y: Math.max(8, y - 140) };

      // ── Visual spawn (density-controlled) ──────────────────────────
      // Render a heart only while we're UNDER the on-screen cap AND the
      // min spawn interval has elapsed. Otherwise this tap is dropped from
      // the render — but it still counts toward the counter + reward below
      // (one tap, one heart, always). Dropped taps accrue a "merge" so the
      // next rendered heart comes out bigger, keeping spam punchy without
      // flooding the video.
      const now = performance.now();
      const underCap = flyingHeartCountRef.current < MAX_VISIBLE_HEARTS;
      const rateOk =
        now - lastHeartSpawnAtRef.current >= MIN_HEART_SPAWN_INTERVAL_MS;
      if (underCap && rateOk) {
        const merged = pendingHeartMergeRef.current;
        pendingHeartMergeRef.current = 0;
        lastHeartSpawnAtRef.current = now;
        flyingHeartCountRef.current += 1;
        const id = ++fxIdRef.current;
        const duration = 900 + Math.round(Math.random() * 220);
        // Base 22–34px, plus up to +12.5px when several taps merged into
        // this one — a fast tapper sees fewer, bolder hearts.
        const size =
          22 + Math.round(Math.random() * 12) + Math.min(merged, 5) * 2.5;
        setFlyingHearts((prev) => [
          ...prev,
          {
            id,
            x,
            y,
            dx: target.x - x,
            dy: target.y - y,
            size,
            delay: 0,
            duration,
          },
        ]);
        window.setTimeout(() => {
          flyingHeartCountRef.current = Math.max(
            0,
            flyingHeartCountRef.current - 1
          );
          setFlyingHearts((prev) => prev.filter((h) => h.id !== id));
        }, duration + 220);
      } else {
        // Tap not rendered — fold it into the next visible heart's size.
        pendingHeartMergeRef.current = Math.min(
          pendingHeartMergeRef.current + 1,
          MAX_HEART_MERGE
        );
      }

      // ── Counter + rewards (ALWAYS — every tap, regardless of render) ─
      // Roll the counter in real time — one tap, one heart.
      const next = heartsRef.current + 1;
      heartsRef.current = next;
      setHearts(next);
      if (next % HEARTS_PER_DIAMOND_MILESTONE === 0) {
        // Host's +2 — flies to the diamond counter and rolls it up.
        awardDiamonds(DIAMONDS_PER_HEART_MILESTONE, { x: clientX, y: clientY });
        // Every other stage member (co-hosts + speakers) earns the same
        // +2 each — no on-screen counter for them, so we just credit the
        // behind-the-scenes ledger (the seam a real backend would persist
        // as diamond points per stage participant).
        for (const g of stageGuestsRef.current) {
          stageGuestDiamondsRef.current[g.userId] =
            (stageGuestDiamondsRef.current[g.userId] ?? 0) +
            DIAMONDS_PER_HEART_MILESTONE;
        }
        // Sender's matching +2 — pops at the tap point. (Their own
        // balance isn't a displayed counter in the creator's modal; in a
        // live backend this credits the viewer's diamond points too.)
        const rid = ++fxIdRef.current;
        setFloatingRewards((prev) => [
          ...prev,
          { id: rid, x, y: Math.max(20, y - 18), amount: DIAMONDS_PER_HEART_MILESTONE },
        ]);
        window.setTimeout(
          () => setFloatingRewards((prev) => prev.filter((r) => r.id !== rid)),
          2400
        );
      }
    },
    [frameToLocal, awardDiamonds]
  );

  // Privy wallet check — am I the creator of this token? Drives
  // both the smart default view mode and which dropdown items
  // surface (non-creators only see Voice Chat + Live Studio).
  const sigma = useSigma();
  const isCreator = Boolean(
    launch &&
      sigma.walletAddress &&
      launch.creatorWallet &&
      sigma.walletAddress === launch.creatorWallet
  );

  // Tokenized Agent gate — the Agent bubble + dashboard are CREATOR-ONLY
  // and only when the launch opted into the feature. This is the frontend
  // half of the check; every agent API route re-verifies ownership
  // server-side, so this gate is convenience, not the security boundary.
  const showAgent = isCreator && Boolean(launch?.tokenizedAgent);
  // The leading carousel slide carrying the Agent bubble. Built once here
  // and threaded into the pinned area(s); clicking it opens the dashboard.
  const agentSlide =
    showAgent && launch ? (
      <AgentPinnedBubble
        ticker={launch.ticker}
        creator={launch.creator}
        onClick={() => setAgentDashOpen(true)}
      />
    ) : undefined;

  // Reset view mode each time the modal opens, to the caller-supplied
  // initialViewMode (default "trading"). Token cue cards leave it at
  // "trading"; the /streams page passes "video"/"voice" for content
  // streams and "trading" only for token streams whose creator enabled
  // Show-Trading-View-by-default. Clamped like the initial state, so a
  // "voice" request outside demo lands on a real view.
  useEffect(() => {
    if (!open) return;
    setViewMode(clampMode(initialViewMode));
  }, [open, initialViewMode, clampMode]);

  // ── Scale-to-fit for narrow viewports ──────────────────────────
  // The frame's composition is AUTHORED at 520 (676 widened) × 920 and
  // must never be reflowed. But the overlay is `fixed inset-0 flex
  // items-center justify-center px-4` with NO scroll, so at 375 the
  // 520px frame was clipped ~88px on BOTH edges — taking the
  // `absolute top-3 right-3` header cluster, which owns the only close
  // path (the ⋯ menu's "Close Modal"), completely off-screen with no
  // way to dismiss the modal. Fix is the live-room idiom: measure and
  // apply ONE uniform scale, never above 1, never a re-layout.
  // Transform only — the frame keeps its authored layout box, and a
  // fixed-position ancestor's overflow does not extend document scroll.
  const frameW = widened ? 676 : 520;
  useEffect(() => {
    if (!open) return;
    const fit = () =>
      // 32 = the overlay's px-4 on both edges.
      setFitScale(Math.min(1, (window.innerWidth - 32) / frameW));
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, [open, frameW]);

  if (!open || !launch || !mounted) return null;

  const isPresale = launch.kind === "max" && launch.phase === "presale";
  const up = launch.change24h >= 0;

  return createPortal(
    <div
      className="fixed inset-0 z-[200] flex items-center justify-center px-4 py-6"
      role="dialog"
      aria-modal="true"
      aria-labelledby="launch-detail-title"
    >
      {/* Backdrop — exact same chrome as LaunchCreateModal +
          DesktopLiveRoomModal. */}
      <button
        type="button"
        aria-label="Close launch detail"
        onClick={onClose}
        className="absolute inset-0 bg-black/70 backdrop-blur-sm cursor-default"
      />

      {/* Pair wrapper — centers the MAIN modal + the COMPANION
          side panel together as a side-by-side pair. The two
          frames are siblings (not nested) so they read as two
          separate floating UI elements with a gap between them.
          On screens below lg the companion is hidden and the
          main modal centers on its own. */}
      <PinnedItemsProvider value={pinnedApi}>
      <OverlayItemsProvider value={overlayApi}>
      <div
        className="relative flex items-stretch justify-center gap-3 max-w-full"
        // Uniform scale-to-fit — applied to the PAIR wrapper, not the frame,
        // so the authored 520/676 composition inside is untouched. The frame
        // keeps its own translateZ(0), so it is still the containing block
        // for the drawers that portal into it. No-op (scale(1)) at >=568px.
        style={
          fitScale < 1
            ? { transform: `scale(${fitScale})`, transformOrigin: "center" }
            : undefined
        }
      >

      {/* Left column — only mounted in Voice Chat mode. Carries the
          full-height Live Chat with a chat-STYLE dropdown
          (Standard / Fast Chat) + engagement footer. The Calls tab
          is gone — Recent Calls now lives in the right column's
          data-view dropdown. Trading and Full Video keep the
          original 2-column layout (main + right). */}
      {viewMode === "voice" && (
        <ModalLeftColumn launch={launch} widened={widened} />
      )}

      {/* Frame — matches the live audio space modal envelope:
          520px wide × 920px tall phone-shape. Keeps the
          expanded token view visually consistent with the
          DesktopLiveRoomModal so every primary modal in the
          app reads as one system. */}
      <div
        ref={modalFrameRef}
        className="relative shrink-0 rounded-3xl border border-ink-600 bg-ink-800 overflow-hidden flex flex-col"
        style={{
          // Explicit width so the flex parent can't squeeze it.
          // Default 520px matches the live audio-space modal
          // envelope (DesktopLiveRoomModal). When `widened` is
          // toggled on via the top-right arrow button the width
          // grows by ~30% (520 → 676) — width-only, height stays
          // pinned to the companion's 920px. width transition
          // smooths the expand/collapse so internal content
          // (chart, video, ATH bar, etc.) reflows in step.
          width: frameW,
          // dvh, not vh: on mobile browsers 96vh measures the LARGE viewport,
          // so the frame's bottom sat under the retracted URL bar.
          height: "min(920px, 96dvh)",
          transition: "width 220ms ease-out",
          transform: "translateZ(0)",
          // `layout style` (NOT `paint`): paint containment forced the
          // bottom-sheet drawer (Stage Chat / DEX) — which portals into
          // this frame with `will-change: transform` — to repaint inside
          // this frame's raster on every animation frame instead of
          // compositing on its own GPU layer, which made the slide-up
          // choppy. Clipping is still handled by `overflow-hidden`, and
          // the drawer's fixed-position containing block is still
          // established by `translateZ(0)` + `contain: layout`.
          contain: "layout style",
          isolation: "isolate",
          boxShadow:
            "0 24px 60px rgba(0, 0, 0, 0.7), 0 0 0 1px rgba(74, 222, 128, 0.15)",
        }}
      >
        {/* Top-right controls — viewer count + engagement counters
            on the LEFT, layout dropdown on the RIGHT. The dedicated
            X close was removed: the only way to close the modal is
            now through the three-dot title menu (Close Modal item).
            The viewer count chip (which used to live INSIDE the
            video frame) moved out here so it sits in the same
            chrome family as the engagement counters — flush left of
            the hearts/diamonds cluster. */}
        <div className="absolute top-3 right-3 z-[140] flex items-center gap-2">
          {/* Viewer count chip — only when this launch is live, since
              the count is meaningless against a static placeholder.
              Same h-8 rounded-full chrome as the LayoutMenu button
              so the cluster reads as one row. `tabular-nums` keeps
              the digits stable. */}
          {launch.isLive && (
            <span
              className="h-8 inline-flex items-center gap-1.5 px-2.5 rounded-full bg-black/65 backdrop-blur border border-white/30 text-white text-[11px] font-extrabold tabular-nums"
              title={`${mockViewerCount(launch.ticker).toLocaleString()} watching`}
              aria-label={`${mockViewerCount(launch.ticker)} viewers`}
            >
              <Eye size={12} />
              {formatCompact(mockViewerCount(launch.ticker))}
            </span>
          )}
          {/* Engagement counters — hearts + diamonds, to the LEFT of the
              layout dropdown. Present across ALL three modes now:
              Trading View, Full Video, and Voice Chat all share the
              modal's permanent chrome, and the counters are part of
              that chrome (just like the ActionBar at the bottom). */}
          <EngagementCounters
            hearts={hearts}
            diamonds={diamonds}
            onTapHeart={tapHeart}
            heartRef={heartCounterRef}
            diamondRef={diamondCounterRef}
          />
          <LayoutMenu
            open={layoutMenuOpen}
            onToggle={() => setLayoutMenuOpen((v) => !v)}
            onClose={() => setLayoutMenuOpen(false)}
            widened={widened}
            onToggleWiden={() => {
              setWidened((v) => !v);
              setLayoutMenuOpen(false);
            }}
            hasTradeView={hasTradeView}
            showVoice={voiceAllowed}
            viewMode={viewMode}
            onSetViewMode={(m) => {
              setViewMode(clampMode(m));
              setLayoutMenuOpen(false);
            }}
          />
        </div>

        {/* Header — compact two-row, three-column layout:
              Row 1: [avatar] [name $TICKER]        [BIG MC]   [ATH chip]
              Row 2:          [by @creator]         [%·hold]   [progress bar]
            BIG MC sits on the same eyeline as the avatar +
            name; percentage + holders drop to row 2 under MC;
            ATH chip + progress bar stay anchored to the right.
            Header collapses to ~60-70px (vs the prior ~120px
            two-block layout) so the video / chart / trade
            panel / engagement footer all fit below without
            anything getting cut off. */}
        <CompactDetailHeader launch={launch} isPresale={isPresale} up={up} />

        {/* Main content stack — three view modes via simple
            conditional rendering. Right column (chart/swap/chat) and
            the modal's permanent 5-button ActionBar at the bottom
            stay mounted across every mode.
              • TRADING — metric strip · video · ATH bar · chart
              • FULL VIDEO — live video fills the body; ActionBar
                is rendered transparent so video reads through
              • VOICE CHAT — IDENTICAL to Trading View except the
                main chart block is replaced with SigmaVoiceCenter.
                Top chrome (PinnedTokenDrawer + LiveVideoPreview,
                ATH bar with dropdowns, three-dot menu) is the same
                as Trading View — the user explicitly asked for the
                modal to feel "like the same modal with only the
                center content swapped out." */}
        {viewMode === "video" ? (
          <div
            className="flex-1 min-h-0 px-4 pt-2 flex flex-col"
            style={{
              // Cushion equal to the ActionBar footprint so the
              // visible video frame doesn't kiss the nav. In Full
              // Video the ActionBar's background is forced
              // `transparent` (see the gate below), so the video
              // also reads BEHIND the bar through its translucent
              // chrome — the cushion just keeps the live person /
              // overlays from sitting directly under the button row.
              paddingBottom: `calc(${ACTION_BAR_PX + ACTION_BAR_BOTTOM_INSET_PX}px + env(safe-area-inset-bottom))`,
            }}
          >
            {/* ATH + 24h metric strip — snapped just above the
                full video, centered in the header eyeline so the
                two primary signal numbers (all-time high MC + 24h
                Δ%) read at a glance without competing with the
                top-right dropdown/X cluster. Only renders for
                live (non-presale) tokens. */}
            {!isPresale && (
              <FullVideoMetricStrip launch={launch} up={up} />
            )}
            {/* Pinned-token drawer wraps the video: its header bar is
                a distinct row above the feed, and opening it floats
                the pinned card over the top of the video. */}
            <PinnedTokenDrawer
              launch={launch}
              fill
              isCreator={isCreator}
              agentSlide={agentSlide}
              onActivateItem={activateItem}
              pendingRequestsCount={joinRequests.length}
              onOpenRequests={() => setRequestsModalOpen(true)}
            >
              <LiveVideoPreview
                imageUrl={launch.imageUrl}
                ticker={launch.ticker}
                creator={launch.creator}
                isLive={!!launch.isLive}
                liveMode={launch.liveMode ?? "video"}
                onTap={tapHeart}
                fill
                guests={stageGuests}
                bottomOverlayPx={chartOverlay ? CHART_OVERLAY_HEIGHT_PX : 0}
                change24hUnderLive={chartOverlay ? launch.change24h : null}
                priceUsdUnderLive={chartOverlay ? launch.priceUsd : null}
                tab={viewMode}
                liveSource={liveSource}
              />
            </PinnedTokenDrawer>
          </div>
        ) : (
          <>
            {/* Pinned area (NON-LIVE only) — the standalone top strip.
                The LIVE Trading View has no top strip: its pinned items
                live INSIDE the pinned-token drawer (the ticker card is
                the first/default slide, pinned items scroll in to its
                right), so we suppress this here to avoid a second area
                above the title. Non-live has no drawer, so it keeps the
                top strip. Self-hides when nothing is pinned. */}
            {!launch.isLive && (pinnedItems.length > 0 || agentSlide) && (
              <div className="shrink-0 px-4 pt-2">
                <PinnedItemsBar
                  leadingSlide={agentSlide}
                  onActivateItem={activateItem}
                />
              </div>
            )}
            {/* MC/Holders/24h strip — non-live (and presale) only. In
                the LIVE Trading View these metrics move into the pinned
                drawer header's lower bubble (see PinnedTokenDrawer), so
                the standalone strip is suppressed to avoid duplication. */}
            {!isPresale && !launch.isLive && (
              <div className="shrink-0 px-4 pt-2">
                <MetricStrip launch={launch} up={up} />
              </div>
            )}
            {/* Main chart — NON-LIVE only. Lifted into the same DOM
                slot where the LIVE PinnedTokenDrawer (with the video
                preview) renders below, so the chart becomes the
                main center element of the non-live Trading View —
                "where the video sits in the live version." The
                Candles/Line dropdown rides in the chart's top-right
                via showChartTypeSelector (controlled by the modal's
                tradingChartType state); the timeframe selector
                continues to live in the TradingDataPanel header
                below. The old shorter chart that used to sit under
                the data panel is removed — the data panel keeps its
                bottom position as the Recent Trades / Holders /
                Calls dropdown box. */}
            {!isPresale && !launch.isLive && (
              <div className="shrink-0 px-4 pt-2 pb-1">
                <LaunchCandleChart
                  mint={launch.mint}
                  height={340}
                  range={tradingChartRange}
                  onRangeChange={setTradingChartRange}
                  showChartTypeSelector
                  chartType={tradingChartType}
                  onChartTypeChange={setTradingChartType}
                  indicators={tradingIndicators}
                  onIndicatorsChange={setTradingIndicators}
                />
              </div>
            )}
            {/* Media area — LIVE only. The pinned-token drawer wraps
                the live video preview in Trading View; in Voice Chat
                the drawer's HEADER (title bubble + 3-dot menu +
                bonding-curve bar with MC / holders / 24h metrics)
                still renders so the top section reads identical to
                Trading View, but the video body itself is gone
                (children = null) per the spec ("remove the video
                completely from the center area"). The drawer's
                video area collapses to 0 height when given null
                children, since the inner content lives in absolute-
                positioned overlays. */}
            {!isPresale && launch.isLive && (
              <div className="shrink-0 px-4 pt-2 pb-1">
                <PinnedTokenDrawer
                  launch={launch}
                  isCreator={isCreator}
                  compact
                  headerTitle={launch.name}
                  agentSlide={agentSlide}
                  onMilestoneAward={awardDiamonds}
                  onActivateItem={activateItem}
                  pendingRequestsCount={joinRequests.length}
                  onOpenRequests={() => setRequestsModalOpen(true)}
                >
                  {viewMode === "voice" ? null : (
                    <LiveVideoPreview
                      imageUrl={launch.imageUrl}
                      ticker={launch.ticker}
                      creator={launch.creator}
                      isLive={!!launch.isLive}
                      // Force the standard green LIVE pill here rather than
                      // the "LIVE VOICE" variant: this preview shows a
                      // video-style frame, so an audio label is misleading.
                      liveMode="video"
                      onTap={tapHeart}
                      guests={stageGuests}
                      bottomOverlayPx={chartOverlay ? CHART_OVERLAY_HEIGHT_PX : 0}
                      change24hUnderLive={chartOverlay ? launch.change24h : null}
                      priceUsdUnderLive={chartOverlay ? launch.priceUsd : null}
                      // Trading view's host preview is ALWAYS graphic-only —
                      // hardcoded so the HLS player only ever loads on the Full
                      // Video tab, never here.
                      tab="trading"
                      liveSource={liveSource}
                    />
                  )}
                </PinnedTokenDrawer>
              </div>
            )}
            {/* ATH bar — header eyeline. Non-live (and presale) keep
                the full-width bar untouched; the LIVE trading view
                shortens it to ~70% and parks the chart-timeframe
                selector + a second (placeholder) dropdown on the same
                line to the right. Voice Chat skips the entire row
                (ATH bar + timeframe + plus + data-view dropdown) per
                the spec — the voice grid starts directly under the
                metrics row in the compact header. */}
            {!isPresale && viewMode !== "voice" && (
              <div className="shrink-0 px-4 pt-1 pb-1">
                {launch.isLive ? (
                  <div className="flex items-center gap-2">
                    <div className="basis-[70%] shrink min-w-0">
                      <AthBar launch={launch} />
                    </div>
                    <div className="flex items-center gap-2 shrink-0 ml-auto">
                      {/* Timeframe dropdown shows only when the main area
                          is the chart (the default Chart view). */}
                      {liveMainShowsChart && (
                        <ChartTimeframeDropdown
                          value={liveChartRange}
                          onChange={setLiveChartRange}
                        />
                      )}
                      {/* Pin this view (the chart) on top of the video —
                          a circle + plus toggle. Sits between the
                          timeframe selector and the view dropdown; takes
                          its room from the slack in the row (ml-auto on
                          the cluster), so the ATH bar + both dropdowns
                          keep their widths. Active = the overlay is on
                          for this token; tap again to remove. Works for
                          both Candles and Line views — the overlay
                          mirrors whatever chart type the in-modal
                          selector is on, via the lifted liveChartType
                          state. */}
                      <button
                        type="button"
                        onClick={() =>
                          setChartOverlay(
                            liveChartOverlayActive
                              ? null
                              : {
                                  id: `chart:${launch.mint}`,
                                  kind: "token",
                                  label: `$${launch.ticker}`,
                                  sublabel: launch.name,
                                  data: launch,
                                }
                          )
                        }
                        aria-label={
                          liveChartOverlayActive
                            ? "Remove video overlay"
                            : "Pin this view on the video"
                        }
                        aria-pressed={liveChartOverlayActive}
                        title={
                          liveChartOverlayActive
                            ? "Remove from video"
                            : "Pin on video"
                        }
                        className={cn(
                          "shrink-0 h-8 w-8 rounded-full inline-flex items-center justify-center border transition",
                          liveChartOverlayActive
                            ? // Active = HOLLOW blue outline + constant
                              // pulse so the affordance keeps signaling
                              // "tap to remove this view from the
                              // video." Transparent background lets the
                              // dark chart row read through; blue ring
                              // + blue glyph carry the signal.
                              "bg-transparent border-blue-400 text-blue-300 animate-pulse"
                            : // Inactive = neutral grayed-out chrome.
                              // Hover lifts the border + text one tone
                              // so the affordance feels interactive
                              // without claiming brand-green attention.
                              "bg-ink-950 border-ink-700 text-ink-400 hover:border-ink-500 hover:text-ink-200"
                        )}
                      >
                        {/* Always a Plus icon — no rotate-to-X. The
                            color change is the active signal. */}
                        <Plus size={16} />
                      </button>
                      {/* Main-area selector — Chart (default) + the data
                          panels. Picking Chart brings the chart + its
                          timeframe dropdown back. */}
                      <DataViewDropdown
                        options={[
                          { id: "chart", label: "Chart" },
                          { id: "trades", label: "Recent Trades" },
                          { id: "holders", label: "Holders" },
                          { id: "trending", label: "Trending" },
                        ]}
                        value={liveDataView}
                        onChange={setLiveDataView}
                      />
                    </div>
                  </div>
                ) : (
                  <AthBar launch={launch} />
                )}
              </div>
            )}

            {viewMode === "voice" && voiceAllowed ? (
              // ── VOICE CHAT ── (demo only; see voiceAllowed)
              // The Voice Chat layout SWAPS the main chart block —
              // everything above (PinnedTokenDrawer with video
              // preview + three-dot menu, ATH bar, dropdowns) is
              // identical to Trading View, so flipping between
              // modes only changes the chart-area body. Voice
              // center absorbs `flex-1 min-h-0` and scrolls inside
              // itself; pinned Super Chats / Posts ride along with
              // the speaker grid.
              // The controller wraps the grid in LiveKitAudioWrapper for a real
              // /streams live room (remote audio plays; the grid is unchanged)
              // and lazy-loads @livekit only when this Voice tab activates.
              // voiceAllowed admits no liveSource at all, so today only the
              // launchpad callers reach this, and they get the mock grid.
              <LiveStreamTabController
                activeTab="voice"
                liveSource={liveSource}
                voiceChildren={
                  <SigmaVoiceCenter launch={launch} isHost={isCreator} />
                }
              />
            ) : !isPresale && !launch.isLive ? (
              // ── NOT LIVE ──
              // The chart now lives UP in the media-area slot above
              // (the "where the video sits in the live version"
              // position), so this branch only renders the bottom
              // dropdown box — Recent Trades / Holders / Calls — in
              // its existing flex-1 slot. The timeframe selector stays
              // in the TradingDataPanel header alongside the data-view
              // dropdown so the bottom box is the single home for both
              // controls.
              <div className="flex-1 min-h-0 px-4 pb-2 flex flex-col">
                <TradingDataPanel
                  launch={launch}
                  headerLeading={
                    <ChartTimeframeTabs
                      value={tradingChartRange}
                      onChange={setTradingChartRange}
                    />
                  }
                />
              </div>
            ) : !isPresale && launch.isLive ? (
              // ── LIVE ──
              // The second ATH-line dropdown picks the main-area view:
              // the chart (default; timeframe dropdown drives its range)
              // or one of the data panels (Recent Trades / Holders /
              // Callouts) in the same container chrome as the non-live
              // data panel.
              liveDataView === "chart" ? (
                // Default-shrink + own scroll (NOT shrink-0): every other
                // section in the fixed-height column is rigid, so on short
                // viewports (96vh < ~865px of stacked content) this branch
                // absorbs the deficit and scrolls instead of the chart's
                // bottom being clipped with no scrollbar. With room to
                // spare it lays out at natural height — wide is unchanged.
                <div className="min-h-0 overflow-y-auto px-4 pt-1 pb-2">
                  <LaunchCandleChart
                    // Main chart follows the DEX selection: when the user
                    // picks a token in the Sigma DEX drawer (sets
                    // `swapToken`), the chart AND the right-column swap
                    // both retarget to that token. Closing/clearing the
                    // selection returns the chart to the modal's own
                    // launch so attendees never lose their seat.
                    mint={swapToken?.mint ?? launch.mint}
                    height={280}
                    range={liveChartRange}
                    onRangeChange={setLiveChartRange}
                    showChartTypeSelector
                    chartType={liveChartType}
                    onChartTypeChange={setLiveChartType}
                    indicators={liveIndicators}
                    onIndicatorsChange={setLiveIndicators}
                  />
                </div>
              ) : (
                <div className="flex-1 min-h-0 px-4 pt-1 pb-2 flex flex-col">
                  <div className="h-full flex flex-col rounded-2xl border border-ink-700 bg-ink-800 overflow-hidden">
                    <div className="flex-1 min-h-0">
                      {liveDataView === "trades" ? (
                        <RecentTradesBody launch={launch} />
                      ) : liveDataView === "holders" ? (
                        <HoldersList launch={launch} />
                      ) : (
                        <TrendingTokensList />
                      )}
                    </div>
                  </div>
                </div>
              )
            ) : (
              // ── PRESALE ──
              // Chart in its normal lower position, beneath the video.
              // Same short-viewport rule as the live chart branch above.
              <div className="min-h-0 overflow-y-auto px-4 pt-1 pb-2">
                <LaunchCandleChart
                  mint={launch.mint}
                  height={280}
                  showTimeframeTabs
                />
              </div>
            )}
            {/* Spacer so the chart clears the persistent bottom
                ActionBar (absolutely pinned to the frame bottom). */}
            <div
              className="shrink-0"
              style={{
                height: `calc(${ACTION_BAR_PX + ACTION_BAR_BOTTOM_INSET_PX}px + env(safe-area-inset-bottom))`,
              }}
            />
          </>
        )}

        {/* Persistent bottom navigation bar — the SAME 5-button
            ActionBar (Chat · Mic · Σ · Plus · Presale) the live room
            uses, pinned to the very bottom of the modal frame across
            ALL THREE views (Trading View / Full Video / Voice Chat).
            This is the single source of truth for the modal's bottom
            nav per the standardization rule: in Voice Chat, the
            embedded StreamRoom suppresses its own in-room bar via
            `suppressInRoomActionBar` so this one never doubles up.
            The Σ Super Chat button opens the real composer for this
            token; in Trading / Full Video the live-only side buttons
            have no session to act on but are still rendered so the
            bar's shape is consistent across modes. */}
        {(viewMode === "trading" ||
          viewMode === "video" ||
          viewMode === "voice") && (
          // Scope the bottom-nav drawers (chat, super chat, presale) to
          // the modal frame so they portal INTO it instead of escaping
          // to document.body and breaking out full-screen. The frame's
          // contain:paint keeps them rendered within the modal.
          <PortalRootProvider rootRef={modalFrameRef}>
            <ActionBar
              // Mirrors the live room from the viewer's role: non-creators
              // (the common case) get the mic's request-to-speak flow, and
              // the chat button opens the role-gated bottom sheet (Stage
              // Chat for hosts, Sigma DEX for viewers). Clip/emoji/presale
              // stay stubbed pending the methodical wiring pass.
              isHost={isCreator}
              // No view in this modal has a mic session behind the bar —
              // Trading / Full Video have no live session at all, and
              // Voice Chat is the self-contained SigmaVoiceCenter (its
              // LiveKit wrapper is remote-audio playback only, never
              // publish). So the creator's Mute/Unmute would be a MicOff
              // wired to nothing: hide the slot for hosts rather than
              // fake a mic state. The audience keeps the request-to-speak
              // toggle below, same as the live room.
              hideMic={isCreator}
              micOn={false}
              toggleMic={() => {}}
              myRequestPending={liveRequestPending}
              toggleSpeakRequest={() => setLiveRequestPending((v) => !v)}
              viewMode={launch.liveMode === "audio" ? "AUDIO" : "STAGE"}
              onOpenChat={() => setChatOpen(true)}
              onOpenSuperChat={() => setSuperChatOpen(true)}
              onOpenCreateClip={() => setClipPhase("recording")}
              onOpenPresale={() => setPresaleOpen(true)}
              // Full Video → transparent floating bar so the video
              // reads through; Trading / Voice → standard solid band.
              transparent={viewMode === "video"}
              reactionEmojis={MODAL_REACTION_EMOJIS}
              onEmojiReact={(emoji) => {
                // ❤️ sends a heart (flies to the heart counter +
                // increments it), same as tapping the video. It has no
                // tap coordinates, so it launches from just above the
                // action bar (where the picker sits). Every other emoji
                // keeps the generic flutter.
                if (emoji === HEART_EMOJI) {
                  const f = modalFrameRef.current?.getBoundingClientRect();
                  if (f) {
                    tapHeart(f.left + f.width * 0.62, f.bottom - 90);
                  } else {
                    tapHeart(
                      window.innerWidth / 2,
                      window.innerHeight - 120
                    );
                  }
                  return;
                }
                handleEmojiReact(emoji);
              }}
              anyDrawerOpen={superChatOpen || chatOpen || presaleOpen}
            />
            {/* Super Chat is the real two-phase USDC rail. It only mounts
                against a REAL stream row — see `liveStreamId`. Without one
                the tip has nowhere to land, so say that instead of taking
                the money and posting it to a synthesized id. */}
            {superChatOpen &&
              (liveStreamId ? (
                <SuperChatComposer
                  streamId={liveStreamId}
                  hostUsername={launch.creator}
                  hostWalletAddress={launch.creatorWallet ?? null}
                  onClose={() => setSuperChatOpen(false)}
                />
              ) : (
                <div
                  role="dialog"
                  aria-modal="true"
                  aria-label="Super Chat unavailable"
                  className="absolute inset-0 z-[60] flex items-center justify-center bg-black/70 px-6 backdrop-blur-sm"
                  onClick={() => setSuperChatOpen(false)}
                >
                  <div
                    className="w-full max-w-[320px] rounded-2xl border border-ink-600 bg-ink-900 px-5 py-5 text-center"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <div className="mx-auto mb-3 inline-flex h-11 w-11 items-center justify-center rounded-full border-2 border-green-400/60 text-[20px] font-extrabold leading-none text-green-400">
                      Σ
                    </div>
                    <h3 className="text-[15px] font-extrabold text-white">
                      No live room to tip
                    </h3>
                    <p className="mt-1.5 text-[12px] leading-relaxed text-ink-400">
                      There&apos;s no live room attached to {launch.ticker} to
                      send a tip to. Nothing has been charged.
                    </p>
                    <button
                      type="button"
                      onClick={() => setSuperChatOpen(false)}
                      className="mt-4 h-9 w-full rounded-xl bg-ink-800 text-[13px] font-extrabold text-white transition hover:bg-ink-700"
                    >
                      Close
                    </button>
                  </div>
                </div>
              ))}
            {/* Tokenized Agent dashboard — creator-only (gated by showAgent
                on the bubble that opens it; the API re-checks ownership). */}
            {showAgent && (
              <AgentDashboardModal
                open={agentDashOpen}
                onClose={() => setAgentDashOpen(false)}
                mint={launch.mint}
                ticker={launch.ticker}
              />
            )}
            {/* Left bottom-nav button → the SHARED Stage Chat bottom sheet
                (the private multi-party Max AI chat, with the Max-on/off
                "Private chat" toggle) — the exact MaxStageChatDrawer the
                other live modals use, keyed to this token's stream. A
                "Stage Chat / DEX" segmented control (altView) lets users
                flip the body to the Sigma DEX swap without leaving the
                drawer; the Max controls hide on the DEX tab. Everyone gets
                this regardless of role for this phase. Portals into the
                modal frame (PortalRootProvider above) so it stays
                contained. */}
            {currentUser && (
              <MaxStageChatDrawer
                open={chatOpen}
                // Closing the drawer snaps the right-column swap back to the
                // stream's main token (swapToken = null). A DEX "Trade"
                // selection only lives for as long as the DEX drawer is open;
                // exiting it without toggling the token off would otherwise
                // strand the swap on the DEX token while the video/chart show
                // the main one. (Only swapToken is reset here — not
                // drawerView — so the DEX list doesn't flash to the chat tab
                // behind the close animation.)
                onClose={() => {
                  setChatOpen(false);
                  setSwapToken(null);
                }}
                // NON-MONEY: chat channel key. Still falls back to the
                // synthesized id — a token with no live row gets its own
                // client-side chat namespace rather than a payment target.
                streamId={launch.activeStreamId ?? `sigma-live-${launch.mint}`}
                currentUser={currentUser}
                // Render the signed-in user's own messages with their avatar
                // (carried on currentUser.avatarUrl) + a mock gold check + Δ.
                selfBadge
                // Host-side request-to-join flow: the next pending request
                // shows as a compact bubble at the top of the chat (Accept
                // → Speaker / Co-host, or Decline). This used to force host
                // mode "regardless of the wallet-level creator check", which
                // handed stage-moderation controls to every viewer. Gated on
                // the real creator check now — deny by default, same rule the
                // live room's audience follows. (Inviting audience members to
                // the stage happens from the Live Chat, not here.)
                isHost={isCreator}
                joinRequests={joinRequests}
                onAcceptRequest={acceptJoinRequest}
                onDeclineRequest={declineJoinRequest}
                // Controlled view so a bubble click can open the DEX tab.
                view={drawerView}
                onViewChange={setDrawerView}
                // ⋯ menu on each Max reply → pin / overlay that answer.
                onPinAnswer={pinMaxAnswer}
                onOverlayAnswer={overlayMaxAnswer}
                altView={{
                  label: "DEX",
                  node: (
                    <DexTokenList
                      // Toggle: tapping Trade on the already-active token
                      // clears it — the right-column swap returns to the
                      // modal's own token and the button drops back to its
                      // resting green.
                      onFullTrade={(t) =>
                        setSwapToken((cur) =>
                          cur?.mint === t.mint ? null : t
                        )
                      }
                      activeTradeMint={swapToken?.mint ?? null}
                    />
                  ),
                }}
              />
            )}
            {/* Clip flow — recording indicator → CreateClipModal editor,
                the exact same flow the live room runs (+ menu's Create
                Clip). The recorded source is a stub for now. */}
            {clipPhase === "recording" && (
              <ClipRecordingIndicator
                onComplete={() => {
                  setRecordedVideoUrl(CLIP_RECORDING_STUB_URL);
                  setClipPhase("editing");
                }}
              />
            )}
            {clipPhase === "editing" && (
              <Suspense fallback={null}>
                <CreateClipModal
                  open
                  onClose={() => {
                    setClipPhase("idle");
                    setRecordedVideoUrl(null);
                  }}
                  space={{
                    // NON-MONEY: clip-studio space identity.
                    id: launch.activeStreamId ?? `sigma-live-${launch.mint}`,
                    title: launch.name,
                    backgroundUrl: null,
                    mode: launch.liveMode === "audio" ? "AUDIO" : "STAGE",
                    durationSec: 30,
                    host: {
                      username: launch.creator,
                      displayName:
                        launch.mockHost?.displayName ?? launch.creator,
                      avatarUrl:
                        launch.mockHost?.avatarUrl ?? launch.imageUrl ?? null,
                      badges: launch.mockHost?.badges ?? [],
                    },
                  }}
                  viewerAvatarUrl={null}
                  recordedVideoUrl={recordedVideoUrl}
                  // Real token context — the launch IS the room's token, so
                  // the editor gets the $TICK bonding chip + payload mint.
                  token={{
                    mint: launch.mint,
                    ticker: launch.ticker,
                    marketCapUsd: launch.marketCapUsd,
                    priceUsd: launch.priceUsd,
                    change24h: launch.change24h,
                    phase: launch.phase,
                  }}
                />
              </Suspense>
            )}
            {/* Presale + Predictions panel — chart-icon button on the
                far right of the action bar. Same component the live room
                opens. */}
            {presaleOpen && (
              <LaunchModalPresaleDrawer
                mint={launch.mint}
                onClose={() => {
                  // ✕ button or ESC — close the drawer AND reset the
                  // right-column swap back to its defaults.
                  setPresaleOpen(false);
                  setSwapMode("trade");
                  setSwapToken(null);
                }}
                onSelectPresale={(presale) => {
                  // Tap on a presale → retarget the swap + flip mode
                  // to Presale. Drawer stays open so the user can
                  // keep browsing or pick a different one.
                  setSwapToken(presale);
                  setSwapMode("presale");
                }}
                // Predictions don't need a drawer-level callback —
                // the LivePredictionCard's internal YES/NO buttons
                // open the dedicated PredictionBetModal directly.
              />
            )}
            {/* Floating emoji reactions — same sigma-room-heart drift the
                live room uses; fluttered by the + menu's emoji picker. */}
            {floatingEmojis.length > 0 && (
              <div className="pointer-events-none absolute inset-0 z-[35]">
                {floatingEmojis.map((e) => (
                  <span
                    key={e.id}
                    className="absolute bottom-16 animate-sigma-room-heart"
                    style={{
                      left: `${e.left}%`,
                      fontSize: 36,
                      lineHeight: 1,
                      filter: "drop-shadow(0 2px 8px rgba(0,0,0,0.6))",
                      animationDuration: "1500ms",
                    }}
                  >
                    {e.emoji}
                  </span>
                ))}
              </div>
            )}
          </PortalRootProvider>
        )}

        {/* Engagement FX — hearts floating up from taps + diamonds
            streaming to the diamond counter. Click-through overlay over
            the whole frame; trading / video only. */}
        {(viewMode === "trading" || viewMode === "video") && (
          <EngagementFxLayer
            hearts={flyingHearts}
            diamonds={flyingDiamonds}
            rewards={floatingRewards}
          />
        )}

        {/* Max AI answer thread — opened when a pinned / overlaid Max AI
            answer bubble is clicked. Scoped to the modal frame (the
            frame's transform/contain makes this fixed layer frame-local)
            with z above the DEX drawer so it sits on top if both are up. */}
        {answerThread && (
          <AnswerThreadModal
            thread={answerThread}
            onClose={() => setAnswerThread(null)}
          />
        )}

        {/* Requests management modal — opened from the title-bar 3-dot
            menu's "Requests" item (forced host mode in this preview, same
            as the title menu that opens it). The same RequestsPanel the
            live rooms use, with the role picker on (Accept → Speaker /
            Co-host). Scoped to the modal frame via its fixed layer. */}
        {requestsModalOpen && (
          <RequestsPanel
            requests={joinRequests}
            viewMode={launch.liveMode === "audio" ? "AUDIO" : "STAGE"}
            withRolePicker
            onAccept={(userId, role) =>
              acceptJoinRequest(userId, role ?? "speaker")
            }
            onDecline={declineJoinRequest}
            onClose={() => setRequestsModalOpen(false)}
          />
        )}

        {/* (The Sigma 3D cube watermark renders inside the video
            preview itself — see LiveVideoPreview — so it pins to
            the video's bottom-right corner, not the modal frame's.
            Frame-level mount removed.) */}
      </div>

      {/* Right column — chat / chart / swap stack with content
          that flips based on viewMode. See ModalRightColumn for
          per-mode layout details. */}
      <ModalRightColumn
        launch={launch}
        viewMode={viewMode}
        swapLaunch={swapToken ?? launch}
        swapHighlight={swapToken != null}
        // Host invites audience members up to the stage from the LIVE
        // chat (forced-host preview, like the other host affordances in
        // this view). Stage-chat members are already speakers/co-hosts,
        // so the invite lives here, not in the stage chat.
        onInviteToStage={promoteToStage}
        swapMode={swapMode}
        onSwapModeChange={setSwapMode}
      />
      </div>
      </OverlayItemsProvider>
      </PinnedItemsProvider>
    </div>,
    document.body
  );
}

/* ── Header hero blocks — mirror Pump.fun detail reference ── */
//
// Larger-typography variants of the LiveFinancialBlock /
// PresaleFinancialBlock helpers in SharedLaunchRightRail. Same
// layout (big number + small unit suffix on the left; chip +
// progress bar on the right) so the modal feels like a scaled-up
// version of the rail rather than a different surface.

function LiveHeroBlock({
  launch,
  up,
}: {
  launch: FakeSigmaLaunch;
  up: boolean;
}) {
  const ath = resolveAth(launch);
  const athPct =
    ath !== null && ath > 0 && launch.priceUsd > 0
      ? Math.min(100, Math.max(0, (launch.priceUsd / ath) * 100))
      : null;
  const athMcap =
    ath !== null && ath > 0 && launch.priceUsd > 0
      ? launch.marketCapUsd * (ath / launch.priceUsd)
      : null;
  return (
    <div className="flex items-end justify-between gap-3">
      <div className="min-w-0">
        <div className="flex items-baseline gap-2">
          <span
            className="text-[30px] font-extrabold tabular-nums text-white leading-none"
            style={{ textShadow: "0 0 18px rgba(74,222,128,0.4)" }}
          >
            ${formatCompact(launch.marketCapUsd)}
          </span>
          <span className="text-[11px] uppercase font-extrabold tracking-wider text-ink-500">
            MC
          </span>
        </div>
        <div className="mt-1.5 flex items-center gap-1.5 text-[13px] tabular-nums">
          <span
            className={cn(
              "inline-flex items-center gap-0.5 font-extrabold",
              up ? "text-green-300" : "text-rose-300"
            )}
            style={{
              textShadow: up
                ? "0 0 5px rgba(74,222,128,0.55)"
                : "0 0 5px rgba(251,113,133,0.55)",
            }}
          >
            {up ? "↑" : "↓"} {up ? "+" : ""}
            {launch.change24h.toFixed(1)}%
          </span>
          <span className="text-ink-500">Today</span>
          <span className="text-ink-600">·</span>
          <span className="text-ink-300">
            {formatCompact(launch.holders)} holders
          </span>
        </div>
      </div>
      <div className="shrink-0 text-right">
        <div className="flex items-baseline justify-end gap-1.5">
          <span className="text-[15px] font-extrabold tabular-nums text-white">
            {athMcap === null ? "—" : `$${formatCompact(athMcap)}`}
          </span>
          <span className="text-[10px] uppercase font-extrabold tracking-wider text-ink-500">
            ATH
          </span>
        </div>
        <div
          className={`mt-1.5 w-[140px] h-1.5 rounded-full bg-ink-800 overflow-hidden border ${
            athPct === null ? "border-dashed border-ink-600/70" : "border-ink-700/80"
          }`}
        >
          <div
            className="h-full rounded-full transition-all duration-500"
            style={{
              width: `${athPct ?? 0}%`,
              background:
                "linear-gradient(90deg, rgba(74,222,128,0.9), rgba(74,222,128,0.55))",
              boxShadow: "0 0 8px rgba(74,222,128,0.55)",
            }}
          />
        </div>
      </div>
    </div>
  );
}

function PresaleHeroBlock({ launch }: { launch: FakeSigmaLaunch }) {
  // USD-first: the raise is stated in dollars at the live rate.
  const { price: heroSolUsd } = useSolUsd();
  const raised = launch.raisedSol ?? 0;
  const target = launch.graduationSol;
  const pct = Math.min(100, Math.max(0, (raised / target) * 100));
  return (
    <div className="flex items-end justify-between gap-3">
      <div className="min-w-0">
        <div className="flex items-baseline gap-2">
          <span
            className="text-[30px] font-extrabold tabular-nums text-white leading-none"
            style={{ textShadow: "0 0 18px rgba(59,130,246,0.4)" }}
          >
            {heroSolUsd != null
              ? `$${Math.round(raised * heroSolUsd).toLocaleString()}`
              : "—"}
          </span>
          <span className="text-[11px] uppercase font-extrabold tracking-wider text-blue-300">
            raised
          </span>
        </div>
        <div className="mt-1.5 flex items-center gap-1.5 text-[13px] tabular-nums">
          <span
            className="inline-flex items-center gap-0.5 font-extrabold text-blue-300"
            style={{ textShadow: "0 0 5px rgba(59,130,246,0.55)" }}
          >
            <Flame size={11} />
            Presale
          </span>
          <span className="text-ink-600">·</span>
          <span className="text-ink-300">
            {formatCompact(launch.holders)} holders
          </span>
        </div>
      </div>
      {/* Circular progress wheel — Polymarket / CMC Fear & Greed
          style. Big blue percentage centered inside a SVG ring
          that fills clockwise from the top as the curve fills.
          Replaces the prior thin linear bar so the bonding-curve
          fill state reads as the dominant visual signal in the
          header. */}
      <PresaleProgressRing pct={pct} target={target} />
    </div>
  );
}

// NOTE — the ring itself now lives in ./PresaleProgressRing (imported
// above). It was duplicated verbatim in SharedLaunchRightRail and needed a
// third consumer (the Docking Station's semi-expanded pre-sale view), so it
// was lifted into its own module. The defaults of that component ARE this
// modal's numbers — size 88 / stroke 8 / 8px arc glow / 22px centre type
// with a 12px @0.7 blue text-shadow — so `<PresaleProgressRing pct target />`
// above renders exactly what the inline copy rendered.

/** Inline financial readout for the compact header — replaces
 *  the prior PresaleHeroBlock / LiveHeroBlock that lived on a
 *  separate row beneath the name. Renders as: `$1.8B MC ·
 *  +12.4% · 712K holders` for live tokens, or `924 / 1000 SOL ·
 *  92% · 2.4K holders` for presales. Sits inline with the name
 *  + ticker on the top row so the entire header collapses to a
 *  single visual line. */
function CompactFinancialReadout({
  launch,
  isPresale,
  up,
}: {
  launch: FakeSigmaLaunch;
  isPresale: boolean;
  up: boolean;
}) {
  // USD-first: presale raise/goal stated in dollars at the live rate.
  const { price: cfrSolUsd } = useSolUsd();
  if (isPresale) {
    const raised = launch.raisedSol ?? 0;
    const target = launch.graduationSol;
    const pct = Math.min(100, Math.max(0, (raised / target) * 100));
    return (
      <>
        <span className="text-[11px] font-extrabold tabular-nums text-white">
          {cfrSolUsd != null
            ? `$${Math.round(raised * cfrSolUsd).toLocaleString()} / $${Math.round(
                target * cfrSolUsd
              ).toLocaleString()}`
            : "— / —"}
        </span>
        <span
          className="text-[11px] font-extrabold tabular-nums text-blue-300"
          style={{ textShadow: "0 0 5px rgba(59,130,246,0.55)" }}
        >
          {pct.toFixed(0)}%
        </span>
        <span className="text-ink-600 text-[10px]">·</span>
        <span className="text-[11px] tabular-nums text-ink-400">
          {formatCompact(launch.holders)} holders
        </span>
      </>
    );
  }
  return (
    <>
      <span
        className="text-[11px] font-extrabold tabular-nums text-white"
        style={{ textShadow: "0 0 6px rgba(74,222,128,0.3)" }}
      >
        ${formatCompact(launch.marketCapUsd)} MC
      </span>
      <span
        className={cn(
          "text-[11px] font-extrabold tabular-nums",
          up ? "text-green-300" : "text-rose-300"
        )}
        style={{
          textShadow: up
            ? "0 0 5px rgba(74,222,128,0.55)"
            : "0 0 5px rgba(251,113,133,0.55)",
        }}
      >
        {up ? "+" : ""}
        {launch.change24h.toFixed(1)}%
      </span>
      <span className="text-ink-600 text-[10px]">·</span>
      <span className="text-[11px] tabular-nums text-ink-400">
        {formatCompact(launch.holders)} holders
      </span>
    </>
  );
}

/** MetricStrip — three primary readings on one eyeline,
 *  directly above the video. Spreads across the full row:
 *    LEFT   — MC ($X.XB)
 *    CENTER — holders count
 *    RIGHT  — 24h Δ% (glowing green / rose)
 *  Each cell stacks a tiny uppercase label above the value so
 *  the row reads at-a-glance even with the values being
 *  compact. */
function MetricStrip({
  launch,
  up,
}: {
  launch: FakeSigmaLaunch;
  up: boolean;
}) {
  return (
    <div className="flex items-center justify-between gap-3 px-3 py-2 rounded-xl bg-ink-800 border border-ink-700">
      {/* MC — left */}
      <div className="flex flex-col items-start leading-tight">
        <span className="text-[9px] uppercase font-extrabold tracking-[0.12em] text-ink-500">
          Market cap
        </span>
        <span
          className="text-[16px] font-extrabold tabular-nums text-white"
          style={{ textShadow: "0 0 10px rgba(74,222,128,0.35)" }}
        >
          ${formatCompact(launch.marketCapUsd)}
        </span>
      </div>
      {/* Holders — center */}
      <div className="flex flex-col items-center leading-tight">
        <span className="text-[9px] uppercase font-extrabold tracking-[0.12em] text-ink-500">
          Holders
        </span>
        <span className="text-[16px] font-extrabold tabular-nums text-white">
          {formatCompact(launch.holders)}
        </span>
      </div>
      {/* 24h Δ% — right */}
      <div className="flex flex-col items-end leading-tight">
        <span className="text-[9px] uppercase font-extrabold tracking-[0.12em] text-ink-500">
          24h
        </span>
        <span
          className={cn(
            "text-[16px] font-extrabold tabular-nums",
            up ? "text-green-300" : "text-rose-300"
          )}
          style={{
            textShadow: up
              ? "0 0 10px rgba(74,222,128,0.65)"
              : "0 0 10px rgba(251,113,133,0.55)",
          }}
        >
          {up ? "+" : ""}
          {launch.change24h.toFixed(1)}%
        </span>
      </div>
    </div>
  );
}

/** FullVideoMetricStrip — single horizontal band above the Full
 *  Video frame showing the two primary signal numbers (ATH MC +
 *  24h Δ%) on one eyeline. Centered horizontally, with a small
 *  gap below it before the video starts. Sits inside the
 *  modal's center column so it's visually decoupled from the
 *  top-right dropdown + X cluster. Only used by the Full Video
 *  view — Trading View has its own MetricStrip / AthBar
 *  treatment that stays untouched. */
function FullVideoMetricStrip({
  launch,
  up,
}: {
  launch: FakeSigmaLaunch;
  up: boolean;
}) {
  const ath = resolveAth(launch);
  const athPct =
    ath !== null && ath > 0 && launch.priceUsd > 0
      ? Math.min(100, Math.max(0, (launch.priceUsd / ath) * 100))
      : null;
  const athMcap =
    ath !== null && ath > 0 && launch.priceUsd > 0
      ? launch.marketCapUsd * (ath / launch.priceUsd)
      : null;
  return (
    <div className="shrink-0 mb-2 flex items-center justify-center gap-5">
      {/* ATH cell — label + dollar amount + ratio percent */}
      <div className="flex items-baseline gap-1.5">
        <span className="text-[10px] uppercase font-extrabold tracking-[0.14em] text-ink-500">
          All-time high
        </span>
        <span
          className="text-[16px] font-extrabold tabular-nums text-white"
          style={{ textShadow: "0 0 10px rgba(74,222,128,0.35)" }}
        >
          {athMcap === null ? "—" : `$${formatCompact(athMcap)}`}
        </span>
        <span
          className="text-[13px] font-extrabold tabular-nums text-green-300"
          style={{ textShadow: "0 0 6px rgba(74,222,128,0.55)" }}
        >
          {athPct === null ? "—" : `${athPct.toFixed(0)}%`}
        </span>
      </div>
      {/* Divider so the two cells read as a paired band, not a
          merged blob. */}
      <span className="text-ink-700 text-[16px] leading-none" aria-hidden>
        ·
      </span>
      {/* 24h cell — label + glowing change% */}
      <div className="flex items-baseline gap-1.5">
        <span className="text-[10px] uppercase font-extrabold tracking-[0.14em] text-ink-500">
          24h
        </span>
        <span
          className={cn(
            "text-[16px] font-extrabold tabular-nums",
            up ? "text-green-300" : "text-rose-300"
          )}
          style={{
            textShadow: up
              ? "0 0 10px rgba(74,222,128,0.65)"
              : "0 0 10px rgba(251,113,133,0.55)",
          }}
        >
          {up ? "+" : ""}
          {launch.change24h.toFixed(1)}%
        </span>
      </div>
    </div>
  );
}

/** Prominent ATH bar sitting between the video and the chart.
 *  Same position as before but visually heavier:
 *    • Bigger label + dollar amount on the left
 *    • Thicker progress track (h-2) with stronger green glow
 *    • Bigger percentage on the right
 *  ~44px tall total — feels like a real status indicator
 *  instead of a thin utility row. */
function AthBar({ launch }: { launch: FakeSigmaLaunch }) {
  const ath = resolveAth(launch);
  const athPct =
    ath !== null && ath > 0 && launch.priceUsd > 0
      ? Math.min(100, Math.max(0, (launch.priceUsd / ath) * 100))
      : null;
  const athMcap =
    ath !== null && ath > 0 && launch.priceUsd > 0
      ? launch.marketCapUsd * (ath / launch.priceUsd)
      : null;
  return (
    <div className="flex items-center gap-3 px-3 py-2 rounded-xl bg-ink-800 border border-ink-700">
      <span className="text-[11px] uppercase font-extrabold tracking-[0.12em] text-ink-400 shrink-0">
        ATH
      </span>
      <span
        className="text-[15px] font-extrabold tabular-nums text-white shrink-0 leading-none"
        style={{ textShadow: "0 0 8px rgba(74,222,128,0.35)" }}
      >
        {athMcap === null ? "—" : `$${formatCompact(athMcap)}`}
      </span>
      <div
        className={`flex-1 h-2 rounded-full bg-ink-800 overflow-hidden border ${
          athPct === null ? "border-dashed border-ink-600/70" : "border-ink-700/80"
        }`}
      >
        <div
          className="h-full rounded-full transition-all duration-500"
          style={{
            width: `${athPct ?? 0}%`,
            background:
              "linear-gradient(90deg, rgba(74,222,128,1), rgba(74,222,128,0.6))",
            boxShadow:
              "0 0 10px rgba(74,222,128,0.7), 0 0 20px rgba(74,222,128,0.35)",
          }}
        />
      </div>
      <span
        className="text-[14px] font-extrabold tabular-nums text-green-300 shrink-0 leading-none"
        style={{ textShadow: "0 0 6px rgba(74,222,128,0.6)" }}
      >
        {athPct === null ? "—" : `${athPct.toFixed(0)}%`}
      </span>
    </div>
  );
}

/** Chart-timeframe dropdown for the live trading view's ATH eyeline.
 *  Replaces the tab strip that used to live under the chart: a single
 *  button shows the active range and opens a menu of the shared
 *  TIMEFRAME_TABS options. Controlled by the modal so the chart and
 *  this selector stay in sync. */
function ChartTimeframeDropdown({
  value,
  onChange,
}: {
  value: ChartRange;
  onChange: (range: ChartRange) => void;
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
      if (e.key === "Escape") {
        // Capture phase + stopImmediatePropagation: the modal's own
        // document-level Escape closes the WHOLE modal — one press must
        // dismiss just this dropdown, not both layers.
        e.stopImmediatePropagation();
        setOpen(false);
      }
    }
    document.addEventListener("pointerdown", onDocPointer);
    document.addEventListener("keydown", onKey, { capture: true });
    return () => {
      document.removeEventListener("pointerdown", onDocPointer);
      document.removeEventListener("keydown", onKey, { capture: true });
    };
  }, [open]);

  const activeLabel =
    TIMEFRAME_TABS.find((t) => t.id === value)?.label ?? value;

  return (
    <div ref={ref} className="relative shrink-0">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="listbox"
        aria-expanded={open}
        className="flex items-center gap-1 px-2.5 h-8 rounded-lg bg-ink-950 border border-ink-700 text-[11px] font-extrabold uppercase tracking-wider tabular-nums text-green-200 hover:border-green-400/50 transition"
        style={{ textShadow: "0 0 5px rgba(74,222,128,0.45)" }}
      >
        {activeLabel}
        <ChevronDown
          className={cn("w-3.5 h-3.5 transition-transform", open && "rotate-180")}
        />
      </button>
      {open && (
        <div
          role="listbox"
          aria-label="Chart timeframe"
          className="absolute right-0 top-full mt-1 z-30 p-1 rounded-xl bg-black/90 backdrop-blur-md border border-ink-700 shadow-xl shadow-black/60 min-w-[72px]"
        >
          {TIMEFRAME_TABS.map((t) => {
            const selected = t.id === value;
            return (
              <button
                key={t.id}
                type="button"
                role="option"
                aria-selected={selected}
                onClick={() => {
                  onChange(t.id);
                  setOpen(false);
                }}
                className={cn(
                  "w-full text-left px-2.5 h-7 rounded-lg text-[11px] font-extrabold uppercase tracking-wider tabular-nums transition",
                  selected
                    ? "bg-green-500/20 text-green-200"
                    : "text-ink-400 hover:text-white hover:bg-ink-800"
                )}
              >
                {t.label}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

/** Compact two-row, three-column header for the detail modal.
 *  Row 1 sits on a single eyeline: avatar | name+ticker (left)
 *  | BIG market cap or raised SOL (middle, right-aligned) | ATH
 *  chip or graduation percent (right). Row 2 stacks: creator
 *  handle (left) | percentage + holders (middle) | thin
 *  progress bar (right). The middle column's right-padding
 *  (`pr-24` on row 1) clears the absolutely-positioned X +
 *  video buttons in the top-right of the modal. Header height
 *  collapses to ~64-72px (vs the prior ~120px LiveHeroBlock
 *  layout) so the video / chart / trade panel / engagement
 *  footer all fit inside the 960px modal envelope without
 *  anything getting cut off. */
function CompactDetailHeader({
  launch,
  isPresale,
  up,
}: {
  launch: FakeSigmaLaunch;
  isPresale: boolean;
  up: boolean;
}) {
  // USD-first: presale raise stated in dollars at the live rate.
  const { price: cdhSolUsd } = useSolUsd();
  // ── PRESALE branch ────────────────────────────────────────
  if (isPresale) {
    const raised = launch.raisedSol ?? 0;
    const target = launch.graduationSol;
    const pct = Math.min(100, Math.max(0, (raised / target) * 100));
    // Presale header — UNCHANGED by this round. The MC-to-
    // top-middle change is specifically for live tokens (where
    // the user referenced $MC and ↑+% values); the presale
    // surface keeps its left/middle/right layout with the
    // graduation target chip + bar on the right.
    return (
      <header className="shrink-0 pl-5 pr-[88px] py-3 border-b border-ink-700/70">
        <div className="flex items-center gap-3">
          <span
            className="inline-flex items-center justify-center h-11 w-11 rounded-xl border border-blue-400/55 bg-black/55 backdrop-blur-md shrink-0 text-[26px]"
            aria-hidden
          >
            {launch.emoji}
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex items-baseline gap-1.5">
              <h2
                id="launch-detail-title"
                className="text-[15px] font-extrabold text-white truncate"
              >
                {launch.name}
              </h2>
              <span className="text-[10px] font-bold uppercase tracking-wider text-ink-300">
                ${launch.ticker}
              </span>
            </div>
            <p className="text-[10px] text-ink-400 leading-tight truncate mt-0.5">
              by @{launch.creator}
            </p>
          </div>
          {/* Middle — BIG raised SOL on top, % + holders below */}
          <div className="shrink-0 text-right">
            <div className="flex items-baseline justify-end gap-1.5 leading-none">
              <span
                className="text-[28px] font-extrabold tabular-nums text-white"
                style={{ textShadow: "0 0 14px rgba(59,130,246,0.35)" }}
              >
                {cdhSolUsd != null
                  ? `$${Math.round(raised * cdhSolUsd).toLocaleString()}`
                  : "—"}
              </span>
              <span className="text-[10px] uppercase font-extrabold tracking-wider text-blue-300">
                raised
              </span>
            </div>
            <div className="flex items-center justify-end gap-1.5 text-[10px] tabular-nums mt-1">
              <span
                className="font-extrabold text-blue-300"
                style={{ textShadow: "0 0 5px rgba(59,130,246,0.55)" }}
              >
                {pct.toFixed(0)}%
              </span>
              <span className="text-ink-600">·</span>
              <span className="text-ink-300">
                {formatCompact(launch.holders)} holders
              </span>
            </div>
          </div>
          {/* Right — graduation target chip + progress bar */}
          <div className="shrink-0 flex flex-col items-end gap-1.5">
            <span className="text-[10px] uppercase font-extrabold tracking-wider text-ink-500 leading-none">
              of {target}
            </span>
            <div className="w-[90px] h-1.5 rounded-full bg-ink-800 overflow-hidden border border-ink-700/80">
              <div
                className="h-full rounded-full transition-all duration-500"
                style={{
                  width: `${pct}%`,
                  background:
                    "linear-gradient(90deg, rgba(59,130,246,0.95), rgba(59,130,246,0.55))",
                  boxShadow: "0 0 6px rgba(59,130,246,0.55)",
                }}
              />
            </div>
          </div>
        </div>
      </header>
    );
  }

  // ── LIVE branch ───────────────────────────────────────────
  // Single-row header — avatar + name + ticker + creator only.
  // MC / holders / Δ% moved out to the MetricStrip row that
  // sits directly above the video. pr-[88px] still reserves
  // room for the absolute X + Studio-bridge buttons.
  return (
    <header className="shrink-0 px-5 pt-3 pb-3 border-b border-ink-700/70">
      <div className="flex items-center gap-3 pr-[88px]">
        <span
          className={cn(
            "inline-flex items-center justify-center h-11 w-11 rounded-xl border bg-black/55 backdrop-blur-md shrink-0 text-[26px]",
            up ? "border-green-400/45" : "border-rose-400/45"
          )}
          aria-hidden
        >
          {launch.emoji}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline gap-1.5">
            <h2
              id="launch-detail-title"
              className="text-[15px] font-extrabold text-white truncate"
            >
              {launch.name}
            </h2>
            <span className="text-[10px] font-bold uppercase tracking-wider text-ink-300">
              ${launch.ticker}
            </span>
          </div>
          <p className="text-[10px] text-ink-400 leading-tight truncate mt-0.5">
            by @{launch.creator}
          </p>
        </div>
      </div>
    </header>
  );
}



/** All-time-high price, or null when nobody measured one. A REAL row's
 *  `athUsd: null` is hidden, never derived — see SharedLaunchRightRail's
 *  resolveAth for the 95%-bar-on-every-token defect this closed. */
function resolveAth(launch: FakeSigmaLaunch): number | null {
  if (launch.athUsd === null) return null;
  if (launch.athUsd && launch.athUsd > 0) return launch.athUsd;
  if (launch.priceUsd <= 0) return 0;
  if (launch.change24h >= 0) return launch.priceUsd * 1.05;
  const yesterday = launch.priceUsd / (1 + launch.change24h / 100);
  return Math.max(launch.priceUsd, yesterday * 1.15);
}

function formatCompact(n: number): string {
  if (!Number.isFinite(n)) return "—";
  if (n >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(1)}B`;
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return n.toFixed(0);
}

/** A guest promoted onto the video stage from the audience — either
 *  a "speaker" or a higher-trust "cohost". Drives the dynamic split
 *  tiles + the role label shown on each. */
export interface StageGuest {
  userId: string;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
  role: StageRole;
  /** Affiliation badges shown inside the handle bubble (mock for now,
   *  mirroring the host's @bonkdao preview badges). */
  verified?: boolean;
  sigmaDelta?: boolean;
}

/** Bottom-left identity handle shared by the host + guest tiles so
 *  every participant reads identically: a dark bubble holding the
 *  @username + affiliation badges (gold check + Σ Δ), with the role
 *  ("Host" / "Co-host" / "Speaker") as plain lower-opacity white text
 *  to the RIGHT of the bubble (never inside it).
 *
 *  `bottomPx` lets the caller lift the handle above a bottom overlay
 *  (the chart) so it stays visible — see CHART_OVERLAY_HEIGHT_PX. */
function StageHandle({
  username,
  verified,
  sigmaDelta,
  roleLabel,
  bottomPx = 8,
  compact = false,
  visible = true,
}: {
  username: string;
  verified?: boolean;
  sigmaDelta?: boolean;
  roleLabel: string;
  bottomPx?: number;
  /** Slightly smaller chrome for dense (3–4 tile) layouts. */
  compact?: boolean;
  /** Drives the auto-hide fade — false fades the handle out (and drops
   *  pointer events) so the video reads clean between activity. */
  visible?: boolean;
}) {
  return (
    <div
      className={cn(
        "absolute left-2.5 z-30 flex items-center max-w-[calc(100%-1rem)] transition-[bottom,opacity] duration-300",
        compact ? "gap-1.5" : "gap-2",
        visible ? "opacity-100" : "opacity-0 pointer-events-none"
      )}
      style={{ bottom: bottomPx }}
    >
      {/* Handle bubble — @username + affiliation badges ONLY. */}
      <span
        className={cn(
          "inline-flex items-center gap-1 rounded-md bg-black/65 border border-white/10 backdrop-blur text-white font-bold min-w-0",
          compact ? "px-1.5 py-0.5 text-[11px]" : "px-2 py-1 text-[12px]"
        )}
      >
        <span className="truncate">@{username}</span>
        {verified && <VerifiedCheck size={compact ? 13 : 16} title="Verified" />}
        {sigmaDelta && (
          <span
            className={cn(
              "inline-flex items-center justify-center px-[2px] rounded-[2px] font-black leading-none text-black",
              compact ? "h-[11px] min-w-[11px] text-[8px]" : "h-[13px] min-w-[13px] text-[9px]"
            )}
            style={{
              background: "linear-gradient(135deg, #86efac, #22c55e)",
              boxShadow: "0 0 6px rgba(74,222,128,0.5)",
            }}
            title="Sigma Δ"
            aria-label="Sigma Δ badge"
          >
            Δ
          </span>
        )}
      </span>
      {/* Role — clean text to the RIGHT of the bubble, lower-opacity
          white so it reads as secondary to the handle. */}
      <span
        className={cn(
          "shrink-0 font-semibold text-white/65 leading-none",
          compact ? "text-[11px]" : "text-[12px]"
        )}
      >
        {roleLabel}
      </span>
    </div>
  );
}

/** Host tile — the token graphic as the "feed" with the creator's
 *  handle anchored bottom-left. Always the top-left tile in the split. */
function StageHostTile({
  imageUrl,
  creator,
  showHandle,
  handleBottomPx,
  compact = false,
  handleVisible = true,
  tab = "trading",
  liveSource,
}: {
  imageUrl: string | null;
  creator: string;
  showHandle: boolean;
  handleBottomPx?: number;
  compact?: boolean;
  handleVisible?: boolean;
  /** Current room tab — only "video" mounts the HLS player (via the controller),
   *  so hls.js never loads on the trading-view host preview. */
  tab?: LiveStreamTab;
  /** Real media source (egress HLS) for the Full Video tab; null/undefined → the
   *  static graphic. */
  liveSource?: { streamId: string; hlsUrl: string | null; isLive: boolean };
}) {
  // The static graphic (token art / host PFP, else gradient) — the resting
  // visual, and the "stream starting" fallback when there's no live video.
  const graphic = imageUrl ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={imageUrl}
      alt=""
      aria-hidden
      className="absolute inset-0 w-full h-full object-cover"
    />
  ) : (
    <div className="absolute inset-0 bg-gradient-to-br from-ink-900 to-ink-950" />
  );
  return (
    <div className="absolute inset-0 overflow-hidden">
      {tab === "video" ? (
        <LiveStreamTabController
          activeTab="video"
          liveSource={liveSource}
          poster={imageUrl}
          videoFallback={graphic}
        />
      ) : (
        graphic
      )}
      {/* Bottom scrim — anchors the handle. */}
      <div
        aria-hidden
        className="absolute inset-x-0 bottom-0 h-16 pointer-events-none"
        style={{
          background:
            "linear-gradient(0deg, rgba(0,0,0,0.75) 0%, rgba(0,0,0,0) 100%)",
        }}
      />
      {showHandle && (
        // MOCK creator badges — gold verified check + Sigma Δ, hardcoded
        // to @bonkdao for the preview (wire to real creator badges later).
        <StageHandle
          username={creator}
          verified={creator === "bonkdao"}
          sigmaDelta={creator === "bonkdao"}
          roleLabel="Host"
          bottomPx={handleBottomPx}
          compact={compact}
          visible={handleVisible}
        />
      )}
    </div>
  );
}

/** Guest tile — a promoted speaker / co-host's PFP fills the tile,
 *  with the same handle treatment as the host. */
function StageGuestTile({
  guest,
  handleBottomPx,
  compact = false,
  handleVisible = true,
}: {
  guest: StageGuest;
  handleBottomPx?: number;
  compact?: boolean;
  handleVisible?: boolean;
}) {
  const name = guest.username || guest.displayName || "guest";
  return (
    <div className="absolute inset-0 overflow-hidden bg-ink-900">
      {guest.avatarUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={guest.avatarUrl}
          alt={name}
          className="absolute inset-0 w-full h-full object-cover"
        />
      ) : (
        <div className="absolute inset-0 flex items-center justify-center bg-gradient-to-br from-ink-800 to-ink-950 text-2xl font-black text-white/70">
          {name.slice(0, 1).toUpperCase()}
        </div>
      )}
      <div
        aria-hidden
        className="absolute inset-x-0 bottom-0 h-16 pointer-events-none"
        style={{
          background:
            "linear-gradient(0deg, rgba(0,0,0,0.75) 0%, rgba(0,0,0,0) 100%)",
        }}
      />
      <StageHandle
        username={name}
        verified={guest.verified}
        sigmaDelta={guest.sigmaDelta}
        roleLabel={guest.role === "cohost" ? "Co-host" : "Speaker"}
        bottomPx={handleBottomPx}
        compact={compact}
        visible={handleVisible}
      />
    </div>
  );
}

/** Live video preview for the top of the modal when the token
 *  has an active Sigma space. Renders the imageUrl as a 16:10
 *  full-width frame with a top scrim, a pulsing rose LIVE badge
 *  in the top-left, a synthetic viewer-count chip in the top-
 *  right, and the creator handle anchored at the bottom-left so
 *  viewers know who they're watching. When no imageUrl is set,
 *  falls back to a dark gradient placeholder. With on-stage guests
 *  it splits into a dynamic 1–4 tile grid. */
function LiveVideoPreview({
  imageUrl,
  ticker,
  creator,
  fill = false,
  isLive = true,
  liveMode = "video",
  onTap,
  guests = [],
  bottomOverlayPx = 0,
  change24hUnderLive = null,
  priceUsdUnderLive = null,
  tab = "trading",
  liveSource,
}: {
  imageUrl: string | null;
  ticker: string;
  creator: string;
  /** Tap anywhere on the video → send a heart (floats up from the tap
   *  point). Wired by the modal to its engagement counter. */
  onTap?: (clientX: number, clientY: number) => void;
  /** Full-bleed mode — used by the Full Video view. The preview
   *  stretches to fill its parent (height: 100%) and drops the
   *  16:10 aspect-ratio lock so the video can dominate the modal. */
  fill?: boolean;
  /** Whether the creator is actively broadcasting. When false,
   *  the static token graphic still renders but the LIVE badge
   *  + viewer chip + creator handle are suppressed — the area
   *  reads as a placeholder, not a fake live feed. */
  isLive?: boolean;
  /** Which medium the creator is broadcasting on. "video"
   *  shows the green LIVE pill; "audio" swaps it for a
   *  Headphones + "LIVE VOICE" pill since no video feed
   *  exists in audio-only sessions. */
  liveMode?: "video" | "audio";
  /** On-stage guests promoted from the audience (speakers / co-hosts).
   *  Drives the dynamic split: the host always takes the top-left tile,
   *  guests fill the rest. Capped so host + guests ≤ 4 tiles. */
  guests?: StageGuest[];
  /** Height (px) of a bottom overlay covering the feed (the chart
   *  overlay). The bottom-left handles lift above it so they stay
   *  visible. 0 = no bottom overlay. */
  bottomOverlayPx?: number;
  /** 24h % change rendered as part of the pinned ticker bubble
   *  shown under the LIVE pill. Set to a number when the chart is
   *  overlaid on the video so the metric is baked into clips +
   *  recordings; null/undefined hides the whole bubble. */
  change24hUnderLive?: number | null;
  /** Current USD price for the pinned ticker bubble's subline.
   *  Paired with `change24hUnderLive` — when both are set, the
   *  bubble renders the price beneath the $TICKER + 24h row,
   *  matching VideoOverlayBubble's two-line layout exactly. */
  priceUsdUnderLive?: number | null;
  /** Current room tab — threaded to the host tile so HLS only mounts on the
   *  Full Video tab (not the trading-view host preview). */
  tab?: LiveStreamTab;
  /** Real media source for the host tile's live video (Full Video tab). */
  liveSource?: { streamId: string; hlsUrl: string | null; isLive: boolean };
}) {
  // When the surrounding PinnedTokenDrawer is open, the floating
  // pinned panel takes the top of the video — so we hide EVERY
  // top-chrome chip (LIVE pill, viewer count, pinned ticker
  // bubble) until it closes. Prevents collisions / misalignment
  // between the drawer and the chips. Context flips back to false
  // on close and the chips reappear.
  const pinnedDrawerOpen = useContext(PinnedDrawerOpenContext);

  // Dynamic split — host is tile 0, guests fill the rest (cap 4 total).
  //   1 → full bleed   ·   2 → host left / guest right
  //   3 → host left (full height) + 2 guests stacked right
  //   4 → 2×2 grid
  const stageGuests = guests.slice(0, 3);
  const total = 1 + stageGuests.length;

  // ── Name-bubble auto-hide + mock voice-activity ────────────────────
  // In multi-person layouts the bottom-left handles take up too much of
  // the smaller tiles, so they fade out after ~4.5s (TikTok/Twitch-style)
  // and fade back in on: a tap anywhere on the video, a new guest joining,
  // or voice activity. Single-host stays always-on (unchanged). 3–4 tiles
  // also use a slightly smaller handle.
  const multi = total >= 2;
  const compactHandle = total >= 3;
  const [handlesShown, setHandlesShown] = useState(true);
  const [speakingIndex, setSpeakingIndex] = useState<number | null>(null);
  const hideTimerRef = useRef<number | null>(null);
  const reveal = useCallback(() => {
    setHandlesShown(true);
    if (hideTimerRef.current !== null) {
      window.clearTimeout(hideTimerRef.current);
    }
    hideTimerRef.current = window.setTimeout(
      () => setHandlesShown(false),
      4500
    );
  }, []);
  // Reveal on mount + whenever the stage roster changes (a new join).
  const rosterKey = stageGuests.map((g) => g.userId).join("|");
  useEffect(() => {
    if (!multi) return;
    reveal();
    return () => {
      if (hideTimerRef.current !== null) {
        window.clearTimeout(hideTimerRef.current);
      }
    };
  }, [multi, rosterKey, reveal]);
  // Mock voice-activity detection: rotate an active speaker on a
  // randomized idle→speak cadence. While someone speaks, ONLY that
  // person's name handle appears (no global reveal, no ring on the
  // tile); it lingers ~2.5s after they stop, then fades. Stand-in until
  // real audio (LiveKit isSpeaking) is wired in the methodical pass.
  useEffect(() => {
    if (!multi) {
      setSpeakingIndex(null);
      return;
    }
    let idleT = 0;
    let speakT = 0;
    let lingerT = 0;
    let cancelled = false;
    const loop = () => {
      const gap = 4000 + Math.random() * 4500; // 4–8.5s quiet
      idleT = window.setTimeout(() => {
        if (cancelled) return;
        const idx = Math.floor(Math.random() * total);
        setSpeakingIndex(idx);
        const dur = 1600 + Math.random() * 1300; // 1.6–2.9s talking
        speakT = window.setTimeout(() => {
          if (cancelled) return;
          // Keep their name up ~2.5s after they stop, then hide it
          // (unless someone else has since started).
          lingerT = window.setTimeout(() => {
            if (cancelled) return;
            setSpeakingIndex((cur) => (cur === idx ? null : cur));
          }, 2500);
          loop();
        }, dur);
      }, gap);
    };
    loop();
    return () => {
      cancelled = true;
      window.clearTimeout(idleT);
      window.clearTimeout(speakT);
      window.clearTimeout(lingerT);
    };
  }, [multi, total]);
  // Per-tile name visibility: shown when the user revealed all (tap /
  // join) OR this specific tile is the active/recent speaker. Single-host
  // is always-on.
  const nameVisible = (tileIndex: number) =>
    !multi || handlesShown || speakingIndex === tileIndex;

  // When the chart overlay is active, FADE OUT the bottom-left
  // handle entirely instead of lifting it above the chart. Lifting
  // it pushed the @handle pill up into the middle of the video
  // awkwardly; hiding it keeps the chart's eyeline clean. Hidden
  // handles drop pointer events (see StageHandle's `visible` prop).
  const overlayActive = bottomOverlayPx > 0;
  const handleBottomPx = 8;
  const gridStyle: CSSProperties | undefined =
    total === 1
      ? undefined
      : total === 2
        ? { gridTemplateColumns: "1fr 1fr" }
        : { gridTemplateColumns: "1fr 1fr", gridTemplateRows: "1fr 1fr" };

  return (
    <div
      className={cn(
        "relative w-full overflow-hidden rounded-xl border border-ink-700 bg-ink-900",
        fill && "h-full",
        onTap && "cursor-pointer"
      )}
      // Tapping anywhere on the video reveals the name handles (then they
      // fade again). pointerdown so it also fires at the start of a tap.
      onPointerDown={multi ? reveal : undefined}
      onClick={onTap ? (e) => onTap(e.clientX, e.clientY) : undefined}
    >
      <div
        className="relative w-full"
        style={fill ? { height: "100%" } : { aspectRatio: "16 / 10" }}
      >
        {/* Participant tiles. Single host = full bleed; with guests it
            becomes a CSS-grid split (2px gutter). The host tile carries
            the token graphic + Host handle; each guest tile shows their
            PFP + role chip. */}
        {total === 1 ? (
          <StageHostTile
            imageUrl={imageUrl}
            creator={creator}
            showHandle={isLive}
            handleBottomPx={handleBottomPx}
            compact={compactHandle}
            handleVisible={nameVisible(0) && !overlayActive}
            tab={tab}
            liveSource={liveSource}
          />
        ) : (
          <div className="absolute inset-0 grid gap-0.5" style={gridStyle}>
            <div
              className="relative overflow-hidden"
              // 3-tile: host owns the full LEFT column (both rows); the
              // two guests stack in the right column via auto-placement.
              style={
                total === 3
                  ? { gridColumn: "1", gridRow: "1 / span 2" }
                  : undefined
              }
            >
              <StageHostTile
                imageUrl={imageUrl}
                creator={creator}
                showHandle={isLive}
                handleBottomPx={handleBottomPx}
                compact={compactHandle}
                handleVisible={nameVisible(0) && !overlayActive}
                tab={tab}
                liveSource={liveSource}
              />
            </div>
            {stageGuests.map((g, i) => (
              <div key={g.userId} className="relative overflow-hidden">
                <StageGuestTile
                  guest={g}
                  handleBottomPx={handleBottomPx}
                  compact={compactHandle}
                  handleVisible={nameVisible(i + 1) && !overlayActive}
                />
              </div>
            ))}
          </div>
        )}

        {/* Top scrim — anchors the LIVE badge + viewer chip (sits over
            the host tile, which is always top-left). */}
        <div
          aria-hidden
          className="absolute inset-x-0 top-0 h-16 pointer-events-none z-10"
          style={{
            background:
              "linear-gradient(180deg, rgba(0,0,0,0.65) 0%, rgba(0,0,0,0) 100%)",
          }}
        />

        {/* LIVE badge variants — only render when actually broadcasting.
              • liveMode="video" → green LIVE pill (canonical modal style)
              • liveMode="audio" → Headphones + "LIVE VOICE" pill
            When isLive=false the area renders as a plain static graphic
            with no badges — see the conditional gate. */}
        {isLive && liveMode === "video" && !pinnedDrawerOpen && (
          <span
            className="absolute top-2.5 left-2.5 z-20 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-ink-600 text-white text-[11px] font-extrabold tracking-wider shrink-0"
            style={{
              boxShadow:
                "0 0 8px rgba(74, 222, 128, 0.6), 0 0 14px rgba(74, 222, 128, 0.35)",
            }}
          >
            <span
              className="h-1.5 w-1.5 rounded-full bg-green-400 animate-pulse"
              style={{
                boxShadow:
                  "0 0 6px rgba(74, 222, 128, 1), 0 0 10px rgba(74, 222, 128, 0.7)",
              }}
            />
            LIVE
          </span>
        )}
        {isLive && liveMode === "audio" && !pinnedDrawerOpen && (
          <span
            className="absolute top-2.5 left-2.5 z-20 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-ink-600 text-white text-[11px] font-extrabold tracking-wider shrink-0"
            style={{
              boxShadow:
                "0 0 8px rgba(74, 222, 128, 0.6), 0 0 14px rgba(74, 222, 128, 0.35)",
            }}
            title="Creator is broadcasting audio only"
            aria-label="Live voice chat"
          >
            <Headphones
              size={11}
              className="text-green-300"
              style={{
                filter: "drop-shadow(0 0 4px rgba(74,222,128,0.9))",
              }}
            />
            LIVE VOICE
          </span>
        )}

        {/* Pinned ticker bubble — appears in the TOP-RIGHT corner
            ONLY when the chart is overlaid on the video. The
            viewer-count chip drops to under the LIVE pill in this
            mode so the ticker bubble owns the right corner with
            its own clean space. Visually IDENTICAL to
            VideoOverlayBubble (the floating "pinned ticker" chip
            used elsewhere in the modal): same rounded-2xl border-2
            chrome, same up/down border color, same green/red glow,
            same $TICKER + 24h % header, same price subline. No
            internal X — the chart overlay's own dismiss handles
            removal. */}
        {isLive && change24hUnderLive != null && !pinnedDrawerOpen && (() => {
          const up = change24hUnderLive >= 0;
          return (
            <div
              className={cn(
                // Same shell as VideoOverlayBubble. No pr-9 here
                // (no X close), just compact pr-3.
                "absolute top-2.5 right-2.5 z-20 rounded-2xl border-2 bg-black/80 backdrop-blur-md pl-3 pr-3 py-2 shrink-0",
                up ? "border-green-500/50" : "border-red-500/50"
              )}
              style={{
                boxShadow: up
                  ? "0 0 14px rgba(74, 222, 128, 0.22), 0 8px 22px rgba(0,0,0,0.55)"
                  : "0 0 14px rgba(248, 113, 113, 0.22), 0 8px 22px rgba(0,0,0,0.55)",
              }}
              aria-label={`${ticker} 24-hour change ${up ? "up" : "down"} ${Math.abs(change24hUnderLive).toFixed(2)} percent`}
            >
              <div className="flex items-baseline gap-2">
                <span className="text-[15px] font-extrabold text-white leading-none">
                  ${ticker}
                </span>
                <span
                  className={cn(
                    "text-[12px] font-extrabold tabular-nums leading-none",
                    up ? "text-green-300" : "text-red-300"
                  )}
                >
                  {up ? "+" : ""}
                  {change24hUnderLive.toFixed(2)}%
                </span>
              </div>
              {priceUsdUnderLive != null && (
                <div className="mt-1 text-[11px] text-ink-300 tabular-nums leading-none">
                  ${formatLaunchPrice(priceUsdUnderLive)}
                </div>
              )}
            </div>
          );
        })()}

        {/* Viewer count moved OUT of the video into the modal's
            top-right chrome cluster (see LaunchDetailModal) so it
            sits in the same row as the engagement counters and
            layout dropdown. The in-video chip is gone — the modal-
            level chip is the single source of truth. */}

        {/* Sigma 3D cube — broadcast-room style branding overlay
            pinned to the bottom-right of the VIDEO FRAME (not the
            modal frame), so it travels with whatever video the
            user is viewing. Highest z-index inside the video so
            it floats over the chart overlay, the bottom-overlay
            ticker bubble, etc. `pointer-events-none` so it can't
            intercept clicks. Hides while the pinned drawer is
            open since the drawer covers the video anyway.
            `scale` shrinks the cube as the video subdivides into
            more tiles so it never overpowers a 2- or 3-person
            split: 0.9^(total-1) → 1.00 / 0.90 / 0.81 / 0.73 for
            1 / 2 / 3 / 4 stage members. */}
        {!pinnedDrawerOpen && (
          <SigmaCubeWatermark
            className="absolute bottom-2 right-2 z-30 pointer-events-none"
            scale={Math.pow(0.9, Math.max(0, total - 1))}
          />
        )}
      </div>
    </div>
  );
}

/** Deterministic mock viewer count seeded off the ticker so a
 *  given token always reports the same number across reloads.
 *  Range targets a realistic "currently watching this token's
 *  live space" distribution (a few hundred up to ~4K). */
function mockViewerCount(seed: string): number {
  let h = 0;
  for (let i = 0; i < seed.length; i++) {
    h = (h * 31 + seed.charCodeAt(i)) | 0;
  }
  // Bias toward small-to-medium audiences (mod 4096 + base 120)
  return 120 + Math.abs(h % 4096);
}

/* ── Pinned-token drawer ───────────────────────────────────────
 * Self-contained pinned-token drawer mirroring the live room's
 * pinned strip (PinnedCollapse + PinnedTickerCard). The header BAR
 * is its own clean row directly above the video; opening it floats
 * the pinned card over the top of the video (the feed is never
 * pushed). Single-token modal, so it shows the current launch as
 * one pinned ticker card (matches how Voice/Studio seed the list).
 *
 * Each pinned card carries a 3-dot menu — same actions the live
 * room's pinned panes expose — letting the user remove it from the
 * drawer or overlay it on the video as a floating bubble. Wraps the
 * video (`children`) so the floating card + overlay bubble share the
 * same positioning context. */

/** Context that broadcasts the PinnedTokenDrawer's expanded state to
 *  its descendants. LiveVideoPreview reads this to hide its top-
 *  chrome chips (LIVE pill, viewer count, pinned ticker bubble)
 *  while the drawer is open — otherwise the floating pinned panel
 *  collides with those chips in the same eyeline. Closed = chips
 *  reappear with the normal fade transitions. */
const PinnedDrawerOpenContext = createContext(false);

/**
 * The REAL stream row backing a token's live session, or null.
 *
 * TWO ways this used to be fake, both of which reached the money rail:
 *   1. a synthesized `sigma-live-${mint}` fallback when the field was unset;
 *   2. the field ITSELF — every producer in the codebase writes a
 *      `sigma-live-*` fixture (fakeLaunches.ts:225/309/457 and
 *      demoLaunches.ts:267/298), and `GET /api/streams/sigma-live-goat` 404s.
 *      So a null-check alone passes exactly the tokens that render a LIVE
 *      pill, which is the worst possible set to let through.
 *
 * Real Stream ids are cuids and never carry that prefix, so rejecting the
 * namespace is safe once the indexer produces genuine rows.
 */
function realStreamId(
  launch: { activeStreamId?: string | null } | null | undefined
): string | null {
  const id = launch?.activeStreamId;
  return id && !id.startsWith("sigma-live-") ? id : null;
}

function PinnedTokenDrawer({
  launch,
  fill = false,
  compact = false,
  headerTitle,
  agentSlide,
  onMilestoneAward,
  onActivateItem,
  pendingRequestsCount,
  onOpenRequests,
  isCreator = false,
  children,
}: {
  launch: FakeSigmaLaunch;
  /** Whether the VIEWER is this launch's creator (wallet match). Host-only
   *  chrome — the title-row host menu, join-request accept/decline — is
   *  gated on this. Defaults to false: deny by default, matching the live
   *  room's audience rule. */
  isCreator?: boolean;
  /** Creator-only Tokenized Agent bubble, pinned at the FRONT of the
   *  carousel. Supplied by the modal only when the viewer is the creator
   *  and the launch opted into the agent. undefined → no agent slide. */
  agentSlide?: ReactNode;
  /** Full-bleed mode (Full Video view) — flexes to fill the body so
   *  the video underneath keeps its full height. */
  fill?: boolean;
  /** Half-height pinned card — used only by the Trading View, where
   *  the video preview is short and a full-size card eats too much
   *  vertical room. Full Video + the live room keep full size. */
  compact?: boolean;
  /** When set, the header renders as a compact title bar — title on the
   *  left, a ⋯ menu button + a Pin toggle on the right — instead of the
   *  default "Pinned · N" pill. Used by the live Trading View; the
   *  drawer body (floating pinned card) is unchanged. */
  headerTitle?: string;
  /** Bonding-curve milestone reward — the bar reports the payout +
   *  its on-screen origin so the modal can fly diamonds to the counter. */
  onMilestoneAward?: (amount: number, originClient: { x: number; y: number }) => void;
  /** Clicking a pinned / overlaid bubble's ticker or body routes here:
   *  token → open the DEX + switch the swap; Max AI answer → open its
   *  threaded modal. Supplied by the modal which owns that state. */
  onActivateItem?: (item: PinnedItem) => void;
  /** Pending join-request count — badges the title-menu "Requests"
   *  item. */
  pendingRequestsCount?: number;
  /** Opens the parent's Requests management modal from the title menu. */
  onOpenRequests?: () => void;
  children: ReactNode;
}) {
  // Same rule as the modal above: the charity editor PATCHes
  // /api/streams/{id}, so it needs a REAL stream row, not a fixture id.
  const liveStreamId = realStreamId(launch);
  const [expanded, setExpanded] = useState(false);
  // Whether the launch is currently pinned in the drawer, and
  // whether it's overlaid on the video. Reset whenever the modal
  // swaps to a different launch.
  const [pinned, setPinned] = useState(true);
  const [overlay, setOverlay] = useState(false);
  // Items floated over the video (from the pinned carousel's Overlay
  // action OR the DEX detail view). Shared via context — the modal owns
  // the state; this drawer renders a chip per item over the video.
  const {
    items: overlaidItems,
    overlay: overlayItem,
    removeOverlay,
    chartOverlay,
    setChartOverlay,
    chartOverlayType,
    chartOverlayIndicators,
  } = useOverlayItems();
  // Host-dragged positions for the overlaid bubbles (px from the video
  // frame's top-left). Keyed by overlay-item id; the ticker overlay gets
  // its own slot. Empty = use the smart default stacking. Reset on launch
  // swap. The host drags these anywhere over the feed.
  const [overlayPositions, setOverlayPositions] = useState<
    Record<string, OverlayPos>
  >({});
  const [tickerOverlayPos, setTickerOverlayPos] = useState<OverlayPos | null>(
    null
  );
  // Host Info panel — opened from the live title bar's 3-dot menu.
  // `transferPickerMode` drives the Transfer Host / Hand Off & Leave
  // picker the panel's HOST CONTROLS open, mirroring the live room.
  const [hostInfoOpen, setHostInfoOpen] = useState(false);
  const [transferPickerMode, setTransferPickerMode] = useState<
    "transfer" | "handoff" | null
  >(null);
  // Host-menu toggle states (mock, local): Read Super Chats Aloud and
  // Max AI Co-Pilot. Mirror the live room's defaults — read-aloud ON,
  // co-pilot OFF — so the full host menu reads like the live modals.
  const [readAloudEnabled, setReadAloudEnabled] = useState(true);
  const [coPilotEnabled, setCoPilotEnabled] = useState(false);
  // Inline title editing, opened from the menu's "Edit Title" item.
  // Local for now (the launch name is mock data) — `titleOverride` wins
  // over the headerTitle prop once edited.
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState("");
  const [titleOverride, setTitleOverride] = useState<string | null>(null);
  useEffect(() => {
    setExpanded(false);
    setPinned(true);
    setOverlay(false);
    setHostInfoOpen(false);
    setTransferPickerMode(null);
    setReadAloudEnabled(true);
    setCoPilotEnabled(false);
    setEditingTitle(false);
    setTitleOverride(null);
    setOverlayPositions({});
    setTickerOverlayPos(null);
  }, [launch.mint]);
  const displayTitle = titleOverride ?? headerTitle;
  function commitTitle() {
    const t = titleDraft.trim();
    if (t) setTitleOverride(t);
    setEditingTitle(false);
  }

  return (
    <div className={cn("flex flex-col min-h-0", fill && "flex-1")}>
      {/* Header bar — its own distinct row ABOVE the video. Default is
          the live room's PinnedCollapse pill ("Pinned · N"); when
          `headerTitle` is set (live Trading View) it renders as a much
          more compact title bar instead. Both toggle the same drawer. */}
      <div className="shrink-0 pb-2">
        {headerTitle ? (
          // Live Trading View header — two stacked bubbles:
          //   • Top (larger, ~h-11): the title, large, with the ⋯ menu
          //     + Pin toggle on the same row.
          //   • Bottom (smaller, h-7): MC / Holders / 24h, compact.
          // The pinned card body (drawer content) is unchanged.
          <div className="space-y-1.5">
            {/* Top bubble — title pill + ⋯ + Pin on one row. */}
            <div className="w-full flex items-center gap-2">
              <div className="flex-1 min-w-0 flex items-center h-11 px-3.5 rounded-2xl bg-ink-900/80 backdrop-blur border border-ink-700">
                {editingTitle ? (
                  <input
                    autoFocus
                    value={titleDraft}
                    onChange={(e) => setTitleDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") commitTitle();
                      else if (e.key === "Escape") setEditingTitle(false);
                    }}
                    onBlur={commitTitle}
                    maxLength={80}
                    aria-label="Edit title"
                    className="min-w-0 flex-1 bg-transparent text-[18px] font-extrabold tracking-tight text-white leading-none focus:outline-none"
                  />
                ) : (
                  <span className="min-w-0 truncate text-[18px] font-extrabold tracking-tight text-white leading-none">
                    {displayTitle}
                  </span>
                )}
              </div>
              {/* Standard live-room 3-dot menu (FixedTitleRowMenu) in
                  HOST mode, so the Trading View shows the full host menu
                  like the other live modals: Host Info · Read Super Chats
                  Aloud · Max AI Co-Pilot · Requests · Mute All Speakers
                  (AUDIO only) · Share Space · End Space. viewMode follows
                  the launch's liveMode so the audio-only / stage-only
                  items gate correctly. Read-aloud / co-pilot / requests
                  are local mock handlers for now. Keeps the existing
                  bordered ⋯ button via the trigger overrides. */}
              <FixedTitleRowMenu
                // Was hardcoded true, which handed the host menu (end space,
                // moderation) to EVERY viewer of a live token modal. Gated
                // on the real wallet-level creator check now.
                isCreator={isCreator}
                isCurrentHost={isCreator}
                isHost={isCreator}
                viewMode={launch.liveMode === "audio" ? "AUDIO" : "STAGE"}
                endSpace={() => {}}
                // NON-MONEY: live-room chrome identity.
                streamId={launch.activeStreamId ?? `sigma-live-${launch.mint}`}
                title={launch.name}
                onTapHostInfo={() => setHostInfoOpen(true)}
                readAloudEnabled={readAloudEnabled}
                toggleReadAloud={() => setReadAloudEnabled((v) => !v)}
                coPilotEnabled={coPilotEnabled}
                onToggleCoPilot={(next) => setCoPilotEnabled(next)}
                pendingRequestsCount={pendingRequestsCount}
                onOpenRequests={onOpenRequests}
                onEditTitle={() => {
                  setTitleDraft(displayTitle ?? "");
                  setEditingTitle(true);
                }}
                triggerWrapperClassName="relative shrink-0"
                triggerClassName="shrink-0 grid place-items-center w-9 h-9 rounded-full bg-ink-900/80 backdrop-blur border border-ink-700 text-ink-400 hover:text-white hover:border-ink-500 transition"
                triggerContent={<MoreVertical size={16} />}
              />
              <button
                type="button"
                onClick={() => setExpanded((v) => !v)}
                aria-expanded={expanded}
                aria-label={expanded ? "Hide pinned tokens" : "Show pinned tokens"}
                className={cn(
                  "shrink-0 grid place-items-center w-9 h-9 rounded-full border backdrop-blur transition",
                  expanded
                    ? "bg-green-500/20 border-green-400/50 text-green-200"
                    : "bg-ink-900/80 border-ink-700 text-ink-400 hover:text-white hover:border-ink-500"
                )}
              >
                <Pin size={15} />
              </button>
            </div>
            {/* Bottom bubble — MC / Holders / 24h, now backed by the
                bonding-curve progress bar (low-opacity green fill →
                69K, shimmer + glow, milestone diamond rewards). The
                readout text is unchanged and stays readable on top.
                Paused while the room title (top bubble) is being edited
                so the rising milestone diamonds never drift over it. */}
            <BondingCurveBar
              seed={launch.mint}
              metrics={<TokenBondingMetrics launch={launch} />}
              paused={editingTitle}
              onMilestone={(_milestone, diamonds, originRect) => {
                const origin = originRect
                  ? {
                      x: originRect.left + originRect.width / 2,
                      y: originRect.top + originRect.height / 2,
                    }
                  : { x: 0, y: 0 };
                onMilestoneAward?.(diamonds, origin);
              }}
            />
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            aria-expanded={expanded}
            aria-label={expanded ? "Hide pinned tokens" : "Show pinned tokens"}
            className="w-full flex items-center gap-2 h-9 px-3 rounded-xl bg-ink-900/80 backdrop-blur border border-ink-700 text-ink-300 text-[11px] font-bold uppercase tracking-wider hover:bg-ink-800 hover:text-white transition"
          >
            <Pin size={12} className="shrink-0" />
            <span>Pinned{pinned ? " · 1" : ""}</span>
            <ChevronDown
              size={14}
              className={cn("ml-auto transition-transform", expanded && "rotate-180")}
            />
          </button>
        )}
      </div>

      {/* Video area — the floating drawer content + overlay bubble
          are absolutely positioned against this box so they sit on
          TOP of the video without pushing it. */}
      <div className={cn("relative", fill && "flex-1 min-h-0")}>
        {/* Drawer content — floats over the top of the video when
            expanded; fades + slides in. Inset so it reads as a
            floating panel rather than glued to the video edge.
            `z-[50]` puts it above EVERY other in-video element so
            the drawer's body is always clickable + fully visible:
              • z-10 — chart overlay (candles + gradient backing)
              • z-20 — LIVE pill, viewer count, pinned ticker
                       bubble, overlaid token bubbles, chart-overlay
                       dismiss X
              • z-[50] — THIS drawer (wins over all of the above) */}
        <div
          className={cn(
            "absolute top-2 left-2 right-2 z-[50] transition-all duration-300 ease-out",
            expanded
              ? "opacity-100 translate-y-0 pointer-events-auto"
              : "opacity-0 -translate-y-2 pointer-events-none"
          )}
        >
          {/* Two drawer-body variants:
                • LIVE TRADING VIEW (headerTitle set) — a pinned CAROUSEL:
                  the token ticker card is the first/default slide and
                  user-pinned items scroll in to its right (one slide at a
                  time; swipe/drag + dot indicator).
                • EVERY OTHER USAGE (Full Video, etc.) — the original
                  single pinned ticker card. Those live modals will get
                  their own pinned-area behavior later; for now only the
                  live Trading View uses the carousel. */}
          {headerTitle ? (
            <PinnedItemsBar
              leadingSlide={agentSlide}
              onOverlayItem={(item) => overlayItem(item)}
              onActivateItem={onActivateItem}
              anchorSlide={
                pinned ? (
                  // The modal's own token — rendered with the SAME shared
                  // rich card as pinned Trending tokens (so the default
                  // ticker and trending tokens look identical), but with
                  // the ticker's own ⋯ actions (overlay on video / remove
                  // from drawer) and no "Trending" footnote. It sits at
                  // the END as the trailing anchor; newest pins lead.
                  <PinnedTokenCard
                    imageUrl={launch.imageUrl}
                    emoji={launch.emoji}
                    ticker={launch.ticker}
                    name={launch.name}
                    marketCapUsd={launch.marketCapUsd}
                    change24h={launch.change24h}
                    chartSeries={launch.chartSeries}
                    menuLabel={`$${launch.ticker}`}
                    // Tapping the anchor ticker routes to the DEX + points
                    // the swap at the modal's own token.
                    onActivate={
                      onActivateItem
                        ? () =>
                            onActivateItem({
                              id: `token:${launch.mint}`,
                              kind: "token",
                              label: `$${launch.ticker}`,
                              sublabel: launch.name,
                              data: launch,
                            })
                        : undefined
                    }
                    actions={[
                      {
                        label: overlay ? "Remove from video" : "Overlay on video",
                        icon: Layers,
                        onClick: () => setOverlay((v) => !v),
                      },
                      {
                        label: "Remove from drawer",
                        icon: PinOff,
                        onClick: () => {
                          setPinned(false);
                          setOverlay(false);
                        },
                      },
                    ]}
                  />
                ) : null
              }
              emptyFallback={
                <div className="rounded-2xl border border-ink-700 bg-black/80 backdrop-blur-md px-3 py-2.5 flex items-center gap-2 text-[11px] text-ink-400 italic">
                  <Pin size={11} className="shrink-0" />
                  No pinned tokens.
                </div>
              }
            />
          ) : pinned ? (
            <PinnedLaunchTickerCard
              launch={launch}
              compact={compact}
              overlayActive={overlay}
              onToggleOverlay={() => setOverlay((v) => !v)}
              onRemove={() => {
                setPinned(false);
                setOverlay(false);
              }}
            />
          ) : (
            <div className="rounded-2xl border border-ink-700 bg-black/80 backdrop-blur-md px-3 py-2.5 flex items-center gap-2 text-[11px] text-ink-400 italic">
              <Pin size={11} className="shrink-0" />
              No pinned tokens.
            </div>
          )}
        </div>

        {/* Overlay bubble — a floating ticker chip on the video,
            dismissible. Independent of the drawer's expanded state so
            it stays put while the user collapses the drawer. */}
        {overlay && pinned && (
          <VideoOverlayBubble
            launch={launch}
            onClose={() => setOverlay(false)}
            onActivate={
              onActivateItem
                ? () =>
                    onActivateItem({
                      id: `token:${launch.mint}`,
                      kind: "token",
                      label: `$${launch.ticker}`,
                      sublabel: launch.name,
                      data: launch,
                    })
                : undefined
            }
            draggable
            position={tickerOverlayPos}
            onDragMove={setTickerOverlayPos}
          />
        )}

        {/* User-pinned items overlaid via a bubble's "Overlay" action
            (live Trading View). Smart top-anchored default — overlays
            stack DOWNWARD from the top of the video:
              • Chart overlay ON  — first overlay sits LEFT of the
                pinned ticker bubble (which lives at top:10 right:10
                and is ~180px wide). Same top:10 so the two read on
                one horizontal line; right:200 clears the bubble.
              • Chart overlay OFF — first overlay sits in the top-
                right corner (right:10).
            Subsequent overlays drop by 60px per stack so they don't
            cover each other. Every bubble stays click-and-draggable
            via `useOverlayDrag` — the user can reposition any of
            them at any time; we just need a clean default. */}
        {overlaidItems.map((it, i) => {
          const topPx = 10 + i * 60;
          const rightPx = chartOverlay ? 200 : 10;
          return (
            <PinnedOverlayBubble
              key={it.id}
              item={it}
              style={{ top: topPx, right: rightPx }}
              onClose={() => removeOverlay(it.id)}
              onActivate={onActivateItem ? () => onActivateItem(it) : undefined}
              draggable
              position={overlayPositions[it.id] ?? null}
              onDragMove={(pos) =>
                setOverlayPositions((prev) => ({ ...prev, [it.id]: pos }))
              }
            />
          );
        })}

        {/* Chart overlaid on the video (DEX "Overlay Chart") — full-bleed
            across the bottom of the feed. NOT a card: the chart's own
            background is transparent so the candles float directly on the
            video, backed by a Q-card-style gradient (green radial wash +
            a bottom-heavy dark gradient, same recipe as LivePredictionCard)
            that covers the full overlay area incl. the bottom and fades
            into the video at the top. Only the ticker tag + dismiss X are
            solid chrome. */}
        {chartOverlay && (
          // z-10: sits ABOVE the video but BELOW the overlaid bubbles
          // (z-20), so the chart never covers a pinned/overlay bubble.
          // Full-bleed across the bottom — the Sigma cube floats over
          // the chart's bottom-right corner at higher z, so the chart
          // itself doesn't need a right inset.
          <div className="absolute bottom-0 inset-x-0 z-10 pointer-events-none">
            {/* Backing — for candles, a defined dark gradient + faint
                green wash so the candles + volume read against bright
                footage. For the line view we drop the green wash and
                halve the dark gradient — the line is a single thin
                stroke, so it needs much less backing to read against
                the video, and the user explicitly asked for "only the
                green line and a very subtle black shadow/gradient
                underneath" with everything else transparent. */}
            <div aria-hidden className="absolute inset-0">
              {chartOverlayType === "candles" && (
                <div
                  className="absolute inset-0"
                  style={{
                    background:
                      "radial-gradient(circle at 50% 100%, rgba(74,222,128,0.12), transparent 68%)",
                  }}
                />
              )}
              <div
                className="absolute inset-0"
                style={{
                  background:
                    chartOverlayType === "line"
                      ? "linear-gradient(to top, rgba(0,0,0,0.32) 0%, rgba(0,0,0,0.16) 50%, rgba(0,0,0,0.05) 82%, transparent 100%)"
                      : "linear-gradient(to top, rgba(0,0,0,0.6) 0%, rgba(0,0,0,0.36) 50%, rgba(0,0,0,0.12) 82%, transparent 100%)",
                }}
              />
            </div>
            {/* Dismiss X only — the ticker / 24h chip moved up
                under the LIVE pill (see LiveVideoPreview's
                pinned-token bubble above) so the chart overlay's
                top edge stays clean. Just the X dismisses the
                overlay. */}
            <div className="absolute top-1 right-3 z-20 flex items-center">
              <button
                type="button"
                onClick={() => setChartOverlay(null)}
                aria-label="Remove chart overlay"
                className="pointer-events-auto shrink-0 h-6 w-6 grid place-items-center rounded-full bg-black/40 text-white/75 hover:text-white hover:bg-black/70 transition"
              >
                <X size={12} />
              </button>
            </div>
            {/* The chart floats on top, full width. Vivid palette +
                a soft drop-shadow give the candles/volume readable edges
                over the video without needing a heavy dark backing. */}
            <div
              className="relative z-10"
              style={{ filter: "drop-shadow(0 1px 2px rgba(0,0,0,0.8))" }}
            >
              <LaunchCandleChart
                mint={(chartOverlay.data as FakeSigmaLaunch).mint}
                height={190}
                vivid
                minimal
                chartType={chartOverlayType}
                indicators={chartOverlayIndicators}
              />
            </div>
          </div>
        )}

        {/* Broadcast the drawer's expanded state to descendants
            (LiveVideoPreview reads it to hide its top-chrome chips
            while the drawer is open). */}
        <PinnedDrawerOpenContext.Provider value={expanded}>
          {children}
        </PinnedDrawerOpenContext.Provider>
      </div>

      {/* Host Info — opened from the title bar's 3-dot menu (live
          Trading View only). Mirrors the live rooms: a CENTERED overlay
          on top of everything (the modal frame's transform/contain
          scopes this fixed layer to the frame), with a click-outside
          scrim — NOT an inline box that pushes the layout. Seeded from
          the launch's creator data. */}
      {headerTitle && hostInfoOpen && (
        <div
          className="fixed inset-0 z-[120] flex items-center justify-center px-4 py-12 bg-black/70 backdrop-blur-sm overflow-y-auto"
          onClick={() => setHostInfoOpen(false)}
          role="presentation"
        >
          <div onClick={(e) => e.stopPropagation()}>
            <HostInfoPanel
              open
              onOpenChange={setHostInfoOpen}
              showTrigger={false}
              // streamId here drives saveCharity()'s PATCH /api/streams/{id},
              // not a read. Handing it a fixture id made Save fail with a
              // visible 404; handing it `undefined` made Save do nothing at
              // all (its body opens `if (!streamId) return;`). Pass the real
              // id or nothing, and gate the editor on the same condition so
              // no control renders that cannot act.
              streamId={liveStreamId ?? undefined}
              username={launch.creator}
              displayName={launch.mockHost?.displayName ?? launch.creator}
              avatarUrl={
                launch.mockHost?.avatarUrl ?? launch.imageUrl ?? undefined
              }
              referralCode={launch.mockHost?.referralCode ?? ""}
              walletAddress={
                launch.mockHost?.solWallet ?? launch.creatorWallet ?? null
              }
              ethereumAddress={launch.mockHost?.ethWallet ?? undefined}
              charityWalletAddress={
                launch.mockHost?.charityWallet ?? undefined
              }
              isVerified={launch.mockHost?.verified ?? false}
              badges={launch.mockHost?.badges}
              points={launch.mockHost?.points}
              // Host mode so the full panel renders like the other live
              // modals: the charity-wallet editor + the HOST CONTROLS
              // section (Transfer Host / Hand Off & Leave) at the bottom.
              // The charity editor is gated on a real stream id — its Save
              // PATCHes /api/streams/{id} and cannot work without one.
              isCreator={liveStreamId != null}
              isCurrentHost
              onOpenTransferHost={() => setTransferPickerMode("transfer")}
              onOpenHandOffLeave={() => setTransferPickerMode("handoff")}
            />
          </div>
        </div>
      )}

      {/* Transfer Host / Hand Off & Leave picker — opened from the Host
          Info panel's HOST CONTROLS, same component the live rooms use.
          No co-hosts exist for these token previews, so it shows the
          standard "no co-hosts" state. */}
      {headerTitle && transferPickerMode && (
        <TransferHostPicker
          mode={transferPickerMode}
          coHosts={[]}
          onClose={() => setTransferPickerMode(null)}
          onConfirm={() => setTransferPickerMode(null)}
        />
      )}
    </div>
  );
}

/** One pinned token card — same visual language as the live room's
 *  PinnedTickerCard (tinted border + glow, faint area-chart
 *  background, $TICKER + 24h % + price) plus a 3-dot actions menu in
 *  the top-right corner. Reads its data straight off the launch
 *  since the modal is single-token. */
function PinnedLaunchTickerCard({
  launch,
  overlayActive,
  onToggleOverlay,
  onRemove,
  compact = false,
}: {
  launch: FakeSigmaLaunch;
  overlayActive: boolean;
  onToggleOverlay: () => void;
  onRemove: () => void;
  /** Compact variant for the Trading View drawer — a tighter
   *  two-anchor layout (ticker + name on the left, prominent price +
   *  change on the right) instead of the stacked full-size card. */
  compact?: boolean;
}) {
  const up = launch.change24h >= 0;
  const path = useMemo(
    () => sparklineFromSeries(launch.chartSeries),
    [launch.chartSeries]
  );
  const gradId = `pinned-spark-${launch.mint}`;
  return (
    <div
      className={cn(
        "relative rounded-2xl border-2 flex flex-col items-start overflow-hidden bg-black/80 backdrop-blur-md",
        compact ? "px-3.5 py-3.5" : "p-3 gap-2",
        up ? "border-green-500/40" : "border-red-500/40"
      )}
      style={{
        boxShadow: up
          ? "0 0 14px rgba(74, 222, 128, 0.18), inset 0 0 0 1px rgba(74, 222, 128, 0.08)"
          : "0 0 14px rgba(248, 113, 113, 0.18), inset 0 0 0 1px rgba(248, 113, 113, 0.08)",
      }}
    >
      <svg
        aria-hidden
        className="absolute inset-x-0 bottom-0 h-[60%] w-full pointer-events-none"
        viewBox="0 0 100 30"
        preserveAspectRatio="none"
      >
        <defs>
          <linearGradient id={gradId} x1="0" x2="0" y1="0" y2="1">
            <stop
              offset="0%"
              stopColor={up ? "rgba(74,222,128,0.35)" : "rgba(248,113,113,0.35)"}
            />
            <stop
              offset="100%"
              stopColor={up ? "rgba(74,222,128,0)" : "rgba(248,113,113,0)"}
            />
          </linearGradient>
        </defs>
        <path d={`${path} L 100 30 L 0 30 Z`} fill={`url(#${gradId})`} />
        <path
          d={path}
          fill="none"
          stroke={up ? "rgba(74,222,128,0.75)" : "rgba(248,113,113,0.75)"}
          strokeWidth={1.2}
          strokeLinejoin="round"
          strokeLinecap="round"
          vectorEffect="non-scaling-stroke"
        />
      </svg>
      {/* 3-dot actions menu — top-right corner at full size, or a
          centered right-edge column when compact. */}
      <PinnedLaunchActionsMenu
        overlayActive={overlayActive}
        onToggleOverlay={onToggleOverlay}
        onRemove={onRemove}
        compact={compact}
      />
      {compact ? (
        // Compact layout — one clean horizontal line: big ticker on
        // the left, muted name filling the middle, then a small
        // market cap beside the big, prominent 24h % change on the
        // right (the % is the hero number people scan for). `pr-9`
        // clears the right-edge menu column.
        <div className="relative flex items-center gap-3 w-full pr-9">
          {/* Token graphic — always shown so the pinned ticker reads as
              the token at a glance (matches the Trending pinned bubbles). */}
          {launch.imageUrl ? (
            /* eslint-disable-next-line @next/next/no-img-element */
            <img
              src={launch.imageUrl}
              alt=""
              aria-hidden
              className="shrink-0 rounded-lg object-cover bg-ink-900"
              style={{ width: 34, height: 34 }}
            />
          ) : (
            <div
              className="shrink-0 grid place-items-center rounded-lg bg-ink-900 text-[18px]"
              style={{ width: 34, height: 34 }}
              aria-hidden
            >
              {launch.emoji}
            </div>
          )}
          <span className="shrink-0 text-xl font-extrabold text-white leading-none">
            ${launch.ticker}
          </span>
          <span className="flex-1 min-w-0 truncate text-[12px] text-ink-400 leading-none">
            {launch.name}
          </span>
          <div className="shrink-0 flex items-baseline gap-2">
            <span className="flex items-baseline gap-1">
              <span className="text-[11px] font-bold text-white leading-none">
                MC
              </span>
              <span className="text-xl font-extrabold text-white tabular-nums leading-none">
                ${formatCompact(launch.marketCapUsd)}
              </span>
            </span>
            <span
              className={cn(
                "text-xl font-extrabold tabular-nums leading-none",
                up ? "text-green-300" : "text-red-300"
              )}
            >
              {up ? "+" : ""}
              {launch.change24h.toFixed(2)}%
            </span>
          </div>
        </div>
      ) : (
        <>
          <div className="relative flex items-center gap-1.5 pr-8 text-[10px] text-ink-300 uppercase tracking-widest font-bold">
            <Pin size={10} className="text-ink-300" />
            Pinned ticker
          </div>
          <div className="relative flex items-end gap-2 w-full pr-8">
            <span className="text-2xl font-extrabold text-white truncate leading-none">
              ${launch.ticker}
            </span>
            <span
              className={cn(
                "text-[12px] font-extrabold tabular-nums leading-none pb-0.5",
                up ? "text-green-300" : "text-red-300"
              )}
            >
              {up ? "+" : ""}
              {launch.change24h.toFixed(2)}%
            </span>
            <span className="ml-auto text-[11px] text-ink-300 tabular-nums leading-none pb-0.5">
              ${formatLaunchPrice(launch.priceUsd)}
            </span>
          </div>
          <span className="relative text-[11px] text-ink-300 truncate w-full">
            {launch.name}
          </span>
        </>
      )}
    </div>
  );
}

/** 3-dot actions menu for a pinned launch card. Portal-anchored
 *  dropdown (escapes the drawer's clipping) matching the live room's
 *  PinnedPresaleActionsMenu — Overlay-on-video toggle + a red Remove
 *  action. */
function PinnedLaunchActionsMenu({
  overlayActive,
  onToggleOverlay,
  onRemove,
  compact = false,
}: {
  overlayActive: boolean;
  onToggleOverlay: () => void;
  onRemove: () => void;
  /** Compact (Trading View) cards are short, so the trigger moves
   *  from the top-right corner to a centered column on the right
   *  edge (vertical dots). */
  compact?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const [pos, setPos] = useState<{ top: number; right: number } | null>(null);
  function openMenu() {
    const el = triggerRef.current;
    if (el) {
      const rect = el.getBoundingClientRect();
      setPos({ top: rect.bottom + 8, right: window.innerWidth - rect.right });
    }
    setOpen(true);
  }
  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          if (open) setOpen(false);
          else openMenu();
        }}
        aria-label="Pinned token actions"
        title="Actions"
        className={cn(
          "absolute inline-flex items-center justify-center text-white/85 hover:text-white transition z-10",
          compact
            ? // Right-edge column, vertically centered.
              "top-0 bottom-0 right-0 w-8 hover:bg-white/10"
            : "top-2 right-2 h-7 w-7"
        )}
      >
        {compact ? (
          <MoreVertical size={16} />
        ) : (
          <span className="text-[18px] leading-none font-bold">⋯</span>
        )}
      </button>
      {mounted &&
        open &&
        pos &&
        createPortal(
          <>
            <div
              className="fixed inset-0 z-[209]"
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setOpen(false);
              }}
            />
            <div
              role="menu"
              aria-label="Pinned token actions"
              className="fixed z-[210] min-w-[190px] rounded-xl border-2 border-green-400/45 bg-black/90 py-1"
              style={{
                top: pos.top,
                right: pos.right,
                boxShadow:
                  "0 0 14px rgba(74, 222, 128, 0.22), 0 12px 28px rgba(0, 0, 0, 0.65)",
              }}
              onClick={(e) => e.stopPropagation()}
            >
              <button
                type="button"
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  onToggleOverlay();
                  setOpen(false);
                }}
                className="w-full text-left px-3 py-2 text-[13px] text-white hover:bg-ink-800 transition flex items-center gap-2"
              >
                {overlayActive ? "Remove from video" : "Overlay on video"}
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  onRemove();
                  setOpen(false);
                }}
                className="w-full text-left px-3 py-2 text-[13px] text-red-400 hover:bg-red-500/10 transition flex items-center gap-2"
              >
                Remove from drawer
              </button>
            </div>
          </>,
          document.body
        )}
    </>
  );
}

/** Floating ticker bubble overlaid on the video — the result of the
 *  pinned card's "Overlay on video" action. Compact, dismissible,
 *  and tinted to the 24h direction so it reads at a glance over the
 *  feed. Sits bottom-right to clear the LIVE badge (top-left), viewer
 *  chip (top-right) and creator handle (bottom-left). */
/** Max AI answer thread modal — a small, centered overlay that shows the
 *  full {question, answer} for a pinned / overlaid Max AI answer bubble.
 *  Opened by clicking such a bubble (see activateItem). Mirrors the Max
 *  identity treatment from the stage drawer (orb + two-tone "MAX AI") so
 *  it reads as the same Max. Click-outside + Esc + X all dismiss. */
function AnswerThreadModal({
  thread,
  onClose,
}: {
  thread: { id: string; question: string; answer: string };
  onClose: () => void;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div
      className="absolute inset-0 z-[330] flex items-center justify-center px-4 bg-black/70 backdrop-blur-sm"
      onClick={onClose}
      role="presentation"
    >
      <div
        className="relative w-full max-w-[420px] max-h-[80%] overflow-y-auto rounded-2xl border border-green-500/30 bg-ink-800 shadow-2xl"
        style={{
          boxShadow:
            "0 24px 60px rgba(0,0,0,0.7), 0 0 0 1px rgba(74,222,128,0.15)",
        }}
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label="Max AI answer"
      >
        {/* Header — Max identity + close. */}
        <div className="sticky top-0 flex items-center gap-2 px-4 py-3 border-b border-green-500/20 bg-black/95 backdrop-blur">
          <span
            className="inline-flex items-center justify-center shrink-0"
            aria-hidden
            style={{ filter: "brightness(1.25) saturate(2.4) contrast(1.25)" }}
          >
            <MaxOrb size={28} glow breathing />
          </span>
          <div className="flex-1 min-w-0 text-[14px] font-extrabold leading-none">
            <span className="text-white">MAX </span>
            <span
              className="text-green-300"
              style={{
                textShadow:
                  "0 0 6px rgba(74, 222, 128, 0.85), 0 0 14px rgba(74, 222, 128, 0.45)",
              }}
            >
              AI
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="shrink-0 h-7 w-7 inline-flex items-center justify-center rounded-full text-ink-300 hover:text-white hover:bg-white/10 transition"
          >
            <X size={15} />
          </button>
        </div>

        {/* Thread — the question, then Max's answer below it. */}
        <div className="px-4 py-4 space-y-3">
          {thread.question.trim() && (
            <div>
              <div className="text-[10px] uppercase tracking-widest font-extrabold text-ink-500 mb-1">
                Question
              </div>
              <div className="rounded-xl bg-white/5 border border-ink-700 px-3 py-2 text-[14px] text-ink-100 leading-snug whitespace-pre-wrap break-words">
                {thread.question}
              </div>
            </div>
          )}
          <div>
            <div className="text-[10px] uppercase tracking-widest font-extrabold text-green-300/80 mb-1">
              Max&rsquo;s answer
            </div>
            <div className="rounded-xl bg-green-500/5 border border-green-500/25 px-3 py-2 text-[14px] text-ink-100 leading-snug whitespace-pre-wrap break-words">
              {thread.answer}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function VideoOverlayBubble({
  launch,
  onClose,
  onActivate,
  draggable = false,
  position = null,
  onDragMove,
}: {
  launch: FakeSigmaLaunch;
  onClose: () => void;
  /** Clicking the chip body (not its X) routes to the DEX swap. */
  onActivate?: () => void;
  /** Host-only — enables pointer-drag repositioning. */
  draggable?: boolean;
  /** Explicit dragged position (px from the video frame's top-left), or
   *  null to keep the default bottom-right anchor. */
  position?: OverlayPos | null;
  onDragMove?: (pos: OverlayPos) => void;
}) {
  const up = launch.change24h >= 0;
  const { handlers, dragStyle, consumeClick } = useOverlayDrag({
    enabled: draggable,
    position,
    onDragMove: onDragMove ?? (() => {}),
  });
  return (
    <div
      className={cn(
        "absolute bottom-3 right-3 z-20 rounded-2xl border-2 bg-black/80 backdrop-blur-md pl-3 pr-9 py-2",
        onActivate && !draggable && "cursor-pointer",
        up ? "border-green-500/50" : "border-red-500/50"
      )}
      onClick={(e) => {
        if (consumeClick()) {
          e.preventDefault();
          return;
        }
        onActivate?.();
      }}
      role={onActivate ? "button" : undefined}
      {...handlers}
      style={{
        boxShadow: up
          ? "0 0 14px rgba(74, 222, 128, 0.22), 0 8px 22px rgba(0,0,0,0.55)"
          : "0 0 14px rgba(248, 113, 113, 0.22), 0 8px 22px rgba(0,0,0,0.55)",
        ...dragStyle,
      }}
    >
      <button
        type="button"
        data-no-drag
        onClick={(e) => {
          e.stopPropagation();
          onClose();
        }}
        aria-label="Remove overlay"
        className="absolute top-1.5 right-1.5 h-6 w-6 inline-flex items-center justify-center rounded-full text-ink-300 hover:text-white hover:bg-white/10 transition"
      >
        <X size={12} />
      </button>
      <div className="flex items-baseline gap-2">
        <span className="text-[15px] font-extrabold text-white leading-none">
          ${launch.ticker}
        </span>
        <span
          className={cn(
            "text-[12px] font-extrabold tabular-nums leading-none",
            up ? "text-green-300" : "text-red-300"
          )}
        >
          {up ? "+" : ""}
          {launch.change24h.toFixed(2)}%
        </span>
      </div>
      <div className="mt-1 text-[11px] text-ink-300 tabular-nums leading-none">
        ${formatLaunchPrice(launch.priceUsd)}
      </div>
    </div>
  );
}

/** Normalize a price series into a 0..100 × 0..30 SVG path (y
 *  inverted so higher prices sit higher). Flat fallback when the
 *  series is missing or too short to draw. */
function sparklineFromSeries(series: number[]): string {
  if (!series || series.length < 2) return "M 0 15 L 100 15";
  const min = Math.min(...series);
  const max = Math.max(...series);
  const range = max - min || 1;
  const n = series.length;
  return series
    .map((v, i) => {
      const x = (100 * i) / (n - 1);
      const y = 28 - ((v - min) / range) * 26;
      return `${i === 0 ? "M" : "L"} ${x.toFixed(1)} ${y.toFixed(1)}`;
    })
    .join(" ");
}

/** Price formatter for the pinned card — more decimals for sub-$1
 *  tokens, two for $1+. */
function formatLaunchPrice(p: number): string {
  if (p >= 1) return p.toLocaleString(undefined, { maximumFractionDigits: 2 });
  if (p >= 0.01) return p.toFixed(3);
  if (p >= 0.0001) return p.toFixed(5);
  return p.toExponential(2);
}

/* ── Layout dropdown + view modes ──────────────────────────── */

/** View modes the modal can render. Driven by the top-right
 *  layout dropdown:
 *    • trading — current default (metrics → video → ATH → chart)
 *    • video   — full-bleed live video, no other chrome
 *    • voice   — audio-space treatment (no video, Σ pulse) */
export type DetailViewMode = "trading" | "video" | "voice";

/** Single dropdown that consolidates the top-right cluster.
 *  One menu now covers:
 *    • Expand / Collapse modal width (action item)
 *    • Trading View (radio)
 *    • Full Video View (radio)
 *    • Voice Chat (radio)
 *  Same h-8 round chrome as the X close so the two top-right
 *  buttons read as a pair. Outside-click + Esc close the menu. */
function LayoutMenu({
  open,
  onToggle,
  onClose,
  widened,
  onToggleWiden,
  hasTradeView,
  showVoice,
  viewMode,
  onSetViewMode,
}: {
  open: boolean;
  onToggle: () => void;
  onClose: () => void;
  widened: boolean;
  onToggleWiden: () => void;
  /** When false, hide the Trading View option (token-less content streams). */
  hasTradeView: boolean;
  /** When false, hide Voice Chat — its roster is a fixture, so it is offered
   *  only with demo on and never over a real stream, live or recorded
   *  (voiceAllowed). */
  showVoice: boolean;
  viewMode: DetailViewMode;
  onSetViewMode: (m: DetailViewMode) => void;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);

  // Outside-click + Esc to close.
  useEffect(() => {
    if (!open) return;
    function onPointer(e: PointerEvent) {
      const t = e.target as Node;
      if (containerRef.current && !containerRef.current.contains(t)) {
        onClose();
      }
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    }
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [open, onClose]);

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        aria-label="Layout options"
        aria-haspopup="menu"
        aria-expanded={open || undefined}
        title="Layout options"
        onClick={onToggle}
        className="h-8 px-2.5 rounded-full bg-black/65 backdrop-blur border border-white/30 inline-flex items-center gap-1 text-white hover:bg-black/85 transition"
      >
        <LineChart size={13} />
        <ChevronDown
          size={12}
          className={cn("transition-transform", open && "rotate-180")}
        />
      </button>

      {open && (
        <div
          role="menu"
          aria-label="Layout options"
          className="absolute top-full right-0 mt-1.5 z-50 w-52 rounded-xl border border-ink-600 bg-ink-800 shadow-2xl py-1 animate-sigma-pop-in"
        >
          {/* Action item — Expand / Collapse modal width */}
          <button
            type="button"
            role="menuitem"
            onClick={onToggleWiden}
            className="w-full text-left px-3 py-2 text-[12px] text-white hover:bg-ink-800 inline-flex items-center gap-2 transition"
          >
            {widened ? (
              <Minimize2 size={14} className="text-ink-300" />
            ) : (
              <Maximize2 size={14} className="text-ink-300" />
            )}
            {widened ? "Collapse Modal" : "Expand Modal"}
          </button>

          {/* Divider + section label */}
          <div className="my-1 mx-3 h-px bg-ink-800" aria-hidden />
          <div className="px-3 pb-1 text-[9px] uppercase font-extrabold tracking-[0.14em] text-ink-500">
            View
          </div>

          {/* View modes, in order: Trading View · Full Video · Voice Chat.
              Trading View is hidden for token-less content streams (no chart /
              swap to trade) and Voice Chat outside demo (showVoice); the
              other modes keep the modal's permanent ActionBar + right column
              visible. */}
          {hasTradeView && (
            <LayoutMenuItem
              icon={<LineChart size={14} className="text-green-300" />}
              label="Trading View"
              active={viewMode === "trading"}
              onClick={() => onSetViewMode("trading")}
            />
          )}
          <LayoutMenuItem
            icon={<Video size={14} className="text-green-300" />}
            label="Full Video"
            active={viewMode === "video"}
            onClick={() => onSetViewMode("video")}
          />
          {showVoice && (
            <LayoutMenuItem
              icon={<Headphones size={14} className="text-green-300" />}
              label="Voice Chat"
              active={viewMode === "voice"}
              onClick={() => onSetViewMode("voice")}
            />
          )}
        </div>
      )}
    </div>
  );
}

/* ── Sigma 3D cube watermark ───────────────────────────────────
 *
 * Broadcast-room style branding overlay pinned to the bottom-right
 * of the Live Trading modal. Six absolutely-positioned faces form
 * the cube, each carrying the rounded-square `SigmaMark`. The cube
 * rotates slowly on its Y axis with a fixed X tilt so the top +
 * bottom faces peek through as it spins — gives the rotation real
 * 3D depth instead of flat coin-flip.
 *
 * Sizing
 * ------
 * Cube faces are 56px square; each face is translated 28px (half
 * the size) along the relevant axis to land on the cube wall.
 * Scene wrapper is 80px so the diagonal of the spinning cube
 * (~79px) stays inside the bounding box and never gets clipped by
 * the modal frame's `overflow-hidden`.
 *
 * Visibility
 * ----------
 * 70% opacity reads as a clear brand mark without dominating the
 * chart / video underneath. A soft green glow `drop-shadow` gives
 * the cube the same broadcast-y glow the LIVE pill carries
 * elsewhere in the modal so it feels like part of the same chrome
 * family.
 *
 * Stacking
 * --------
 * The wrapper element accepts a `className` so the parent can pin
 * z-index + position via Tailwind. Inside the wrapper everything
 * is `pointer-events: none` already (via the parent), so the cube
 * can't intercept clicks meant for whatever sits underneath. */
function SigmaCubeWatermark({
  className,
  scale = 1,
}: {
  className?: string;
  /** Multiplier applied to the cube's base size. Used by
   *  LiveVideoPreview to shrink the watermark as more stage
   *  members fill the video grid (1 person = 1.0, 2 = 0.9,
   *  3 = 0.81, 4 = 0.729). Keeps the cube proportional but
   *  out of the way as the video subdivides. */
  scale?: number;
}) {
  // Base sizing (1-person video). `scale` shrinks proportionally
  // when LiveVideoPreview splits into 2+ tiles.
  const SIZE = Math.round(38 * scale); // px — cube face dimension
  const HALF = SIZE / 2;
  const SCENE = Math.round(54 * scale); // px — scene wrapper
  // Sigma-green frame + Σ glyph, both pulled from the same
  // `#4ade80` (Tailwind green-400) palette the Super-Chat Σ button
  // uses, with the matching multi-layer glow so the cube reads as
  // part of the same brand mark family.
  const FACE_STYLE: CSSProperties = {
    position: "absolute",
    top: (SCENE - SIZE) / 2,
    left: (SCENE - SIZE) / 2,
    width: SIZE,
    height: SIZE,
    backfaceVisibility: "visible",
    filter:
      "drop-shadow(0 0 6px rgba(74, 222, 128, 0.55)) drop-shadow(0 0 12px rgba(74, 222, 128, 0.3))",
  };
  return (
    <div
      aria-hidden
      className={className}
      style={{
        width: SCENE,
        height: SCENE,
        // Perspective scales with the scene so the 3D depth feels
        // consistent across cube sizes.
        perspective: `${Math.round(600 * scale)}px`,
        opacity: 0.85,
      }}
    >
      <div
        className="animate-sigma-cube-spin"
        style={{
          position: "relative",
          width: "100%",
          height: "100%",
          transformStyle: "preserve-3d",
        }}
      >
        {/* Front */}
        <div
          style={{
            ...FACE_STYLE,
            transform: `rotateY(0deg) translateZ(${HALF}px)`,
          }}
        >
          <SigmaMark size={SIZE} stroke="#4ade80" glyphFill="#4ade80" />
        </div>
        {/* Back */}
        <div
          style={{
            ...FACE_STYLE,
            transform: `rotateY(180deg) translateZ(${HALF}px)`,
          }}
        >
          <SigmaMark size={SIZE} stroke="#4ade80" glyphFill="#4ade80" />
        </div>
        {/* Right */}
        <div
          style={{
            ...FACE_STYLE,
            transform: `rotateY(90deg) translateZ(${HALF}px)`,
          }}
        >
          <SigmaMark size={SIZE} stroke="#4ade80" glyphFill="#4ade80" />
        </div>
        {/* Left */}
        <div
          style={{
            ...FACE_STYLE,
            transform: `rotateY(-90deg) translateZ(${HALF}px)`,
          }}
        >
          <SigmaMark size={SIZE} stroke="#4ade80" glyphFill="#4ade80" />
        </div>
        {/* Top */}
        <div
          style={{
            ...FACE_STYLE,
            transform: `rotateX(90deg) translateZ(${HALF}px)`,
          }}
        >
          <SigmaMark size={SIZE} stroke="#4ade80" glyphFill="#4ade80" />
        </div>
        {/* Bottom */}
        <div
          style={{
            ...FACE_STYLE,
            transform: `rotateX(-90deg) translateZ(${HALF}px)`,
          }}
        >
          <SigmaMark size={SIZE} stroke="#4ade80" glyphFill="#4ade80" />
        </div>
      </div>
    </div>
  );
}

function LayoutMenuItem({
  icon,
  label,
  active,
  onClick,
}: {
  icon: React.ReactNode;
  label: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      role="menuitemradio"
      aria-checked={active}
      onClick={onClick}
      className={cn(
        "w-full text-left px-3 py-2 text-[12px] hover:bg-ink-800 inline-flex items-center justify-between gap-2 transition",
        active ? "text-white" : "text-ink-200"
      )}
    >
      <span className="inline-flex items-center gap-2">
        {icon}
        {label}
      </span>
      {active && <Check size={13} className="text-green-300" />}
    </button>
  );
}

/* ── Sigma Voice Chat center ───────────────────────────────────
 *
 * Self-contained voice-chat preview rendered in the modal's
 * center area when viewMode === "voice". Doesn't depend on
 * LiveKit / StreamRoom / AudioSpaceLayout — synthesizes its data
 * from the launch's `mockHost` + a small static seed so the modal
 * stays the single source of truth.
 *
 * Sections (top → bottom, all scrolling inside the center area):
 *   1. Pinned Super Chats — Sigma-green chip strip, horizontal scroll
 *   2. Pinned Posts — square cards with body + author, horizontal scroll
 *   3. Speakers — host + co-hosts + speakers as PFP tiles in a
 *      horizontal parallax scroll (the bigger you scroll the more
 *      the tiles drift)
 *   4. Audience — grid of smaller audience PFPs
 *
 * Padding-bottom reserves room for the modal's permanent ActionBar
 * so nothing sits behind it. */
function SigmaVoiceCenter({
  launch,
  isHost = true,
}: {
  launch: FakeSigmaLaunch;
  /** Whether the viewer is the room's host/creator. Drives the
   *  per-tile ⋯ menu on every co-host + speaker (only the host
   *  can mute / demote / kick stage members). Defaults to true so
   *  the design-preview surfaces all host affordances; production
   *  passes the real `isCreator` check from LaunchDetailModal. */
  isHost?: boolean;
}) {
  // ONE unified roster — host → co-hosts → speakers → listeners.
  // No separated "Speakers" / "Audience" sections; role differs
  // per-tile via the label + badge row below the avatar (per spec:
  // "audience/speakers should not be separated into different
  // stages — keep the original unified layout where differentiation
  // is done through titles and badges below the names").
  //
  // Lifted from useMemo → useState so host-side actions (mute /
  // demote co-host / remove from stage) can mutate the roster in
  // place. Re-seeds whenever the launch changes (new token = new
  // mock roster). Persists otherwise so mutations survive
  // re-renders.
  const initialRoster = useMemo(
    () => buildSigmaVoiceRoster(launch),
    [launch]
  );
  const [roster, setRoster] = useState<SigmaVoiceMember[]>(initialRoster);
  useEffect(() => {
    setRoster(initialRoster);
  }, [initialRoster]);

  const superChats = useMemo(
    () => buildSigmaVoiceSuperChats(launch.mint),
    [launch.mint]
  );
  const pinnedPosts = useMemo(
    () => buildSigmaVoicePinnedPosts(launch.mint),
    [launch.mint]
  );

  // Host-side mutation handlers. Stubs for now (no socket wired);
  // they update local roster state so the UI feels live. Wire to
  // the real moderation API when it lands.
  const handleToggleMute = useCallback((id: string) => {
    setRoster((prev) =>
      prev.map((m) =>
        m.id === id ? { ...m, micOn: !m.micOn, speaking: false } : m
      )
    );
  }, []);
  const handleDemoteCohost = useCallback((id: string) => {
    setRoster((prev) =>
      prev.map((m) =>
        m.id === id && m.role === "cohost"
          ? { ...m, role: "speaker" }
          : m
      )
    );
  }, []);
  const handleRemoveFromStage = useCallback((id: string) => {
    setRoster((prev) => prev.filter((m) => m.id !== id));
  }, []);

  return (
    // `flex-1 min-h-0` absorbs the remaining vertical space the
    // trading-view branch reserves between the metrics row and the
    // bottom spacer (which clears the persistent ActionBar). No
    // own paddingBottom — the parent's spacer already covers it.
    // `pt-2` cushions the strip away from the metrics row above.
    <div className="relative flex-1 min-h-0 overflow-y-auto px-4 pt-2 pb-2">
      {/* Pinned strip — super chats first (highest-value signal),
          then pinned posts. Each is a horizontal snap-carousel
          mirroring the production live room verbatim, including the
          Σ logo + ⋯ menu on every super-chat bubble and the ⋯ menu
          on every pinned post — same actions surface the standalone
          space carries. */}
      <div className="space-y-2 mb-3">
        {superChats.length > 0 && (
          <SigmaVoiceSuperChatsStrip items={superChats} />
        )}
        {pinnedPosts.length > 0 && (
          <SigmaVoicePinnedPostsStrip posts={pinnedPosts} />
        )}
      </div>

      {/* Unified roster — every participant in one 4-column grid.
          Order: host first, then co-hosts, then speakers, then
          listeners. Role differentiation happens in the tile
          itself (ring color + label + badges). */}
      <SigmaVoiceUnifiedGrid
        roster={roster}
        isHost={isHost}
        onToggleMute={handleToggleMute}
        onDemoteCohost={handleDemoteCohost}
        onRemoveFromStage={handleRemoveFromStage}
      />
    </div>
  );
}

/** Truncate a name to ≤5 letters + ellipsis — same rule the
 *  production `truncateHandle` applies to @handles in SpacesTile.
 *  Keeps the in-tile name short enough to fit on iPhone SE width
 *  alongside the badge row + mic glyph. */
function truncateVoiceName(name: string): string {
  if (name.length <= 5) return name;
  return `${name.slice(0, 5)}…`;
}

/** A single roster entry — every participant (host through
 *  listener) uses this shape. Role differs per-tile via the label
 *  + badge row below the avatar; visual sizing is identical so
 *  the grid reads as one unified layout, not separated stages. */
interface SigmaVoiceMember {
  id: string;
  username: string;
  displayName: string;
  avatarUrl: string | null;
  role: "host" | "cohost" | "speaker" | "listener";
  micOn?: boolean;
  /** Currently emitting audio — drives the green speaking ring
   *  overlay on stage tiles. Listeners ignore this. */
  speaking?: boolean;
  /** Has raised a hand to request to speak. Adds an amber ✋ in
   *  the tile's top-right corner. */
  raisedHand?: boolean;
  /** Affiliation badges shown directly under the role label
   *  (alpha · affiliate · delta etc). Up to ~3 read cleanly at
   *  the tile width; extras are clipped by BadgeRow's `max`. */
  badges?: UserBadge[];
}

/** Pinned super chat row — sender + amount + message. */
interface SigmaVoiceSuperChat {
  id: string;
  username: string;
  avatarUrl: string | null;
  amountUsd: number;
  message: string;
}

/** Pinned post card — author + body. Badges appear inline next to
 *  the display name, same placement the production PinnedPostCard
 *  uses. */
interface SigmaVoicePinnedPost {
  id: string;
  username: string;
  displayName: string;
  avatarUrl: string | null;
  body: string;
  createdAtRel: string;
  badges?: UserBadge[];
}

// ── Shared badge presets ──
// Mock affiliations the badge row pulls from. UserBadge is the
// same shape the production live room uses (see
// `components/org/BadgeIcon.tsx`), so the chips render with the
// exact same visual treatment in the modal.
const BADGE_ALPHA: UserBadge = {
  kind: "ORG",
  orgSlug: "alpha",
  orgName: "Alpha",
  badgeUrl: null,
};
const BADGE_AFFILIATE: UserBadge = {
  kind: "ORG",
  orgSlug: "sigma",
  orgName: "Affiliate",
  badgeUrl: null,
  goldCheck: true,
};
const BADGE_DELTA: UserBadge = {
  kind: "ORG",
  orgSlug: "delta",
  orgName: "Delta",
  badgeUrl: null,
};

/** Build the FULL roster (host + co-hosts + speakers + listeners)
 *  the unified grid renders. Host comes first, then co-hosts,
 *  then speakers, then listeners — same order the production
 *  SpacesView uses. Badges are seeded so users see a mix of
 *  alpha / affiliate / delta affiliations per the spec. */
function buildSigmaVoiceRoster(
  launch: FakeSigmaLaunch
): SigmaVoiceMember[] {
  const hostName = launch.mockHost?.displayName ?? launch.creator;
  const hostAvatar = launch.mockHost?.avatarUrl ?? launch.imageUrl ?? null;
  const hostBadges = launch.mockHost?.badges ?? [
    BADGE_AFFILIATE,
    BADGE_ALPHA,
  ];

  const stage: SigmaVoiceMember[] = [
    {
      id: "host",
      username: launch.creator,
      displayName: hostName,
      avatarUrl: hostAvatar,
      role: "host",
      micOn: true,
      speaking: true,
      badges: hostBadges,
    },
    {
      id: "cohost-1",
      username: "alphavega",
      displayName: "Alpha Vega",
      avatarUrl:
        "https://images.unsplash.com/photo-1544005313-94ddf0286df2?w=160&h=160&fit=crop&crop=faces&auto=format&q=80",
      role: "cohost",
      micOn: true,
      badges: [BADGE_ALPHA, BADGE_DELTA],
    },
    {
      id: "cohost-2",
      username: "degenpriest",
      displayName: "Degen Priest",
      avatarUrl:
        "https://images.unsplash.com/photo-1531123897727-8f129e1688ce?w=160&h=160&fit=crop&crop=faces&auto=format&q=80",
      role: "cohost",
      micOn: false,
      badges: [BADGE_AFFILIATE],
    },
    {
      id: "speaker-1",
      username: "chartwitch",
      displayName: "Chart Witch",
      avatarUrl:
        "https://images.unsplash.com/photo-1554151228-14d9def656e4?w=160&h=160&fit=crop&crop=faces&auto=format&q=80",
      role: "speaker",
      micOn: true,
      speaking: true,
      badges: [BADGE_DELTA],
    },
    {
      id: "speaker-2",
      username: "mevmoth",
      displayName: "MEV Moth",
      avatarUrl:
        "https://images.unsplash.com/photo-1500648767791-00dcc994a43e?w=160&h=160&fit=crop&crop=faces&auto=format&q=80",
      role: "speaker",
      micOn: false,
      raisedHand: true,
      badges: [BADGE_ALPHA],
    },
    {
      id: "speaker-3",
      username: "lurkerlord",
      displayName: "Lurker Lord",
      avatarUrl:
        "https://images.unsplash.com/photo-1488161628813-04466f872be2?w=160&h=160&fit=crop&crop=faces&auto=format&q=80",
      role: "speaker",
      micOn: true,
    },
  ];

  // Listener pool — deterministic per launch mint so the same
  // token always shows the same audience.
  const POOL: {
    username: string;
    displayName: string;
    avatarUrl: string;
    badges?: UserBadge[];
  }[] = [
    { username: "satoshigirl", displayName: "Satoshi Girl", avatarUrl: "https://i.pravatar.cc/120?img=12", badges: [BADGE_ALPHA] },
    { username: "wagmiwizard", displayName: "WAGMI Wizard", avatarUrl: "https://i.pravatar.cc/120?img=24" },
    { username: "ngmiking", displayName: "NGMI King", avatarUrl: "https://i.pravatar.cc/120?img=33", badges: [BADGE_DELTA] },
    { username: "diamondhans", displayName: "Diamond Hans", avatarUrl: "https://i.pravatar.cc/120?img=15", badges: [BADGE_AFFILIATE] },
    { username: "moonhonker", displayName: "Moon Honker", avatarUrl: "https://i.pravatar.cc/120?img=47" },
    { username: "candleeater", displayName: "Candle Eater", avatarUrl: "https://i.pravatar.cc/120?img=8" },
    { username: "jeetjuror", displayName: "Jeet Juror", avatarUrl: "https://i.pravatar.cc/120?img=58", badges: [BADGE_DELTA] },
    { username: "rugpacker", displayName: "Rug Packer", avatarUrl: "https://i.pravatar.cc/120?img=29" },
    { username: "ovendodger", displayName: "Oven Dodger", avatarUrl: "https://i.pravatar.cc/120?img=64" },
    { username: "alphagandalf", displayName: "Alpha Gandalf", avatarUrl: "https://i.pravatar.cc/120?img=11", badges: [BADGE_ALPHA] },
    { username: "anonape", displayName: "Anon Ape", avatarUrl: "https://i.pravatar.cc/120?img=68" },
    { username: "fudfighter", displayName: "FUD Fighter", avatarUrl: "https://i.pravatar.cc/120?img=39" },
    { username: "lowcapscout", displayName: "Lowcap Scout", avatarUrl: "https://i.pravatar.cc/120?img=51", badges: [BADGE_DELTA] },
    { username: "valuepilled", displayName: "Value Pilled", avatarUrl: "https://i.pravatar.cc/120?img=20" },
    { username: "memewizard", displayName: "Meme Wizard", avatarUrl: "https://i.pravatar.cc/120?img=4" },
    { username: "scamspotter", displayName: "Scam Spotter", avatarUrl: "https://i.pravatar.cc/120?img=57", badges: [BADGE_AFFILIATE] },
    { username: "candlerider", displayName: "Candle Rider", avatarUrl: "https://i.pravatar.cc/120?img=42" },
    { username: "delegate", displayName: "Delegate", avatarUrl: "https://i.pravatar.cc/120?img=36" },
    { username: "yieldknight", displayName: "Yield Knight", avatarUrl: "https://i.pravatar.cc/120?img=27", badges: [BADGE_ALPHA] },
    { username: "depinviking", displayName: "DePIN Viking", avatarUrl: "https://i.pravatar.cc/120?img=18" },
    { username: "boomerbot", displayName: "Boomer Bot", avatarUrl: "https://i.pravatar.cc/120?img=7" },
    { username: "freshalpha", displayName: "Fresh Alpha", avatarUrl: "https://i.pravatar.cc/120?img=49", badges: [BADGE_ALPHA, BADGE_DELTA] },
    { username: "tokenkid", displayName: "Token Kid", avatarUrl: "https://i.pravatar.cc/120?img=53" },
    { username: "memewatch", displayName: "Meme Watch", avatarUrl: "https://i.pravatar.cc/120?img=22" },
  ];
  // Deterministic rotation by mint hash.
  let h = 0;
  for (let i = 0; i < launch.mint.length; i++) {
    h = (h * 31 + launch.mint.charCodeAt(i)) | 0;
  }
  const offset = Math.abs(h) % POOL.length;
  const listeners: SigmaVoiceMember[] = POOL.map((_, i) => {
    const src = POOL[(i + offset) % POOL.length];
    return {
      id: `aud-${i}`,
      username: src.username,
      displayName: src.displayName,
      avatarUrl: src.avatarUrl,
      role: "listener",
      badges: src.badges,
    };
  });

  return [...stage, ...listeners];
}

/** Mock pinned super chats — top three by amount. */
function buildSigmaVoiceSuperChats(seed: string): SigmaVoiceSuperChat[] {
  void seed;
  return [
    {
      id: "sc-1",
      username: "candlewhale",
      avatarUrl: "https://i.pravatar.cc/120?img=61",
      amountUsd: 500,
      message: "Massive conviction here — let's ride this to ATH 💎",
    },
    {
      id: "sc-2",
      username: "alphagator",
      avatarUrl: "https://i.pravatar.cc/120?img=19",
      amountUsd: 250,
      message: "Charity ✅ Tokenomics ✅ Community ✅",
    },
    {
      id: "sc-3",
      username: "longtails",
      avatarUrl: "https://i.pravatar.cc/120?img=44",
      amountUsd: 100,
      message: "GM from Tokyo — this is the one 🚀",
    },
    {
      id: "sc-4",
      username: "bagchaser",
      avatarUrl: "https://i.pravatar.cc/120?img=31",
      amountUsd: 75,
      message: "Stop selling, look at the bonding curve",
    },
  ];
}

/** Mock pinned posts. */
function buildSigmaVoicePinnedPosts(seed: string): SigmaVoicePinnedPost[] {
  void seed;
  return [
    {
      id: "pp-1",
      username: "truthseeker",
      displayName: "TruthSeeker",
      avatarUrl:
        "https://images.unsplash.com/photo-1500648767791-00dcc994a43e?w=80&h=80&fit=crop&crop=faces&auto=format&q=80",
      body: "Welcome everyone! Today we're talking roadmap, partnerships, and the unlock schedule. Stay till the end for the surprise.",
      createdAtRel: "12m",
      badges: [BADGE_AFFILIATE, BADGE_ALPHA],
    },
    {
      id: "pp-2",
      username: "alphavega",
      displayName: "Alpha Vega",
      avatarUrl:
        "https://images.unsplash.com/photo-1544005313-94ddf0286df2?w=80&h=80&fit=crop&crop=faces&auto=format&q=80",
      body: "Quick TA recap: we just bounced from the 200d EMA on the 4h, with a confirmed RSI divergence. Next resistance is the prior high at $1.36.",
      createdAtRel: "4m",
      badges: [BADGE_ALPHA, BADGE_DELTA],
    },
  ];
}

/** Sigma-green chip strip of pinned super chats. Horizontal scroll
 *  with snap-x so each card lands cleanly when the user swipes. */
const SigmaVoiceSuperChatsStrip = memo(function SigmaVoiceSuperChatsStrip({
  items,
}: {
  items: SigmaVoiceSuperChat[];
}) {
  // Mirrors the production PinnedSuperChats / SuperChatRow recipe
  // from the live room verbatim — full-width snap-x carousel of
  // border-2 green-400 bubbles on bg-black/85 backdrop-blur-md, 42px
  // avatar with green halo, $amount + @handle header, two-line
  // message body with `min-h-[72px]` so every card in the carousel
  // is the same height regardless of body length. Σ glyph top-right
  // + ⋯ menu bottom-right are the platform's standard pinned-bubble
  // affordances — restored here so the modal preview reads identical
  // to the live room.
  return (
    <div
      className="flex gap-2 overflow-x-auto snap-x snap-mandatory"
      style={{ overscrollBehaviorX: "contain", scrollbarWidth: "none" }}
    >
      {items.map((sc) => (
        <article
          key={sc.id}
          className="shrink-0 w-full snap-start relative rounded-2xl overflow-hidden border-2 border-green-400 bg-black/85 backdrop-blur-md px-3 py-2.5 flex items-center gap-3 min-h-[72px]"
        >
          <div
            style={{
              boxShadow:
                "0 0 8px rgba(74, 222, 128, 0.7), 0 0 16px rgba(74, 222, 128, 0.4)",
            }}
            className="shrink-0"
          >
            <span
              className="inline-flex h-[42px] w-[42px] rounded-full overflow-hidden bg-ink-800 border-2 border-green-400"
              aria-hidden
            >
              {sc.avatarUrl && (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={sc.avatarUrl}
                  alt=""
                  className="h-full w-full object-cover"
                />
              )}
            </span>
          </div>
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-1 text-[12px] font-extrabold text-green-300 tabular-nums pr-7">
              ${sc.amountUsd.toFixed(2)}
              <span className="text-green-200/80 font-semibold ml-1.5 truncate">
                · @{sc.username}
              </span>
            </div>
            <div
              className="text-[12px] text-green-100 mt-0.5 leading-snug line-clamp-2 pr-7"
              style={{ minHeight: "2.5em" }}
            >
              {sc.message}
            </div>
          </div>
          {/* Σ glyph — top-right corner, decorative in the modal
              preview (no readout backend wired). Matches the live
              room's exact recipe: 20px green-tinted square with the
              brand mark, soft green halo. */}
          <span
            className="absolute top-2 right-2 h-5 w-5 rounded-md bg-transparent border border-green-400 inline-flex items-center justify-center text-green-400 font-black shrink-0 leading-none"
            style={{
              textShadow:
                "0 0 4px rgba(74, 222, 128, 0.95), 0 0 8px rgba(74, 222, 128, 0.6)",
              boxShadow:
                "0 0 6px rgba(74, 222, 128, 0.55), 0 0 12px rgba(74, 222, 128, 0.3)",
            }}
            aria-hidden
          >
            <span
              style={{
                fontSize: 12,
                lineHeight: 1,
                display: "block",
                transform: "translateY(0.5px)",
              }}
            >
              Σ
            </span>
          </span>
          {/* 3-dot menu — bottom-right corner, naked dots (same as
              production). Stubbed for the modal preview (no
              backend), but the affordance is present so the bubble
              reads complete. */}
          <button
            type="button"
            aria-label="Super chat options"
            className="absolute bottom-1 right-1 h-7 w-7 inline-flex items-center justify-center text-white/85 hover:text-white transition"
            // The live room's SuperChatActionsMenu isn't mounted in this
            // modal preview — say so rather than opening nothing (the
            // affordance stays so the card keeps its locked composition).
            onClick={(e) => {
              e.preventDefault();
              flashItemToast("Super Chat actions — open the live room");
            }}
          >
            <span className="text-[18px] leading-none font-bold">⋯</span>
          </button>
        </article>
      ))}
    </div>
  );
});

/** Mirrors the production PinnedPostCard recipe from the live room:
 *  border-2 border-ink-500 bg-black/75, "PINNED POST · tap to open"
 *  label row, 42px avatar, author + inline badges + @handle + body
 *  (3-line clamp), and a 3-dot menu in the top-right. Snap-x
 *  carousel so the strip behaves like the production audio strip. */
const SigmaVoicePinnedPostsStrip = memo(function SigmaVoicePinnedPostsStrip({
  posts,
}: {
  posts: SigmaVoicePinnedPost[];
}) {
  return (
    <div
      className="flex gap-2 overflow-x-auto snap-x snap-mandatory"
      style={{ overscrollBehaviorX: "contain", scrollbarWidth: "none" }}
    >
      {posts.map((p) => (
        <article
          key={p.id}
          className="shrink-0 w-full snap-start relative rounded-2xl overflow-hidden border-2 border-ink-500 bg-black/75 backdrop-blur-md p-3"
        >
          <div className="flex items-center gap-1.5 text-[10px] mb-1.5 text-ink-400 uppercase tracking-widest font-bold">
            <Pin size={10} className="text-ink-400" />
            Pinned post
            <span className="text-ink-600">·</span>
            <span className="text-ink-400 normal-case tracking-normal font-semibold">
              tap to open
            </span>
          </div>
          <div className="flex items-start gap-2.5 pr-6">
            <span
              className="inline-flex h-[42px] w-[42px] rounded-full overflow-hidden bg-ink-800 border-2 border-ink-500 shrink-0"
              aria-hidden
            >
              {p.avatarUrl && (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={p.avatarUrl}
                  alt=""
                  className="h-full w-full object-cover"
                />
              )}
            </span>
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-1 text-[12px] mb-0.5">
                <span className="font-bold text-white truncate">
                  {p.displayName}
                </span>
                {p.badges && p.badges.length > 0 && (
                  <span className="inline-flex items-center">
                    <BadgeRow badges={p.badges} size={12} max={2} />
                  </span>
                )}
                <span className="text-ink-500 ml-0.5 truncate">
                  @{p.username}
                </span>
                <span className="text-ink-500">·</span>
                <span className="text-ink-500 shrink-0">{p.createdAtRel}</span>
              </div>
              <p className="text-[12.5px] text-ink-100 leading-snug line-clamp-3 whitespace-pre-wrap">
                {p.body}
              </p>
            </div>
          </div>
          {/* 3-dot menu — top-right corner, naked dots. Stubbed in
              the modal preview but the affordance is present so the
              card reads complete. */}
          <button
            type="button"
            aria-label="Pinned post options"
            className="absolute top-2 right-2 h-7 w-7 inline-flex items-center justify-center text-white/85 hover:text-white transition z-10"
            // Same as the super-chat strip above: the room's pinned-post
            // menu isn't mounted here, so the button says so instead of
            // being an inert affordance.
            onClick={(e) => {
              e.preventDefault();
              flashItemToast("Pinned post actions — open the live room");
            }}
          >
            <span className="text-[18px] leading-none font-bold">⋯</span>
          </button>
        </article>
      ))}
    </div>
  );
});

/** ONE unified 4-column grid for the entire roster — host,
 *  co-hosts, speakers, and listeners all together. No separate
 *  sections. Mirrors the production SpacesView's single 4-col
 *  grid so the modal reads identical to the live room.
 *  Differentiation comes from the per-tile name + role label +
 *  badge row underneath the avatar (see SigmaVoiceMemberTile).
 *  `gap-x-3 gap-y-4` matches the production SpacesView spacing
 *  verbatim. */
const SigmaVoiceUnifiedGrid = memo(function SigmaVoiceUnifiedGrid({
  roster,
  isHost,
  onToggleMute,
  onDemoteCohost,
  onRemoveFromStage,
}: {
  roster: SigmaVoiceMember[];
  /** When true, every co-host + speaker tile renders a ⋯ menu in
   *  its top-right corner with Mute / Remove from Co-Host /
   *  Remove from Stage actions. False hides the menu — listeners
   *  + audience never see it regardless. */
  isHost: boolean;
  onToggleMute: (id: string) => void;
  onDemoteCohost: (id: string) => void;
  onRemoveFromStage: (id: string) => void;
}) {
  return (
    <div className="grid grid-cols-4 gap-x-3 gap-y-4">
      {roster.map((m) => (
        <SigmaVoiceMemberTile
          key={m.id}
          member={m}
          isHost={isHost}
          onToggleMute={onToggleMute}
          onDemoteCohost={onDemoteCohost}
          onRemoveFromStage={onRemoveFromStage}
        />
      ))}
    </div>
  );
});

/** Per-member tile — square `aspect-square rounded-xl` with full-
 *  bleed avatar, role-aware ring + glow, mic / raised-hand
 *  indicators on the avatar, and a three-line text block underneath:
 *      [displayName]
 *      [role label] [mic glyph]
 *      [badge row — alpha · affiliate · delta]
 *  Tile shape + size is IDENTICAL across host / co-host / speaker /
 *  listener so the grid reads as one unified roster, not separated
 *  stages — exactly what the spec demands. */
const SigmaVoiceMemberTile = memo(function SigmaVoiceMemberTile({
  member,
  isHost: viewerIsHost,
  onToggleMute,
  onDemoteCohost,
  onRemoveFromStage,
}: {
  member: SigmaVoiceMember;
  /** Viewer-side "is this the room's host" flag. Drives the ⋯
   *  menu's visibility — only the host sees the moderation
   *  affordance on co-hosts + speakers. */
  isHost: boolean;
  onToggleMute: (id: string) => void;
  onDemoteCohost: (id: string) => void;
  onRemoveFromStage: (id: string) => void;
}) {
  const isHostTile = member.role === "host";
  const isCoHostTile = member.role === "cohost";
  const isSpeakerTile = member.role === "speaker";
  const isStage = isHostTile || isCoHostTile || isSpeakerTile;
  const roleLabel = isHostTile
    ? "Host"
    : isCoHostTile
      ? "Co-host"
      : isSpeakerTile
        ? "Speaker"
        : "Listener";
  const hasBadges = (member.badges?.length ?? 0) > 0;
  // Host moderation surface: only the room's host can mute,
  // demote co-hosts, or remove stage members. Never shown on the
  // host's own tile or on listeners.
  const canModerate =
    viewerIsHost && (isCoHostTile || isSpeakerTile);
  return (
    <div
      className="flex flex-col items-center gap-2 select-none relative min-w-0"
      title={`@${member.username}`}
    >
      <div
        className={cn(
          "relative w-full aspect-square rounded-xl overflow-hidden bg-ink-900",
          member.raisedHand
            ? "ring-1 ring-amber-300/70"
            : isStage
              ? "ring-2 ring-green-500/70"
              : "ring-1 ring-white/15"
        )}
        style={
          member.raisedHand
            ? { boxShadow: "0 0 6px rgba(252, 211, 77, 0.45)" }
            : isStage
              ? {
                  boxShadow:
                    "0 0 8px rgba(74, 222, 128, 0.45), 0 0 16px rgba(74, 222, 128, 0.22)",
                }
              : undefined
        }
      >
        {member.avatarUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={member.avatarUrl}
            alt=""
            loading="lazy"
            decoding="async"
            className="absolute inset-0 h-full w-full object-cover"
          />
        ) : (
          <div className="absolute inset-0 flex items-center justify-center bg-ink-700 text-white font-bold text-xl">
            {member.username.slice(0, 1).toUpperCase()}
          </div>
        )}
        {/* Raised hand — top-right corner of the tile (matches
            production SpacesTile). Suppressed when the host menu
            would sit in the same corner so the two don't collide. */}
        {member.raisedHand && !canModerate && (
          <div
            className="absolute top-1 right-1 leading-none pointer-events-none"
            style={{
              fontSize: 22,
              filter: "drop-shadow(0 1px 2px rgba(0,0,0,0.55))",
            }}
            aria-label="Hand raised"
          >
            ✋
          </div>
        )}
        {/* Speaking pulse — inset green halo for active speakers. */}
        {member.speaking && (
          <span
            className="pointer-events-none absolute inset-0 rounded-xl"
            style={{
              boxShadow: "inset 0 0 0 2px rgba(74, 222, 128, 0.55)",
            }}
            aria-hidden
          />
        )}
        {/* Host-only ⋯ menu — top-right corner of the tile. Only
            renders on co-hosts + speakers (never on host's own
            tile or on listeners). */}
        {canModerate && (
          <SigmaVoiceTileMenu
            member={member}
            isCoHost={isCoHostTile}
            onToggleMute={onToggleMute}
            onDemoteCohost={onDemoteCohost}
            onRemoveFromStage={onRemoveFromStage}
          />
        )}
      </div>
      {/* Two-line text block — same recipe as the production
          SpacesTile: name + badges share the FIRST line (same eye
          line); role label + mic glyph drop to the second line.
          Name truncates to 5 letters per spec; badges render
          inline AFTER the name at the production size (14px) so
          the gold check + delta glyphs are the same weight they
          have everywhere else in the app. */}
      <div className="min-w-0 w-full text-center leading-tight">
        <div className="flex items-center justify-center gap-1 w-full">
          <span className="text-[12px] font-extrabold text-white truncate min-w-0 leading-tight">
            {truncateVoiceName(member.displayName)}
          </span>
          {hasBadges && (
            <span className="shrink-0 inline-flex items-center">
              <BadgeRow badges={member.badges!} size={14} max={2} />
            </span>
          )}
        </div>
        <div className="flex items-center justify-center gap-1 mt-1">
          {isStage && member.micOn && (
            <Mic
              size={10}
              className="shrink-0 text-green-400"
              style={{
                filter: "drop-shadow(0 0 2px rgba(74, 222, 128, 0.6))",
              }}
              aria-label="Mic on"
            />
          )}
          <span
            className={cn(
              "text-[10px] font-extrabold uppercase tracking-widest leading-none",
              isStage ? "text-green-400" : "text-white"
            )}
            style={
              isStage
                ? {
                    textShadow:
                      "0 0 4px rgba(74, 222, 128, 0.7), 0 0 8px rgba(74, 222, 128, 0.35)",
                  }
                : undefined
            }
          >
            {roleLabel}
          </span>
        </div>
      </div>
    </div>
  );
});

/** Host-only moderation menu rendered in the top-right corner of
 *  every co-host + speaker tile. Three actions:
 *    • Mute — toggle the member's `micOn` flag
 *    • Remove from Co-Host — demote a co-host down to speaker
 *      (hidden when the target is already a speaker)
 *    • Remove from Stage — remove the member from the roster
 *      entirely (kick from the space)
 *  Self-managed open state + outside-click / Esc to close. Click
 *  events stop-propagate so the parent tile doesn't react. */
function SigmaVoiceTileMenu({
  member,
  isCoHost,
  onToggleMute,
  onDemoteCohost,
  onRemoveFromStage,
}: {
  member: SigmaVoiceMember;
  /** Whether the target is currently a co-host. When false the
   *  "Remove from Co-Host" item is skipped (nothing to demote). */
  isCoHost: boolean;
  onToggleMute: (id: string) => void;
  onDemoteCohost: (id: string) => void;
  onRemoveFromStage: (id: string) => void;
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
      if (e.key === "Escape") {
        // Capture phase + stopImmediatePropagation: the modal's own
        // document-level Escape closes the WHOLE modal — one press must
        // dismiss just this dropdown, not both layers.
        e.stopImmediatePropagation();
        setOpen(false);
      }
    }
    document.addEventListener("pointerdown", onDocPointer);
    document.addEventListener("keydown", onKey, { capture: true });
    return () => {
      document.removeEventListener("pointerdown", onDocPointer);
      document.removeEventListener("keydown", onKey, { capture: true });
    };
  }, [open]);

  return (
    <div
      ref={ref}
      className="absolute top-1 right-1 z-30"
      onPointerDown={(e) => e.stopPropagation()}
    >
      <button
        type="button"
        aria-label={`Moderate @${member.username}`}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={(e) => {
          e.stopPropagation();
          setOpen((v) => !v);
        }}
        className={cn(
          "h-6 w-6 rounded-full inline-flex items-center justify-center bg-black/65 backdrop-blur-md border border-white/15 text-white/90 hover:bg-black/85 hover:text-white transition",
          open && "bg-black/85 text-white"
        )}
        title="Host controls"
      >
        <MoreVertical size={12} />
      </button>
      {open && (
        <div
          role="menu"
          aria-label={`Host controls for @${member.username}`}
          className="absolute right-0 top-full mt-1 z-40 min-w-[180px] rounded-xl border border-ink-700 bg-black/95 backdrop-blur-md shadow-xl shadow-black/60 py-1"
        >
          <button
            type="button"
            role="menuitem"
            onClick={(e) => {
              e.stopPropagation();
              onToggleMute(member.id);
              setOpen(false);
            }}
            className="w-full text-left px-3 py-2 text-[11px] text-ink-100 hover:bg-ink-800 transition"
          >
            {member.micOn ? "Mute" : "Unmute"}
          </button>
          {isCoHost && (
            <button
              type="button"
              role="menuitem"
              onClick={(e) => {
                e.stopPropagation();
                onDemoteCohost(member.id);
                setOpen(false);
              }}
              className="w-full text-left px-3 py-2 text-[11px] text-ink-100 hover:bg-ink-800 transition"
            >
              Remove from Co-Host
            </button>
          )}
          <button
            type="button"
            role="menuitem"
            onClick={(e) => {
              e.stopPropagation();
              onRemoveFromStage(member.id);
              setOpen(false);
            }}
            className="w-full text-left px-3 py-2 text-[11px] text-rose-300 hover:bg-rose-500/10 hover:text-rose-200 transition"
          >
            Remove from Stage
          </button>
        </div>
      )}
    </div>
  );
}

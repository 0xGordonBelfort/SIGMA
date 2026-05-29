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
  useCallback,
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
import { useSigma } from "@/lib/solana/useSigma";
import type { ChartRange } from "@/lib/launchpad/useTokenChart";
import { EmbeddedLiveExperience } from "@/components/stream/EmbeddedLiveExperience";
import {
  ActionBar,
  ACTION_BAR_PX,
  ACTION_BAR_BOTTOM_INSET_PX,
  ACTION_REACTION_EMOJIS,
  FixedTitleRowMenu,
  TransferHostPicker,
  PresalePanel,
  ClipRecordingIndicator,
  CLIP_RECORDING_STUB_URL,
  RequestsPanel,
  type SpeakRequest,
  type StageRole,
} from "@/components/stream/MobileLiveLayout";
import { MaxStageChatDrawer } from "@/components/max/MaxStageChatDrawer";
import { MaxOrb } from "@/components/max/MaxOrb";
import { DexTokenList } from "./DexTokenList";
import { BondingCurveBar, TokenBondingMetrics } from "./BondingCurveBar";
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
import { ModalRightColumn } from "./ModalRightColumn";
import {
  TradingDataPanel,
  DataViewDropdown,
  RecentTradesBody,
} from "./TradingDataPanel";
import { HoldersList } from "./HoldersList";
import { TrendingTokensList } from "./TokenChatHoldersPanel";
import { VerifiedCheck } from "@/components/verification/VerifiedCheck";
import { PinnedItemsProvider, type PinnedItem } from "./pinnedItems";
import { OverlayItemsProvider, useOverlayItems } from "./overlayItems";
import { useOverlayDrag, type OverlayPos } from "./useOverlayDrag";
import {
  PinnedItemsBar,
  PinnedOverlayBubble,
  PinnedTokenCard,
} from "./PinnedItemsBar";
import type { FakeSigmaLaunch } from "./fakeLaunches";

// Clip editor — same lazy-loaded modal the live room uses (large
// module, only fetched when the user actually opens the clip flow).
const CreateClipModal = lazy(() =>
  import("@/components/post/CreateClipModal").then((m) => ({
    default: m.CreateClipModal,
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
}

export function LaunchDetailModal({
  open,
  onClose,
  launch,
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
  useEffect(() => {
    if (!open) setWidened(false);
  }, [open]);

  // View-mode state — drives which body layout renders inside
  // the modal via simple conditional rendering.
  //   • "trading" — token chart + video preview + ATH bar
  //   • "video"   — full-bleed video, modal chrome hidden
  //   • "voice"   — REAL live room embedded inline w/ AUDIO view
  //   • "studio"  — REAL live room embedded inline w/ STAGE view
  // Voice/Studio mount EmbeddedLiveExperience, which renders the
  // same StreamRoom stack as the standalone /streams/[id] route.
  const [viewMode, setViewMode] = useState<DetailViewMode>("trading");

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

  // Containing-block ref for PortalRootProvider so the embedded live
  // room's portaled overlays (chat drawer, host info modal, profile
  // sheet) mount inside this modal frame instead of escaping to
  // document.body — same pattern LiveStreamShell uses on /streams/[id].
  const liveFrameRef = useRef<HTMLDivElement>(null);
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
  useEffect(() => {
    if (!open) setSuperChatOpen(false);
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
  const [hearts, setHearts] = useState(() => seedHearts(launch?.mint ?? ""));
  const [diamonds, setDiamonds] = useState(() =>
    seedDiamonds(launch?.mint ?? "")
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
    const h = seedHearts(launchMint);
    setHearts(h);
    heartsRef.current = h;
    setDiamonds(seedDiamonds(launchMint));
    setFlyingHearts([]);
    flyingHeartCountRef.current = 0;
    pendingHeartMergeRef.current = 0;
    lastHeartSpawnAtRef.current = 0;
    setFlyingDiamonds([]);
    setFloatingRewards([]);
  }, [launchMint]);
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
  const [joinRequests, setJoinRequests] = useState<SpeakRequest[]>(() =>
    seedJoinRequests(launch?.mint ?? "")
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
  // swaps to a different token.
  useEffect(() => {
    setJoinRequests(seedJoinRequests(launchMint));
    setStageGuests([]);
    setRequestsModalOpen(false);
    stageGuestDiamondsRef.current = {};
  }, [launchMint]);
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
      .catch(() => {});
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
  // Active indicator overlays — Volume + RSI + 9/21/50/200 EMA.
  // Same lift-for-sync rationale as liveChartType: toggling one in
  // the Chart Tools dropdown draws it on both the in-modal chart
  // and the video-overlay chart together. Volume defaults ON so
  // the candle histogram still appears like it always has.
  const [liveIndicators, setLiveIndicators] = useState<ChartIndicators>({
    volume: true,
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

  // Reset view mode each time the modal opens. Always defaults
  // to "trading" — that's the canonical entry view when the
  // modal is launched from a token cue card (the only entry
  // point today). A future timeline/Live-tab entry point can
  // pass a different initial mode via props; for now the
  // token-card path is the only caller and Trading View is
  // always the right first read.
  useEffect(() => {
    if (!open) return;
    setViewMode("trading");
  }, [open]);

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
      <div className="relative flex items-stretch justify-center gap-3 max-w-full">

      {/* Frame — matches the live audio space modal envelope:
          520px wide × 920px tall phone-shape. Keeps the
          expanded token view visually consistent with the
          DesktopLiveRoomModal so every primary modal in the
          app reads as one system. */}
      <div
        ref={modalFrameRef}
        className="relative shrink-0 rounded-3xl border border-ink-600 bg-black overflow-hidden flex flex-col"
        style={{
          // Explicit width so the flex parent can't squeeze it.
          // Default 520px matches the live audio-space modal
          // envelope (DesktopLiveRoomModal). When `widened` is
          // toggled on via the top-right arrow button the width
          // grows by ~30% (520 → 676) — width-only, height stays
          // pinned to the companion's 920px. width transition
          // smooths the expand/collapse so internal content
          // (chart, video, ATH bar, etc.) reflows in step.
          width: widened ? 676 : 520,
          height: "min(920px, 96vh)",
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
        {/* Top-right controls — single layout dropdown on the
            LEFT, X close on the RIGHT. The dropdown consolidates
            what used to be three separate buttons (Studio video,
            expand-width arrow, view toggles) into one labeled
            menu with: Expand/Collapse Modal as an action item +
            a radio-style view-mode group (Trading / Full Video /
            Voice Chat). Two clean affordances replace four. */}
        <div className="absolute top-3 right-3 z-[140] flex items-center gap-2">
          {/* Engagement counters — hearts + diamonds, to the LEFT of the
              layout dropdown. Trading / Full Video only (the views with
              the modal's own video + bonding bar); Voice/Studio embed the
              real live room, which carries its own engagement chrome. */}
          {(viewMode === "trading" || viewMode === "video") && (
            <EngagementCounters
              hearts={hearts}
              diamonds={diamonds}
              onTapHeart={tapHeart}
              heartRef={heartCounterRef}
              diamondRef={diamondCounterRef}
            />
          )}
          <LayoutMenu
            open={layoutMenuOpen}
            onToggle={() => setLayoutMenuOpen((v) => !v)}
            onClose={() => setLayoutMenuOpen(false)}
            widened={widened}
            onToggleWiden={() => {
              setWidened((v) => !v);
              setLayoutMenuOpen(false);
            }}
            viewMode={viewMode}
            onSetViewMode={(m) => {
              setViewMode(m);
              setLayoutMenuOpen(false);
            }}
          />
          <button
            type="button"
            aria-label="Close launch detail"
            onClick={onClose}
            className="h-8 w-8 rounded-full bg-black/65 backdrop-blur border border-white/30 inline-flex items-center justify-center text-white hover:bg-black/85 transition"
          >
            <X size={14} />
          </button>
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

        {/* Main content stack — four view modes via simple
            conditional rendering. Right column (chat + swap)
            stays mounted across every mode.
              • TRADING — metric strip · video · ATH bar · chart
              • FULL VIDEO — live video fills the body
              • VOICE CHAT — the REAL live room embedded inline
                (StreamRoom → LiveKit), AUDIO view
              • LIVE STUDIO — the REAL live room embedded inline,
                STAGE view */}
        {viewMode === "studio" || viewMode === "voice" ? (
          // The REAL live room — the exact StreamRoom →
          // AudioSpaceLayout → MobileLiveLayout stack the
          // /streams/[id] route renders, so the in-modal Voice Chat /
          // Live Studio is 1:1 with the standalone experience (title
          // menu, host info, three-dot menu, chat, pinned strip — all
          // identical). The contained frame + PortalRootProvider below
          // stand in for LiveStreamShell so the room's portaled
          // overlays mount inside this modal. streamId resolves to the
          // launch's activeStreamId (or a derived sigma-live-<mint> id
          // the loader upserts a Stream row for); pinToken seeds the
          // launch as the room's overlay/pinned ticker; mode picks
          // AUDIO (Voice Chat) vs STAGE (Live Studio).
          <div
            ref={liveFrameRef}
            className="relative flex-1 min-h-0 bg-black overflow-hidden"
            style={{
              transform: "translateZ(0)",
              contain: "layout style paint",
              isolation: "isolate",
            }}
          >
            <PortalRootProvider rootRef={liveFrameRef}>
              <EmbeddedLiveExperience
                streamId={
                  launch.activeStreamId ?? `sigma-live-${launch.mint}`
                }
                pinToken={launch.mint}
                mode={viewMode === "voice" ? "audio" : "video"}
              />
            </PortalRootProvider>
          </div>
        ) : viewMode === "video" ? (
          <div
            className="flex-1 min-h-0 px-4 pt-2 flex flex-col"
            style={{
              // Reserve room for the persistent bottom ActionBar so
              // the video doesn't sit behind it.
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
            {!launch.isLive && pinnedItems.length > 0 && (
              <div className="shrink-0 px-4 pt-2">
                <PinnedItemsBar />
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
            {/* Media area — LIVE only. While the creator is
                broadcasting, the video preview (+ pinned-token
                drawer) sits at the top of the content. When the
                creator is NOT live the main chart takes this spot
                instead (see the not-live branch below). */}
            {!isPresale && launch.isLive && (
              <div className="shrink-0 px-4 pt-2 pb-1">
                {/* Pinned-token drawer — header bar sits as its own
                    row above the video preview; opening floats the
                    card over the top of the preview. `compact` halves
                    the card height since the Trading View preview is
                    short. */}
                <PinnedTokenDrawer
                  launch={launch}
                  compact
                  headerTitle={launch.name}
                  onMilestoneAward={awardDiamonds}
                  onActivateItem={activateItem}
                  pendingRequestsCount={joinRequests.length}
                  onOpenRequests={() => setRequestsModalOpen(true)}
                >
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
                  />
                </PinnedTokenDrawer>
              </div>
            )}
            {/* ATH bar — header eyeline. Non-live (and presale) keep
                the full-width bar untouched; the LIVE trading view
                shortens it to ~70% and parks the chart-timeframe
                selector + a second (placeholder) dropdown on the same
                line to the right. */}
            {!isPresale && (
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
                            ? "bg-green-500 border-green-400 text-black shadow-[0_0_10px_rgba(74,222,128,0.5)]"
                            : "bg-ink-950 border-ink-700 text-green-200 hover:border-green-400/50"
                        )}
                        style={
                          liveChartOverlayActive
                            ? undefined
                            : { textShadow: "0 0 5px rgba(74,222,128,0.45)" }
                        }
                      >
                        <Plus
                          size={16}
                          className={cn(
                            "transition-transform",
                            liveChartOverlayActive && "rotate-45"
                          )}
                        />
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

            {!isPresale && !launch.isLive ? (
              // ── NOT LIVE ──
              // Main chart is pushed to the top of the content (where
              // the video sits when live), rendered large; a scrollable
              // Recent Trades box fills the space below it (where the
              // chart sits when live).
              <>
                <div className="shrink-0 px-4 pt-1 pb-2">
                  <LaunchCandleChart
                    mint={launch.mint}
                    height={300}
                    range={tradingChartRange}
                    onRangeChange={setTradingChartRange}
                  />
                </div>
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
              </>
            ) : !isPresale && launch.isLive ? (
              // ── LIVE ──
              // The second ATH-line dropdown picks the main-area view:
              // the chart (default; timeframe dropdown drives its range)
              // or one of the data panels (Recent Trades / Holders /
              // Callouts) in the same container chrome as the non-live
              // data panel.
              liveDataView === "chart" ? (
                <div className="shrink-0 px-4 pt-1 pb-2">
                  <LaunchCandleChart
                    mint={launch.mint}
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
                  <div className="h-full flex flex-col rounded-2xl border border-ink-700 bg-ink-900/50 overflow-hidden">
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
              <div className="shrink-0 px-4 pt-1 pb-2">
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
            uses, pinned to the very bottom of the modal frame in the
            Trading + Full Video views so the bar is present in all
            four views. Voice Chat / Live Studio render their own
            fully-wired ActionBar from the embedded live room, so we
            don't double it there. The Σ Super Chat button opens the
            real composer for this token; the live-only side buttons
            have no session to act on in these two non-live views. */}
        {(viewMode === "trading" || viewMode === "video") && (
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
              micOn={false}
              toggleMic={() => {}}
              myRequestPending={liveRequestPending}
              toggleSpeakRequest={() => setLiveRequestPending((v) => !v)}
              viewMode={launch.liveMode === "audio" ? "AUDIO" : "STAGE"}
              onOpenChat={() => setChatOpen(true)}
              onOpenSuperChat={() => setSuperChatOpen(true)}
              onOpenCreateClip={() => setClipPhase("recording")}
              onOpenPresale={() => setPresaleOpen(true)}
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
            {superChatOpen && (
              <SuperChatComposer
                streamId={
                  launch.activeStreamId ?? `sigma-live-${launch.mint}`
                }
                hostUsername={launch.creator}
                hostWalletAddress={launch.creatorWallet ?? null}
                onClose={() => setSuperChatOpen(false)}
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
                streamId={launch.activeStreamId ?? `sigma-live-${launch.mint}`}
                currentUser={currentUser}
                // Render the signed-in user's own messages with their avatar
                // (carried on currentUser.avatarUrl) + a mock gold check + Δ.
                selfBadge
                // Host-side request-to-join flow: the next pending request
                // shows as a compact bubble at the top of the chat (Accept
                // → Speaker / Co-host, or Decline). Forced host mode (like
                // the title-bar menu + Host Info panel in this view) so the
                // request affordances render in the preview regardless of
                // the wallet-level creator check. (Inviting audience members
                // to the stage happens from the Live Chat, not here — stage-
                // chat members are already speakers / co-hosts.)
                isHost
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
                />
              </Suspense>
            )}
            {/* Presale + Predictions panel — chart-icon button on the
                far right of the action bar. Same component the live room
                opens. */}
            {presaleOpen && (
              <PresalePanel
                onClose={() => setPresaleOpen(false)}
                isHost={isCreator}
                viewMode={launch.liveMode === "audio" ? "AUDIO" : "STAGE"}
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
    ath > 0 ? Math.min(100, Math.max(0, (launch.priceUsd / ath) * 100)) : 0;
  const athMcap = launch.priceUsd > 0
    ? launch.marketCapUsd * (ath / launch.priceUsd)
    : launch.marketCapUsd;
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
            ${formatCompact(athMcap)}
          </span>
          <span className="text-[10px] uppercase font-extrabold tracking-wider text-ink-500">
            ATH
          </span>
        </div>
        <div className="mt-1.5 w-[140px] h-1.5 rounded-full bg-ink-800 overflow-hidden border border-ink-700/80">
          <div
            className="h-full rounded-full transition-all duration-500"
            style={{
              width: `${athPct}%`,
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
            {raised.toFixed(0)}
          </span>
          <span className="text-[11px] uppercase font-extrabold tracking-wider text-blue-300">
            SOL raised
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

/** Circular progress ring for the Presale modal header.
 *  • 100×100 SVG with an ink-800 background track and a blue
 *    progress arc that sweeps clockwise from the top.
 *  • Center holds the big WHITE percentage (text-[22px]) with a
 *    blue glow text-shadow so it pops against the dark modal
 *    chrome while still tracking the presale color story.
 *  • A small "of N SOL" caption sits directly below the ring
 *    so the absolute target stays legible at a glance. */
function PresaleProgressRing({ pct, target }: { pct: number; target: number }) {
  // Sized 88 (was 100, ~12% smaller) per the right-column
  // density rebalance — the center percentage also reads in
  // white now (was blue) so the number pops against the dark
  // modal chrome more clearly.
  const size = 88;
  const strokeWidth = 8;
  const r = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * r;
  const dashOffset = circumference * (1 - pct / 100);
  return (
    <div className="shrink-0 flex flex-col items-center gap-1">
      <div
        className="relative"
        style={{ width: size, height: size }}
        aria-label={`Presale curve ${pct.toFixed(0)}% filled`}
      >
        <svg
          viewBox={`0 0 ${size} ${size}`}
          className="absolute inset-0 -rotate-90"
        >
          {/* Track */}
          <circle
            cx={size / 2}
            cy={size / 2}
            r={r}
            fill="none"
            stroke="rgb(26,26,32)"
            strokeWidth={strokeWidth}
          />
          {/* Progress arc */}
          <circle
            cx={size / 2}
            cy={size / 2}
            r={r}
            fill="none"
            stroke="rgb(59,130,246)"
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={dashOffset}
            style={{
              transition: "stroke-dashoffset 500ms ease-out",
              filter: "drop-shadow(0 0 8px rgba(59,130,246,0.55))",
            }}
          />
        </svg>
        <div className="absolute inset-0 flex items-center justify-center">
          <span
            className="text-[22px] font-extrabold tabular-nums text-white leading-none"
            style={{ textShadow: "0 0 12px rgba(59,130,246,0.7)" }}
          >
            {pct.toFixed(0)}%
          </span>
        </div>
      </div>
      <span className="text-[9px] uppercase font-extrabold tracking-wider text-ink-500 tabular-nums">
        of {target} SOL
      </span>
    </div>
  );
}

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
  if (isPresale) {
    const raised = launch.raisedSol ?? 0;
    const target = launch.graduationSol;
    const pct = Math.min(100, Math.max(0, (raised / target) * 100));
    return (
      <>
        <span className="text-[11px] font-extrabold tabular-nums text-white">
          {raised.toFixed(0)}/{target} SOL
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
    <div className="flex items-center justify-between gap-3 px-3 py-2 rounded-xl bg-ink-950/60 border border-ink-700">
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
    ath > 0 ? Math.min(100, Math.max(0, (launch.priceUsd / ath) * 100)) : 0;
  const athMcap =
    launch.priceUsd > 0
      ? launch.marketCapUsd * (ath / launch.priceUsd)
      : launch.marketCapUsd;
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
          ${formatCompact(athMcap)}
        </span>
        <span
          className="text-[13px] font-extrabold tabular-nums text-green-300"
          style={{ textShadow: "0 0 6px rgba(74,222,128,0.55)" }}
        >
          {athPct.toFixed(0)}%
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
    ath > 0 ? Math.min(100, Math.max(0, (launch.priceUsd / ath) * 100)) : 0;
  const athMcap =
    launch.priceUsd > 0
      ? launch.marketCapUsd * (ath / launch.priceUsd)
      : launch.marketCapUsd;
  return (
    <div className="flex items-center gap-3 px-3 py-2 rounded-xl bg-ink-950/60 border border-ink-700">
      <span className="text-[11px] uppercase font-extrabold tracking-[0.12em] text-ink-400 shrink-0">
        ATH
      </span>
      <span
        className="text-[15px] font-extrabold tabular-nums text-white shrink-0 leading-none"
        style={{ textShadow: "0 0 8px rgba(74,222,128,0.35)" }}
      >
        ${formatCompact(athMcap)}
      </span>
      <div className="flex-1 h-2 rounded-full bg-ink-800 overflow-hidden border border-ink-700/80">
        <div
          className="h-full rounded-full transition-all duration-500"
          style={{
            width: `${athPct}%`,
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
        {athPct.toFixed(0)}%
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
                {raised.toFixed(0)}
              </span>
              <span className="text-[10px] uppercase font-extrabold tracking-wider text-blue-300">
                SOL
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



function resolveAth(launch: FakeSigmaLaunch): number {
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
              "inline-flex items-center justify-center px-[2px] rounded-[3px] font-black leading-none text-black",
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
}: {
  imageUrl: string | null;
  creator: string;
  showHandle: boolean;
  handleBottomPx?: number;
  compact?: boolean;
  handleVisible?: boolean;
}) {
  return (
    <div className="absolute inset-0 overflow-hidden">
      {imageUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={imageUrl}
          alt=""
          aria-hidden
          className="absolute inset-0 w-full h-full object-cover"
        />
      ) : (
        <div className="absolute inset-0 bg-gradient-to-br from-ink-900 to-ink-950" />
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
  /** 24h % change rendered as a small chip directly under the LIVE
   *  pill. Set to a number when the chart is overlaid on the video
   *  so the metric is baked into clips + recordings; null/undefined
   *  hides the chip. */
  change24hUnderLive?: number | null;
}) {
  // Deterministic mock viewer count derived from the ticker so
  // the chip reads as a stable number per token rather than
  // jumping each render. Range ~120–4.2K, clustered low.
  const viewers = mockViewerCount(ticker);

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

  // Lift the handles above a bottom overlay (chart). Applied for the 1-
  // and 2-tile layouts, where every handle sits at the feed's bottom and
  // the full-width chart covers them. For 3–4 tiles only some handles are
  // at the bottom, so we leave them at rest rather than over-shift the
  // top-row tiles (chart + a full split is a rare combo anyway).
  const handleBottomPx =
    bottomOverlayPx > 0 && total <= 2 ? 8 + bottomOverlayPx : 8;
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
            handleVisible={nameVisible(0)}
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
                handleVisible={nameVisible(0)}
              />
            </div>
            {stageGuests.map((g, i) => (
              <div key={g.userId} className="relative overflow-hidden">
                <StageGuestTile
                  guest={g}
                  handleBottomPx={handleBottomPx}
                  compact={compactHandle}
                  handleVisible={nameVisible(i + 1)}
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
        {isLive && liveMode === "video" && (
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
        {isLive && liveMode === "audio" && (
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

        {/* 24h Δ% chip — appears under the LIVE pill ONLY when the
            chart is overlaid on the video. Sits inside the video
            preview's DOM so it gets baked into screen captures /
            clip recordings alongside the rest of the in-video
            chrome. Matches the LIVE pill's ink-600 background +
            inner-glow recipe so the two read as a stack. Up = green,
            down = rose. */}
        {isLive && change24hUnderLive != null && (
          <span
            className={cn(
              "absolute top-10 left-2.5 z-20 inline-flex items-center gap-1 px-2 py-1 rounded-md bg-ink-600 text-[11px] font-extrabold tabular-nums tracking-wider shrink-0",
              change24hUnderLive >= 0 ? "text-green-300" : "text-rose-300"
            )}
            style={{
              boxShadow:
                change24hUnderLive >= 0
                  ? "0 0 8px rgba(74, 222, 128, 0.55), 0 0 14px rgba(74, 222, 128, 0.3)"
                  : "0 0 8px rgba(251, 113, 133, 0.55), 0 0 14px rgba(251, 113, 133, 0.3)",
              textShadow:
                change24hUnderLive >= 0
                  ? "0 0 6px rgba(74, 222, 128, 0.55)"
                  : "0 0 6px rgba(251, 113, 133, 0.55)",
            }}
            aria-label={`24-hour change ${change24hUnderLive >= 0 ? "up" : "down"} ${Math.abs(change24hUnderLive).toFixed(1)} percent`}
          >
            {change24hUnderLive >= 0 ? "↑" : "↓"}
            {change24hUnderLive >= 0 ? "+" : ""}
            {change24hUnderLive.toFixed(1)}%
          </span>
        )}

        {/* Viewer count — top-right. Only shown while live since the
            count is meaningless against a static placeholder graphic. */}
        {isLive && (
          <span
            className="absolute top-2.5 right-2.5 z-20 inline-flex items-center gap-1.5 px-2 py-1 rounded-md bg-black/65 border border-white/10 text-white text-[11px] font-extrabold tabular-nums backdrop-blur"
            title={`${viewers.toLocaleString()} watching`}
          >
            <Eye size={11} />
            {formatCompact(viewers)}
          </span>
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
function PinnedTokenDrawer({
  launch,
  fill = false,
  compact = false,
  headerTitle,
  onMilestoneAward,
  onActivateItem,
  pendingRequestsCount,
  onOpenRequests,
  children,
}: {
  launch: FakeSigmaLaunch;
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
                isCreator
                isCurrentHost
                isHost
                viewMode={launch.liveMode === "audio" ? "AUDIO" : "STAGE"}
                endSpace={() => {}}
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
            floating panel rather than glued to the video edge. */}
        <div
          className={cn(
            "absolute top-2 left-2 right-2 z-20 transition-all duration-300 ease-out",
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
            (live Trading View). Smart default: stack up from the bottom-
            right, clearing the ticker overlay AND the chart overlay (so
            they never sit on top of either) — then the host can drag any
            of them anywhere over the feed. */}
        {overlaidItems.map((it, i) => {
          // Default bottom anchor: above the chart overlay when present,
          // else above the ticker overlay, else the base inset — then
          // 60px per stacked bubble so they don't overlap each other.
          const baseInset = chartOverlay
            ? CHART_OVERLAY_HEIGHT_PX + 12
            : overlay && pinned
              ? 72
              : 12;
          return (
            <PinnedOverlayBubble
              key={it.id}
              item={it}
              style={{ bottom: baseInset + i * 60 }}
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
            {/* Ticker tag + dismiss — the ticker (tap → DEX + swap) and
                the X both take pointer events; the rest stays click-
                through to the video. */}
            <div className="absolute top-1 inset-x-0 z-20 flex items-center justify-between px-3">
              <button
                type="button"
                onClick={() => onActivateItem?.(chartOverlay)}
                className="pointer-events-auto text-[11px] font-extrabold text-white/90 hover:text-white transition"
                style={{ textShadow: "0 1px 4px rgba(0,0,0,0.9)" }}
                title={`Trade ${chartOverlay.label}`}
              >
                {chartOverlay.label}
              </button>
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

        {children}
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
              streamId={launch.activeStreamId ?? `sigma-live-${launch.mint}`}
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
              isCreator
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
        className="relative w-full max-w-[420px] max-h-[80%] overflow-y-auto rounded-2xl border border-green-500/30 bg-black shadow-2xl"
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
type DetailViewMode = "trading" | "video" | "studio" | "voice";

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
  viewMode,
  onSetViewMode,
}: {
  open: boolean;
  onToggle: () => void;
  onClose: () => void;
  widened: boolean;
  onToggleWiden: () => void;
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
          className="absolute top-full right-0 mt-1.5 z-50 w-52 rounded-xl border border-ink-600 bg-black shadow-2xl py-1 animate-sigma-fade-in"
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

          {/* All four view modes — always present, in order:
                Trading View · Full Video · Voice Chat · Live Studio
              Trading View is the default. Voice Chat + Live Studio
              embed the real live room (StreamRoom) inline. */}
          <LayoutMenuItem
            icon={<LineChart size={14} className="text-green-300" />}
            label="Trading View"
            active={viewMode === "trading"}
            onClick={() => onSetViewMode("trading")}
          />
          <LayoutMenuItem
            icon={<Video size={14} className="text-green-300" />}
            label="Full Video"
            active={viewMode === "video"}
            onClick={() => onSetViewMode("video")}
          />
          <LayoutMenuItem
            icon={<Headphones size={14} className="text-green-300" />}
            label="Voice Chat"
            active={viewMode === "voice"}
            onClick={() => onSetViewMode("voice")}
          />
          <LayoutMenuItem
            icon={<Radio size={14} className="text-green-300" />}
            label="Live Studio"
            active={viewMode === "studio"}
            onClick={() => onSetViewMode("studio")}
          />
        </div>
      )}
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

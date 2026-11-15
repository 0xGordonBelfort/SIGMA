"use client";

// Live-space layout — pixel-matched to the mockup:
//
//  Marketing After Dark
//  [LIVE]  2.4K listening
//  ┌──────────────────────┬──────────────┐
//  │ ┌── Host ──────────┐ │ ● Live chat  │
//  │ │ [a] Maya · Host  │ │              │
//  │ └──────────────────┘ │ ┌──msg────┐  │
//  │ ┌── Co-hosts ──────┐ │ └─────────┘  │
//  │ │ [a][a][a]        │ │ ...          │
//  │ │ name name name   │ │              │
//  │ └──────────────────┘ │ ╔ controls ╗ │
//  │ ┌── Audience ──────┐ │ ║ End Space║ │
//  │ │ [a][a][a]        │ │ ║ ¦ MIC ¦ m║ │
//  │ │ [a][a][a]        │ │ ║ Hand·Spk ║ │
//  │ └──────────────────┘ │ ╚══════════╝ │
//  └──────────────────────┴──────────────┘
//
// Solid gray LIVE pill (matches mockup), dark-elevated cards,
// chat bubbles, big white center mic in the bottom controls.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  useLocalParticipant,
  useRemoteParticipants,
  useRoomContext,
  useTracks,
  VideoTrack,
} from "@livekit/components-react";
import { Track, type Participant } from "livekit-client";
import {
  acquireWatermarkedCameraTrack,
  type WatermarkedCameraHandle,
} from "@/lib/livekit-watermark";
import {
  X,
  Mic,
  MicOff,
  Video,
  VideoOff,
  Hand,
  AudioLines,
  Check,
  Bell,
  UserPlus,
  UserCog,
  LogOut,
  Menu,
  Heart,
  Smile,
  Headphones,
  Info,
  Copy,
} from "lucide-react";

type ViewMode = "AUDIO" | "STAGE" | "PODCAST" | "TRADE";

const CURATED_EMOJIS = ["👏", "❤️", "🔥", "🚀", "💯", "😂", "🙌", "🎉", "👀", "😍"];

interface ActiveReaction {
  id: string;
  emoji: string;
}
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Avatar } from "@/components/ui/Avatar";
import { DiamondGlyph } from "@/components/ui/DiamondGlyph";
import { BadgeRow, type UserBadge } from "@/components/org/BadgeIcon";
import { ChatPanel } from "./ChatPanel";
import { TradeViewLayout } from "./TradeViewLayout";
import { ViewModeSelector } from "./ViewModeSelector";
import { MobileLiveLayout } from "./MobileLiveLayout";
import { MaxAILoreModal } from "./MaxAILoreModal";
import { MAX_AI_USER_ID } from "@/lib/max/identity";
import type { FakePumpFunToken } from "@/lib/fake-pumpfun-tokens";
import type { MagicEdenCollection } from "@/lib/magiceden";
import type {
  PinnedMaxResponse,
  PinnedStateSnapshot,
} from "@/lib/pinned-state";
import { createClient } from "@/lib/supabase/client";
import { onBroadcast } from "@/lib/realtime/sharedBroadcast";
import { formatPoints } from "@/lib/points";
import { cn } from "@/lib/utils";
import { apiErrorMessage, toast, type ApiErrorBody } from "@/lib/ui/toast";
import type { LivePredictionCardData } from "@/components/prediction-markets/LivePredictionCard";

interface HostInfo {
  userId: string;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
  isCreator: boolean;
  /** Founder gold check + paid org badges, fetched once at page load. */
  badges?: UserBadge[];
}

interface PendingInvite {
  id: string;
  userId: string;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
}

interface SpeakRequestRow {
  id: string;
  kind: "HAND" | "SPEAK";
  user: {
    id: string;
    username: string;
    displayName: string | null;
    avatarUrl: string | null;
  };
  isMine: boolean;
}

interface AudioSpaceLayoutProps {
  streamId: string;
  title: string;
  backgroundUrl: string | null;
  isCreator: boolean;
  isHost: boolean;
  initialHosts: HostInfo[];
  initialPendingInvites: PendingInvite[];
  initialSpeakRequests: SpeakRequestRow[];
  currentUser: { id: string; username: string; displayName?: string | null };
  /** Stream creator's affiliate code + Solana wallet — surfaced in the
   *  HostInfoPanel so viewers can copy them without leaving the room. */
  hostReferralCode: string;
  hostWalletAddress: string | null;
  /** Stream creator's Ethereum receive address — surfaced in the
   *  HostInfoPanel below the Solana wallet. Optional. */
  hostEthereumAddress?: string | null;
  hostUsername: string;
  /** Per-stream charity wallet (Solana). Surfaced in the host info
   *  dropdown with a copy button and offered as a Super Chat target. */
  charityWalletAddress: string | null;
  /** Whether the host has earned the gold verification check (founder /
   *  org-owner / org-member with badge). Drives the checkmark next to
   *  @handle in the host info dropdown. */
  hostIsVerified: boolean;
  /** Affiliate badges the host wears (org subscriptions or earned). */
  hostBadges: { orgSlug: string; orgName: string; badgeUrl: string | null }[];
  initialHeartTotal: number;
  /** Snapshot of the layout state (pinned tickers + addresses set +
   *  in-video overlay + TRADE-mode token) read from the server.
   *  Seeds the four broadcast-synced useStates so a viewer who joins
   *  AFTER the host has already pinned things sees those pins on
   *  first paint. Realtime updates after this still flow through
   *  the existing Supabase broadcasts on stream:{id}:layout. */
  initialPinnedState: PinnedStateSnapshot;
  /** Initial view-mode override — set when the page was opened via
   *  the LaunchDetailModal bridge (`?mode=video` → STAGE,
   *  `?mode=audio` → AUDIO). Only seeds the useState on first
   *  render; realtime layout broadcasts after mount still flow
   *  through `stream:{id}:layout` and can change the mode normally. */
  initialViewMode?: ViewMode;
  /** Max AI Co-Pilot — read off the stream row on the server and
   *  threaded straight through to MobileLiveLayout's SpacesView,
   *  which renders the special <MaxCoHostTile /> at the head of the
   *  audience grid. Defaults to off so existing rooms render
   *  unchanged. */
  coPilotEnabled?: boolean;
  /** Free-form intent blurb the host seeded for Max at create time.
   *  Threaded through but not rendered in chrome — used downstream
   *  by the Max chat surface for room-scoped replies. */
  coPilotContext?: string | null;
  /** Tap handler for the Max co-host tile — opens the in-room
   *  MaxAIModal overlay owned by the parent (StreamRoom for real
   *  streams; DesktopLiveRoomModal for the design-review modal). */
  onOpenMaxCoPilotChat?: () => void;
  /** True when the shared MaxStageChatDrawer is open at the parent
   *  level. AudioSpaceLayout doesn't own the drawer, but it does
   *  need to know about its state so it can tell MobileLiveLayout
   *  to hide the in-room action bar while the drawer is up. */
  stageChatOpen?: boolean;
  /** True when the listener-side MaxCoPilotDrawer is open at the
   *  parent level. Forwarded to MobileLiveLayout so the live chat
   *  drawer (z-200) is unmounted while the co-pilot drawer (z-30)
   *  is up — without this, the chat drawer obscures the co-pilot.
   *  Action-bar visibility is unaffected on purpose; the co-pilot
   *  drawer is designed to coexist with the action bar. */
  coPilotDrawerOpen?: boolean;
  /** When true, the in-room ActionBar is fully suppressed in the
   *  embedded MobileLiveLayout below. The LaunchDetailModal sets
   *  this when it mounts the room inside its Voice Chat view —
   *  the modal already renders its own permanent 5-button ActionBar
   *  at the bottom of the frame, so the in-room bar would double up
   *  visually. Default false (standalone /streams/[id] route keeps
   *  the in-room bar). */
  suppressInRoomActionBar?: boolean;
  /** Bridge for the MaxCoPilotDrawer's "Pin response" action.
   *  AudioSpaceLayout owns the pinned-state and broadcaster wires,
   *  but the drawer lives one level up at StreamRoom. On mount,
   *  AudioSpaceLayout registers its pin handler here; StreamRoom
   *  stashes it in a ref and forwards drawer pin gestures to it.
   *  Pass `null` on unmount so a stale ref can't be invoked. */
  registerPinMaxResponseHandler?: (
    handler: ((msg: PinMaxResponseInput) => void) | null
  ) => void;
}

/** /api/streams/[id]/cohost-invites machine codes → copy for the host. */
const COHOST_INVITE_ERRORS: Record<string, string> = {
  UNAUTHORIZED: "You've been signed out. Sign in again, then retry.",
  NOT_FOUND: "This space has ended.",
  FORBIDDEN: "Only the host can invite co-hosts.",
  MAX_HOSTS_REACHED: "This space already has the most co-hosts it can take.",
  INVALID_BODY: "Couldn't send the invite. Try again.",
  USER_NOT_FOUND: "That user no longer exists.",
  ALREADY_HOST: "They're already a host here.",
};

/** Shape passed from the drawer when the user pins a Max reply.
 *  `question` is the user's preceding chat message (or null when
 *  the pinned reply was the awakening greeting). `body` is the
 *  full response text. */
export interface PinMaxResponseInput {
  id: string;
  body: string;
  question: string | null;
}

interface ParticipantMeta {
  userId?: string;
  avatarUrl?: string | null;
  displayName?: string | null;
  isCreator?: boolean;
}

/** Local hook — true when the viewport matches `(min-width: 1024px)`
 *  (Tailwind's `lg` breakpoint). Mirrors the same hook in
 *  TestAudioSpaceRoom; kept local here for now rather than promoted
 *  to a shared file so the file's import graph stays minimal. Used
 *  to flip the inner MobileLiveLayout's `forceMobileChrome` on when
 *  we're inside the centered phone-frame modal — same chrome the
 *  test space + DesktopLiveRoomModal both render. */
function useAudioSpaceIsDesktop(): boolean {
  const [isDesktop, setIsDesktop] = useState(false);
  useEffect(() => {
    if (typeof window === "undefined") return;
    const mql = window.matchMedia("(min-width: 1024px)");
    setIsDesktop(mql.matches);
    const onChange = (e: MediaQueryListEvent) => setIsDesktop(e.matches);
    mql.addEventListener("change", onChange);
    return () => mql.removeEventListener("change", onChange);
  }, []);
  return isDesktop;
}

function parseMeta(p: Participant | undefined | null): ParticipantMeta {
  if (!p?.metadata) return {};
  try {
    return JSON.parse(p.metadata);
  } catch {
    return {};
  }
}

function formatCount(n: number) {
  if (n >= 1000) return `${(n / 1000).toFixed(1)}K`;
  return String(n);
}

export function AudioSpaceLayout({
  streamId,
  title,
  isCreator,
  isHost,
  initialHosts,
  initialPendingInvites,
  initialSpeakRequests,
  currentUser,
  hostReferralCode,
  hostWalletAddress,
  hostEthereumAddress,
  hostUsername,
  charityWalletAddress,
  hostIsVerified,
  hostBadges,
  initialHeartTotal,
  initialPinnedState,
  initialViewMode,
  coPilotEnabled: initialCoPilotEnabled = false,
  coPilotContext: initialCoPilotContext = null,
  onOpenMaxCoPilotChat,
  stageChatOpen,
  coPilotDrawerOpen,
  suppressInRoomActionBar,
  registerPinMaxResponseHandler,
}: AudioSpaceLayoutProps) {
  const room = useRoomContext();
  const remote = useRemoteParticipants();
  const { localParticipant } = useLocalParticipant();
  const router = useRouter();
  const supabase = createClient();

  // ─── Co-Pilot live state ─────────────────────────────────────
  // Hydrated from the SSR snapshot (`initialCoPilotEnabled` from
  // the Stream row), then updated locally via the 3-dot menu's
  // toggle AND remotely via the `stream:{id}:copilot` Supabase
  // broadcast channel so every viewer's local state stays in
  // sync when ANY host flips Co-Pilot mid-stream.
  const [coPilotEnabled, setCoPilotEnabled] = useState<boolean>(
    initialCoPilotEnabled
  );

  // Subscribe to the realtime broadcast so flips by other hosts
  // (or by the local host on another tab / device) propagate to
  // this client's UI immediately. Initial hydration value still
  // comes from the SSR prop above — this just keeps it fresh.
  useEffect(() => {
    const channel = supabase.channel(`stream:${streamId}:copilot`);
    channel
      .on("broadcast", { event: "toggled" }, (msg) => {
        const next = (msg.payload as { coPilotEnabled?: boolean } | null)
          ?.coPilotEnabled;
        if (typeof next === "boolean") setCoPilotEnabled(next);
      })
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [streamId, supabase]);

  // ── Co-Pilot lore (mid-stream editor) ────────────────────────
  // Hydrated from the SSR snapshot, kept in state so the lore
  // drawer can update it without a page refresh. Empty string
  // when null so the textarea always has a defined value
  // (controlled input). Trim happens at the wire boundary.
  const [coPilotContextState, setCoPilotContextState] = useState<string>(
    initialCoPilotContext ?? ""
  );
  // Lore drawer mount state + intent. "enable" means the drawer
  // was opened from a "turn Max ON" tap — saving the drawer
  // ALSO flips coPilotEnabled to true, and cancelling leaves it
  // off (no spawn). "edit" means Max is already on and the host
  // just wants to update his lore mid-stream; cancel leaves
  // everything as-is, save just updates `coPilotContext`.
  type LoreDrawerIntent = "enable" | "edit";
  const [maxLoreModalOpen, setMaxLoreModalOpen] = useState(false);
  const [loreDrawerIntent, setLoreDrawerIntent] =
    useState<LoreDrawerIntent>("edit");

  // Host-tap handler — wired into MobileLiveLayout's 3-dot menu
  // (renders as the "Max AI Co-Pilot" toggle row).
  //
  // Two paths:
  //   • OFF → ON: open the lore drawer with intent="enable".
  //     We do NOT flip the boolean yet — the host needs to seed
  //     Max's lore first (or explicitly leave it blank). Saving
  //     the drawer fires the actual enable + bot spawn; cancel
  //     leaves the toggle off.
  //   • ON → OFF: stop the bot + clear the flag immediately —
  //     no confirmation drawer, the only "context" being lost
  //     here is Max himself, and re-enabling brings him back
  //     with the same lore intact.
  const handleToggleCoPilot = useCallback(
    async (next: boolean) => {
      if (next === true) {
        // Open the lore drawer; deferred state flip happens in
        // `handleSaveMaxLore` if the host saves. Cancel = no-op.
        setLoreDrawerIntent("enable");
        setMaxLoreModalOpen(true);
        return;
      }
      // Direct OFF flip — optimistic local update + PUT, with
      // rollback on server error.
      setCoPilotEnabled(false);
      try {
        const res = await fetch(`/api/streams/${streamId}/copilot`, {
          method: "PUT",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ coPilotEnabled: false }),
        });
        if (!res.ok) {
          console.warn(
            `[copilot toggle] PUT failed status=${res.status}`
          );
          setCoPilotEnabled(true);
        }
      } catch (err) {
        console.warn("[copilot toggle] PUT threw:", err);
        setCoPilotEnabled(true);
      }
    },
    [streamId]
  );

  // Handler the "Edit Max AI Lore" menu item invokes. Marks the
  // drawer as edit-intent (so save just updates lore, doesn't
  // flip enabled) and opens it.
  const handleOpenLoreEditor = useCallback(() => {
    setLoreDrawerIntent("edit");
    setMaxLoreModalOpen(true);
  }, []);

  // Save handler — POSTs the new lore to the /copilot endpoint.
  // Behavior depends on the drawer's intent:
  //   • "enable": flip `coPilotEnabled` to true AND save lore in
  //     one PUT. The server side fires the bot-spawn lifecycle
  //     hook because the boolean is transitioning false → true
  //     while status === LIVE.
  //   • "edit": send the lore alongside the existing enabled
  //     state. No bot-lifecycle change.
  // Both paths broadcast the new state via the supabase channel
  // so every viewer's UI updates instantly.
  const handleSaveMaxLore = useCallback(
    async (nextContext: string) => {
      const trimmed = nextContext.trim();
      const prevContext = coPilotContextState;
      const prevEnabled = coPilotEnabled;
      const wantEnable = loreDrawerIntent === "enable";

      // Optimistic local update — flip whichever fields the
      // intent governs so the UI feels snappy.
      setCoPilotContextState(trimmed);
      if (wantEnable) setCoPilotEnabled(true);

      try {
        const res = await fetch(`/api/streams/${streamId}/copilot`, {
          method: "PUT",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            // Send the desired enabled state explicitly. When the
            // intent is "enable" this is true (flip + spawn).
            // When "edit" we re-send the current state so the
            // schema's required field is satisfied and no flip
            // happens server-side.
            coPilotEnabled: wantEnable ? true : prevEnabled,
            coPilotContext: trimmed || null,
          }),
        });
        if (!res.ok) {
          console.warn(
            `[copilot lore] PUT failed status=${res.status} intent=${loreDrawerIntent}`
          );
          setCoPilotContextState(prevContext);
          if (wantEnable) setCoPilotEnabled(prevEnabled);
        }
      } catch (err) {
        console.warn("[copilot lore] PUT threw:", err);
        setCoPilotContextState(prevContext);
        if (wantEnable) setCoPilotEnabled(prevEnabled);
      }
    },
    [streamId, coPilotEnabled, coPilotContextState, loreDrawerIntent]
  );

  const [hosts, setHosts] = useState<HostInfo[]>(initialHosts);
  const [pendingInvites, setPendingInvites] =
    useState<PendingInvite[]>(initialPendingInvites);
  const [speakRequests, setSpeakRequests] =
    useState<SpeakRequestRow[]>(initialSpeakRequests);
  const [showRequestsPanel, setShowRequestsPanel] = useState(false);
  const [inviteTargetIdentity, setInviteTargetIdentity] = useState<string | null>(
    null
  );
  const [busy, setBusy] = useState(false);
  // Audience-visible view mode — broadcasts via Supabase so every listener
  // sees the same layout when the creator switches.
  //   AUDIO   — default Twitter-Spaces look (host card + co-hosts + audience)
  //   STAGE   — 2×2 host video grid replacing the audio cards
  //   PODCAST — full-screen camera grid with chat + controls anchored at the bottom
  //   TRADE   — search + Pump.fun chart on the right, host on the left, chat below
  // `initialViewMode` seeds the initial value when the page was
  // opened via the LaunchDetailModal bridge (`?mode=video|audio`).
  // Defaults to AUDIO when undefined.
  const [viewMode, setViewMode] = useState<ViewMode>(
    initialViewMode ?? "AUDIO"
  );
  // Keep the legacy boolean for any code paths still reading it.
  const videoGrid = viewMode === "STAGE";
  const podcastView = viewMode === "PODCAST";
  const tradeView = viewMode === "TRADE";
  // Dead — kept as a no-op pair so older callers (or any cached client
  // bundle still referencing them) don't crash. Real selector is the
  // 4-button <ViewModeSelector />.
  // TRADE-mode token selection. Broadcast over the same layout channel
  // as the view mode so every viewer's chart syncs to the host's pick.
  // Seeded from the server-side snapshot so a late joiner reads the
  // host's existing pick on first paint instead of starting empty.
  const [tradeToken, setTradeToken] = useState<FakePumpFunToken | null>(
    initialPinnedState.tradeToken
  );

  // ── Pinned ticker bar state ─────────────────────────────────────
  // The pinned-ticker carousel sits at the top of the live room and
  // shows tokens the host has pinned in the current session. The
  // model has two layers, mirrored from MobileLiveLayoutProps:
  //
  //   • `pinnedTickers` — every token the host has EVER pinned in
  //     this session (insert-only). Tokens that get unpinned stay in
  //     the bar with subdued styling so viewers can re-check the
  //     price or the host can re-pin without searching again.
  //   • `pinnedTickerAddresses` — subset of `pinnedTickers` whose
  //     entries currently render with the strong "pinned" styling
  //     (border + glow + Pin label). Empty Set = everything in the
  //     bar is in the unpinned-but-retained state.
  //
  // Both are kept in lock-step across every viewer via Supabase
  // broadcasts on the existing `stream:${streamId}:layout` channel.
  // The host's pin/unpin actions fire `pinned_tickers` and
  // `pinned_ticker_addresses` events; every viewer (including the
  // host, harmlessly) receives them and updates their local state.
  //
  // Late-joiner sync: seed all three from the server-side snapshot
  // (`initialPinnedState`, parsed by parsePinnedState in the SSR
  // page). A viewer who joins AFTER the host has already pinned
  // things now sees those pins on first paint. Realtime updates
  // continue to flow through the broadcast handlers below — they
  // overwrite this seed whenever a host action lands.
  const [pinnedTickers, setPinnedTickers] = useState<FakePumpFunToken[]>(
    initialPinnedState.pinnedTickers
  );
  const [pinnedTickerAddresses, setPinnedTickerAddresses] = useState<
    Set<string>
  >(() => new Set(initialPinnedState.pinnedTickerAddresses));

  // In-video ticker overlay (Video / STAGE mode only). When the host
  // taps Overlay on a token, every viewer's video pane gets the same
  // translucent ticker + chart pinned over the feed. `null` = no
  // overlay active. Synced via the `overlay_ticker` broadcast on the
  // same layout channel; seeded from the same server snapshot so a
  // late joiner sees the active overlay on first paint.
  const [overlayTicker, setOverlayTicker] = useState<FakePumpFunToken | null>(
    initialPinnedState.overlayTicker
  );

  // ── Pinned NFT collection bar state ─────────────────────────────
  // Mirror of the pinnedTickers model for Magic Eden collections.
  // Simpler than tickers because there's no pin / unpin-but-retained
  // two-state model — the array is the canonical truth, removal
  // means "no longer in the bar". Synced via `pinned_collections` /
  // `overlay_collection` broadcasts on the same layout channel and
  // seeded from the server-side snapshot for late joiners.
  const [pinnedCollections, setPinnedCollections] = useState<
    MagicEdenCollection[]
  >(initialPinnedState.pinnedCollections);
  const [overlayCollection, setOverlayCollection] = useState<
    MagicEdenCollection | null
  >(initialPinnedState.overlayCollection);

  // ── Pinned Presale / Prediction state ───────────────────────────
  // Same architecture as pinnedCollections but for the cards inside
  // the PresalePanel drawer (Pump.Max Presales + Prediction Markets
  // tabs). Loose-typed `any[]` / `any | null` for now because the
  // real card shapes haven't shipped yet — the persistence + sync
  // layer is in place so dropping in the UI later is one prop
  // wiring step, not a data-layer refactor.
  //
  // When the real card type lands, replace `any` everywhere
  // (PinnedStateSnapshot, MobileLiveLayoutProps, this state, and
  // the broadcaster signatures) and tighten the parser's
  // `isPlainObject` guard into a real type guard.
  const [pinnedPresales, setPinnedPresales] = useState<any[]>(
    initialPinnedState.pinnedPresales
  );
  const [overlayPresale, setOverlayPresale] = useState<any | null>(
    initialPinnedState.overlayPresale
  );

  /**
   * Re-read the host-authored layout from the gated route.
   *
   * The layout channel is default-public, so its payload cannot be trusted —
   * see the receivers below. This pulls what the host actually PERSISTED
   * through PUT /pinned-state (which 403s a non-host), so a forged broadcast
   * can at most trigger a redundant fetch of correct state.
   *
   * Failure is a no-op on purpose: the room keeps whatever it last had rather
   * than blanking the bar because one refetch missed.
   */
  const refetchPinnedState = useCallback(async () => {
    try {
      const res = await fetch(`/api/streams/${streamId}/pinned-state`, {
        cache: "no-store",
      });
      if (!res.ok) return;
      const { pinnedState } = (await res.json()) as {
        pinnedState?: {
          pinnedTickers?: FakePumpFunToken[];
          pinnedTickerAddresses?: string[];
          overlayTicker?: FakePumpFunToken | null;
          tradeToken?: FakePumpFunToken | null;
          pinnedCollections?: MagicEdenCollection[];
          overlayCollection?: MagicEdenCollection | null;
          pinnedPresales?: unknown[];
          overlayPresale?: unknown;
          pinnedMaxResponses?: PinnedMaxResponse[];
          overlayMaxResponse?: PinnedMaxResponse | null;
        };
      };
      if (!pinnedState) return;
      if (Array.isArray(pinnedState.pinnedTickers))
        setPinnedTickers(pinnedState.pinnedTickers);
      if (Array.isArray(pinnedState.pinnedTickerAddresses))
        setPinnedTickerAddresses(new Set(pinnedState.pinnedTickerAddresses));
      setOverlayTicker(pinnedState.overlayTicker ?? null);
      setTradeToken(pinnedState.tradeToken ?? null);
      if (Array.isArray(pinnedState.pinnedCollections))
        setPinnedCollections(pinnedState.pinnedCollections);
      setOverlayCollection(pinnedState.overlayCollection ?? null);
      if (Array.isArray(pinnedState.pinnedPresales))
        setPinnedPresales(pinnedState.pinnedPresales as any[]);
      setOverlayPresale(pinnedState.overlayPresale ?? null);
      // ⚠️ THESE TWO WERE LEFT OUT OF THE FIRST PASS ON A WRONG PREMISE.
      // That commit justified leaving their handlers casting the raw payload
      // with "not persisted, nothing to re-read" — false: both are fields of
      // PinnedStateSnapshot and both are decoded by parsePinnedState, so they
      // were re-readable all along. I checked the other two (view_mode,
      // video_grid) and generalised to these without checking them.
      if (Array.isArray(pinnedState.pinnedMaxResponses))
        setPinnedMaxResponses(pinnedState.pinnedMaxResponses);
      setOverlayMaxResponse(pinnedState.overlayMaxResponse ?? null);
    } catch {
      /* keep the current layout rather than blanking it on a failed read */
    }
  }, [streamId]);

  // ── Pinned PredictionMarkets ────────────────────────────────────
  // Mirrors `pinnedPresales`: a flat array of full market objects
  // so the PinnedPredictionOverlay can render image / question /
  // outcome prices without re-fetching. Pin order is front-of-list
  // first (most recent pin at index 0). The overlay renders only
  // index 0 today; the list shape is preserved for the eventual
  // "pinned strip" carousel (same pattern as the existing pinned
  // ticker strip below the video).
  //
  // Local-only state in v1 — persistence + broadcast through
  // `/api/streams/[id]/pinned-state` is a follow-up.
  const [pinnedPredictionMarkets, setPinnedPredictionMarkets] =
    useState<LivePredictionCardData[]>([]);

  // ── Pinned Max AI responses ─────────────────────────────────────
  // Same architecture as pinnedCollections / pinnedPresales: a flat
  // array, full-list rebroadcast on each pin, server-snapshot seeded
  // for late joiners. Each entry is { id, question, response,
  // timestamp } — see `PinnedMaxResponse` in lib/pinned-state.ts.
  // Newest-first is the carousel render order; we prepend on pin so
  // a freshly-pinned answer lands on the visible page immediately.
  const [pinnedMaxResponses, setPinnedMaxResponses] = useState<
    PinnedMaxResponse[]
  >(initialPinnedState.pinnedMaxResponses);
  // Currently overlaid Max-AI response on the video pane — a
  // floating bubble showing the full Q&A thread on top of the
  // livestream. null = no overlay active. Synced via the
  // `overlay_max_response` broadcast on the same layout channel
  // and seeded from the server-side snapshot for late joiners.
  const [overlayMaxResponse, setOverlayMaxResponse] =
    useState<PinnedMaxResponse | null>(initialPinnedState.overlayMaxResponse);
  // Active reactions per username — floats over their tile for ~2.4s
  const [reactionsByUser, setReactionsByUser] = useState<
    Record<string, ActiveReaction[]>
  >({});
  const [emojiTrayOpen, setEmojiTrayOpen] = useState(false);
  const [customEmoji, setCustomEmoji] = useState("");
  // Floor-of-the-room hearts — anyone in the room can mash the heart
  // button and everyone sees them float across the screen, plus a total
  // counter for the stream visible to all viewers.
  const [roomHearts, setRoomHearts] = useState<
    { id: string; left: number }[]
  >([]);
  const [heartTotal, setHeartTotal] = useState<number>(initialHeartTotal);
  // Pending heart-taps buffered locally and flushed to the API in batches
  // so spamming the button doesn't trigger a request per tap.
  const heartBufferRef = useRef(0);
  const heartFlushTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Active watermarked camera publication. Owned by toggleCam:
  // turning the camera on creates the canvas-baked track + stores
  // the handle here; turning the camera off unpublishes the track,
  // calls handle.stop() to tear down the rAF loop + raw camera, and
  // clears the ref. Stored as a ref (not state) because flipping it
  // doesn't need to trigger a re-render — `camOn` already does.
  const watermarkedCameraRef = useRef<WatermarkedCameraHandle | null>(null);

  // Laugh + thumbs-down reactions — Podcast-view-only for now. Visual
  // only: nothing persists to the database, no points are awarded, no
  // tables touched. Each viewer sees their own session counter rise as
  // taps land (their own + every broadcast they receive while in the
  // room), and the floating emoji shower mirrors the heart animation.
  const [roomLaughs, setRoomLaughs] = useState<
    { id: string; left: number }[]
  >([]);
  const [laughTotal, setLaughTotal] = useState<number>(0);
  const [roomThumbsDown, setRoomThumbsDown] = useState<
    { id: string; left: number }[]
  >([]);
  const [thumbsDownTotal, setThumbsDownTotal] = useState<number>(0);

  const cameraTracks = useTracks([Track.Source.Camera], { onlySubscribed: true });

  const allParticipants: Participant[] = useMemo(() => {
    return localParticipant ? [localParticipant, ...remote] : [...remote];
  }, [localParticipant, remote]);

  const participantByIdentity = useMemo(() => {
    const m = new Map<string, Participant>();
    for (const p of allParticipants) m.set(p.identity, p);
    return m;
  }, [allParticipants]);

  const cameraTrackByIdentity = useMemo(() => {
    const m = new Map<string, ReturnType<typeof useTracks>[number]>();
    for (const t of cameraTracks) {
      if (t.participant) m.set(t.participant.identity, t);
    }
    return m;
  }, [cameraTracks]);

  // Per-host mic state — used by the mobile X Spaces grid to render
  // the small green/red mic glyph next to each speaker's @handle.
  // Rebuilt whenever the participant list or local mic state changes,
  // so flipping mute on/off updates the tiny glyphs in real time.
  const hostMicByIdentity = useMemo(() => {
    const m = new Map<string, boolean>();
    for (const p of allParticipants) {
      m.set(p.identity, p.isMicrophoneEnabled ?? false);
    }
    return m;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allParticipants, localParticipant?.isMicrophoneEnabled]);

  const hostIdentities = new Set(hosts.map((h) => h.username));
  const audienceParticipants = allParticipants.filter(
    (p) => !hostIdentities.has(p.identity)
  );
  const listenerCount = audienceParticipants.length;

  const creator = hosts.find((h) => h.isCreator) ?? hosts[0] ?? null;
  const coHosts = hosts.filter((h) => !h.isCreator);

  const micOn = localParticipant?.isMicrophoneEnabled ?? false;
  const camOn = localParticipant?.isCameraEnabled ?? false;
  const speaking = localParticipant?.isSpeaking ?? false;

  // Reactive "is Max currently the active speaker?" derived from the
  // LiveKit participant Max-bot joins with (identity === MAX_AI_USER_ID).
  // Drives the pulse animation on <MaxCopilotVideoOverlay /> in the
  // video-side pane and any future "Max is talking" affordances. Reads
  // `isSpeaking` directly during render — LiveKit's React hooks re-
  // emit the participant list on every active-speaker change, so the
  // derived value updates without needing an explicit subscription.
  const maxIsSpeaking =
    participantByIdentity.get(MAX_AI_USER_ID)?.isSpeaking ?? false;

  // Desktop detection — drives `forceMobileChrome` on the inner
  // MobileLiveLayout(s). When true (lg+), the layout hides the
  // legacy 4-mode ViewModeSelector and forces the icon-only 2-button
  // audio/video toggle in the top-right corner, plus the rest of
  // the "mobile chrome" treatment we ship inside the centered
  // phone-frame modal. Same hook + same semantics TestAudioSpaceRoom
  // uses, so the real /streams/[id] page and the test space share
  // identical chrome on desktop.
  const isDesktop = useAudioSpaceIsDesktop();

  const myHandUp = speakRequests.some((r) => r.kind === "HAND" && r.isMine);
  const myRequestToSpeak = speakRequests.some(
    (r) => r.kind === "SPEAK" && r.isMine
  );

  // Realtime subscriptions
  // :hosts and :requests go through onBroadcast because the app-wide v2 room
  // listens on the SAME topics. The browser client hands both callers one
  // shared channel, so a raw removeChannel() here (on leaving this page)
  // used to silently cut the v2 room off from host and request events, and
  // vice versa. onBroadcast reference-counts the topic instead.
  useEffect(
    () =>
      onBroadcast(
        `stream:${streamId}:hosts`,
        ["host_added", "host_removed"],
        () => refetch()
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [streamId]
  );

  useEffect(() => {
    const ch = supabase
      .channel(`stream:${streamId}`)
      // ── TREAT `ended` AS A HINT, NOT AN INSTRUCTION ──
      // This tore down the LiveKit session and navigated away on ANY broadcast
      // of the event, with no payload check and no re-read. Every legitimate
      // emitter is service-role, but the channel is public and stream ids are
      // handed out ungated — GET /api/streams needs no session and returns up
      // to 50 LIVE rows. So anyone with the bundled anon key could send
      // {event:"ended"} on stream:<id> and disconnect every viewer while the
      // host was still publishing, repeatedly, until a paid subscriber-only
      // room was unusable.
      //
      // Confirming against the gated REST route costs one round trip on a
      // once-per-room event, and a forged event then costs the attacker one
      // redundant fetch instead of the room.
      .on("broadcast", { event: "ended" }, () => {
        void (async () => {
          try {
            const res = await fetch(`/api/streams/${streamId}`, {
              cache: "no-store",
            });
            if (!res.ok) return; // could not confirm -> do not act
            const data = (await res.json()) as { stream?: { status?: string } };
            if (data?.stream?.status !== "ENDED") return;
          } catch {
            return; // an unreachable API is not evidence the room ended
          }
          room?.disconnect();
          router.push("/streams");
        })();
      })
      .subscribe();
    return () => {
      supabase.removeChannel(ch);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [streamId]);

  useEffect(
    () =>
      onBroadcast(
        `stream:${streamId}:requests`,
        ["request_created", "request_resolved"],
        () => refetch()
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [streamId]
  );

  // Reactions — receive incoming emojis from the room. The
  // channel is also reused for SENDING via `sendReaction` below
  // (we stash it in `reactionsChannelRef` so sender code doesn't
  // pay per-call subscribe/unsubscribe round-trips, which was
  // the source of laggy emoji-spam UX).
  const reactionsChannelRef = useRef<ReturnType<
    typeof supabase.channel
  > | null>(null);
  useEffect(() => {
    const ch = supabase
      .channel(`stream:${streamId}:reactions`)
      .on("broadcast", { event: "reaction" }, (payload) => {
        const data = payload.payload as { username?: string; emoji?: string };
        if (!data?.username || !data?.emoji) return;
        addLocalReaction(data.username, data.emoji);
      })
      .on("broadcast", { event: "room_heart" }, (payload) => {
        const data = payload.payload as {
          count?: number;
          total?: number;
          senderId?: string;
        };
        // Reconcile the canonical total no matter who sent it. The
        // sender's optimistic counter may be off-by-N if their batch
        // race-conditioned with another viewer's broadcast.
        if (typeof data?.total === "number") setHeartTotal(data.total);

        // Skip the heart-spawn for our OWN broadcasts — we already
        // spawned one heart per local click via tapHeart(), and the
        // server echoes the batch back to every subscriber including us.
        // Without this guard a 30-tap spam would show 30 (local) + 30
        // (echoed) = 60 hearts on the sender's screen.
        if (data?.senderId && data.senderId === currentUser.id) return;

        const count = Math.max(1, Math.min(50, Number(data?.count ?? 1)));
        spawnRoomHearts(count);
        // Pure-broadcast fallback (e.g. older client missing total) —
        // bump the counter manually so it doesn't fall behind.
        if (typeof data?.total !== "number") {
          setHeartTotal((t) => t + count);
        }
      })
      // Laugh / thumbs-down reactions — visual only, no DB. Sender
      // dedup mirrors the heart pattern so a 10-tap spam shows 10
      // emojis on the sender's screen, not 20 (local + echoed).
      .on("broadcast", { event: "room_laugh" }, (payload) => {
        const data = payload.payload as {
          count?: number;
          senderId?: string;
        };
        const count = Math.max(1, Math.min(50, Number(data?.count ?? 1)));
        // Always bump the counter so receivers see traffic build.
        setLaughTotal((t) => t + count);
        if (data?.senderId && data.senderId === currentUser.id) return;
        spawnRoomLaughs(count);
      })
      .on("broadcast", { event: "room_thumbs_down" }, (payload) => {
        const data = payload.payload as {
          count?: number;
          senderId?: string;
        };
        const count = Math.max(1, Math.min(50, Number(data?.count ?? 1)));
        setThumbsDownTotal((t) => t + count);
        if (data?.senderId && data.senderId === currentUser.id) return;
        spawnRoomThumbsDown(count);
      })
      .subscribe();
    reactionsChannelRef.current = ch;
    return () => {
      reactionsChannelRef.current = null;
      supabase.removeChannel(ch);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [streamId]);

  function addLocalReaction(username: string, emoji: string) {
    const id =
      typeof crypto !== "undefined" && "randomUUID" in crypto
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    setReactionsByUser((prev) => ({
      ...prev,
      [username]: [...(prev[username] ?? []), { id, emoji }],
    }));
    setTimeout(() => {
      setReactionsByUser((prev) => ({
        ...prev,
        [username]: (prev[username] ?? []).filter((r) => r.id !== id),
      }));
    }, 2400);
  }

  async function sendReaction(emoji: string) {
    const trimmed = emoji.trim();
    if (!trimmed) return;
    // Optimistic local render — this is what makes a click feel
    // instant, regardless of network latency. Render-first, then
    // broadcast in the background.
    addLocalReaction(currentUser.username, trimmed);
    // Reuse the persistent reactions channel (subscribed once in
    // the effect above). The OLD implementation created a fresh
    // channel + subscribe + send + remove for every emoji click;
    // the subscribe/unsubscribe round-trip dominated the latency
    // and made rapid spam feel sluggish. Now we just `send()`,
    // which is a single payload write to the already-open
    // WebSocket connection. Fire-and-forget — best-effort.
    const ch = reactionsChannelRef.current;
    if (!ch) return;
    try {
      void ch.send({
        type: "broadcast",
        event: "reaction",
        payload: { username: currentUser.username, emoji: trimmed },
      });
    } catch {
      // best-effort
    }
  }

  // Spawn ONE heart locally with a random horizontal position; auto-cleans
  // itself after the keyframe finishes so memory doesn't grow.
  function spawnSingleHeart() {
    const heart = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      // Random horizontal position from 5% to 95% of viewport width.
      left: 5 + Math.random() * 90,
    };
    setRoomHearts((prev) => [...prev, heart]);
    setTimeout(() => {
      setRoomHearts((prev) => prev.filter((h) => h.id !== heart.id));
    }, 3000);
  }

  // Spawn N hearts staggered ~80 ms apart so a 30-heart batch broadcast
  // shows as 30 individual hearts flowing across the screen, not a
  // single instantaneous clump. Capped at 50 per call so an abusive
  // payload can't spam thousands of DOM nodes.
  function spawnRoomHearts(count = 1) {
    const safeCount = Math.max(1, Math.min(50, count));
    for (let i = 0; i < safeCount; i++) {
      setTimeout(spawnSingleHeart, i * 80);
    }
  }

  // Each tap of the heart button → exactly 1 local heart + +1 to the
  // optimistic counter + buffered API flush. The flush sends the entire
  // batch in one POST after a short idle window so spamming doesn't
  // melt the API. If the buffer hits the server's per-request cap (50)
  // we flush immediately to avoid losing taps during long spam streaks.
  function tapHeart() {
    spawnSingleHeart();
    setHeartTotal((t) => t + 1);
    heartBufferRef.current += 1;
    if (heartFlushTimer.current) clearTimeout(heartFlushTimer.current);
    if (heartBufferRef.current >= 50) {
      flushHeartBatch();
    } else {
      heartFlushTimer.current = setTimeout(flushHeartBatch, 700);
    }
  }

  async function flushHeartBatch() {
    const batch = heartBufferRef.current;
    if (batch <= 0) return;
    heartBufferRef.current = 0;
    try {
      const res = await fetch(`/api/streams/${streamId}/hearts`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ count: Math.min(batch, 50) }),
      });
      if (res.ok) {
        const data = await res.json();
        // Reconcile to the server's canonical total.
        if (typeof data.total === "number") setHeartTotal(data.total);
      }
    } catch {
      // best-effort — local optimistic counter already updated
    }
  }

  /* ── Laugh + thumbs-down: visual-only reactions ─────────────────
     Same UX shape as hearts (one tap = one emoji + one counter
     bump + one broadcast) but NO database hit, NO points award,
     NO API roundtrip. Pure Supabase realtime. The session-local
     counter rises as broadcasts arrive while the user is in the
     room and resets when they leave. */

  function spawnSingleLaugh() {
    const laugh = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      left: 5 + Math.random() * 90,
    };
    setRoomLaughs((prev) => [...prev, laugh]);
    setTimeout(() => {
      setRoomLaughs((prev) => prev.filter((l) => l.id !== laugh.id));
    }, 3000);
  }
  function spawnRoomLaughs(count = 1) {
    const safe = Math.max(1, Math.min(50, count));
    for (let i = 0; i < safe; i++) setTimeout(spawnSingleLaugh, i * 80);
  }

  function spawnSingleThumbsDown() {
    const td = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      left: 5 + Math.random() * 90,
    };
    setRoomThumbsDown((prev) => [...prev, td]);
    setTimeout(() => {
      setRoomThumbsDown((prev) => prev.filter((x) => x.id !== td.id));
    }, 3000);
  }
  function spawnRoomThumbsDown(count = 1) {
    const safe = Math.max(1, Math.min(50, count));
    for (let i = 0; i < safe; i++) setTimeout(spawnSingleThumbsDown, i * 80);
  }

  // Each tap fires a one-shot Supabase broadcast on the existing
  // reactions channel. Sender bumps their own counter + spawns one
  // emoji optimistically; the broadcast handler skips the spawn for
  // sender's own messages (dedup) but still bumps the counter for
  // receivers.
  async function broadcastReaction(event: "room_laugh" | "room_thumbs_down") {
    try {
      const channel = supabase.channel(`stream:${streamId}:reactions`);
      await channel.subscribe();
      await channel.send({
        type: "broadcast",
        event,
        payload: { senderId: currentUser.id, count: 1 },
      });
      await supabase.removeChannel(channel);
    } catch {
      /* best-effort */
    }
  }

  function tapLaugh() {
    spawnSingleLaugh();
    setLaughTotal((t) => t + 1);
    void broadcastReaction("room_laugh");
  }
  function tapThumbsDown() {
    spawnSingleThumbsDown();
    setThumbsDownTotal((t) => t + 1);
    void broadcastReaction("room_thumbs_down");
  }

  // Flush any buffered hearts on unmount so we don't lose taps if the
  // viewer hits Leave mid-spam.
  useEffect(() => {
    return () => {
      if (heartFlushTimer.current) clearTimeout(heartFlushTimer.current);
      if (heartBufferRef.current > 0) flushHeartBatch();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Layout broadcast — keep view mode in sync across all viewers.
  // We accept both the legacy { on: bool } payload (older clients) and the
  // new { mode: ViewMode } payload so a mid-stream upgrade doesn't desync.
  useEffect(() => {
    const ch = supabase
      .channel(`stream:${streamId}:layout`)
      .on("broadcast", { event: "view_mode" }, (payload) => {
        const mode = (payload.payload as any)?.mode as ViewMode | undefined;
        if (
          mode === "AUDIO" ||
          mode === "STAGE" ||
          mode === "PODCAST" ||
          mode === "TRADE"
        ) {
          setViewMode(mode);
        }
      })
      .on("broadcast", { event: "video_grid" }, (payload) => {
        setViewMode(
          (payload.payload as any)?.on ? "STAGE" : "AUDIO"
        );
      })
      // TRADE token sync — the host's pick is rebroadcast so every
      // viewer's chart loads the same address.
      // ══════════════════════════════════════════════════════════════════
      //  HOST-AUTHORED LAYOUT: SIGNAL ONLY, THEN RE-READ
      // ══════════════════════════════════════════════════════════════════
      // Every handler below used to APPLY the sender's payload after nothing
      // but an Array.isArray shape check. The durable half of this state is
      // gated (PUT /pinned-state 403s a non-host) but the live half was not,
      // and the render is unconditional — only the SETTERS were role-gated.
      //
      // So a listener could send `overlay_ticker` with their own mint on
      // stream:<id>:layout and every viewer's video pane showed it as the
      // host's pick; `trade_token` did the same to the TRADE chart. The host
      // had no control that stopped it and no indication of who sent it.
      //
      // These now re-read GET /api/streams/[id]/pinned-state, which is
      // checkStreamAccess-gated and returns what the host actually persisted.
      // A forged broadcast costs the attacker one redundant refetch of
      // host-authored state. Same pattern this component already uses for
      // host_added / request_created (`() => refetch()`).
      //
      // view_mode and video_grid keep applying their payload: they are not
      // persisted anywhere, so there is nothing to re-read, and flipping a
      // layout toggle is a nuisance rather than a way to put an attacker's
      // token in front of a room. Closing those needs them persisted too.
      .on("broadcast", { event: "layout_state" }, () => refetchPinnedState())
      .on("broadcast", { event: "trade_token" }, () => refetchPinnedState())
      .on("broadcast", { event: "pinned_tickers" }, () => refetchPinnedState())
      .on("broadcast", { event: "pinned_ticker_addresses" }, () =>
        refetchPinnedState()
      )
      .on("broadcast", { event: "overlay_ticker" }, () => refetchPinnedState())
      .on("broadcast", { event: "pinned_collections" }, () =>
        refetchPinnedState()
      )
      .on("broadcast", { event: "overlay_collection" }, () =>
        refetchPinnedState()
      )
      .on("broadcast", { event: "pinned_presales" }, () => refetchPinnedState())
      .on("broadcast", { event: "overlay_presale" }, () => refetchPinnedState())
      // Pinned Max AI responses — same full-list rebroadcast shape
      // as `pinned_collections` / `pinned_presales`. Each receiver
      // overwrites their local array so all viewers see the same
      // newest-first list.
      // ── MAX AI IMPERSONATION, AND A WRITE-THROUGH INTO PERSISTED STATE ──
      // These two kept casting the wire payload after the other eight were
      // converted. A listener could send overlay_max_response on the public
      // layout channel and every viewer rendered their text inside the
      // green-bordered Max AI bubble.
      //
      // Worse than a transient spoof: a forged pinned_max_responses polluted
      // the HOST's local array, and the host's next pin does
      // `[pin, ...pinnedMaxResponsesRef.current]` -> persistPinnedState —
      // writing the attacker's text into Stream.pinnedState as host-authored
      // state, then served to every late joiner.
      .on("broadcast", { event: "pinned_max_responses" }, () =>
        refetchPinnedState()
      )
      .on("broadcast", { event: "overlay_max_response" }, () =>
        refetchPinnedState()
      )
      .subscribe();
    return () => {
      supabase.removeChannel(ch);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [streamId]);

  async function setViewModeAndBroadcast(next: ViewMode) {
    setViewMode(next);
    try {
      const channel = supabase.channel(`stream:${streamId}:layout`);
      await channel.subscribe();
      await channel.send({
        type: "broadcast",
        event: "view_mode",
        payload: { mode: next },
      });
      // Send the legacy payload too so older clients still flip with us.
      await channel.send({
        type: "broadcast",
        event: "video_grid",
        payload: { on: next === "STAGE" },
      });
      await supabase.removeChannel(channel);
    } catch {
      // best-effort
    }
  }

  // ── Late-joiner persistence helper ──────────────────────────────
  // Each broadcaster also POSTs the slice that changed to the
  // pinned-state endpoint, which read-modify-writes the matching key
  // on `Stream.pinnedState`. Late joiners read this column via the
  // SSR page's `parsePinnedState` and seed their useStates from it
  // (see `initialPinnedState` above), so they hydrate to the same
  // layout the host has already configured.
  //
  // Fire-and-forget — the broadcast carries the optimistic update
  // for currently-connected viewers; this PUT is the durable record
  // for anyone who joins later. We deliberately don't await it
  // before broadcasting because the broadcast is the lower-latency
  // path and we don't want to slow it down on a slow API. Worst
  // case: the API write fails and a viewer who joins in the next
  // few seconds misses this slice — they'll catch up on the next
  // host action.
  async function persistPinnedState(
    patch: Partial<{
      pinnedTickers: FakePumpFunToken[];
      pinnedTickerAddresses: string[];
      overlayTicker: FakePumpFunToken | null;
      tradeToken: FakePumpFunToken | null;
      pinnedCollections: MagicEdenCollection[];
      overlayCollection: MagicEdenCollection | null;
      pinnedPresales: any[];
      overlayPresale: any | null;
      pinnedMaxResponses: PinnedMaxResponse[];
      overlayMaxResponse: PinnedMaxResponse | null;
    }>
  ) {
    try {
      await fetch(`/api/streams/${streamId}/pinned-state`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(patch),
      });
    } catch {
      // best-effort — see comment above.
    }
  }

  // Host-only — broadcast the picked Pump.fun token so every viewer's
  // chart panel jumps to the same chart at the same time.
  async function setTradeTokenAndBroadcast(t: FakePumpFunToken | null) {
    setTradeToken(t);
    if (!isCreator) return;
    // Persist for late joiners. Sent in parallel with the broadcast
    // (the void here is intentional — see persistPinnedState).
    void persistPinnedState({ tradeToken: t });
    try {
      const channel = supabase.channel(`stream:${streamId}:layout`);
      await channel.subscribe();
      await channel.send({
        type: "broadcast",
        event: "trade_token",
        payload: { token: t },
      });
      await supabase.removeChannel(channel);
    } catch {
      // best-effort
    }
  }

  // ── Pinned ticker / overlay broadcasters ────────────────────────
  // All three follow the same shape as `setTradeTokenAndBroadcast`:
  //   1. Update local state immediately (optimistic — the host's UI
  //      reflects the change before the network round-trip).
  //   2. Gate the broadcast on `isHost` (matches the prop's
  //      "Speakers/co-hosts/hosts setter" contract — stage
  //      participants can pin / overlay; listeners cannot).
  //   3. Send on the same `stream:${streamId}:layout` channel used
  //      for view mode + trade token, so viewers only need one
  //      subscription.
  // best-effort error handling matches the existing pattern: log
  // nothing, swallow the throw — the worst case is a desync that
  // self-heals on the host's next action.

  async function setPinnedTickersAndBroadcast(
    next: FakePumpFunToken[]
  ) {
    setPinnedTickers(next);
    if (!isHost) return;
    // Late-joiner snapshot — persist the new list before/in parallel
    // with the broadcast so a viewer who refreshes or joins shortly
    // after sees the updated bar.
    void persistPinnedState({ pinnedTickers: next });
    try {
      const channel = supabase.channel(`stream:${streamId}:layout`);
      await channel.subscribe();
      await channel.send({
        type: "broadcast",
        event: "pinned_tickers",
        payload: { tokens: next },
      });
      await supabase.removeChannel(channel);
    } catch {
      // best-effort
    }
  }

  async function setPinnedTickerAddressesAndBroadcast(next: Set<string>) {
    setPinnedTickerAddresses(next);
    if (!isHost) return;
    // Persist as an array — same shape as the broadcast payload, and
    // the column treats it as the canonical wire format (the parser
    // rehydrates to a Set on read).
    void persistPinnedState({
      pinnedTickerAddresses: Array.from(next),
    });
    try {
      const channel = supabase.channel(`stream:${streamId}:layout`);
      await channel.subscribe();
      await channel.send({
        type: "broadcast",
        event: "pinned_ticker_addresses",
        // Sets aren't JSON-serializable; ship as an array, rehydrate
        // on the receiving end (see the matching `.on("broadcast",
        // { event: "pinned_ticker_addresses" }, ...)` handler above).
        payload: { addresses: Array.from(next) },
      });
      await supabase.removeChannel(channel);
    } catch {
      // best-effort
    }
  }

  async function setOverlayTickerAndBroadcast(
    t: FakePumpFunToken | null
  ) {
    setOverlayTicker(t);
    if (!isHost) return;
    void persistPinnedState({ overlayTicker: t });
    try {
      const channel = supabase.channel(`stream:${streamId}:layout`);
      await channel.subscribe();
      await channel.send({
        type: "broadcast",
        event: "overlay_ticker",
        payload: { token: t },
      });
      await supabase.removeChannel(channel);
    } catch {
      // best-effort
    }
  }

  // Collection broadcasters — mirror the ticker pair above. Same
  // best-effort error handling, same isHost gate, same parallel
  // PUT-then-broadcast shape so late joiners hydrate from the
  // persisted snapshot and live viewers fan out via realtime.

  async function setPinnedCollectionsAndBroadcast(
    next: MagicEdenCollection[]
  ) {
    setPinnedCollections(next);
    if (!isHost) return;
    void persistPinnedState({ pinnedCollections: next });
    try {
      const channel = supabase.channel(`stream:${streamId}:layout`);
      await channel.subscribe();
      await channel.send({
        type: "broadcast",
        event: "pinned_collections",
        payload: { collections: next },
      });
      await supabase.removeChannel(channel);
    } catch {
      // best-effort
    }
  }

  async function setOverlayCollectionAndBroadcast(
    c: MagicEdenCollection | null
  ) {
    setOverlayCollection(c);
    if (!isHost) return;
    void persistPinnedState({ overlayCollection: c });
    try {
      const channel = supabase.channel(`stream:${streamId}:layout`);
      await channel.subscribe();
      await channel.send({
        type: "broadcast",
        event: "overlay_collection",
        payload: { collection: c },
      });
      await supabase.removeChannel(channel);
    } catch {
      // best-effort
    }
  }

  // Presale broadcasters — mirror the collection pair above. Same
  // best-effort error handling, same isHost gate, same parallel
  // PUT-then-broadcast shape. Loose-typed (`any[]` / `any | null`)
  // until the real card type ships — when it does, swap `any` here
  // for the concrete type and the rest of the wiring stays put.

  async function setPinnedPresalesAndBroadcast(next: any[]) {
    setPinnedPresales(next);
    if (!isHost) return;
    void persistPinnedState({ pinnedPresales: next });
    try {
      const channel = supabase.channel(`stream:${streamId}:layout`);
      await channel.subscribe();
      await channel.send({
        type: "broadcast",
        event: "pinned_presales",
        payload: { presales: next },
      });
      await supabase.removeChannel(channel);
    } catch {
      // best-effort
    }
  }

  async function setOverlayPresaleAndBroadcast(p: any | null) {
    setOverlayPresale(p);
    if (!isHost) return;
    void persistPinnedState({ overlayPresale: p });
    try {
      const channel = supabase.channel(`stream:${streamId}:layout`);
      await channel.subscribe();
      await channel.send({
        type: "broadcast",
        event: "overlay_presale",
        payload: { presale: p },
      });
      await supabase.removeChannel(channel);
    } catch {
      // best-effort
    }
  }

  // ── Pinned Max-AI response broadcasters ─────────────────────────
  // Same shape as the presale broadcaster. The full list is shipped
  // on each pin so receivers can overwrite their local array (no
  // diffing required). `setPinnedMaxResponsesAndBroadcast` is the
  // low-level "set the array to this" function. (This used to point at
  // `pinMaxResponse` / `unpinMaxResponse` as the higher-level helpers —
  // neither exists; the real pair is this function and
  // setOverlayMaxResponseAndBroadcast below.)
  async function setPinnedMaxResponsesAndBroadcast(
    next: PinnedMaxResponse[]
  ) {
    setPinnedMaxResponses(next);
    if (!isHost) return;
    void persistPinnedState({ pinnedMaxResponses: next });
    try {
      const channel = supabase.channel(`stream:${streamId}:layout`);
      await channel.subscribe();
      await channel.send({
        type: "broadcast",
        event: "pinned_max_responses",
        payload: { responses: next },
      });
      await supabase.removeChannel(channel);
    } catch {
      // best-effort
    }
  }

  // Overlay broadcaster — mirrors the ticker/collection/presale
  // overlay handlers. Setting a response here paints a floating
  // bubble on the video pane showing the full Q&A; null clears it.
  async function setOverlayMaxResponseAndBroadcast(
    r: PinnedMaxResponse | null
  ) {
    setOverlayMaxResponse(r);
    if (!isHost) return;
    void persistPinnedState({ overlayMaxResponse: r });
    try {
      const channel = supabase.channel(`stream:${streamId}:layout`);
      await channel.subscribe();
      await channel.send({
        type: "broadcast",
        event: "overlay_max_response",
        payload: { response: r },
      });
      await supabase.removeChannel(channel);
    } catch {
      // best-effort
    }
  }

  // Handler used by the bridge prop — invoked from the MaxCoPilotDrawer
  // (via StreamRoom) when the user picks "Pin response" from a Max
  // bubble's 3-dot menu. Builds the canonical `PinnedMaxResponse`
  // shape, prepends it so the carousel scroll-reset effect lands it
  // on the visible page immediately, and fans out via the broadcaster.
  const pinnedMaxResponsesRef = useRef(pinnedMaxResponses);
  useEffect(() => {
    pinnedMaxResponsesRef.current = pinnedMaxResponses;
  }, [pinnedMaxResponses]);
  const handlePinMaxResponse = useCallback(
    (msg: { id: string; body: string; question: string | null }) => {
      const pin: PinnedMaxResponse = {
        id: `pin-max-${Date.now()}-${Math.random()
          .toString(36)
          .slice(2, 8)}`,
        question: msg.question,
        response: msg.body,
        timestamp: Date.now(),
      };
      // Read latest list off the ref so this callback identity is
      // stable across renders (no closure capture of stale state).
      const next = [pin, ...pinnedMaxResponsesRef.current];
      void setPinnedMaxResponsesAndBroadcast(next);
    },
    // setPinnedMaxResponsesAndBroadcast is a function declaration
    // — stable identity across renders.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );
  // Unpin helper — same broadcaster, list with the id filtered out.
  // Exposed via the same registration prop for future "Unpin" menu
  // items on the card itself.
  const handleUnpinMaxResponse = useCallback((id: string) => {
    const next = pinnedMaxResponsesRef.current.filter((r) => r.id !== id);
    void setPinnedMaxResponsesAndBroadcast(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Register / unregister the pin handler with the parent so its
  // drawer can call into us. Pass null on cleanup to neutralize a
  // stale ref. The unpin helper isn't wired yet — that comes when
  // the card's 3-dot menu lands.
  useEffect(() => {
    if (!registerPinMaxResponseHandler) return;
    registerPinMaxResponseHandler(handlePinMaxResponse);
    return () => {
      registerPinMaxResponseHandler(null);
    };
  }, [registerPinMaxResponseHandler, handlePinMaxResponse]);

  async function refetch() {
    const res = await fetch(`/api/streams/${streamId}`);
    const data = await res.json();
    if (!data.stream) return;
    setHosts(
      data.stream.hosts.map((h: any) => ({
        userId: h.user.id,
        username: h.user.username,
        displayName: h.user.displayName,
        avatarUrl: h.user.avatarUrl,
        isCreator: h.user.id === data.stream.creatorId,
      }))
    );
    setPendingInvites(
      (data.stream.coHostInvites ?? []).map((i: any) => ({
        id: i.id,
        userId: i.invitedUser.id,
        username: i.invitedUser.username,
        displayName: i.invitedUser.displayName,
        avatarUrl: i.invitedUser.avatarUrl,
      }))
    );
    setSpeakRequests(
      (data.stream.speakRequests ?? []).map((r: any) => ({
        id: r.id,
        kind: r.kind,
        user: r.user,
        isMine: r.userId === currentUser.id,
      }))
    );
  }

  async function exitSpace() {
    await room?.disconnect();
    router.push("/streams");
  }

  async function endSpace() {
    if (!confirm("End this space for everyone?")) return;
    setBusy(true);
    try {
      await fetch(`/api/streams/${streamId}/end`, { method: "POST" });
      await room?.disconnect();
      router.push("/streams");
    } finally {
      setBusy(false);
    }
  }

  // Last error surfaced from a mic toggle attempt. Renders as an
  // amber toast above the action bar so the user can see WHY the
  // unmute failed instead of clicking into the void. Cleared
  // automatically a few seconds after it's set.
  const [micError, setMicError] = useState<string | null>(null);
  useEffect(() => {
    if (!micError) return;
    const t = setTimeout(() => setMicError(null), 6000);
    return () => clearTimeout(t);
  }, [micError]);

  async function toggleMic() {
    // ── DEBUG: bright console log on every click so the user can
    // see in DevTools exactly which gate fires, even if the on-screen
    // toast doesn't render for some reason (z-index, container scope,
    // etc.). Remove the `[mic] ▶` lines once L3 testing is unblocked.
    console.log(
      `%c[mic] ▶ toggleMic called`,
      "color: white; background: #2563eb; font-weight: bold; padding: 2px 6px; border-radius: 3px;",
      {
        hasLocalParticipant: !!localParticipant,
        currentMicState: micOn,
        canPublish: localParticipant?.permissions?.canPublish ?? null,
        identity: localParticipant?.identity ?? null,
      }
    );

    if (!localParticipant) {
      console.warn(
        "[mic] localParticipant is null — LiveKit hasn't connected yet"
      );
      setMicError("Not connected to the room yet — try again in a moment.");
      return;
    }
    // Token gate — if the LiveKit token wasn't minted with
    // `canPublish: true`, the server will reject the publish
    // attempt anyway. Catching it here gives a clearer message
    // than the underlying SDK error.
    const canPublish =
      localParticipant.permissions?.canPublish ?? true;
    if (!canPublish) {
      console.warn(
        `[mic] BLOCKED — canPublish=false on the issued token. The /api/streams/[id]/token POST was sent with asHost=false (or verifiedHost resolved false on the server). Hard-refresh the page to re-mint with publish rights.`,
        { permissions: localParticipant.permissions }
      );
      setMicError(
        "This room doesn't allow you to publish audio. Refresh the page if you were just promoted to host."
      );
      return;
    }
    try {
      console.log(
        `[mic] calling setMicrophoneEnabled(${!micOn}) on identity=${localParticipant.identity}`
      );
      await localParticipant.setMicrophoneEnabled(!micOn);
      console.log(
        `%c[mic] ✓ setMicrophoneEnabled succeeded — micOn is now ${!micOn}`,
        "color: white; background: #16a34a; font-weight: bold; padding: 2px 6px; border-radius: 3px;"
      );
      // Success → clear any stale error from a previous attempt.
      setMicError(null);
    } catch (err: unknown) {
      console.error("[mic] ✗ setMicrophoneEnabled threw:", err);
      // Most likely a browser permission rejection (NotAllowedError)
      // or a missing capture device (NotFoundError). Surface a
      // human-readable string and keep the full error in the
      // console for debugging.
      const e = err as { name?: string; message?: string };
      let msg = "Couldn't turn on the microphone.";
      if (e?.name === "NotAllowedError") {
        msg =
          "Microphone permission was blocked. Open the site settings in your browser and allow microphone access, then try again.";
      } else if (e?.name === "NotFoundError") {
        msg =
          "No microphone was found on this device. Plug in a mic (or grant access to a built-in one) and try again.";
      } else if (e?.name === "NotReadableError") {
        msg =
          "Your microphone is in use by another app. Close the other app and try again.";
      } else if (e?.message) {
        msg = `Couldn't turn on the microphone: ${e.message}`;
      }
      setMicError(msg);
    }
  }
  async function toggleCam() {
    if (!localParticipant) return;

    if (camOn) {
      // CAMERA OFF — unpublish the watermarked track and tear down
      // the canvas compositor / raw camera. Falls back to the
      // built-in `setCameraEnabled(false)` on the off-chance the
      // current camera publication wasn't created via our
      // watermarker (e.g. a previous session that landed before
      // this code shipped, or a manual publish from another tab).
      const handle = watermarkedCameraRef.current;
      if (handle) {
        try {
          await localParticipant.unpublishTrack(handle.track, true);
        } catch {
          /* track may already be gone — proceed to teardown */
        }
        handle.stop();
        watermarkedCameraRef.current = null;
      } else {
        await localParticipant.setCameraEnabled(false);
      }
      return;
    }

    // CAMERA ON — bake the Σ + "SIGMA" watermark into the camera
    // feed BEFORE publishing. The canvas compositor draws every
    // frame with the watermark in the bottom-right at 35% opacity,
    // and what we publish is the canvas-captured stream — not the
    // raw camera. This means recordings, LiveKit egress, and any
    // multistream destination (X / TikTok / Instagram) all receive
    // the watermark as part of the encoded video bytes; there's no
    // way to strip it short of a manual re-encode + crop.
    try {
      const handle = await acquireWatermarkedCameraTrack();
      watermarkedCameraRef.current = handle;
      await localParticipant.publishTrack(handle.track, {
        source: Track.Source.Camera,
      });
    } catch (err) {
      // If the canvas/captureStream path fails (very old browser,
      // permissions denied, etc.) fall back to LiveKit's built-in
      // camera publish so the host can still go on video — they
      // just won't have the watermark. The UI overlay safety net is
      // gone since this baked path is supposed to be the source of
      // truth, so a console error here is the canary that brand
      // protection regressed for that publisher.
      console.error("[livekit-watermark] falling back to plain camera:", err);
      watermarkedCameraRef.current = null;
      await localParticipant.setCameraEnabled(true);
    }
  }

  async function inviteCoHost(identity: string) {
    setInviteTargetIdentity(null);
    setBusy(true);
    try {
      const userRes = await fetch(
        `/api/users/search?q=${encodeURIComponent(identity)}&limit=5`
      );
      const ud = await userRes.json();
      const target = (ud.users ?? []).find((u: any) => u.username === identity);
      // Used to `throw`, which with only a `finally` became an unhandled
      // rejection: the button un-busied and nothing told the host why.
      if (!target) {
        toast(`Couldn't find @${identity}.`);
        return;
      }
      const res = await fetch(`/api/streams/${streamId}/cohost-invites`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ userId: target.id }),
      });
      if (!res.ok) {
        // A toast, not alert(): alert() blocks the tab mid-room and printed
        // raw codes like MAX_HOSTS_REACHED.
        const data = (await res.json().catch(() => ({}))) as ApiErrorBody;
        toast(apiErrorMessage(data, COHOST_INVITE_ERRORS, "Couldn't send the invite. Try again."));
      } else {
        await refetch();
      }
    } catch {
      toast("Couldn't reach the server. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  async function removeCoHost(userId: string) {
    if (!confirm("Remove this co-host?")) return;
    await fetch(`/api/streams/${streamId}/hosts/${userId}`, { method: "DELETE" });
  }

  async function toggleSpeakRequest(kind: "HAND" | "SPEAK") {
    const existing = speakRequests.find((r) => r.kind === kind && r.isMine);
    if (existing) {
      await fetch(`/api/streams/${streamId}/requests/${existing.id}`, {
        method: "DELETE",
      });
      setSpeakRequests((prev) => prev.filter((r) => r.id !== existing.id));
    } else {
      const res = await fetch(`/api/streams/${streamId}/requests`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ kind }),
      });
      if (res.ok) await refetch();
    }
  }

  async function promoteRequest(reqId: string) {
    await fetch(`/api/streams/${streamId}/requests/${reqId}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "promote" }),
    });
    setShowRequestsPanel(false);
  }

  async function dismissRequest(reqId: string) {
    await fetch(`/api/streams/${streamId}/requests/${reqId}`, {
      method: "DELETE",
    });
    setSpeakRequests((prev) => prev.filter((r) => r.id !== reqId));
  }

  // Trade view — token search + Pump.fun chart on the right, host on
  // the left, chat below. Renders before the podcast branch so the
  // dedicated TradeViewLayout owns the entire viewport, the same way
  // podcastView does. Top bar mirrors podcast's so the LIVE pill,
  // title, listener pill, hearts, and view selector stay consistent.
  if (tradeView) {
    return (
      <>
        {/* Mobile redesign — full-bleed dedicated layout. Hidden on lg+
            so the existing desktop tree below keeps its current look. */}
        <div className="lg:hidden">
          <MobileLiveLayout
            streamId={streamId}
            title={title}
            viewMode={viewMode}
            setViewMode={setViewModeAndBroadcast}
            isCreator={isCreator}
            isHost={isHost}
            currentUser={currentUser}
            creator={creator}
            coHosts={coHosts}
            hosts={hosts}
            cameraTrackByIdentity={cameraTrackByIdentity}
            hostMicByIdentity={hostMicByIdentity}
            listenerCount={listenerCount}
            heartTotal={heartTotal}
            laughTotal={laughTotal}
            thumbsDownTotal={thumbsDownTotal}
            tapHeart={tapHeart}
            tapLaugh={tapLaugh}
            tapThumbsDown={tapThumbsDown}
            roomHearts={roomHearts}
            roomLaughs={roomLaughs}
            roomThumbsDown={roomThumbsDown}
            micOn={micOn}
            toggleMic={toggleMic}
            camOn={camOn}
            toggleCam={toggleCam}
            myRequestPending={myRequestToSpeak}
            toggleSpeakRequest={() => toggleSpeakRequest("SPEAK")}
            endSpace={endSpace}
            busy={busy}
            tradeToken={tradeToken}
            setTradeToken={setTradeTokenAndBroadcast}
            // Pinned ticker bar — every viewer reads the same list,
            // but only stage participants can mutate it. Setters are
            // undefined for listeners so MobileLiveLayout hides the
            // Pin / Unpin / Overlay affordances entirely.
            pinnedTickers={pinnedTickers}
            setPinnedTickers={
              isHost ? setPinnedTickersAndBroadcast : undefined
            }
            pinnedTickerAddresses={pinnedTickerAddresses}
            setPinnedTickerAddresses={
              isHost ? setPinnedTickerAddressesAndBroadcast : undefined
            }
            overlayTicker={overlayTicker}
            setOverlayTicker={
              isHost ? setOverlayTickerAndBroadcast : undefined
            }
            // Pinned NFT collection bar — mirrors the ticker wiring
            // above. Setters host-gated so listeners read the synced
            // state without seeing the Pin / Overlay UI on the
            // collection search results.
            pinnedCollections={pinnedCollections}
            setPinnedCollections={
              isHost ? setPinnedCollectionsAndBroadcast : undefined
            }
            overlayCollection={overlayCollection}
            setOverlayCollection={
              isHost ? setOverlayCollectionAndBroadcast : undefined
            }
            // Pinned Presale / Prediction cards — mirrors the
            // collection wiring above. Loose-typed (`any[]` /
            // `any | null`) until the real card type ships; the
            // data-layer wiring is in place so the UI plug-in
            // is one render-tree change later.
            pinnedPresales={pinnedPresales}
            setPinnedPresales={
              isHost ? setPinnedPresalesAndBroadcast : undefined
            }
            overlayPresale={overlayPresale}
            setOverlayPresale={
              isHost ? setOverlayPresaleAndBroadcast : undefined
            }
            // Pinned PredictionMarket ids — gated to hosts (only
            // they can pin to the room; listeners just see what's
            // pinned). Local-only for v1; persistence + broadcast
            // wire-up ships with the overlay component.
            pinnedPredictionMarkets={pinnedPredictionMarkets}
            setPinnedPredictionMarkets={
              isHost ? setPinnedPredictionMarkets : undefined
            }
            // Pinned Max-AI responses — read-only list here;
            // pins originate from the MaxCoPilotDrawer's 3-dot
            // menu (via StreamRoom's ref). The overlay setter
            // wires the card's own 3-dot menu "Overlay" action
            // through to the broadcaster.
            pinnedMaxResponses={pinnedMaxResponses}
            overlayMaxResponse={overlayMaxResponse}
            setOverlayMaxResponse={
              isHost ? setOverlayMaxResponseAndBroadcast : undefined
            }
            hostUsername={hostUsername}
            hostReferralCode={hostReferralCode}
            hostWalletAddress={hostWalletAddress}
            hostEthereumAddress={hostEthereumAddress}
            charityWalletAddress={charityWalletAddress}
            hostIsVerified={hostIsVerified}
            hostBadges={hostBadges}
            coPilotEnabled={coPilotEnabled}
            onToggleCoPilot={isHost ? handleToggleCoPilot : undefined}
            onOpenMaxLoreEditor={
              isHost ? handleOpenLoreEditor : undefined
            }
            loreDrawerOpen={maxLoreModalOpen}
            stageChatOpen={stageChatOpen}
            coPilotDrawerOpen={coPilotDrawerOpen}
            suppressInRoomActionBar={suppressInRoomActionBar}
            maxIsSpeaking={maxIsSpeaking}
            coPilotContext={coPilotContextState || null}
            onOpenMaxCoPilotChat={onOpenMaxCoPilotChat}
          />
        </div>

      <div className="hidden lg:flex flex-col h-screen bg-ink-900 relative overflow-hidden">
        <FloatingReactionsOverlay
          hearts={roomHearts}
          laughs={roomLaughs}
          thumbsDown={roomThumbsDown}
          fontSize={24}
        />

        {/* Slim top bar — same pattern as podcast view */}
        <div className="shrink-0 px-4 py-3 flex items-center gap-3 border-b border-ink-700">
          <span
            className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-ink-600 text-white text-[10px] font-extrabold tracking-wider shrink-0"
            style={{
              boxShadow:
                "0 0 6px rgba(74, 222, 128, 0.6), 0 0 12px rgba(74, 222, 128, 0.35)",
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
          <h1 className="text-xl font-extrabold text-white tracking-tight truncate max-w-[28%]">
            {title}
          </h1>
          <span className="ml-auto text-[11px] text-ink-300 inline-flex items-center gap-1.5">
            <Headphones size={11} />
            {formatCount(listenerCount)}
          </span>
          <span
            className="text-[11px] text-pink-300 inline-flex items-center gap-1"
            title={`${heartTotal.toLocaleString()} hearts`}
            style={{
              textShadow: "0 0 6px rgba(244, 114, 182, 0.45)",
            }}
          >
            <Heart size={11} fill="currentColor" />
            {formatCount(heartTotal)}
          </span>
          {isCreator && (
            <ViewModeSelector
              value={viewMode}
              onChange={setViewModeAndBroadcast}
            />
          )}
        </div>

        {/* Trade body — fills the rest of the viewport */}
        <div className="flex-1 min-h-0">
          <TradeViewLayout
            streamId={streamId}
            host={creator ?? hosts[0] ?? {
              userId: currentUser.id,
              username: currentUser.username,
              displayName: currentUser.displayName ?? null,
              avatarUrl: null,
              isCreator: false,
            }}
            hostTrackRef={
              creator ? cameraTrackByIdentity.get(creator.username) ?? null : null
            }
            canPickToken={isCreator}
            selectedToken={tradeToken}
            onSelectToken={setTradeTokenAndBroadcast}
            currentUser={currentUser}
          />
        </div>
      </div>
      </>
    );
  }

  // Podcast view — full-screen camera grid up top, slim chat strip below,
  // controls anchored at the bottom between the global Σ + Post FABs.
  if (podcastView) {
    const stageHosts = [creator, ...coHosts.slice(0, 3)].filter(
      Boolean
    ) as HostInfo[];
    const tileCount = Math.max(stageHosts.length, 1);
    // Tile grid layout — adapts to guest count so the host always reads
    // as the centerpiece:
    //   1 person     : full-bleed hero
    //   1 host + 1   : asymmetric — host LEFT 60%, guest RIGHT 40%
    //   1 host + 2   : host LEFT (full height), 2 guests stacked RIGHT
    //   1 host + 3+  : 2×2 grid (cap matches the 4-host schema cap)
    // The first tile (creator) gets the special spanning treatment in
    // the 3-tile case via tileSpanClass below.
    const tileGridClass =
      tileCount === 1
        ? "grid-cols-1 grid-rows-1"
        : tileCount === 2
          ? "grid-cols-[3fr_2fr] grid-rows-1"
          : tileCount === 3
            ? "grid-cols-[3fr_2fr] grid-rows-2"
            : "grid-cols-2 grid-rows-2";
    // For the 3-tile case the host (index 0) needs to span both rows in
    // the LEFT column so the two guests can stack on the RIGHT.
    const tileSpanClass = (idx: number) =>
      tileCount === 3 && idx === 0 ? "row-span-2" : "";

    return (
      <>
        {/* Mobile redesign — full-bleed Podcast layout. Hidden on lg+. */}
        <div className="lg:hidden">
          <MobileLiveLayout
            streamId={streamId}
            title={title}
            viewMode={viewMode}
            setViewMode={setViewModeAndBroadcast}
            isCreator={isCreator}
            isHost={isHost}
            currentUser={currentUser}
            creator={creator}
            coHosts={coHosts}
            hosts={hosts}
            cameraTrackByIdentity={cameraTrackByIdentity}
            hostMicByIdentity={hostMicByIdentity}
            listenerCount={listenerCount}
            heartTotal={heartTotal}
            laughTotal={laughTotal}
            thumbsDownTotal={thumbsDownTotal}
            tapHeart={tapHeart}
            tapLaugh={tapLaugh}
            tapThumbsDown={tapThumbsDown}
            roomHearts={roomHearts}
            roomLaughs={roomLaughs}
            roomThumbsDown={roomThumbsDown}
            micOn={micOn}
            toggleMic={toggleMic}
            camOn={camOn}
            toggleCam={toggleCam}
            myRequestPending={myRequestToSpeak}
            toggleSpeakRequest={() => toggleSpeakRequest("SPEAK")}
            endSpace={endSpace}
            busy={busy}
            tradeToken={tradeToken}
            setTradeToken={setTradeTokenAndBroadcast}
            // Pinned ticker bar — see the AUDIO call site above for
            // the full rationale. Same wiring; same isHost gate on
            // the setters so listeners can't pin or overlay.
            pinnedTickers={pinnedTickers}
            setPinnedTickers={
              isHost ? setPinnedTickersAndBroadcast : undefined
            }
            pinnedTickerAddresses={pinnedTickerAddresses}
            setPinnedTickerAddresses={
              isHost ? setPinnedTickerAddressesAndBroadcast : undefined
            }
            overlayTicker={overlayTicker}
            setOverlayTicker={
              isHost ? setOverlayTickerAndBroadcast : undefined
            }
            // Pinned NFT collection bar — mirrors the ticker wiring
            // above. Setters host-gated so listeners read the synced
            // state without seeing the Pin / Overlay UI on the
            // collection search results.
            pinnedCollections={pinnedCollections}
            setPinnedCollections={
              isHost ? setPinnedCollectionsAndBroadcast : undefined
            }
            overlayCollection={overlayCollection}
            setOverlayCollection={
              isHost ? setOverlayCollectionAndBroadcast : undefined
            }
            // Pinned Presale / Prediction cards — mirrors the
            // collection wiring above. Loose-typed (`any[]` /
            // `any | null`) until the real card type ships; the
            // data-layer wiring is in place so the UI plug-in
            // is one render-tree change later.
            pinnedPresales={pinnedPresales}
            setPinnedPresales={
              isHost ? setPinnedPresalesAndBroadcast : undefined
            }
            overlayPresale={overlayPresale}
            setOverlayPresale={
              isHost ? setOverlayPresaleAndBroadcast : undefined
            }
            // Pinned PredictionMarket ids — gated to hosts (only
            // they can pin to the room; listeners just see what's
            // pinned). Local-only for v1; persistence + broadcast
            // wire-up ships with the overlay component.
            pinnedPredictionMarkets={pinnedPredictionMarkets}
            setPinnedPredictionMarkets={
              isHost ? setPinnedPredictionMarkets : undefined
            }
            // Pinned Max-AI responses — read-only list here;
            // pins originate from the MaxCoPilotDrawer's 3-dot
            // menu (via StreamRoom's ref). The overlay setter
            // wires the card's own 3-dot menu "Overlay" action
            // through to the broadcaster.
            pinnedMaxResponses={pinnedMaxResponses}
            overlayMaxResponse={overlayMaxResponse}
            setOverlayMaxResponse={
              isHost ? setOverlayMaxResponseAndBroadcast : undefined
            }
            hostUsername={hostUsername}
            hostReferralCode={hostReferralCode}
            hostWalletAddress={hostWalletAddress}
            hostEthereumAddress={hostEthereumAddress}
            charityWalletAddress={charityWalletAddress}
            hostIsVerified={hostIsVerified}
            hostBadges={hostBadges}
            coPilotEnabled={coPilotEnabled}
            onToggleCoPilot={isHost ? handleToggleCoPilot : undefined}
            onOpenMaxLoreEditor={
              isHost ? handleOpenLoreEditor : undefined
            }
            loreDrawerOpen={maxLoreModalOpen}
            stageChatOpen={stageChatOpen}
            coPilotDrawerOpen={coPilotDrawerOpen}
            suppressInRoomActionBar={suppressInRoomActionBar}
            maxIsSpeaking={maxIsSpeaking}
            coPilotContext={coPilotContextState || null}
            onOpenMaxCoPilotChat={onOpenMaxCoPilotChat}
          />
        </div>

      <div className="hidden lg:flex flex-col h-screen bg-ink-900 relative overflow-hidden">
        {/* Host info — centered at the very top, layered above the top bar
            so it reads as the canonical "this is the host" affordance.
            Small `top-5` offset gives the chip a bit of breathing room
            below the viewport edge without pushing it down meaningfully. */}
        <HostInfoPanel
          className="absolute top-5 left-1/2 -translate-x-1/2"
          streamId={streamId}
          username={hostUsername}
          referralCode={hostReferralCode}
          walletAddress={hostWalletAddress}
          ethereumAddress={hostEthereumAddress}
          charityWalletAddress={charityWalletAddress}
          isVerified={hostIsVerified}
          badges={hostBadges}
          isCreator={isCreator}
        />
        {/* Floating reactions — hearts + laughs + thumbs-downs sail
            across the entire podcast view. Pointer-events-none so taps
            still hit the underlying controls. */}
        <FloatingReactionsOverlay
          hearts={roomHearts}
          laughs={roomLaughs}
          thumbsDown={roomThumbsDown}
          fontSize={28}
        />

        {/* Slim top bar — LIVE pill + title pinned LEFT, listener count
            and ≡ menu pinned RIGHT. Center space stays clear so the
            floating Host Info chip can sit cleanly on top. */}
        <div className="shrink-0 px-4 py-3 flex items-center gap-3 border-b border-ink-700">
          <span
            className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-ink-600 text-white text-[10px] font-extrabold tracking-wider shrink-0"
            style={{
              boxShadow:
                "0 0 6px rgba(74, 222, 128, 0.6), 0 0 12px rgba(74, 222, 128, 0.35)",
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
          <h1 className="text-xl font-extrabold text-white tracking-tight truncate max-w-[28%]">
            {title}
          </h1>
          <span className="ml-auto text-[11px] text-ink-300 inline-flex items-center gap-1.5">
            <Headphones size={11} />
            {formatCount(listenerCount)}
          </span>
          <span
            className="text-[11px] text-pink-300 inline-flex items-center gap-1"
            title={`${heartTotal.toLocaleString()} hearts`}
            style={{
              textShadow: "0 0 6px rgba(244, 114, 182, 0.45)",
            }}
          >
            <Heart size={11} fill="currentColor" />
            {formatCount(heartTotal)}
          </span>
          {isCreator && (
            <ViewModeSelector
              value={viewMode}
              onChange={setViewModeAndBroadcast}
              compact
            />
          )}
        </div>

        {/* Camera area — hero of the page. flex-[7] paired with chat
            flex-[3] gives the video a dominant ~60–65% of the screen and
            the chat a substantial ~25% secondary band. The grid stretches
            edge-to-edge so the camera fills the whole slot instead of
            sitting in a centered square with empty horizontal margins. */}
        <div className="flex-[7] min-h-0 px-3 py-3 flex">
          <div
            className={cn(
              "grid gap-3 w-full h-full",
              tileGridClass
            )}
          >
            {stageHosts.map((h, idx) => {
              const trackRef = cameraTrackByIdentity.get(h.username);
              const spanCls = tileSpanClass(idx);
              if (trackRef) {
                return (
                  <div key={h.userId} className={cn(spanCls, "min-h-0")}>
                    <HostVideoTile
                      host={h}
                      trackRef={trackRef}
                      showRemove={isCreator && !h.isCreator}
                      onRemove={() => removeCoHost(h.userId)}
                      isLocal={h.username === currentUser.username}
                      onToggleCamera={toggleCam}
                    />
                  </div>
                );
              }
              return (
                <div
                  key={h.userId}
                  className={cn(
                    "relative bg-ink-800 rounded-2xl overflow-hidden border-2 border-white/40 flex items-center justify-center min-h-0",
                    spanCls
                  )}
                  style={{
                    boxShadow:
                      "0 0 0 1px rgba(255,255,255,0.08), 0 8px 24px rgba(0,0,0,0.45)",
                  }}
                >
                  <Avatar
                    src={h.avatarUrl}
                    alt={h.username}
                    size={160}
                    className="!rounded-2xl"
                  />
                  {/* Bottom-left identity chip — @handle + BadgeRow
                      (which auto-renders the gold check for founders +
                      any org / affiliate badges) + Host / Co-Host
                      label. Matches the camera-on tile so the chip
                      reads identically regardless of camera state. */}
                  <div className="absolute bottom-2 left-2 bg-black/70 rounded-md px-2 py-1">
                    <div className="flex items-center gap-1">
                      <span className="text-[11px] font-bold text-white truncate">
                        @{h.username}
                      </span>
                      {h.badges && h.badges.length > 0 && (
                        <BadgeRow badges={h.badges} size={12} />
                      )}
                    </div>
                    <div className="text-[10px] text-ink-300">
                      {h.isCreator ? "Host" : "Co-Host"}
                    </div>
                  </div>
                </div>
              );
            })}
            {/* Empty seats — keeps the 2×2 grid balanced when fewer than
                4 hosts are on stage. Skipped for the asymmetric 2/3-tile
                layouts since those don't need a placeholder. */}
            {tileCount === 4 &&
              Array.from({ length: 4 - stageHosts.length }).map((_, i) => (
                <div
                  key={`empty-${i}`}
                  className="rounded-2xl border border-dashed border-ink-600 bg-ink-800/30 flex items-center justify-center text-ink-500 text-[10px] uppercase font-bold min-h-0"
                >
                  Open
                </div>
              ))}
          </div>
        </div>

        {/* Chat — flex-[3] gives chat a substantial ~25% slice of the
            vertical space (paired with camera at flex-[7]). ChatPanel
            handles its own internal scroll so the visible window stays
            bounded but the history can hold 200+ messages comfortably.

            We mount a JoinRequestStrip directly above the chat so the
            host can approve / dismiss inline without leaving the room.
            Non-hosts get a "Request to join cameras" CTA at the top of
            the same strip. */}
        <div className="flex-[3] min-h-0 border-t border-ink-700 px-2 sm:px-3 pt-1 flex flex-col">
          <JoinRequestStrip
            isCreator={isCreator}
            isHost={isHost}
            requests={speakRequests}
            myRequestPending={myRequestToSpeak}
            onRequest={() => toggleSpeakRequest("SPEAK")}
            onApprove={promoteRequest}
            onDismiss={dismissRequest}
          />
          <ChatPanel
            streamId={streamId}
            currentUser={currentUser}
            showHeader
          />
        </div>

        {/* Controls row — End / Mic / Hand / Request. Horizontal padding
            leaves room for the global Σ FAB on the left and Post FAB on
            the right (they sit at left-4/right-4 / lg:left-[17rem]/right-6). */}
        <div className="shrink-0 border-t border-ink-700 px-24 lg:px-[7rem] pt-3 pb-8 flex items-center justify-center gap-2 bg-black/95 relative">
          {/* Reaction bar — ❤️ 😂 👎. Hearts persist + award points;
              laughs and thumbs-downs are realtime-only. Same component
              renders in Audio + Stage + Podcast views. */}
          <ReactionBar
            size="md"
            heartTotal={heartTotal}
            laughTotal={laughTotal}
            thumbsDownTotal={thumbsDownTotal}
            onHeart={tapHeart}
            onLaugh={tapLaugh}
            onThumbsDown={tapThumbsDown}
          />
          {isCreator ? (
            <button
              onClick={endSpace}
              disabled={busy}
              className="h-10 px-4 rounded-full border border-white text-white bg-transparent text-xs font-bold hover:bg-ink-800 transition disabled:opacity-50"
            >
              End space
            </button>
          ) : (
            <button
              onClick={() => room?.disconnect().then(() => router.push("/streams"))}
              className="h-10 px-4 rounded-full border border-white text-white text-xs font-bold hover:bg-ink-800 transition inline-flex items-center gap-1.5"
            >
              <LogOut size={12} /> Leave
            </button>
          )}
          <button
            onClick={toggleMic}
            disabled={busy || !isHost}
            title={!isHost ? "Hosts only" : micOn ? "Mute" : "Unmute"}
            className={cn(
              "h-10 w-10 rounded-full inline-flex items-center justify-center transition border",
              micOn
                ? "bg-white text-black border-white"
                : "bg-ink-800 text-ink-300 border-ink-600 hover:bg-ink-700",
              !isHost && "opacity-50 cursor-not-allowed"
            )}
          >
            {micOn ? <Mic size={14} /> : <MicOff size={14} />}
          </button>
          {/* Camera toggle — sits right next to the mic. Hosts only. When
              off, the camera track is unpublished and the host tile falls
              back to the centered profile picture; when on, the live feed
              fills the tile via HostVideoTile. */}
          {isHost && (
            <button
              onClick={toggleCam}
              disabled={busy}
              title={camOn ? "Turn camera off" : "Turn camera on"}
              aria-label={camOn ? "Turn camera off" : "Turn camera on"}
              className={cn(
                "h-10 w-10 rounded-full inline-flex items-center justify-center transition border",
                camOn
                  ? "bg-white text-black border-white"
                  : "bg-ink-800 text-ink-300 border-ink-600 hover:bg-ink-700"
              )}
            >
              {camOn ? <Video size={14} /> : <VideoOff size={14} />}
            </button>
          )}
          {!isHost && (
            <>
              <button
                onClick={() => toggleSpeakRequest("HAND")}
                disabled={busy}
                title="Raise hand"
                className={cn(
                  "h-10 w-10 rounded-full inline-flex items-center justify-center transition border",
                  myHandUp
                    ? "bg-yellow-400 text-black border-yellow-400"
                    : "bg-ink-800 text-ink-300 border-ink-600 hover:bg-ink-700"
                )}
              >
                <Hand size={14} />
              </button>
              <button
                onClick={() => toggleSpeakRequest("SPEAK")}
                disabled={busy}
                title="Request to speak"
                className={cn(
                  "h-10 px-3 rounded-full text-xs font-bold inline-flex items-center gap-1.5 transition border",
                  myRequestToSpeak
                    ? "bg-white text-black border-white"
                    : "bg-ink-800 text-ink-300 border-ink-600 hover:bg-ink-700"
                )}
              >
                <Mic size={12} />
                {myRequestToSpeak ? "Requested" : "Request to speak"}
              </button>
            </>
          )}
        </div>
      </div>
      </>
    );
  }

  return (
    <>
      {/* ── Fixed-position overlays ─────────────────────────────────
          These two pieces (mic-error toast + Test Max Voice button)
          live OUTSIDE the layout tree because the actual room UI
          is rendered by `<MobileLiveLayout>` on every viewport, and
          we don't want to thread two new props through the whole
          tree just for these debug surfaces. Using `position: fixed`
          guarantees they're visible regardless of which return
          branch (`tradeView` / `podcastView` / default) is active
          and regardless of where MobileLiveLayout's own action bar
          lands.

          The button is intentionally NOT gated on `isHost` — the
          user wanted to validate Max's voice even when they're
          stuck as a listener (which is presumably how they ended
          up needing a "test" path in the first place). */}

      {/* Mic error toast — anchored to the top-center of the
          viewport so it doesn't fight with the action bar at the
          bottom. Auto-dismisses after 6s via the useEffect on
          `micError`. Renders for everyone so listeners ALSO see
          why their mic-related actions failed (e.g. if the mic
          gesture ever becomes audible on the listener path). */}
      {micError && (
        <div
          role="status"
          aria-live="polite"
          className="fixed top-3 left-1/2 -translate-x-1/2 z-[80] max-w-[92vw] sm:max-w-[480px] rounded-xl border border-amber-400/60 bg-amber-400/15 backdrop-blur text-amber-100 text-[13px] px-4 py-2.5 leading-snug shadow-2xl"
        >
          {micError}
        </div>
      )}

      {/* Audio + Stage — universal X Spaces layout that renders on BOTH
          mobile and desktop. The legacy desktop tree below is hidden
          (kept in source for diff context; will be removed in a follow-
          up cleanup).

          `forceMobileChrome={isDesktop}` — when the viewport matches
          lg+, the parent /streams/[id] page wraps this whole tree in
          a centered phone-frame modal (matching DesktopLiveRoomModal
          + TestAudioSpaceRoom). Inside that frame the layout MUST
          render its mobile chrome (2-button audio/video toggle in
          the top-right corner, condensed action bar, etc.) rather
          than the legacy 4-mode ViewModeSelector that was meant for
          full-width desktop renders. Same flag TestAudioSpaceRoom
          passes — keeping the two surfaces visually identical is
          the whole point. */}
      <div>
        <MobileLiveLayout
          forceMobileChrome={isDesktop}
          streamId={streamId}
          title={title}
          viewMode={viewMode}
          setViewMode={setViewModeAndBroadcast}
          isCreator={isCreator}
          isHost={isHost}
          currentUser={currentUser}
          creator={creator}
          coHosts={coHosts}
          hosts={hosts}
          cameraTrackByIdentity={cameraTrackByIdentity}
          hostMicByIdentity={hostMicByIdentity}
          listenerCount={listenerCount}
          heartTotal={heartTotal}
          laughTotal={laughTotal}
          thumbsDownTotal={thumbsDownTotal}
          tapHeart={tapHeart}
          tapLaugh={tapLaugh}
          tapThumbsDown={tapThumbsDown}
          roomHearts={roomHearts}
          roomLaughs={roomLaughs}
          roomThumbsDown={roomThumbsDown}
          micOn={micOn}
          toggleMic={toggleMic}
          camOn={camOn}
          toggleCam={toggleCam}
          myRequestPending={myRequestToSpeak}
          toggleSpeakRequest={() => toggleSpeakRequest("SPEAK")}
          endSpace={endSpace}
          busy={busy}
          tradeToken={tradeToken}
          setTradeToken={setTradeTokenAndBroadcast}
          // Pinned ticker bar — see the AUDIO call site for the
          // full rationale. Setters host-gated so listeners read
          // the synced state without seeing the Pin / Overlay UI.
          pinnedTickers={pinnedTickers}
          setPinnedTickers={
            isHost ? setPinnedTickersAndBroadcast : undefined
          }
          pinnedTickerAddresses={pinnedTickerAddresses}
          setPinnedTickerAddresses={
            isHost ? setPinnedTickerAddressesAndBroadcast : undefined
          }
          overlayTicker={overlayTicker}
          setOverlayTicker={
            isHost ? setOverlayTickerAndBroadcast : undefined
          }
          // Pinned NFT collection bar — mirrors the ticker wiring
          // above. Setters host-gated so listeners read the synced
          // state without seeing the Pin / Overlay UI on the
          // collection search results.
          pinnedCollections={pinnedCollections}
          setPinnedCollections={
            isHost ? setPinnedCollectionsAndBroadcast : undefined
          }
          overlayCollection={overlayCollection}
          setOverlayCollection={
            isHost ? setOverlayCollectionAndBroadcast : undefined
          }
          // Pinned Presale / Prediction cards — mirrors the
          // collection wiring above. Loose-typed (`any[]` /
          // `any | null`) until the real card type ships.
          pinnedPresales={pinnedPresales}
          setPinnedPresales={
            isHost ? setPinnedPresalesAndBroadcast : undefined
          }
          overlayPresale={overlayPresale}
          setOverlayPresale={
            isHost ? setOverlayPresaleAndBroadcast : undefined
          }
          // Pinned PredictionMarket ids — local-only state for v1.
          // See the matching block at the other MobileLiveLayout
          // call sites for the full rationale.
          pinnedPredictionMarkets={pinnedPredictionMarkets}
          setPinnedPredictionMarkets={
            isHost ? setPinnedPredictionMarkets : undefined
          }
          // Pinned Max-AI responses — see note in the other call
          // sites above. Pins originate from the drawer's 3-dot
          // menu; the overlay setter wires the card's own 3-dot
          // menu through to the broadcaster.
          pinnedMaxResponses={pinnedMaxResponses}
          overlayMaxResponse={overlayMaxResponse}
          setOverlayMaxResponse={
            isHost ? setOverlayMaxResponseAndBroadcast : undefined
          }
          hostUsername={hostUsername}
          hostReferralCode={hostReferralCode}
          hostWalletAddress={hostWalletAddress}
          hostEthereumAddress={hostEthereumAddress}
          charityWalletAddress={charityWalletAddress}
          hostIsVerified={hostIsVerified}
          hostBadges={hostBadges}
          coPilotEnabled={coPilotEnabled}
          onToggleCoPilot={isHost ? handleToggleCoPilot : undefined}
          onOpenMaxLoreEditor={
            isHost ? handleOpenLoreEditor : undefined
          }
          loreDrawerOpen={maxLoreModalOpen}
          stageChatOpen={stageChatOpen}
          coPilotDrawerOpen={coPilotDrawerOpen}
          suppressInRoomActionBar={suppressInRoomActionBar}
          maxIsSpeaking={maxIsSpeaking}
          coPilotContext={coPilotContextState || null}
          onOpenMaxCoPilotChat={onOpenMaxCoPilotChat}
        />
      </div>

    {/* Max AI lore editor modal — mounts at the layout root so it
        floats above every overlay regardless of which inner
        MobileLiveLayout instance opened it. Hydrates from the
        live `coPilotContextState`; saves through the same
        /copilot endpoint the toggle uses. Host-only — the menu
        item that opens it is host-gated upstream. */}
    <MaxAILoreModal
      open={maxLoreModalOpen}
      initialContext={coPilotContextState}
      onSave={handleSaveMaxLore}
      onClose={() => setMaxLoreModalOpen(false)}
    />

    {/* LEGACY DESKTOP TREE — replaced by the universal MobileLiveLayout
        above. Kept in source temporarily for diff context. Permanently
        hidden via `hidden` (no responsive override) so it never paints. */}
    <div className="hidden grid-cols-[3fr_2fr] gap-3 p-3 min-h-screen bg-ink-900 relative overflow-hidden">
      {/* Host info panel — top-right, doesn't obstruct host/chat columns. */}
      <HostInfoPanel
        className="absolute top-3 right-3"
        streamId={streamId}
        username={hostUsername}
        referralCode={hostReferralCode}
        walletAddress={hostWalletAddress}
        ethereumAddress={hostEthereumAddress}
        charityWalletAddress={charityWalletAddress}
        isVerified={hostIsVerified}
        badges={hostBadges}
        isCreator={isCreator}
      />
      {/* Floating reactions — same as Podcast, all three reaction types. */}
      <FloatingReactionsOverlay
        hearts={roomHearts}
        laughs={roomLaughs}
        thumbsDown={roomThumbsDown}
        fontSize={26}
      />
      {/* LEFT — title, then host / co-hosts / audience cards */}
      <div className="flex flex-col gap-3 min-h-0 overflow-hidden">
        {/* Title block — LIVE pill is now inline to the LEFT of the title. */}
        <div className="px-2 pt-2 pb-1 shrink-0">
          <div className="flex items-center gap-3 mb-3">
            <span
              className="inline-flex items-center gap-1.5 px-3 py-1 rounded-md bg-ink-600 text-white text-xs font-extrabold tracking-wider shrink-0"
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
            <h1 className="text-3xl sm:text-4xl font-extrabold text-white tracking-tight leading-tight truncate">
              {title}
            </h1>
          </div>
          <div className="flex items-center gap-3">
            <span className="text-sm text-ink-300 inline-flex items-center gap-1.5">
              <Headphones size={14} className="text-ink-300" />
              {formatCount(listenerCount)} listening
            </span>
            <span
              className="text-sm text-pink-300 inline-flex items-center gap-1.5"
              title={`${heartTotal.toLocaleString()} hearts`}
              style={{
                textShadow: "0 0 6px rgba(244, 114, 182, 0.45)",
              }}
            >
              <Heart size={14} fill="currentColor" />
              {formatCount(heartTotal)}
            </span>
            {/* Creator-only: view mode picker — Audio / Stage / Podcast / Trade. */}
            {isCreator && (
              <div className="ml-auto">
                <ViewModeSelector
                  value={viewMode}
                  onChange={setViewModeAndBroadcast}
                />
              </div>
            )}
          </div>
        </div>

        {/* Cards stack — audience grows to fill the remainder */}
        <div className="flex flex-col gap-3 min-h-0 flex-1">
          {/* 4-way video grid mode — replaces Host + Co-hosts cards */}
          {videoGrid ? (
            <Card title="Stage">
              <div className="grid grid-cols-2 grid-rows-2 gap-2 aspect-square">
                {[0, 1, 2, 3].map((slot) => {
                  const h =
                    slot === 0
                      ? creator
                      : coHosts[slot - 1] ?? null;
                  if (!h) {
                    return (
                      <div
                        key={`empty-${slot}`}
                        className="rounded-2xl border border-dashed border-ink-600 bg-ink-800/30 flex items-center justify-center text-ink-500 text-[10px] uppercase font-bold"
                      >
                        Open
                      </div>
                    );
                  }
                  const trackRef = cameraTrackByIdentity.get(h.username);
                  if (trackRef) {
                    return (
                      <HostVideoTile
                        key={h.userId}
                        host={h}
                        trackRef={trackRef}
                        showRemove={isCreator && !h.isCreator}
                        onRemove={() => removeCoHost(h.userId)}
                        isLocal={h.username === currentUser.username}
                        onToggleCamera={toggleCam}
                      />
                    );
                  }
                  // Audio-only host — show avatar tile that fills the cell
                  return (
                    <div
                      key={h.userId}
                      className="relative bg-ink-800 rounded-2xl overflow-hidden border border-ink-600 flex items-center justify-center"
                    >
                      <Avatar
                        src={h.avatarUrl}
                        alt={h.username}
                        size={120}
                        className="!rounded-2xl"
                      />
                      <div className="absolute bottom-2 left-2 right-2 bg-black/70 rounded-md px-2 py-1">
                        <div className="text-[11px] font-bold text-white truncate">
                          {h.displayName ?? h.username}
                        </div>
                        <div className="text-[9px] text-ink-300">
                          {h.isCreator ? "Host" : "Co-host"}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </Card>
          ) : (
            <>
          {creator && (
            <Card title="Host">
              {cameraTrackByIdentity.has(creator.username) ? (
                <div className="aspect-video">
                  <HostVideoTile
                    host={creator}
                    trackRef={cameraTrackByIdentity.get(creator.username)!}
                    showRemove={false}
                    onRemove={() => {}}
                    isLocal={creator.username === currentUser.username}
                    onToggleCamera={toggleCam}
                  />
                </div>
              ) : (
                <FeaturedHostRow
                  host={creator}
                  participant={participantByIdentity.get(creator.username)}
                  reactions={reactionsByUser[creator.username]}
                />
              )}
            </Card>
          )}

          <Card title="Co-hosts">
            {coHosts.length === 0 && pendingInvites.length === 0 ? (
              <div className="py-2 text-center text-xs text-ink-400">
                {isCreator
                  ? "Tap an audience tile to invite up to 3 co-hosts."
                  : "No co-hosts yet."}
              </div>
            ) : (
              <div className="grid grid-cols-3 gap-3">
                {coHosts.map((h) =>
                  cameraTrackByIdentity.has(h.username) ? (
                    <div key={h.userId} className="aspect-square">
                      <HostVideoTile
                        host={h}
                        trackRef={cameraTrackByIdentity.get(h.username)!}
                        showRemove={isCreator}
                        onRemove={() => removeCoHost(h.userId)}
                        isLocal={h.username === currentUser.username}
                        onToggleCamera={toggleCam}
                      />
                    </div>
                  ) : (
                    <CoHostTile
                      key={h.userId}
                      host={h}
                      participant={participantByIdentity.get(h.username)}
                      removable={isCreator}
                      onRemove={() => removeCoHost(h.userId)}
                      reactions={reactionsByUser[h.username]}
                    />
                  )
                )}
                {pendingInvites.map((i) => (
                  <PendingTile key={`p-${i.id}`} invite={i} />
                ))}
              </div>
            )}
          </Card>
            </>
          )}

          {/* Audience — flex-1 so it stretches all the way down */}
          <Card
            title={`Audience · ${formatCount(listenerCount)}`}
            className="flex-1 min-h-0 flex flex-col"
            bodyClassName="flex-1 min-h-0 overflow-y-auto"
          >
            {audienceParticipants.length === 0 ? (
              <div className="py-2 text-center text-xs text-ink-400">
                No listeners yet.
              </div>
            ) : (
              <div className="grid grid-cols-3 gap-3">
                {audienceParticipants.map((p) => {
                  const meta = parseMeta(p);
                  return (
                    <AudienceTile
                      key={p.identity}
                      avatarUrl={meta.avatarUrl ?? null}
                      username={p.identity}
                      handUp={speakRequests.some(
                        (r) =>
                          r.user.username === p.identity && r.kind === "HAND"
                      )}
                      requestingSpeak={speakRequests.some(
                        (r) =>
                          r.user.username === p.identity && r.kind === "SPEAK"
                      )}
                      reactions={reactionsByUser[p.identity]}
                      clickable={isCreator && hosts.length < 4}
                      onClick={() =>
                        isCreator && setInviteTargetIdentity(p.identity)
                      }
                    />
                  );
                })}
              </div>
            )}
          </Card>
        </div>
      </div>

      {/* RIGHT — chat aside spans the full page height */}
        <aside className="flex flex-col rounded-3xl bg-ink-800 border border-ink-700 overflow-hidden min-h-0">
          {/* Chat header — green glow dot */}
          <div className="px-4 py-3 flex items-center gap-2 shrink-0">
            <span
              className="h-1.5 w-1.5 rounded-full bg-green-400"
              style={{ boxShadow: "0 0 6px rgba(74, 222, 128, 0.9)" }}
            />
            <span className="text-sm font-bold text-white">Live chat</span>
            {isCreator && speakRequests.length > 0 && (
              <button
                onClick={() => setShowRequestsPanel(true)}
                className="ml-auto inline-flex items-center gap-1 text-[10px] uppercase font-bold tracking-wide text-green-400 border border-green-400/60 rounded-full px-2 py-0.5 hover:bg-green-400/10 transition"
                style={{ textShadow: "0 0 6px rgba(74, 222, 128, 0.6)" }}
              >
                <Bell size={10} />
                {speakRequests.length}
              </button>
            )}
          </div>

          {/* Chat messages */}
          <div className="flex-1 min-h-0 flex flex-col">
            <ChatPanel streamId={streamId} currentUser={currentUser} />
          </div>

          {/* Bottom controls — pixel-matched */}
          <div className="px-3 pt-2 pb-3 flex flex-col items-stretch gap-3 shrink-0 border-t border-ink-700">
            {/* Reaction bar — ❤️ 😂 👎. Same shared component as the
                Podcast view's controls row, with the smaller h-9 size
                variant to fit alongside the audio-activity indicator. */}
            <div className="flex justify-end items-center gap-2">
              <ReactionBar
                size="sm"
                heartTotal={heartTotal}
                laughTotal={laughTotal}
                thumbsDownTotal={thumbsDownTotal}
                onHeart={tapHeart}
                onLaugh={tapLaugh}
                onThumbsDown={tapThumbsDown}
              />
              <div
                className={cn(
                  "h-9 w-9 rounded-full inline-flex items-center justify-center border",
                  speaking
                    ? "border-green-400 text-green-400"
                    : "border-ink-600 text-ink-400 bg-ink-800/60"
                )}
                style={
                  speaking
                    ? { boxShadow: "0 0 6px rgba(74, 222, 128, 0.5)" }
                    : undefined
                }
                aria-label="Audio activity"
              >
                <AudioLines size={14} />
              </div>
            </div>

            {/* End / Exit */}
            {isCreator ? (
              <button
                onClick={endSpace}
                disabled={busy}
                className="h-10 w-full rounded-full border border-ink-400 text-white hover:bg-ink-700 transition font-semibold inline-flex items-center justify-center gap-2 text-sm disabled:opacity-60"
              >
                <span className="h-5 w-5 rounded-full border border-ink-400 inline-flex items-center justify-center">
                  <X size={11} />
                </span>
                End Space
              </button>
            ) : (
              <button
                onClick={exitSpace}
                className="h-10 w-full rounded-full border border-ink-400 text-white hover:bg-ink-700 transition font-semibold inline-flex items-center justify-center gap-2 text-sm"
              >
                <LogOut size={12} /> Exit Space
              </button>
            )}

            {/* (Mic error toast + Test Max Voice button used to
                render here, but this entire `<aside>` lives in
                the LEGACY desktop tree (`hidden lg:flex`) that's
                no longer the rendering path — `MobileLiveLayout`
                above is universal. Both UI pieces are now
                rendered as fixed-position overlays at the top of
                this component's return so they show up regardless
                of which branch is active.) */}

            {/* Center mic row — only for hosts */}
            {isHost && (
              <div className="flex items-center justify-center gap-3 py-1">
                <div
                  className={cn(
                    "h-9 w-9 rounded-full inline-flex items-center justify-center border",
                    "border-ink-600 bg-ink-800/60 text-ink-300"
                  )}
                  aria-label="Audio level"
                >
                  <AudioLines size={13} />
                </div>
                <button
                  onClick={toggleMic}
                  aria-label={micOn ? "Mute" : "Unmute"}
                  className={cn(
                    "h-14 w-14 rounded-full inline-flex items-center justify-center transition",
                    micOn
                      ? "bg-white text-black hover:bg-ink-200"
                      : "bg-ink-800 text-white border border-ink-600 hover:bg-ink-700"
                  )}
                  style={
                    micOn && speaking
                      ? { boxShadow: "0 0 14px rgba(74, 222, 128, 0.7)" }
                      : undefined
                  }
                >
                  {micOn ? <Mic size={22} /> : <MicOff size={22} />}
                </button>
                <button
                  onClick={toggleCam}
                  aria-label={camOn ? "Camera off" : "Camera on"}
                  className={cn(
                    "h-9 w-9 rounded-full inline-flex items-center justify-center border transition",
                    camOn
                      ? "border-white bg-white text-black"
                      : "border-ink-600 bg-ink-800/60 text-ink-300 hover:bg-ink-700"
                  )}
                >
                  {camOn ? <Video size={13} /> : <VideoOff size={13} />}
                </button>
              </div>
            )}

            {/* Listener buttons — Raise hand / Request to speak */}
            {!isHost && (
              <div className="grid grid-cols-2 gap-2">
                <button
                  onClick={() => toggleSpeakRequest("HAND")}
                  className={cn(
                    "h-11 rounded-full border text-xs font-bold inline-flex flex-col items-center justify-center gap-0 transition leading-tight",
                    myHandUp
                      ? "bg-white text-black border-white"
                      : "border-ink-400 text-white hover:bg-ink-700"
                  )}
                >
                  <span className="text-[12px]">Raise</span>
                  <span className="text-[12px]">hand</span>
                </button>
                <button
                  onClick={() => toggleSpeakRequest("SPEAK")}
                  className={cn(
                    "h-11 rounded-full border text-xs font-bold inline-flex flex-col items-center justify-center gap-0 transition leading-tight",
                    myRequestToSpeak
                      ? "bg-white text-black border-white"
                      : "border-ink-400 text-white hover:bg-ink-700"
                  )}
                >
                  <span className="text-[12px]">Request</span>
                  <span className="text-[12px]">to speak</span>
                </button>
              </div>
            )}

            {/* Hosts also get hand/request shortcuts via dual-row layout in mockup */}
            {isHost && (
              <div className="grid grid-cols-2 gap-2">
                <button
                  onClick={() => setMicError("You're a host — speak any time.")}
                  className="h-11 rounded-full border border-ink-400 text-white hover:bg-ink-700 transition text-xs font-bold leading-tight inline-flex flex-col items-center justify-center"
                >
                  <span>Raise</span>
                  <span>hand</span>
                </button>
                <button
                  onClick={() => setMicError("You're already a speaker.")}
                  className="h-11 rounded-full border border-ink-400 text-white hover:bg-ink-700 transition text-xs font-bold leading-tight inline-flex flex-col items-center justify-center"
                >
                  <span>Request</span>
                  <span>to speak</span>
                </button>
              </div>
            )}
          </div>
        </aside>

      {/* Pending requests modal */}
      {showRequestsPanel && (
        <div
          className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center px-4"
          onClick={(e) =>
            e.target === e.currentTarget && setShowRequestsPanel(false)
          }
        >
          <div className="bg-ink-800 border border-ink-600 rounded-2xl p-5 max-w-md w-full">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-lg font-bold">Pending requests</h3>
              <button
                onClick={() => setShowRequestsPanel(false)}
                className="h-9 w-9 rounded-full hover:bg-ink-700 inline-flex items-center justify-center"
                aria-label="Close"
              >
                <X size={16} />
              </button>
            </div>
            {speakRequests.length === 0 ? (
              <p className="text-sm text-ink-400">No pending requests.</p>
            ) : (
              <div className="space-y-2 max-h-[60vh] overflow-y-auto">
                {speakRequests.map((r) => (
                  <div
                    key={r.id}
                    className="flex items-center gap-3 p-2 border border-ink-600 rounded-xl"
                  >
                    <Avatar
                      src={r.user.avatarUrl}
                      alt={r.user.username}
                      size={36}
                    />
                    <div className="flex-1 min-w-0">
                      <div className="text-sm font-bold truncate flex items-center gap-1.5">
                        {r.user.displayName ?? r.user.username}
                        <span className="text-[9px] uppercase font-bold text-ink-300 bg-ink-700 px-1.5 py-0.5 rounded-full inline-flex items-center gap-1">
                          {r.kind === "HAND" ? (
                            <>
                              <Hand size={9} /> Hand
                            </>
                          ) : (
                            <>
                              <Mic size={9} /> Speak
                            </>
                          )}
                        </span>
                      </div>
                      <div className="text-xs text-ink-400 truncate">
                        @{r.user.username}
                      </div>
                    </div>
                    <button
                      onClick={() => dismissRequest(r.id)}
                      className="h-8 w-8 rounded-full border border-ink-600 text-ink-400 hover:bg-ink-700 inline-flex items-center justify-center"
                      aria-label="Dismiss"
                    >
                      <X size={14} />
                    </button>
                    <button
                      onClick={() => promoteRequest(r.id)}
                      disabled={hosts.length >= 4}
                      className="h-8 px-3 rounded-full bg-white text-black text-xs font-bold hover:bg-ink-200 transition inline-flex items-center gap-1 disabled:opacity-50"
                    >
                      <Check size={12} /> Promote
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Invite modal */}
      {inviteTargetIdentity && (
        <div
          className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center px-4"
          onClick={(e) =>
            e.target === e.currentTarget && setInviteTargetIdentity(null)
          }
        >
          <div className="bg-ink-800 border border-ink-600 rounded-2xl p-6 max-w-sm w-full">
            <h3 className="text-lg font-bold mb-2">Invite as co-host?</h3>
            <p className="text-sm text-ink-400 mb-4">
              <span className="text-white font-semibold">
                @{inviteTargetIdentity}
              </span>{" "}
              will get a notification. If they accept, they'll join the host
              panel and can speak.
            </p>
            <div className="flex justify-end gap-2">
              <button
                onClick={() => setInviteTargetIdentity(null)}
                className="h-10 px-4 rounded-full bg-ink-700 text-white border border-ink-600 hover:bg-ink-600 transition text-sm font-semibold"
              >
                Cancel
              </button>
              <button
                onClick={() => inviteCoHost(inviteTargetIdentity)}
                className="h-10 px-4 rounded-full bg-white text-black hover:bg-ink-200 transition text-sm font-semibold"
              >
                Send invite
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
    </>
  );
}

// ──────────────────────────────────────────────────────────
// Sub-components
// ──────────────────────────────────────────────────────────

/**
 * Small floating chip surfacing the host's affiliate code + Solana wallet.
 * Collapsed by default to a single 28px pill so it doesn't obstruct the
 * stage; tapping expands it into a card with copy buttons next to each
 * value. Available across every view (Audio / Stage / Podcast).
 */
// Build the badge list rendered next to the host's @handle inside
// HostInfoPanel. Combines three sources, deduplicated by orgSlug:
//   1. Badges passed in via props (page-level / parent-known data).
//   2. Badges fetched client-side via `/api/users/[username]/badges`
//      (so org affiliations like Delta show even when the parent
//      passed an empty array — e.g. test fixtures, simplified
//      callers, or stream pages that haven't threaded badges yet).
//   3. A synthesized founder gold-check entry derived from
//      `isVerified` if no goldCheck entry is present in either
//      source — defensive fallback for callers that signal
//      verification but don't carry a UserBadge with goldCheck.
//
// Ordering: founder/goldCheck first → org / sub badges after,
// matching the convention used everywhere else in the app
// (see lib/badges.ts).
function resolveHostInfoBadges(
  badges: UserBadge[] | undefined,
  fetched: UserBadge[] | undefined,
  isVerified: boolean | undefined
): UserBadge[] {
  const seen = new Set<string>();
  const list: UserBadge[] = [];
  const push = (b: UserBadge) => {
    const key = `${b.kind ?? "ORG"}:${b.orgSlug}`;
    if (seen.has(key)) return;
    seen.add(key);
    list.push(b);
  };
  // Prop badges first (parent-known).
  for (const b of badges ?? []) push(b);
  // Then fetched (fills gaps for org affiliations etc.).
  for (const b of fetched ?? []) push(b);

  const hasGoldCheck = list.some((b) => b.goldCheck === true);
  if (isVerified && !hasGoldCheck) {
    list.unshift({
      kind: "FOUNDER",
      orgSlug: "_founder",
      orgName: "Verified",
      badgeUrl: null,
      goldCheck: true,
    });
  }
  return list;
}

export function HostInfoPanel({
  streamId,
  username,
  avatarUrl,
  displayName,
  referralCode,
  walletAddress,
  ethereumAddress,
  charityWalletAddress,
  isVerified,
  badges,
  isCreator,
  isCurrentHost,
  onOpenTransferHost,
  onOpenHandOffLeave,
  points,
  className,
  open: externalOpen,
  onOpenChange,
  showTrigger = true,
}: {
  /** Used to PATCH the stream when the host edits the charity wallet. */
  streamId?: string;
  username: string;
  /** Host's avatar URL — rendered at the top of the modal as the
   *  identity header. Optional; falls back to a letter placeholder
   *  when null/undefined. */
  avatarUrl?: string | null;
  /** Host's display name — rendered next to the avatar at the top of
   *  the modal. Optional; falls back to "@username" when null. */
  displayName?: string | null;
  referralCode: string;
  walletAddress: string | null;
  /** Host's Ethereum receive address — surfaced below the Solana wallet
   *  with its own copy button. Optional. */
  ethereumAddress?: string | null;
  /** Per-stream charity wallet — surfaced below the personal wallet
   *  with its own copy button. */
  charityWalletAddress?: string | null;
  /** Host's diamond points total — rendered as a 💎 row at the top of
   *  the modal so the audience can see the host's total without the
   *  top-bar chrome carrying the number. Hidden when undefined. */
  points?: number;
  /** Whether to render the gold verification check next to @handle.
   *  Used as a fallback when the `badges` array doesn't already carry
   *  a `goldCheck: true` entry (e.g. test fixtures that pass simple
   *  affiliate badges + a separate isVerified flag). When the
   *  `badges` array IS the rich `UserBadge[]` shape from
   *  `getBadgesForUsers()`, the goldCheck is already encoded there
   *  and this flag is redundant. */
  isVerified?: boolean;
  /** Badges the host wears — full UserBadge shape, so a single array
   *  carries the founder gold-check entry, paid org affiliations
   *  (Delta etc.), and any subscription-tier badges. Older callers
   *  that pass the simplified `{orgSlug, orgName, badgeUrl}[]` shape
   *  are still type-compatible because the extra UserBadge fields
   *  are all optional. */
  badges?: UserBadge[];
  /** When true, render the inline editor so the host can set / change /
   *  clear the charity wallet without ending the stream. */
  isCreator?: boolean;
  /** Local viewer is the room's CURRENT host (after any host
   *  transfer). Drives whether the Transfer Host / Hand Off & Leave
   *  buttons render at the bottom of the panel. Distinct from
   *  `isCreator` — the original creator may have already transferred
   *  control, in which case the buttons should disappear. */
  isCurrentHost?: boolean;
  /** Opens the Transfer Host picker (current host only). The panel
   *  closes itself and the parent MobileLiveLayout's picker takes
   *  over. */
  onOpenTransferHost?: () => void;
  /** Opens the Hand Off & Leave picker (current host only). Same
   *  picker UI as Transfer Host but the post-confirm handler also
   *  removes the local viewer from the room. */
  onOpenHandOffLeave?: () => void;
  className?: string;
  /** Controlled-open mode. When provided, the panel ignores its internal
   *  toggle state and uses this value. Pair with `onOpenChange` and
   *  `showTrigger={false}` for a fully externally-driven panel (e.g.
   *  the mobile host modal that opens when you tap the host PFP). */
  open?: boolean;
  onOpenChange?: (next: boolean) => void;
  /** Whether to render the inline "Host info" trigger button. Defaults
   *  to true (desktop legacy behavior). Set to false when an outer
   *  surface owns the open/close interaction. */
  showTrigger?: boolean;
}) {
  // Controlled vs uncontrolled — falls back to internal state when no
  // external `open` is passed, so all existing call sites keep working.
  const [internalOpen, setInternalOpen] = useState(false);
  const open = externalOpen ?? internalOpen;
  const setOpen = (next: boolean) => {
    if (onOpenChange) onOpenChange(next);
    else setInternalOpen(next);
  };
  const [copied, setCopied] = useState<
    "REF" | "WALLET" | "ETH" | "CHARITY" | null
  >(null);
  const [charity, setCharity] = useState<string | null>(
    charityWalletAddress ?? null
  );
  // Keep local state in sync if the parent prop changes (e.g. realtime
  // refresh of the stream object).
  useEffect(() => {
    setCharity(charityWalletAddress ?? null);
  }, [charityWalletAddress]);
  const [editingCharity, setEditingCharity] = useState(false);
  const [charityDraft, setCharityDraft] = useState(
    charityWalletAddress ?? ""
  );
  const [savingCharity, setSavingCharity] = useState(false);
  const [charityError, setCharityError] = useState<string | null>(null);

  // Client-side badge fetch — fills in org affiliations like Delta
  // that the parent might not have threaded into `badges`. Pulls the
  // same data the profile page uses (founder check + active org
  // memberships) via /api/users/[username]/badges. Runs once when
  // the panel opens for a given username; cached in component state
  // so reopening doesn't refetch in the same lifecycle. Failures
  // fall through silently — the prop `badges` + `isVerified`
  // fallback still render whatever the parent did pass.
  const [fetchedBadges, setFetchedBadges] = useState<UserBadge[] | null>(null);
  const [fetchedFor, setFetchedFor] = useState<string | null>(null);
  useEffect(() => {
    if (!open) return;
    if (fetchedFor === username) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(
          `/api/users/${encodeURIComponent(username)}/badges`,
          { cache: "no-store" }
        );
        if (!res.ok) return;
        const data: { badges?: UserBadge[] } = await res.json();
        if (cancelled) return;
        setFetchedBadges(Array.isArray(data.badges) ? data.badges : []);
        setFetchedFor(username);
      } catch {
        /* network / parse — quietly ignore, fall back to prop badges */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, username, fetchedFor]);

  async function copy(
    value: string,
    kind: "REF" | "WALLET" | "ETH" | "CHARITY"
  ) {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(kind);
      setTimeout(() => setCopied((k) => (k === kind ? null : k)), 1500);
    } catch {
      /* ignore */
    }
  }

  async function saveCharity() {
    if (!streamId) return;
    setSavingCharity(true);
    setCharityError(null);
    try {
      const trimmed = charityDraft.trim();
      const res = await fetch(`/api/streams/${streamId}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          action: "setCharityWallet",
          charityWalletAddress: trimmed || null,
        }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error ?? `Save failed (${res.status})`);
      }
      setCharity(trimmed || null);
      setEditingCharity(false);
    } catch (err) {
      setCharityError((err as Error).message);
    } finally {
      setSavingCharity(false);
    }
  }

  return (
    <div
      className={cn(
        "z-40 inline-flex flex-col items-center gap-1.5",
        className
      )}
    >
      {open && (
        <div className="rounded-2xl border border-ink-500 bg-black/95 backdrop-blur shadow-2xl px-3 py-2.5 w-72 text-[12px] relative">
          <button
            type="button"
            onClick={() => setOpen(false)}
            aria-label="Close host info"
            className="absolute top-1.5 right-1.5 h-6 w-6 rounded-full text-ink-300 hover:bg-ink-800 hover:text-white inline-flex items-center justify-center"
          >
            <X size={12} />
          </button>
          {/* Identity header — PFP + display name + @handle +
              badges. The top-bar pill is just a "Host Info" label
              now, so the modal owns the full host profile
              presentation: a real avatar tile up top, the host's
              display name as the prominent line, and @handle +
              badges sitting right below it. BadgeRow renders the
              gold check inline as part of any badge entry whose
              `goldCheck` is true. We synthesize a founder entry
              up front when isVerified is true and no goldCheck is
              already in the array so the check still appears for
              callers that pass a simplified `isVerified` +
              affiliate-only badges. Cap to 4 visible so the modal
              doesn't grow when a host has many. */}
          <div className="flex items-start gap-2.5 mb-2.5 pr-6">
            {avatarUrl ? (
              /* eslint-disable-next-line @next/next/no-img-element */
              <img
                src={avatarUrl}
                alt={displayName ?? username}
                className="h-12 w-12 rounded-xl object-cover bg-ink-800 ring-1 ring-white/15 shrink-0"
              />
            ) : (
              <div className="h-12 w-12 rounded-xl bg-ink-800 ring-1 ring-white/15 inline-flex items-center justify-center text-[18px] font-extrabold text-white shrink-0">
                {(displayName ?? username).slice(0, 1).toUpperCase()}
              </div>
            )}
            <div className="min-w-0 flex-1">
              <div className="text-[14px] font-extrabold text-white tracking-tight truncate">
                {displayName ?? `@${username}`}
              </div>
              <div className="flex items-center gap-1.5 mt-0.5 flex-wrap">
                <span className="text-[12px] text-ink-300 font-semibold truncate">
                  @{username}
                </span>
                <BadgeRow
                  badges={resolveHostInfoBadges(
                    badges,
                    fetchedBadges ?? undefined,
                    isVerified
                  )}
                  size={14}
                  max={4}
                />
              </div>
            </div>
          </div>
          <div className="-mx-3 mb-2 border-t border-ink-700" />

          {/* Diamond points — first row below the header so the
              audience reads the host's total at a glance. Hidden
              when `points` is undefined (older callers / streams
              that haven't loaded the host's totals yet). */}
          {typeof points === "number" && (
            <div className="flex items-center gap-1.5 mb-2 pr-6">
              <span
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border border-green-400/60 bg-green-400/10 text-green-300 tabular-nums text-[11px] font-extrabold"
                style={{
                  textShadow:
                    "0 0 4px rgba(74, 222, 128, 0.85), 0 0 8px rgba(74, 222, 128, 0.4)",
                }}
              >
                {/* Stencil-style green diamond — same canonical
                    Sigma "PTS" glyph used everywhere else (sidebar
                    footer, profile header, etc.). Replaces the
                    realistic 💎 emoji so the points pill matches
                    the rest of the design system. `glow={false}`
                    because the parent pill already carries the
                    green text-shadow halo. */}
                <DiamondGlyph size={11} glow={false} />
                {formatPoints(points)}
                <span className="ml-0.5 text-[9px] uppercase tracking-wider text-green-300/70 font-bold">
                  PTS
                </span>
              </span>
            </div>
          )}

          <div className="text-[10px] uppercase tracking-wider text-ink-400 font-bold">
            Referral code
          </div>
          <div className="flex items-center gap-2 mt-0.5">
            <code className="flex-1 font-mono text-[12px] text-white bg-ink-800 border border-ink-700 rounded-md px-2 py-1 truncate">
              {referralCode}
            </code>
            <button
              type="button"
              onClick={() => copy(referralCode, "REF")}
              className="h-7 w-7 rounded-full border border-ink-500 text-ink-200 hover:bg-ink-800 inline-flex items-center justify-center"
              aria-label="Copy referral code"
              title={copied === "REF" ? "Copied!" : "Copy"}
            >
              {copied === "REF" ? (
                <Check size={11} className="text-green-400" />
              ) : (
                <Copy size={11} />
              )}
            </button>
          </div>

          <div className="text-[10px] uppercase tracking-wider text-ink-400 font-bold mt-2">
            Solana wallet
          </div>
          {walletAddress ? (
            <div className="flex items-center gap-2 mt-0.5">
              <code className="flex-1 font-mono text-[12px] text-white bg-ink-800 border border-ink-700 rounded-md px-2 py-1 truncate">
                {walletAddress.slice(0, 6)}…{walletAddress.slice(-6)}
              </code>
              <button
                type="button"
                onClick={() => copy(walletAddress, "WALLET")}
                className="h-7 w-7 rounded-full border border-ink-500 text-ink-200 hover:bg-ink-800 inline-flex items-center justify-center"
                aria-label="Copy wallet address"
                title={copied === "WALLET" ? "Copied!" : "Copy"}
              >
                {copied === "WALLET" ? (
                  <Check size={11} className="text-green-400" />
                ) : (
                  <Copy size={11} />
                )}
              </button>
            </div>
          ) : (
            <div className="mt-0.5 text-[11px] text-ink-400 italic">
              No wallet on file.
            </div>
          )}

          {/* Ethereum wallet — optional. Only renders when the host has
              one on file; otherwise hidden so the panel stays compact. */}
          {ethereumAddress && (
            <>
              <div className="text-[10px] uppercase tracking-wider text-ink-400 font-bold mt-2">
                Ethereum wallet
              </div>
              <div className="flex items-center gap-2 mt-0.5">
                <code className="flex-1 font-mono text-[12px] text-white bg-ink-800 border border-ink-700 rounded-md px-2 py-1 truncate">
                  {ethereumAddress.slice(0, 6)}…{ethereumAddress.slice(-6)}
                </code>
                <button
                  type="button"
                  onClick={() => copy(ethereumAddress, "ETH")}
                  className="h-7 w-7 rounded-full border border-ink-500 text-ink-200 hover:bg-ink-800 inline-flex items-center justify-center"
                  aria-label="Copy Ethereum address"
                  title={copied === "ETH" ? "Copied!" : "Copy"}
                >
                  {copied === "ETH" ? (
                    <Check size={11} className="text-green-400" />
                  ) : (
                    <Copy size={11} />
                  )}
                </button>
              </div>
            </>
          )}

          {/* Charity wallet — always visible so the audience can see and
              copy it. Hosts get an inline editor so they can set / change
              / clear the wallet mid-stream without ending the space. */}
          <div className="text-[10px] uppercase tracking-wider text-ink-400 font-bold mt-2 inline-flex items-center gap-1">
            Charity wallet
            <span className="px-1 py-px rounded-full border border-pink-400/60 bg-pink-400/10 text-pink-300 text-[8px] uppercase tracking-wider font-extrabold leading-none">
              Cause
            </span>
          </div>

          {/* HOST: edit affordance — toggles into a Save/Cancel form. */}
          {isCreator && editingCharity ? (
            <div className="mt-0.5 space-y-1.5">
              <input
                value={charityDraft}
                onChange={(e) => setCharityDraft(e.target.value)}
                placeholder="Solana wallet address"
                className="w-full font-mono text-[12px] text-white bg-ink-800 border border-ink-600 rounded-md px-2 py-1 focus:outline-none focus:border-white"
              />
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={saveCharity}
                  disabled={savingCharity}
                  className="h-6 px-2 text-[10px] font-bold rounded-md bg-white text-black hover:bg-ink-200 transition disabled:opacity-50"
                >
                  {savingCharity ? "Saving…" : "Save"}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setEditingCharity(false);
                    setCharityDraft(charity ?? "");
                    setCharityError(null);
                  }}
                  className="h-6 px-2 text-[10px] font-bold rounded-md border border-ink-500 text-ink-200 hover:bg-ink-800 transition"
                >
                  Cancel
                </button>
                {charity && (
                  <button
                    type="button"
                    onClick={() => {
                      setCharityDraft("");
                      // Save the cleared value immediately.
                      void saveCharity();
                    }}
                    className="ml-auto h-6 px-2 text-[10px] font-bold rounded-md text-pink-300 hover:bg-pink-400/10 transition"
                  >
                    Clear
                  </button>
                )}
              </div>
              {charityError && (
                <div className="text-[10px] text-red-400">{charityError}</div>
              )}
            </div>
          ) : charity ? (
            <div className="flex items-center gap-2 mt-0.5">
              <code className="flex-1 font-mono text-[12px] text-white bg-ink-800 border border-ink-700 rounded-md px-2 py-1 truncate">
                {charity.slice(0, 6)}…{charity.slice(-6)}
              </code>
              <button
                type="button"
                onClick={() => copy(charity, "CHARITY")}
                className="h-7 w-7 rounded-full border border-ink-500 text-ink-200 hover:bg-ink-800 inline-flex items-center justify-center"
                aria-label="Copy charity wallet address"
                title={copied === "CHARITY" ? "Copied!" : "Copy"}
              >
                {copied === "CHARITY" ? (
                  <Check size={11} className="text-green-400" />
                ) : (
                  <Copy size={11} />
                )}
              </button>
              {isCreator && (
                <button
                  type="button"
                  onClick={() => {
                    setCharityDraft(charity ?? "");
                    setEditingCharity(true);
                    setCharityError(null);
                  }}
                  className="h-7 px-2 text-[10px] font-bold rounded-md border border-ink-500 text-ink-200 hover:bg-ink-800 transition"
                >
                  Edit
                </button>
              )}
            </div>
          ) : isCreator ? (
            <button
              type="button"
              onClick={() => {
                setCharityDraft("");
                setEditingCharity(true);
                setCharityError(null);
              }}
              className="mt-0.5 w-full text-left rounded-md px-2 py-1.5 border border-dashed border-ink-600 text-[11px] text-ink-300 hover:border-white hover:text-white transition"
            >
              + Add charity wallet
            </button>
          ) : (
            <div className="mt-0.5 text-[11px] text-ink-400 italic">
              Host hasn't set a charity wallet for this space.
            </div>
          )}
        </div>
      )}

      {/* ── Host transfer actions ────────────────────────────────
          Bottom of the modal — Transfer Host (stay as co-host) +
          Hand Off & Leave (transfer + exit). Only the room's
          CURRENT host sees them; after a transfer the buttons
          disappear from the previous host's panel. The original
          creator's profile post + recording attribution are
          NOT affected by either action — only the in-room runtime
          role flag flips. The picker UI itself lives at the
          MobileLiveLayout level; tapping a button here closes
          the host panel and opens the picker. */}
      {open && isCurrentHost && (onOpenTransferHost || onOpenHandOffLeave) && (
        <div className="rounded-2xl border border-ink-500 bg-black/95 backdrop-blur shadow-2xl px-3 py-3 w-72 text-[12px] flex flex-col gap-2">
          <div className="text-[10px] uppercase tracking-wider text-ink-400 font-bold">
            Host controls
          </div>
          {onOpenTransferHost && (
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                onOpenTransferHost();
              }}
              className="w-full h-10 rounded-xl border border-ink-500 hover:border-white text-white text-[13px] font-extrabold inline-flex items-center justify-center gap-2 transition hover:bg-ink-800/60"
            >
              <UserCog size={14} />
              Transfer Host
            </button>
          )}
          {onOpenHandOffLeave && (
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                onOpenHandOffLeave();
              }}
              className="w-full h-10 rounded-xl border border-ink-500 hover:border-white text-white text-[13px] font-extrabold inline-flex items-center justify-center gap-2 transition hover:bg-ink-800/60"
            >
              <LogOut size={14} />
              Hand Off &amp; Leave
            </button>
          )}
          <p className="text-[10px] text-ink-400 leading-snug">
            The original creator's profile post and recording stay attributed
            to them — only the live-room host role moves.
          </p>
        </div>
      )}

      {showTrigger && (
        <button
          type="button"
          onClick={() => setOpen(!open)}
          aria-label="Host info"
          title="Host info"
          className={cn(
            "h-7 px-2.5 rounded-full inline-flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider border bg-black/70 backdrop-blur transition",
            open
              ? "border-white text-white"
              : "border-ink-500 text-ink-200 hover:bg-ink-800"
          )}
        >
          <Info size={11} />
          Host info
        </button>
      )}
    </div>
  );
}

/**
 * Inline strip that mounts above the chat in Podcast view to broker the
 * camera-stage "request to join" flow:
 *
 *  - Hosts (creator only — co-hosts can already publish camera) see each
 *    pending SPEAK request as a row with avatar + @handle + Approve /
 *    Dismiss buttons. Approve calls promoteRequest, which adds the
 *    requester as a co-host so they can publish a camera track.
 *  - Non-hosts see a "Request to join cameras" CTA. Tapping it opens a
 *    pending request that the host will see in the same strip.
 *  - Requesters whose request is pending see a "Pending host approval"
 *    state with a Cancel option.
 *
 * Empty strip collapses to nothing so it doesn't eat chat real estate
 * when nobody's asking to join.
 */
function JoinRequestStrip({
  isCreator,
  isHost,
  requests,
  myRequestPending,
  onRequest,
  onApprove,
  onDismiss,
}: {
  isCreator: boolean;
  isHost: boolean;
  requests: SpeakRequestRow[];
  myRequestPending: boolean;
  onRequest: () => void | Promise<void>;
  onApprove: (reqId: string) => void | Promise<void>;
  onDismiss: (reqId: string) => void | Promise<void>;
}) {
  // SPEAK = "let me on stage with audio + camera". HAND requests are
  // softer ("I'd like to talk") so we keep them out of this strip and
  // let them ride the existing speak-request panel surface.
  const stageRequests = requests.filter((r) => r.kind === "SPEAK");

  // Hosts already on stage — no request affordance needed for them.
  if (isHost && !isCreator && stageRequests.length === 0) return null;

  return (
    <div className="shrink-0 mb-1.5 space-y-1.5">
      {/* HOST view — pending request rows */}
      {isCreator &&
        stageRequests.map((r) => (
          <div
            key={r.id}
            className="flex items-center gap-2 rounded-2xl border border-amber-400/40 bg-amber-400/10 px-2.5 py-2"
          >
            <Avatar
              src={r.user.avatarUrl ?? null}
              alt={r.user.username}
              size={28}
              className="ring-2 ring-black"
            />
            <div className="min-w-0 flex-1">
              <div className="text-[12px] text-white font-semibold truncate">
                @{r.user.username}
                <span className="text-ink-300 font-normal">
                  {" "}
                  · wants to join cameras
                </span>
              </div>
            </div>
            <button
              type="button"
              onClick={() => onApprove(r.id)}
              className="h-7 px-2.5 rounded-full bg-white text-black text-[11px] font-bold inline-flex items-center gap-1 hover:bg-ink-200 transition"
            >
              <Check size={12} />
              Approve
            </button>
            <button
              type="button"
              onClick={() => onDismiss(r.id)}
              className="h-7 w-7 rounded-full border border-ink-500 text-ink-200 hover:bg-ink-800 inline-flex items-center justify-center"
              aria-label="Dismiss request"
              title="Dismiss"
            >
              <X size={12} />
            </button>
          </div>
        ))}

      {/* NON-HOST CTA — request to join cameras / pending state */}
      {!isHost && (
        myRequestPending ? (
          <div className="flex items-center gap-2 rounded-2xl border border-amber-400/40 bg-amber-400/10 px-3 py-2 text-[12px] text-amber-100">
            <Hand size={13} className="text-amber-300 shrink-0" />
            <span className="flex-1 truncate">
              Pending host approval — you'll be able to enable your camera
              once approved.
            </span>
            <button
              type="button"
              onClick={onRequest}
              className="h-7 px-2.5 rounded-full border border-amber-300 text-amber-100 text-[11px] font-bold hover:bg-amber-300/10 transition"
            >
              Cancel
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={onRequest}
            className="w-full inline-flex items-center justify-center gap-1.5 h-9 rounded-2xl border border-white/60 text-white text-[12px] font-bold hover:bg-white/10 transition"
          >
            <Hand size={13} />
            Request to join cameras
          </button>
        )
      )}
    </div>
  );
}

/**
 * Shared three-up reaction bar — ❤️ 😂 👎. Used in all three view modes
 * (Audio / Stage / Podcast) so the bottom toolbar stays consistent and
 * the same component drives every layout. Each button takes one tap,
 * spawns a floating emoji + ticks its counter; hearts also POST to the
 * hearts API for points + persistence, while laughs and thumbs-down
 * are purely realtime-broadcast (no DB, no points).
 */
function ReactionBar({
  size = "md",
  heartTotal,
  laughTotal,
  thumbsDownTotal,
  onHeart,
  onLaugh,
  onThumbsDown,
}: {
  size?: "sm" | "md";
  heartTotal: number;
  laughTotal: number;
  thumbsDownTotal: number;
  onHeart: () => void;
  onLaugh: () => void;
  onThumbsDown: () => void;
}) {
  // Size variant matches the Audio/Stage h-9 vs Podcast h-10 buttons —
  // keeps the existing heart button's visual weight in each view.
  const heightCls = size === "sm" ? "h-9 px-3" : "h-10 px-3";
  const iconSize = 14;
  const labelCls = "text-[11px] font-extrabold tabular-nums";
  return (
    <>
      <button
        onClick={onHeart}
        aria-label="Send a heart"
        title="Send a heart"
        className={cn(
          heightCls,
          "rounded-full inline-flex items-center gap-1.5 border border-pink-400/60 text-pink-300 hover:bg-pink-400/10 transition"
        )}
        style={{
          boxShadow:
            "0 0 6px rgba(244, 114, 182, 0.45), 0 0 12px rgba(244, 114, 182, 0.25)",
        }}
      >
        <Heart size={iconSize} fill="currentColor" />
        <span className={labelCls}>{heartTotal.toLocaleString()}</span>
      </button>
      <button
        onClick={onLaugh}
        aria-label="Send a laugh"
        title="Send a laugh"
        className={cn(
          heightCls,
          "rounded-full inline-flex items-center gap-1.5 border border-yellow-400/60 text-yellow-200 hover:bg-yellow-400/10 transition"
        )}
        style={{
          boxShadow:
            "0 0 6px rgba(250, 204, 21, 0.4), 0 0 12px rgba(250, 204, 21, 0.22)",
        }}
      >
        <span style={{ fontSize: 14, lineHeight: 1 }}>😂</span>
        <span className={labelCls}>{laughTotal.toLocaleString()}</span>
      </button>
      <button
        onClick={onThumbsDown}
        aria-label="Send a thumbs-down"
        title="Send a thumbs-down"
        className={cn(
          heightCls,
          "rounded-full inline-flex items-center gap-1.5 border border-ink-400/60 text-ink-200 hover:bg-ink-400/10 transition"
        )}
        style={{
          boxShadow:
            "0 0 6px rgba(148, 163, 184, 0.35), 0 0 12px rgba(148, 163, 184, 0.18)",
        }}
      >
        <span style={{ fontSize: 14, lineHeight: 1 }}>👎</span>
        <span className={labelCls}>{thumbsDownTotal.toLocaleString()}</span>
      </button>
    </>
  );
}

/**
 * Shared overlay that floats every reaction up the screen. Drives
 * hearts, laughs, and thumbs-downs off three independent arrays so
 * each glyph carries its own color/glow. Pointer-events-none so taps
 * still hit the underlying controls.
 */
export function FloatingReactionsOverlay({
  hearts,
  laughs,
  thumbsDown,
  fontSize = 28,
}: {
  hearts: { id: string; left: number }[];
  laughs: { id: string; left: number }[];
  thumbsDown: { id: string; left: number }[];
  fontSize?: number;
}) {
  return (
    <div className="pointer-events-none absolute inset-0 z-30">
      {hearts.map((h) => (
        <span
          key={`h-${h.id}`}
          className="absolute bottom-16 text-pink-400 animate-sigma-room-heart"
          style={{
            left: `${h.left}%`,
            fontSize,
            filter:
              "drop-shadow(0 0 6px rgba(244, 114, 182, 0.7)) drop-shadow(0 0 12px rgba(244, 114, 182, 0.4))",
          }}
        >
          ❤
        </span>
      ))}
      {laughs.map((l) => (
        <span
          key={`l-${l.id}`}
          className="absolute bottom-16 animate-sigma-room-heart"
          style={{
            left: `${l.left}%`,
            fontSize,
            filter:
              "drop-shadow(0 0 6px rgba(250, 204, 21, 0.6)) drop-shadow(0 0 12px rgba(250, 204, 21, 0.35))",
          }}
        >
          😂
        </span>
      ))}
      {thumbsDown.map((t) => (
        <span
          key={`t-${t.id}`}
          className="absolute bottom-16 animate-sigma-room-heart"
          style={{
            left: `${t.left}%`,
            fontSize,
            filter:
              "drop-shadow(0 0 6px rgba(148, 163, 184, 0.55)) drop-shadow(0 0 12px rgba(148, 163, 184, 0.3))",
          }}
        >
          👎
        </span>
      ))}
    </div>
  );
}

// (ViewMenuRow removed — replaced by the 4-button <ViewModeSelector />.)

function Card({
  title,
  children,
  className,
  bodyClassName,
}: {
  title: string;
  children: React.ReactNode;
  /** Outer section className override (used to flex-grow the audience card) */
  className?: string;
  /** Inner body wrapper className (used to make audience scrollable) */
  bodyClassName?: string;
}) {
  return (
    <section
      className={cn(
        "rounded-3xl bg-ink-800 border border-ink-700 px-4 py-4",
        className
      )}
    >
      <div className="text-sm font-semibold text-ink-300 mb-3 shrink-0">
        {title}
      </div>
      <div className={cn(bodyClassName)}>{children}</div>
    </section>
  );
}

/** Featured creator row — small avatar on the left, "Name · Host" beside. */
function FeaturedHostRow({
  host,
  participant,
  reactions,
}: {
  host: HostInfo;
  participant: Participant | undefined;
  reactions?: ActiveReaction[];
}) {
  const speaking = participant?.isSpeaking ?? false;
  const muted = !(participant?.isMicrophoneEnabled ?? false);
  return (
    <Link
      href={`/profile/${host.username}`}
      className="flex items-center gap-3"
    >
      <div className="relative shrink-0">
        <div
          className={cn(
            "rounded-2xl overflow-hidden",
            speaking && "ring-2 ring-green-400"
          )}
        >
          <Avatar
            src={host.avatarUrl}
            alt={host.username}
            size={56}
            className="!rounded-2xl"
          />
        </div>
        {muted && (
          <span className="absolute -bottom-1 -right-1 h-5 w-5 rounded-full bg-ink-700 border border-black inline-flex items-center justify-center">
            <MicOff size={10} className="text-white" />
          </span>
        )}
        <FloatingEmojis reactions={reactions} />
      </div>
      <div className="min-w-0 flex-1 text-base">
        <span className="font-semibold text-white">
          {host.displayName ?? host.username}
        </span>
        <span className="text-ink-400"> · </span>
        <span className="text-ink-300">Host</span>
      </div>
    </Link>
  );
}

/** Floating emoji overlay that lives on top of an avatar/tile. */
function FloatingEmojis({ reactions }: { reactions?: ActiveReaction[] }) {
  if (!reactions || reactions.length === 0) return null;
  return (
    <div className="absolute inset-0 pointer-events-none overflow-visible z-20">
      {reactions.map((r, i) => (
        <span
          key={r.id}
          className="absolute left-1/2 bottom-1 text-2xl animate-sigma-float-up"
          style={{
            // Slight horizontal jitter so multiple emojis don't perfectly stack
            marginLeft: `${(i % 3) * 8 - 8}px`,
          }}
        >
          {r.emoji}
        </span>
      ))}
    </div>
  );
}

/** Cohost tile — avatar square + name below. */
function CoHostTile({
  host,
  participant,
  removable,
  onRemove,
  reactions,
}: {
  host: HostInfo;
  participant: Participant | undefined;
  removable?: boolean;
  onRemove?: () => void;
  reactions?: ActiveReaction[];
}) {
  const speaking = participant?.isSpeaking ?? false;
  const muted = !(participant?.isMicrophoneEnabled ?? false);
  return (
    <div className="relative">
      <Link
        href={`/profile/${host.username}`}
        className="flex flex-col items-center gap-1.5"
      >
        <div className="relative w-full">
          <div
            className={cn(
              "aspect-square w-full rounded-2xl overflow-hidden bg-ink-800",
              speaking && "ring-2 ring-green-400"
            )}
          >
            <Avatar
              src={host.avatarUrl}
              alt={host.username}
              size={120}
              className="!rounded-2xl w-full h-full"
            />
          </div>
          <FloatingEmojis reactions={reactions} />
        </div>
        <span className="text-xs text-white truncate w-full text-center font-medium">
          {host.displayName ?? host.username}
        </span>
      </Link>
      {muted && (
        <span className="absolute top-1 right-1 h-5 w-5 rounded-full bg-black/80 inline-flex items-center justify-center">
          <MicOff size={10} className="text-white" />
        </span>
      )}
      {removable && (
        <button
          onClick={(e) => {
            e.preventDefault();
            onRemove?.();
          }}
          className="absolute -top-1 -left-1 h-5 w-5 rounded-full bg-red-600 text-white inline-flex items-center justify-center hover:bg-red-500"
          aria-label="Remove co-host"
        >
          <X size={10} />
        </button>
      )}
    </div>
  );
}

/** Audience tile — square avatar only (matches mockup; no name underneath). */
function AudienceTile({
  avatarUrl,
  username,
  handUp,
  requestingSpeak,
  reactions,
  clickable,
  onClick,
}: {
  avatarUrl: string | null;
  username: string;
  handUp?: boolean;
  requestingSpeak?: boolean;
  reactions?: ActiveReaction[];
  clickable?: boolean;
  onClick?: () => void;
}) {
  const inner = (
    <>
      <div className="aspect-square w-full rounded-2xl overflow-hidden bg-ink-800">
        <Avatar
          src={avatarUrl}
          alt={username}
          size={120}
          className="!rounded-2xl w-full h-full"
        />
      </div>
      <FloatingEmojis reactions={reactions} />
      {handUp && (
        <span
          className="absolute top-1 left-1 h-5 w-5 rounded-full bg-white text-black inline-flex items-center justify-center"
          title="Hand raised"
        >
          <Hand size={11} />
        </span>
      )}
      {requestingSpeak && (
        <span
          className="absolute top-1 right-1 h-5 w-5 rounded-full bg-green-400 text-black inline-flex items-center justify-center"
          title="Requesting to speak"
          style={{ boxShadow: "0 0 6px rgba(74, 222, 128, 0.6)" }}
        >
          <Mic size={11} />
        </span>
      )}
      {clickable && (
        <div className="absolute inset-0 bg-black/70 rounded-2xl flex flex-col items-center justify-center opacity-0 group-hover:opacity-100 transition gap-1 pointer-events-none">
          <UserPlus size={16} className="text-white" />
          <span className="text-[9px] text-white font-semibold uppercase">
            Invite
          </span>
        </div>
      )}
    </>
  );

  if (clickable) {
    return (
      <button
        type="button"
        onClick={onClick}
        className="relative block group text-left"
      >
        {inner}
      </button>
    );
  }
  return (
    <Link
      href={`/profile/${username}`}
      className="relative block group"
    >
      {inner}
    </Link>
  );
}

function PendingTile({ invite }: { invite: PendingInvite }) {
  return (
    <div className="relative flex flex-col items-center gap-1.5">
      <div className="aspect-square w-full rounded-2xl overflow-hidden bg-ink-800 opacity-60 ring-2 ring-dashed ring-ink-400">
        <Avatar
          src={invite.avatarUrl}
          alt={invite.username}
          size={120}
          className="!rounded-2xl w-full h-full"
        />
      </div>
      <span className="text-[10px] text-ink-300 truncate w-full text-center">
        {invite.displayName ?? invite.username}
      </span>
    </div>
  );
}

function HostVideoTile({
  host,
  trackRef,
  showRemove,
  onRemove,
  isLocal,
  onToggleCamera,
}: {
  host: HostInfo;
  trackRef: any;
  showRemove: boolean;
  onRemove: () => void;
  isLocal?: boolean;
  onToggleCamera?: () => void;
}) {
  return (
    <div
      className="relative bg-ink-800 rounded-2xl overflow-hidden border-2 border-white/40 w-full h-full min-h-[120px]"
      style={{
        boxShadow:
          "0 0 0 1px rgba(255,255,255,0.08), 0 8px 24px rgba(0,0,0,0.45)",
      }}
    >
      <VideoTrack trackRef={trackRef} className="w-full h-full object-cover" />
      {/* Bottom-left identity chip — @handle + BadgeRow (gold check
          for founders + any org/affiliate badges) + Host / Co-Host
          label. Same shape as the avatar fallback so the chip is
          consistent across both states of the tile. */}
      <div className="absolute bottom-2 left-2">
        <div className="bg-black/70 rounded-md px-2 py-1">
          <div className="flex items-center gap-1">
            <span className="text-[11px] font-bold text-white truncate">
              @{host.username}
            </span>
            {host.badges && host.badges.length > 0 && (
              <BadgeRow badges={host.badges} size={12} />
            )}
          </div>
          <div className="text-[10px] text-ink-300">
            {host.isCreator ? "Host" : "Co-Host"}
          </div>
        </div>
      </div>
      {isLocal && onToggleCamera && (
        <button
          type="button"
          onClick={onToggleCamera}
          className="absolute top-2 right-2 h-7 w-7 rounded-full bg-black/70 text-white inline-flex items-center justify-center hover:bg-black transition"
          aria-label="Turn camera off"
        >
          <Video size={12} />
        </button>
      )}
      {showRemove && (
        <button
          onClick={onRemove}
          className="absolute top-2 left-2 h-7 w-7 rounded-full bg-black/70 text-white hover:bg-red-600 transition inline-flex items-center justify-center"
          aria-label="Remove co-host"
        >
          <X size={12} />
        </button>
      )}
    </div>
  );
}

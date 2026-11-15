"use client";

// Mobile live-room layout — clean rebuild (v3).
//
// Strict spec for AUDIO + STAGE views (the user's focus):
//
//   ┌─────────────────────────────────────────┐
//   │ [LIVE] [Host Info]  [👁N] [♥N] [A|V]   │ ← Top bar (locked)
//   ├─────────────────────────────────────────┤
//   │ Room title text here…              ✎   │ ← Title (locked, editable)
//   ├─────────────────────────────────────────┤
//   │ [Σ] $5  @maya  Welcome…                 │ ← Super chat A (locked)
//   │ [Σ] $10 @juno  Question about…          │ ← Super chat B (snap scroll)
//   ├─────────────────────────────────────────┤
//   │ [📌] Pinned post body, tap to open      │ ← Pinned post (locked)
//   ├─────────────────────────────────────────┤
//   │  [pfp]  [pfp]  [pfp]  [pfp]  [pfp]     │ ← Scrolling grid
//   │  [pfp]  [pfp]  [pfp]  [pfp]  [pfp]     │   ~3 rows visible
//   │  [pfp]  [pfp]  [pfp]  [pfp]  [pfp]     │   rest scrolls
//   ├─────────────────────────────────────────┤
//   │ Open live chat                          │ ← Chat handle (locked)
//   ├─────────────────────────────────────────┤
//   │  [🎤]   [   End/Leave   ]   [♥]       │ ← In-room action bar
//   ├═════════════════════════════════════════┤
//   │ [🏠] [📡] [Σ live=green] [👤] [🔔]   │ ← BottomMobileNav (always visible)
//   └─────────────────────────────────────────┘
//
// MobileLiveLayout's `fixed` container STOPS above the BottomMobileNav
// region (`bottom-[calc(3.5rem+env(safe-area-inset-bottom))]`). The nav
// at z-[100] is guaranteed to render in its own area below.
//
// PODCAST + TRADE views keep simpler full-bleed bodies — same MobileLive
// shell, different body component. They aren't the focus of this rebuild
// but they still mount + run.

import { PRESALES_SURFACED } from "@/lib/launchpad/presaleSurface";
import { useDemoMode } from "@/components/beta/DemoModeContext";
import {
  lazy,
  Suspense,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { usePortalRoot } from "@/components/nav/PortalRootContext";
import {
  PredictionsTabContent,
  type LivePredictionCardData,
} from "@/components/prediction-markets/LivePredictionCard";
import { PinnedPredictionOverlay } from "@/components/prediction-markets/PinnedPredictionOverlay";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { VideoTrack } from "@livekit/components-react";
import {
  BarChart3,
  Bookmark,
  Camera,
  CameraOff,
  ChevronDown,
  Clapperboard,
  ChevronRight,
  ChevronUp,
  Gem,
  Hand,
  Headphones,
  Heart,
  Check,
  Info,
  LayoutGrid,
  LineChart,
  Loader2,
  Maximize2,
  MessageCircle,
  Mic,
  MicOff,
  Minimize2,
  Minus,
  MoreHorizontal,
  PictureInPicture2,
  Pencil,
  Pin,
  Plus,
  Repeat2,
  Search,
  Send,
  User,
  Video as VideoIcon,
  VideoOff,
  X,
} from "lucide-react";
import { Avatar } from "@/components/ui/Avatar";
import { BadgeRow, type UserBadge } from "@/components/org/BadgeIcon";
import { ChatPanel } from "./ChatPanel";
import { ViewModeSelector, type ViewMode } from "./ViewModeSelector";
import { CandlestickChart } from "./TradeViewLayout";
import { generateCandles } from "@/lib/charts/generateCandles";
import { SuperChatComposer } from "./SuperChatComposer";
import { PumpMaxCard } from "@/components/pump-max/PumpMaxCard";
// Lazy-loaded modals — these are gated by state flags inside the
// live room (clipPhase, postComposerOpen, presaleModalLaunch,
// etc.) and only mount when the host opens them.
// Static imports parsed every modal's bundle on initial mount of
// MobileLiveLayout; React.lazy fetches each chunk on first use
// instead. Total saved on initial parse: ~150KB across these four.
//
// CreateClipModal alone is ~100KB (the largest non-page module in
// the project) — gated on `clipPhase === "editing"` which only
// flips after the host records a 30-second clip. Most live-room
// sessions never trigger it; eagerly parsing it for every viewer
// was pure dead weight.
const CreatePostModal = lazy(() =>
  import("@/components/post/CreatePostModal").then((m) => ({
    default: m.CreatePostModal,
  }))
);
// V2 Clip Studio (drop-in prop superset of the legacy CreateClipModal).
const CreateClipModal = lazy(() =>
  import("@/components/clips/editor/CreateClipStudio").then((m) => ({
    default: m.CreateClipStudio,
  }))
);
const PumpMaxActionModal = lazy(() =>
  import("@/components/pump-max/PumpMaxActionModal").then((m) => ({
    default: m.PumpMaxActionModal,
  }))
);
import {
  FAKE_PUMP_MAX,
  type FakePumpMaxLaunch,
} from "@/lib/fake-pump-max";
import { FloatingReactionsOverlay, HostInfoPanel } from "./AudioSpaceLayout";
import type { FakePumpFunToken } from "@/lib/fake-pumpfun-tokens";
// Real trade wiring for the drawer's Buy/Sell surface — the SAME hook
// stack the desktop swap panels use (SimpleSwapPanel / DexPageRightRail):
// useTokenTrade routes curve ↔ AMM by phase, useReferrerWallet resolves
// the AMM referral payout, useSigmaWallet is the Privy-backed wallet
// snapshot, and tradePresets supplies the shared slippage default.
import { useSigmaWallet } from "@/lib/privy/usePrivyWallet";
import { NoWalletError, TxError } from "@/lib/solana/useSigma";
import { useTokenTrade } from "@/lib/solana/useTokenTrade";
import { useReferrerWallet } from "@/lib/solana/useReferrerWallet";
import { getActivePreset } from "@/lib/launchpad/tradePresets";
import { resolveSniperPlan } from "@/lib/launchpad/sniperMode";
import { ASSUMED_COMPUTE_UNITS } from "@/lib/priorityFee";
import { EXPLORER_CLUSTER_PARAM, getConnection } from "@/lib/solanaConfig";
import { LAMPORTS_PER_SOL, PublicKey } from "@solana/web3.js";
import { associatedTokenAddressFor } from "@/lib/solana/quickSell";
import type { LaunchCardData } from "@/lib/launchpad/serialize";
import {
  searchMagicEdenCollections,
  type MagicEdenCollection,
} from "@/lib/magiceden";
import {
  cancelAllSpeech,
  playSpeakerJoinedChime,
  speakSuperChat,
  type SuperChatSpeechController,
} from "@/lib/sounds";
import type { PinnedMaxResponse } from "@/lib/pinned-state";
import { formatPoints } from "@/lib/points";
import { cn } from "@/lib/utils";
import { GiftPointsModal } from "@/components/users/GiftPointsModal";
import { DiamondGlyph } from "@/components/ui/DiamondGlyph";
import { MaxCoHostTile } from "@/components/max/MaxCoHostTile";
import { MaxCopilotVideoOverlay } from "@/components/max/MaxCopilotVideoOverlay";
import { useStageVoice } from "@/lib/max/useStageVoice";
// Supabase client — used by ChatDrawer below to subscribe to the
// `chat:{streamId}` realtime channel so Max AI's mention replies (and
// any other server-side chat writes) flow into the in-drawer message
// list. Previously ChatDrawer was a fully-local "spoof flow" that
// never spoke to the backend; now it does.
import { createClient as createSupabaseClient } from "@/lib/supabase/client";
// Max identity helpers — let chat rows render Max with the orb avatar
// + his "Max AI" name styling + gold check + Σ Delta chip inline,
// matching the treatment used on MaxCoHostTile so the identity reads
// consistently across every surface he appears on.
import { AuthorAvatar } from "@/components/ui/AuthorAvatar";
import { MaxIdentityName } from "@/components/max/MaxIdentityName";
import { MaxOrb } from "@/components/max/MaxOrb";
import { isMaxAI } from "@/lib/max/identity";
import { SigmaMark } from "@/components/ui/SigmaMark";
import { VerifiedCheck } from "@/components/verification/VerifiedCheck";
import { useSolUsd } from "@/lib/launchpad/useSolUsd";
import {
  DecksDrawer,
  type DeckLoadTarget,
  type DeckMarket,
} from "@/components/stream/decks/DecksDrawer";

/* ── Public types ─────────────────────────────────────────────────── */

/** A pending request from an audience member to join the stage —
 *  either as a speaker (Audio mode) or to enable their video
 *  (Video mode). Surfaced to hosts via the top notification banner
 *  and the "Requests" panel in the 3-dot menu. */
export interface SpeakRequest {
  userId: string;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
  /** Request flavor — "speak" came from Audio mode, "video" from
   *  Video / STAGE mode. The accept handler reads this to decide
   *  which kind of stage seat to grant. */
  kind: "speak" | "video";
  /** Epoch ms when the request was created. Used to sort and to
   *  show "just now" / "Xm ago" relative timestamps. */
  requestedAt: number;
}

/** Stage seat granted when a host accepts a join request (or invites
 *  a user directly): a "speaker" (guest mic/cam) or a higher-trust
 *  "cohost". Drives the role chip shown on the video tile + the
 *  identity badge in stage chat. */
export type StageRole = "speaker" | "cohost";

export interface MobileHost {
  userId: string;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
  isCreator: boolean;
  badges?: UserBadge[];
}

export interface SpoofChatMessage {
  id: string;
  username: string;
  avatarUrl: string | null;
  body: string;
  /** True when this row represents a message from the Max AI system
   *  user. Drives the chat row's "render with the glowing orb +
   *  styled Max AI name + gold check + Σ chip" branch instead of
   *  the regular @handle/avatar treatment. Threaded all the way
   *  from the chat-route's user select → realtime broadcast payload
   *  → ChatDrawer's payload→SpoofChatMessage conversion. */
  isSystemAI?: boolean | null;
  /** Affiliation badges + gold-check entries shown inline next to the
   *  @handle in the chat bubble. Same data shape used everywhere else
   *  in the room (see PFP grid + HostInfoPanel). */
  badges?: UserBadge[];
  /** When this message was sent as a reply to another message in the
   *  chat, this captures the reply target so FakeChatList can render
   *  a small "Replying to @user — snippet" header above the bubble.
   *  We snapshot the username + a body snippet (rather than just an
   *  id) so the context survives even if the parent message ever
   *  scrolls out of view or is deleted. Undefined for top-level
   *  messages and for every seed message in the existing fixtures —
   *  the new reply UI is the only writer. */
  replyTo?: {
    username: string;
    /** First ~60 chars of the parent message's body, ellipsised
     *  client-side when it overflows the header line. */
    bodySnippet: string;
  };
}

/** Points credited to the sender per dollar of Super Chat. The new
 *  unified celebration shows this value in the center of the
 *  effect (e.g. $50 → "💎 5,000") and the parent's
 *  `onSuperChatCelebration` callback fires it through to the
 *  points pipeline. */
export const SUPER_CHAT_POINTS_PER_DOLLAR = 100;

/** Compute the celebration points award for a given Super Chat
 *  amount. Linear `amountUsd × 100` so a $1 tip awards 100 pts and
 *  a $200 tip awards 20,000 pts. */
export function getSuperChatPoints(amountUsd: number): number {
  return Math.round(amountUsd * SUPER_CHAT_POINTS_PER_DOLLAR);
}

export interface SpoofSuperChat {
  id: string;
  username: string;
  avatarUrl: string | null;
  amountUsd: number;
  message: string;
  /** Sender's badges — surface inline next to their @handle in the
   *  pinned super chat row. */
  badges?: UserBadge[];
}

export interface SpoofPinnedPost {
  id: string;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
  body: string;
  createdAtRel: string;
  /** Author's badges — surface inline next to display name + @handle
   *  in the pinned post header. */
  badges?: UserBadge[];
}

export interface SpoofMode {
  chatMessages: SpoofChatMessage[];
  pinnedSuperChats: SpoofSuperChat[];
  pinnedPosts?: SpoofPinnedPost[];
}

export interface MobileLiveLayoutProps {
  streamId: string;
  title: string;
  viewMode: ViewMode;
  setViewMode: (next: ViewMode) => void;
  isCreator: boolean;
  isHost: boolean;
  /** True when this space has Max AI Co-Pilot enabled (creator opted
   *  in at create time). Drives the special <MaxCoHostTile /> at the
   *  start of the audience grid in SpacesView, with green-diamond
   *  PFP, gold check, and "Sigma" branding. The actual Max-as-LLM
   *  behavior is wired separately via /api/max/chat — this flag only
   *  governs the on-stage speaker tile. */
  coPilotEnabled?: boolean;
  /** True when Max's LiveKit participant (identity `max-ai`) is
   *  currently the active speaker. Drives the pulse animation on
   *  `<MaxCopilotVideoOverlay />` while Max is talking. Derived
   *  upstream in AudioSpaceLayout from `participantByIdentity.get
   *  (MAX_AI_USER_ID)?.isSpeaking`. Optional / defaults to false so
   *  surfaces that don't care (audio-only paths) can ignore it. */
  maxIsSpeaking?: boolean;
  /** Free-form context the creator seeded for Max in this space. Not
   *  rendered in the grid (it's a system-prompt input), but threaded
   *  through here so the <MaxAIModal>-style chat opened from inside
   *  the room can apply room-scoped scoping when sending messages. */
  coPilotContext?: string | null;
  /** Mid-stream Co-Pilot toggle. Host-only — the menu item only
   *  renders when this handler is wired. Called with the desired
   *  new state (true = on, false = off). The parent (typically
   *  `AudioSpaceLayout`) POSTs to `/api/streams/{id}/copilot`,
   *  which writes the DB flag, fires the bot-lifecycle hook
   *  (spawn / stop), and broadcasts the new state to every
   *  viewer. */
  onToggleCoPilot?: (next: boolean) => void | Promise<void>;
  /** Opens the mid-stream `<MaxAILoreModal />`. Host-only — only
   *  rendered in the 3-dot menu when this handler is wired AND
   *  `coPilotEnabled` is true. The modal itself owns the textarea
   *  + save; the save posts to the same /copilot endpoint the
   *  toggle uses. */
  onOpenMaxLoreEditor?: () => void;
  /** True while the lore drawer is open at the layout root.
   *  Hides the in-room action bar so the only visible footer
   *  is the drawer's own Cancel / Save Lore controls. The drawer
   *  fills the full vertical space from below the title row to
   *  the safe-area bottom, and the action bar would otherwise
   *  peek through underneath because it lives in a separate fixed
   *  layer with its own z-index. */
  loreDrawerOpen?: boolean;
  /** True while the shared MaxStageChatDrawer is open. Hides the
   *  in-room action bar for the same reason — the drawer's
   *  composer + mic + minimize controls are the only footer the
   *  user should see, not the action bar peeking out below. */
  stageChatOpen?: boolean;
  /** True while the listener-side private MaxCoPilotDrawer is open.
   *  Used to unmount the live ChatDrawer subtree so the co-pilot
   *  (z-30) is not obscured by the chat drawer (z-200), and to
   *  close peer drawers (host-info, super-chat) for the same
   *  one-bottom-sheet-at-a-time policy that already governs the
   *  host path. Action-bar visibility is unaffected — the co-pilot
   *  drawer is designed to coexist with the action bar. */
  coPilotDrawerOpen?: boolean;
  /** When true, the in-room ActionBar is fully suppressed. Used when
   *  this layout is embedded inside the LaunchDetailModal: the modal
   *  owns its own permanent 5-button ActionBar across all view modes
   *  (Trading View / Full Video / Voice Chat), so the in-room bar
   *  would double up at the bottom. Default false. */
  suppressInRoomActionBar?: boolean;
  /** Tap handler for the Max co-host tile — opens the in-room Max AI
   *  chat overlay. Owned by the parent (DesktopLiveRoomModal /
   *  /streams/[id] page) so the same callback can flip whatever
   *  overlay state belongs to that surface. No-op when undefined. */
  onOpenMaxCoPilotChat?: () => void;
  currentUser: { id: string; username: string; displayName?: string | null };
  /** True when the signed-in viewer's User row has
   *  `canGiftPoints = true` — flips on the third "Gift Points"
   *  button inside the UserProfileSheet (the modal that opens when
   *  any chat author / PFP is tapped). Off by default so non-admin
   *  viewers never see the affordance. */
  viewerCanGiftPoints?: boolean;

  creator: MobileHost | null;
  coHosts: MobileHost[];
  hosts: MobileHost[];
  cameraTrackByIdentity: Map<string, any>;
  hostMicByIdentity?: Map<string, boolean>;
  raisedHandUserIds?: Set<string>;

  listenerCount: number;
  heartTotal: number;
  laughTotal: number;
  thumbsDownTotal: number;
  tapHeart: () => void;
  tapLaugh: () => void;
  tapThumbsDown: () => void;
  roomHearts?: { id: string; left: number }[];
  roomLaughs?: { id: string; left: number }[];
  roomThumbsDown?: { id: string; left: number }[];

  micOn: boolean;
  toggleMic: () => void | Promise<void>;
  camOn: boolean;
  toggleCam: () => void | Promise<void>;
  myRequestPending: boolean;
  toggleSpeakRequest: () => void | Promise<void>;
  /** Pending stage-join requests visible to hosts. Each entry is one
   *  audience member who tapped "Request to Speak" (Audio) or
   *  "Request Video" (Video). The kind tells the host which kind of
   *  stage seat they're asking for. Empty / undefined when there are
   *  no pending requests. */
  speakRequests?: SpeakRequest[];
  /** Host-side accept handler — promotes the requester to the stage
   *  in whatever role matches their request (speak / video). */
  acceptSpeakRequest?: (userId: string) => void | Promise<void>;
  /** Host-side decline handler — silently drops the request. */
  declineSpeakRequest?: (userId: string) => void | Promise<void>;
  /** True when the local viewer (a speaker / co-host / host on stage)
   *  has raised their hand via the ✋ emoji. Distinct from
   *  `myRequestPending` (which is for listeners using the mic /
   *  Request-to-Speak button). */
  myHandRaised?: boolean;
  /** Toggle the local viewer's raised-hand state. Only applicable
   *  when isHost is true (speakers / co-hosts / hosts). */
  toggleHandRaise?: () => void | Promise<void>;
  endSpace: () => void | Promise<void>;
  /** Host action — mutes every on-stage speaker in one tap. Pass
   *  undefined to hide the menu item entirely. Audio-mode + isHost
   *  gating is handled by the menu component itself. */
  muteAllSpeakers?: () => void | Promise<void>;
  /** Inverse of `muteAllSpeakers` — unmutes every on-stage speaker. */
  unmuteAllSpeakers?: () => void | Promise<void>;
  busy?: boolean;

  tradeToken: FakePumpFunToken | null;
  setTradeToken: (t: FakePumpFunToken | null) => void;

  /** Tokens shown in the pinned-ticker carousel at the top of the
   *  room. Despite the legacy "pinned" name, this list now also holds
   *  tokens that were once pinned and have since been UNPINNED — they
   *  stay visible (more subdued styling) so the user can re-check the
   *  price or repin without searching for them again. The actually-
   *  pinned subset is given by `pinnedTickerAddresses` below. Tokens
   *  are appended to this list when the user pins them and never
   *  removed by unpinning. Empty array = nothing in the bar yet. */
  pinnedTickers?: FakePumpFunToken[];
  /** Speakers/co-hosts/hosts setter — appends new tokens to the bar
   *  via the Pin button in the Ticker tab. Never removes tokens (the
   *  bar accumulates). Pass undefined for listeners so the Pin / Unpin
   *  control row is hidden entirely. */
  setPinnedTickers?: (tokens: FakePumpFunToken[]) => void;
  /** Addresses of tokens in `pinnedTickers` that currently have the
   *  "pinned" styling (strong tinted border + glow + Pin label). The
   *  rest of `pinnedTickers` renders in a subdued style. Empty Set
   *  means everything in the bar is unpinned. When this prop is
   *  omitted entirely (legacy callers), every token in pinnedTickers
   *  is treated as pinned, preserving the pre-split behavior. */
  pinnedTickerAddresses?: Set<string>;
  /** Setter for the pinned-addresses set. Pin = add address. Unpin =
   *  remove address (the token itself stays in pinnedTickers). Pass
   *  undefined for listeners — Pin / Unpin controls won't render. */
  setPinnedTickerAddresses?: (next: Set<string>) => void;

  /** Currently overlaid ticker (Video / STAGE mode only) — shows up
   *  as a translucent ticker + chart pinned on top of the video feed
   *  so on-stage participants can pull up a chart without taking
   *  over the screen. `null` when no overlay is active. */
  overlayTicker?: FakePumpFunToken | null;
  /** Speakers/co-hosts/hosts setter for the in-video ticker overlay.
   *  Pass undefined for listeners so the Overlay button doesn't
   *  render in the Ticker tab. */
  setOverlayTicker?: (t: FakePumpFunToken | null) => void;

  /** Host-pinned NFT collections (Magic Eden). Same role as
   *  `pinnedTickers` but for NFT collections — surfaces in the
   *  pinned carousel below Super Chats and (in Video mode) the
   *  in-video overlay slot. Empty array = none pinned. */
  pinnedCollections?: MagicEdenCollection[];
  /** Speakers/co-hosts/hosts setter for the pinned NFT collection
   *  list. Undefined for listeners hides the Pin button on
   *  collection search results. */
  setPinnedCollections?: (next: MagicEdenCollection[]) => void;
  /** Currently overlaid NFT collection (Video / STAGE mode only).
   *  Mutually exclusive with `overlayTicker` — only one overlay
   *  shows at a time; whichever was set last wins. */
  overlayCollection?: MagicEdenCollection | null;
  /** Speakers/co-hosts/hosts setter for the in-video collection
   *  overlay. Undefined for listeners hides the Overlay button. */
  setOverlayCollection?: (c: MagicEdenCollection | null) => void;

  /** Host-pinned Presale / Prediction cards. Same role as
   *  `pinnedTickers` / `pinnedCollections` but for the cards inside
   *  the PresalePanel drawer (Pump.Max Presales + Prediction
   *  Markets tabs). Loose-typed `any[]` placeholder — the real
   *  card types haven't shipped yet. The data layer (column +
   *  broadcasts + state seeding) is in place so the UI work can
   *  drop in without further plumbing. Empty array = none pinned. */
  pinnedPresales?: any[];
  /** Speakers/co-hosts/hosts setter for the pinned presale list.
   *  Undefined for listeners hides the Pin button on presale /
   *  prediction cards once that UI lands. */
  setPinnedPresales?: (next: any[]) => void;
  /** Currently overlaid Presale / Prediction card on the video
   *  pane. Same `any | null` placeholder rationale as
   *  `pinnedPresales`. Mutual-exclusion policy with overlayTicker /
   *  overlayCollection is the live-room UI's responsibility. */
  overlayPresale?: any | null;
  /** Speakers/co-hosts/hosts setter for the in-video presale
   *  overlay. Undefined for listeners hides the Overlay button on
   *  presale / prediction cards once that UI lands. */
  setOverlayPresale?: (p: any | null) => void;

  /** Host-pinned PredictionMarket ids — same role as
   *  `pinnedPresales` but for the Predictions tab inside the
   *  PresalePanel drawer. Source of truth lives in AudioSpaceLayout;
   *  this list drives the "Pinned" tag on each LivePredictionCard
   *  and is mutated by the card's tap-to-pin gesture. v1 stores
   *  only the id list (cards re-fetch their own market data from
   *  /api/prediction-markets/open) so we don't double the
   *  payload size in the broadcast layer when this is wired into
   *  the persisted pinned-state route. */
  pinnedPredictionMarkets?: LivePredictionCardData[];
  /** Setter for the pinned-prediction id list. Undefined for
   *  listeners hides the tap-to-pin interaction. */
  setPinnedPredictionMarkets?: (next: LivePredictionCardData[]) => void;

  /** Max AI responses that someone in the room has pinned via the
   *  MaxCoPilotDrawer's 3-dot menu. Rendered as cards at the head
   *  of the pinned carousel (same shape language as PinnedTickerCard).
   *  Tapping a card opens the expand modal showing the full Q&A
   *  thread. Empty array = nothing pinned. */
  pinnedMaxResponses?: PinnedMaxResponse[];
  /** Currently overlaid Max AI response on the video pane — a
   *  floating bubble showing the full Q&A on top of the
   *  livestream. Set by the host via the pinned-max card's 3-dot
   *  menu's "Overlay" action; cleared by tapping the X on the
   *  bubble. null = no overlay active. */
  overlayMaxResponse?: PinnedMaxResponse | null;
  /** Speakers/co-hosts/hosts setter for the in-video Max-response
   *  overlay. Undefined for listeners hides the Overlay menu item
   *  on the pinned-max card. */
  setOverlayMaxResponse?: (r: PinnedMaxResponse | null) => void;

  /** Host-only setter for pinned posts array in live space. */
  setPinnedPosts?: (next: SpoofPinnedPost[]) => void;

  /** Host-only setter for the pinned super-chats array — powers the
   *  bubble menu's Unpin item (same owner-state pattern as
   *  setPinnedPosts). When absent the Unpin item is hidden. */
  setPinnedSuperChats?: (next: SpoofSuperChat[]) => void;

  hostUsername: string;
  hostReferralCode: string;
  hostWalletAddress: string | null;
  hostEthereumAddress?: string | null;
  charityWalletAddress?: string | null;
  hostIsVerified?: boolean;
  hostBadges?: { orgSlug: string; orgName: string; badgeUrl: string | null }[];
  /** Host's current Sigma Points (engagement total). Surfaces as
   *  the green 💎 badge on the host info chip in the top bar so
   *  the audience sees the host's total at a glance. Production
   *  wires this to `computePointsForUser(creator.id)` so the
   *  badge stays in sync with the rest of the app's leaderboards. */
  hostPoints?: number;

  /** Creator-only inline title editor. When provided, the title row
   *  shows a pencil icon. Save → fires this callback. */
  onTitleChange?: (next: string) => void | Promise<void>;

  /** Latest "you've been invited to speak / go on video" notice for
   *  the LOCAL viewer. When this transitions to a new id, the layout
   *  pops up the InviteToSpeakToast at the top of the screen with
   *  Accept / Decline buttons. Set to `null` to clear (e.g. after
   *  the user has acted on it or it auto-dismissed). */
  incomingSpeakInvite?: InviteToSpeakNotice | null;
  /** Fires when the invited user accepts. Production wiring should
   *  promote them to the stage in the seat kind matching the invite. */
  onAcceptSpeakInvite?: (notice: InviteToSpeakNotice) => void;
  /** Fires when the invited user declines. The host may want to log
   *  this for "X declined invite" analytics; the toast just dismisses. */
  onDeclineSpeakInvite?: (notice: InviteToSpeakNotice) => void;
  /** Host-side fire-and-forget — when the host taps Invite to Speak
   *  on someone's profile sheet. Production wiring should publish a
   *  realtime event scoped to the target user's session that becomes
   *  their `incomingSpeakInvite` on the receiving end. */
  onSendSpeakInvite?: (target: MobileHost) => void;
  /** Host-side fire-and-forget — when the host taps Invite to
   *  Co-host on someone's profile sheet. Higher-trust promotion than
   *  speaker (co-hosts get equal billing on the audience grid + can
   *  pin/unpin / mute speakers). Production wiring should publish a
   *  realtime event scoped to the target's session. */
  onSendCohostInvite?: (target: MobileHost) => void;

  /** Newest super chat that just landed in this room. When this changes
   *  (different `id` than the last one we saw), we react based on
   *  the active room mode:
   *    • Video / STAGE — if the amount qualifies for a celebration
   *      tier (>= $20), play the tiered particle overlay on the
   *      video for ~3s. Either way, pin to the drawer + read aloud.
   *      The old "flying card" visual is gone; the celebration is
   *      the new premium signal.
   *    • Audio — pin immediately and read aloud (no celebration on
   *      this surface; the pinned strip + voice readout is the
   *      acknowledgement on Audio).
   *  Set to `null` to clear the active flying state (e.g. after the
   *  parent has consumed the pin callback). */
  incomingSuperChat?: SpoofSuperChat | null;
  /** Fires when a Super Chat triggers the celebration in Video
   *  mode. Receives the chat itself + the points amount
   *  (`amountUsd × 100`) that should be credited to the sender.
   *  Production wiring should run this through the existing
   *  /api/points pipeline so the sender's green-glow counter
   *  updates in real-time across every device in the room. The
   *  test fixture uses it to bump the local sigmaPoints state.
   *  Audio-mode receipts do NOT fire this. */
  onSuperChatCelebration?: (
    sc: SpoofSuperChat,
    points: number
  ) => void;
  /** Called when the layout has finished handling an incoming super
   *  chat and the parent should add it to its pinned list (and clear
   *  the `incomingSuperChat` slot). Fires for BOTH Audio and Video
   *  modes — Audio fires it immediately on receipt, Video fires it
   *  when the readout completes (or the 8s safety timer elapses). */
  onPinSuperChat?: (sc: SpoofSuperChat) => void;

  /** Spoof / mockup mode — replaces ChatPanel with FakeChatList,
   *  pulls pinned content from the spoof object instead of live data. */
  spoof?: SpoofMode;

  /** When true, every viewport-breakpoint-driven chrome variant
   *  inside the live room renders its mobile shape — even at lg+
   *  viewports. Used by the desktop live-room modal so the inner
   *  layout reads as a real phone instead of switching into the
   *  desktop ViewModeSelector / other lg+ variants. Defaults to
   *  false (the regular live-room page keeps responsive behavior). */
  forceMobileChrome?: boolean;

  /** Identifies the LOCAL viewer as the room's CURRENT host. Distinct
   *  from `isCreator` — the original creator of the space owns the
   *  permanent profile post + recording attribution forever, while
   *  the "current host" is who actually has stage-control rights at
   *  this moment. After a host transfer the original creator becomes
   *  a regular co-host (or leaves entirely) and the recipient becomes
   *  the current host.
   *
   *  Defaults to `isCreator` when undefined so existing callers that
   *  haven't wired the transfer flow keep their previous behavior:
   *  the creator IS the current host. New callers should pass an
   *  explicit boolean reflecting the room's transfer state. */
  isCurrentHost?: boolean;
  /** Host-only fire-and-forget — fires when the current host taps a
   *  co-host inside the Transfer Host picker. Production wiring
   *  should publish a realtime event so EVERY participant flips
   *  the runtime "current host" identity to the chosen co-host;
   *  the local viewer stays in the room as a regular co-host. The
   *  Stream's `creatorId` (and the timeline post + recording that
   *  reference it) MUST NOT change — only the in-room role flag. */
  onTransferHost?: (targetUserId: string) => void | Promise<void>;
  /** Variant of `onTransferHost` — same role hand-off, but the
   *  current host ALSO leaves the room afterwards (used when they
   *  need to step away entirely). Implementations should chain a
   *  `router.push("/streams")` (or close the modal) on top of the
   *  transfer broadcast. */
  onHandOffAndLeave?: (targetUserId: string) => void | Promise<void>;

  /** Full-screen "video player" mode. When true:
   *    • TopBar + FixedTitleRow + pinned super chats + pinned posts
   *      are hidden so the video / audience grid fills the surface.
   *    • A floating Minimize button surfaces in the top-right of
   *      the room — taps fire `onToggleFullScreen(false)`.
   *    • The bottom action bar still renders on top of the video.
   *  When `onToggleFullScreen` is wired in, the 3-dot menu surfaces
   *  a "Full Screen" / "Exit Full Screen" item that flips this flag.
   *  The desktop live-room modal also reacts: its phone-frame
   *  expands to fill the viewport while this flag is true. */
  isFullScreen?: boolean;
  /** Toggles the fullscreen flag. The 3-dot menu shows a Full Screen
   *  item when this is wired; tapping fires `(!isFullScreen)`. The
   *  Minimize button fires `(false)` directly. */
  onToggleFullScreen?: (next: boolean) => void;
}

/* ── Constants ────────────────────────────────────────────────────── */

const REACTION_EMOJIS = ["❤️", "👏", "💀", "👍", "👎", "🔥", "🚀", "😂"];

// TopBar reserves a generous X Spaces–style band at the top of the
// live room. The chrome sits at the BOTTOM of this band; everything
// above it is breathing buffer. The buffer is sized so non-notched
// devices (Android, desktop) still feel airy — see the explicit
// `max(env(safe-area-inset-top), MIN)` floor in the TopBar style.
//
//   ┌─────────────────────┐  ← top of viewport (notch / safe area)
//   │   safe-area-top     │
//   │ + breathing buffer  │  ← TOP_BAR_BREATHING_PX
//   ├─────────────────────┤
//   │  chrome row (icons) │  ← TOP_BAR_CHROME_PX
//   └─────────────────────┘  ← top of room body
//
// Background fades from FULLY TRANSPARENT at the very top edge to a
// barely-there black at the chrome row, so the avatar grid behind the
// breathing buffer reads through clearly.
const TOP_BAR_CHROME_PX = 56;
const TOP_BAR_BREATHING_PX = 56;
// Floor for the safe-area inset on non-notched devices, so the chrome
// isn't jammed against the very top edge on Android / desktop.
const TOP_BAR_MIN_INSET_PX = 20;
const TOP_BAR_PX = TOP_BAR_CHROME_PX + TOP_BAR_BREATHING_PX; // 112
// Bottom action bar — floats above the home-indicator inset like
// X Spaces. ACTION_BAR_PX is the bar's intrinsic height (button row +
// internal vertical padding). ACTION_BAR_BOTTOM_INSET_PX is the gap
// between the bar's BOTTOM edge and the safe-area-inset-bottom — i.e.
// the visible breathing room beneath the bar.
export const ACTION_BAR_PX = 76;
export const ACTION_BAR_BOTTOM_INSET_PX = 16;
// Reserved vertical space, in pixels, for the locked pinned area at
// the top of every view (room title row + pinned super chats row +
// pinned post card). The chat drawer's top edge anchors below this
// so it never covers the pinned content on the main screen.
const PINNED_AREA_RESERVED_PX = 280;
const DRAWER_TOP_PX = TOP_BAR_PX + PINNED_AREA_RESERVED_PX; // 332

// ─────────────────────────────────────────────────────────────────
// TEMPORARY UI STUB — DO NOT SHIP TO PRODUCTION.
// ─────────────────────────────────────────────────────────────────
// Placeholder mp4 used so the live-room "Create Clip" flow has a
// real video to show in CreateClipModal's preview canvas. There is
// NO actual recording happening yet — `ClipRecordingIndicator` just
// runs a 30-second countdown, and when it finishes we hand this URL
// to the editor so the trim handles, video filters, and overlay
// placements have something to manipulate.
//
// Why Sintel: it's a public test asset on Google's GTV videos
// bucket (same family as the audio sample CreateClipModal already
// uses for voice-effect previews). The MP4 is short enough to feel
// natural inside a 30-second trim window — the previous stub was
// Big Buck Bunny, which clocks in at ~10 minutes and made the
// dual-handle UX feel disconnected from the recording duration.
//
// REMOVE when the actual recording engine lands. The engine should
// capture whatever the room visually renders for the local viewer —
// see `ClipRecordingIndicator`'s doc comment for the full per-mode
// spec (Audio: PFP grid + chat + tickers; STAGE / TRADE: video feed
// + every overlay including TA tools, live trades, ticker pill,
// captions). Its output URL flows back into the live room via
// `setRecordedVideoUrl` (declared inside MobileLiveLayout) and that
// state is what the editor reads — so swapping the engine in is a
// one-line change at the call site, not a refactor.
export const CLIP_RECORDING_STUB_URL =
  "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/Sintel.mp4";

/* ──────────────────────────────────────────────────────────────────── */

export function MobileLiveLayout(props: MobileLiveLayoutProps) {
  const { viewMode } = props;
  const [chatOpen, setChatOpen] = useState(false);
  const [hostInfoOpen, setHostInfoOpen] = useState(false);
  const [superChatOpen, setSuperChatOpen] = useState(false);

  // Peer-drawer coordination — only one bottom-sheet can be open
  // at a time. The lore drawer, the shared MaxStageChatDrawer, and
  // the listener-side MaxCoPilotDrawer all live above
  // MobileLiveLayout (lore at AudioSpaceLayout, the two Max
  // drawers at StreamRoom), so none of them can reach in and close
  // the chat / host-info / super-chat drawers directly; instead
  // each signals its open state via a prop (`loreDrawerOpen` /
  // `stageChatOpen` / `coPilotDrawerOpen`), and we react here by
  // closing any peer drawers that share the same bottom-sheet
  // slot. The reverse direction (chat opens → lore / stage-chat /
  // co-pilot closes) doesn't need a hook here because the action
  // bar is hidden whenever loreDrawerOpen or stageChatOpen is true
  // (so chat physically can't be opened from there), and on the
  // listener path the co-pilot's own backdrop captures taps
  // outside the drawer before the action bar's chat button can
  // fire.
  useEffect(() => {
    if (
      props.loreDrawerOpen ||
      props.stageChatOpen ||
      props.coPilotDrawerOpen
    ) {
      setChatOpen(false);
      setHostInfoOpen(false);
      setSuperChatOpen(false);
    }
  }, [
    props.loreDrawerOpen,
    props.stageChatOpen,
    props.coPilotDrawerOpen,
  ]);
  // Clip-recording flow — three-phase state machine driven from the
  // emoji popover's "Create Clip" item:
  //   "idle"      — nothing to render; default state.
  //   "recording" — ClipRecordingIndicator renders in the bottom-
  //                 left of the room (NOT a fullscreen modal —
  //                 live audio + video keep playing) with a 30-
  //                 second countdown. When it hits zero the
  //                 indicator calls `onComplete` and we transition
  //                 to "editing".
  //   "editing"   — The shared CreateClipModal (the same component
  //                 used by every ENDED-space "Clip" pill across
  //                 timeline, profile, and /streams Replays) opens
  //                 on top of the live room with the full editor:
  //                 preview canvas, dual-handle trim, caption +
  //                 font picker, music dropdown, visuals toggles,
  //                 post-to selector, and Discard / Post CTAs.
  //                 Live audio keeps playing behind it because the
  //                 modal portals over the room without unmounting
  //                 anything.
  // Cancel paths flip back to "idle" without going through "editing".
  const [clipPhase, setClipPhase] = useState<"idle" | "recording" | "editing">(
    "idle"
  );
  // URL of the freshly recorded clip, threaded into CreateClipModal's
  // `recordedVideoUrl` prop when `clipPhase === "editing"`.
  //
  // Lifecycle:
  //   1. Stays `null` while idle and during the recording countdown.
  //   2. ClipRecordingIndicator's `onComplete` sets this to the
  //      stub URL (TEMPORARY — see CLIP_RECORDING_STUB_URL above)
  //      BEFORE flipping clipPhase to "editing", so the editor
  //      mounts already pointing at a valid source on first paint.
  //      No flash of the static-background fallback.
  //   3. The editor's onClose resets BOTH this and clipPhase, so
  //      reopening the flow always starts from a clean slate.
  //
  // When the real recording engine lands, swap the stub URL inside
  // the onComplete handler for whatever the engine returns. The
  // shape of this state — `string | null`, modal reads from it —
  // does not change.
  const [recordedVideoUrl, setRecordedVideoUrl] = useState<string | null>(
    null
  );
  // Presale / Predictions panel — bottom sheet that toggles between
  // Pump.Max Presale Cards and Prediction Market Cards. Opened from
  // the chart-icon button on the far right of the action bar.
  const [presalePanelOpen, setPresalePanelOpen] = useState(false);
  // Decks — the right-drawer command deck (compact DEX + prediction markets).
  // Opened from the rightmost action-bar button; a pinned ticker/market tap
  // sets `decksLoadTarget` so the deck opens straight to that item.
  const [decksOpen, setDecksOpen] = useState(false);
  const [decksLoadTarget, setDecksLoadTarget] = useState<DeckLoadTarget>(null);
  // Prediction markets pinned to the room from Decks (host action). Local for
  // this frontend pass — cross-viewer broadcast lands with the escrow backend.
  const [deckPinnedMarkets, setDeckPinnedMarkets] = useState<DeckMarket[]>([]);
  // Left-drawer chat mode. Audience → "public"; host/co-host/speaker → "stage"
  // by default (Max-managed), with an in-drawer toggle to public. Set on open.
  const [chatMode, setChatMode] = useState<"stage" | "public">("public");
  // Role-aware left-drawer opener — the bottom-nav Chat button + every in-view
  // chat affordance route through this so a host lands in Stage Chat and an
  // audience member in public Chat, both inside the same drawer (togglable).
  const openChatDrawer = () => {
    setChatMode(props.isHost ? "stage" : "public");
    setChatOpen(true);
  };
  const openTokenInDecks = (token: FakePumpFunToken) => {
    // Clear any stale chat-ticker focus so a LATER Chat-button open lands on the
    // role-aware Stage/Public chat, not the ticker tab (this path opens Decks,
    // not the chat drawer, so the chat drawer's onClose never clears it).
    setTickerFocus(null);
    setDecksLoadTarget({ kind: "token", token });
    setDecksOpen(true);
  };
  // Requests panel — opens from the 3-dot menu's "Requests" item.
  // Renders the full list of pending speak/video requests with
  // accept/decline controls per row. Host-side surface; listeners
  // never see the menu item that opens it.
  const [requestsPanelOpen, setRequestsPanelOpen] = useState(false);
  // Transfer-host picker — opens from the 3-dot menu's "Transfer
  // Host" or "Hand Off & Leave" items. The mode determines the
  // confirmation copy + post-transfer behavior:
  //   • "transfer" — local viewer stays in the room as a regular
  //     co-host after the transfer.
  //   • "handoff"  — local viewer leaves the room after transferring.
  // Current host only — listeners + non-current-hosts never see
  // the menu items that flip this open.
  const [transferPickerMode, setTransferPickerMode] = useState<
    "transfer" | "handoff" | null
  >(null);

  // ── Presale contribute-modal launch ────────────────────────────
  // When the host taps a pinned-presale card in the drawer or the
  // on-video presale overlay bubble, we open `PumpMaxActionModal`
  // for that launch. Lifting the modal state here (vs each
  // PumpMaxCard owning its own) lets multiple surfaces — the
  // drawer, the on-video bubble — all open the same modal type
  // without duplicating render trees.
  const [presaleModalLaunch, setPresaleModalLaunch] =
    useState<FakePumpMaxLaunch | null>(null);

  // ── Pinned post overlay slot ────────────────────────────────────
  // When a host taps "Overlay" on a pinned post in the pinned
  // drawer (video side only), we mount a small floating card on
  // top of the live video showing the post's body + author. Tap
  // the X to dismiss. Local state for now; real broadcast/persist
  // wiring (parallel to overlayTicker) is a follow-up.
  const [overlayPost, setOverlayPost] = useState<SpoofPinnedPost | null>(
    null
  );

  // ── Pinned super-chat overlay slot ─────────────────────────────
  // Companion to `overlayPost` for super chats. The "Overlay"
  // menu item on a Super Chat bubble used to fire the typewriter
  // banner (text-only readout) — but the user wants Overlay to
  // mount the WHOLE BUBBLE on the video. Text readout now lives
  // on the Σ glyph button instead. The bubble is rendered as a
  // floating card inside VideoView; X dismisses.
  const [overlaySuperChat, setOverlaySuperChat] =
    useState<SpoofSuperChat | null>(null);

  // (The top-pinned strip above the video is intentionally
  // removed. Reason: it took up too much vertical real estate.
  // The on-video Overlay path is now the only way to get a
  // pinned item onto the video; everything else stays in the
  // drawer carousel. If you ever want the strip back, restore
  // `topPinnedItem` state + the toggleTopPinned* helpers + the
  // `topPinnedItem` block in VideoView.)

  // ── Super-chat "Overlay on Video" trigger ──────────────────────
  // When the host taps "Overlay on Video" on a pinned super chat,
  // we replay the existing typewriter banner (the same one the
  // Super Chat Ticker toggle drives) for that message. That gives
  // hosts a way to re-broadcast a pinned message visually without
  // any net-new overlay surface. Reusing the existing tickerBanner
  // path means the message animates in, lingers 4s, fades out —
  // exactly like a fresh super chat.
  const replaySuperChatOverlay = (sc: SpoofSuperChat) => {
    // Only meaningful in Video / STAGE mode (the typewriter only
    // renders there). Bail silently in Audio so the menu item is
    // a safe no-op when accidentally tapped.
    if (props.viewMode !== "STAGE" && props.viewMode !== "TRADE") {
      return;
    }
    const text = `$${sc.amountUsd} from @${sc.username} — ${sc.message}`;
    setTickerBanner({
      id: `${sc.id}:replay:${Date.now()}`,
      full: text,
      visible: 0,
      phase: "typing",
    });
  };

  // ── Drawer-visible super chat / post lists ─────────────────────
  // Whatever's currently OVERLAID on the video gets filtered out
  // of the drawer carousel — same item shouldn't render in two
  // places at once. Top-pinned strip is gone, so the only
  // "elevation" left is the overlay slot.
  const elevatedSuperChatId = overlaySuperChat?.id ?? null;
  const drawerVisibleSuperChats =
    elevatedSuperChatId == null
      ? props.spoof?.pinnedSuperChats
      : props.spoof?.pinnedSuperChats?.filter(
          (sc) => sc.id !== elevatedSuperChatId
        );

  const elevatedPostId = overlayPost?.id ?? null;
  const drawerVisiblePosts =
    elevatedPostId == null
      ? props.spoof?.pinnedPosts
      : props.spoof?.pinnedPosts?.filter(
          (p) => p.id !== elevatedPostId
        );

  // Same filtering for pinned presales — when a presale is
  // currently overlaid as the on-video bubble, drop it from the
  // drawer carousel so reopening the drawer doesn't show the
  // same launch in two places at once.
  const elevatedPresaleId = (props.overlayPresale as any)?.id ?? null;
  const drawerVisiblePresales =
    elevatedPresaleId == null
      ? props.pinnedPresales
      : props.pinnedPresales?.filter(
          (p) => p && (p as any).id !== elevatedPresaleId
        );

  // Spoof prop override that VideoView consumes — same as the
  // upstream `props.spoof` but with the elevated super chat /
  // post filtered out of the pinned arrays. Makes the drawer
  // and the video-overlay / top-pinned surfaces mutually
  // exclusive automatically; the views don't need to know about
  // overlay state to do the filtering.
  const drawerSpoof: SpoofMode | undefined = props.spoof
    ? {
        ...props.spoof,
        pinnedSuperChats: drawerVisibleSuperChats ?? [],
        pinnedPosts: drawerVisiblePosts,
      }
    : props.spoof;

  // (toggleTopPinned helpers removed alongside the top-strip.)

  // ── Pinned super-chat 3-dot menu wiring ────────────────────────
  // Plain object recreated each render — NOT memoized. The
  // previous `useMemo` with `[topPinnedItem]` deps captured a
  // stale `replaySuperChatOverlay` closure whose closed-over
  // `props.viewMode` could be out of date if the user switched
  // view mode without changing topPinnedItem in between. That
  // made the Overlay menu item silently bail (early-return on
  // AUDIO check) even when the room had since moved to STAGE.
  // Recreating the bundle on every render is cheap and the
  // closures are always fresh.
  //
  // Wiring status per action:
  //   • Pin to Top           → wired to local `toggleTopPinned`.
  //   • Overlay on Video     → fires the typewriter banner
  //                            directly (logic inlined here so
  //                            the closure always reads current
  //                            props.viewMode).
  //   • Unpin                → REAL: filters the chat out of the
  //                            owner's pinned array via the threaded
  //                            `setPinnedSuperChats` (same pattern as
  //                            handleUnpinPost). Hidden when the
  //                            owner didn't thread a setter.
  //   • Report               → HIDDEN until the moderation API ships
  //                            (was a console stub that looked like a
  //                            working action and did nothing).
  const pinnedSuperChatActions = {
    // Top-pinned slot is gone; keep `topPinnedSuperChatId: null`
    // for prop-shape compatibility with PinnedSuperChats / the
    // `MobileLiveLayoutProps` bundle type. Could be removed
    // entirely with a wider refactor, but null keeps the type
    // happy and the menu code dead-codes the "Pin to top" path
    // since the handler is undefined.
    topPinnedSuperChatId: null as string | null,
    onTogglePinTop: undefined as ((sc: SpoofSuperChat) => void) | undefined,
    onUnpin: props.setPinnedSuperChats
      ? (sc: SpoofSuperChat) => {
          props.setPinnedSuperChats!(
            (props.spoof?.pinnedSuperChats ?? []).filter(
              (p) => p.id !== sc.id
            )
          );
          // If this chat is currently overlaid on the video, clear the
          // overlay too — an unpinned chat shouldn't linger on screen.
          setOverlaySuperChat((cur) => (cur?.id === sc.id ? null : cur));
        }
      : undefined,
    onOverlayOnVideo: (sc: SpoofSuperChat) => {
      // Mounts the WHOLE bubble as a floating card on top of the
      // video (state read by VideoView and rendered there). Used
      // to fire the typewriter banner instead, but the user wants
      // Overlay = the actual bubble on screen, NOT a text
      // readout. Text-only readout now lives on the Σ glyph
      // button on each bubble (see SuperChatRow's Σ).
      if (props.viewMode !== "STAGE" && props.viewMode !== "TRADE") {
        return;
      }
      setOverlaySuperChat(sc);
    },
    // Report — intentionally NOT wired: there's no moderation endpoint
    // yet, and a menu item that silently console.logs reads as a working
    // action that ate the report. The viewer menu falls back to its
    // existing "No actions available" state until the pipeline ships.
    onReport: undefined as ((sc: SpoofSuperChat) => void) | undefined,
    onTextReadout: (sc: SpoofSuperChat) => {
      // Fires the existing tickerBanner typewriter for this
      // super chat. Used to be the Overlay menu's behavior;
      // moved here so Overlay can mount the bubble itself on
      // the video and the Σ glyph stays the canonical "read
      // aloud / show as text" affordance. STAGE / TRADE only —
      // bail silently otherwise so the Σ button on AUDIO is a
      // safe no-op.
      if (props.viewMode !== "STAGE" && props.viewMode !== "TRADE") {
        return;
      }
      const text = `$${sc.amountUsd} from @${sc.username} — ${sc.message}`;
      setTickerBanner({
        id: `${sc.id}:readout:${Date.now()}`,
        full: text,
        visible: 0,
        phase: "typing",
      });
    },
  };
  // Effective "is current host" — defaults to `isCreator` when the
  // caller hasn't wired the transfer flow, preserving existing
  // behavior. After a real transfer the parent sets `isCurrentHost`
  // to false on the previous host's session and true on the new
  // one. The original creator's `isCreator` flag NEVER changes —
  // that drives the permanent profile post + recording attribution.
  const isCurrentHost = props.isCurrentHost ?? props.isCreator;
  // Currently-open user-profile bottom sheet — set when ANY viewer
  // taps a PFP in the audience grid. Available to hosts AND
  // listeners; the sheet is purely informational, accept/decline
  // for hosts still happens from the Requests panel.
  const [profileSheetHost, setProfileSheetHost] =
    useState<MobileHost | null>(null);
  // Ids the host has already dismissed from the inline notification
  // banner. The request itself stays in `speakRequests` (still
  // visible in the Requests panel) until the host accepts or
  // declines; this is purely a "don't keep popping the same banner
  // back up" tracker scoped to the current session.
  const [bannerDismissedIds, setBannerDismissedIds] = useState<Set<string>>(
    () => new Set()
  );
  const [bodyMode, setBodyMode] = useState<"video" | "faces">("video");
  const [tickerFocus, setTickerFocus] = useState<FakePumpFunToken | null>(null);
  // Emoji-reaction state. Audio mode: a single emoji shown big over
  // the user's own PFP for 2.5s. Video mode: array of floating emojis
  // that drift up across the screen like the heart-spam pattern.
  const [selfReactionEmoji, setSelfReactionEmoji] = useState<string | null>(
    null
  );
  const [floatingEmojis, setFloatingEmojis] = useState<
    { id: string; left: number; emoji: string }[]
  >([]);
  const onEmojiReact = (emoji: string) => {
    // ✋ is the speaker/co-host/host raise-hand gesture. It does NOT
    // call toggleSpeakRequest (which is the LISTENER's mic-button
    // flow). Speakers raise their hand via the emoji popover; the
    // hand auto-clears when they unmute their mic (handled in
    // useEffect below). Listeners shouldn't even see this emoji —
    // EmojiReactButton hides it when isHost is false.
    if (emoji === "✋") {
      if (props.isHost && props.toggleHandRaise) {
        void props.toggleHandRaise();
      }
      return;
    }
    if (viewMode === "AUDIO") {
      setSelfReactionEmoji(emoji);
      window.setTimeout(() => {
        setSelfReactionEmoji((cur) => (cur === emoji ? null : cur));
      }, 1500);
    } else if (viewMode === "STAGE") {
      const id = `e-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const left = 30 + Math.random() * 40; // 30–70% across the room
      setFloatingEmojis((prev) => [...prev, { id, left, emoji }]);
      window.setTimeout(() => {
        setFloatingEmojis((prev) => prev.filter((e) => e.id !== id));
      }, 1500);
    }
  };

  // Auto-clear raised hand when mic unmutes. The whole point of
  // raising your hand is to signal "I'd like to speak"; once the
  // user unmutes, that signal is satisfied and should reset.
  useEffect(() => {
    if (props.micOn && props.myHandRaised && props.toggleHandRaise) {
      void props.toggleHandRaise();
    }
    // Only react to micOn flipping ON; ignore other changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.micOn]);
  // Tapping the host info pill in the top bar opens the
  // HostInfoPanel modal — the original dropdown that surfaces
  // referral code, Solana / Ethereum / charity wallets with
  // clipboard buttons, and the badge row. Diamond points are
  // surfaced *inside* that modal (see the `points` prop wired
  // below) so the audience can read the host's total without
  // taking up horizontal space in the top bar's chrome row.
  // PFP taps inside the audience grid still open the bottom-sheet
  // UserProfileSheet — that's `setProfileSheetHost`, NOT this
  // handler.
  const openHostInfo = () => {
    setHostInfoOpen(true);
  };
  // Set of user IDs with a pending speak/video request — derived
  // from `speakRequests` so the audience grid can render a small
  // green dot on each requester's PFP. Computed once per render
  // instead of on every tile so we don't allocate a new Set per
  // child.
  const pendingRequestUserIds = useMemo(
    () => new Set((props.speakRequests ?? []).map((r) => r.userId)),
    [props.speakRequests]
  );

  // ── Read-aloud preference (persisted across sessions) ──
  // The 3-dot menu's "Read Super Chats Aloud" toggle writes this
  // localStorage key so the user's choice survives reloads. Default
  // is OFF — the Σ button stays available for manual replay either
  // way; auto-readout for incoming chats is opt-in.
  const READ_ALOUD_KEY = "sigma:readSuperChatsAloud";
  const [readAloudEnabled, setReadAloudEnabled] = useState<boolean>(false);
  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      const raw = window.localStorage.getItem(READ_ALOUD_KEY);
      if (raw === "0") setReadAloudEnabled(false);
      else if (raw === "1") setReadAloudEnabled(true);
    } catch {
      /* localStorage may be blocked — keep default */
    }
  }, []);

  // Independent companion toggle — "Super Chat Ticker" (Video mode
  // only). When on, tapping the Σ button also types the latest
  // super chat across the top of the video like a marquee. Both
  // toggles work independently:
  //   • Ticker off, Read Aloud off → Σ silently does nothing visible
  //     beyond the existing manual-replay speech (which manual
  //     gestures always honor).
  //   • Ticker on only → typewriter, no voice.
  //   • Read Aloud on only → voice, no banner.
  //   • Both on → voice + banner.
  // Persisted under its own localStorage key so it doesn't tangle
  // with the read-aloud preference. Default OFF.
  const TICKER_KEY = "sigma:superChatTicker";
  const [superChatTickerEnabled, setSuperChatTickerEnabled] =
    useState<boolean>(false);
  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      const raw = window.localStorage.getItem(TICKER_KEY);
      if (raw === "0") setSuperChatTickerEnabled(false);
      else if (raw === "1") setSuperChatTickerEnabled(true);
    } catch {
      /* ignore */
    }
  }, []);
  const toggleSuperChatTicker = () => {
    setSuperChatTickerEnabled((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(TICKER_KEY, next ? "1" : "0");
      } catch {
        /* ignore */
      }
      // Flipping OFF mid-animation clears any in-flight banner so
      // the user gets immediate feedback that the toggle worked.
      if (!next) setTickerBanner(null);
      return next;
    });
  };

  // Active typewriter banner — null when nothing is animating. The
  // banner runs through three phases:
  //   • "typing"    — characters are being revealed one by one.
  //   • "lingering" — full message is on screen; we hold it visible
  //                   for the read window so the audience has time
  //                   to actually read it before it goes away.
  //   • "fading"    — opacity transitions from 100 → 0 over
  //                   TICKER_FADE_MS so the dismissal is smooth
  //                   instead of an abrupt unmount.
  // After the fade completes the banner is set to null.
  // `id` matches the source super chat so we can dedupe and avoid
  // restarting the same banner on a re-render.
  const [tickerBanner, setTickerBanner] = useState<{
    id: string;
    full: string;
    visible: number;
    phase: "typing" | "lingering" | "fading";
  } | null>(null);
  // How long the fully-typed banner stays at full opacity before the
  // fade kicks in. The user picked 4s — long enough to read a
  // ~100-char super chat without rushing, short enough that the
  // ticker doesn't outstay its welcome on busy chats.
  const TICKER_LINGER_MS = 4_000;
  // Opacity-transition duration — matches the Tailwind
  // `duration-300` on the banner element so React clears the
  // banner exactly when the CSS transition ends.
  const TICKER_FADE_MS = 300;
  // Drives the three-phase animation. One useEffect fires on every
  // tickerBanner change; the body branches on the current phase to
  // schedule the next transition.
  useEffect(() => {
    if (!tickerBanner) return;
    // Typing phase — advance the visible-char counter, or transition
    // into lingering once the full message is on screen.
    if (tickerBanner.phase === "typing") {
      if (tickerBanner.visible >= tickerBanner.full.length) {
        // Just finished typing — flip to lingering so the read-window
        // timer below kicks in on the next render.
        setTickerBanner((cur) =>
          cur && cur.id === tickerBanner.id
            ? { ...cur, phase: "lingering" }
            : cur
        );
        return;
      }
      const TICKER_TICK_MS = 32;
      const t = window.setTimeout(() => {
        setTickerBanner((cur) =>
          cur && cur.id === tickerBanner.id
            ? { ...cur, visible: cur.visible + 1 }
            : cur
        );
      }, TICKER_TICK_MS);
      return () => window.clearTimeout(t);
    }
    // Lingering phase — hold the fully-typed message for the read
    // window, then start the fade.
    if (tickerBanner.phase === "lingering") {
      const t = window.setTimeout(() => {
        setTickerBanner((cur) =>
          cur && cur.id === tickerBanner.id
            ? { ...cur, phase: "fading" }
            : cur
        );
      }, TICKER_LINGER_MS);
      return () => window.clearTimeout(t);
    }
    // Fading phase — wait for the CSS opacity transition to complete,
    // then unmount.
    if (tickerBanner.phase === "fading") {
      const t = window.setTimeout(() => {
        setTickerBanner((cur) =>
          cur && cur.id === tickerBanner.id ? null : cur
        );
      }, TICKER_FADE_MS);
      return () => window.clearTimeout(t);
    }
  }, [tickerBanner]);
  // ── Auto-readout dedup guard ──
  // Set of super-chat IDs we've already SEEN once. Populated for
  // every incoming chat the layout consumes — REGARDLESS of whether
  // we actually spoke it (toggle off still records the id). Once an
  // id is in the Set it is BANNED from auto-readout for the lifetime
  // of this component instance.
  //
  // Crucially, the Set is NEVER cleared:
  //   • not on unmount (so a StrictMode dev double-mount can't wipe it)
  //   • not on the read-aloud toggle flip (so OFF→ON can't replay
  //     chats that arrived during the OFF window)
  //
  // Manual triggers (Σ replay button on the flying card, the modal's
  // Replay button) deliberately bypass this guard — the user's tap
  // is explicit consent.
  const readSuperChatIdsRef = useRef<Set<string>>(new Set());

  const toggleReadAloud = () => {
    setReadAloudEnabled((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(READ_ALOUD_KEY, next ? "1" : "0");
      } catch {
        /* ignore */
      }
      // Cancel any in-flight readout when the user disables. Do NOT
      // clear the dedup Set — see the comment above.
      if (!next) cancelAllSpeech();
      return next;
    });
  };

  // Single funnel for every auto-trigger. The id is recorded in the
  // dedup Set EAGERLY — before checking the toggle — so that even
  // chats that arrive while read-aloud is OFF can never be replayed
  // if the user flips the toggle on later. Returns true when speech
  // actually fired. Manual replay paths skip this entirely.
  const tryAutoReadSuperChat = (
    sc: SpoofSuperChat,
    callbacks: { onStart?: () => void; onEnd?: () => void } = {}
  ): boolean => {
    // Already seen — never speak again automatically. This catches
    // the cases the user reported (re-renders, sheet opens, parent
    // re-feeding the same incoming object, etc).
    if (readSuperChatIdsRef.current.has(sc.id)) return false;
    // Record the id BEFORE the toggle check. An OFF arrival still
    // gets its id banned so a later ON flip can't replay it.
    readSuperChatIdsRef.current.add(sc.id);
    if (!readAloudEnabled) return false;
    speechCtrlRef.current = speakSuperChat({
      amountUsd: sc.amountUsd,
      username: sc.username,
      message: sc.message,
      onStart: callbacks.onStart,
      onEnd: callbacks.onEnd,
    });
    return true;
  };

  // ── Super Chat receipt state ──
  // The flying card visual is gone; in Video mode every incoming
  // Super Chat triggers a unified premium celebration (Matrix
  // diamond burst + center points number + sliding bar). Audio
  // mode skips it; super chats just pin + read aloud there.
  // `lastIncomingIdRef` guards against re-renders with the same
  // incoming object; `tryAutoReadSuperChat` provides the
  // second-layer dedup against TTS replay.
  const [activeCelebration, setActiveCelebration] =
    useState<SpoofSuperChat | null>(null);
  const lastIncomingIdRef = useRef<string | null>(null);
  const speechCtrlRef = useRef<SuperChatSpeechController | null>(null);
  const celebrationTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
    null
  );

  // Drive the receipt pipeline whenever the parent feeds us a new
  // `incomingSuperChat`. We compare by id so handing us the SAME
  // object on re-render is a no-op. Both modes pin + auto-read +
  // fire the celebration overlay; the sliding Super Chat bar
  // inside the celebration is the only thing that's Video-only.
  useEffect(() => {
    const sc = props.incomingSuperChat;
    if (!sc) return;
    if (lastIncomingIdRef.current === sc.id) return;
    lastIncomingIdRef.current = sc.id;

    // Both modes: pin + auto-read with dedup. The pinned strip is
    // the persistent record; the celebration is ephemeral.
    props.onPinSuperChat?.(sc);
    tryAutoReadSuperChat(sc);

    // Both modes: fire the unified celebration overlay. Diamonds
    // + center points number paint over the room; the celebration
    // component itself decides whether to render the sliding bar
    // based on viewMode (Video only). Single visual treatment for
    // every amount — the points number in the center scales the
    // moment, not the visual style.
    setActiveCelebration(sc);
    if (celebrationTimerRef.current) clearTimeout(celebrationTimerRef.current);
    // Bar runs the longest — 7s. Diamonds + center number both
    // run 6s and fade out a beat earlier. We schedule the
    // unmount at the bar's end so nothing gets clipped mid-flight.
    celebrationTimerRef.current = setTimeout(() => {
      setActiveCelebration((cur) => (cur && cur.id === sc.id ? null : cur));
    }, 7000);

    // Premium haptic — short-long-short-long-medium pattern that
    // feels distinct from a regular notification buzz. Best-effort:
    // `navigator.vibrate` is a no-op on iOS Safari (Apple doesn't
    // expose it) and silently fails on browsers without permission;
    // wrap in try/catch so a missing API can't break the
    // celebration. Android Chrome / PWA installs get the full feel.
    try {
      if (
        typeof navigator !== "undefined" &&
        typeof navigator.vibrate === "function"
      ) {
        navigator.vibrate([200, 100, 200, 100, 300]);
      }
    } catch {
      /* vibration not supported — silent no-op */
    }

    // Award points to the sender — 100 points per dollar. Parent
    // routes this through /api/points in production; test fixture
    // just bumps the local sigmaPoints counter.
    const points = getSuperChatPoints(sc.amountUsd);
    props.onSuperChatCelebration?.(sc, points);
    // Effect re-runs only on incoming chat / viewMode change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.incomingSuperChat, viewMode]);

  // Cleanup on unmount — cancel any in-flight readout and clear the
  // pin timer. Do NOT clear `readSuperChatIdsRef` here: in dev with
  // React StrictMode the unmount-remount cycle would wipe it
  // immediately and any chat that landed between the two mounts
  // would replay. The Set lives for the full component lifetime;
  // a real fresh slate happens on a full page reload.
  useEffect(() => {
    return () => {
      if (celebrationTimerRef.current) clearTimeout(celebrationTimerRef.current);
      cancelAllSpeech();
    };
  }, []);

  // Tap-a-pinned-super-chat → expanded modal. Single shared state at
  // the layout level since both Audio and Video pinned strips can
  // open the same modal.
  const [expandedSuperChat, setExpandedSuperChat] =
    useState<SpoofSuperChat | null>(null);

  // Tap-a-pinned-Max-response → expanded Q&A modal. Same idea as
  // expandedSuperChat — both pinned-bar paths (Audio's permanent
  // strip, Video's drawer carousel) open the same modal. The
  // pinned-response object carries the original viewer question
  // alongside Max's full reply so the modal can render the whole
  // thread without re-fetching anything.
  const [expandedMaxResponse, setExpandedMaxResponse] =
    useState<PinnedMaxResponse | null>(null);

  // ── Incoming "you've been invited to speak" toast ──
  // Mirrors the flying-super-chat pattern: parent feeds us a notice
  // via `props.incomingSpeakInvite`; we copy it into local state so
  // we can auto-dismiss after 15s without forcing the parent to
  // schedule the timer. The `lastInviteIdRef` guard makes re-renders
  // with the same notice a no-op.
  const [activeSpeakInvite, setActiveSpeakInvite] =
    useState<InviteToSpeakNotice | null>(null);
  const lastInviteIdRef = useRef<string | null>(null);
  const inviteTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    const inv = props.incomingSpeakInvite;
    if (!inv) return;
    if (lastInviteIdRef.current === inv.id) return;
    lastInviteIdRef.current = inv.id;
    setActiveSpeakInvite(inv);
    if (inviteTimerRef.current) clearTimeout(inviteTimerRef.current);
    // Auto-dismiss after 15s if the invitee never tapped Accept /
    // Decline. Treat the silent timeout the same as a Decline so the
    // host's analytics still see a clear outcome.
    inviteTimerRef.current = setTimeout(() => {
      setActiveSpeakInvite((cur) => {
        if (!cur || cur.id !== inv.id) return cur;
        props.onDeclineSpeakInvite?.(inv);
        return null;
      });
    }, 6_000);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.incomingSpeakInvite]);
  useEffect(() => {
    return () => {
      if (inviteTimerRef.current) clearTimeout(inviteTimerRef.current);
    };
  }, []);

  // ── "Turn on camera" prompt after a video promotion ──
  // When a listener gets accepted in Video / STAGE mode, their
  // session transitions from `isHost = false` → `isHost = true`.
  // We detect that flip and surface a one-tap "Turn on camera"
  // toast for ~10s so the freshly-promoted user can immediately
  // share video without hunting for the camera control. The
  // legacy press-and-release dance is gone, but we still need to
  // ignore Audio-mode promotions (mic-only) and skip the prompt
  // if they already have their camera enabled.
  const wasHostRef = useRef<boolean>(props.isHost);
  const [cameraPromptVisible, setCameraPromptVisible] = useState(false);
  const cameraPromptTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
    null
  );
  useEffect(() => {
    const justPromoted = !wasHostRef.current && props.isHost;
    wasHostRef.current = props.isHost;
    if (!justPromoted) return;
    if (viewMode !== "STAGE") return;
    if (props.camOn) return;
    setCameraPromptVisible(true);
    if (cameraPromptTimerRef.current) clearTimeout(cameraPromptTimerRef.current);
    cameraPromptTimerRef.current = setTimeout(() => {
      setCameraPromptVisible(false);
    }, 10_000);
  }, [props.isHost, viewMode, props.camOn]);
  // Auto-dismiss the prompt when the camera flips on by any path
  // (the "Turn on camera" tap, the action bar's camera toggle, or
  // an external state update).
  useEffect(() => {
    if (props.camOn && cameraPromptVisible) {
      setCameraPromptVisible(false);
      if (cameraPromptTimerRef.current) {
        clearTimeout(cameraPromptTimerRef.current);
        cameraPromptTimerRef.current = null;
      }
    }
  }, [props.camOn, cameraPromptVisible]);
  useEffect(() => {
    return () => {
      if (cameraPromptTimerRef.current) clearTimeout(cameraPromptTimerRef.current);
    };
  }, []);

  // ── Top-right Σ read-aloud button ──
  // Host-only manual override that reads the latest Super Chat
  // aloud through the same Web Speech pipeline the auto-readout
  // uses. Resolves a target chat in this priority order:
  //   1. Currently-visible celebration (`activeCelebration`)
  //   2. Most recent pinned Super Chat (`spoof.pinnedSuperChats[0]`)
  // When the user taps Σ during an active celebration we FREEZE
  // the auto-dismiss timer so the sliding bar stays on screen for
  // the entire TTS readout, then restart a short fade once speech
  // ends. Manual gesture → bypasses the dedup Set + the
  // `readAloudEnabled` toggle (the host explicitly asked for this
  // chat to be read).
  const latestPinnedSuperChat: SpoofSuperChat | undefined =
    props.spoof?.pinnedSuperChats?.[0];
  const readAloudTarget: SpoofSuperChat | null =
    activeCelebration ?? latestPinnedSuperChat ?? null;
  const showReadAloudButton = props.isHost && !!readAloudTarget;

  const handleTapReadAloud = () => {
    const target = readAloudTarget;
    if (!target) return;
    // Capture whether a celebration was visible at tap-time so the
    // onEnd cleanup knows whether it has anything to dismiss.
    const wasFromCelebration = !!activeCelebration;
    if (wasFromCelebration && celebrationTimerRef.current) {
      clearTimeout(celebrationTimerRef.current);
      celebrationTimerRef.current = null;
    }
    // Voice readout — only fires when the read-aloud toggle is ON.
    // Manual gesture USED to bypass the toggle, but with the new
    // independent-toggles model both surfaces (voice + banner) are
    // strictly opt-in. Manual replay paths inside the chat drawer
    // and the expanded super-chat modal still bypass the toggle
    // since those are explicit per-chat actions.
    if (readAloudEnabled) {
      speechCtrlRef.current = speakSuperChat({
        amountUsd: target.amountUsd,
        username: target.username,
        message: target.message,
        onEnd: () => {
          if (!wasFromCelebration) return;
          // Restart a short fade window so the celebration leaves
          // the screen cleanly after TTS finishes.
          celebrationTimerRef.current = setTimeout(() => {
            setActiveCelebration((cur) =>
              cur && cur.id === target.id ? null : cur
            );
          }, 800);
        },
      });
    }
    // Typewriter banner — Video / STAGE only, gated on the second
    // independent toggle. Starts a fresh animation from char 0 in
    // the "typing" phase; the typewriter useEffect drives the
    // per-tick increment, then the lingerand fade transitions.
    if (superChatTickerEnabled && viewMode === "STAGE") {
      const text = `$${target.amountUsd} from @${target.username} — ${target.message}`;
      setTickerBanner({
        id: target.id,
        full: text,
        visible: 0,
        phase: "typing",
      });
    }
  };

  const isOverlay = viewMode === "PODCAST" || viewMode === "TRADE";
  // Action bar now shows in BOTH Audio and Stage/Video modes (it's
  // the new compact 4-button row). Only the overlay modes (PODCAST
  // / TRADE) hide it, since they have their own floating chrome.
  // Additionally hide it when the lore drawer OR the stage chat
  // drawer is open — each drawer brings its own footer chrome
  // (Save/Cancel for lore, mic+composer for stage chat) and the
  // action bar would compete with them visually.
  // Finally, the LaunchDetailModal embed forces the bar off via
  // `suppressInRoomActionBar` — the modal owns its own permanent
  // 5-button ActionBar across all view modes and would otherwise
  // double it.
  const hideActionBar =
    isOverlay ||
    !!props.loreDrawerOpen ||
    !!props.stageChatOpen ||
    !!props.suppressInRoomActionBar;

  return (
    <div
      // Container is anchored left + right + bottom. The TOP edge
      // behavior splits by surface:
      //
      //   • MOBILE native (`forceMobileChrome` false) — top sits
      //     `safe-area-inset-top + 44px` below the viewport so the
      //     home timeline behind the live room peeks through —
      //     X Spaces style. Enough to show one post header above
      //     the floating top bar. Rounded top corners (`rounded-
      //     t-2xl`) + top border turn the live room into a
      //     distinct surface that visually "rests" on top of the
      //     feed.
      //
      //   • DESKTOP modal (`forceMobileChrome` true) — top is 0,
      //     no rounded-t / no border-t, because the layout is
      //     inside the phone-frame modal (`LiveStreamShell`) which
      //     already supplies its own rounded-3xl edge + ink
      //     border. The peek behavior makes no sense in a modal —
      //     there's no feed behind it to peek at; you'd just see
      //     dead space. So we fill the modal top-to-bottom.
      //
      // BottomMobileNav is hidden inside live rooms, so we still
      // anchor at `bottom-0`; the in-room ActionBar's own height
      // already pads safe-area-inset-bottom internally.
      className={cn(
        "fixed inset-x-0 bottom-0 z-30 flex flex-col bg-black overscroll-contain overflow-hidden",
        // Rounded top + top border ONLY on the mobile native path.
        // In the desktop modal frame these would compete with the
        // outer frame's own rounded-3xl edge.
        !props.forceMobileChrome && "rounded-t-2xl border-t border-ink-700/60"
      )}
      style={{
        // 0 on desktop (fill the modal); peek-gap on mobile.
        top: props.forceMobileChrome
          ? 0
          : "calc(env(safe-area-inset-top) + 44px)",
      }}
    >
      <FloatingReactionsOverlay
        hearts={props.roomHearts ?? []}
        laughs={props.roomLaughs ?? []}
        thumbsDown={props.roomThumbsDown ?? []}
        fontSize={28}
      />

      {/* ── Σ watermark — moved to the published track ────────────
          Previously this was a CSS overlay on the live-room frame,
          but a CSS overlay only exists in the viewer's browser DOM
          and never reaches LiveKit recordings, egress output, or
          any multistream destination. The watermark is now baked
          INTO each host's published camera track via a canvas
          compositor — see `src/lib/livekit-watermark.ts` and the
          `toggleCam` implementation in AudioSpaceLayout. Every
          frame that leaves a host's browser already has the
          Σ + "SIGMA" mark painted in the bottom-right at 35%
          opacity, so it survives downstream wherever the room is
          consumed. No DOM-side rendering needed. */}

      {/* TopBar (LIVE chip + counts + A/V toggle) — hidden in
          full-screen mode so the video reaches the top edge. The
          Minimize button below replaces it as the only chrome
          floating over the video. */}
      {!props.isFullScreen && (
        <TopBar
          listenerCount={props.listenerCount}
          heartTotal={props.heartTotal}
          viewMode={viewMode}
          setViewMode={props.setViewMode}
          isCreator={props.isCreator}
          isHost={props.isHost}
          floating={isOverlay}
          onTapHostInfo={openHostInfo}
          showReadAloud={showReadAloudButton}
          onTapReadAloud={handleTapReadAloud}
          hostAvatarUrl={props.creator?.avatarUrl ?? null}
          hostDisplayName={
            props.creator?.displayName ?? `@${props.hostUsername}`
          }
          hostPoints={props.hostPoints}
          forceMobileChrome={props.forceMobileChrome}
        />
      )}

      {/* Floating Minimize button — surfaces only in full-screen
          mode. Sits in the top-right of the room, above the video,
          below the chat drawer's z-index. Tapping flips
          `isFullScreen` back to false (returns to normal modal /
          page chrome). */}
      {props.isFullScreen && props.onToggleFullScreen && (
        <button
          type="button"
          onClick={() => props.onToggleFullScreen?.(false)}
          aria-label="Exit full screen"
          title="Minimize"
          className="absolute top-3 right-3 z-[60] h-9 w-9 rounded-full bg-black/65 backdrop-blur-md border border-white/30 inline-flex items-center justify-center text-white hover:bg-black/85 transition"
          style={{
            top: `calc(env(safe-area-inset-top) + 12px)`,
            boxShadow: "0 4px 12px rgba(0, 0, 0, 0.5)",
          }}
        >
          <Minimize2 size={16} />
        </button>
      )}

      {/* Body — gets the area between top bar and action bar. Each view
          renders its own body content underneath the sticky chrome.
          Top inset matches the TopBar's full height (chrome row +
          breathing buffer + max(notch, floor)) so we never tuck
          content under the band.
          Full-screen mode zeros the top inset since the TopBar isn't
          rendered — the video / audience grid extends to the very
          top of the room frame. */}
      <div
        className="relative flex-1 min-h-0"
        style={{
          paddingTop: isOverlay || props.isFullScreen
            ? 0
            : `calc(${TOP_BAR_PX}px + max(env(safe-area-inset-top), ${TOP_BAR_MIN_INSET_PX}px))`,
          // Video (STAGE) mode hides the action bar, so reclaim its
          // full footprint for the video surface. All other modes
          // reserve: bar height + lift gap + home-indicator inset, so
          // the body never tucks under the floated bar.
          paddingBottom: hideActionBar
            ? 0
            : `calc(${ACTION_BAR_PX}px + ${ACTION_BAR_BOTTOM_INSET_PX}px + env(safe-area-inset-bottom))`,
        }}
      >
        {viewMode === "AUDIO" && (
          <SpacesView
            {...props}
            isCurrentHost={isCurrentHost}
            onOpenTransferHost={
              isCurrentHost ? () => setTransferPickerMode("transfer") : undefined
            }
            onOpenHandOffLeave={
              isCurrentHost ? () => setTransferPickerMode("handoff") : undefined
            }
            onOpenChat={openChatDrawer}
            selfReactionEmoji={selfReactionEmoji}
            onTickerTap={(token) => {
              // Pin-in-chat → loads in Decks: tapping a pinned ticker opens the
              // Decks drawer straight to that token's DEX view (chart + trade),
              // instead of the old chat ticker tab. (openTokenInDecks clears any
              // stale tickerFocus so a later Chat open isn't hijacked.)
              openTokenInDecks(token);
            }}
            pendingRequestsCount={(props.speakRequests ?? []).length}
            onOpenRequests={() => setRequestsPanelOpen(true)}
            pendingRequestUserIds={pendingRequestUserIds}
            onTapUser={(host) => setProfileSheetHost(host)}
            readAloudEnabled={readAloudEnabled}
            toggleReadAloud={toggleReadAloud}
            superChatTickerEnabled={superChatTickerEnabled}
            toggleSuperChatTicker={toggleSuperChatTicker}
            onTapPinnedSuperChat={(sc) => setExpandedSuperChat(sc)}
            pinnedSuperChatActions={pinnedSuperChatActions}
            onTapHostInfo={openHostInfo}
            // Audio drawer's pinned-presales row taps open the
            // contribute modal. Same setter VideoView uses so both
            // sides funnel through `presaleModalLaunch`.
            onOpenPresaleModal={setPresaleModalLaunch}
            // Filtered pinned-presale list — drops the currently
            // overlaid launch so the drawer never shows the same
            // launch as a chip and as the on-video bubble at the
            // same time.
            pinnedPresales={drawerVisiblePresales}
            // Tap a pinned Max-AI response card → pop the Q&A
            // thread modal (rendered at the layout level below).
            onExpandMaxResponse={(r) => setExpandedMaxResponse(r)}
          />
        )}
        {viewMode === "STAGE" && (
          <VideoView
            {...props}
            isClipRecording={clipPhase === "recording"}
            isCurrentHost={isCurrentHost}
            // Local presale/predictions drawer state. Threaded
            // through so VideoView can hide the MaxCopilotVideoOverlay
            // for the LOCAL user when their own drawer is up — the
            // drawer is per-user (never broadcast), so other viewers
            // who don't have it open still see the orb.
            presalePanelOpen={presalePanelOpen}
            onOpenTransferHost={
              isCurrentHost ? () => setTransferPickerMode("transfer") : undefined
            }
            onOpenHandOffLeave={
              isCurrentHost ? () => setTransferPickerMode("handoff") : undefined
            }
            onOpenChat={openChatDrawer}
            onTickerTap={(token) => {
              // Pin-in-chat → loads in Decks: tapping a pinned ticker opens the
              // Decks drawer straight to that token's DEX view (chart + trade),
              // instead of the old chat ticker tab. (openTokenInDecks clears any
              // stale tickerFocus so a later Chat open isn't hijacked.)
              openTokenInDecks(token);
            }}
            pendingRequestsCount={(props.speakRequests ?? []).length}
            onOpenRequests={() => setRequestsPanelOpen(true)}
            readAloudEnabled={readAloudEnabled}
            toggleReadAloud={toggleReadAloud}
            superChatTickerEnabled={superChatTickerEnabled}
            toggleSuperChatTicker={toggleSuperChatTicker}
            onTapPinnedSuperChat={(sc) => setExpandedSuperChat(sc)}
            pinnedSuperChatActions={pinnedSuperChatActions}
            onTapHostInfo={openHostInfo}
            // Active typewriter banner — VideoView paints it as an
            // overlay on the video surface (smart-positioned below
            // the in-video ticker pill when one is at the top).
            // Animation state still lives in MobileLiveLayout so the
            // typewriter useEffect keeps driving it on every tick.
            tickerBanner={tickerBanner}
            // Pinned post overlay — set by the host via the
            // pinned-post 3-dot menu's "Overlay" item. VideoView
            // renders a small card on top of the video; clearing
            // is the X on that card.
            overlayPost={overlayPost}
            onClearOverlayPost={() => setOverlayPost(null)}
            onSelectOverlayPost={setOverlayPost}
            // Super chat bubble overlay — set by the Super Chat
            // menu's "Overlay" item. Mounts the bubble itself on
            // the video (not the typewriter readout — that's now
            // on the Σ glyph). X dismisses.
            overlaySuperChat={overlaySuperChat}
            onClearOverlaySuperChat={() => setOverlaySuperChat(null)}
            // Drawer pinned arrays with the overlaid item
            // filtered out — no duplicate-stacking. The override
            // wins over the `{...props}` spread above.
            spoof={drawerSpoof}
            // Same filtering for pinned presales — when the
            // overlay bubble is showing a launch, the drawer
            // chip is hidden so the user never sees both copies.
            pinnedPresales={drawerVisiblePresales}
            // Presale render surfaces — VideoView uses these to
            // (a) paint a small overlay bubble on the video when
            // `overlayPresale` is set, and (b) render compact
            // pinned-presale chips inside the drawer carousel.
            // Tapping either opens the contribute modal via
            // `onOpenPresaleModal`.
            onOpenPresaleModal={setPresaleModalLaunch}
            // Tap a pinned Max-AI response card → pop the Q&A
            // thread modal (rendered at the layout level below).
            onExpandMaxResponse={(r) => setExpandedMaxResponse(r)}
          />
        )}
        {viewMode === "PODCAST" && (
          <PodcastView
            {...props}
            bodyMode={bodyMode}
            setBodyMode={setBodyMode}
            onOpenChat={openChatDrawer}
            onTapHost={openHostInfo}
          />
        )}
        {viewMode === "TRADE" && (
          <TradeView
            {...props}
            bodyMode={bodyMode}
            setBodyMode={setBodyMode}
            onOpenChat={openChatDrawer}
            onTapHost={openHostInfo}
          />
        )}
      </div>

      {/* Action bar — hidden in full-screen so the video has the
          entire surface. To use mic / Super Chat / heart / chat
          buttons the user has to exit full-screen first. */}
      {!hideActionBar && !props.isFullScreen && (
        <ActionBar
          isHost={props.isHost}
          micOn={props.micOn}
          toggleMic={props.toggleMic}
          myRequestPending={props.myRequestPending}
          toggleSpeakRequest={props.toggleSpeakRequest}
          busy={props.busy}
          viewMode={viewMode}
          onOpenChat={openChatDrawer}
          onOpenSuperChat={() => setSuperChatOpen(true)}
          onOpenCreateClip={() => setClipPhase("recording")}
          onOpenPresale={() => setPresalePanelOpen(true)}
          onOpenDecks={() => setDecksOpen(true)}
          onEmojiReact={onEmojiReact}
          // When any of the bottom-sheet drawers (chat + ticker
          // OR presale + predictions) is open, the Σ Super-Chat
          // button fades out so it doesn't peek through behind
          // the drawer's translucent backdrop. Closing all
          // drawers brings Σ back instantly. The 4 side buttons
          // continue to follow their own auto-hide-after-4s
          // logic independently — only Σ is gated on
          // drawer-open state.
          anyDrawerOpen={chatOpen || presalePanelOpen || decksOpen}
        />
      )}

      {/* Super Chat composer modal — opened from the centered Σ button
          in the in-room ActionBar. Mounts only while open. Action bar
          is hidden in full-screen, so this can never trigger; the
          extra `!isFullScreen` gate is defensive in case the composer
          is opened by some other path (e.g. an incoming celebration
          handler). */}
      {superChatOpen && !props.isFullScreen && (
        <SuperChatComposer
          streamId={props.streamId}
          hostUsername={props.hostUsername}
          hostWalletAddress={props.hostWalletAddress}
          charityWalletAddress={props.charityWalletAddress}
          onClose={() => setSuperChatOpen(false)}
        />
      )}

      {/* Clip-recording phase — small in-room flashing indicator
          (bottom-left, above the host chip). Live audio + video
          keep playing because this is NOT a modal — it's just an
          absolute-positioned badge that overlays a small corner. */}
      {clipPhase === "recording" && !props.isFullScreen && (
        <ClipRecordingIndicator
          onComplete={() => {
            // Hand-off from "recording" → "editing".
            // Order matters: set the recorded source BEFORE flipping
            // the phase. Putting setRecordedVideoUrl first means
            // CreateClipModal's first render already sees the URL
            // and mounts directly into the recorded-clip preview
            // path — without this, there's a one-frame flash of the
            // static-background fallback.
            //
            // STUB — replace CLIP_RECORDING_STUB_URL with the
            // engine's return value once the real recording
            // pipeline lands.
            setRecordedVideoUrl(CLIP_RECORDING_STUB_URL);
            setClipPhase("editing");
          }}
        />
      )}

      {/* Clip-editing phase — opens the SAME CreateClipModal that
          fires from every ENDED-space "Clip" pill (PostCard
          LiveSpaceCardOverlay, /streams Replays, etc.) so the
          live-recording flow and the post-roll flow produce
          identical clips. The modal sits over the live room via
          its own portal; live audio + video keep playing behind
          it. Closing returns to "idle" (no clip persisted yet —
          encode pipeline is the follow-up).
          Space construction notes:
            • id           — the live streamId; the editor doesn't
                             dereference it, but downstream post
                             creation will associate the clip with
                             this room.
            • title        — current room title.
            • backgroundUrl — null for now (the live recording
                             doesn't have a poster frame yet); the
                             editor's preview falls back to the
                             host's avatar / soundwave visuals.
            • mode         — current viewMode, so the editor's
                             Visuals section renders the right
                             toggles (audio gets soundwave + PFP
                             chips, video gets the overlay-text
                             copy line).
            • durationSec  — 30, matching the indicator's countdown
                             ceiling so the trim handles bracket the
                             actual recorded length.
            • host         — pulled from `props.creator` when
                             present, otherwise synthesized from
                             the bare hostUsername / hostBadges
                             props so the credentials block still
                             renders. */}
      {clipPhase === "editing" && !props.isFullScreen && (
        <Suspense fallback={null}>
        <CreateClipModal
          open
          onClose={() => {
            // Reset both pieces of state when the editor closes —
            // either via the X, Discard, Post, or Esc / backdrop
            // tap. Clearing the URL alongside the phase means the
            // next "Create Clip" tap re-enters from a clean idle
            // state rather than briefly re-mounting the editor
            // with the previous recording's URL.
            setClipPhase("idle");
            setRecordedVideoUrl(null);
          }}
          space={{
            id: props.streamId,
            title: props.title,
            backgroundUrl: null,
            mode: viewMode,
            durationSec: 30,
            host: {
              username: props.creator?.username ?? props.hostUsername,
              displayName:
                props.creator?.displayName ??
                props.hostUsername,
              avatarUrl: props.creator?.avatarUrl ?? null,
              badges:
                props.creator?.badges ??
                (props.hostBadges?.map((b) => ({
                  kind: "ORG" as const,
                  orgSlug: b.orgSlug,
                  orgName: b.orgName,
                  badgeUrl: b.badgeUrl,
                  goldCheck: false,
                })) ?? []),
            },
          }}
          // Watermark slot — the active viewer's PFP. We don't have
          // it threaded through MobileLiveLayoutProps yet, so pass
          // null and let the editor fall back to its Σ placeholder.
          // Wire this up once `currentUserAvatarUrl` exists on the
          // layout's props (a small follow-up).
          viewerAvatarUrl={null}
          // Recorded-clip source. Threaded from the local
          // `recordedVideoUrl` state, which `ClipRecordingIndicator`'s
          // onComplete sets to CLIP_RECORDING_STUB_URL before
          // flipping the phase to "editing". When the real recording
          // engine lands, that single setter call is the only thing
          // that needs to change — this prop wiring stays the same.
          recordedVideoUrl={recordedVideoUrl}
        />
        </Suspense>
      )}

      {/* Presale + Predictions panel — bottom sheet, same chrome
          style as the live chat drawer. Opened from the chart-icon
          button on the far right of the action bar. Tab toggle
          inside switches between Pump.Max Presale Cards and
          Thesis Market Cards. */}
      {presalePanelOpen && !props.isFullScreen && (
        <PresalePanel
          onClose={() => setPresalePanelOpen(false)}
          // Pass `isHost` directly so Pin / Overlay button
          // rendering inside the drawer is gated on the host
          // role, not on whether the parent happens to have wired
          // setters yet. The setters can still be undefined (e.g.
          // a surface that hasn't migrated) and the buttons will
          // show with a no-op safety fallback.
          isHost={props.isHost}
          // viewMode threads through so the panel can gate the
          // Overlay button on STAGE mode (no video surface in
          // AUDIO / PODCAST / TRADE). Without this the purple
          // overlay button rendered next to the Pin button on
          // audio mode and got tapped accidentally.
          viewMode={props.viewMode}
          // Forward the pinned-presale slice from the broadcast/
          // sync layer so the cards inside the panel can render
          // their active "Pinned" / "On video" states and host
          // taps fire the broadcaster wrappers upstream.
          pinnedPresales={props.pinnedPresales}
          setPinnedPresales={props.setPinnedPresales}
          overlayPresale={props.overlayPresale}
          setOverlayPresale={props.setOverlayPresale}
          // Pinned-prediction state for the Predictions tab. The
          // tap-to-pin gesture on each LivePredictionCard reads
          // and writes through this prop pair.
          pinnedPredictionMarkets={props.pinnedPredictionMarkets}
          setPinnedPredictionMarkets={
            props.setPinnedPredictionMarkets
          }
        />
      )}

      {/* Decks — the right-drawer command deck (compact DEX browse/chart/
          buy·sell + thesis markets view/trade/create/pin). Always
          mounted (not full-screen) so it slides up/down; `open` drives it.
          A pinned ticker tap sets `decksLoadTarget` to open it on that token.
          DEX execution + market settlement light up when the on-chain
          programs deploy — the deck is fully wired to the real trade hook. */}
      {!props.isFullScreen && (
        <DecksDrawer
          open={decksOpen}
          onClose={() => {
            setDecksOpen(false);
            setDecksLoadTarget(null);
          }}
          isHost={props.isHost}
          pinnedTokens={props.pinnedTickers ?? []}
          pinnedMarkets={deckPinnedMarkets}
          loadTarget={decksLoadTarget}
          onPinToken={(t) =>
            props.setPinnedTickers?.([
              ...(props.pinnedTickers ?? []).filter(
                (x) => x.address !== t.address
              ),
              t,
            ])
          }
          onPinMarket={(m) =>
            setDeckPinnedMarkets((prev) => [
              m,
              ...prev.filter((x) => x.id !== m.id),
            ])
          }
        />
      )}

      {/* Presale contribute modal — opened from on-video presale
          overlay bubble taps. Same `PumpMaxActionModal` the drawer
          cards use; renders at the live-room root so it portals
          over the room without unmounting anything. */}
      {presaleModalLaunch && (
        <Suspense fallback={null}>
          <PumpMaxActionModal
            launch={presaleModalLaunch}
            open={!!presaleModalLaunch}
            onClose={() => setPresaleModalLaunch(null)}
          />
        </Suspense>
      )}

      {/* Super Chat Ticker — typewriter banner. Lives inside
          VideoView now (rendered as an absolute overlay over the
          video surface, below the in-video ticker pill when one is
          at the top). The state + animation still live here, but
          the JSX moved so it's anchored to the actual video frame
          rather than the room's top-bar chrome. */}

      {/* Floating emoji reactions (Video / STAGE mode). Reuses the
          sigma-room-heart CSS animation so they drift upward across
          the screen like the heart-spam pattern. */}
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
                // Override the 2800ms default of `sigma-room-heart`
                // so the floater finishes its upward drift in 1.5s
                // and matches the parent setTimeout cleanup.
                animationDuration: "1500ms",
              }}
            >
              {e.emoji}
            </span>
          ))}
        </div>
      )}

      {/* Slide-up chat drawer — now also surfaces pinned super chats,
          the pinned post, and a "Request to Join Video" button so the
          main video surface can stay clean and full-screen.
          Hidden entirely in full-screen mode — full-screen is pure
          video with only a Minimize button visible.
          Also unmounted entirely while the shared MaxStageChatDrawer
          (host path) or the private MaxCoPilotDrawer (listener path)
          is up — each is a higher-priority bottom sheet that should
          fully own the screen. For the stage chat, the prior soft-
          close via `setChatOpen(false)` left the ChatDrawer panel
          mounted and in some cases the off-screen transform didn't
          fully hide it. For the co-pilot, the chat drawer's z-200
          would otherwise obscure the co-pilot's z-30 panel entirely.
          Unmounting via the render guard fixes both cases. The
          peer-drawer useEffect above still flips `chatOpen` to false
          so that when ChatDrawer remounts after the Max drawer
          closes, it reads as closed. */}
      {!props.isFullScreen &&
        !props.stageChatOpen &&
        !props.coPilotDrawerOpen && (
      <ChatDrawer
        open={chatOpen}
        onClose={() => {
          setChatOpen(false);
          setTickerFocus(null);
        }}
        streamId={props.streamId}
        currentUser={props.currentUser}
        spoofMessages={props.spoof?.chatMessages}
        pinnedSuperChats={props.spoof?.pinnedSuperChats}
        pinnedPosts={props.spoof?.pinnedPosts}
        isHost={props.isHost}
        chatMode={chatMode}
        onSetChatMode={setChatMode}
        myRequestPending={props.myRequestPending}
        onRequestToJoinVideo={props.toggleSpeakRequest}
        busy={props.busy}
        pinnedTickers={props.pinnedTickers ?? []}
        setPinnedTickers={props.setPinnedTickers}
        pinnedTickerAddresses={props.pinnedTickerAddresses}
        setPinnedTickerAddresses={props.setPinnedTickerAddresses}
        overlayTicker={props.overlayTicker ?? null}
        setOverlayTicker={props.setOverlayTicker}
        pinnedCollections={props.pinnedCollections ?? []}
        setPinnedCollections={props.setPinnedCollections}
        overlayCollection={props.overlayCollection ?? null}
        setOverlayCollection={props.setOverlayCollection}
        viewMode={viewMode}
        initialTab={tickerFocus ? "ticker" : undefined}
        initialTicker={tickerFocus}
        // Host-side speak/video request banner now lives inside the
        // chat drawer, above the Chat / Ticker tab row, instead of
        // popping up at the top of the screen.
        speakRequests={props.speakRequests ?? []}
        bannerDismissedIds={bannerDismissedIds}
        onAcceptSpeakRequest={async (userId) => {
          if (props.acceptSpeakRequest) await props.acceptSpeakRequest(userId);
          // Soft "speaker joined" chime — fires from inside the
          // layout so every host context (test page, desktop
          // modal, production page) gets the audio confirmation
          // without each parent having to wire it themselves.
          playSpeakerJoinedChime();
        }}
        onDeclineSpeakRequest={async (userId) => {
          if (props.declineSpeakRequest) await props.declineSpeakRequest(userId);
        }}
        onDismissSpeakBanner={(userId) =>
          setBannerDismissedIds((prev) => {
            const next = new Set(prev);
            next.add(userId);
            return next;
          })
        }
        onOpenAllRequests={() => setRequestsPanelOpen(true)}
      />
      )}

      {/* Pinned tickers now live INLINE in each view's locked pinned
          area (right below the Super Chats row), alongside Pinned
          Posts. The old document.body portal was removed when the
          BottomMobileNav was hidden inside live rooms. */}

      {/* Host info modal — wraps the existing HostInfoPanel in
          controlled-open mode. Preserves all referral/wallet/badge
          logic without re-implementing any of it. Hidden in full-
          screen — open the menu to access it requires exiting fs. */}
      {hostInfoOpen && !props.isFullScreen && (
        <div
          // Centered vertically (`items-center`) instead of pinned
          // to the top (`items-start pt-16`). The previous `pt-16`
          // pushed the panel up against the iPhone notch / Dynamic
          // Island so the top of the panel got cut off. Centering
          // it keeps the whole modal in the safe visual area on
          // every screen size. `py-12` keeps minimum breathing room
          // top + bottom on small phones so the panel never
          // overflows. `overflow-y-auto` on the wrapper lets the
          // body scroll if the content runs taller than the
          // viewport.
          className="fixed inset-0 z-[120] flex items-center justify-center px-4 py-12 bg-black/70 backdrop-blur-sm overflow-y-auto"
          onClick={() => setHostInfoOpen(false)}
          role="presentation"
        >
          <div onClick={(e) => e.stopPropagation()}>
            <HostInfoPanel
              streamId={props.streamId}
              username={props.hostUsername}
              // Avatar + display name now surface inside the
              // modal as the identity header (the top-bar pill is
              // a plain "Host Info" label, so the modal owns the
              // full host profile presentation).
              avatarUrl={props.creator?.avatarUrl ?? null}
              displayName={props.creator?.displayName ?? null}
              referralCode={props.hostReferralCode}
              walletAddress={props.hostWalletAddress}
              ethereumAddress={props.hostEthereumAddress}
              charityWalletAddress={props.charityWalletAddress}
              isVerified={props.hostIsVerified}
              badges={props.hostBadges}
              isCreator={props.isCreator}
              // Diamond-points total — rendered with the stencil
              // green DiamondGlyph (matching the rest of the
              // points UI) inside the modal so the audience can
              // see the host's total without the chrome row
              // carrying it.
              points={props.hostPoints}
              // Host transfer controls — Transfer Host + Hand Off
              // & Leave buttons render at the bottom of the panel
              // when the local viewer is the room's CURRENT host.
              // Tapping either closes the panel + opens the picker
              // owned by this layout.
              isCurrentHost={isCurrentHost}
              onOpenTransferHost={
                isCurrentHost
                  ? () => setTransferPickerMode("transfer")
                  : undefined
              }
              onOpenHandOffLeave={
                isCurrentHost
                  ? () => setTransferPickerMode("handoff")
                  : undefined
              }
              open={true}
              onOpenChange={(next) => setHostInfoOpen(next)}
              showTrigger={false}
            />
          </div>
        </div>
      )}

      {/* Requests panel — host-side. Opens from the 3-dot menu's
          "Requests" item. Lists every pending speak/video request
          with avatar + name + accept/decline buttons. Stays in
          sync with `speakRequests`; closes itself when the list
          drains to empty. Hidden in full-screen mode. */}
      {requestsPanelOpen && props.isHost && !props.isFullScreen && (
        <RequestsPanel
          requests={props.speakRequests ?? []}
          onAccept={async (userId) => {
            if (props.acceptSpeakRequest) await props.acceptSpeakRequest(userId);
            // Same chime the inline banner fires — keeps the
            // accept-feedback consistent across every host
            // surface (banner, panel, future shortcuts).
            playSpeakerJoinedChime();
          }}
          onDecline={async (userId) => {
            if (props.declineSpeakRequest) await props.declineSpeakRequest(userId);
          }}
          onClose={() => setRequestsPanelOpen(false)}
          viewMode={viewMode}
        />
      )}

      {/* Transfer host picker — current host only. Hidden in full-
          screen since the menu that opens it is also hidden there.
          The picker lists co-hosts and shows a confirmation step
          before firing the actual transfer.
            • mode "transfer" — viewer stays in the room as a co-host.
            • mode "handoff"  — viewer leaves the room afterwards. */}
      {transferPickerMode && isCurrentHost && !props.isFullScreen && (
        <TransferHostPicker
          mode={transferPickerMode}
          coHosts={props.coHosts}
          onClose={() => setTransferPickerMode(null)}
          onConfirm={async (target) => {
            const mode = transferPickerMode;
            setTransferPickerMode(null);
            if (mode === "transfer") {
              await props.onTransferHost?.(target.userId);
            } else {
              await props.onHandOffAndLeave?.(target.userId);
            }
          }}
        />
      )}

      {/* User profile bottom sheet — opens when ANY viewer (host or
          listener) taps a PFP in the audience grid. Purely
          informational; hosts still accept/decline from the 3-dot
          Requests panel. Hidden in full-screen mode (the audience
          grid is also hidden, so this can't actually trigger
          there). */}
      {profileSheetHost && !props.isFullScreen && (
        <UserProfileSheet
          host={profileSheetHost}
          onClose={() => setProfileSheetHost(null)}
          isHost={props.isHost}
          // Admin gift-points privilege — when true, the sheet
          // surfaces a third action button next to Invite to Speak
          // / Co-host that opens the GiftPointsModal.
          viewerCanGiftPoints={props.viewerCanGiftPoints}
          // Sending an invite is its OWN top-level action (not a
          // shortcut to acceptSpeakRequest). Production publishes a
          // realtime event scoped to the invitee's session which
          // becomes their `incomingSpeakInvite`; we delegate to the
          // parent so the test page can synthesize the same flow
          // locally to preview the InviteToSpeakToast.
          onInviteToSpeak={(target) => {
            props.onSendSpeakInvite?.(target);
          }}
          onInviteToCohost={(target) => {
            props.onSendCohostInvite?.(target);
          }}
        />
      )}

      {/* Invite-to-Speak toast — surfaces on the INVITED user's
          screen. Renders independently from the profile sheet (the
          host who issued the invite never sees their own toast).
          Auto-dismisses after 15s if the user doesn't respond.
          Hidden in full-screen — full-screen is pure video. */}
      {activeSpeakInvite && !props.isFullScreen && (
        <InviteToSpeakToast
          notice={activeSpeakInvite}
          onAccept={() => {
            const inv = activeSpeakInvite;
            setActiveSpeakInvite(null);
            if (inviteTimerRef.current) clearTimeout(inviteTimerRef.current);
            props.onAcceptSpeakInvite?.(inv);
          }}
          onDecline={() => {
            const inv = activeSpeakInvite;
            setActiveSpeakInvite(null);
            if (inviteTimerRef.current) clearTimeout(inviteTimerRef.current);
            props.onDeclineSpeakInvite?.(inv);
          }}
        />
      )}

      {/* "Turn on camera" toast — surfaces for the freshly-promoted
          listener in Video / STAGE mode whose camera is still off.
          One-tap fires `toggleCam`. Auto-dismisses after 10s or as
          soon as `camOn` flips true (handled by an effect above).
          Hidden in full-screen — full-screen is pure video. */}
      {cameraPromptVisible && !props.isFullScreen && (
        <CameraPromotionPrompt
          onTurnOn={() => {
            setCameraPromptVisible(false);
            if (cameraPromptTimerRef.current) {
              clearTimeout(cameraPromptTimerRef.current);
              cameraPromptTimerRef.current = null;
            }
            void props.toggleCam();
          }}
          onDismiss={() => {
            setCameraPromptVisible(false);
            if (cameraPromptTimerRef.current) {
              clearTimeout(cameraPromptTimerRef.current);
              cameraPromptTimerRef.current = null;
            }
          }}
        />
      )}

      {/* Premium Super Chat celebration — fires for every incoming
          chat in both Audio AND Video modes. Diamond burst + large
          glowing points number in the center are universal; the
          green Super Chat bar sliding in from the left is rendered
          ONLY in Video mode (Audio already has the pinned strip
          right above the audience grid as the persistent record).
          The chat itself is still pinned to the drawer + read
          aloud as usual. Hidden in full-screen — pure video only,
          no celebration overlays. */}
      {activeCelebration && !props.isFullScreen && (
        <SuperChatCelebration
          sc={activeCelebration}
          viewMode={viewMode}
          // When a ticker is overlaid in Video mode the sparkline
          // info pill sits at `bottom: 12px` inside the video
          // container. The celebration's sliding bar would clash
          // with it at the default 80px lift, so we pass through
          // a flag and bump the bar up to clear the pill cleanly.
          tickerOverlayActive={!!props.overlayTicker}
        />
      )}

      {/* Expanded super-chat reader — opens when the user taps a
          pinned card (in either the top strip or the chat drawer's
          super-chats section) or the flying card. Works for any
          message length so long super chats are no longer truncated
          behind a `line-clamp-2`. Hidden in full-screen — pinned
          cards aren't visible there, so this can't actually
          trigger from inside the room while in full-screen. */}
      {expandedSuperChat && !props.isFullScreen && (
        <ExpandedSuperChatModal
          sc={expandedSuperChat}
          onClose={() => setExpandedSuperChat(null)}
          onReplay={
            readAloudEnabled
              ? () =>
                  speakSuperChat({
                    amountUsd: expandedSuperChat.amountUsd,
                    username: expandedSuperChat.username,
                    message: expandedSuperChat.message,
                  })
              : undefined
          }
        />
      )}

      {/* Pinned Max AI response → expanded Q&A modal. Mounts at the
          layout level so both Audio (permanent pinned strip) and
          Video (drawer carousel) tap paths funnel through the same
          modal. Hidden in full-screen for the same reason as the
          super-chat modal — the pinned cards aren't visible there. */}
      {expandedMaxResponse && !props.isFullScreen && (
        <PinnedMaxResponseExpandModal
          response={expandedMaxResponse}
          onClose={() => setExpandedMaxResponse(null)}
        />
      )}
    </div>
  );
}

/* ── Top bar (locked) ─────────────────────────────────────────────── */

function TopBar({
  listenerCount,
  heartTotal,
  viewMode,
  setViewMode,
  isCreator,
  isHost,
  floating,
  onTapHostInfo,
  showReadAloud,
  onTapReadAloud,
  hostAvatarUrl,
  hostDisplayName,
  hostPoints,
  forceMobileChrome,
}: {
  listenerCount: number;
  heartTotal: number;
  viewMode: ViewMode;
  setViewMode: (m: ViewMode) => void;
  isCreator: boolean;
  /** Active speaker (host or co-host). Drives whether the
   *  Audio/Video toggle is interactive. Listeners see the toggle
   *  rendered grayed-out + disabled — they can only see whichever
   *  view the host has chosen. */
  isHost: boolean;
  floating: boolean;
  onTapHostInfo: () => void;
  /** Forces the chrome row to render its mobile shape regardless of
   *  viewport breakpoint. Used by the desktop live-room modal so the
   *  Audio/Video toggle inside the phone-frame stays a 2-button
   *  toggle instead of switching to the desktop 4-mode selector. */
  forceMobileChrome?: boolean;
  /** Show the host-only Σ read-aloud button on the right. Hidden
   *  when the viewer isn't a host or when there's nothing to read
   *  (no celebration + no pinned super chats). */
  showReadAloud?: boolean;
  /** Tap handler for the Σ button — reads the latest Super Chat
   *  aloud and freezes any active celebration's auto-dismiss
   *  timer until the readout finishes. */
  onTapReadAloud?: () => void;
  /** Host avatar / display name / current points — drives the
   *  Host Info chip on the left side of the chrome row. Tapping
   *  the chip opens the host's UserProfileSheet (the bottom-sheet
   *  preview audience members already see when they tap any
   *  audience tile). */
  hostAvatarUrl?: string | null;
  hostDisplayName?: string;
  hostPoints?: number;
}) {
  return (
    <div
      className={cn(
        // No band background, no backdrop-blur, no gradient, no
        // mask — the chrome elements (LIVE pill, Σ button,
        // listener / heart counts, A/V toggle) each carry their
        // own opaque-enough fill + border, so they read fine on
        // any live-room body without an outer plate behind them.
        // Removing the band kills the bottom-edge wash effect
        // entirely. Outer stays `pointer-events-none` so taps on
        // the breathing area pass through to the body underneath.
        "z-20 px-3 flex items-end gap-1.5 pb-2 pointer-events-none",
        floating
          ? "absolute top-0 inset-x-0"
          : "absolute top-0 inset-x-0"
      )}
      style={{
        height: `calc(${TOP_BAR_PX}px + max(env(safe-area-inset-top), ${TOP_BAR_MIN_INSET_PX}px))`,
        paddingTop: `calc(max(env(safe-area-inset-top), ${TOP_BAR_MIN_INSET_PX}px) + ${TOP_BAR_BREATHING_PX}px)`,
      }}
    >
      {/* Inner row re-enables pointer events for the chrome buttons —
          the outer band is `pointer-events-none` so taps on the
          breathing area pass through to the room body underneath.
          Order: [LIVE] [Σ read-aloud] ←spacer→ [👁 N] [♥ N] [A|V].
          Host Info used to live between Σ and the spacer as a pill;
          it's been moved into the 3-dot menu in FixedTitleRowMenu
          (alongside End Space / Requests / Read Super Chats / Share
          Space) so the chrome row stays comfortable even when the
          listener count climbs into the thousands. */}
      <div className="flex items-center gap-1.5 w-full pointer-events-auto">
        <LivePill />
        {showReadAloud && onTapReadAloud && (
          <ReadAloudSigmaButton onTap={onTapReadAloud} />
        )}
        <div className="flex-1 min-w-[8px]" />
        <ListenerCount n={listenerCount} />
        <HeartCount n={heartTotal} />
        {/* Audio/Video toggle — always rendered. Active for hosts +
            co-hosts (`isHost`); rendered grayed-out + disabled for
            listeners so they can see what mode the room is in but
            can't switch it themselves. The host is the only one who
            controls whether the space displays in audio or video.
            (Originally gated by `isCreator` — replaced with `isHost`
            so co-hosts can also toggle, while everyone else sees the
            disabled state.) */}
        <AudioVideoToggle
          value={viewMode}
          onChange={setViewMode}
          disabled={!isHost}
          forceMobileChrome={forceMobileChrome}
        />
      </div>
    </div>
  );
}

// Inline editable title for the top bar. Replaces FixedTitleRow's
// behavior, just rendered horizontally within the chrome row instead
// of as its own block below the bar.
function TopBarTitle({
  title,
  canEdit,
  onTitleChange,
}: {
  title: string;
  canEdit: boolean;
  onTitleChange?: (next: string) => void | Promise<void>;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(title);
  const [saving, setSaving] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!editing) setDraft(title);
  }, [title, editing]);

  useEffect(() => {
    if (editing && inputRef.current) {
      inputRef.current.focus();
      inputRef.current.select();
    }
  }, [editing]);

  async function save() {
    const trimmed = draft.trim();
    if (!trimmed || trimmed === title || !onTitleChange) {
      setEditing(false);
      setDraft(title);
      return;
    }
    setSaving(true);
    try {
      await onTitleChange(trimmed);
      setEditing(false);
    } finally {
      setSaving(false);
    }
  }

  const showEdit = canEdit && !!onTitleChange;

  if (editing) {
    return (
      <div className="flex-1 min-w-0 flex items-center gap-1.5">
        <input
          ref={inputRef}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") save();
            if (e.key === "Escape") {
              setEditing(false);
              setDraft(title);
            }
          }}
          disabled={saving}
          maxLength={120}
          className="flex-1 min-w-0 text-base font-extrabold text-white bg-transparent border-b border-white/40 focus:outline-none focus:border-white pb-0.5 leading-tight"
          placeholder="Room title"
        />
        <button
          type="button"
          onClick={save}
          disabled={saving}
          className="text-[11px] font-bold text-green-300 px-1 disabled:opacity-50"
        >
          Save
        </button>
        <button
          type="button"
          onClick={() => {
            setEditing(false);
            setDraft(title);
          }}
          disabled={saving}
          className="text-[11px] font-bold text-ink-300 px-1 disabled:opacity-50"
        >
          Cancel
        </button>
      </div>
    );
  }

  return (
    <div className="flex-1 min-w-0 flex items-center gap-1">
      <h1 className="text-base sm:text-lg font-extrabold text-white leading-tight tracking-tight truncate">
        {title}
      </h1>
      {showEdit && (
        <button
          type="button"
          onClick={() => setEditing(true)}
          aria-label="Edit room title"
          title="Edit title"
          className="shrink-0 h-6 w-6 inline-flex items-center justify-center rounded-full text-ink-300 hover:text-white hover:bg-ink-800/70 transition"
        >
          <Pencil size={12} />
        </button>
      )}
    </div>
  );
}

// 3-dot overflow menu in the top bar. Currently surfaces a single
// destructive action — "End Space" for hosts, "Leave Space" for
// listeners — but is built as a real dropdown so future options
// (Share, Report, Mute participant, etc.) drop in next to it.
function TopBarMenuButton({
  isCreator,
  busy,
  endSpace,
}: {
  isCreator: boolean;
  busy?: boolean;
  endSpace: () => void | Promise<void>;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const onLeave = () => router.push("/streams");
  return (
    <div className="relative shrink-0">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="Room options"
        title="Options"
        className="shrink-0 h-9 w-9 rounded-full inline-flex items-center justify-center text-ink-200 hover:text-white hover:bg-ink-800/70 transition"
      >
        <span className="text-[18px] leading-none font-bold tracking-tight">⋯</span>
      </button>
      {open && (
        <>
          <div
            className="fixed inset-0 z-40"
            onClick={() => setOpen(false)}
            aria-hidden
          />
          <div
            role="menu"
            className="absolute right-0 top-full mt-1 z-50 min-w-[180px] rounded-xl border border-ink-700 bg-ink-800 backdrop-blur-md shadow-2xl py-1"
          >
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                if (isCreator) {
                  if (!busy) void endSpace();
                } else {
                  onLeave();
                }
              }}
              disabled={isCreator && busy}
              className={cn(
                "w-full text-left px-3 py-2 text-[13px] font-semibold transition",
                isCreator
                  ? "text-red-400 hover:bg-red-500/10"
                  : "text-ink-100 hover:bg-ink-800",
                isCreator && busy && "opacity-40 cursor-not-allowed"
              )}
            >
              {isCreator ? "End Space" : "Leave Space"}
            </button>
          </div>
        </>
      )}
    </div>
  );
}

function LivePill() {
  return (
    <span
      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-ink-800/85 backdrop-blur border border-white/30 text-white text-[11px] font-extrabold tracking-widest shrink-0"
      style={{
        boxShadow:
          "0 0 6px rgba(74, 222, 128, 0.55), 0 0 12px rgba(74, 222, 128, 0.3)",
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
  );
}

/** Σ read-aloud button — host-only, reads the latest Super Chat
 *  aloud through the Web Speech API. Sits between the LIVE pill
 *  and the Host Info pill in the top chrome row. Square with
 *  rounded corners + same `bg-ink-800/80 backdrop-blur border
 *  border-ink-600` shell as HostInfoPill, but with a subtle green
 *  Σ glyph + halo so it reads as the Super Chat color identity.
 *  Renders only when the parent has wired in a target chat to
 *  read (active celebration or pinned chat). */
function ReadAloudSigmaButton({ onTap }: { onTap: () => void }) {
  return (
    <button
      type="button"
      onClick={onTap}
      aria-label="Read latest Super Chat aloud"
      title="Read latest Super Chat"
      className="
        shrink-0 inline-flex items-center justify-center h-7 w-7
        rounded-md bg-ink-800/85 backdrop-blur border border-white/30
        text-green-300 hover:bg-ink-700 transition
      "
    >
      <span
        className="font-black leading-none"
        style={{
          fontSize: 12,
          textShadow:
            "0 0 4px rgba(74, 222, 128, 0.95), 0 0 8px rgba(74, 222, 128, 0.55)",
          // Σ has a slightly higher visual centroid than most letters
          // because of its diagonal arms; nudge down 0.5px to
          // optically center inside the square.
          transform: "translateY(0.5px)",
        }}
      >
        Σ
      </span>
    </button>
  );
}

/** Host info pill — plain "Host Info" text button matching the
 *  rest of the top-bar chrome. Deliberately minimal: no avatar,
 *  no display name, no @handle on the chrome row itself. The
 *  full host profile (PFP + display name + @handle + badges +
 *  points + referral + wallets) lives INSIDE the HostInfoPanel
 *  modal that opens when this pill is tapped. Keeping the chrome
 *  label simple lets the LIVE pill + Σ read-aloud + this button +
 *  counts + Audio/Video toggle fit cleanly on iPhone SE-sized
 *  viewports. */
function HostInfoPill({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label="Open host info"
      className="
        inline-flex items-center px-2.5 py-1 rounded-md
        bg-ink-800/85 backdrop-blur border border-white/30
        text-white text-[11px] font-extrabold uppercase tracking-wider
        shrink-0 hover:bg-ink-700 transition
      "
    >
      Host Info
    </button>
  );
}

function ListenerCount({ n }: { n: number }) {
  // Plain icon + number — no chrome plate, no border. Sits freely
  // on the chrome row alongside the LIVE pill / Σ button / A/V
  // toggle. The earlier plated treatment made the row feel busy
  // with three competing rectangles fighting for attention.
  return (
    <span className="inline-flex items-center gap-1 text-xs text-ink-300 shrink-0 tabular-nums">
      <Headphones size={12} />
      {formatCount(n)}
    </span>
  );
}

function HeartCount({ n }: { n: number }) {
  // Plain icon + number — same treatment as ListenerCount, with a
  // subtle pink text-shadow so the heart count still reads as the
  // engagement signal at a glance.
  return (
    <span
      className="inline-flex items-center gap-1 text-xs text-pink-300 shrink-0 tabular-nums"
      title={`${n.toLocaleString()} hearts`}
      style={{ textShadow: "0 0 6px rgba(244, 114, 182, 0.4)" }}
    >
      <Heart size={12} fill="currentColor" />
      {formatCount(n)}
    </span>
  );
}

function AudioVideoToggle({
  value,
  onChange,
  disabled,
  forceMobileChrome,
}: {
  value: ViewMode;
  onChange: (m: ViewMode) => void;
  /** Listeners (non-host) see the toggle rendered but cannot
   *  interact with it — the host is the only one who controls the
   *  room's view mode. We keep the toggle visible (rather than
   *  hidden) so listeners always know which mode the host has
   *  picked, just with the full surface grayed out + click-locked. */
  disabled?: boolean;
  /** When true, render the 2-button Audio/Video mobile toggle even
   *  at lg+ viewports — instead of switching to the 4-mode desktop
   *  ViewModeSelector. Used by the desktop live-room modal so the
   *  chrome inside the phone-frame matches mobile exactly. */
  forceMobileChrome?: boolean;
}) {
  const isAudio = value === "AUDIO";
  // Visibility classes — flipped when `forceMobileChrome` is on so
  // the 2-button toggle is always visible and the 4-mode selector
  // is always hidden, regardless of viewport breakpoint.
  const mobileVisibility = forceMobileChrome ? "" : "lg:hidden";
  const desktopVisibility = forceMobileChrome ? "hidden" : "hidden lg:block";

  // Common click-handler — short-circuits when the user can't toggle
  // (listener) so even programmatic taps of the radios are no-ops.
  const handleClick = (m: ViewMode) => {
    if (disabled) return;
    onChange(m);
  };

  // Listeners get a tooltip explaining why the toggle is locked, so
  // the disabled state isn't mysterious.
  const lockedTitle = disabled
    ? "Only the host can switch between Audio and Video"
    : undefined;

  return (
    <>
      {/* Mobile: icon-only Audio (mic) / Video (camera) toggle. The
          icons buy us back enough horizontal space to ditch the
          extra right-padding hack on smaller phones.
          When disabled (listener viewing), the whole strip dims to
          50% opacity, the cursor changes to not-allowed, and clicks
          are absorbed without firing onChange — so tapping the
          inactive option does nothing. */}
      <div
        role="radiogroup"
        aria-label="View mode"
        aria-disabled={disabled || undefined}
        title={lockedTitle}
        className={cn(
          "inline-flex p-1 rounded-2xl border border-white/30 bg-ink-900/85 backdrop-blur-sm transition",
          mobileVisibility,
          disabled && "opacity-50 cursor-not-allowed"
        )}
      >
        <button
          type="button"
          role="radio"
          aria-checked={isAudio}
          onClick={() => handleClick("AUDIO")}
          disabled={disabled}
          aria-label="Audio mode"
          title={lockedTitle ?? "Audio"}
          className={cn(
            "h-7 w-9 rounded-xl inline-flex items-center justify-center transition",
            isAudio ? "bg-white text-black" : "text-ink-300 hover:text-white",
            disabled && "pointer-events-none"
          )}
        >
          <Mic size={13} />
        </button>
        <button
          type="button"
          role="radio"
          aria-checked={!isAudio}
          onClick={() => handleClick("STAGE")}
          disabled={disabled}
          aria-label="Video mode"
          title={lockedTitle ?? "Video"}
          className={cn(
            "h-7 w-9 rounded-xl inline-flex items-center justify-center transition",
            !isAudio ? "bg-white text-black" : "text-ink-300 hover:text-white",
            disabled && "pointer-events-none"
          )}
        >
          <VideoIcon size={13} />
        </button>
      </div>
      {/* Desktop: full 4-mode selector so Podcast/Trade stay reachable.
          Hidden when `forceMobileChrome` is on (desktop modal use).
          Listeners see the same dimmed-and-locked treatment. */}
      <div
        className={cn(
          desktopVisibility,
          disabled && "opacity-50 cursor-not-allowed pointer-events-none"
        )}
        aria-disabled={disabled || undefined}
        title={lockedTitle}
      >
        <ViewModeSelector value={value} onChange={onChange} compact />
      </div>
    </>
  );
}

/* ── Action bar (in-room) ─────────────────────────────────────────── */

export function ActionBar({
  isHost,
  micOn,
  toggleMic,
  myRequestPending,
  toggleSpeakRequest,
  busy,
  hideMic,
  viewMode,
  onOpenChat,
  onOpenSuperChat,
  onOpenCreateClip,
  onOpenPresale,
  onOpenDecks,
  onEmojiReact,
  reactionEmojis,
  anyDrawerOpen,
  transparent,
}: {
  isHost: boolean;
  micOn: boolean;
  toggleMic: () => void | Promise<void>;
  myRequestPending: boolean;
  toggleSpeakRequest: () => void | Promise<void>;
  busy?: boolean;
  /** Hide the mic / request-to-speak button but keep its slot as an
   *  invisible spacer, so the other four buttons don't redistribute
   *  across the justify-between row. For surfaces with NO live mic
   *  session behind the bar (e.g. LaunchDetailModal for the token's
   *  creator) — without this the host sees a MicOff wired to a no-op. */
  hideMic?: boolean;
  /** Active room view mode — drives the listener's middle-button
   *  label: Audio → "Request to Speak", Video → "Request Video".
   *  Hosts ignore this and stay on Mute / Unmute. */
  viewMode: ViewMode;
  onOpenChat: () => void;
  /** Opens the SuperChatComposer modal — wired to the centered Σ
   *  button. */
  onOpenSuperChat: () => void;
  /** Opens the clip recording flow — wired to the Plus menu's
   *  "Create Clip" option. Visual-only countdown; real recording
   *  is a follow-up. */
  onOpenCreateClip: () => void;
  /** Opens the Presale + Predictions panel. (No longer wired to a
   *  bar button — the rightmost slot now opens Decks — but kept so the
   *  panel remains reachable programmatically.) */
  onOpenPresale: () => void;
  /** Opens the Decks command deck (compact DEX + prediction markets) —
   *  wired to the rightmost action-bar button for everyone. Optional so
   *  other ActionBar hosts (e.g. LaunchDetailModal) fall back to the
   *  presale panel until they adopt Decks. */
  onOpenDecks?: () => void;
  /** Called with the picked emoji from the Plus menu's emoji
   *  picker. Drives the existing flutter-across-screen reaction. */
  onEmojiReact: (emoji: string) => void;
  /** Override the emoji picker's set (e.g. the launchpad modal adds a
   *  ❤️ that routes to its heart counter). Defaults to the standard set. */
  reactionEmojis?: readonly string[];
  /** True when any bottom-sheet drawer (chat + ticker, presale +
   *  predictions) is currently open. When true, the Σ Super-Chat
   *  button fades out so it doesn't visually peek through behind
   *  the drawer's translucent backdrop. The 4 side buttons keep
   *  their own auto-hide logic independent of this flag. */
  anyDrawerOpen?: boolean;
  /** When true, the bar's solid black background + top border are
   *  replaced with `bg-transparent` so the video / stage behind it
   *  reads through. Used by the LaunchDetailModal in Full Video
   *  mode (and any other view that wants the bar to behave as a
   *  floating hover-state overlay instead of a hard footer band).
   *  Default false — the standard solid band the live room uses. */
  transparent?: boolean;
}) {
  const micOnClick = isHost ? toggleMic : toggleSpeakRequest;

  // Auto-hide for the four satellite buttons (Chat / Mic / Plus /
  // Presale). The Σ button is excluded — it stays visible at all
  // times. Initial state is HIDDEN per spec.
  //
  // Trigger differs by input mode:
  //   • Mobile / touch — `pointerdown` (any tap on screen) fades the
  //     buttons in and resets the 4-second timer. Same as before.
  //   • Desktop / hover-capable — additionally listen to `mousemove`
  //     so the buttons appear as soon as the cursor moves anywhere
  //     in the page, not just on click. Without this, desktop users
  //     have to click somewhere to summon the bar, which feels bad.
  // We detect hover capability via `matchMedia("(hover: hover)")` —
  // matches devices with a mouse or trackpad, doesn't match touch-
  // only phones / tablets. The mousemove listener is therefore only
  // attached on desktop-class devices; mobile behavior is fully
  // preserved (only `pointerdown` triggers there).
  // `mousemove` is throttled to fire reset() at most every 200ms so
  // we don't churn the timer / state during sustained cursor motion.
  // The 4-second fade-out timer is identical in both modes; only
  // the trigger event set differs.
  const [controlsVisible, setControlsVisible] = useState(false);
  const hideTimerRef = useRef<number | null>(null);
  useEffect(() => {
    const reset = () => {
      setControlsVisible(true);
      if (hideTimerRef.current !== null) {
        window.clearTimeout(hideTimerRef.current);
      }
      hideTimerRef.current = window.setTimeout(() => {
        setControlsVisible(false);
      }, 4000);
    };

    // Always listen for pointerdown — handles taps on mobile and
    // explicit clicks on desktop. Mobile-equivalent behavior.
    window.addEventListener("pointerdown", reset);

    // Desktop only: also surface the buttons on cursor movement.
    // `(hover: hover)` matches desktop-class input devices; touch-
    // only screens skip this listener entirely, so mobile is
    // unaffected.
    const hasHover =
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(hover: hover)").matches;
    let lastMouseReset = 0;
    const handleMouseMove = () => {
      const now = Date.now();
      if (now - lastMouseReset < 200) return;
      lastMouseReset = now;
      reset();
    };
    if (hasHover) {
      window.addEventListener("mousemove", handleMouseMove);
    }

    return () => {
      window.removeEventListener("pointerdown", reset);
      if (hasHover) {
        window.removeEventListener("mousemove", handleMouseMove);
      }
      if (hideTimerRef.current !== null) {
        window.clearTimeout(hideTimerRef.current);
      }
    };
  }, []);

  // Listener label varies by mode:
  //   • Audio → "Request to Speak"
  //   • Video → "Request to Join Video"
  const listenerRequestLabel =
    viewMode === "STAGE" ? "Request to Join Video" : "Request to Speak";
  const listenerCancelLabel =
    viewMode === "STAGE" ? "Cancel join request" : "Cancel request to speak";
  const micLabel = isHost
    ? micOn
      ? "Mute"
      : "Unmute"
    : myRequestPending
      ? listenerCancelLabel
      : listenerRequestLabel;

  return (
    // 2-button bar: Chat (left) + SigmaActionWheel (right). Mic,
    // Emoji, and Heart used to live here as separate buttons —
    // they've been collapsed into the radial wheel (Mic, Emoji,
    // Create Clip, Super Chat). Heart reactions still fire from
    // tap-anywhere-on-video; the dedicated heart bar button is gone.
    //
    // The bar floats ABOVE the home-indicator inset and stays the
    // same height + chrome as before so room layout above doesn't
    // need any adjustment.
    <div
      className={cn(
        "absolute inset-x-0 z-30",
        transparent
          ? // Transparent floating overlay — used by the
            // LaunchDetailModal's Full Video mode. The video reads
            // straight through. No top border, no solid band; the
            // buttons themselves carry the visual weight.
            "bg-transparent"
          : // Default solid band the live room uses.
            "bg-black/95 backdrop-blur border-t border-ink-800"
      )}
      style={{
        height: ACTION_BAR_PX,
        bottom: `calc(env(safe-area-inset-bottom) + ${ACTION_BAR_BOTTOM_INSET_PX}px)`,
        paddingTop: 8,
        paddingBottom: 8,
      }}
    >
      {/* 5-button bar — evenly distributed across the row:
            Chat · Mic · Σ · Plus · Presale
          Layout: `flex items-center justify-between` with all 5
          buttons as direct siblings. justify-between anchors the
          first (Chat) to the left edge and the last (Presale) to
          the right edge, then distributes the middle 3 (Mic, Σ,
          Plus) with equal gaps in between. Net effect: every
          button is roughly 25% apart from its neighbors instead
          of the prior layout where Chat+Mic clustered at the
          left and Plus+Presale clustered at the right with Σ
          floating absolutely-positioned in the middle.
          Σ is now a regular inline flex child (no `absolute
          left-1/2 -translate-x-1/2`) — flex distribution lands
          it naturally near the center.
          Auto-hide opacity is applied to each of the 4 side
          buttons INDIVIDUALLY (wrapped in <span>s) instead of
          the two cluster wrappers used before, so Σ stays
          always-visible while the others fade. */}
      <div className="flex items-center justify-between h-full max-w-md mx-auto px-4">
        {/* Chat — leftmost. */}
        <span
          className={cn(
            "transition-opacity duration-300",
            controlsVisible
              ? "opacity-100"
              : "opacity-0 pointer-events-none"
          )}
        >
          <RoundIconButton
            label="Open chat"
            onClick={onOpenChat}
            icon={<MessageCircle size={16} />}
            size="sm"
          />
        </span>

        {/* Mic — between Chat and Σ. `hideMic` keeps the slot as an
            invisible spacer (visibility, not display, so the flex
            geometry is untouched) instead of rendering a button that
            has no session to act on. */}
        <span
          className={cn(
            "transition-opacity duration-300",
            hideMic
              ? "invisible pointer-events-none"
              : controlsVisible
                ? "opacity-100"
                : "opacity-0 pointer-events-none"
          )}
        >
          <button
            type="button"
            onClick={micOnClick}
            disabled={busy}
            aria-label={micLabel}
            aria-pressed={isHost ? micOn : myRequestPending}
            title={micLabel}
            className={cn(
              "h-9 w-9 rounded-full inline-flex items-center justify-center transition border",
              isHost
                ? micOn
                  ? // Green outline = live — the v2 bar's BAR_ACTIVE recipe
                    // (founder 2026-08-10: this LEGACY bar still ships in
                    // production via LaunchDetailModal + /streams/[id] and
                    // never got the 97d7b16 green pass; white-active and
                    // solid-red-muted here were the "old red buttons").
                    "bg-ink-800 text-white border-green-400 shadow-[0_0_10px_rgba(74,222,128,0.35)]"
                  : "bg-ink-800 text-ink-200 border-ink-700 hover:bg-ink-700"
                : // Listeners "request to join" — never the muted-mic
                  // slash. A pending request lights the button green
                  // (request is live); resting is a neutral ink chip.
                  myRequestPending
                  ? "bg-green-500/20 text-green-300 border-green-400/60 shadow-[0_0_10px_rgba(74,222,128,0.4)]"
                  : "bg-ink-800 text-ink-200 border-ink-700 hover:bg-ink-700",
              busy && "opacity-40 cursor-not-allowed"
            )}
          >
            {isHost ? (
              micOn ? (
                <Mic size={16} />
              ) : (
                <MicOff size={16} />
              )
            ) : viewMode === "STAGE" ? (
              <VideoIcon size={16} />
            ) : (
              <Mic size={16} />
            )}
          </button>
        </span>

        {/* Σ Super Chat — center. Always visible UNLESS a drawer
            (chat + ticker, presale + predictions) is open — at
            which point Σ fades to opacity 0 + pointer-events-
            none so it doesn't peek through behind the drawer's
            translucent backdrop. Closing the drawer fades it
            back in. The 4 side buttons follow their own auto-
            hide logic and are independent of this gate.
            Inline flex child #3 so justify-between positions it
            naturally near center — 5 evenly-distributed items at
            this container width land at the bar's midpoint. */}
        <button
          type="button"
          onClick={onOpenSuperChat}
          aria-label="Send a Super Chat"
          title="Super Chat"
          className={cn(
            "rounded-2xl bg-transparent border-2 border-green-400 text-green-400 inline-flex items-center justify-center transition active:scale-95 hover:bg-green-400/10 shrink-0",
            "transition-opacity duration-300",
            anyDrawerOpen
              ? "opacity-0 pointer-events-none"
              : "opacity-100"
          )}
          style={{
            height: 52,
            width: 52,
            boxShadow:
              "0 0 12px rgba(74, 222, 128, 0.75), 0 0 26px rgba(74, 222, 128, 0.5)",
          }}
        >
          <span
            className="font-black leading-none select-none"
            style={{
              fontSize: 26,
              lineHeight: 1,
              fontFamily:
                "Inter, ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif",
              textShadow:
                "0 0 6px rgba(74, 222, 128, 0.95), 0 0 14px rgba(74, 222, 128, 0.6)",
            }}
          >
            Σ
          </span>
        </button>

        {/* Plus — between Σ and Presale. */}
        <span
          className={cn(
            "transition-opacity duration-300",
            controlsVisible
              ? "opacity-100"
              : "opacity-0 pointer-events-none"
          )}
        >
          <PlusMenuButton
            onPickEmoji={onEmojiReact}
            onCreateClip={onOpenCreateClip}
            size="sm"
            showHandRaise={isHost}
            emojis={reactionEmojis}
          />
        </span>

        {/* Decks — rightmost. The right-drawer command deck (compact DEX +
            thesis markets) for hosts and audience alike. */}
        <span
          className={cn(
            "transition-opacity duration-300",
            controlsVisible
              ? "opacity-100"
              : "opacity-0 pointer-events-none"
          )}
        >
          <RoundIconButton
            label={onOpenDecks ? "Open Decks" : PRESALES_SURFACED ? "Open presale & predictions" : "Open predictions"}
            onClick={onOpenDecks ?? onOpenPresale}
            icon={<BarChart3 size={16} />}
            size="sm"
          />
        </span>
      </div>
    </div>
  );
}

/* ── ClipRecordingIndicator ──────────────────────────────────────────
 * Tiny in-room badge that surfaces while a clip is being recorded.
 * Sits in the bottom-LEFT corner of the live room, anchored just
 * above the @handle / Host info chip — which lives at `bottom-3
 * left-3` INSIDE the video tile (or AudioFacesGrid in Audio mode).
 * Both the chip and the indicator share `left-3`; the indicator's
 * `bottom` is set via calc() to land ~50px above the action bar's
 * top edge, which is roughly the chip's top + a small gap.
 *
 * Includes:
 *   - flashing red dot (animate-pulse) + "REC" label
 *   - 30-second countdown
 *   - X cancel button — tapping it ends the recording early AND
 *     hands off to the editor (same downstream flow as the timer
 *     hitting zero), since the user can still review whatever
 *     fragment was captured.
 * Calls `onComplete()` either when the countdown reaches zero OR
 * when the user taps the X. The parent uses that to flip phase to
 * "editing" and open the shared CreateClipModal (the same editor
 * used by every ENDED-space "Clip" pill across the app).
 *
 * Critically, this is NOT a fullscreen modal: the live audio +
 * video keep playing behind it untouched.
 *
 * ── Recording engine spec (currently STUBBED) ───────────────────
 * The countdown timer + indicator UI are real, but no actual
 * capture happens yet — the parent feeds a placeholder URL
 * (`CLIP_RECORDING_STUB_URL`) into CreateClipModal so the trim
 * handles + filters have something to drive. When the real engine
 * lands it should capture the room's full visual state (NOT just
 * the audio mixdown), per view mode:
 *
 *   • Audio  / PODCAST    → record the AudioFacesGrid render —
 *                           PFP grid, pinned super chats strip,
 *                           pinned post card, ticker carousel,
 *                           and the live chat overlay if open.
 *                           Audio track is the room mixdown.
 *   • STAGE  / TRADE      → record the active video feed +
 *                           every overlay layered on top of it:
 *                           VideoTickerOverlay info pill,
 *                           TADrawingLayer (Fib / Trend / MA /
 *                           MACD / RSI), LiveTradeFeed, and any
 *                           floating reactions / super-chat
 *                           celebration particles. Audio track
 *                           is the room mixdown.
 *
 * Implementation will likely be one of:
 *   1. LiveKit egress (server-side composite) — clean track but
 *      can't easily include client-side overlays (TA tools, etc.)
 *      that are rendered locally per-viewer.
 *   2. Browser canvas capture (getDisplayMedia or captureStream
 *      on a <canvas> rasterising the live-room frame) — captures
 *      everything the local viewer sees, overlays included.
 * Whichever ships, the engine returns a URL that the parent
 * passes into CreateClipModal as `recordedVideoUrl`. */
export function ClipRecordingIndicator({
  onComplete,
}: {
  onComplete: () => void;
}) {
  const [secs, setSecs] = useState(30);
  useEffect(() => {
    if (secs <= 0) {
      // Settle on 0 for a beat so the user sees "0s" before the
      // editor opens, then hand off.
      const t = window.setTimeout(onComplete, 200);
      return () => window.clearTimeout(t);
    }
    const t = window.setTimeout(() => setSecs((s) => s - 1), 1000);
    return () => window.clearTimeout(t);
  }, [secs, onComplete]);
  return (
    <div
      className="absolute z-30 inline-flex items-center gap-1.5 pl-2 pr-1 py-1 rounded-full bg-black/75 backdrop-blur-md border border-red-400/60"
      aria-live="polite"
      style={{
        // Anchor: ~85px above the action bar's top edge (was 80;
        // nudged 5px up per design tweak). Action bar sits at
        // `bottom: env(safe-area-inset-bottom) + 16` and is 76px
        // tall, so its top edge is at `safe-area + 16 + 76 =
        // safe-area + 92`. Add 85px more for the chip + breathing
        // room above, total = `safe-area + 177`.
        bottom: `calc(env(safe-area-inset-bottom) + ${
          ACTION_BAR_BOTTOM_INSET_PX + ACTION_BAR_PX + 85
        }px)`,
        // Left inset bumped 12 → 24 (12px right per design tweak,
        // within the 10-15px target range). Gives the chip more
        // breathing room from the @handle pill in the bottom-left
        // corner of the audio grid.
        left: 24,
        boxShadow:
          "0 0 8px rgba(239, 68, 68, 0.45), 0 0 18px rgba(239, 68, 68, 0.30)",
      }}
    >
      <span
        className="h-2 w-2 rounded-full bg-red-500 animate-pulse"
        aria-hidden
      />
      <span className="text-[10px] font-extrabold uppercase tracking-widest text-red-400">
        REC
      </span>
      <span className="text-[11px] font-extrabold tabular-nums text-white">
        {secs}s
      </span>
      {/* Cancel button — ends recording early. Same downstream flow
          as the timer reaching zero (parent transitions to
          "editing" via onComplete), so the user still gets the
          editor on whatever fragment was captured. Small, dim X
          to keep visual weight on the REC + countdown. */}
      <button
        type="button"
        onClick={onComplete}
        aria-label="Stop recording and edit clip"
        title="Stop recording"
        className="ml-0.5 h-5 w-5 rounded-full bg-white/15 hover:bg-white/30 inline-flex items-center justify-center text-white/85 transition"
      >
        <X size={10} />
      </button>
    </div>
  );
}

// 12 emoji reactions surfaced from the action bar's emoji button.
// Two rows of 6 in the popover. ✋ is special-cased by the parent to
// trigger raise-hand logic instead of a floating reaction.
export const ACTION_REACTION_EMOJIS = [
  "👏",
  "😂",
  "🔥",
  "💀",
  "👍",
  "👎",
  "😭",
  "👊",
  "✋",
  "⭕",
  "🙌",
  "💯",
  "👀",
  "🤝",
] as const;

/* ── PlusMenuButton ──────────────────────────────────────────────────
 * The "+" button on the right side of the action bar. Opens a small
 * 2-option menu (Emoji · Create Clip). Picking Emoji morphs the
 * popover into the full 12-emoji grid; picking Create Clip closes
 * the popover and fires the upstream `onCreateClip` handler.
 *
 * State machine — three phases:
 *   "closed" — only the trigger renders.
 *   "menu"   — popover shows the 2-option menu (Emoji + Create Clip).
 *   "emoji"  — popover swaps to the 12-emoji grid (same UI the old
 *              EmojiReactButton showed). Tapping any emoji fires
 *              `onPickEmoji(emoji)` and closes back to "closed".
 *
 * Styling matches the existing emoji picker popover for consistency:
 * fixed-position bottom sheet anchored above the action bar, same
 * black/90 backdrop-blur card, same rounded-2xl shape. */
function PlusMenuButton({
  onPickEmoji,
  onCreateClip,
  size = "md",
  showHandRaise = true,
  emojis = ACTION_REACTION_EMOJIS,
}: {
  onPickEmoji: (emoji: string) => void;
  onCreateClip: () => void;
  size?: "sm" | "md";
  /** When false, ✋ is filtered out of the emoji grid (listeners
   *  can't raise their hand from this picker). */
  showHandRaise?: boolean;
  /** Override the emoji set (e.g. the launchpad modal adds a ❤️). When
   *  omitted, the standard live-room reaction set is used. */
  emojis?: readonly string[];
}) {
  const [phase, setPhase] = useState<"closed" | "menu" | "emoji">("closed");
  // Spam mode — when ON, picking an emoji DOESN'T close the
  // picker so the user can fire multiple reactions rapidly.
  // Toggled via the green pill on the RIGHT side of the emoji
  // grid (was above, in a header row that pushed the popover
  // taller — moving it to the side keeps the modal compact).
  // State persists for the component's lifetime so the user's
  // preference carries between picker opens.
  const [spamMode, setSpamMode] = useState(false);
  // Vertical offset (px from top) of the draggable SPAM toggle.
  // 0 = top of grid; max = grid height - button height. State
  // persists like spamMode so the user's chosen position sticks
  // across picker open/close cycles.
  const [toggleY, setToggleY] = useState(0);
  // Tap-vs-drag detection: if the pointer moved <5px between
  // down + up, treat the gesture as a tap (flips spamMode);
  // otherwise it's a drag (commits the new position). Ref-held
  // so we don't trigger re-renders during the drag motion.
  const dragRef = useRef<{ startY: number; startTop: number } | null>(null);
  const TOGGLE_BTN_HEIGHT = 40;
  const visibleEmojis = showHandRaise
    ? emojis
    : emojis.filter((e) => e !== "✋");
  // Grid is 7 columns of h-10 (40px) cells with gap-1 (4px). Height is
  // derived from the row count so the SPAM toggle sidebar (and its drag
  // bounds) always match the grid, regardless of how many emojis there
  // are (the default 14 → 2 rows → 84px, unchanged).
  const emojiRows = Math.max(1, Math.ceil(visibleEmojis.length / 7));
  const GRID_HEIGHT_PX = emojiRows * 40 + (emojiRows - 1) * 4;
  const TOGGLE_Y_MAX = GRID_HEIGHT_PX - TOGGLE_BTN_HEIGHT;
  const TAP_THRESHOLD_PX = 5;
  const dim = size === "sm" ? "h-9 w-9" : "h-11 w-11";
  const close = () => setPhase("closed");
  return (
    <div className="relative">
      <button
        type="button"
        onClick={() =>
          setPhase((p) => (p === "closed" ? "menu" : "closed"))
        }
        aria-label="More actions"
        title="More"
        aria-expanded={phase !== "closed"}
        className={cn(
          "rounded-full inline-flex items-center justify-center transition border bg-ink-800 border-ink-600 hover:bg-ink-700",
          dim
        )}
      >
        <Plus size={16} className="text-white" />
      </button>
      {phase !== "closed" && (
        <>
          {/* Backdrop — full-screen click target to dismiss. */}
          <div
            className="fixed inset-0 z-40"
            onClick={close}
            aria-hidden
          />
          {/* Popover — anchored above the action bar, centered
              horizontally on the viewport. Width adapts to phase
              (menu is narrow; emoji grid is wider). */}
          <div
            className="fixed left-1/2 -translate-x-1/2 z-50 rounded-2xl border border-white/10 bg-black/90 backdrop-blur-md shadow-2xl p-2"
            style={{
              width:
                phase === "emoji"
                  ? "min(92vw, 360px)"
                  : "min(70vw, 240px)",
              bottom: `calc(env(safe-area-inset-bottom) + ${ACTION_BAR_BOTTOM_INSET_PX}px + ${ACTION_BAR_PX}px + 12px)`,
            }}
            role="dialog"
            aria-label={
              phase === "menu" ? "More actions" : "Pick an emoji"
            }
          >
            {phase === "menu" && (
              <div className="flex flex-col gap-1">
                <button
                  type="button"
                  onClick={() => setPhase("emoji")}
                  className="w-full h-10 inline-flex items-center justify-center gap-2 rounded-lg hover:bg-white/10 active:scale-[0.99] transition text-[13px] font-bold text-white"
                >
                  <span className="text-lg leading-none" aria-hidden>
                    😂
                  </span>
                  <span>Emoji</span>
                </button>
                <div
                  className="h-px bg-white/10 my-0.5"
                  role="separator"
                  aria-hidden
                />
                <button
                  type="button"
                  onClick={() => {
                    close();
                    onCreateClip();
                  }}
                  className="w-full h-10 inline-flex items-center justify-center gap-2 rounded-lg hover:bg-white/10 active:scale-[0.99] transition text-[13px] font-bold text-white"
                >
                  <Clapperboard
                    size={15}
                    className="text-red-400"
                  />
                  <span>Create Clip</span>
                </button>
              </div>
            )}
            {phase === "emoji" && (
              <div className="flex items-stretch gap-2">
                {/* Emoji grid — `flex-1` lets it absorb the row's
                    remaining width after the sidebar's fixed
                    width is subtracted, so the grid doesn't
                    overflow regardless of popover width. 7 cols
                    × h-10 cells with gap-1. */}
                <div className="grid grid-cols-7 gap-1 justify-items-center flex-1">
                  {visibleEmojis.map((emoji) => (
                    <button
                      key={emoji}
                      type="button"
                      onClick={() => {
                        // Spam mode keeps the picker open so the
                        // user can fire multiple emojis rapidly.
                        // The reaction itself fires either way.
                        if (!spamMode) close();
                        onPickEmoji(emoji);
                      }}
                      className="h-10 w-full inline-flex items-center justify-center rounded-lg hover:bg-white/10 active:scale-95 transition text-2xl leading-none"
                      aria-label={`React with ${emoji}`}
                    >
                      {emoji}
                    </button>
                  ))}
                </div>
                {/* Right sidebar — relative container the height
                    of the grid (84px = 2 × h-10 + gap-1). Hosts
                    the draggable SPAM toggle, which is absolute-
                    positioned so its `top` can be updated by
                    pointer drag while staying anchored to the
                    right side. */}
                <div
                  className="relative shrink-0 w-9"
                  style={{ height: GRID_HEIGHT_PX }}
                >
                  <button
                    type="button"
                    aria-pressed={spamMode}
                    aria-label={
                      spamMode
                        ? "Spam mode on — picker stays open. Drag to reposition."
                        : "Spam mode off — tap to enable rapid-fire. Drag to reposition."
                    }
                    title={
                      spamMode
                        ? "Spam mode on (drag to move)"
                        : "Tap to enable spam mode (drag to move)"
                    }
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      // Capture the pointer so motion outside the
                      // button still updates the drag — critical
                      // for smooth dragging when the user's finger
                      // strays beyond the 36px-wide button.
                      (e.currentTarget as Element).setPointerCapture(
                        e.pointerId
                      );
                      dragRef.current = {
                        startY: e.clientY,
                        startTop: toggleY,
                      };
                    }}
                    onPointerMove={(e) => {
                      const d = dragRef.current;
                      if (!d) return;
                      const delta = e.clientY - d.startY;
                      const next = Math.max(
                        0,
                        Math.min(TOGGLE_Y_MAX, d.startTop + delta)
                      );
                      setToggleY(next);
                    }}
                    onPointerUp={(e) => {
                      const d = dragRef.current;
                      dragRef.current = null;
                      try {
                        (e.currentTarget as Element).releasePointerCapture(
                          e.pointerId
                        );
                      } catch {
                        /* may not be captured if pointercancel fired */
                      }
                      if (!d) return;
                      const moved = Math.abs(e.clientY - d.startY);
                      // Tap vs drag: if the pointer barely moved,
                      // treat it as a tap (flip spam mode).
                      // Otherwise the new position is already
                      // committed via onPointerMove — nothing
                      // more to do.
                      if (moved < TAP_THRESHOLD_PX) {
                        setSpamMode((s) => !s);
                      }
                    }}
                    onPointerCancel={() => {
                      dragRef.current = null;
                    }}
                    className={cn(
                      "absolute right-0 w-9 rounded-lg inline-flex flex-col items-center justify-center gap-0.5 transition select-none touch-none",
                      spamMode
                        ? "bg-green-500/20 text-green-300 ring-1 ring-green-400/70"
                        : "bg-white/5 text-white/55 hover:bg-white/10 hover:text-white ring-1 ring-white/10"
                    )}
                    style={{
                      height: TOGGLE_BTN_HEIGHT,
                      top: toggleY,
                      cursor: "grab",
                      ...(spamMode
                        ? {
                            boxShadow:
                              "0 0 8px rgba(74, 222, 128, 0.45), inset 0 0 4px rgba(74, 222, 128, 0.18)",
                          }
                        : {}),
                    }}
                  >
                    <Pin
                      size={11}
                      className={spamMode ? "text-green-300" : ""}
                    />
                    <span className="text-[8px] font-extrabold uppercase tracking-widest leading-none">
                      Spam
                    </span>
                  </button>
                </div>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}

/* ── PresalePanel ────────────────────────────────────────────────────
 * Half-height bottom drawer. Comes up roughly 50% of the live-room
 * frame (NOT full-screen) so the live video / audio surface is still
 * visible above. Tab toggle at the top switches between two card
 * lists:
 *   - "presale"     — Pump.Max Presale Cards (mock placeholders)
 *   - "thesis" — Thesis Market cards (placeholder copy
 *                     since the markets feature is future work)
 * Translucent dark fill (`bg-black/85`) + `backdrop-blur-md` matches
 * the chart / ticker drawer chrome so this reads as part of the
 * same in-room surface family rather than a separate modal. Closes
 * via the ✕ in the header. */
export function PresalePanel({
  onClose,
  isHost,
  viewMode,
  pinnedPresales,
  setPinnedPresales,
  overlayPresale,
  setOverlayPresale,
  pinnedPredictionMarkets,
  setPinnedPredictionMarkets,
}: {
  onClose: () => void;
  /** Drives whether Pin / Overlay buttons render on each card.
   *  Hosts ALWAYS see them, regardless of whether setters are
   *  wired yet (the handlers below fall back to a no-op + log
   *  when the setter is missing, so the UI stays consistent
   *  while wiring catches up). */
  isHost?: boolean;
  /** Active room view mode — the "Overlay on video" button is
   *  STAGE-mode only (no video surface in AUDIO / PODCAST /
   *  TRADE). Mirror of the ticker / collection panel's
   *  `canOverlay = isHost && viewMode === "STAGE"` rule. */
  viewMode?: ViewMode;
  /** Currently-pinned Presale / Prediction cards. The Pump.Max
   *  Presale tab compares each card's `id` against this list so it
   *  can render the active "Pinned" state. Read-only here — writes
   *  go through `setPinnedPresales`. */
  pinnedPresales?: any[];
  /** Host setter — when provided, taps on Pin write through to
   *  the broadcast layer. When omitted, taps log a stub message
   *  and the local UI still flips state. */
  setPinnedPresales?: (next: any[]) => void;
  /** Currently overlaid Presale / Prediction card on the video
   *  pane. The Pump.Max Presale tab compares each card's `id`
   *  against this so the active "On video" state shows up. */
  overlayPresale?: any | null;
  setOverlayPresale?: (p: any | null) => void;
  /** Pinned-prediction id list. Source of truth lives in
   *  AudioSpaceLayout; this prop pair drives the tap-to-pin
   *  behavior on each LivePredictionCard. Undefined for listeners
   *  hides the pin interaction. */
  pinnedPredictionMarkets?: LivePredictionCardData[];
  setPinnedPredictionMarkets?: (next: LivePredictionCardData[]) => void;
}) {
  const [tab, setTab] = useState<"presale" | "thesis">("presale");
  const demo = useDemoMode();

  // Search query for the Pump.Max Feed tab. Filters the feed by
  // ticker, name, or description (case-insensitive substring match).
  // Empty string = show everything. Trimmed before matching so a
  // trailing space from autocomplete doesn't accidentally zero out
  // the results.
  const [search, setSearch] = useState("");

  // Host context — drives whether the per-card Pin / Overlay
  // buttons render. The user explicitly required: "Hosts must see
  // these two buttons on every Pump.Max card in the drawer." So we
  // gate on `isHost` directly, NOT on the setter being defined.
  // The setter is still consulted inside the handlers (so production
  // wiring fires real broadcasts), but its absence no longer hides
  // the UI. Listeners (`isHost === false`) still see no buttons.
  const canPin = !!isHost;
  // Overlay button only renders in STAGE mode — that's the only
  // view with a video surface to overlay the bubble onto. In AUDIO
  // (and PODCAST/TRADE) there's nothing to overlay; surfacing the
  // button there caused the reported bug where hosts tapping Pin
  // accidentally hit the adjacent purple Overlay button and got an
  // overlay surface they didn't ask for. Mirrors the ticker /
  // collection panel's `canOverlay` gate (see DrawerTickerCard
  // around line 12032+ for the same rule).
  const canOverlay = !!isHost && viewMode === "STAGE";

  // Build the per-card toggle handlers. Pin: insert if missing,
  // remove if already pinned. Overlay: set to this launch unless
  // it's already overlaid, in which case clear it (toggle off).
  // Both treat the persisted `any[]` / `any` shape as opaque —
  // we look up by `id` to stay forward-compatible when the real
  // card type ships.
  const togglePin = (launch: FakePumpMaxLaunch) => {
    if (!setPinnedPresales) return;
    const current = pinnedPresales ?? [];
    const idx = current.findIndex(
      (p) => p && (p as any).id === launch.id
    );
    // Newly-pinned launches go to the FRONT of the carousel so the
    // user sees them immediately on the first dot — no horizontal
    // scroll needed. Unpin removes in place.
    const next =
      idx >= 0
        ? current.filter((_, i) => i !== idx)
        : [launch, ...current];
    setPinnedPresales(next);
  };
  const toggleOverlay = (launch: FakePumpMaxLaunch) => {
    if (!setOverlayPresale) return;
    const next =
      overlayPresale && (overlayPresale as any).id === launch.id
        ? null
        : launch;
    setOverlayPresale(next);
  };

  // Source: every "presale"-phase mock launch. The real impl will
  // pull from /api/pump-max?phase=presale; FAKE_PUMP_MAX is the
  // placeholder until that wire-up lands. Filtering keeps this
  // tab focused on actively-raising launches (live launches show
  // on the main /pump-max feed).
  // FAKE_PUMP_MAX is the documented placeholder until /api/pump-max is wired
  // — demo seam only (the viewer's demo switch), so a real room never
  // advertises presales that don't exist.
  const presaleLaunches = demo
    ? FAKE_PUMP_MAX.filter((l) => l.phase === "presale")
    : [];

  // Search-filtered list — case-insensitive substring across
  // ticker / name / description. When the query is empty we hand
  // back the unfiltered list so the user sees everything by
  // default; only narrowed when they actually type.
  const trimmedQuery = search.trim().toLowerCase();
  const visibleLaunches = trimmedQuery
    ? presaleLaunches.filter(
        (l) =>
          l.ticker.toLowerCase().includes(trimmedQuery) ||
          l.name.toLowerCase().includes(trimmedQuery) ||
          l.description.toLowerCase().includes(trimmedQuery)
      )
    : presaleLaunches;

  return (
    <div
      // Half-height: top: 50% (instead of the previous near-fullscreen
      // `calc(safe-area + 44px)`). Translucent + backdrop-blur so the
      // chart / ticker overlay above stays visible behind the drawer.
      // Background opacity dropped from /85 → /55 to match the chat
      // drawer's effective translucency: that drawer's panel has no
      // background of its own (the `bg-ink-950` token isn't in the
      // palette so it's a no-op) and renders over a `bg-black/55`
      // scrim. Same end-state darkness here without restructuring
      // the panel into separate scrim + transparent-panel layers.
      className="fixed inset-x-0 bottom-0 z-30 flex flex-col bg-black/55 backdrop-blur-md overscroll-contain rounded-t-2xl overflow-hidden border-t border-white/15 shadow-[0_-12px_40px_rgba(0,0,0,0.55)]"
      style={{
        top: "50%",
      }}
      role="dialog"
      aria-modal="true"
      aria-label={PRESALES_SURFACED ? "Presale & Predictions" : "Predictions"}
    >
      {/* Drag-handle hint — tiny pill at the very top so the surface
          reads as a draggable bottom-sheet (currently visual-only;
          no actual drag-to-dismiss wiring). */}
      <div className="shrink-0 flex justify-center pt-2 pb-1">
        <span
          className="h-1 w-9 rounded-full bg-white/25"
          aria-hidden
        />
      </div>
      {/* Header — tab toggle on the left, close ✕ on the right.
          Tabs use the same yellow-translucent + black-border style
          as DrawerTab (chat / ticker drawer) so the live-room
          drawers feel like a coordinated set rather than three
          one-off pill systems. See DrawerTab below for the matching
          definition. */}
      <div className="shrink-0 px-3 py-2 border-b border-white/10 flex items-center gap-2">
        <button
          type="button"
          onClick={() => setTab("presale")}
          className={cn(
            "h-9 px-3.5 rounded-xl border-2 border-black inline-flex items-center text-[12px] font-extrabold tracking-tight transition",
            tab === "presale"
              ? "bg-yellow-400/40 text-white"
              : "bg-yellow-400/25 text-black/70 hover:bg-yellow-400/35 hover:text-black/90"
          )}
        >
          Pump.Max Feed
        </button>
        <button
          type="button"
          onClick={() => setTab("thesis")}
          className={cn(
            "h-9 px-3.5 rounded-xl border-2 border-black inline-flex items-center text-[12px] font-extrabold tracking-tight transition",
            tab === "thesis"
              ? "bg-yellow-400/40 text-white"
              : "bg-yellow-400/25 text-black/70 hover:bg-yellow-400/35 hover:text-black/90"
          )}
        >
          Thesis Markets
        </button>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close panel"
          className="ml-auto h-9 w-9 rounded-full bg-ink-800 border border-ink-700 inline-flex items-center justify-center text-white/85 hover:bg-ink-700 transition"
        >
          <X size={14} />
        </button>
      </div>
      {/* Content — branched by tab.
          • Pump.Max Feed tab renders the real PumpMaxCard (the one
            canonical card component, shared with the cue-card
            review catalog) inside a VERTICAL scroll
            list. Each card takes the full drawer width minus a
            comfortable gutter. A search input sits above the list
            and filters by ticker / name / description live as the
            user types.
          • Predictions tab keeps the original vertical placeholder
            list — that surface hasn't shipped yet. */}
      {tab === "presale" ? (
        <div className="flex-1 flex flex-col min-h-0">
          {/* Search input — pinned just above the scroll list so
              it's always reachable while browsing. The Search icon
              sits flush left inside the field; the placeholder
              hints at the matching scope without overstating it
              ("ticker, name, or description" would crowd the
              field). */}
          <div className="shrink-0 px-3 pt-3 pb-2">
            <label className="relative block">
              <span className="sr-only">Search launches</span>
              <Search
                size={14}
                className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-400 pointer-events-none"
                aria-hidden
              />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search launches…"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                className="w-full h-10 pl-9 pr-9 rounded-full bg-ink-900 border border-ink-700 text-sm text-white placeholder:text-ink-400 focus:outline-none focus:border-white/40 transition"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch("")}
                  aria-label="Clear search"
                  className="absolute right-2 top-1/2 -translate-y-1/2 h-6 w-6 rounded-full inline-flex items-center justify-center text-ink-400 hover:text-white hover:bg-ink-800 transition"
                >
                  <X size={12} />
                </button>
              )}
            </label>
          </div>

          {/* Vertical snap-scroll list — full-width, full-HEIGHT
              cards stacked top-to-bottom, exactly like the main
              /pump-max feed. Each card fills one "page" of the
              scroll area (`h-full`) and snaps to the start of the
              container, so flicking a finger advances the feed by
              exactly one card and the card lands perfectly aligned
              from the first frame.
                • `snap-y snap-mandatory` — vertical snap axis, every
                  scroll resolves to a snap point.
                • Per-card wrapper: `snap-start snap-always shrink-0
                  h-full w-full` — `snap-start` aligns the card's
                  top to the container's top (= visible drawer
                  area), `snap-always` ensures snap fires on every
                  scroll (not just when the user lets go near a
                  snap point).
              `space-y-3` removed — gaps between snap targets create
              dead space that fights the snap feel; cards now sit
              flush against each other and only one is visible at a
              time. */}
          <div className="flex-1 overflow-y-auto snap-y snap-mandatory px-3 pb-3">
            {visibleLaunches.map((launch) => {
              const pinned =
                !!pinnedPresales?.some(
                  (p) => p && (p as any).id === launch.id
                );
              const overlaid =
                !!overlayPresale &&
                (overlayPresale as any).id === launch.id;
              return (
                <div
                  key={launch.id}
                  // One snap-page per card. `h-full` matches the
                  // scroll container's visible height so each card
                  // is exactly one screen of the drawer; `shrink-0`
                  // keeps it from compressing when multiple cards
                  // are mounted; `snap-start snap-always` locks
                  // the snap behavior. `mb-3` between cards keeps a
                  // breathing band visible briefly during scroll
                  // without breaking the snap (the next card's
                  // snap-start still aligns cleanly).
                  className="w-full h-full shrink-0 snap-start snap-always rounded-2xl overflow-hidden mb-3 last:mb-0"
                >
                  <PumpMaxCard
                    launch={launch}
                    // No Rocket FAB in the drawer — the in-room
                    // create-presale flow was retired with the
                    // legacy /pump-max surface, and the FAB's
                    // launchpad deep link would navigate the user
                    // out of the live room.
                    hideRocketCta
                    onTogglePin={
                      canPin ? () => togglePin(launch) : undefined
                    }
                    isPinned={pinned}
                    onToggleOverlay={
                      canOverlay
                        ? () => toggleOverlay(launch)
                        : undefined
                    }
                    isOverlaid={overlaid}
                  />
                </div>
              );
            })}
            {visibleLaunches.length === 0 && (
              // Empty state — distinguishes between "no launches at
              // all" and "search has no matches" so the user knows
              // whether to clear the search or wait for new
              // launches to drop.
              <div className="text-ink-300 text-sm py-6 text-center">
                {trimmedQuery
                  ? `No launches match "${search}".`
                  : "No presale launches yet."}
              </div>
            )}
          </div>
        </div>
      ) : (
        // Predictions tab — vertical snap feed of OPEN markets,
        // same chrome treatment as the Pump.Max Feed above. The
        // tab content owns its own fetch lifecycle so opening this
        // tab triggers a single GET /api/prediction-markets/open
        // call on first mount (and refetches on subsequent panel
        // mounts as the user navigates in and out).
        //
        // Tap-to-pin: each card invokes `onPin` which toggles the
        // market's id in the pinned-prediction list owned by
        // AudioSpaceLayout. The card reads its own "pinned" badge
        // from the same set so all cards stay in sync.
        <PredictionsTabContent
          // Derive the id-Set from the full-data list so the
          // PredictionsTabContent's prop contract stays narrow
          // (it only needs ids for the active-pin badge, not
          // full market objects).
          pinnedMarketIds={
            new Set(
              (pinnedPredictionMarkets ?? []).map((m) => m.id)
            )
          }
          onTogglePin={
            setPinnedPredictionMarkets
              ? (market) => {
                  const current = pinnedPredictionMarkets ?? [];
                  const has = current.some((m) => m.id === market.id);
                  const next = has
                    ? current.filter((m) => m.id !== market.id)
                    : // New pins go to the FRONT so the overlay
                      // (which reads index 0) shows the most
                      // recent pick immediately. Same convention
                      // the presale togglePin uses.
                      [market, ...current];
                  setPinnedPredictionMarkets(next);
                }
              : undefined
          }
        />
      )}
    </div>
  );
}

function RoundIconButton({
  label,
  disabled,
  active,
  onClick,
  icon,
  size = "md",
}: {
  label: string;
  disabled?: boolean;
  active?: boolean;
  onClick: () => void | Promise<void>;
  icon: React.ReactNode;
  /** "sm" → smaller h-9 w-9 used in the new ActionBar layout where
   *  the side buttons sit alongside the prominent center Σ. "md"
   *  (default) keeps the legacy h-11 w-11 sizing for any other
   *  callers. */
  size?: "sm" | "md";
}) {
  const dim = size === "sm" ? "h-9 w-9" : "h-11 w-11";
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={label}
      aria-label={label}
      className={cn(
        "rounded-full inline-flex items-center justify-center transition border",
        dim,
        active
          ? // Green outline = engaged, matching the v2 bar's BAR_ACTIVE
            // (the white fill was the pre-97d7b16 look this legacy bar
            // kept shipping through LaunchDetailModal + /streams/[id]).
            "bg-ink-800 text-white border-green-400 shadow-[0_0_10px_rgba(74,222,128,0.35)]"
          : "bg-ink-800 text-ink-200 border-ink-600 hover:bg-ink-700",
        disabled && "opacity-40 cursor-not-allowed"
      )}
    >
      {icon}
    </button>
  );
}

/* ── X Spaces view (AUDIO + STAGE) ─────────────────────────────────
   Locked top: title + super chats + pinned post.
   Scrollable: PFP grid (host + co-hosts + audience).
   Locked bottom: chat handle. */

function SpacesView({
  title,
  creator,
  coHosts,
  hosts,
  hostMicByIdentity,
  raisedHandUserIds,
  isCreator,
  isHost,
  onTitleChange,
  onOpenChat,
  spoof,
  setPinnedPosts,
  pinnedTickers,
  pinnedTickerAddresses,
  currentUser,
  selfReactionEmoji,
  onTickerTap,
  endSpace,
  busy,
  muteAllSpeakers,
  unmuteAllSpeakers,
  streamId,
  pendingRequestsCount,
  onOpenRequests,
  pendingRequestUserIds,
  onTapUser,
  readAloudEnabled,
  toggleReadAloud,
  superChatTickerEnabled,
  toggleSuperChatTicker,
  onTapPinnedSuperChat,
  pinnedSuperChatActions,
  onTapHostInfo,
  isFullScreen,
  onToggleFullScreen,
  isCurrentHost,
  onOpenTransferHost,
  onOpenHandOffLeave,
  onOpenPresaleModal,
  pinnedPresales,
  setPinnedPresales,
  pinnedMaxResponses,
  overlayMaxResponse,
  setOverlayMaxResponse,
  onExpandMaxResponse,
  coPilotEnabled,
  onToggleCoPilot,
  onOpenMaxLoreEditor,
  onOpenMaxCoPilotChat,
  setViewMode,
}: MobileLiveLayoutProps & {
  onOpenChat: () => void;
  /** Tap handler for a pinned Max-AI response card — pops the
   *  full Q&A thread in an expanded modal at the layout level. */
  onExpandMaxResponse?: (r: PinnedMaxResponse) => void;
  /** Opens the HostInfoPanel modal — surfaced as a "Host Info" item
   *  inside the 3-dot menu. */
  onTapHostInfo: () => void;
  /** Effective "is current host" — already defaulted upstream so the
   *  view doesn't have to re-derive it from isCreator. */
  isCurrentHost: boolean;
  /** Opens the presale contribute modal for a launch. Wired to
   *  the audio-drawer pinned-presale chip taps. */
  onOpenPresaleModal?: (launch: FakePumpMaxLaunch) => void;
  /** Opens the Transfer Host picker (current host only). */
  onOpenTransferHost?: () => void;
  /** Opens the Hand Off & Leave picker (current host only). */
  onOpenHandOffLeave?: () => void;
  /** Live emoji shown on the current user's tile for ~2.5s. */
  selfReactionEmoji?: string | null;
  /** Super Chat Ticker toggle state + setter — forwarded to the
   *  3-dot menu's "Super Chat Ticker" item. The audio-mode menu
   *  itself hides this item (Video / STAGE only) but we still
   *  thread the props through so the menu component can decide. */
  superChatTickerEnabled?: boolean;
  toggleSuperChatTicker?: () => void;
  /** Tap handler for an inline pinned-ticker card — opens the chat
   *  drawer with the Ticker tab focused on the tapped token. */
  onTickerTap: (token: FakePumpFunToken) => void;
  /** Bundle of action handlers wired into the per-row 3-dot menu
   *  on each pinned super-chat bubble. Keeping these in a single
   *  optional bundle avoids exploding the SpacesView / VideoView
   *  prop signatures with five separate slots — the bundle is
   *  passed straight through to PinnedSuperChats. Listeners
   *  receive a bundle with only `onReport` wired (host actions
   *  are undefined → menu renders the slim viewer surface). */
  pinnedSuperChatActions?: {
    topPinnedSuperChatId: string | null;
    onTogglePinTop?: (sc: SpoofSuperChat) => void;
    onUnpin?: (sc: SpoofSuperChat) => void;
    onOverlayOnVideo?: (sc: SpoofSuperChat) => void;
    onReport?: (sc: SpoofSuperChat) => void;
    onTextReadout?: (sc: SpoofSuperChat) => void;
  };
  /** Pending speak/video request count — drives the 3-dot menu's
   *  Requests entry visibility/badge. */
  pendingRequestsCount?: number;
  /** Opens the Requests panel from the 3-dot menu. */
  onOpenRequests?: () => void;
  /** User IDs that currently have a pending speak/video request.
   *  Drives the small green dot on each requester's PFP in the
   *  audience grid — visible to everyone in the room. */
  pendingRequestUserIds?: Set<string>;
  /** Tap handler for any tile in the audience grid — opens the
   *  user-profile bottom sheet at the layout level. */
  onTapUser?: (host: MobileHost) => void;
  /** "Read Super Chats aloud" preference — drives the menu toggle
   *  label + the speech-disabled state. */
  readAloudEnabled?: boolean;
  toggleReadAloud?: () => void;
  /** Tap handler for a pinned super-chat card — opens the expanded
   *  reader modal at the layout level. */
  onTapPinnedSuperChat?: (sc: SpoofSuperChat) => void;
}) {
  const handleUnpinPost = setPinnedPosts && spoof?.pinnedPosts
    ? (postId: string) =>
        setPinnedPosts!(
          (spoof?.pinnedPosts ?? []).filter((p) => p.id !== postId)
        )
    : undefined;
  const speakers = [creator, ...coHosts].filter(Boolean) as MobileHost[];
  const speakerIds = new Set(speakers.map((s) => s.userId));
  const audience = hosts.filter((h) => !speakerIds.has(h.userId));
  const raised = raisedHandUserIds ?? new Set<string>();

  return (
    <div className="h-full flex flex-col">
      {/* ─── LOCKED PINNED AREA ───
          Hidden in full-screen mode so the audience grid fills the
          surface. The 3-dot menu (which lives inside FixedTitleRow)
          is also gone in fullscreen — the floating Minimize button
          in the room's top-right is the way back. */}
      {!isFullScreen && (
        <>
          <FixedTitleRow
            title={title}
            canEdit={isCurrentHost}
            onTitleChange={onTitleChange}
            isCreator={isCreator}
            isCurrentHost={isCurrentHost}
            isHost={isHost}
            viewMode="AUDIO"
            endSpace={endSpace}
            busy={busy}
            muteAllSpeakers={muteAllSpeakers}
            unmuteAllSpeakers={unmuteAllSpeakers}
            pendingRequestsCount={pendingRequestsCount}
            onOpenRequests={onOpenRequests}
            streamId={streamId}
            readAloudEnabled={readAloudEnabled}
            toggleReadAloud={toggleReadAloud}
            superChatTickerEnabled={superChatTickerEnabled}
            toggleSuperChatTicker={toggleSuperChatTicker}
            onTapHostInfo={onTapHostInfo}
            isFullScreen={isFullScreen}
            onToggleFullScreen={onToggleFullScreen}
            onOpenTransferHost={onOpenTransferHost}
            onOpenHandOffLeave={onOpenHandOffLeave}
            setViewMode={setViewMode}
            coPilotEnabled={coPilotEnabled}
            onToggleCoPilot={onToggleCoPilot}
            onOpenMaxLoreEditor={onOpenMaxLoreEditor}
          />
          <PinnedSuperChats
            items={spoof?.pinnedSuperChats}
            onTapItem={onTapPinnedSuperChat}
            isHost={isHost}
            // SpacesView is the AUDIO render path. Hardcoding here
            // avoids destructuring `viewMode` from props (it lives
            // on MobileLiveLayoutProps but isn't currently in the
            // destructure list); the menu uses this only to gate
            // the "Overlay on Video" item, which is correctly
            // hidden in AUDIO regardless.
            viewMode="AUDIO"
            topPinnedSuperChatId={
              pinnedSuperChatActions?.topPinnedSuperChatId ?? null
            }
            onTogglePinTop={pinnedSuperChatActions?.onTogglePinTop}
            onUnpin={pinnedSuperChatActions?.onUnpin}
            onOverlayOnVideo={pinnedSuperChatActions?.onOverlayOnVideo}
            onReport={pinnedSuperChatActions?.onReport}
            onTextReadout={pinnedSuperChatActions?.onTextReadout}
          />
          <PinnedPosts
            posts={spoof?.pinnedPosts}
            tickers={pinnedTickers}
            pinnedTickerAddresses={pinnedTickerAddresses}
            // Pinned Max-AI responses + their expand handler. The
            // carousel renders these BEFORE presales/tickers/posts
            // so a freshly-pinned answer lands on the visible page
            // immediately.
            maxResponses={pinnedMaxResponses}
            onExpandMaxResponse={onExpandMaxResponse}
            onUnpin={isHost ? handleUnpinPost : undefined}
            // No `onOverlay` on the audio render path — audio
            // doesn't have a video surface to overlay onto, so
            // the menu item would be a no-op. Without the
            // handler, PinnedPostCard hides the Overlay item
            // entirely. Host menu collapses to just Unpin.
            onTickerTap={onTickerTap}
            // Pinned Pump.Max presales render INLINE in the same
            // carousel as posts/tickers. Tapping any chip opens
            // the contribute modal at the live-room root. Host
            // menu surfaces Unpin (always) — Overlay is omitted
            // on the audio path for the same reason as above.
            presales={pinnedPresales}
            onOpenPresale={(launch) => onOpenPresaleModal?.(launch)}
            onUnpinPresale={
              isHost && setPinnedPresales
                ? (launch) =>
                    setPinnedPresales!(
                      (pinnedPresales ?? []).filter(
                        (p) => p && (p as any).id !== launch.id
                      )
                    )
                : undefined
            }
            // Audio mode shows the pinned strip permanently, so
            // the carousel is always "open". Drives the scroll-
            // reset effect inside PinnedPosts.
            drawerOpen={true}
          />
        </>
      )}

      {/* ─── SCROLLABLE GRID (only this scrolls) ───
          Single 4-column grid combining speakers + audience. No
          section headers — role is shown per-tile. When the space
          has Max AI Co-Pilot enabled, Max sits in the CO-HOST slot
          (immediately after the Host) — not at the head of the
          grid — so the visual order matches his actual role:
          Host first, then Max in the first co-host position, then
          any other human co-hosts/speakers, then the audience.
          See `<MaxCoHostTile />` for the tile visual (glowing orb
          PFP, "Max AI" label, gold verification check). */}
      <div className="flex-1 min-h-0 overflow-y-auto px-4 pt-3 pb-2">
        <div className="grid grid-cols-4 gap-x-3 gap-y-4">
          {(() => {
            // Split the combined list so we can slot Max right
            // after the Host. We treat the very first creator we
            // find as "the Host"; any additional speakers come
            // after Max (Max takes the first co-host slot).
            const combined = [...speakers, ...audience];
            const hostIdx = combined.findIndex((h) => h.isCreator);
            const beforeAndIncludingHost =
              hostIdx === -1
                ? []
                : combined.slice(0, hostIdx + 1);
            const afterHost =
              hostIdx === -1 ? combined : combined.slice(hostIdx + 1);
            const renderUserTile = (
              h: (typeof combined)[number],
              key: string
            ) => {
              const onStage = speakerIds.has(h.userId);
              const role: "host" | "cohost" | "listener" = h.isCreator
                ? "host"
                : onStage
                  ? "cohost"
                  : "listener";
              const isMe = h.userId === currentUser.id;
              return (
                <SpacesTile
                  key={key}
                  host={h}
                  isSpeaker={onStage}
                  role={role}
                  raisedHand={raised.has(h.userId)}
                  micOn={hostMicByIdentity?.get(h.username) ?? false}
                  reactionEmoji={isMe ? selfReactionEmoji ?? null : null}
                  pendingRequest={
                    pendingRequestUserIds?.has(h.userId) ?? false
                  }
                  onTap={onTapUser}
                />
              );
            };
            return (
              <>
                {/* Host (and anyone before them in the speakers
                    array — typically nobody, but defensive). */}
                {beforeAndIncludingHost.map((h) =>
                  renderUserTile(h, h.userId)
                )}
                {/* Max in the first co-host slot. */}
                {coPilotEnabled && (
                  <MaxCoHostTile
                    onTap={onOpenMaxCoPilotChat}
                    micOn={true}
                  />
                )}
                {/* Remaining co-hosts / speakers / audience. */}
                {afterHost.map((h) => renderUserTile(h, h.userId))}
              </>
            );
          })()}
        </div>
      </div>

    </div>
  );
}

/* ── Video view (STAGE) ──────────────────────────────────────────
   Same locked top as Audio mode (title + pinned super chats + pinned
   post), full-bleed vertical video in the middle (TikTok-style),
   same locked bottom (chat handle + action bar).
   Foundation only — split-screen for multi-host setups will land in
   a follow-up refinement. */

/**
 * Reusable drag-to-reposition hook for video-side overlays.
 *
 * Lets the user drag any overlay around the screen with finger
 * (touch) or mouse. Returns a `{ offset, pointerHandlers, wasJustDragged }`
 * triple — the consumer applies `transform: translate(offset.x,
 * offset.y)` to the overlay's positioning wrapper and spreads the
 * pointerHandlers onto the wrapper's events. `wasJustDragged()` is
 * a ref-backed flag the inner onClick can read to bail out of tap
 * handling after a drag (otherwise the click that fires after
 * pointerup would trigger the overlay's tap-to-expand alongside
 * the drag).
 *
 * Tap-vs-drag threshold = 5px. Below that, pointer events pass
 * through as a normal tap; above, the gesture becomes a drag.
 *
 * Position does NOT persist across overlay mounts or page
 * refreshes — every fresh mount of an overlay starts at the
 * default anchor (0,0 offset). Within a continuous mount the
 * drag offset is in-memory React state so dragging works
 * smoothly; close + re-open or refresh resets to default. This
 * matches the host-driven mental model: when a host overlays a
 * Max response (or super chat / etc.) it appears at the default
 * spot, and any viewer can drag it around for their own view
 * until the host clears or replaces it.
 *
 * Note on cross-user visibility: positions are LOCAL to each
 * viewer. The overlay's CONTENT is host-driven and broadcast to
 * everyone (see `overlay_max_response` + friends), so all viewers
 * still SEE the overlay — they just see it wherever they last
 * dragged it during the current session. This matches "users can
 * reposition" intent and avoids the complexity of syncing drag
 * positions across the room.
 *
 * `storageKey` is retained as an identifier for future re-
 * introduction of persistence (per-overlay sessionStorage etc.)
 * but currently unused for storage.
 */
/** Wraps `useState` with localStorage read on init + write on every
 *  change, so primitive state (booleans / strings) survives refresh
 *  + remount the same way the drag offsets do. Each call site picks
 *  its own stable `storageKey`. SSR-safe via the `typeof window`
 *  guard; corrupt entries fall back to the supplied initial value. */
function usePersistedState<T extends string | boolean>(
  storageKey: string,
  initial: T
): [T, (next: T | ((prev: T) => T)) => void] {
  const [value, setValue] = useState<T>(() => {
    if (typeof window === "undefined") return initial;
    try {
      const raw = window.localStorage.getItem(`overlay-mode:${storageKey}`);
      if (raw === null) return initial;
      // Booleans and strings are both stored as JSON.
      const parsed = JSON.parse(raw);
      if (typeof parsed === typeof initial) return parsed as T;
    } catch {
      /* corrupt — fall through */
    }
    return initial;
  });
  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      window.localStorage.setItem(
        `overlay-mode:${storageKey}`,
        JSON.stringify(value)
      );
    } catch {
      /* ignore — persistence is best-effort */
    }
  }, [value, storageKey]);
  return [value, setValue];
}

export function useDraggableOverlay(storageKey: string) {
  // Initial offset reads from localStorage when available so a
  // dragged position survives page refresh / overlay remount.
  // SSR-safe: guard the `window` access so server render returns
  // {0,0} and the client hydrates with the persisted value on
  // the first effect tick (the offset is purely visual, so the
  // hydration flash is invisible).
  const [offset, setOffset] = useState<{ x: number; y: number }>(() => {
    if (typeof window === "undefined") return { x: 0, y: 0 };
    try {
      const raw = window.localStorage.getItem(`drag:${storageKey}`);
      if (!raw) return { x: 0, y: 0 };
      const parsed = JSON.parse(raw);
      if (
        parsed &&
        typeof parsed === "object" &&
        typeof parsed.x === "number" &&
        typeof parsed.y === "number" &&
        Number.isFinite(parsed.x) &&
        Number.isFinite(parsed.y)
      ) {
        return { x: parsed.x, y: parsed.y };
      }
    } catch {
      /* corrupt entry — fall through to default {0,0} */
    }
    return { x: 0, y: 0 };
  });
  // Belt-and-braces persistence: write the offset to localStorage
  // EVERY time it changes, not just on pointerup. The pointerup
  // path can fail to fire if the gesture ends outside the wrapper
  // (e.g., the user drags off-screen or the browser intercepts the
  // gesture for page scroll). This effect catches every state
  // change so the latest position is always saved. Wrapped in
  // try/catch because localStorage can throw (quota, private mode).
  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      window.localStorage.setItem(
        `drag:${storageKey}`,
        JSON.stringify(offset)
      );
    } catch {
      /* ignore — persistence is best-effort */
    }
  }, [offset, storageKey]);
  // Drag state lives in a ref so motion doesn't re-render until
  // we commit to a drag (above threshold).
  const dragRef = useRef<{
    startX: number;
    startY: number;
    startOffX: number;
    startOffY: number;
    moved: boolean;
  } | null>(null);
  // Set true on pointerup if drag happened; cleared on next rAF.
  // The inner tap handler reads this to skip its action when a
  // drag just completed.
  const justDraggedRef = useRef(false);

  const pointerHandlers = {
    onPointerDown: (e: React.PointerEvent) => {
      // CRITICAL: do NOT setPointerCapture here. Capturing the
      // pointer on pointerdown reroutes the eventual `click` to
      // the captured element, which swallows clicks on inner
      // children (minimize / dismiss / etc.) even when the user
      // just tapped briefly. Capture is deferred to pointermove
      // below — we only seize the pointer once movement exceeds
      // the 5px drag threshold, by which point the gesture is
      // unambiguously a drag and we WANT the parent to keep the
      // pointer regardless of where the finger ends up.
      dragRef.current = {
        startX: e.clientX,
        startY: e.clientY,
        startOffX: offset.x,
        startOffY: offset.y,
        moved: false,
      };
    },
    onPointerMove: (e: React.PointerEvent) => {
      const d = dragRef.current;
      if (!d) return;
      const dx = e.clientX - d.startX;
      const dy = e.clientY - d.startY;
      // Tap-vs-drag threshold (5px) — below this, ignore motion
      // so brief jitter during a tap doesn't accidentally drag.
      if (!d.moved && Math.hypot(dx, dy) > 5) {
        d.moved = true;
        // Now that we know this is a drag, capture the pointer so
        // motion outside the wrapper still updates the position
        // (critical for small bubbles where the finger easily
        // strays beyond the element). Inner-child clicks are safe
        // by this point — the user has already committed to a
        // drag gesture, so no click will fire on pointerup.
        try {
          (e.currentTarget as Element).setPointerCapture(e.pointerId);
        } catch {
          /* ignore — drag will still work without capture for
             motion within the wrapper bounds */
        }
      }
      if (d.moved) {
        setOffset({ x: d.startOffX + dx, y: d.startOffY + dy });
      }
    },
    onPointerUp: (e: React.PointerEvent) => {
      const d = dragRef.current;
      dragRef.current = null;
      try {
        (e.currentTarget as Element).releasePointerCapture(e.pointerId);
      } catch {
        /* may have been auto-released or never captured */
      }
      if (d?.moved) {
        // Flip the "just dragged" flag so the inner onClick (which
        // fires synchronously after pointerup) sees it and bails.
        // Clear on next rAF so subsequent legitimate clicks work.
        justDraggedRef.current = true;
        requestAnimationFrame(() => {
          justDraggedRef.current = false;
        });
        // Persist the final position so it survives refresh /
        // overlay remount. Wrapped in try/catch because
        // localStorage can throw (quota, private mode, disabled
        // by extension) — a failed write should never crash the
        // drag. Read the latest offset from state by recomputing
        // it from the drag deltas — `offset` in closure is stale
        // because setOffset's update during pointermove batches.
        const finalX = d.startOffX + (e.clientX - d.startX);
        const finalY = d.startOffY + (e.clientY - d.startY);
        try {
          window.localStorage.setItem(
            `drag:${storageKey}`,
            JSON.stringify({ x: finalX, y: finalY })
          );
        } catch {
          /* ignore — persistence is best-effort */
        }
      }
    },
    onPointerCancel: () => {
      dragRef.current = null;
    },
  };

  const wasJustDragged = () => justDraggedRef.current;

  return { offset, pointerHandlers, wasJustDragged };
}

function VideoView({
  title,
  creator,
  coHosts,
  cameraTrackByIdentity,
  hostMicByIdentity,
  isCreator,
  isHost,
  camOn,
  toggleCam,
  onTitleChange,
  tapHeart,
  onOpenChat,
  spoof,
  setPinnedPosts,
  pinnedTickers,
  pinnedTickerAddresses,
  onTickerTap,
  overlayTicker,
  setOverlayTicker,
  endSpace,
  busy,
  muteAllSpeakers,
  unmuteAllSpeakers,
  streamId,
  pendingRequestsCount,
  onOpenRequests,
  readAloudEnabled,
  toggleReadAloud,
  superChatTickerEnabled,
  toggleSuperChatTicker,
  onTapPinnedSuperChat,
  pinnedSuperChatActions,
  onTapHostInfo,
  isFullScreen,
  onToggleFullScreen,
  isCurrentHost,
  onOpenTransferHost,
  onOpenHandOffLeave,
  tickerBanner,
  overlayPost,
  onClearOverlayPost,
  onSelectOverlayPost,
  overlaySuperChat,
  onClearOverlaySuperChat,
  onOpenPresaleModal,
  overlayPresale,
  setOverlayPresale,
  pinnedPresales,
  setPinnedPresales,
  pinnedPredictionMarkets,
  setPinnedPredictionMarkets,
  presalePanelOpen,
  pinnedMaxResponses,
  overlayMaxResponse,
  setOverlayMaxResponse,
  onExpandMaxResponse,
  setViewMode,
  coPilotEnabled,
  onToggleCoPilot,
  onOpenMaxLoreEditor,
  maxIsSpeaking,
  onOpenMaxCoPilotChat,
  isClipRecording,
}: MobileLiveLayoutProps & {
  /** Tap handler for a pinned Max-AI response card — pops the
   *  full Q&A thread in an expanded modal at the layout level. */
  onExpandMaxResponse?: (r: PinnedMaxResponse) => void;
  /** Opens the HostInfoPanel modal — surfaced as a "Host Info" item
   *  inside the 3-dot menu. */
  onTapHostInfo: () => void;
  /** Effective "is current host" — already defaulted upstream. */
  isCurrentHost: boolean;
  /** True while the clip-record indicator is flashing in the bottom
   *  region of the screen. Used to nudge the pinned Max response
   *  thread bubble UP a touch so the two cohabit cleanly when both
   *  are visible (the rec indicator anchors to the bottom-left,
   *  the Max thread bubble to the bottom-right, but on narrow
   *  phones they share enough vertical band that the visual
   *  proximity reads as "crowded"). Auto-flips back to the
   *  canonical position once recording ends. */
  isClipRecording?: boolean;
  /** Opens the Transfer Host picker (current host only). */
  onOpenTransferHost?: () => void;
  /** Opens the Hand Off & Leave picker (current host only). */
  onOpenHandOffLeave?: () => void;
  /** True while the LOCAL user has the presale + predictions drawer
   *  open. Drawer state is per-user (never broadcast), so this prop
   *  reflects only this client's drawer — every other viewer sees
   *  `false`. Used to hide the floating MaxCopilotVideoOverlay orb
   *  just for the user whose drawer is up, so they don't see the
   *  orb stacked behind their own open drawer. */
  presalePanelOpen?: boolean;
  onOpenChat: () => void;
  /** Tap handler for an inline pinned-ticker card — opens the chat
   *  drawer with the Ticker tab focused on the tapped token. */
  onTickerTap: (token: FakePumpFunToken) => void;
  /** See SpacesView's matching field — bundle of action handlers
   *  wired into each pinned super-chat bubble's 3-dot menu. */
  pinnedSuperChatActions?: {
    topPinnedSuperChatId: string | null;
    onTogglePinTop?: (sc: SpoofSuperChat) => void;
    onUnpin?: (sc: SpoofSuperChat) => void;
    onOverlayOnVideo?: (sc: SpoofSuperChat) => void;
    onReport?: (sc: SpoofSuperChat) => void;
    onTextReadout?: (sc: SpoofSuperChat) => void;
  };
  /** Pending speak/video request count — drives the 3-dot menu's
   *  Requests entry visibility/badge. */
  pendingRequestsCount?: number;
  /** Opens the Requests panel from the 3-dot menu. */
  onOpenRequests?: () => void;
  /** "Read Super Chats aloud" preference — drives the menu toggle
   *  label + the speech-disabled state. */
  readAloudEnabled?: boolean;
  toggleReadAloud?: () => void;
  /** Super Chat Ticker toggle state + setter — drives the second
   *  independent toggle that shows the typewriter banner across the
   *  top of the video when Σ is tapped. */
  superChatTickerEnabled?: boolean;
  toggleSuperChatTicker?: () => void;
  /** Tap handler for a pinned super-chat card — opens the expanded
   *  reader modal at the layout level. */
  onTapPinnedSuperChat?: (sc: SpoofSuperChat) => void;
  /** Active typewriter ticker — when non-null, VideoView paints a
   *  green typewriter banner OVER the video surface (not above the
   *  title row). State + animation lives in MobileLiveLayout; we
   *  only consume the rendered slice here. The banner is smart
   *  about the in-video ticker pill: when the pill is positioned
   *  at the top (`pillPosition === "top"` AND `overlayTicker` is
   *  set), the banner sits BELOW the pill so it doesn't collide;
   *  otherwise it sits flush with the top of the video. */
  tickerBanner?: {
    id: string;
    full: string;
    visible: number;
    phase: "typing" | "lingering" | "fading";
  } | null;
  /** Pinned post elevated to a video-overlay card. Set by
   *  PinnedPostCard's "Overlay" menu action; rendered as a small
   *  absolute card in the top-left of the video. The X on the
   *  card calls `onClearOverlayPost` to dismiss. */
  overlayPost?: SpoofPinnedPost | null;
  onClearOverlayPost?: () => void;
  /** Setter wired to PinnedPostCard's Overlay menu — selecting a
   *  post fires this with the full post object so the parent can
   *  store it in `overlayPost` state. Lifted to the prop layer so
   *  VideoView's PinnedPosts call doesn't need to reach back into
   *  MobileLiveLayout's local state directly. */
  onSelectOverlayPost?: (post: SpoofPinnedPost) => void;
  /** Super chat elevated to a video-overlay card. Set by the
   *  Super Chat menu's "Overlay" action; rendered as a SuperChatRow
   *  on top of the video. X dismisses via `onClearOverlaySuperChat`. */
  overlaySuperChat?: SpoofSuperChat | null;
  onClearOverlaySuperChat?: () => void;
  /** Opens the presale contribute modal for a launch. Wired to
   *  the on-video presale overlay bubble's tap handler and the
   *  in-drawer pinned-presale chip taps. */
  onOpenPresaleModal?: (launch: FakePumpMaxLaunch) => void;
}) {
  // USD-first: figures stated at the live rate; withheld when down.
  const { price: chipSolUsd } = useSolUsd();
  const handleUnpinPost = setPinnedPosts && spoof?.pinnedPosts
    ? (postId: string) =>
        setPinnedPosts!(
          (spoof?.pinnedPosts ?? []).filter((p) => p.id !== postId)
        )
    : undefined;
  // Pinned section (super chats + post) is collapsed by default in
  // Video mode so the camera surface gets maximum real estate. Tap
  // the chevron to expand.
  const [pinnedExpanded, setPinnedExpanded] = useState(false);

  // Local viewer preference — when true, the on-video presale
  // overlay collapses to a tiny corner pill (avatar + ticker)
  // instead of the full bubble. Tapping the pill restores the
  // bubble. Lives in VideoView (per-viewer UX) rather than in
  // MobileLiveLayout because it doesn't affect the underlying
  // overlay state — only THIS viewer's rendering of it.
  // Both minimized states are persisted to localStorage so a
  // refresh restores the user's chosen mode (minimized vs full).
  // Without this the drag offset would survive but the OVERLAY
  // would re-spawn in its full variant — making the offset land
  // at a totally different visual position because each variant
  // has a different CSS anchor.
  const [presaleOverlayMinimized, setPresaleOverlayMinimized] =
    usePersistedState<boolean>("presale-minimized", false);
  // Minimized state for the pinned-post overlay. Same shape as the
  // presale minimized pill, but anchors to the LEFT corner (`top-11
  // left-3`) instead of the right so post-pins and presale-pins
  // don't compete for the same top-right slot. Tapping the
  // minimized pill restores the full overlay; the X dismisses the
  // overlay entirely (clears `overlayPost` upstream).
  const [pinnedPostMinimized, setPinnedPostMinimized] =
    usePersistedState<boolean>("post-minimized", false);
  // Auto-reset the minimized state whenever the host swaps which
  // post is overlaid (or clears it). Without this, a fresh post
  // would spawn pre-minimized, which feels broken.
  //
  // CRITICAL: skip the initial mount via `prevPostIdRef`. Without
  // this guard the effect would fire on the first render (when
  // `prev` is undefined and `id` becomes the current value) and
  // clobber the persisted minimized state. Only flip after a real
  // ID change post-mount.
  const prevPostIdRef = useRef<string | undefined>(undefined);
  useEffect(() => {
    const id = (overlayPost as any)?.id as string | undefined;
    if (prevPostIdRef.current !== undefined && id !== prevPostIdRef.current) {
      setPinnedPostMinimized(false);
    }
    prevPostIdRef.current = id;
  }, [overlayPost, setPinnedPostMinimized]);

  // Drag-to-reposition state for each overlay. Each gets its own
  // localStorage key so the user's chosen position for ONE
  // overlay doesn't leak to another. Positions are LOCAL to each
  // viewer — every user can drag overlays around in their own
  // view without affecting what other viewers see. The overlay's
  // content + visibility is host-driven and broadcast to everyone
  // (see `overlay_max_response` etc.); only the on-screen XY is
  // user-local.
  const maxOverlayDrag = useDraggableOverlay("overlay-max-response-pos");
  const superChatOverlayDrag = useDraggableOverlay("overlay-super-chat-pos");
  // Each overlay variant (full vs minimized) gets ITS OWN drag
  // offset key so the user's position for each state is remembered
  // independently. Without this split, dragging the minimized pill
  // would also move the full overlay — and a refresh would always
  // re-apply the last drag offset regardless of which mode the
  // overlay actually came back in, causing the bubble to spawn
  // in the wrong visual location.
  const postFullDrag = useDraggableOverlay("overlay-post-full-pos");
  const postMinDrag = useDraggableOverlay("overlay-post-min-pos");
  const presaleFullDrag = useDraggableOverlay("overlay-presale-full-pos");
  const presaleMinDrag = useDraggableOverlay("overlay-presale-min-pos");
  // Reset minimization whenever the host swaps which launch is
  // overlaid (or clears it entirely). Without this, the chip
  // would stay minimized across distinct launches, which feels
  // sticky.
  //
  // CRITICAL: skip the initial mount via `prevPresaleIdRef`. Without
  // this guard the effect would fire on the first render (when prev
  // is undefined and id becomes the current value) and clobber the
  // persisted minimized state. Only flip after a real ID change.
  const prevPresaleIdRef = useRef<string | undefined>(undefined);
  useEffect(() => {
    const id = (overlayPresale as any)?.id as string | undefined;
    if (
      prevPresaleIdRef.current !== undefined &&
      id !== prevPresaleIdRef.current
    ) {
      setPresaleOverlayMinimized(false);
    }
    prevPresaleIdRef.current = id;
  }, [overlayPresale, setPresaleOverlayMinimized]);

  // Auto-close the drawer whenever a host elevates an item to the
  // video overlay. Without this, the user briefly sees BOTH the
  // expanded drawer (with the elevated item filtered out, leaving
  // a hole) AND the on-video overlay sitting on top of the
  // drawer chrome — feels stacked / messy. Collapsing the drawer
  // means the only visible representation of the overlaid item
  // is the on-video card.
  useEffect(() => {
    if (overlaySuperChat || overlayPost || overlayPresale) {
      setPinnedExpanded(false);
    }
  }, [overlaySuperChat, overlayPost, overlayPresale]);
  // Camera-vs-PFP toggle — local viewer preference. Lets the user
  // dismiss the live feed and see the host's avatar instead.
  const [showCamera, setShowCamera] = useState(true);
  // Technical-Analysis toolbar — toggled from the 3-dot menu's TA
  // item. When true, a vertical column of 4 buttons (Fibonacci,
  // Trend Line, Moving Average, RSI) renders on the left edge of
  // the video. Closed by default so the video stays clean.
  const [taPanelOpen, setTaPanelOpen] = useState(false);
  // Active drawing tools — multi-select. The toolbar lights every
  // active button; the candlestick overlay renders the matching
  // SVG drawing layer for each one.
  const [taActiveTools, setTaActiveTools] = useState<Set<TATool>>(
    () => new Set()
  );
  const toggleTaTool = (id: TATool) => {
    setTaActiveTools((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };
  // Selected chart timeframe — single-select, drives candle density on
  // both CandlestickChart and TADrawingLayer. Defaults to "5m" so the
  // chart renders something reasonable before the user touches the
  // timeframe row in the TA panel. State lives here (in VideoView)
  // because that's the same scope as taActiveTools / taPanelOpen and
  // both VideoTickerOverlay (the chart consumer) and TAToolsPanel
  // (the selector UI) sit inside this view.
  const [timeframe, setTimeframe] = useState<Timeframe>("5m");
  // Manual pill position — was previously coupled to `taPanelOpen`
  // (auto-jumped to top when TA opened). Now it's user-controlled
  // via the toggle arrow on the pill itself, so the user can pin it
  // to top or bottom independent of the TA panel state. Default
  // "bottom" matches the original look for users who never touch
  // the toggle.
  // Persisted to localStorage so the chart pill remembers the
  // user's chosen top/bottom anchor across refresh. Combined with
  // `topMinimized` (also persisted, inside VideoTickerOverlay)
  // this means a user who drags the pill to the top-right minimized
  // corner and refreshes gets back exactly that state — drag
  // offset + anchor mode together.
  const [pillPosition, setPillPosition] = usePersistedState<"top" | "bottom">(
    "chart-pill-position",
    "bottom"
  );
  const togglePillPosition = () =>
    setPillPosition((prev) => (prev === "top" ? "bottom" : "top"));

  // Auto-collapse coordination: when the chart pill (ticker) flips
  // to its top-full bubble state, force the OTHER top-band overlays
  // to their minimized corner pills so the chart pill owns the top
  // band cleanly. The presale minimizes to the top-right
  // (`top-11 right-3`); the pinned post minimizes to the top-left
  // (`top-11 left-3`) — opposite corners so they never share a
  // slot. Predictions (when they ship as a separate overlay) will
  // pile onto the right-side stack alongside presale.
  //
  // Note: we do NOT auto-restore them when the pill flips back to
  // bottom. The user can tap each minimized pill to expand it
  // again — auto-restore would feel jumpy if the user already
  // minimized one manually before flipping the pill back.
  useEffect(() => {
    if (pillPosition !== "top") return;
    if (overlayPresale) setPresaleOverlayMinimized(true);
    if (overlayPost) setPinnedPostMinimized(true);
  }, [
    pillPosition,
    overlayPresale,
    overlayPost,
    setPresaleOverlayMinimized,
    setPinnedPostMinimized,
  ]);

  // Reverse coordination: when the presale overlay EXPANDS to its
  // full mode at the top (`overlayPresale` set AND
  // `!presaleOverlayMinimized`), force the chart pill (ticker) to
  // its BOTTOM anchor so the two big bubbles don't fight for the
  // top band. The pill drops back to its bottom-3 position
  // automatically the moment the user re-pins or re-overlays a
  // presale in full mode.
  //
  // Symmetry with the auto-collapse above:
  //   • Ticker → top   → presale auto-minimizes (existing effect).
  //   • Presale → full → ticker auto-drops to bottom (this effect).
  // The two effects can't infinite-loop because each one only fires
  // on its own trigger and the resulting state change satisfies the
  // OTHER effect's guard (pillPosition !== "top" / presale not in
  // full mode), so they settle in a single render pass.
  //
  // Same applies if the pinned post is expanded — it owns the
  // top-band-banner slot, so the ticker should drop down for it
  // too. `anyTopBannerActive` (computed inline below) captures the
  // unified "something big is at top" condition.
  useEffect(() => {
    const presaleFull = !!overlayPresale && !presaleOverlayMinimized;
    const postFull = !!overlayPost && !pinnedPostMinimized;
    const superChatBanner = !!overlaySuperChat;
    if (
      (presaleFull || postFull || superChatBanner) &&
      pillPosition === "top"
    ) {
      setPillPosition("bottom");
    }
  }, [
    overlayPresale,
    presaleOverlayMinimized,
    overlayPost,
    pinnedPostMinimized,
    overlaySuperChat,
    pillPosition,
    setPillPosition,
  ]);
  // Live trades feed — toggled from the 3-dot menu's "Live Trades"
  // item. When true, VideoTickerOverlay renders LiveTradeFeed in the
  // top-right of the video (mirroring the TA panel on the left).
  // Default off so the chart frame stays clean for users who don't
  // want it.
  const [liveTradesOpen, setLiveTradesOpen] = useState(false);

  // Stage participants — the on-stage host + every co-host, in order.
  // Drives the dynamic Video-mode grid below: one panel per stage
  // member, capped at 4. Each panel resolves its own camera track
  // and falls back to the PFP when the track is missing or the
  // viewer toggled cameras off.
  const stageHosts: MobileHost[] = [
    ...(creator ? [creator] : []),
    ...coHosts,
  ].slice(0, 4);
  const stageCount = stageHosts.length;

  return (
    <div className="h-full flex flex-col">
      {/* ─── TITLE + collapsible pinned drawer ───
          Both hidden when full-screen mode is on so the video fills
          the whole surface. The Minimize button (rendered at the
          MobileLiveLayout level) is the way back out. */}
      {!isFullScreen && (
        <>
          <FixedTitleRow
            title={title}
            canEdit={isCurrentHost}
            onTitleChange={onTitleChange}
            isCreator={isCreator}
            isCurrentHost={isCurrentHost}
            isHost={isHost}
            viewMode="STAGE"
            endSpace={endSpace}
            busy={busy}
            muteAllSpeakers={muteAllSpeakers}
            unmuteAllSpeakers={unmuteAllSpeakers}
            pendingRequestsCount={pendingRequestsCount}
            onOpenRequests={onOpenRequests}
            streamId={streamId}
            readAloudEnabled={readAloudEnabled}
            toggleReadAloud={toggleReadAloud}
            superChatTickerEnabled={superChatTickerEnabled}
            toggleSuperChatTicker={toggleSuperChatTicker}
            onTapHostInfo={onTapHostInfo}
            isFullScreen={isFullScreen}
            onToggleFullScreen={onToggleFullScreen}
            isTAOpen={taPanelOpen}
            onToggleTA={() => setTaPanelOpen((v) => !v)}
            isLiveTradesOpen={liveTradesOpen}
            onToggleLiveTrades={() => setLiveTradesOpen((v) => !v)}
            onOpenTransferHost={onOpenTransferHost}
            onOpenHandOffLeave={onOpenHandOffLeave}
            setViewMode={setViewMode}
            coPilotEnabled={coPilotEnabled}
            onToggleCoPilot={onToggleCoPilot}
            onOpenMaxLoreEditor={onOpenMaxLoreEditor}
          />

          {/* ─── COLLAPSIBLE PINNED CONTENT ───
              Single chevron tab right below the title. Closed by default
              so the video gets the full body. The pinned content itself
              is rendered as an OVERLAY on top of the video below — see
              the absolute-positioned panel inside the video container.
              That way the video stays full-bleed at all times. */}
          <PinnedCollapse
            expanded={pinnedExpanded}
            onToggle={() => setPinnedExpanded((v) => !v)}
          />
        </>
      )}

      {/* ─── FULL-BLEED VIDEO — fills the rest of the body.
          Tapping anywhere on the surface fires one heart (TikTok
          spam pattern). The chip and the camera-toggle button stop
          propagation so they don't double-fire. The pinned content
          overlay slides down ON TOP of the video — never pushes it. */}
      <div className="relative flex-1 min-h-0 px-3 pb-2">
        <div
          onClick={tapHeart}
          className="relative w-full h-full rounded-2xl overflow-hidden bg-ink-900 border border-white/10 cursor-pointer select-none"
          style={{ boxShadow: "0 10px 28px rgba(0,0,0,0.55)" }}
          role="button"
          aria-label="Tap to send a heart"
        >
          {/* Super Chat Ticker — typewriter banner over the video.
              Lives inside the video container so it's anchored to
              the actual video frame, not the room chrome.
              Smart positioning:
                • If the in-video ticker pill is at the top
                  (`pillPosition === "top"` AND `overlayTicker` is
                  set), the pill is ~32px tall pinned at top: 0,
                  so the banner sits at top: 44 to clear it with
                  comfortable breathing room.
                • Otherwise the banner hugs the top of the video
                  with a small inset (top: 10).
              Layout / typography:
                • `left-3 right-3` keeps a comfortable horizontal
                  gutter inside the rounded-2xl video corners.
                • The bubble itself uses `break-words leading-snug`
                  so long messages WRAP across multiple lines —
                  no `whitespace-nowrap`, no `text-ellipsis`. The
                  whole message is readable before it fades.
                • The blinking caret is rendered inline with the
                  text (not as a flex sibling) so it sits next to
                  the trailing word even after the text wraps.
              Fade-out:
                • Phase-driven via the parent's tickerBanner state.
                  `opacity-100` during typing + lingering, then
                  `opacity-0` once phase flips to "fading".
                  Tailwind's `transition-opacity duration-300`
                  handles the smooth dissolve; the parent unmounts
                  the banner only after the matching CSS timer
                  completes.
              z-[36] keeps it above floating emojis (z-[35])
              and below the action bar's safety chrome. */}
          {tickerBanner && !isFullScreen && (() => {
            const hasTopPill =
              !!overlayTicker && pillPosition === "top";
            return (
              <div
                className={cn(
                  "pointer-events-none absolute left-3 right-3 z-[36] flex justify-center transition-opacity duration-300",
                  tickerBanner.phase === "fading"
                    ? "opacity-0"
                    : "opacity-100"
                )}
                style={{ top: hasTopPill ? 44 : 10 }}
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
                    {tickerBanner.full.slice(0, tickerBanner.visible)}
                    {tickerBanner.visible < tickerBanner.full.length && (
                      <span className="inline-block w-[2px] h-3 bg-green-300 animate-pulse align-middle ml-0.5" />
                    )}
                  </div>
                </div>
              </div>
            );
          })()}

          {/* Pump.Max presale overlay bubble — small launch card
              that floats over the video when a host taps "Overlay"
              on a presale card in the Pump.Max Feed drawer.
              Sized + chromed to match the Super Chat overlay
              (full width minus 12px gutter, min-h-[72px], px-3
              py-2.5, avatar size 42 with a colored border) so the
              two on-video overlays read as siblings:
                • Blue palette (vs Super Chat's green).
                • Avatar = creator PFP, ticker + name on the first
                  line, "Tap to contribute · NN%" on the second.
                • Slim progress bar at the bottom mirrors the
                  drawer chip's progress visualisation.
              Tapping the body re-opens PumpMaxActionModal. The X
              dismisses without affecting the drawer's pinned state.
              z-[37] sits above the typewriter ticker. */}
          {overlayPresale && !isFullScreen && !pinnedExpanded && (() => {
            const launch = overlayPresale as FakePumpMaxLaunch;
            const pct = Math.min(
              100,
              Math.round((launch.raisedSol / 60) * 100)
            );
            // Minimized variant — tiny pill in the top-right
            // corner with just the avatar + ticker + percent.
            // Tapping the pill restores the full bubble. The X
            // still dismisses the overlay entirely.
            if (presaleOverlayMinimized) {
              return (
                <div
                  // `top-11 right-3` (44px from top, 12px from
                  // right) — clears the chart overlay's close X
                  // button at `top-2 right-2` (a 28px square at
                  // top:8 right:8). Any minimized pill anchored
                  // higher would overlap the X. The fixed
                  // top-11 position works whether or not the
                  // chart overlay is currently active, so the
                  // presale pill doesn't shift when the user
                  // toggles the chart overlay on/off.
                  className="absolute z-[37] top-11 right-3 pointer-events-auto"
                  role="region"
                  aria-label="Presale overlay (minimized) — drag to reposition"
                  onClick={(e) => e.stopPropagation()}
                  // Drag-to-reposition the minimized pill, with its
                  // OWN offset key (`presaleMinDrag`) separate from
                  // the full overlay's offset. Each mode remembers
                  // its own position independently.
                  style={{
                    transform: `translate(${presaleMinDrag.offset.x}px, ${presaleMinDrag.offset.y}px)`,
                    touchAction: "none",
                    cursor: "grab",
                  }}
                  {...presaleMinDrag.pointerHandlers}
                >
                  <button
                    type="button"
                    onClick={(e) => {
                      // Skip the expand-from-minimized action if a
                      // drag just landed — the pointerup that
                      // ended the drag would otherwise fire a
                      // click on the pill and restore the full
                      // overlay unintentionally.
                      if (presaleMinDrag.wasJustDragged()) return;
                      e.stopPropagation();
                      setPresaleOverlayMinimized(false);
                    }}
                    aria-label={`Expand ${launch.ticker} presale overlay`}
                    title="Expand presale overlay"
                    className="relative inline-flex items-center gap-1.5 rounded-full border-2 border-blue-400/70 bg-black/75 pl-1 pr-2 py-1 transition active:scale-[0.97] touch-manipulation"
                    style={{
                      boxShadow:
                        "0 0 10px rgba(59, 130, 246, 0.30), 0 4px 14px rgba(0, 0, 0, 0.5)",
                    }}
                  >
                    <Avatar
                      src={launch.creator.avatarUrl ?? undefined}
                      alt={launch.creator.username}
                      size={22}
                      className="border border-blue-300 shrink-0"
                    />
                    <span className="text-[11px] font-extrabold text-white tabular-nums leading-none">
                      ${launch.ticker.toUpperCase()}
                    </span>
                    <span className="text-[10px] text-blue-300 tabular-nums leading-none">
                      {pct}%
                    </span>
                  </button>
                </div>
              );
            }
            // Full overlay — uses the EXACT same chrome as the
            // PinnedPresaleChipCard in the drawer so the two
            // surfaces read as the same component family:
            //   • rounded-2xl, border-2 border-blue-400/70,
            //     bg-black/75, p-3
            //   • Header strip: pin icon + "PINNED PRESALE · tap to
            //     contribute" in the same tracking + colors
            //   • Avatar size 42 with 2px blue-400/80 border
            //   • Ticker + name on the first line, raised SOL +
            //     percent on the second
            //   • Slim progress bar at the bottom (same gradient)
            // The only overlay-specific additions are the Minimize
            // and X dismiss buttons in the top-right corner. Right
            // padding (pr-16) on the text column reserves space
            // for both buttons so text doesn't collide.
            return (
              <div
                // Width reduced ~20% from the prior `left-3 right-3`
                // full-bleed: `inset-x-0 mx-auto w-[80%]` centers
                // the bubble horizontally and caps it at 80% of the
                // video width so the top-left + top-right corner
                // buttons (chart pill's TA-panel toggle on the
                // left, chart close X on the right) stay uncovered
                // even when the user hasn't dragged the overlay.
                // mx-auto works on an absolutely-positioned element
                // when both inset-x sides are set (left:0 right:0)
                // and an explicit width is given — the browser
                // centers the remaining space between the two sides.
                className="absolute z-[37] top-3 inset-x-0 mx-auto w-[80%] pointer-events-auto"
                role="region"
                aria-label="Presale overlay — drag to reposition"
                onClick={(e) => e.stopPropagation()}
                style={{
                  transform: `translate(${presaleFullDrag.offset.x}px, ${presaleFullDrag.offset.y}px)`,
                  touchAction: "none",
                  cursor: "grab",
                }}
                {...presaleFullDrag.pointerHandlers}
              >
                <button
                  type="button"
                  onClick={(e) => {
                    if (presaleFullDrag.wasJustDragged()) return;
                    e.stopPropagation();
                    onOpenPresaleModal?.(launch);
                  }}
                  aria-label={`Open ${launch.ticker} presale`}
                  className="
                    relative block w-full text-left rounded-2xl overflow-hidden
                    border-2 border-blue-400/70 hover:border-blue-300
                    bg-black/75
                    p-3
                    transition active:scale-[0.99] touch-manipulation
                  "
                  style={{
                    boxShadow:
                      "0 0 14px rgba(59, 130, 246, 0.30), 0 8px 22px rgba(0, 0, 0, 0.55)",
                  }}
                >
                  {/* Header strip — identical to drawer chip */}
                  <div className="flex items-center gap-1.5 text-[10px] mb-1.5 text-blue-300 uppercase tracking-widest font-bold pr-16">
                    <Pin size={10} className="text-blue-300" />
                    Pinned presale
                    <span className="text-ink-600">·</span>
                    <span className="text-ink-400 normal-case tracking-normal font-semibold">
                      tap to contribute
                    </span>
                  </div>
                  {/* Avatar + ticker/name + raised line — identical
                      to drawer chip. pr-9 on text column matches the
                      chip's right-edge breathing room (the chip
                      reserves 36px there for the 3-dot menu; the
                      overlay reserves the same width for the dual
                      Minimize / X corner buttons). */}
                  <div className="flex items-center gap-2.5">
                    <Avatar
                      src={launch.creator.avatarUrl ?? undefined}
                      alt={launch.creator.username}
                      size={42}
                      className="border-2 border-blue-400/80 shrink-0"
                    />
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-1.5 text-[12px] mb-0.5">
                        <span className="font-extrabold text-white truncate">
                          ${launch.ticker.toUpperCase()}
                        </span>
                        <span className="text-ink-500 truncate font-semibold">
                          {launch.name}
                        </span>
                      </div>
                      <div className="text-[11px] text-blue-200/90 leading-snug tabular-nums font-semibold">
                        {chipSolUsd != null
                          ? `$${Math.round(launch.raisedSol * chipSolUsd).toLocaleString()} / $${Math.round(60 * chipSolUsd).toLocaleString()}`
                          : "— / —"}
                        <span className="text-ink-500 font-normal mx-1.5">·</span>
                        <span className="text-blue-300">{pct}%</span>
                      </div>
                    </div>
                  </div>
                  {/* Slim progress bar — identical to drawer chip */}
                  <div className="mt-2 h-1 w-full rounded-full bg-blue-950/70 overflow-hidden">
                    <div
                      className="h-full bg-gradient-to-r from-blue-400 to-blue-300"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                  {/* Minimize button — overlay-specific. Sits left
                      of the X. */}
                  <span
                    role="button"
                    tabIndex={0}
                    onClick={(e) => {
                      e.stopPropagation();
                      e.preventDefault();
                      setPresaleOverlayMinimized(true);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.stopPropagation();
                        e.preventDefault();
                        setPresaleOverlayMinimized(true);
                      }
                    }}
                    aria-label="Minimize presale overlay"
                    title="Minimize"
                    className="absolute top-2 right-9 h-5 w-5 rounded-md inline-flex items-center justify-center bg-black/55 hover:bg-black/75 text-white transition cursor-pointer"
                  >
                    <Minimize2 size={11} />
                  </span>
                  {/* Dismiss X — overlay-specific. Same corner slot
                      the SuperChat overlay uses. */}
                  <span
                    role="button"
                    tabIndex={0}
                    onClick={(e) => {
                      e.stopPropagation();
                      e.preventDefault();
                      setOverlayPresale?.(null);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.stopPropagation();
                        e.preventDefault();
                        setOverlayPresale?.(null);
                      }
                    }}
                    aria-label="Hide presale overlay"
                    className="absolute top-2 right-2 h-5 w-5 rounded-md inline-flex items-center justify-center bg-black/55 hover:bg-black/75 text-white transition cursor-pointer"
                  >
                    <X size={11} />
                  </span>
                </button>
              </div>
            );
          })()}

          {/* Pinned prediction overlay — fed by the
              pinnedPredictionMarkets state at AudioSpaceLayout. We
              show ONLY the front-of-list market (most recent pin);
              the rest of the list is preserved so an eventual
              pinned-strip carousel can read it in order, mirroring
              how pinnedPresales / pinnedTickers work. The overlay
              owns its own drag offsets + minimize state through
              the shared useDraggableOverlay hook — same chrome
              family as the presale + post overlays above. Gated on
              !isFullScreen (full-screen video hides all overlays)
              and !pinnedExpanded (the legacy pinned-strip expansion
              UI takes priority when active). */}
          {pinnedPredictionMarkets &&
            pinnedPredictionMarkets[0] &&
            !isFullScreen &&
            !pinnedExpanded && (
              <PinnedPredictionOverlay
                market={pinnedPredictionMarkets[0]}
                onUnpin={(marketId) => {
                  // Drop just the unpinned market; if the user had
                  // multiple pinned, the next one in line becomes
                  // the visible overlay automatically.
                  setPinnedPredictionMarkets?.(
                    pinnedPredictionMarkets.filter(
                      (m) => m.id !== marketId
                    )
                  );
                }}
                // Tap-on-body handler reserved for the future
                // detail page navigation; v1 is intentionally a
                // no-op so the overlay stays purely visual until
                // the detail surface ships.
                onOpen={undefined}
              />
            )}

          {/* Pinned post video overlay — set by the host via the
              pinned-post 3-dot menu's "Overlay" action. Dimensions
              match PinnedPostCard's drawer rendering so the
              overlay reads as the same card lifted onto the
              video, not a squished left-column chip:
                • `left-3 right-3` — full video width minus 12px
                  gutter (was `max-w-[60%]` which made the card
                  hug the left edge).
                • `border-2 border-ink-500 bg-black p-3` — exact
                  drawer chrome.
                • Avatar size 42 (was 28), 2px ink-500 border —
                  matches the drawer card avatar treatment.
                • Header copy + display name + @handle + relative
                  timestamp — same shape as the drawer card.
                • `line-clamp-3` body, same text style.
              X dismiss button replaces the 3-dot menu in the
              corner. z-[37] sits above the typewriter ticker. */}
          {overlayPost && !isFullScreen && !pinnedExpanded && (() => {
            // Minimized variant — tiny pill in the top-LEFT corner
            // (mirrors the presale minimized pill on the right) so
            // post-pin + presale-pin never share a corner slot.
            // Tap to restore the full overlay; X dismisses. Uses
            // its OWN `postMinDrag` offset so minimized + full
            // positions persist independently.
            if (pinnedPostMinimized) {
              return (
                <div
                  className="absolute z-[37] top-11 left-3 pointer-events-auto"
                  role="region"
                  aria-label="Pinned post overlay (minimized) — drag to reposition"
                  onClick={(e) => e.stopPropagation()}
                  style={{
                    transform: `translate(${postMinDrag.offset.x}px, ${postMinDrag.offset.y}px)`,
                    touchAction: "none",
                    cursor: "grab",
                  }}
                  {...postMinDrag.pointerHandlers}
                >
                  <button
                    type="button"
                    onClick={(e) => {
                      if (postMinDrag.wasJustDragged()) return;
                      e.stopPropagation();
                      setPinnedPostMinimized(false);
                    }}
                    aria-label="Expand pinned post overlay"
                    title="Expand pinned post"
                    className="relative inline-flex items-center gap-1.5 rounded-full border-2 border-ink-500 bg-black/75 pl-1 pr-2 py-1 transition active:scale-[0.97] touch-manipulation"
                    style={{
                      boxShadow:
                        "0 0 10px rgba(255, 255, 255, 0.18), 0 4px 14px rgba(0, 0, 0, 0.5)",
                    }}
                  >
                    <Avatar
                      src={overlayPost.avatarUrl ?? undefined}
                      alt={overlayPost.username}
                      size={22}
                      className="border border-ink-400 shrink-0"
                    />
                    <span className="text-[11px] font-extrabold text-white leading-none whitespace-nowrap max-w-[80px] truncate">
                      @{overlayPost.username}
                    </span>
                    <Pin size={10} className="text-ink-300 shrink-0" />
                  </button>
                </div>
              );
            }
            // Full overlay — top-center banner. Includes a Minimize
            // affordance in the top-right corner of its card (left
            // of the X) so the user can manually collapse it the
            // same way the presale overlay can be collapsed.
            return (
              <div
                className="absolute z-[37] top-3 left-3 right-3 pointer-events-auto"
                role="region"
                aria-label="Pinned post overlay — drag to reposition"
                onClick={(e) => e.stopPropagation()}
                style={{
                  transform: `translate(${postFullDrag.offset.x}px, ${postFullDrag.offset.y}px)`,
                  touchAction: "none",
                  cursor: "grab",
                }}
                {...postFullDrag.pointerHandlers}
              >
                <div
                  className="relative rounded-2xl border-2 border-ink-500 bg-black p-3"
                  style={{
                    boxShadow:
                      "0 0 14px rgba(255, 255, 255, 0.18), 0 8px 22px rgba(0, 0, 0, 0.55)",
                  }}
                >
                  {/* Minimize button — collapses to the top-left
                      corner pill. Sits left of the X (right-9 vs
                      right-2) so the two corner controls don't
                      overlap. */}
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setPinnedPostMinimized(true);
                    }}
                    aria-label="Minimize overlay"
                    title="Minimize"
                    className="absolute top-2 right-9 h-7 w-7 rounded-full inline-flex items-center justify-center bg-black/75 backdrop-blur-md border border-white/25 text-white hover:bg-black/90 transition z-10"
                  >
                    <Minus size={14} />
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onClearOverlayPost?.();
                    }}
                    aria-label="Hide overlay"
                    className="absolute top-2 right-2 h-7 w-7 rounded-full inline-flex items-center justify-center bg-black/75 backdrop-blur-md border border-white/25 text-white hover:bg-black/90 transition z-10"
                  >
                    <X size={14} />
                  </button>
                  <div className="flex items-center gap-1.5 text-[10px] mb-1.5 text-ink-400 uppercase tracking-widest font-bold pr-16">
                    <Pin size={10} className="text-ink-400" />
                    Pinned post
                  </div>
                  <div className="flex items-start gap-2.5">
                    <Avatar
                      src={overlayPost.avatarUrl ?? undefined}
                      alt={overlayPost.username}
                      size={42}
                      className="border-2 border-ink-500 shrink-0"
                    />
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-1 text-[12px] mb-0.5">
                        <span className="font-bold text-white truncate">
                          {overlayPost.displayName ?? overlayPost.username}
                        </span>
                        <span className="text-ink-500 ml-0.5">
                          @{overlayPost.username}
                        </span>
                        <span className="text-ink-500">·</span>
                        <span className="text-ink-500">
                          {overlayPost.createdAtRel}
                        </span>
                      </div>
                      <div className="text-[13px] text-ink-100 leading-snug line-clamp-3 whitespace-pre-wrap">
                        {overlayPost.body}
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            );
          })()}

          {/* Super Chat bubble overlay — set by the host via the
              Super Chat 3-dot menu's "Overlay" action. Mounts the
              ENTIRE bubble (not just the text readout) on top of
              the video.
              Dimensions match SuperChatRow EXACTLY so the overlay
              keeps the bubble's drawer proportions instead of
              rendering as a squished narrow chip:
                • `left-3 right-3` — full video-container width
                  minus a 12px gutter (was `max-w-[60%]` which
                  squished the bubble at the right edge).
                • `min-h-[72px]`   — same height reservation as
                  the drawer bubble, so a one-line message and a
                  two-line message render at the same size here
                  too.
                • `px-3 py-2.5`    — same internal padding.
                • `gap-3`          — same flex gap between avatar
                  and text column.
                • `bg-green-500/40 + border-2 + green-400/70` —
                  identical chrome to the drawer.
                • Avatar `size={42}` — same as the drawer bubble
                  (was 36, which made the overlay read smaller).
                • Message `pr-7` — reserves the same right-edge
                  breathing room the drawer bubble uses for the
                  3-dot menu trigger; here the X dismiss button
                  occupies that exact zone, so the message text
                  never collides with it.
              The X button uses `top-2 right-2` like the drawer
              bubble's Σ glyph slot but with the dismiss icon
              instead. z-[37] sits above the typewriter ticker. */}
          {overlaySuperChat && !isFullScreen && !pinnedExpanded && (
            <div
              className="absolute z-[37] top-3 left-3 right-3 pointer-events-auto"
              role="region"
              aria-label="Super chat overlay — drag to reposition"
              onClick={(e) => e.stopPropagation()}
              // Drag-to-reposition. See the Max overlay below for
              // the pattern explanation.
              style={{
                transform: `translate(${superChatOverlayDrag.offset.x}px, ${superChatOverlayDrag.offset.y}px)`,
                touchAction: "none",
                cursor: "grab",
              }}
              {...superChatOverlayDrag.pointerHandlers}
            >
              <div
                className="relative rounded-2xl overflow-hidden border-2 border-green-400/70 bg-green-500/50 px-3 py-2.5 flex items-center gap-3 min-h-[72px]"
                style={{
                  boxShadow:
                    "0 0 14px rgba(74, 222, 128, 0.30), 0 8px 22px rgba(0, 0, 0, 0.55)",
                }}
              >
                <Avatar
                  src={overlaySuperChat.avatarUrl ?? undefined}
                  alt={overlaySuperChat.username}
                  size={42}
                  className="border-2 border-green-400 shrink-0"
                />
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-1 text-[12px] font-extrabold text-green-300 tabular-nums">
                    ${overlaySuperChat.amountUsd.toFixed(2)}
                    <span className="text-green-200/80 font-semibold ml-1.5">
                      · @{overlaySuperChat.username}
                    </span>
                  </div>
                  <div
                    className="text-[12px] text-green-100 leading-snug mt-0.5 line-clamp-2 pr-7"
                    style={{ minHeight: "2.5em" }}
                  >
                    {overlaySuperChat.message}
                  </div>
                </div>
                {/* Dismiss X — sits where the drawer bubble's Σ
                    glyph lives (top-2 right-2). Same 20×20 footprint
                    so the layout's reserved right-edge space stays
                    consistent across the two surfaces. */}
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onClearOverlaySuperChat?.();
                  }}
                  aria-label="Hide super chat overlay"
                  className="absolute top-2 right-2 h-5 w-5 rounded-md inline-flex items-center justify-center bg-black/55 hover:bg-black/75 text-white transition"
                >
                  <X size={11} />
                </button>
              </div>
            </div>
          )}

          {/* Max-AI response bubble overlay — set by the host via
              the pinned-max card's 3-dot menu's "Overlay on video"
              action. Renders as a SMALL CORNER PILL (not a
              full-width banner) so it stays out of the way of the
              video. Tap → opens the full Q&A thread in the
              PinnedMaxResponseExpandModal at the layout level.
              Host gets a separate tiny X to dismiss; viewers see
              the bubble but only the host can clear it.
              Anchored bottom-right so it doesn't fight for the
              top-right corner with the presale overlay's
              minimized pill or the close-X chrome. `pointer-events-
              auto` because the surrounding overlay container has
              `pointer-events-none` when no overlay is interactive. */}
          {overlayMaxResponse && !isFullScreen && !pinnedExpanded && (
            <div
              // Stacking rules, in priority order:
              //   1. When the clip-record indicator is active, lift
              //      the bubble an extra ~80px so it clears the
              //      red REC chip floating in the bottom band of
              //      the screen. Auto-reverts when recording ends —
              //      `transition-[bottom]` makes the shift glide.
              //   2. When the persistent Co-Pilot orb is showing,
              //      sit at `bottom-[124px]` to stack ABOVE it
              //      (clears the ~112px tall MAX-AI / orb / CO-
              //      PILOT cluster + an 8px gap).
              //   3. Otherwise sit at the canonical `bottom-3`
              //      eyeline alongside the other right-side
              //      corner overlays.
              className={cn(
                "absolute z-[37] right-3 pointer-events-auto transition-[bottom]",
                isClipRecording
                  ? coPilotEnabled
                    ? "bottom-[204px]"
                    : "bottom-[92px]"
                  : coPilotEnabled
                    ? "bottom-[124px]"
                    : "bottom-3"
              )}
              role="region"
              aria-label="Pinned Max AI response overlay — drag to reposition"
              onClick={(e) => e.stopPropagation()}
              // Drag-to-reposition. The wrapper carries the
              // pointer handlers + transform; the inner button
              // checks `wasJustDragged()` to skip its
              // tap-to-expand action when a drag just landed.
              // `touch-none` (touchAction: 'none') stops the
              // browser from interpreting the drag as page
              // scroll on mobile.
              style={{
                transform: `translate(${maxOverlayDrag.offset.x}px, ${maxOverlayDrag.offset.y}px)`,
                touchAction: "none",
                cursor: "grab",
              }}
              {...maxOverlayDrag.pointerHandlers}
            >
              <div className="relative inline-flex items-stretch">
                {/* Main bubble — tap to expand. Skip the expand
                    action if a drag just happened (the pointerup
                    that ended the drag would otherwise fire a
                    click on the bubble and pop the modal). */}
                <button
                  type="button"
                  onClick={(e) => {
                    if (maxOverlayDrag.wasJustDragged()) return;
                    e.stopPropagation();
                    onExpandMaxResponse?.(overlayMaxResponse);
                  }}
                  aria-label="Expand Max AI response"
                  title="Tap to expand"
                  // Outer bubble — square-with-rounded-corners
                  // (`rounded-xl`). `pr-7` reserves room for the
                  // dismiss X that now sits INSIDE the bubble's
                  // border (top-right corner) rather than
                  // overhanging outside. pl-1 unchanged.
                  className="relative inline-flex items-center gap-1.5 rounded-xl border-2 border-green-400 bg-black/85 backdrop-blur-md pl-1 pr-7 py-1 transition active:scale-[0.97] hover:bg-black/90 touch-manipulation"
                  style={{
                    boxShadow:
                      "0 0 12px rgba(74, 222, 128, 0.35), 0 6px 18px rgba(0, 0, 0, 0.55)",
                  }}
                >
                  {/* PFP orb tile — `rounded-lg` (square-with-
                      rounded-corners, matches the outer bubble's
                      `rounded-xl` shape language) + visible
                      `border border-green-400` ring so the orb
                      reads as its own bordered tile inside the
                      bubble rather than just a clipped canvas.
                      The 40px native MaxOrb is still oversampled
                      into the 26px display clip — same fidelity
                      fix used on the live-chat row's Max PFP. */}
                  <span
                    className="inline-flex items-center justify-center shrink-0 overflow-hidden rounded-lg border border-green-400"
                    aria-hidden
                    style={{ width: 26, height: 26 }}
                  >
                    <span
                      className="inline-flex items-center justify-center"
                      style={{
                        filter:
                          "brightness(1.25) saturate(2.4) contrast(1.25)",
                      }}
                    >
                      <MaxOrb size={40} glow breathing />
                    </span>
                  </span>
                  <span className="text-[11px] uppercase tracking-widest font-extrabold leading-none whitespace-nowrap">
                    <span className="text-white">Max</span>
                    <span className="text-white/40"> </span>
                    <span
                      className="text-green-300"
                      style={{
                        textShadow:
                          "0 0 4px rgba(74, 222, 128, 0.6), 0 0 8px rgba(74, 222, 128, 0.3)",
                      }}
                    >
                      AI
                    </span>
                  </span>
                </button>
                {/* Dismiss X — small, host-only, anchored to the
                    bubble's top-right corner so it doesn't enlarge
                    the bubble's footprint. Stops propagation so
                    tapping X doesn't fire the expand action under
                    it. */}
                {setOverlayMaxResponse && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setOverlayMaxResponse(null);
                    }}
                    aria-label="Hide Max AI overlay"
                    // INSIDE the bubble's border (top-1 right-1)
                    // — was `-top-1.5 -right-1.5` (overhanging
                    // outside), which read as a floating sticker.
                    // Now sits cleanly inside the bubble's
                    // `pr-7` padding zone. Square-with-rounded-
                    // corners (`rounded-md`) in the same shape
                    // family as the bubble + PFP.
                    className="absolute top-1 right-1 h-4 w-4 rounded-md inline-flex items-center justify-center bg-black/60 border border-green-400/40 text-white/80 hover:text-white hover:bg-black/80 transition"
                  >
                    <X size={9} />
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Max AI Co-Pilot presence orb — persistent corner badge
              while the room has Co-Pilot enabled. Replaces the
              audio-mode <MaxCoHostTile /> presence signal for the
              video pane (viewers in STAGE don't see the speaker
              grid, so this is the only surface that reveals "Max is
              in the room"). Pulses + brightens its halo when Max's
              LiveKit participant is the active speaker.
              Visible to ALL viewers (host / co-host / retail) — Max
              is part of the room identity, not a host-only tool.
              ── Position ──
              Anchored BOTTOM-RIGHT so the orb sits in the natural
              "PFP corner" over the video (away from the right-side
              top stack: chart pill minimized + presale minimized).
              When the host has overlaid a pinned Max response
              (`overlayMaxResponse`), that bubble ALSO lives at
              bottom-3 right-3 — so we shift the persistent orb up
              (~88px clear, matching the pinned bubble height + a
              small gap) to stack the two Max surfaces vertically
              without overlap. The pinned bubble is the more
              transient surface so it keeps the literal corner.
              z-[36] sits just below the other overlay-stack items
              at z-[37] so a temporary pinned-post banner can layer
              over it without an extra dismiss step.
              ── Visibility gates ──
              Hidden in full-screen mode (the video goes edge-to-
              edge there). ALSO hidden ONLY for the local user
              while their presale + predictions drawer is open —
              that drawer is per-user React state in
              MobileLiveLayout (never broadcast), so
              `presalePanelOpen` is true only on the client whose
              drawer is up. Every other viewer keeps seeing the
              orb. Closes the moment the drawer closes. */}
          {coPilotEnabled && !isFullScreen && !presalePanelOpen && (
            <div
              // `right-[27px]` (12px standard + 15px inset) nudges
              // the cluster a touch left of the canonical right
              // gutter so the bigger orb + label sandwich doesn't
              // hug the literal video edge. `bottom-3` keeps the
              // canonical bottom eyeline aligned with the host chip
              // + ticker overlays on the opposite side. When a
              // pinned Max response is also shown, IT shifts up to
              // stack ABOVE this anchor (see overlayMaxResponse
              // wrapper below) — the persistent identity card
              // keeps the literal corner.
              className="absolute z-[36] right-[27px] bottom-3 pointer-events-auto"
              onClick={(e) => e.stopPropagation()}
            >
              <MaxCopilotVideoOverlay
                talking={maxIsSpeaking}
                onTap={onOpenMaxCoPilotChat}
              />
            </div>
          )}

          {/* Pinned content overlay — slides down from above the
              video container's top edge. NO backdrop chrome at
              all: each card carries its own visual contrast.
              ── Corner-fix notes (this was the root cause of the
              persistent "jagged corners" complaint) ──
              The video container is `rounded-2xl overflow-hidden`
              (16px corner radius). When this drawer wrapper sat
              at `top-0` with no padding, the bubbles inside
              landed within the parent's 16px corner clip zone.
              Their OWN rounded corners + their outer box-shadows
              then sub-pixel-mismatched against the parent's
              rounded clip — and the outer halo got asymmetrically
              cropped by the parent's curve, producing visible
              jagged artifacts at the bubbles' top corners.
              The fix:
                • `pt-4` (16px) — pushes the first bubble below
                  the parent's corner zone so its top corners
                  render in a region that's NOT being clipped by
                  the parent's rounded curve.
                • `isolate` (CSS `isolation: isolate`) — creates a
                  new stacking context. Without it, the wrapper's
                  GPU compositing layer can render at sub-pixel
                  offsets from its parent, which is what causes
                  the corner aliasing in the first place. Isolate
                  pins the wrapper to the integer pixel grid.
                • `transform-gpu` (CSS `transform: translateZ(0)`)
                  — promotes to its own layer and stabilises
                  sub-pixel rendering on the slide transition.
              `pointer-events-none` when collapsed lets taps pass
              through to the heart-spam handler; `auto` when
              expanded so taps land on the overlay. stopPropagation
              prevents an expanded overlay tap from also firing a
              heart on the video below. */}
          <div
            onClick={(e) => e.stopPropagation()}
            className={cn(
              "absolute top-0 left-0 right-0 z-10 pt-4 isolate transform-gpu",
              "transition-transform duration-300 ease-out",
              pinnedExpanded
                ? "translate-y-0 pointer-events-auto"
                : "-translate-y-full pointer-events-none"
            )}
          >
            {/* Side gutters — the video container is already inset
                inside `px-3 pb-2` of its parent (12px on each side),
                so the drawer overlay only needs a small extra
                gutter to keep card borders + the top-right Σ glyph
                clear of the rounded corners. `px-4` was too tight
                on the right because it stacked on top of the
                parent's padding AND the pinned components' own
                inner padding (`px-3` inside PinnedSuperChats), so
                the cards ended up narrow and their right edge sat
                hard against the overlay's clipping radius.
                `px-2` (8px) is the sweet spot — small extra gutter
                without stacking padding so much that the card
                contents get squeezed. Audio mode stays untouched
                (its pinned strip lives in its own padded region). */}
            <div className="px-2">
              <PinnedSuperChats
                items={spoof?.pinnedSuperChats}
                onTapItem={onTapPinnedSuperChat}
                isHost={isHost}
                // VideoView is the STAGE render path; hardcoding
                // matches what the menu's "Overlay on Video" item
                // gates on (it's STAGE / TRADE only).
                viewMode="STAGE"
                topPinnedSuperChatId={
                  pinnedSuperChatActions?.topPinnedSuperChatId ?? null
                }
                onTogglePinTop={pinnedSuperChatActions?.onTogglePinTop}
                onUnpin={pinnedSuperChatActions?.onUnpin}
                onOverlayOnVideo={
                  pinnedSuperChatActions?.onOverlayOnVideo
                }
                onReport={pinnedSuperChatActions?.onReport}
                onTextReadout={
                  pinnedSuperChatActions?.onTextReadout
                }
              />
              <PinnedPosts
                posts={spoof?.pinnedPosts}
                tickers={pinnedTickers}
                pinnedTickerAddresses={pinnedTickerAddresses}
                // Pinned Max-AI responses + the expand handler that
                // pops the Q&A thread modal at the layout level.
                // Overlay handler is host-only AND only on the
                // video path (no video surface in AUDIO mode).
                maxResponses={pinnedMaxResponses}
                onExpandMaxResponse={onExpandMaxResponse}
                onOverlayMaxResponse={
                  isHost && setOverlayMaxResponse
                    ? (r) => setOverlayMaxResponse(r)
                    : undefined
                }
                onUnpin={isHost ? handleUnpinPost : undefined}
                onOverlay={isHost ? onSelectOverlayPost : undefined}
                onTickerTap={onTickerTap}
                // Pinned Pump.Max presales render INLINE in the
                // same carousel as posts/tickers. Tapping any
                // chip opens the contribute modal at the live-
                // room root. Host menu surfaces Overlay (elevates
                // to on-video bubble) and Unpin (removes from
                // drawer).
                presales={pinnedPresales}
                onOpenPresale={(launch) => onOpenPresaleModal?.(launch)}
                onUnpinPresale={
                  isHost && setPinnedPresales
                    ? (launch) =>
                        setPinnedPresales!(
                          (pinnedPresales ?? []).filter(
                            (p) => p && (p as any).id !== launch.id
                          )
                        )
                    : undefined
                }
                onOverlayPresale={
                  isHost && setOverlayPresale
                    ? (launch) => setOverlayPresale!(launch)
                    : undefined
                }
                // Drives the bulletproof scroll reset inside
                // PinnedPosts — every transition false → true
                // (drawer opens) snaps the carousel back to the
                // newest pinned chip on the left.
                drawerOpen={pinnedExpanded}
              />
            </div>
            {/* Bottom pill handle — clear visual area to tap and
                dismiss the overlay. Pairs with the SHOW PINNED
                button in the top bar above, which also toggles
                closed when tapped a second time. stopPropagation
                so the tap doesn't fire a heart on the video below. */}
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setPinnedExpanded(false);
              }}
              aria-label="Hide pinned content"
              title="Hide pinned"
              className="w-full flex items-center justify-center py-2.5 hover:bg-white/[0.04] active:bg-white/[0.08] transition"
            >
              <span className="block h-1 w-12 rounded-full bg-ink-500" />
            </button>
          </div>
          {/* ─── Dynamic video panel grid ─────────────────────────
              Renders one panel per on-stage participant (creator +
              co-hosts), with the layout shape adjusting to the
              count:
                • 1 → full-bleed single panel
                • 2 → two equal rows stacked vertically
                • 3 → one large hero on top, two equal panels on
                      the bottom row
                • 4 → 2×2 equal grid
              Each panel resolves its own camera track and falls
              back to the PFP fallback when no track is published or
              the viewer toggled cameras off. The outer container
              still owns the heart-spam click handler — taps anywhere
              on the video surface fire one heart, which is why
              every panel is `pointer-events-none` underneath the
              identity chip. */}
          {stageCount === 0 ? (
            <div className="absolute inset-0 flex items-center justify-center text-ink-400 text-sm pointer-events-none">
              Waiting for the host's camera…
            </div>
          ) : (
            <div
              className={cn(
                "absolute inset-0 grid",
                // Tight 2px gutter between panels so the panel
                // boundaries read as separate frames without
                // dominating the visual.
                stageCount > 1 && "gap-0.5"
              )}
              style={
                stageCount === 1
                  ? undefined
                  : stageCount === 2
                    ? { gridTemplateRows: "1fr 1fr" }
                    : stageCount === 3
                      ? {
                          // 3-panel layout: host gets the entire
                          // LEFT half (full height); the two co-hosts
                          // share the RIGHT half stacked equally.
                          // Two columns + two rows lets the host
                          // tile span both rows while each co-host
                          // takes one row of the right column.
                          gridTemplateRows: "1fr 1fr",
                          gridTemplateColumns: "1fr 1fr",
                        }
                      : {
                          gridTemplateRows: "1fr 1fr",
                          gridTemplateColumns: "1fr 1fr",
                        }
              }
            >
              {stageHosts.map((h, i) => (
                <div
                  key={h.userId}
                  className="relative overflow-hidden"
                  // 3-panel layout: the host (i === 0) spans BOTH
                  // rows of the left column so they fill the left
                  // half edge-to-edge; the other two co-hosts each
                  // take one row of the right column. CSS grid auto-
                  // placement handles the cohosts — they flow into
                  // the next available cells (col 2 row 1, col 2 row 2)
                  // after the host's explicit placement.
                  style={
                    stageCount === 3 && i === 0
                      ? { gridColumn: "1", gridRow: "1 / span 2" }
                      : undefined
                  }
                >
                  <VideoStageTile
                    host={h}
                    cameraTrack={
                      cameraTrackByIdentity.get(h.username) ?? null
                    }
                    showCamera={showCamera}
                    isFullScreen={!!isFullScreen}
                    // Single-tile layout uses the original larger
                    // identity chip for legibility. Multi-tile
                    // grids shrink the chip so it doesn't dominate
                    // the smaller panels.
                    chipSize={stageCount === 1 ? "lg" : "sm"}
                  />
                </div>
              ))}
            </div>
          )}

          {/* Camera/PFP toggle — TOP-LEFT, just inside the video
              container's top-left corner so the bottom-anchored
              ticker overlay can't cover it. The button sits at
              z-30, ABOVE the pinned drawer overlay (z-10), so when
              the drawer expands we hide it: otherwise it lands
              right on top of the leftmost pinned super-chat / post
              / ticker card and looks like the cards are getting
              clipped. The drawer hides the video anyway, so the
              user has nothing to toggle while reading pinned
              content; restoring the button when the drawer
              collapses brings the control back. stopPropagation
              prevents the tap from also firing a heart. */}
          {!pinnedExpanded && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                if (isHost && toggleCam) {
                  // Host: actually PUBLISH / unpublish the camera track (the real
                  // LiveKit toggle), not just flip local tile visibility. This is
                  // the same handler the "turn on camera" promotion prompt uses.
                  void toggleCam();
                } else {
                  // Non-host viewer: local "show camera tile vs PFP" preference.
                  setShowCamera((v) => !v);
                }
              }}
              aria-label={
                isHost
                  ? camOn
                    ? "Turn camera off"
                    : "Turn camera on"
                  : showCamera
                    ? "Hide camera (show profile)"
                    : "Show camera"
              }
              title={
                isHost
                  ? camOn
                    ? "Turn camera off"
                    : "Turn camera on"
                  : showCamera
                    ? "Hide camera"
                    : "Show camera"
              }
              className="
                absolute top-3 left-3 z-30 h-10 w-10 rounded-full
                bg-black/70 backdrop-blur border border-white/30 text-white
                inline-flex items-center justify-center
                hover:bg-black/85 transition
              "
              style={{ boxShadow: "0 4px 14px rgba(0,0,0,0.5)" }}
            >
              {(isHost ? camOn : showCamera) ? (
                <Camera size={16} />
              ) : (
                <CameraOff size={16} />
              )}
            </button>
          )}

          {/* Translucent ticker chart overlay — Video / STAGE mode
              only, set by speakers/co-hosts/hosts via the chat
              drawer's Overlay button. Anchored to the BOTTOM-LEFT
              of the video container so it sits over the chest /
              shoulder area rather than the speaker's face. The
              identity chip below the chart still reads cleanly
              (chart stops above it). The setter passed in lets any
              speaker tap the ✕ to dismiss it.
              Hidden in full-screen — full-screen is pure video, the
              chart returns automatically when the user minimizes
              back to the normal modal. */}
          {overlayTicker && !isFullScreen && (
            <VideoTickerOverlay
              token={overlayTicker}
              onClose={() => setOverlayTicker?.(null)}
              // Tap on the info pill opens the same Ticker drawer
              // a pinned-ticker tap does — focused on the overlay's
              // current token. Heart taps continue to fire ONLY on
              // the video background, not on the pill.
              onOpenTicker={(t) => onTickerTap(t)}
              // Active TA tools render as drawing layers (Fib lines,
              // trend line, MA curve, RSI sub-pane) on top of the
              // candlestick chart whenever the user toggles them
              // from the toolbar.
              taActiveTools={taActiveTools}
              timeframe={timeframe}
              pillPosition={pillPosition}
              onTogglePillPosition={togglePillPosition}
              liveTradesOpen={liveTradesOpen}
              // Stack-awareness — tell the chart pill what
              // else is sharing top space so it can nudge its
              // anchor to avoid overlap. presaleAtTop covers
              // presale (full + minimized variants);
              // presaleMinimized distinguishes the two so the
              // chart pill knows the corner-pill case shouldn't
              // shove it down. anyTopBannerActive bundles every
              // full-width top-band overlay (super chat, post,
              // full presale) so the chart pill drops by 92px
              // for ANY of them — keeps the logic future-proof
              // when new top-banner overlay types are added.
              presaleAtTop={!!overlayPresale && !pinnedExpanded}
              presaleMinimized={presaleOverlayMinimized}
              anyTopBannerActive={
                !pinnedExpanded &&
                (!!overlaySuperChat ||
                  (!!overlayPost && !pinnedPostMinimized) ||
                  (!!overlayPresale && !presaleOverlayMinimized))
              }
            />
          )}

          {/* TA (Technical Analysis) panel — left edge of the video.
              Toggled from the 3-dot menu. Two horizontal rows: a
              timeframe selector on top (1m / 5m / 15m / 4h) followed
              by the existing tool toggles (Fibonacci retracement
              levels, trend line, moving-average curve, MACD, RSI).
              Hidden in full-screen mode (which is pure-video only). */}
          {taPanelOpen && !isFullScreen && (
            <TAToolsPanel
              active={taActiveTools}
              onToggle={toggleTaTool}
              timeframe={timeframe}
              onTimeframeChange={setTimeframe}
            />
          )}
        </div>
      </div>

    </div>
  );
}

/* ── Single video panel — used by the dynamic 1–4 grid in VideoView.
   Renders the host's camera track when published, falls back to the
   PFP overlay when missing or when the viewer toggled cameras off.
   Each tile carries its own identity chip in the bottom-left so
   every speaker is labelled inside their own panel.
   `pointer-events-none` on every visual layer lets the parent
   container's tap-to-heart handler still catch clicks anywhere on
   the video surface — only the chip stays below the taps. */
function VideoStageTile({
  host,
  cameraTrack,
  showCamera,
  isFullScreen,
  chipSize,
}: {
  host: MobileHost;
  /** Resolved LiveKit track ref for this host. null when the host
   *  hasn't published a camera. */
  cameraTrack: any | null;
  /** Viewer-level "show cameras" toggle. When off, every tile shows
   *  the PFP regardless of whether a track is available. */
  showCamera: boolean;
  /** Drives the PFP fallback's two-layer treatment in fullscreen
   *  (blurred backdrop + crisp object-contain foreground) so a
   *  small persona avatar doesn't get stretched into a soup of
   *  pixels at viewport-fill size. */
  isFullScreen: boolean;
  /** "lg" for the single-panel layout (room is the full surface);
   *  "sm" for multi-panel grids where the chip needs to scale down
   *  so it doesn't dominate the smaller tiles. */
  chipSize: "lg" | "sm";
}) {
  const showLiveFeed = showCamera && !!cameraTrack;
  const isLg = chipSize === "lg";
  return (
    <div className="relative w-full h-full overflow-hidden bg-ink-900">
      {showLiveFeed ? (
        <VideoTrack
          trackRef={cameraTrack}
          className="absolute inset-0 w-full h-full object-cover pointer-events-none"
        />
      ) : host.avatarUrl ? (
        // Same PFP fallback story as before — single object-cover
        // for normal modal mode, blurred-backdrop + crisp contain
        // pair for fullscreen so big surface sizes don't pixelate.
        isFullScreen ? (
          <>
            <Image
              src={host.avatarUrl}
              alt=""
              fill
              sizes="100vw"
              aria-hidden
              className="object-cover pointer-events-none scale-110"
              style={{ filter: "blur(32px) brightness(0.5)" }}
            />
            <Image
              src={host.avatarUrl}
              alt={host.username}
              fill
              sizes="(max-width: 520px) 100vw, 520px"
              priority
              className="object-contain pointer-events-none drop-shadow-2xl"
            />
          </>
        ) : (
          <Image
            src={host.avatarUrl}
            alt={host.username}
            fill
            sizes="100vw"
            className="object-cover opacity-95 pointer-events-none"
          />
        )
      ) : (
        <div className="absolute inset-0 flex items-center justify-center text-ink-400 text-xs pointer-events-none">
          Waiting for camera…
        </div>
      )}

      {/* Identity chip — bottom-left of THIS tile (not the whole
          video surface) so multi-panel layouts label each speaker
          inside their own frame. Sizes scale down for multi-panel
          grids; single-panel keeps the larger original chip. */}
      <div
        className={cn(
          "absolute bg-black/75 backdrop-blur rounded-lg pointer-events-none z-20",
          isLg ? "bottom-3 left-3 px-3 py-1.5" : "bottom-2 left-2 px-2 py-1"
        )}
      >
        <div className="flex items-center gap-1.5">
          <span
            className={cn(
              "font-extrabold text-white tracking-tight",
              isLg ? "text-[14px]" : "text-[11px]"
            )}
          >
            @{truncateHandle(host.username)}
          </span>
          {host.badges && host.badges.length > 0 && (
            <span className="inline-flex items-center">
              <BadgeRow
                badges={host.badges}
                size={isLg ? 16 : 11}
                max={2}
              />
            </span>
          )}
        </div>
        <div
          className={cn(
            "uppercase tracking-wider font-extrabold leading-tight mt-0.5",
            // Host / Co-host roles get the same "matrix" stencil
            // green as the audio-grid tile labels so the green
            // language reads consistently across both modes.
            "text-green-400",
            isLg ? "text-[11px]" : "text-[9px]"
          )}
          style={{
            textShadow:
              "0 0 4px rgba(74, 222, 128, 0.7), 0 0 8px rgba(74, 222, 128, 0.35)",
          }}
        >
          {host.isCreator ? "Host" : "Co-host"}
        </div>
      </div>
    </div>
  );
}

/** TA tool identifiers — drives both the toolbar button highlight
 *  and the SVG drawing layer rendered on top of the candlestick
 *  overlay chart. Multiple can be active at once (toggle each
 *  independently from the toolbar). */
export type TATool = "fib" | "trend" | "ma" | "macd" | "rsi";

/* Selectable chart timeframe — drives the candle count (visual
   density) on CandlestickChart + TADrawingLayer. Defaults to "5m"
   inside VideoView and is changed via the timeframe row at the top
   of the TA panel. The values themselves are display labels only;
   real implementation would map each to a candle interval + lookback
   window (e.g. "1m" → 1-minute bars over the last 80 minutes). */
export type Timeframe = "1m" | "5m" | "15m" | "4h";

/** Map from Timeframe → candle count rendered on the chart. The
 *  spread is intentionally dramatic (10×) so the visual density
 *  differs at a glance — 1m shows a tightly-packed wall of thin
 *  candles, 4h shows a sparse handful of fat ones. Used by both
 *  CandlestickChart and the TA drawing layer so their geometry stays
 *  in lockstep. */
export const TIMEFRAME_CANDLE_COUNT: Record<Timeframe, number> = {
  "1m": 120,
  "5m": 60,
  "15m": 28,
  "4h": 12,
};

/* ── TA tools panel ──────────────────────────────────────────────────
   Compact single-column panel pinned to the upper-left edge of the
   video. Layout, top → bottom:
     1. Timeframe control (one row) — single chip showing the active
        timeframe (1m / 5m / 15m / 4h) with two stacked chevron
        arrows beside it that cycle forward / backward through the
        list (wraps at either end). Tapping the chip itself also
        advances forward, giving one-handed users a single-thumb
        cycle path.
     2. Hairline divider.
     3. TA tools — 5 round buttons (Fibonacci, Trend Line, MA, MACD,
        RSI). Multi-select; each lit button enables one drawing
        layer.
   The whole panel sits inside a translucent dark frame
   (rounded-xl bg-black/55 backdrop-blur-md border) so it reads as
   one coherent floating control rather than loose buttons.
   pointer-events-auto so taps don't bubble to the heart-spam
   handler underneath the video. */
// Exported so the live-room v2 ContentSlot chart reuses this exact tools
// palette (drawing tools + timeframe) verbatim — no re-implementation.
export function TAToolsPanel({
  active,
  onToggle,
  timeframe,
  onTimeframeChange,
}: {
  active: Set<TATool>;
  onToggle: (id: TATool) => void;
  timeframe: Timeframe;
  onTimeframeChange: (next: Timeframe) => void;
}) {
  const tools: { id: TATool; label: string; full: string }[] = [
    { id: "fib", label: "F", full: "Fibonacci" },
    { id: "trend", label: "↗", full: "Trend Line" },
    { id: "ma", label: "MA", full: "Moving Average" },
    { id: "macd", label: "MAC", full: "MACD" },
    { id: "rsi", label: "RSI", full: "RSI" },
  ];
  const TIMEFRAMES: Timeframe[] = ["1m", "5m", "15m", "4h"];
  // Single-direction cycle: 1m → 5m → 15m → 4h → 1m. Wraps so the
  // user can keep tapping forever without hitting a dead end.
  const currentIdx = TIMEFRAMES.indexOf(timeframe);
  const cycleNext = () => {
    const idx = (currentIdx + 1) % TIMEFRAMES.length;
    onTimeframeChange(TIMEFRAMES[idx]);
  };

  return (
    <div
      className="absolute left-2 top-16 z-30 flex flex-col gap-1.5 pointer-events-auto rounded-xl bg-black/55 backdrop-blur-md border border-white/15 px-1 py-1.5"
      onClick={(e) => e.stopPropagation()}
      aria-label="Technical analysis tools"
    >
      {/* Compact timeframe control — single button with the active
          timeframe label on the left and a small ChevronRight on the
          right. The whole button is the cycle target: tap anywhere
          to advance 1m → 5m → 15m → 4h → 1m (wraps). Single-direction
          cycling keeps the affordance dead-simple — one tap, one
          step forward, no UI for going backward. The button uses the
          low-opacity yellow/gold active styling shared with the TA
          tool toggles below — quieter than the previous solid green
          so the panel reads as an ambient indicator instead of a
          loud HUD. */}
      <button
        type="button"
        onClick={cycleNext}
        title={`Timeframe: ${timeframe} (tap to cycle)`}
        aria-label={`Current timeframe ${timeframe}, tap to cycle`}
        className="h-[19px] inline-flex items-center justify-between gap-0.5 pl-1 pr-0.5 rounded-md text-[10px] font-extrabold tracking-tight transition focus:outline-none focus-visible:ring-2 focus-visible:ring-yellow-400/40 border bg-yellow-400/20 border-yellow-400/50 text-yellow-400 shadow-[0_0_6px_rgba(250,204,21,0.30)]"
      >
        <span>{timeframe}</span>
        <ChevronRight size={10} className="opacity-80" />
      </button>

      {/* Hairline divider between the two sections. */}
      <div className="h-px w-full bg-white/15" aria-hidden />

      {/* TA tools — multi-select column. Active buttons use the same
          yellow/gold low-opacity treatment as the timeframe button
          above. NOTE: this only changes the BUTTON chrome — the
          actual chart drawings rendered by TADrawingLayer (Fib lines,
          MA, MACD, RSI) use their own distinct neon palette
          (`TOOL_COLORS` map: fib=purple, trend=cyan, ma=yellow,
          macd=orange, rsi=neon-green) since that's about chart
          legibility across multiple stacked indicators, not button
          state. */}
      <div
        className="flex flex-col gap-2"
        role="group"
        aria-label="Drawing tools"
      >
        {tools.map((t) => {
          const isActive = active.has(t.id);
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => onToggle(t.id)}
              aria-label={t.full}
              aria-pressed={isActive}
              title={t.full}
              className={cn(
                "h-7 w-7 shrink-0 rounded-full border backdrop-blur-md inline-flex items-center justify-center text-[10px] font-extrabold tracking-tight transition focus:outline-none focus-visible:ring-2 focus-visible:ring-yellow-400/40 self-start",
                isActive
                  ? "bg-yellow-400/20 border-yellow-400/50 text-yellow-400 shadow-[0_0_8px_rgba(250,204,21,0.40)]"
                  : "bg-black/55 border-white/15 text-white hover:bg-black/70"
              )}
            >
              {t.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/* ── Live trade feed ─────────────────────────────────────────────────
 * Compact recent-trades column that sits in the bottom-left of the
 * video, DIRECTLY above the @handle / Host chip (`bottom-3 left-3`,
 * ~140-160px wide). Trades are entirely fake:
 *   - Initial 6 rows seeded deterministically from the token address
 *     (FNV-1a → seeded PRNG, same pattern used elsewhere in this
 *     file) so each token has a stable starting feed.
 *   - A jittered setTimeout drips in new randomized trades every
 *     ~2-3.5 seconds so the feed feels alive without any real data
 *     source.
 * Each row: `@user` on the left (white/65, truncated to ~55%),
 * `±X.XX SOL` on the right (neon green for buys, neon red for sells,
 * with a textShadow glow). Newest trade is at the top with full
 * opacity; older rows fade linearly as they slide down the stack;
 * the bottom row drops off when the 6-row cap is hit.
 * `pointer-events-none` — passive readout, taps fall through to the
 * video's heart-spam handler. */
type LiveTrade = {
  id: string;
  kind: "buy" | "sell";
  amount: number;
};

const TRADE_FEED_CAP = 8;

function LiveTradeFeed({ token }: { token: FakePumpFunToken }) {
  // USD-first: figures stated at the live rate; withheld when down.
  const { price: tapeSolUsd } = useSolUsd();
  // Every row here is invented (see above), so the tape runs only with the
  // viewer's demo switch on; off, it starts and stays empty and says so.
  const demo = useDemoMode();
  const [trades, setTrades] = useState<LiveTrade[]>(() =>
    demo ? seedTrades(token.address, TRADE_FEED_CAP) : []
  );

  // Drag-to-reposition. Same hook + behavior the other video-side
  // overlays use (max corner bubble, pinned-post overlay, presale
  // overlay, etc.) — tap-vs-drag threshold guards small taps from
  // accidental drags, deferred pointer capture so inner taps don't
  // get stolen. In-memory only; resets to the anchored top-16 right-3
  // position on every remount (e.g., flipping the trade panel off
  // and back on).
  const tradeFeedDrag = useDraggableOverlay("overlay-live-trades-pos");

  // Reset feed whenever the overlaid token changes — different seed
  // produces a different deterministic initial state so each token
  // has its own "history" instead of bleeding the previous one.
  useEffect(() => {
    setTrades(demo ? seedTrades(token.address, TRADE_FEED_CAP) : []);
  }, [token.address, demo]);

  // Drip in new fake trades on a slightly jittered interval so the
  // feed never reads as a perfect metronome. Implemented as a
  // recursive setTimeout (not setInterval) so each tick chooses its
  // own next delay. Demo switch on only.
  useEffect(() => {
    if (!demo) return;
    let timer = 0;
    const tick = () => {
      setTrades((prev) => [randomTrade(), ...prev].slice(0, TRADE_FEED_CAP));
      timer = window.setTimeout(tick, 1800 + Math.random() * 1700);
    };
    timer = window.setTimeout(tick, 1800 + Math.random() * 1700);
    return () => window.clearTimeout(timer);
  }, [token.address, demo]);

  return (
    <div
      // top-16 (64px) clears the close-X button at top-2 right-2
      // (8-40px from top); right-3 (12px) mirrors the TA panel's
      // left-2 inset on the opposite side of the video.
      // `pointer-events-auto` (was `pointer-events-none`) so the
      // wrapper can receive drag pointer events; the inner amount
      // rows are still visually inert (no click handlers).
      // `touch-none` blocks the browser from interpreting drag as
      // a page scroll on mobile.
      className="absolute top-16 right-3 z-20 pointer-events-auto"
      role="region"
      aria-label="Live trades — drag to reposition"
      style={{
        transform: `translate(${tradeFeedDrag.offset.x}px, ${tradeFeedDrag.offset.y}px)`,
        touchAction: "none",
        cursor: "grab",
      }}
      {...tradeFeedDrag.pointerHandlers}
    >
      {/* Tower bubble — single translucent-black panel wrapping the
          entire trades column. ONE rounded rectangle, ONE border, no
          per-row chrome inside. Matches the platform's standard
          overlay recipe (`bg-black/75 backdrop-blur-md border-2
          border-white/20 rounded-xl`) so the trades sit in the same
          shape language as the pinned cards / presale chips /
          super-chat bubbles. Tight horizontal padding (`px-2.5`) +
          a slim vertical (`py-2`) so the tower hugs the longest
          amount string without wasting space, and the backdrop-blur
          keeps the trades legible on any video frame underneath. */}
      <div
        className="inline-flex flex-col gap-0.5 items-end rounded-xl border-2 border-white/20 bg-black/75 backdrop-blur-md px-2.5 py-2"
        style={{
          boxShadow:
            "0 4px 14px rgba(0, 0, 0, 0.45), 0 0 0 1px rgba(0, 0, 0, 0.35)",
        }}
      >
        {trades.length === 0 && (
          <span className="text-[11px] font-bold leading-tight whitespace-nowrap text-white/60">
            No trades yet
          </span>
        )}
        {trades.map((t, i) => {
          const isBuy = t.kind === "buy";
          // Linear fade — newest 1.0 → oldest ~0.55 over 8 rows so
          // the column visibly trails off rather than stopping
          // abruptly at the bottom edge of the bubble.
          const opacity = Math.max(0.55, 1 - i * 0.07);
          return (
            <span
              key={t.id}
              className="text-[11px] font-extrabold tabular-nums leading-tight transition-opacity duration-200 whitespace-nowrap"
              style={{
                opacity,
                color: isBuy ? "#22ff88" : "#ff3a4a",
                // Green/red Sigma halo only — the tower's
                // backdrop-blur + bg-black/75 already give the rows
                // a stable reading surface, so the sharp black
                // drop-shadow used in the previous "no panel"
                // version is no longer needed.
                textShadow: isBuy
                  ? "0 0 6px rgba(34, 255, 136, 0.85), 0 0 12px rgba(34, 255, 136, 0.45)"
                  : "0 0 6px rgba(255, 58, 74, 0.85), 0 0 12px rgba(255, 58, 74, 0.45)",
              }}
            >
              {isBuy ? "+" : "-"}
              {tapeSolUsd != null ? `$${(t.amount * tapeSolUsd).toFixed(0)}` : "—"}
            </span>
          );
        })}
      </div>
    </div>
  );
}

function seedTrades(seed: string, count: number): LiveTrade[] {
  // Same FNV-1a-based seeded PRNG used by buildSparklinePath and
  // generateCandles — keeps every per-token visual consistent.
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const rand = () => {
    h ^= h << 13;
    h ^= h >>> 17;
    h ^= h << 5;
    return (h >>> 0) / 0xffffffff;
  };
  return Array.from({ length: count }, (_, i) => ({
    id: `seed-${seed}-${i}`,
    kind: rand() > 0.45 ? "buy" : "sell",
    amount: 0.4 + rand() * 28,
  }));
}

function randomTrade(): LiveTrade {
  return {
    id: `live-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    kind: Math.random() > 0.45 ? "buy" : "sell",
    amount: 0.4 + Math.random() * 28,
  };
}

// Video / STAGE mode translucent ticker overlay. Renders FOUR
// independent absolutely-positioned siblings inside the video
// container so the chart, the live trade feed, the info pill, and
// the close button can sit at different positions:
//   1. Chart container — anchored to the bottom of the video; carries
//      the dark gradient backdrop so the chart's candles + price
//      labels read against bright video backgrounds.
//   2. Live trade feed — bottom-left, directly above the @handle /
//      Host chip (`bottom-3 left-3`, ~140-160px). Compact column of
//      recent buys/sells with green/red glow.
//   3. Info pill — `pillPosition` controls top vs bottom. Bottom
//      mode: floats next to the @handle chip. Top mode: tab flush
//      at the top of the video.
//   4. Close ✕ — top-right of the video, clear of the camera
//      toggle in the bottom-right.
function VideoTickerOverlay({
  token,
  onClose,
  onOpenTicker,
  taActiveTools,
  timeframe,
  pillPosition,
  onTogglePillPosition,
  liveTradesOpen,
  presaleAtTop,
  presaleMinimized,
  anyTopBannerActive,
}: {
  token: FakePumpFunToken;
  onClose: () => void;
  /** Tap handler for the info pill — fires with the overlaid token
   *  so the parent (VideoView) can open the chat drawer's Ticker
   *  tab focused on this token, exactly like tapping a pinned
   *  ticker card does. The chart sparkline above the pill stays
   *  non-interactive (visual only); only the pill is tappable. */
  onOpenTicker?: (token: FakePumpFunToken) => void;
  /** Active TA drawing tools — when set, the overlay renders the
   *  matching SVG drawing layer (Fibonacci retracement levels,
   *  trend line, MA curve, RSI sub-pane) on top of the candlestick
   *  chart. Defaults to empty (no tools active). */
  taActiveTools?: Set<TATool>;
  /** Selected chart timeframe — drives candle density on
   *  CandlestickChart + TADrawingLayer. Defaults to "5m" when omitted
   *  so legacy callers that haven't migrated still render. */
  timeframe?: Timeframe;
  /** User-controlled pill position. "top" → compact tab flush at the
   *  top of the video; "bottom" → original two-row chip at the
   *  bottom-left. Decoupled from `taPanelOpen` — the user can pin
   *  the pill anywhere regardless of TA state. Defaults to "bottom"
   *  for callers that haven't wired the toggle. */
  pillPosition?: "top" | "bottom";
  /** Toggle handler bound to the small chevron button on the right
   *  side of the pill. Flips between "top" and "bottom". Pass
   *  undefined to hide the toggle entirely (e.g., legacy callers
   *  that don't manage pill position state). */
  onTogglePillPosition?: () => void;
  /** Whether the LiveTradeFeed column is shown on the right side of
   *  the video. Toggled from the 3-dot menu's "Live Trades" item.
   *  Defaults to false — feed is hidden until explicitly enabled. */
  liveTradesOpen?: boolean;
  /** Stack-awareness flag: true when the presale overlay is
   *  currently rendering at the top of the video (either full
   *  banner or minimized pill). When true AND `presaleMinimized`
   *  is false, the chart pill in full top mode nudges down to
   *  clear the banner. When `presaleMinimized` is true, the
   *  minimized chart pill stacks BELOW the presale's top-right
   *  pill but full top mode stays at top:0 (presale-minimized
   *  doesn't block horizontal center). */
  presaleAtTop?: boolean;
  /** Stack-awareness flag: true when the presale overlay is in
   *  its MINIMIZED top-right pill state. */
  presaleMinimized?: boolean;
  /** Stack-awareness flag: true when ANY top-band banner overlay
   *  (super chat, pinned post, full-mode presale) is rendering at
   *  top-3 left-3 right-3. The chart pill's full top mode shifts
   *  marginTop down by 92px when true so it doesn't get covered.
   *  Doesn't apply to minimized chart pill (which lives in the
   *  top-right corner — different zone). */
  anyTopBannerActive?: boolean;
}) {
  const up = token.change24h >= 0;
  const demo = useDemoMode();
  // Drag-to-reposition state for the chart info pill. Both top
  // and bottom positions share the same offset — the user can
  // drag the pill anywhere in either mode and the position
  // persists when toggling. Persisted via localStorage.
  // One drag offset per chart-pill mode. Each variant has a
  // different CSS anchor (top-0 center, top-right corner, bottom)
  // so they need independent offsets — applying a single offset
  // across modes would land each variant at a different absolute
  // pixel position depending on which mode the user was in when
  // they last dragged. Selected below based on the current mode.
  const chartPillBottomDrag = useDraggableOverlay(
    "overlay-chart-pill-bottom-pos"
  );
  const chartPillTopFullDrag = useDraggableOverlay(
    "overlay-chart-pill-top-full-pos"
  );
  const chartPillTopMinDrag = useDraggableOverlay(
    "overlay-chart-pill-top-min-pos"
  );
  // Top-position compact-mode toggle. When true (and pillPosition
  // is "top"), the half-bubble at top center shrinks to show ONLY
  // $TICKER + change% — useful when the full row of MC + ATH +
  // change is wider than the viewport on narrow phones, or when
  // the host wants the pill out of the way. Tapping a minimized
  // pill expands it back to full. Persisted to localStorage so a
  // user who drags the minimized pill and refreshes gets back the
  // minimized variant at the same offset — without persistence,
  // the chart pill would re-spawn in full-mode at top-center and
  // the dragged offset would land in the wrong visual location.
  const [topMinimized, setTopMinimized] = usePersistedState<boolean>(
    "chart-pill-top-minimized",
    false
  );
  // ATH market cap, computed deterministically from the token's ATH
  // price (priceUsd → marketCapUsd is a known ratio for fixed-supply
  // tokens, so scaling MC by athUsd / priceUsd gives a believable
  // peak-MC number). `null` when the token has no ATH source — real
  // Sigma launches carry athUsd: null (nothing indexes their price
  // history yet), and create-stream's tagged-token seed uses athUsd: 0.
  // On `null` both pill modes HIDE their ATH stat entirely rather
  // than present the current MC as a fake peak (same policy as
  // LaunchCueCard hiding its ATH readout on athUsd: null).
  const athMarketCap =
    token.athUsd && token.priceUsd
      ? token.marketCapUsd * (token.athUsd / token.priceUsd)
      : null;
  // Neon-green palette for the TA-open tab's live stats (MC, ATH,
  // change%). Independent of TADrawingLayer's per-tool palette —
  // the ticker tab is its own UI element and stays a single
  // coordinated color (lime green) rather than picking up any of the
  // five TA-tool colors. `_GLOW` is used on the smaller stats;
  // `_GLOW_STRONG` is reserved for the change% so it reads as the
  // most prominent element in the row.
  const TICKER_NEON = "#22ff88";
  const TICKER_NEON_GLOW =
    "0 0 6px rgba(34, 255, 136, 0.55), 0 0 12px rgba(34, 255, 136, 0.30)";
  const TICKER_NEON_GLOW_STRONG =
    "0 0 8px rgba(34, 255, 136, 0.65), 0 0 16px rgba(34, 255, 136, 0.40)";
  return (
    <>
      {/* 1. Candlestick chart — same component the ticker drawer's
          big chart uses. The container goes edge-to-edge (`left-0
          right-0` instead of the old `left-3 right-3` gutter) and
          carries a BOTTOM-anchored dark gradient as its CSS background
          (`bg-gradient-to-t`) so the strongest darkening sits at the
          bottom of the chart — exactly where the latest candle and
          the live price label live, the parts that need the most
          contrast. Fades up through `via-black/40` to fully
          transparent at the chart's top edge so the gradient softly
          dissolves into the live video instead of cutting off.
          The TADrawingLayer is rendered as an absolutely-positioned
          sibling INSIDE the same container so its 1000×240 viewBox
          aligns pixel-for-pixel with CandlestickChart's. Each active
          TA tool draws an overlay (Fib retracement levels, trend
          line, MA curve, RSI sub-pane) on top of the candles.
          `pointer-events-none` so taps pass through to the video
          heart-spam handler underneath. */}
      <div
        className="absolute left-0 right-0 bottom-0 h-[52%] bg-gradient-to-t from-black/90 via-black/65 to-transparent pointer-events-none"
        aria-hidden
      >
        <CandlestickChart
          seed={token.address}
          up={up}
          priceUsd={token.priceUsd}
          timeframe={timeframe}
        />
        {/* The TA layer regenerates the chart's synthetic candles, so it
            draws only while CandlestickChart does (viewer's demo switch on;
            off, the chart is an honest "No chart data" frame). */}
        {demo && taActiveTools && taActiveTools.size > 0 && (
          <TADrawingLayer
            seed={token.address}
            up={up}
            activeTools={taActiveTools}
            timeframe={timeframe}
          />
        )}
      </div>

      {/* 2. Live trade feed — compact column in the top-right of the
          video, mirroring the TA panel on the top-left. Toggled on/
          off from the 3-dot menu's "Live Trades" item; hidden by
          default. */}
      {liveTradesOpen && <LiveTradeFeed token={token} />}

      {/* 3. Info pill — wrapper div containing two adjacent buttons:
          a main "open ticker" pill on the left and a small chevron
          toggle on the right that flips `pillPosition` between
          "top" and "bottom". Position is now USER-CONTROLLED via
          the toggle, NOT auto-coupled to taPanelOpen.
            • pillPosition="bottom" (default) — original two-row
              chip at bottom-left of the video, larger text. Sits
              next to the @handle / Host chip.
            • pillPosition="top" — compact single-row tab flush at
              the top of the video, centered horizontally, smaller
              text, no MC/ATH second row.
          The two inner buttons share a single backdrop frame
          (`bg-black/55 backdrop-blur-md border`) and an
          `overflow-hidden` outer div so the rounded shape applies
          to the combined unit regardless of which inner button is
          rendering. A 1px white/10 divider sits between them so
          they read as a coordinated control rather than two
          accidental siblings. */}
      {(() => {
        const isTop = pillPosition === "top";
        // When the pill is at the top and minimized, render as a
        // tiny pill in the TOP-RIGHT corner (NOT centered like
        // the full top mode). Tap to expand back. Bottom mode
        // ignores `topMinimized` entirely.
        const topCollapsed = isTop && topMinimized;
        // Stack-aware top offsets — minimized overlays must
        // always clear the chart overlay's close X (at top-2
        // right-2, a 28px square — bottom edge at ~36px from
        // top, so anchors at top<44 would overlap).
        //   • Top FULL (centered half-bubble): if presale full
        //     banner is at top-3 left-3 right-3 (~80px tall), the
        //     chart pill needs to clear ~92px to sit below it.
        //     Otherwise stays at top: 0 (centered, full-width
        //     half-bubble — NOT pushed right, centered with
        //     `left-1/2 -translate-x-1/2` + max-width clamp).
        //   • Top MINIMIZED (top-right corner pill):
        //       - Base: top: 44 (below the chart's X close
        //         button, NEVER on top of it).
        //       - With presale also minimized at top-11
        //         right-3 (~44px top + ~32px tall + ~12px gap):
        //         stack chart below at top: 88.
        const topFullOffset = presaleAtTop ? 92 : 0;
        const topMinOffset = presaleMinimized ? 88 : 44;
        // Build the transform string. In TOP-FULL mode the pill
        // is anchored at `left: 50%` and needs a `-50%` X-axis
        // translate to actually CENTER it (offset its own width
        // half to the left). Combine that centering with any
        // user drag offset. In other modes there's no centering
        // — just the drag.
        //
        // ── BUG NOTE ────────────────────────────────────────
        // Previously the className applied `-translate-x-1/2`
        // for top-full, but the inline `style={{ transform:
        // translate(dragX, dragY) }}` OVERRODE that Tailwind
        // class — CSS only honors a single `transform` per
        // element. Net effect: pill anchored at `left: 50%`
        // with no compensating shift sat half-off the right
        // edge. Fix: drop the Tailwind translate-x class and
        // bake the `-50%` into the inline transform here so it
        // composes cleanly with the drag offset.
        //
        // Pick the per-mode drag hook so each variant remembers
        // its own offset independently.
        const chartPillDrag = topCollapsed
          ? chartPillTopMinDrag
          : isTop
            ? chartPillTopFullDrag
            : chartPillBottomDrag;
        const transform =
          isTop && !topCollapsed
            ? `translate(calc(-50% + ${chartPillDrag.offset.x}px), ${chartPillDrag.offset.y}px)`
            : `translate(${chartPillDrag.offset.x}px, ${chartPillDrag.offset.y}px)`;
        return (
          <div
            className={cn(
              "absolute z-20 pointer-events-auto inline-flex items-stretch bg-black/55 backdrop-blur-md border border-white/10 overflow-hidden",
              // Position anchors via TAILWIND CLASSES rather than
              // inline `style.top` / `style.left`. We had a
              // persistent bug where the inline transform (for
              // drag offset + centering) appeared to be eating
              // the inline `top: 0`. Tailwind classes for
              // positioning have their own cascade specificity
              // and apply cleanly alongside the inline transform.
              topCollapsed
                ? "rounded-xl"  // top-right anchor via inline style below
                : isTop
                  ? "rounded-b-xl top-0 left-1/2"
                  : "rounded-xl bottom-3"
            )}
            style={{
              ...(topCollapsed
                ? {
                    // Top-right corner. Stacks below presale
                    // minimized pill (topMinOffset 44 or 88) and
                    // clears the chart's close X. top + right
                    // stay inline because they're dynamic.
                    top: topMinOffset,
                    right: 12,
                    boxShadow: "0 4px 14px rgba(0,0,0,0.55)",
                  }
                : isTop
                  ? {
                      // Top-full half-bubble — top/left anchors
                      // come from className (top-0 left-1/2).
                      // Centering + drag offset compose in the
                      // single inline transform below.
                      //
                      // marginTop ONLY when a FULL-WIDTH top
                      // banner is active — super chat, pinned
                      // post overlay, OR full-mode presale (NOT
                      // minimized presale, which lives in the
                      // top-right corner only and doesn't block
                      // horizontal center). `anyTopBannerActive`
                      // is the unified flag the parent passes;
                      // `presaleAtTop && !presaleMinimized` is
                      // kept as a fallback for older callers
                      // that haven't been updated to pass the
                      // unified flag.
                      marginTop:
                        anyTopBannerActive ||
                        (presaleAtTop && !presaleMinimized)
                          ? 92
                          : 0,
                      boxShadow: "0 6px 18px rgba(0,0,0,0.55)",
                      maxWidth: "calc(100vw - 24px)",
                    }
                  : {
                      // 33px cumulative left-shift from the
                      // original 158: 25px to clear the Max AI
                      // corner overlay + 8px for the Max bubble's
                      // wider footprint.
                      left: 125,
                      boxShadow: "0 4px 14px rgba(0,0,0,0.45)",
                    }),
              transform,
              touchAction: "none",
              cursor: "grab",
            }}
            {...chartPillDrag.pointerHandlers}
          >
            {/* Main pill — opens the ticker drawer. stopPropagation
                so the wrapping video container's onClick={tapHeart}
                never fires. */}
            <button
              type="button"
              onClick={(e) => {
                if (chartPillDrag.wasJustDragged()) return;
                e.stopPropagation();
                // When the top-position pill is minimized, the
                // primary tap action is "expand back to full"
                // rather than opening the ticker drawer. That
                // way the minimize/expand affordance is the
                // bubble itself, not a tiny button the user has
                // to hunt for. Drawer access stays via the
                // bottom-position pill or the pinned ticker
                // cards.
                if (topCollapsed) {
                  setTopMinimized(false);
                  return;
                }
                if (onOpenTicker) onOpenTicker(token);
              }}
              aria-label={
                topCollapsed
                  ? `Expand ${token.ticker} ticker info`
                  : `Open ${token.ticker} ticker`
              }
              title={
                topCollapsed
                  ? "Tap to expand"
                  : `Open $${token.ticker}`
              }
              className={cn(
                "text-left transition hover:bg-black/30 active:scale-[0.99] focus:outline-none focus-visible:ring-2 focus-visible:ring-green-400/40 focus-visible:ring-inset",
                // Bottom mode: tightened padding (px-2.5 → px-2)
                // as part of the ~15% width reduction so the pill
                // doesn't crowd the Max AI corner overlay.
                // Top minimized: even tighter (px-2.5) for the
                // compact pill.
                // Top full: original `px-4` because it's centered.
                topCollapsed
                  ? "px-2.5 py-1"
                  : isTop
                    ? "px-4 py-1.5"
                    : "px-2 py-1.5"
              )}
            >
              {topCollapsed ? (
                /* Top minimized — just $TICKER + change%. Small,
                   centered, doesn't overflow even on narrow
                   phones. Tap expands back to full. */
                <div className="flex items-baseline gap-1.5 leading-none whitespace-nowrap">
                  <span className="text-[13px] font-extrabold text-white tracking-tight">
                    ${token.ticker}
                  </span>
                  <span
                    className={cn(
                      "text-[13px] font-extrabold tabular-nums",
                      !up && "text-red-300"
                    )}
                    style={
                      up
                        ? {
                            color: TICKER_NEON,
                            textShadow: TICKER_NEON_GLOW_STRONG,
                          }
                        : undefined
                    }
                  >
                    {up ? "+" : ""}
                    {token.change24h.toFixed(2)}%
                  </span>
                </div>
              ) : isTop ? (
                /* Compact row — $TICKER • MC … [• ATH …] • change%
                   (ATH segment omitted when the token has no ATH
                   source — see athMarketCap above) */
                <div className="flex items-baseline gap-2 leading-none whitespace-nowrap">
                  <span className="text-[14px] font-extrabold text-white tracking-tight">
                    ${token.ticker}
                  </span>
                  <span
                    className="text-white/35 text-[10px]"
                    aria-hidden
                  >
                    •
                  </span>
                  <span
                    className="text-[10px] font-bold tabular-nums"
                    style={{
                      color: TICKER_NEON,
                      textShadow: TICKER_NEON_GLOW,
                    }}
                  >
                    MC ${formatCompactUsd(token.marketCapUsd)}
                  </span>
                  {/* ATH segment only when the token actually HAS an
                      ATH source — real Sigma launches don't (athUsd
                      null → athMarketCap null), and rendering the
                      current MC under an "ATH" label would be a
                      fabricated stat. Separator bullet lives inside
                      the conditional so the row reads $TICKER • MC •
                      change% with no dangling dot when hidden. */}
                  {athMarketCap !== null && (
                    <>
                      <span
                        className="text-white/35 text-[10px]"
                        aria-hidden
                      >
                        •
                      </span>
                      <span
                        className="text-[10px] font-bold tabular-nums"
                        style={{
                          color: TICKER_NEON,
                          textShadow: TICKER_NEON_GLOW,
                        }}
                      >
                        ATH ${formatCompactUsd(athMarketCap)}
                      </span>
                    </>
                  )}
                  <span
                    className="text-white/35 text-[10px]"
                    aria-hidden
                  >
                    •
                  </span>
                  <span
                    className={cn(
                      "text-[16px] font-extrabold tabular-nums",
                      !up && "text-red-300"
                    )}
                    style={
                      up
                        ? {
                            color: TICKER_NEON,
                            textShadow: TICKER_NEON_GLOW_STRONG,
                          }
                        : undefined
                    }
                  >
                    {up ? "+" : ""}
                    {token.change24h.toFixed(2)}%
                  </span>
                </div>
              ) : (
                /* Default two-row chip. Tightened for the ~15%
                   width reduction:
                   - row gap: gap-2 (8px) → gap-1.5 (6px)
                   - price-per-token text: text-[13px] → text-[11px]
                   - MC/ATH row gap: gap-1.5 → gap-1
                   Net: bottom pill is ~15% narrower without
                   losing any of the layout's structure. */
                <>
                  <div className="flex items-baseline gap-1.5 leading-none">
                    <span className="text-lg font-extrabold text-white tracking-tight">
                      ${token.ticker}
                    </span>
                    <span className="text-[11px] font-bold tabular-nums text-white">
                      ${formatTokenPrice(token.priceUsd)}
                    </span>
                    <span
                      className={cn(
                        "text-[12px] font-extrabold tabular-nums",
                        up ? "text-green-300" : "text-red-300"
                      )}
                    >
                      {up ? "+" : ""}
                      {token.change24h.toFixed(2)}%
                    </span>
                  </div>
                  <div className="mt-0.5 flex items-baseline gap-1 text-[11px] text-white/85 tabular-nums">
                    <span>MC ${formatCompactUsd(token.marketCapUsd)}</span>
                    {/* ATH MC only when an ATH source exists — same
                        hide-on-null policy as the compact row above;
                        real Sigma launches have no indexed ATH. */}
                    {athMarketCap !== null && (
                      <>
                        <span className="text-white/40">·</span>
                        <span>
                          ATH MC ${formatCompactUsd(athMarketCap)}
                        </span>
                      </>
                    )}
                  </div>
                </>
              )}
            </button>

            {/* 1px vertical divider between the main pill and the
                position-toggle chevron. Hidden when no toggle
                handler is wired (legacy callers). */}
            {onTogglePillPosition && (
              <div
                className="w-px self-stretch bg-white/10"
                aria-hidden
              />
            )}

            {/* Minimize / Expand — TOP MODE ONLY. Gives the host
                a second toggle alongside the existing top↔bottom
                chevron: this one flips between the full half-
                bubble (with MC + ATH + change%) and a compact
                pill (just $TICKER + change%). Useful on narrow
                phones where the full row would otherwise need to
                be clipped to fit. Hidden in bottom mode because
                the bottom chip is already at its compact size. */}
            {isTop && (
              <>
                <button
                  type="button"
                  onClick={(e) => {
                    if (chartPillDrag.wasJustDragged()) return;
                    e.stopPropagation();
                    setTopMinimized((m) => !m);
                  }}
                  aria-label={
                    topMinimized
                      ? "Expand ticker pill to full info"
                      : "Minimize ticker pill to compact"
                  }
                  title={topMinimized ? "Expand" : "Minimize"}
                  className="px-2 inline-flex items-center justify-center text-white/70 hover:text-white hover:bg-black/30 transition focus:outline-none focus-visible:ring-2 focus-visible:ring-green-400/40 focus-visible:ring-inset"
                >
                  {topMinimized ? (
                    <Maximize2 size={11} />
                  ) : (
                    <Minimize2 size={11} />
                  )}
                </button>
                <div
                  className="w-px self-stretch bg-white/10"
                  aria-hidden
                />
              </>
            )}

            {/* Position toggle — small chevron, flips top ↔ bottom.
                Icon points to where the pill WILL go on tap (down
                if currently at top, up if currently at bottom).
                stopPropagation so taps don't open the ticker
                drawer or fire a heart on the video. */}
            {onTogglePillPosition && (
              <button
                type="button"
                onClick={(e) => {
                  if (chartPillDrag.wasJustDragged()) return;
                  e.stopPropagation();
                  onTogglePillPosition();
                }}
                aria-label={
                  isTop
                    ? "Move ticker pill to bottom"
                    : "Move ticker pill to top"
                }
                title={isTop ? "Move to bottom" : "Move to top"}
                className="px-2 inline-flex items-center justify-center text-white/70 hover:text-white hover:bg-black/30 transition focus:outline-none focus-visible:ring-2 focus-visible:ring-green-400/40 focus-visible:ring-inset"
              >
                {isTop ? (
                  <ChevronDown size={12} />
                ) : (
                  <ChevronUp size={12} />
                )}
              </button>
            )}
          </div>
        );
      })()}

      {/* 3. Close button — top-right of the video. Same
          stopPropagation pattern as the info pill so dismissing
          the overlay doesn't accidentally fire a heart. */}
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onClose();
        }}
        aria-label="Hide ticker overlay"
        title="Hide overlay"
        className="absolute top-2 right-2 h-7 w-7 rounded-full inline-flex items-center justify-center bg-black/55 backdrop-blur-md border border-white/15 text-white/90 hover:text-white hover:bg-black/70 transition pointer-events-auto z-20"
      >
        <X size={12} />
      </button>
    </>
  );
}

/* ── TA drawing layer ────────────────────────────────────────────────
   SVG layer rendered ON TOP of CandlestickChart inside the same
   container, with the same 1000×240 viewBox and the same padding /
   price-axis reservations so every coordinate aligns pixel-for-pixel
   with the candles below.
   Each active TA tool draws its own annotation:
     • fib   — 6 horizontal lines at standard retracement %s
               (0 / 23.6 / 38.2 / 50 / 61.8 / 78.6 / 100) drawn from
               the candle low to the candle high, with right-side
               percent labels.
     • trend — straight line connecting the lowest candle's low with
               the highest candle's high (extends horizontally a bit
               on each side so it reads like a manually-drawn trend).
     • ma    — simple 10-period moving average computed from candle
               closes. Smoothed yellow line over the candles.
     • rsi   — bottom 30% of the chart turns into an RSI sub-pane
               (semi-transparent panel + 30/70 reference levels +
               14-period RSI line scaled to the sub-pane height).
   `pointer-events-none` so taps still pass through to the parent
   tap-heart handler. preserveAspectRatio="none" matches the
   CandlestickChart so the gridlines/levels stretch identically.

   NOTE on lightweight-charts: a fully-interactive drawing-tools
   experience (drag endpoints, pinch-zoom-aware coordinates, etc.)
   would normally come from `lightweight-charts` plus a community
   drawing extension, but neither is currently a project dependency
   and the existing CandlestickChart is a custom SVG component.
   This SVG layer reuses the same chart math so each TA tool is a
   real, deterministic, candle-aligned annotation rather than a
   visual placeholder — toggling buttons immediately flips the
   matching layer on/off over the live candles. */
// Exported so the live-room v2 ContentSlot chart reuses the exact same
// candle-aligned TA overlay verbatim.
export function TADrawingLayer({
  seed,
  up,
  activeTools,
  timeframe,
}: {
  seed: string;
  up: boolean;
  activeTools: Set<TATool>;
  /** Selected chart timeframe — drives candle density. Must match
   *  the value passed to CandlestickChart so both layers iterate
   *  the same candle dataset and overlays align with the candles. */
  timeframe?: Timeframe;
}) {
  // Chart geometry. The original CandlestickChart reserved a 78-unit
  // right-side gutter (PRICE_AXIS_W = 78) for HTML price labels that
  // sat outside the SVG draw area. The new TradingViewChart canvas
  // doesn't render its price axis as a sibling SVG region — its
  // labels live inside the canvas — so reserving that gutter here
  // would leave a visible empty band on the right of the chart where
  // Fib lines / MA / RSI stop short of the candles. Setting
  // PRICE_AXIS_W = 0 makes the overlay span the full container
  // width with no right-side gap. NOTE: this means the rightmost
  // few units of an overlay can paint over the area where TradingView
  // renders its price-axis text — acceptable trade-off given the
  // user's request that overlays span the full width.
  const W = 1000;
  const H = 240;
  const PRICE_AXIS_W = 0;
  const PADDING_T = 10;
  const PADDING_B = 10;
  const PADDING_L = 8;
  const chartW = W - PADDING_L - PRICE_AXIS_W;
  const chartH = H - PADDING_T - PADDING_B;

  // Candle count comes from the timeframe map. CandlestickChart uses
  // the same lookup, so the two layers iterate identical datasets and
  // every overlay (Fib levels, trend line, MA path, MACD, RSI) lands
  // on the matching candle x-coordinates.
  const candleCount = TIMEFRAME_CANDLE_COUNT[timeframe ?? "5m"];
  const candles = useMemo(
    () => (seed ? generateCandles(seed, candleCount, up) : []),
    [seed, up, candleCount]
  );

  if (candles.length === 0) return null;

  // Mirror CandlestickChart's price-range padding so yFor maps to the
  // same coordinates the candles use.
  let lo = Infinity;
  let hi = -Infinity;
  for (const c of candles) {
    if (c.low < lo) lo = c.low;
    if (c.high > hi) hi = c.high;
  }
  const rawRange = hi - lo || 1;
  lo -= rawRange * 0.06;
  hi += rawRange * 0.06;
  const range = hi - lo;
  const yFor = (p: number) => PADDING_T + (1 - (p - lo) / range) * chartH;
  const slot = chartW / candles.length;
  const xCenter = (i: number) => PADDING_L + i * slot + slot / 2;

  // Find the highest-high and lowest-low candle indexes (used by
  // both Fibonacci levels and the Trend Line tool).
  let hiIdx = 0;
  let loIdx = 0;
  for (let i = 0; i < candles.length; i++) {
    if (candles[i].high > candles[hiIdx].high) hiIdx = i;
    if (candles[i].low < candles[loIdx].low) loIdx = i;
  }
  const swingHigh = candles[hiIdx].high;
  const swingLow = candles[loIdx].low;

  // Per-tool neon palette. Each indicator gets its own bright hue so
  // they're visually distinguishable when stacked on the same chart
  // (a viewer with Fib + Trend + MA + RSI all on shouldn't have to
  // squint to figure out which line is which). All five hues are
  // bright/saturated so they pop against dark candle backgrounds +
  // the gradient backdrop:
  //   fib   — bright purple    #a855f7
  //   trend — bright cyan      #22d3ee
  //   ma    — bright yellow    #eab308
  //   macd  — bright orange    #f97316
  //   rsi   — bright neon green #22ff88
  // Add a new tool to TATool? Add a matching entry here AND wire its
  // section below to read from TOOL_COLORS — the `Record<TATool, …>`
  // type means TypeScript will flag the missing key if you forget.
  const TOOL_COLORS: Record<TATool, string> = {
    fib: "#a855f7",
    trend: "#22d3ee",
    ma: "#eab308",
    macd: "#f97316",
    rsi: "#22ff88",
  };

  // Standard Fibonacci retracement levels (high → low). Drawn as
  // horizontal lines spanning the chart width with a small right-
  // side label showing the percent. All levels share the Fib palette
  // entry so the seven lines read as one coordinated cluster.
  const FIB_LEVELS = [
    { pct: 0, color: TOOL_COLORS.fib },
    { pct: 0.236, color: TOOL_COLORS.fib },
    { pct: 0.382, color: TOOL_COLORS.fib },
    { pct: 0.5, color: TOOL_COLORS.fib },
    { pct: 0.618, color: TOOL_COLORS.fib },
    { pct: 0.786, color: TOOL_COLORS.fib },
    { pct: 1, color: TOOL_COLORS.fib },
  ];

  // Simple 10-period moving average over candle closes, mapped to
  // x-centers + yFor so the line tracks the candle bodies.
  const MA_PERIOD = 10;
  const maPoints: { x: number; y: number }[] = [];
  for (let i = MA_PERIOD - 1; i < candles.length; i++) {
    let sum = 0;
    for (let j = i - MA_PERIOD + 1; j <= i; j++) sum += candles[j].close;
    maPoints.push({ x: xCenter(i), y: yFor(sum / MA_PERIOD) });
  }
  const maPath = maPoints
    .map((p, i) => `${i === 0 ? "M" : "L"} ${p.x} ${p.y}`)
    .join(" ");

  // 14-period RSI from candle closes — Wilder's smoothing approximated
  // with a simple rolling average for compactness. Result clamped to
  // 0..100 then rendered into the bottom 30% of the chart as a
  // sub-pane with 30 / 70 reference lines.
  const RSI_PERIOD = 14;
  const rsiVals: number[] = [];
  for (let i = 1; i < candles.length; i++) {
    let gain = 0;
    let loss = 0;
    const start = Math.max(1, i - RSI_PERIOD + 1);
    for (let j = start; j <= i; j++) {
      const diff = candles[j].close - candles[j - 1].close;
      if (diff >= 0) gain += diff;
      else loss -= diff;
    }
    const period = i - start + 1;
    const avgGain = gain / period;
    const avgLoss = loss / period;
    const rs = avgLoss === 0 ? Infinity : avgGain / avgLoss;
    const rsi = avgLoss === 0 ? 100 : 100 - 100 / (1 + rs);
    rsiVals.push(Math.max(0, Math.min(100, rsi)));
  }
  // RSI sub-pane occupies the bottom 30% of the chart area.
  const RSI_PANE_TOP = PADDING_T + chartH * 0.7;
  const RSI_PANE_BOT = PADDING_T + chartH;
  const RSI_PANE_H = RSI_PANE_BOT - RSI_PANE_TOP;
  const yForRsi = (v: number) =>
    RSI_PANE_TOP + (1 - v / 100) * RSI_PANE_H;
  // Map RSI values to x-centers (skip the first candle since RSI
  // needs a previous close for its delta).
  const rsiPath = rsiVals
    .map((v, i) => `${i === 0 ? "M" : "L"} ${xCenter(i + 1)} ${yForRsi(v)}`)
    .join(" ");

  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      preserveAspectRatio="none"
      className="absolute inset-0 w-full h-full pointer-events-none"
      aria-hidden
    >
      {/* ── Fibonacci retracement ─────────────────────────────── */}
      {activeTools.has("fib") &&
        FIB_LEVELS.map((lvl, i) => {
          const price = swingHigh - lvl.pct * (swingHigh - swingLow);
          const y = yFor(price);
          return (
            <g key={`fib-${i}`}>
              <line
                x1={PADDING_L}
                x2={W - PRICE_AXIS_W}
                y1={y}
                y2={y}
                stroke={lvl.color}
                strokeOpacity={0.85}
                strokeWidth={0.9}
                strokeDasharray={lvl.pct === 0 || lvl.pct === 1 ? "0" : "3 3"}
              />
              <text
                x={W - PRICE_AXIS_W - 4}
                y={y - 2}
                fill={lvl.color}
                fillOpacity={0.95}
                fontSize={9}
                fontWeight={700}
                textAnchor="end"
              >
                {(lvl.pct * 100).toFixed(1)}%
              </text>
            </g>
          );
        })}

      {/* ── Trend Line ────────────────────────────────────────── */}
      {activeTools.has("trend") &&
        (() => {
          // Anchor the trend at the lowest low and highest high so
          // it reads as a real swing line. Extend it ~15% past each
          // anchor so it visually projects beyond the data.
          const x1 = xCenter(loIdx);
          const y1 = yFor(swingLow);
          const x2 = xCenter(hiIdx);
          const y2 = yFor(swingHigh);
          const dx = x2 - x1;
          const dy = y2 - y1;
          const ext = 0.15;
          return (
            <line
              x1={x1 - dx * ext}
              x2={x2 + dx * ext}
              y1={y1 - dy * ext}
              y2={y2 + dy * ext}
              stroke={TOOL_COLORS.trend}
              strokeWidth={1.4}
              strokeOpacity={0.9}
            />
          );
        })()}

      {/* ── Moving Average (10-period SMA) ────────────────────── */}
      {activeTools.has("ma") && maPoints.length > 1 && (
        <g>
          <path
            d={maPath}
            fill="none"
            stroke={TOOL_COLORS.ma}
            strokeOpacity={0.95}
            strokeWidth={1.6}
            strokeLinejoin="round"
            strokeLinecap="round"
            vectorEffect="non-scaling-stroke"
          />
          {/* Small "MA10" badge at the line's start so the user can
              identify the indicator on a busy chart. */}
          <text
            x={maPoints[0].x + 2}
            y={maPoints[0].y - 4}
            fill={TOOL_COLORS.ma}
            fontSize={9}
            fontWeight={700}
          >
            MA 10
          </text>
        </g>
      )}

      {/* ── MACD sub-pane (12/26/9 approximation) ────────────────
          SMA proxies for the EMAs keep the math compact and
          deterministic without importing any extra library. The
          pane sits ABOVE the candles (top 22%) so it doesn't
          collide with the RSI sub-pane that lives at the bottom.
          Signal cross + histogram bars communicate momentum at a
          glance without dominating the chart. */}
      {activeTools.has("macd") && (() => {
        const sma = (arr: number[], n: number, i: number) => {
          const start = Math.max(0, i - n + 1);
          let s = 0;
          for (let k = start; k <= i; k++) s += arr[k];
          return s / (i - start + 1);
        };
        const closes = candles.map((c) => c.close);
        const macdLine: number[] = [];
        for (let i = 0; i < closes.length; i++) {
          macdLine.push(sma(closes, 6, i) - sma(closes, 13, i));
        }
        const signalLine: number[] = [];
        for (let i = 0; i < macdLine.length; i++) {
          signalLine.push(sma(macdLine, 4, i));
        }
        const hist = macdLine.map((m, i) => m - signalLine[i]);
        let absMax = 0.001;
        for (const v of macdLine) if (Math.abs(v) > absMax) absMax = Math.abs(v);
        for (const v of signalLine) if (Math.abs(v) > absMax) absMax = Math.abs(v);
        for (const v of hist) if (Math.abs(v) > absMax) absMax = Math.abs(v);
        const MACD_TOP = PADDING_T;
        const MACD_H = chartH * 0.22;
        const MACD_MID = MACD_TOP + MACD_H / 2;
        const yForMacd = (v: number) =>
          MACD_MID - (v / absMax) * (MACD_H / 2 - 2);
        const macdPath = macdLine
          .map(
            (v, i) =>
              `${i === 0 ? "M" : "L"} ${xCenter(i)} ${yForMacd(v)}`
          )
          .join(" ");
        const signalPath = signalLine
          .map(
            (v, i) =>
              `${i === 0 ? "M" : "L"} ${xCenter(i)} ${yForMacd(v)}`
          )
          .join(" ");
        const barW = Math.max(1.2, slot * 0.5);
        return (
          <g>
            {/* Translucent panel + zero baseline. */}
            <rect
              x={PADDING_L}
              y={MACD_TOP}
              width={chartW}
              height={MACD_H}
              fill="#000"
              fillOpacity={0.35}
            />
            <line
              x1={PADDING_L}
              x2={W - PRICE_AXIS_W}
              y1={MACD_TOP + MACD_H}
              y2={MACD_TOP + MACD_H}
              stroke="#e5e7eb"
              strokeOpacity={0.4}
              strokeWidth={0.6}
            />
            <line
              x1={PADDING_L}
              x2={W - PRICE_AXIS_W}
              y1={MACD_MID}
              y2={MACD_MID}
              stroke="#9ca3af"
              strokeOpacity={0.55}
              strokeWidth={0.5}
              strokeDasharray="3 4"
            />
            {/* Histogram bars — orange (MACD palette). Above/below
                zero distinguished by fill opacity (full vs muted)
                rather than red/green, so the bars stay coordinated
                with the MACD line + signal line + label. */}
            {hist.map((h, i) => {
              const y0 = MACD_MID;
              const y1 = yForMacd(h);
              const top = Math.min(y0, y1);
              const height = Math.max(0.5, Math.abs(y1 - y0));
              return (
                <rect
                  key={`mh-${i}`}
                  x={xCenter(i) - barW / 2}
                  y={top}
                  width={barW}
                  height={height}
                  fill={TOOL_COLORS.macd}
                  fillOpacity={h >= 0 ? 0.85 : 0.4}
                />
              );
            })}
            {/* MACD + signal lines. Both share the MACD palette; the
                signal line stays thinner + dimmer so the two are
                still visually distinguishable (line-weight + opacity
                code rather than separate hues). */}
            <path
              d={macdPath}
              fill="none"
              stroke={TOOL_COLORS.macd}
              strokeOpacity={0.95}
              strokeWidth={1.4}
              strokeLinejoin="round"
              strokeLinecap="round"
              vectorEffect="non-scaling-stroke"
            />
            <path
              d={signalPath}
              fill="none"
              stroke={TOOL_COLORS.macd}
              strokeOpacity={0.6}
              strokeWidth={1.2}
              strokeLinejoin="round"
              strokeLinecap="round"
              vectorEffect="non-scaling-stroke"
            />
            <text
              x={PADDING_L + 4}
              y={MACD_TOP + 10}
              fill={TOOL_COLORS.macd}
              fontSize={9}
              fontWeight={700}
            >
              MACD 12/26/9
            </text>
          </g>
        );
      })()}

      {/* ── RSI sub-pane (14-period) ──────────────────────────── */}
      {activeTools.has("rsi") && rsiVals.length > 1 && (
        <g>
          {/* Sub-pane background — translucent so the candles
              behind it stay faintly visible. */}
          <rect
            x={PADDING_L}
            y={RSI_PANE_TOP}
            width={chartW}
            height={RSI_PANE_H}
            fill="#000"
            fillOpacity={0.35}
          />
          {/* Top divider so the sub-pane reads as a separate panel. */}
          <line
            x1={PADDING_L}
            x2={W - PRICE_AXIS_W}
            y1={RSI_PANE_TOP}
            y2={RSI_PANE_TOP}
            stroke="#e5e7eb"
            strokeOpacity={0.4}
            strokeWidth={0.6}
          />
          {/* Reference levels: 70 (overbought) + 30 (oversold). Both
              share the RSI palette; opacity carries the meaning
              (overbought slightly stronger than oversold) instead of
              the traditional red/green hue, so the whole sub-pane
              reads as one coordinated pink group. */}
          <line
            x1={PADDING_L}
            x2={W - PRICE_AXIS_W}
            y1={yForRsi(70)}
            y2={yForRsi(70)}
            stroke={TOOL_COLORS.rsi}
            strokeOpacity={0.55}
            strokeWidth={0.6}
            strokeDasharray="3 4"
          />
          <line
            x1={PADDING_L}
            x2={W - PRICE_AXIS_W}
            y1={yForRsi(30)}
            y2={yForRsi(30)}
            stroke={TOOL_COLORS.rsi}
            strokeOpacity={0.4}
            strokeWidth={0.6}
            strokeDasharray="3 4"
          />
          {/* RSI line. */}
          <path
            d={rsiPath}
            fill="none"
            stroke={TOOL_COLORS.rsi}
            strokeOpacity={0.95}
            strokeWidth={1.4}
            strokeLinejoin="round"
            strokeLinecap="round"
            vectorEffect="non-scaling-stroke"
          />
          <text
            x={PADDING_L + 4}
            y={RSI_PANE_TOP + 10}
            fill={TOOL_COLORS.rsi}
            fontSize={9}
            fontWeight={700}
          >
            RSI 14
          </text>
        </g>
      )}
    </svg>
  );
}

/* Single-row collapse toggle below the room title in Video mode.
   Chevron rotates 180° when expanded. Tap = flip state. */
function PinnedCollapse({
  expanded,
  onToggle,
}: {
  expanded: boolean;
  onToggle: () => void;
}) {
  return (
    <div className="px-4 pt-1 pb-1 shrink-0">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={expanded}
        aria-label={
          expanded ? "Hide pinned content" : "Show pinned content"
        }
        className="
          w-full flex items-center justify-center gap-1.5
          h-8 rounded-full
          bg-ink-900/80 backdrop-blur border border-ink-700
          text-ink-300 text-[11px] font-bold uppercase tracking-wider
          hover:bg-ink-800 hover:text-white transition
        "
      >
        {expanded ? "Hide pinned" : "Show pinned"}
        <ChevronDown
          size={14}
          className={cn(
            "transition-transform",
            expanded && "rotate-180"
          )}
        />
      </button>
    </div>
  );
}

function GridSection({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="px-4 pt-2 pb-1">
      <div className="text-[10px] uppercase tracking-widest font-bold text-ink-400 mb-2 px-1">
        {label}
      </div>
      <div className="grid grid-cols-5 sm:grid-cols-6 lg:grid-cols-8 xl:grid-cols-10 gap-x-3 gap-y-4">
        {children}
      </div>
    </div>
  );
}

/* ── Editable title row (locked) ──────────────────────────────────── */

function FixedTitleRow({
  title,
  canEdit,
  onTitleChange,
  isCreator,
  isCurrentHost,
  isHost,
  viewMode,
  endSpace,
  busy,
  muteAllSpeakers,
  unmuteAllSpeakers,
  pendingRequestsCount,
  onOpenRequests,
  streamId,
  readAloudEnabled,
  toggleReadAloud,
  superChatTickerEnabled,
  toggleSuperChatTicker,
  onTapHostInfo,
  isFullScreen,
  onToggleFullScreen,
  isTAOpen,
  onToggleTA,
  isLiveTradesOpen,
  onToggleLiveTrades,
  onOpenTransferHost,
  onOpenHandOffLeave,
  setViewMode,
  coPilotEnabled,
  onToggleCoPilot,
  onOpenMaxLoreEditor,
}: {
  title: string;
  canEdit: boolean;
  onTitleChange?: (next: string) => void | Promise<void>;
  /** Drives the 3-dot menu's destructive action — creator sees "End
   *  Space" (red); everyone else sees "Leave Space". */
  isCreator: boolean;
  /** On-stage check (creator OR co-host OR speaker). Drives the
   *  Mute All / Unmute All visibility. */
  isHost: boolean;
  /** Active view mode. Mute All controls only render in AUDIO. */
  viewMode: ViewMode;
  /** Required by the menu's End Space option. */
  endSpace: () => void | Promise<void>;
  /** Disables End Space while a transition is in flight. */
  busy?: boolean;
  /** Optional host action to mute every on-stage speaker at once. */
  muteAllSpeakers?: () => void | Promise<void>;
  /** Inverse — unmute every on-stage speaker at once. */
  unmuteAllSpeakers?: () => void | Promise<void>;
  /** Number of pending speak/video requests — drives the "Requests"
   *  menuitem's count badge + green dot. Hidden entirely for
   *  listeners (isHost === false). */
  pendingRequestsCount?: number;
  /** Opens the host-side Requests panel. Only wired through for
   *  on-stage participants. */
  onOpenRequests?: () => void;
  /** Used to build the room link the Share menu item copies. */
  streamId: string;
  /** "Read Super Chats aloud" preference + setter — surfaces as a
   *  checkbox-style toggle inside the 3-dot menu. */
  readAloudEnabled?: boolean;
  toggleReadAloud?: () => void;
  /** "Super Chat Ticker" preference + setter — surfaces as a
   *  separate independent checkbox-style toggle inside the 3-dot
   *  menu (Video / STAGE only). When on, tapping Σ types the
   *  super chat across the top of the video. */
  superChatTickerEnabled?: boolean;
  toggleSuperChatTicker?: () => void;
  /** Opens the HostInfoPanel modal — surfaced as a "Host Info" item
   *  inside the 3-dot menu (the chrome-row Host Info pill was
   *  removed to keep the top bar uncrowded). */
  onTapHostInfo?: () => void;
  /** Forwarded to the 3-dot menu's Full Screen item label. */
  isFullScreen?: boolean;
  /** Forwarded to the 3-dot menu — when wired, surfaces a Full
   *  Screen / Exit Full Screen item that toggles immersive mode. */
  onToggleFullScreen?: (next: boolean) => void;
  /** Forwarded to the 3-dot menu's TA (Technical Analysis) item.
   *  Drives the label between "TA" / "Hide TA Tools". */
  isTAOpen?: boolean;
  /** Forwarded to the 3-dot menu — when wired (Video / STAGE mode),
   *  surfaces a "TA" item that opens the Technical-Analysis tool
   *  column on the left edge of the video. */
  onToggleTA?: () => void;
  /** Drives the 3-dot menu's Live Trades item label between
   *  "Live Trades" / "Hide Live Trades". */
  isLiveTradesOpen?: boolean;
  /** Forwarded to the 3-dot menu — when wired (Video / STAGE mode),
   *  surfaces a "Live Trades" item that toggles the buy/sell feed
   *  column on the right edge of the video. */
  onToggleLiveTrades?: () => void;
  /** Drives Transfer Host / Hand Off & Leave / End Space gating in
   *  the 3-dot menu. When the local viewer transfers their host
   *  role to a co-host, this flips false and the destructive items
   *  become "Leave Space" instead of "End Space". */
  isCurrentHost: boolean;
  /** Forwarded to the 3-dot menu — current host only. Opens the
   *  Transfer Host picker (stays in the room as a co-host). */
  onOpenTransferHost?: () => void;
  /** Forwarded to the 3-dot menu — current host only. Opens the
   *  Hand Off & Leave picker (transfers + exits the room). */
  onOpenHandOffLeave?: () => void;
  /** When provided, renders a small toggle in the top-right of
   *  the title row that flips viewMode between AUDIO and STAGE.
   *  Host-only — listeners can't change the room's view mode for
   *  everyone. When the host taps, the call propagates through
   *  `setViewModeAndBroadcast` in AudioSpaceLayout, which fans
   *  the change out to every connected viewer. */
  setViewMode?: (next: ViewMode) => void;
  /** Current state of the room's Co-Pilot toggle. Drives the
   *  matching 3-dot menu item's checkmark + label. */
  coPilotEnabled?: boolean;
  /** Flip the room's Co-Pilot. Host-only; surfaces a menu item
   *  inside the 3-dot menu. POSTs through to the
   *  `/api/streams/{id}/copilot` endpoint, which writes the DB
   *  flag, spawns / stops the LiveKit bot, and broadcasts the new
   *  state to every viewer. No-op when undefined. */
  onToggleCoPilot?: (next: boolean) => void | Promise<void>;
  /** Opens the mid-stream lore editor modal. Host-only; surfaced
   *  in the 3-dot menu as "Set Max AI Lore". The save handler
   *  inside the modal POSTs to the same `/api/streams/{id}/
   *  copilot` endpoint the toggle uses. */
  onOpenMaxLoreEditor?: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(title);
  const [saving, setSaving] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);

  // Stage voice — Web Speech API hook for the title-row mic button.
  // POSTs every final transcript to /api/streams/{id}/max-stage-chat
  // which broadcasts the message to every stage member's
  // MaxStageChatDrawer AND fires a Max reply. Host can talk to Max
  // directly from the video view without opening any drawer.
  // Surfaces only when Co-Pilot is enabled AND the local user is a
  // stage member; hidden for listeners (their path is the private
  // 1:1 drawer).
  const stageVoice = useStageVoice({
    streamId,
    onError: (reason) => {
      console.warn(`[title-row mic] ${reason}`);
    },
  });

  useEffect(() => {
    if (!editing) setDraft(title);
  }, [title, editing]);

  useEffect(() => {
    if (editing && inputRef.current) {
      inputRef.current.focus();
      inputRef.current.select();
    }
  }, [editing]);

  async function save() {
    const trimmed = draft.trim();
    if (!trimmed || trimmed === title) {
      setEditing(false);
      setDraft(title);
      return;
    }
    if (!onTitleChange) {
      setEditing(false);
      return;
    }
    setSaving(true);
    try {
      await onTitleChange(trimmed);
      setEditing(false);
    } finally {
      setSaving(false);
    }
  }

  const showEdit = canEdit && !!onTitleChange;

  return (
    // pt-5 (was pt-3) — gives the title (and the pinned super-chats
    // row beneath it) clear breathing room from the top bar so the
    // LIVE chip / host / counts row never feels crammed against the
    // pinned content on iPhones.
    <div className="px-4 pt-5 pb-2 shrink-0 relative">
      {editing ? (
        <div className="flex items-center gap-2">
          <input
            ref={inputRef}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") save();
              if (e.key === "Escape") {
                setEditing(false);
                setDraft(title);
              }
            }}
            disabled={saving}
            maxLength={120}
            className="flex-1 min-w-0 text-2xl font-extrabold text-white bg-transparent border-b border-white/40 focus:outline-none focus:border-white pb-1 leading-tight"
            placeholder="Room title"
          />
          <button
            type="button"
            onClick={save}
            disabled={saving}
            className="text-xs font-bold text-green-300 px-2 py-1 disabled:opacity-50"
          >
            Save
          </button>
          <button
            type="button"
            onClick={() => {
              setEditing(false);
              setDraft(title);
            }}
            disabled={saving}
            className="text-xs font-bold text-ink-300 px-2 py-1 disabled:opacity-50"
          >
            Cancel
          </button>
        </div>
      ) : (
        <div className="flex items-center gap-2">
          {/* Single-line title cap — max 25 visible chars, anything
              longer truncates with `…`. `whitespace-nowrap` +
              `overflow-hidden text-ellipsis` keep it strictly on
              one row even before the JS truncation kicks in (covers
              wide-glyph edge cases). The full title still goes to
              the native tooltip via `title=` for hover discovery.
              The pencil edit button used to live here — moved into
              the 3-dot menu's "Edit Title" item so the top bar
              stays clean (just title on the left, ⋯ on the right). */}
          <h1
            className="text-2xl sm:text-[26px] font-extrabold text-white leading-tight tracking-tight whitespace-nowrap overflow-hidden text-ellipsis flex-1 min-w-0"
            title={title}
          >
            {truncateLiveTitleInline(title)}
          </h1>
          {/* Stage-voice mic — host's HOLD-to-talk walkie-talkie
              path to Max without opening any drawer. Renders only
              when Co-Pilot is enabled AND the local user is a
              stage member AND the browser supports
              SpeechRecognition.
              Press and HOLD to dictate; the moment the user
              releases, the engine stops and the final transcript
              POSTs to /api/streams/{id}/max-stage-chat (Max
              replies via realtime broadcast). The mic INSIDE the
              MaxStageChatDrawer keeps its tap-toggle behavior;
              this title-bar mic is the push-and-release variant.
              The button glows Sigma-BLUE when listening (distinct
              from the in-drawer green to signal "walkie-talkie
              mode is active"). Squeezed in between the title and
              the 3-dot menu — `shrink-0` so it never gets
              compressed by a long title.
              setPointerCapture on pointerdown is what makes
              hold-to-talk robust on touch: even if the user
              slides their finger off the button mid-press, the
              pointerup still fires on this element and we cleanly
              stop the engine. onPointerCancel + onPointerLeave
              are belt-and-braces for browsers that lose the
              capture (e.g., a system gesture interrupting). */}
          {/* Visible in BOTH audio and video modes — the mic gives
              every stage member (host / co-host / speaker) a quick
              voice path to Max without opening the drawer.
              Listeners DON'T see this button — their path to Max
              is the private 1:1 drawer.
              The `isHost` prop here is the on-stage check, true
              for creator OR any current host-roster member, so it
              correctly covers cohosts + speakers too. */}
          {coPilotEnabled &&
            isHost &&
            stageVoice.supported && (
              <button
                type="button"
                onPointerDown={(e) => {
                  e.preventDefault();
                  try {
                    (e.currentTarget as Element).setPointerCapture(
                      e.pointerId
                    );
                  } catch {
                    /* capture is best-effort */
                  }
                  stageVoice.start();
                }}
                onPointerUp={() => stageVoice.stop()}
                onPointerCancel={() => stageVoice.stop()}
                onPointerLeave={() => {
                  // Defensive: if capture was lost AND the engine
                  // is still listening, force-stop. With capture
                  // working, pointerleave won't normally fire
                  // mid-hold, so this is a fallback for the rare
                  // capture-failure path.
                  if (stageVoice.listening) stageVoice.stop();
                }}
                onContextMenu={(e) => e.preventDefault()}
                aria-pressed={stageVoice.listening}
                aria-label={
                  stageVoice.listening
                    ? "Release to send to Max"
                    : "Hold to talk to Max"
                }
                title={
                  stageVoice.listening
                    ? "Listening — release to send"
                    : "Hold to talk to Max"
                }
                className={cn(
                  "shrink-0 h-9 w-9 rounded-full inline-flex items-center justify-center border-2 transition select-none touch-none",
                  stageVoice.listening
                    ? "bg-blue-500/25 border-blue-400 text-blue-200"
                    : "bg-ink-900/80 border-white/15 text-white/85 hover:text-white"
                )}
                style={
                  stageVoice.listening
                    ? {
                        boxShadow:
                          "0 0 12px rgba(59, 130, 246, 0.75), 0 0 24px rgba(59, 130, 246, 0.45)",
                      }
                    : undefined
                }
              >
                <Mic
                  size={15}
                  className={cn(
                    stageVoice.listening && "animate-pulse"
                  )}
                />
              </button>
            )}
          {/* (Audio ↔ Video toggle removed from this row — the
              primary toggle lives in the very top-right corner of
              the live-room chrome, surfaced by AudioSpaceLayout /
              the desktop modal. Keeping it in only one spot avoids
              the redundancy and lets the FixedTitleRow stay clean
              with just title + 3-dot menu.) */}
          {/* 3-dot overflow menu — sits immediately after the title.
              Surfaces Edit Title (creator only), End/Leave Space,
              Mute/Unmute All Speakers (Audio + on-stage only),
              Requests (host only, with count + green dot),
              Read Super Chats Aloud, Host Info, and Share Space. */}
          <FixedTitleRowMenu
            isCreator={isCreator}
            isCurrentHost={isCurrentHost}
            isHost={isHost}
            viewMode={viewMode}
            busy={busy}
            endSpace={endSpace}
            muteAllSpeakers={muteAllSpeakers}
            unmuteAllSpeakers={unmuteAllSpeakers}
            pendingRequestsCount={pendingRequestsCount}
            onOpenRequests={onOpenRequests}
            streamId={streamId}
            title={title}
            readAloudEnabled={readAloudEnabled}
            toggleReadAloud={toggleReadAloud}
            superChatTickerEnabled={superChatTickerEnabled}
            toggleSuperChatTicker={toggleSuperChatTicker}
            onTapHostInfo={onTapHostInfo}
            onEditTitle={showEdit ? () => setEditing(true) : undefined}
            isFullScreen={isFullScreen}
            onToggleFullScreen={onToggleFullScreen}
            isTAOpen={isTAOpen}
            onToggleTA={onToggleTA}
            isLiveTradesOpen={isLiveTradesOpen}
            onToggleLiveTrades={onToggleLiveTrades}
            onOpenTransferHost={onOpenTransferHost}
            onOpenHandOffLeave={onOpenHandOffLeave}
            coPilotEnabled={coPilotEnabled}
            onToggleCoPilot={onToggleCoPilot}
            onOpenMaxLoreEditor={onOpenMaxLoreEditor}
          />
        </div>
      )}
    </div>
  );
}

// 3-dot overflow menu rendered next to the pencil in FixedTitleRow.
// Sections:
//   • End Space (red, creator only) / Leave Space (everyone else)
//   • [divider] Mute All Speakers / Unmute All Speakers
//       — Audio mode + on-stage (host / co-host / speaker) only.
//         Hidden entirely in Video / Stage mode and for listeners.
//   • [divider] Share Space — copies "Join my Space: <title> <url>"
//         to clipboard. Available to everyone.
export function FixedTitleRowMenu({
  isCreator,
  isCurrentHost,
  isHost,
  viewMode,
  busy,
  endSpace,
  muteAllSpeakers,
  unmuteAllSpeakers,
  pendingRequestsCount,
  onOpenRequests,
  streamId,
  title,
  readAloudEnabled,
  toggleReadAloud,
  superChatTickerEnabled,
  toggleSuperChatTicker,
  onTapHostInfo,
  onEditTitle,
  isFullScreen,
  onToggleFullScreen,
  isTAOpen,
  onToggleTA,
  isLiveTradesOpen,
  onToggleLiveTrades,
  onOpenTransferHost,
  onOpenHandOffLeave,
  coPilotEnabled,
  onToggleCoPilot,
  onOpenMaxLoreEditor,
  triggerWrapperClassName,
  triggerClassName,
  triggerContent,
}: {
  isCreator: boolean;
  /** Local viewer is the room's CURRENT host — drives gating for
   *  Transfer Host / Hand Off & Leave / End Space. Defaults to
   *  `isCreator` upstream so existing callers keep their behavior. */
  isCurrentHost: boolean;
  isHost: boolean;
  viewMode: ViewMode;
  busy?: boolean;
  endSpace: () => void | Promise<void>;
  muteAllSpeakers?: () => void | Promise<void>;
  unmuteAllSpeakers?: () => void | Promise<void>;
  /** Pending speak/video request count — drives the "Requests"
   *  menuitem's count badge + green dot. Hidden entirely for
   *  listeners (isHost === false). */
  pendingRequestsCount?: number;
  /** Opens the host-side Requests panel. Only wired through for
   *  on-stage participants. */
  onOpenRequests?: () => void;
  streamId: string;
  title: string;
  /** Read Super Chats aloud — current state. */
  readAloudEnabled?: boolean;
  /** Read Super Chats aloud — flip handler. */
  toggleReadAloud?: () => void;
  /** Super Chat Ticker — current state (drives the second toggle). */
  superChatTickerEnabled?: boolean;
  /** Super Chat Ticker — flip handler. Item only renders in Video
   *  mode (STAGE); in Audio mode it's hidden because there's no
   *  video to type the message across. */
  toggleSuperChatTicker?: () => void;
  /** Opens the HostInfoPanel modal. When wired, the menu surfaces a
   *  "Host Info" item between Read Super Chats and Share Space. */
  onTapHostInfo?: () => void;
  /** Switches FixedTitleRow into edit mode. Only wired in for the
   *  creator (FixedTitleRow gates this on `showEdit`); when set,
   *  the menu surfaces an "Edit Title" item at the very top. The
   *  pencil icon used to live next to the title — replaced by this
   *  menuitem so the chrome row reads as just title + ⋯. */
  onEditTitle?: () => void;
  /** Drives the Full Screen menu item's label — shows "Full Screen"
   *  when false, "Exit Full Screen" when true. */
  isFullScreen?: boolean;
  /** When wired, the menu shows a "Full Screen" / "Exit Full Screen"
   *  item that flips the layout's full-screen flag. The desktop modal
   *  reacts to that flag by expanding its phone frame to fill the
   *  viewport. Mobile (regular live-room page) uses it to hide the
   *  top-bar / pinned chrome for an immersive video player feel. */
  onToggleFullScreen?: (next: boolean) => void;
  /** Drives the TA (Technical Analysis) menu item's label — shows
   *  "TA" when false, "Hide TA Tools" when true. */
  isTAOpen?: boolean;
  /** When wired (Video / STAGE only), the menu shows a "TA" item
   *  that toggles the Technical-Analysis tool column on the left
   *  edge of the video. */
  onToggleTA?: () => void;
  /** Drives the Live Trades menu item's label — shows
   *  "Live Trades" when false, "Hide Live Trades" when true. */
  isLiveTradesOpen?: boolean;
  /** When wired (Video / STAGE only), the menu shows a "Live Trades"
   *  item that toggles the buy/sell feed column on the right edge
   *  of the video. */
  onToggleLiveTrades?: () => void;
  /** Opens the Transfer Host picker — current host only. The
   *  picker lets them pick a co-host and confirm. */
  onOpenTransferHost?: () => void;
  /** Opens the Hand Off & Leave picker — current host only. The
   *  picker lets them pick a co-host, confirm, and exit the room. */
  onOpenHandOffLeave?: () => void;
  /** Current state of the room's Max AI Co-Pilot toggle. When true,
   *  the Co-Pilot orb is in the room (audio side: cohost tile;
   *  video side: corner orb). Drives the menu item's checkmark +
   *  label. */
  coPilotEnabled?: boolean;
  /** Flip the Co-Pilot toggle for this room. When provided, the
   *  menu surfaces a "Max AI Co-Pilot" item (hosts only — the
   *  caller gates this). Calls into the PUT /api/streams/{id}/
   *  copilot endpoint which spawns / stops the bot AND broadcasts
   *  the new state to every viewer. */
  onToggleCoPilot?: (next: boolean) => void | Promise<void>;
  /** Opens the `<MaxAILoreModal />` so the host can edit the
   *  room-scoped lore (`coPilotContext`) mid-stream. Only renders
   *  the menu item when this handler is wired AND `coPilotEnabled`
   *  is true (no point editing lore for an inactive Max). The
   *  modal save handler is owned by the parent — it POSTs to
   *  the same `/api/streams/{id}/copilot` endpoint the toggle
   *  uses. */
  onOpenMaxLoreEditor?: () => void;
  /** Optional trigger overrides so non-live-room callers (e.g. the
   *  launchpad detail modal's Trading View title bar) can keep their
   *  own button styling while reusing this exact menu + items. They
   *  default to the live-room ⋯ button when omitted. A wrapper override
   *  MUST keep `relative` so the dropdown still positions correctly. */
  triggerWrapperClassName?: string;
  triggerClassName?: string;
  triggerContent?: React.ReactNode;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [shareCopied, setShareCopied] = useState(false);
  // When Share Space fires the composer path, this opens Sigma's
  // own CreatePostModal pre-filled with the room link so the user
  // can add a personal note and post to their own timeline.
  const [shareComposeOpen, setShareComposeOpen] = useState(false);
  // Local mute-all state — flips between "Mute" and "Unmute" so a
  // single menu item replaces the previous pair. Real backend mute
  // state will replace this when LiveKit-backed mute APIs land;
  // for now the local flag drives the label and the matching
  // parent callback fires on tap.
  const [allMuted, setAllMuted] = useState(false);
  const onLeave = () => router.push("/streams");

  // Pre-filled body for the share-to-timeline composer. Built once
  // per render so the composer always sees the current title + url.
  const shareInviteBody = useMemo(() => {
    const origin =
      typeof window !== "undefined" ? window.location.origin : "";
    return `Join my Space: ${title} ${origin}/streams/${streamId}`;
  }, [title, streamId]);

  // Mute / Unmute item gating — visible only for on-stage
  // participants (creator, co-hosts, speakers — i.e. anyone with
  // `isHost` true) AND only in Audio mode. Hidden completely in
  // Video / Stage mode and for listeners.
  const showMuteControls = isHost && viewMode === "AUDIO";
  // Toggle is enabled if EITHER callback is wired in (so the user
  // can fire at least one direction). Disabled if neither.
  const canToggleMute = !!muteAllSpeakers || !!unmuteAllSpeakers;
  const onToggleMuteAll = () => {
    if (allMuted) {
      if (unmuteAllSpeakers) void unmuteAllSpeakers();
      setAllMuted(false);
    } else {
      if (muteAllSpeakers) void muteAllSpeakers();
      setAllMuted(true);
    }
  };

  // Share — opens Sigma's OWN post composer pre-filled with the
  // room link so the user can post the invite directly to their
  // Sigma timeline (rather than handing it off to the OS share
  // sheet for an external app). On desktop browsers a clipboard
  // copy is the fallback so non-mobile users can still grab the
  // link and paste it elsewhere if they prefer.
  const onShare = async () => {
    // Desktop = `lg` breakpoint or wider. Sigma's mobile live-room
    // chrome is the primary surface for this menu, but on desktop
    // the user might be in a wider context where the post composer
    // isn't the natural action — copy to clipboard instead.
    const isDesktop =
      typeof window !== "undefined" &&
      window.matchMedia("(min-width: 1024px)").matches;

    if (isDesktop) {
      try {
        if (navigator?.clipboard?.writeText) {
          await navigator.clipboard.writeText(shareInviteBody);
          setShareCopied(true);
          window.setTimeout(() => setShareCopied(false), 1800);
        }
      } catch {
        /* clipboard may be blocked — ignore */
      }
      return;
    }

    // Mobile path — open Sigma's CreatePostModal pre-filled with
    // the invite body. The user can add a personal note, then post
    // straight to their timeline.
    setShareComposeOpen(true);
  };

  // Shared classes for a regular menuitem button (non-destructive).
  const itemBase =
    "w-full text-left px-3 py-2 text-[13px] font-semibold transition";
  const itemEnabled = "text-ink-100 hover:bg-ink-800";
  const itemDisabled = "text-ink-500 cursor-not-allowed";

  return (
    <div className={triggerWrapperClassName ?? "relative shrink-0 mt-0.5"}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="Room options"
        title="Options"
        className={
          triggerClassName ??
          "h-8 w-8 rounded-full inline-flex items-center justify-center text-ink-300 hover:text-white hover:bg-ink-800 transition"
        }
      >
        {triggerContent ?? (
          <span className="text-[18px] leading-none font-bold tracking-tight">⋯</span>
        )}
      </button>
      {open && (
        <>
          <div
            className="fixed inset-0 z-40"
            onClick={() => setOpen(false)}
            aria-hidden
          />
          <div
            role="menu"
            // Stronger border so the panel reads clearly against any
            // background — 2px ring at white/25 plus a subtle inset
            // highlight to lift it off the page.
            className="absolute right-0 top-full mt-1 z-50 min-w-[200px] rounded-xl border-2 border-white/25 bg-ink-800 backdrop-blur-md shadow-2xl py-1"
            style={{
              boxShadow:
                "0 12px 28px rgba(0, 0, 0, 0.55), inset 0 0 0 1px rgba(255, 255, 255, 0.05)",
            }}
          >
            {/* Spec order, top → bottom:
                  1. Host Info
                  2. Read Super Chats (toggle)
                  3. Requests (host only, with count + green dot)
                  4. Mute All Speakers (Audio + on-stage only)
                  5. Share Space
                  6. Edit Title (creator only)
                  7. End Space (red, creator) / Leave Space (else)
                Items render conditionally — anything without its
                wired-in handler / role gate just drops out of the
                stack and the surrounding dividers collapse. The
                "Allow listeners to speak" item is intentionally
                NOT here (the request system already covers that
                flow). */}

            {/* 1. Host Info — surfaces the HostInfoPanel modal. */}
            {onTapHostInfo && (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setOpen(false);
                  onTapHostInfo();
                }}
                className={cn(itemBase, itemEnabled)}
              >
                Host Info
              </button>
            )}

            {/* 2. Read Super Chats Aloud — checkbox-style toggle. */}
            {toggleReadAloud && (
              <>
                {onTapHostInfo && (
                  <div
                    className="my-1 mx-2 h-px bg-white/10"
                    role="separator"
                    aria-hidden
                  />
                )}
                <button
                  type="button"
                  role="menuitemcheckbox"
                  aria-checked={!!readAloudEnabled}
                  onClick={() => {
                    setOpen(false);
                    toggleReadAloud();
                  }}
                  className={cn(
                    itemBase,
                    itemEnabled,
                    "flex items-center gap-2"
                  )}
                >
                  <span className="flex-1">Read Super Chats Aloud</span>
                  <span
                    aria-hidden
                    className={cn(
                      "inline-flex items-center justify-center h-5 min-w-[34px] px-2 rounded-full text-[10px] font-extrabold uppercase tracking-wider transition",
                      readAloudEnabled
                        ? "bg-green-500/20 text-green-300 border border-green-500/40"
                        : "bg-ink-800 text-ink-400 border border-ink-700"
                    )}
                  >
                    {readAloudEnabled ? "On" : "Off"}
                  </span>
                </button>
              </>
            )}

            {/* 2.5. Super Chat Ticker — Video / STAGE mode only.
                Independent toggle that runs the typewriter banner
                across the top of the video when Σ is tapped. Hidden
                in Audio mode (no video to type across). */}
            {toggleSuperChatTicker && viewMode === "STAGE" && (
              <button
                type="button"
                role="menuitemcheckbox"
                aria-checked={!!superChatTickerEnabled}
                onClick={() => {
                  setOpen(false);
                  toggleSuperChatTicker();
                }}
                className={cn(
                  itemBase,
                  itemEnabled,
                  "flex items-center gap-2"
                )}
              >
                <span className="flex-1">Super Chat Ticker</span>
                <span
                  aria-hidden
                  className={cn(
                    "inline-flex items-center justify-center h-5 min-w-[34px] px-2 rounded-full text-[10px] font-extrabold uppercase tracking-wider transition",
                    superChatTickerEnabled
                      ? "bg-green-500/20 text-green-300 border border-green-500/40"
                      : "bg-ink-800 text-ink-400 border border-ink-700"
                  )}
                >
                  {superChatTickerEnabled ? "On" : "Off"}
                </span>
              </button>
            )}

            {/* 2.6. Max AI Co-Pilot — host-only toggle for joining /
                removing Max from this room mid-stream. Calls into
                PUT /api/streams/{id}/copilot, which (a) flips the
                DB flag, (b) spawns / stops the LiveKit bot if the
                stream is currently LIVE, and (c) broadcasts the
                new state to every viewer over Supabase realtime so
                the orb + cohost tile flip immediately.
                Mirrors the create-space-modal toggle so hosts who
                skipped Max at create time can enable him mid-stream
                — and vice versa. */}
            {onToggleCoPilot && isHost && (
              <button
                type="button"
                role="menuitemcheckbox"
                aria-checked={!!coPilotEnabled}
                onClick={() => {
                  setOpen(false);
                  void onToggleCoPilot(!coPilotEnabled);
                }}
                className={cn(
                  itemBase,
                  itemEnabled,
                  "flex items-center gap-2"
                )}
              >
                <span className="flex-1">Max AI Co-Pilot</span>
                <span
                  aria-hidden
                  className={cn(
                    "inline-flex items-center justify-center h-5 min-w-[34px] px-2 rounded-full text-[10px] font-extrabold uppercase tracking-wider transition",
                    coPilotEnabled
                      ? "bg-green-500/20 text-green-300 border border-green-500/40"
                      : "bg-ink-800 text-ink-400 border border-ink-700"
                  )}
                >
                  {coPilotEnabled ? "On" : "Off"}
                </span>
              </button>
            )}

            {/* 2.7. Edit Max AI Lore — opens the MaxAILoreModal
                (bottom drawer) so the host can update the room-
                scoped lore (`coPilotContext`) mid-stream. Only
                renders when Co-Pilot is already ON — the flip-on
                flow has its OWN lore-collection step driven by
                the toggle item above (tapping the toggle to ON
                opens the same drawer with intent="enable"; saving
                there does the actual spawn + lore write in one
                PUT). So this item is purely for editing lore
                while Max is already active. */}
            {onOpenMaxLoreEditor && isHost && coPilotEnabled && (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setOpen(false);
                  onOpenMaxLoreEditor();
                }}
                className={cn(
                  itemBase,
                  itemEnabled,
                  "flex items-center gap-2"
                )}
              >
                <span className="flex-1">Edit Max AI Lore</span>
                <span
                  aria-hidden
                  className="text-[10px] uppercase tracking-wider text-green-300/70 font-bold"
                >
                  Edit
                </span>
              </button>
            )}

            {/* 3. Requests — host-side only. Renders only when a
                wired-in onOpenRequests callback exists. */}
            {isHost && onOpenRequests && (
              <>
                <div
                  className="my-1 mx-2 h-px bg-white/10"
                  role="separator"
                  aria-hidden
                />
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setOpen(false);
                    onOpenRequests();
                  }}
                  className={cn(
                    itemBase,
                    itemEnabled,
                    "flex items-center gap-2"
                  )}
                >
                  <span className="flex-1">Requests</span>
                  {(pendingRequestsCount ?? 0) > 0 && (
                    <>
                      <span
                        aria-hidden
                        className="inline-block h-2 w-2 rounded-full bg-green-400"
                        style={{
                          boxShadow:
                            "0 0 6px rgba(74, 222, 128, 0.85), 0 0 12px rgba(74, 222, 128, 0.45)",
                        }}
                      />
                      <span className="text-[11px] font-extrabold tabular-nums text-green-300">
                        {pendingRequestsCount}
                      </span>
                    </>
                  )}
                </button>
              </>
            )}

            {/* 4. Mute All Speakers — Audio + on-stage only. Label
                flips between Mute / Unmute based on local toggle. */}
            {showMuteControls && (
              <>
                <div
                  className="my-1 mx-2 h-px bg-white/10"
                  role="separator"
                  aria-hidden
                />
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setOpen(false);
                    onToggleMuteAll();
                  }}
                  disabled={!canToggleMute}
                  className={cn(
                    itemBase,
                    canToggleMute ? itemEnabled : itemDisabled
                  )}
                >
                  {allMuted ? "Unmute All Speakers" : "Mute All Speakers"}
                </button>
              </>
            )}

            {/* 5. Share Space — always available. */}
            <div
              className="my-1 mx-2 h-px bg-white/10"
              role="separator"
              aria-hidden
            />
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                void onShare();
              }}
              className={cn(itemBase, itemEnabled)}
            >
              {shareCopied ? "Link copied!" : "Share Space"}
            </button>

            {/* 6. Edit Title — creator only. Replaces the pencil
                icon that used to sit next to the title. */}
            {onEditTitle && (
              <>
                <div
                  className="my-1 mx-2 h-px bg-white/10"
                  role="separator"
                  aria-hidden
                />
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setOpen(false);
                    onEditTitle();
                  }}
                  className={cn(
                    itemBase,
                    itemEnabled,
                    "flex items-center gap-2"
                  )}
                >
                  <Pencil size={13} className="text-ink-300" />
                  <span className="flex-1">Edit Title</span>
                </button>
              </>
            )}

            {/* 6.4. TA (Technical Analysis) — Video / STAGE only.
                Surfaces a vertical column of 4 chart-tool buttons
                (Fibonacci, Trend Line, Moving Average, RSI) on the
                left edge of the video. Hidden in other modes since
                there's no chart to annotate there. */}
            {isHost && onToggleTA && viewMode === "STAGE" && (
              <>
                <div
                  className="my-1 mx-2 h-px bg-white/10"
                  role="separator"
                  aria-hidden
                />
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setOpen(false);
                    onToggleTA();
                  }}
                  className={cn(
                    itemBase,
                    itemEnabled,
                    "flex items-center gap-2"
                  )}
                >
                  <LineChart size={13} className="text-ink-300" />
                  <span className="flex-1">
                    {isTAOpen ? "Hide TA Tools" : "TA"}
                  </span>
                </button>
              </>
            )}

            {/* 6.4b. Live Trades — Video / STAGE only.
                Surfaces a vertical column of recent buy/sell amounts
                in the top-right of the video, mirroring the TA tools
                column on the left. Hidden in other modes for the
                same reason as TA — there's no chart to pair the
                feed with. */}
            {isHost && onToggleLiveTrades && viewMode === "STAGE" && (
              <>
                <div
                  className="my-1 mx-2 h-px bg-white/10"
                  role="separator"
                  aria-hidden
                />
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setOpen(false);
                    onToggleLiveTrades();
                  }}
                  className={cn(
                    itemBase,
                    itemEnabled,
                    "flex items-center gap-2"
                  )}
                >
                  <Repeat2 size={13} className="text-ink-300" />
                  <span className="flex-1">
                    {isLiveTradesOpen ? "Hide Live Trades" : "Live Trades"}
                  </span>
                </button>
              </>
            )}

            {/* 6.5. Full Screen — Video / STAGE mode only. The audio
                modal on desktop is already a focused, single-frame
                experience; expanding it to fill the viewport adds
                whitespace without showing more useful content, so
                the menuitem is hidden in AUDIO mode entirely.
                Mobile + desktop both behave the same way. */}
            {onToggleFullScreen && viewMode !== "AUDIO" && (
              <>
                <div
                  className="my-1 mx-2 h-px bg-white/10"
                  role="separator"
                  aria-hidden
                />
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setOpen(false);
                    onToggleFullScreen(!isFullScreen);
                  }}
                  className={cn(
                    itemBase,
                    itemEnabled,
                    "flex items-center gap-2"
                  )}
                >
                  {isFullScreen ? (
                    <Minimize2 size={13} className="text-ink-300" />
                  ) : (
                    <Maximize2 size={13} className="text-ink-300" />
                  )}
                  <span className="flex-1">
                    {isFullScreen ? "Exit Full Screen" : "Full Screen"}
                  </span>
                </button>
              </>
            )}

            {/* Transfer Host + Hand Off & Leave used to live here.
                They've been moved to the bottom of the HostInfoPanel
                modal so the host's transfer-control surface lives
                with their identity / wallets / referral info instead
                of being mixed into the room-actions menu. The
                MobileLiveLayout still owns `transferPickerMode`
                state + the picker render — HostInfoPanel just calls
                `onOpenTransferHost` / `onOpenHandOffLeave` to flip
                this menu's adjacent state. */}

            {/* 7. End Space (red, current host only) / Leave Space
                (everyone else) — destructive action sits at the
                bottom. After a host transfer the original creator
                falls back to "Leave Space" since they're no longer
                the current host. */}
            <div
              className="my-1 mx-2 h-px bg-white/10"
              role="separator"
              aria-hidden
            />
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                if (isCurrentHost) {
                  if (!busy) void endSpace();
                } else {
                  onLeave();
                }
              }}
              disabled={isCurrentHost && busy}
              className={cn(
                itemBase,
                isCurrentHost
                  ? "text-red-400 hover:bg-red-500/10"
                  : itemEnabled,
                isCurrentHost && busy && "opacity-40 cursor-not-allowed"
              )}
            >
              {isCurrentHost ? "End Space" : "Leave Space"}
            </button>
          </div>
        </>
      )}

      {/* Sigma post composer pre-filled with the room invite link.
          Mounts only when the user taps Share Space on a mobile
          viewport. Uses CreatePostModal's existing `initialDraft`
          slot to seed the body — the synthetic `id` keeps it from
          colliding with any real saved-draft entry.
          Gated on `shareComposeOpen` so the lazy chunk is only
          fetched when the user actually opens the composer; before
          that, neither the modal nor its bundle are loaded. */}
      {shareComposeOpen && (
        <Suspense fallback={null}>
          <CreatePostModal
            open
            onClose={() => setShareComposeOpen(false)}
            initialDraft={{
              id: `__share-space:${streamId}`,
              body: shareInviteBody,
            }}
          />
        </Suspense>
      )}
    </div>
  );
}

/* ── Speak / video request UI (host-side) ─────────────────────────── */

// Top-of-screen notification banner shown to hosts when an audience
// member taps "Request to Speak" / "Request Video". Picks the most
// recent pending request that the host hasn't dismissed from this
// banner yet. Dismissing the banner doesn't decline the request —
// the request stays in the Requests panel until accepted/declined.
function SpeakRequestBanner({
  requests,
  dismissedIds,
  onAccept,
  onDecline,
  onDismissBanner,
  onOpenAll,
  inline,
  viewMode,
}: {
  requests: SpeakRequest[];
  dismissedIds: Set<string>;
  onAccept: (userId: string) => Promise<void>;
  onDecline: (userId: string) => Promise<void>;
  onDismissBanner: (userId: string) => void;
  onOpenAll: () => void;
  /** When true, the banner renders inline (no absolute top-of-screen
   *  positioning) so it can sit inside another container — currently
   *  used by the chat drawer's Chat tab to surface pending requests
   *  above the Chat / Ticker tab row. */
  inline?: boolean;
  /** Active room view mode — drives the banner copy. We deliberately
   *  do NOT use the per-request `kind` field, because the room mode
   *  can flip between Audio and Video while requests are still in the
   *  queue — the host wants to see what the requester would actually
   *  be granted RIGHT NOW. */
  viewMode?: ViewMode;
}) {
  // Pick the newest pending request the host hasn't already dismissed
  // from this banner.
  const visible = useMemo(() => {
    const candidates = requests.filter((r) => !dismissedIds.has(r.userId));
    if (candidates.length === 0) return null;
    return [...candidates].sort((a, b) => b.requestedAt - a.requestedAt)[0];
  }, [requests, dismissedIds]);

  if (!visible) return null;
  const extraCount = requests.length - 1;
  // Copy is driven by the CURRENT room mode, not the request's
  // original kind. Audio rooms grant a mic seat ("wants to speak");
  // Video / STAGE rooms grant a camera seat ("wants to join video").
  // Falling back to the per-request kind keeps things sane when the
  // viewMode prop isn't passed in.
  const isVideo = viewMode
    ? viewMode === "STAGE"
    : visible.kind === "video";

  // Wrapper styles depend on placement:
  //  • inline (chat drawer)   → flush horizontal padding, no absolute
  //                             positioning, no big drop shadow.
  //  • absolute (legacy top)  → original z-[110] floating layout.
  const wrapperClass = inline
    ? "px-3 pt-1 pb-2"
    : "absolute left-2 right-2 z-[110] pointer-events-auto";
  const wrapperStyle = inline
    ? undefined
    : {
        top: `calc(max(env(safe-area-inset-top), ${TOP_BAR_MIN_INSET_PX}px) + 8px)`,
      };

  return (
    <div className={wrapperClass} style={wrapperStyle} role="alert">
      <div
        className="rounded-2xl border-2 border-white/25 bg-ink-950/95 backdrop-blur-md shadow-2xl px-3 py-2.5"
        style={{
          boxShadow:
            "0 12px 28px rgba(0, 0, 0, 0.55), inset 0 0 0 1px rgba(255, 255, 255, 0.05)",
        }}
      >
        <div className="flex items-center gap-2.5">
          {visible.avatarUrl ? (
            /* eslint-disable-next-line @next/next/no-img-element */
            <img
              src={visible.avatarUrl}
              alt={visible.username}
              className="h-9 w-9 rounded-avatar object-cover bg-ink-800 ring-1 ring-white/20 shrink-0"
            />
          ) : (
            <div className="h-9 w-9 rounded-full bg-ink-700 inline-flex items-center justify-center text-white font-bold text-sm shrink-0">
              {visible.username.slice(0, 1).toUpperCase()}
            </div>
          )}
          <div className="flex-1 min-w-0">
            <div className="text-[13px] font-bold text-white truncate">
              {visible.displayName ?? `@${visible.username}`}
            </div>
            <div className="text-[11px] text-ink-300 truncate">
              {isVideo ? "wants to join video" : "wants to speak"}
              {extraCount > 0 && (
                <>
                  {" · "}
                  <button
                    type="button"
                    onClick={onOpenAll}
                    className="text-green-300 hover:text-green-200 underline-offset-2 hover:underline"
                  >
                    +{extraCount} more
                  </button>
                </>
              )}
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => {
                onDismissBanner(visible.userId);
                void onDecline(visible.userId);
              }}
              className="h-8 px-2.5 rounded-md border border-ink-600 text-ink-200 text-[11px] font-bold uppercase tracking-wider hover:bg-ink-800 transition"
            >
              Decline
            </button>
            <button
              type="button"
              onClick={() => {
                onDismissBanner(visible.userId);
                void onAccept(visible.userId);
              }}
              className="h-8 px-2.5 rounded-md bg-green-500 hover:bg-green-400 text-black text-[11px] font-extrabold uppercase tracking-wider transition"
              style={{
                boxShadow:
                  "0 0 10px rgba(74, 222, 128, 0.45), 0 0 20px rgba(74, 222, 128, 0.25)",
              }}
            >
              Accept
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ── Transfer Host picker ────────────────────────────────────────────
   Two-step centered modal: list of co-hosts → confirmation. The mode
   prop drives both the title and the confirmation copy:
     • "transfer" — "Transfer Host" / "You'll stay in the space as a
                    co-host."
     • "handoff"  — "Hand Off & Leave" / "You'll leave the space
                    immediately after the transfer."
   Either way the original creator's profile post + recording
   attribution (which lives on Stream.creatorId in the DB) is NEVER
   touched — only the in-room runtime "current host" identity flips.
   Listeners can never reach this picker (the menu items that open
   it are gated on isCurrentHost). */
export function TransferHostPicker({
  mode,
  coHosts,
  onClose,
  onConfirm,
}: {
  mode: "transfer" | "handoff";
  coHosts: MobileHost[];
  onClose: () => void;
  onConfirm: (target: MobileHost) => void | Promise<void>;
}) {
  // Two-step state — null = pick from list, host = confirm transfer.
  const [selected, setSelected] = useState<MobileHost | null>(null);
  const [busy, setBusy] = useState(false);

  const title = mode === "transfer" ? "Transfer Host" : "Hand Off & Leave";
  const verbLine =
    mode === "transfer"
      ? "Make this co-host the new host. You'll stay in the space as a co-host."
      : "Make this co-host the new host. You'll leave the space immediately.";
  const confirmCta = mode === "transfer" ? "Transfer Host" : "Hand Off & Leave";

  return (
    <div
      className="fixed inset-0 z-[140] flex items-center justify-center px-4 pointer-events-none"
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <button
        type="button"
        aria-label="Cancel"
        onClick={onClose}
        className="absolute inset-0 bg-black/70 backdrop-blur-sm cursor-default pointer-events-auto"
      />
      <div
        className="relative w-full max-w-[400px] pointer-events-auto rounded-2xl border-2 border-white/15 bg-ink-800 px-5 py-5 max-h-[80vh] flex flex-col"
        style={{
          boxShadow:
            "0 24px 60px rgba(0, 0, 0, 0.7), inset 0 0 0 1px rgba(255, 255, 255, 0.05)",
        }}
      >
        {/* Header */}
        <div className="flex items-center gap-2 mb-3 shrink-0">
          {selected && (
            <button
              type="button"
              onClick={() => setSelected(null)}
              aria-label="Back to list"
              className="h-7 w-7 -ml-1 rounded-full inline-flex items-center justify-center text-ink-300 hover:text-white hover:bg-ink-800 transition"
            >
              <ChevronDown size={14} className="rotate-90" />
            </button>
          )}
          <h2 className="text-[15px] font-extrabold text-white tracking-tight flex-1">
            {title}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="h-7 w-7 rounded-full inline-flex items-center justify-center text-ink-300 hover:text-white hover:bg-ink-800 transition"
          >
            <X size={14} />
          </button>
        </div>

        {/* List or confirmation */}
        {!selected ? (
          coHosts.length === 0 ? (
            <div className="text-[13px] text-ink-300 text-center py-8 shrink-0">
              No co-hosts available. Promote a speaker to co-host first.
            </div>
          ) : (
            <>
              <p className="text-[12px] text-ink-300 mb-3 shrink-0 leading-snug">
                {verbLine}
              </p>
              <ul className="flex-1 min-h-0 overflow-y-auto -mx-1">
                {coHosts.map((host) => (
                  <li key={host.userId}>
                    <button
                      type="button"
                      onClick={() => setSelected(host)}
                      className="w-full flex items-center gap-3 px-2 py-2 rounded-xl hover:bg-ink-800/70 transition text-left"
                    >
                      {host.avatarUrl ? (
                        /* eslint-disable-next-line @next/next/no-img-element */
                        <img
                          src={host.avatarUrl}
                          alt=""
                          loading="lazy"
                          decoding="async"
                          className="h-10 w-10 rounded-xl object-cover bg-ink-800 ring-1 ring-white/15"
                        />
                      ) : (
                        <div className="h-10 w-10 rounded-xl bg-ink-700 inline-flex items-center justify-center text-white font-extrabold text-sm ring-1 ring-white/15">
                          {host.username.slice(0, 1).toUpperCase()}
                        </div>
                      )}
                      <div className="flex-1 min-w-0">
                        <div className="text-[13px] font-extrabold text-white truncate">
                          {host.displayName ?? `@${host.username}`}
                        </div>
                        <div className="text-[11px] text-ink-300 truncate">
                          @{host.username}
                          <span className="ml-1.5 text-[10px] uppercase tracking-widest text-ink-500 font-extrabold">
                            Co-host
                          </span>
                        </div>
                      </div>
                      <span className="text-[11px] uppercase tracking-widest text-green-400 font-extrabold">
                        Select
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )
        ) : (
          <div className="flex flex-col items-center text-center py-2">
            {selected.avatarUrl ? (
              /* eslint-disable-next-line @next/next/no-img-element */
              <img
                src={selected.avatarUrl}
                alt=""
                className="h-16 w-16 rounded-2xl object-cover bg-ink-800 ring-2 ring-green-400/50"
              />
            ) : (
              <div className="h-16 w-16 rounded-2xl bg-ink-700 inline-flex items-center justify-center text-white font-extrabold text-xl ring-2 ring-green-400/50">
                {selected.username.slice(0, 1).toUpperCase()}
              </div>
            )}
            <div className="mt-3 text-[15px] font-extrabold text-white">
              {selected.displayName ?? `@${selected.username}`}
            </div>
            <div className="text-[12px] text-ink-300">
              @{selected.username}
            </div>
            <p className="mt-3 text-[12px] text-ink-200 leading-snug">
              {mode === "transfer"
                ? "They'll become the new host. You'll stay in the space as a co-host."
                : "They'll become the new host. You'll leave the space immediately."}
            </p>
            <p className="mt-2 text-[10px] uppercase tracking-widest text-ink-500 font-extrabold">
              The original creator's post and recording stay attributed to them.
            </p>

            <div className="mt-4 w-full flex items-center gap-2">
              <button
                type="button"
                onClick={() => setSelected(null)}
                disabled={busy}
                className="flex-1 h-11 rounded-xl border-2 border-ink-600 text-ink-100 text-[13px] font-extrabold uppercase tracking-wider hover:bg-ink-800 transition disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={async () => {
                  if (busy) return;
                  setBusy(true);
                  try {
                    await onConfirm(selected);
                  } finally {
                    setBusy(false);
                  }
                }}
                disabled={busy}
                className="flex-1 h-11 rounded-xl bg-green-500 hover:bg-green-400 text-black text-[13px] font-extrabold uppercase tracking-wider transition disabled:opacity-50"
                style={{
                  boxShadow:
                    "0 0 12px rgba(74, 222, 128, 0.5), 0 0 24px rgba(74, 222, 128, 0.3)",
                }}
              >
                {busy ? "Working…" : confirmCta}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

// Full-list view of every pending speak/video request. Opened from
// the 3-dot menu's "Requests" item. Accepts and declines fire the
// same parent callbacks as the inline banner; the panel auto-closes
// when the list drains to empty.
export function RequestsPanel({
  requests,
  onAccept,
  onDecline,
  onClose,
  viewMode,
  withRolePicker = false,
}: {
  requests: SpeakRequest[];
  /** Accept handler. When `withRolePicker` is on, the second arg
   *  carries the chosen seat ("speaker" / "cohost"); otherwise it's
   *  undefined and the caller grants the seat matching the request
   *  kind (legacy live-room behavior). */
  onAccept: (userId: string, role?: StageRole) => void | Promise<void>;
  onDecline: (userId: string) => void | Promise<void>;
  onClose: () => void;
  /** Active room view mode — drives the per-row "wants to speak"
   *  vs "wants to join video" copy. Same rationale as the inline
   *  banner: hosts see what would actually be granted right now. */
  viewMode?: ViewMode;
  /** When true, tapping Accept expands the row into a "Speaker" /
   *  "Co-host" choice (launchpad). When false (live rooms) Accept is
   *  a single button that grants the seat matching the request. */
  withRolePicker?: boolean;
}) {
  // Auto-close when the parent has drained the list.
  useEffect(() => {
    if (requests.length === 0) onClose();
  }, [requests.length, onClose]);

  // Which row (if any) has its Accept expanded into the Speaker /
  // Co-host choice. Only one row picks at a time. Reset when the
  // underlying list changes so a drained/replaced row never keeps a
  // stale picker open.
  const [pickerFor, setPickerFor] = useState<string | null>(null);

  return (
    <div
      className="fixed inset-0 z-[125] flex items-start justify-center pt-16 px-4 bg-black/70 backdrop-blur-sm"
      onClick={onClose}
      role="presentation"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-sm rounded-2xl border-2 border-white/25 bg-ink-800 backdrop-blur-md shadow-2xl overflow-hidden"
        style={{
          boxShadow:
            "0 12px 28px rgba(0, 0, 0, 0.55), inset 0 0 0 1px rgba(255, 255, 255, 0.05)",
        }}
      >
        {/* Header */}
        <div className="px-4 py-3 flex items-center gap-2 border-b border-white/10">
          <span className="text-[11px] uppercase tracking-widest font-extrabold text-ink-300">
            Requests
          </span>
          <span className="text-[11px] tabular-nums font-bold text-green-300">
            {requests.length}
          </span>
          <span className="flex-1" />
          <button
            type="button"
            onClick={onClose}
            aria-label="Close requests"
            className="h-7 w-7 rounded-full inline-flex items-center justify-center text-ink-300 hover:text-white hover:bg-ink-800 transition"
          >
            <X size={13} />
          </button>
        </div>

        {/* List */}
        <div className="max-h-[60vh] overflow-y-auto py-1">
          {requests.length === 0 ? (
            <div className="px-4 py-6 text-center text-[12px] text-ink-400 italic">
              No pending requests.
            </div>
          ) : (
            <ul>
              {[...requests]
                .sort((a, b) => b.requestedAt - a.requestedAt)
                .map((r) => (
                  <li
                    key={r.userId}
                    className="px-3 py-2 flex items-center gap-2.5 border-b border-white/5 last:border-b-0"
                  >
                    {r.avatarUrl ? (
                      /* eslint-disable-next-line @next/next/no-img-element */
                      <img
                        src={r.avatarUrl}
                        alt={r.username}
                        loading="lazy"
                        decoding="async"
                        className="h-9 w-9 rounded-avatar object-cover bg-ink-800 ring-1 ring-white/20 shrink-0"
                      />
                    ) : (
                      <div className="h-9 w-9 rounded-full bg-ink-700 inline-flex items-center justify-center text-white font-bold text-sm shrink-0">
                        {r.username.slice(0, 1).toUpperCase()}
                      </div>
                    )}
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-1.5">
                        {/* Green-dot indicator: pending = unresolved. */}
                        <span
                          aria-hidden
                          className="inline-block h-2 w-2 rounded-full bg-green-400 shrink-0"
                          style={{
                            boxShadow:
                              "0 0 6px rgba(74, 222, 128, 0.85), 0 0 12px rgba(74, 222, 128, 0.45)",
                          }}
                        />
                        <span className="text-[13px] font-bold text-white truncate">
                          {r.displayName ?? `@${r.username}`}
                        </span>
                      </div>
                      <div className="text-[11px] text-ink-400 truncate">
                        @{r.username} ·{" "}
                        {(viewMode ? viewMode === "STAGE" : r.kind === "video")
                          ? "wants to join video"
                          : "wants to speak"}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {withRolePicker && pickerFor === r.userId ? (
                        // Role choice — replaces Decline/Accept once the
                        // host taps Accept. Picking either seat grants it
                        // and clears the picker.
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              setPickerFor(null);
                              void onAccept(r.userId, "speaker");
                            }}
                            className="h-8 px-2.5 rounded-md border border-green-400/60 bg-green-500/15 text-green-200 text-[11px] font-extrabold uppercase tracking-wider hover:bg-green-500/25 transition"
                          >
                            Speaker
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setPickerFor(null);
                              void onAccept(r.userId, "cohost");
                            }}
                            className="h-8 px-2.5 rounded-md bg-green-500 hover:bg-green-400 text-black text-[11px] font-extrabold uppercase tracking-wider transition"
                          >
                            Co-host
                          </button>
                        </>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() => void onDecline(r.userId)}
                            className="h-8 px-2.5 rounded-md border border-ink-600 text-ink-200 text-[11px] font-bold uppercase tracking-wider hover:bg-ink-800 transition"
                          >
                            Decline
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              if (withRolePicker) {
                                setPickerFor(r.userId);
                              } else {
                                void onAccept(r.userId);
                              }
                            }}
                            className="h-8 px-2.5 rounded-md bg-green-500 hover:bg-green-400 text-black text-[11px] font-extrabold uppercase tracking-wider transition"
                          >
                            Accept
                          </button>
                        </>
                      )}
                    </div>
                  </li>
                ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}

/* ── User profile bottom sheet ────────────────────────────────────── */

// Slides up from the bottom of the live room when any viewer taps a
// PFP in the audience grid. Lightweight preview of the tapped
// user — banner, avatar, display name + @handle, bio, follower
// counts, plus a "View profile" link to the full /profile/[username]
// page. Hosts use the sheet to confirm WHO they're about to grant a
// stage seat to (the actual accept/decline happens from the 3-dot
// menu's Requests panel — this sheet stays purely informational).
//
// Data is fetched lazily on open via /api/users/[username]/profile;
// while the fetch is in flight we render the seed data we already
// have from the audience grid (username + avatar + displayName).
function UserProfileSheet({
  host,
  onClose,
  isHost,
  viewerCanGiftPoints,
  onInviteToSpeak,
  onInviteToCohost,
}: {
  host: MobileHost;
  onClose: () => void;
  /** When true (i.e. the viewer is on stage / the room creator),
   *  the sheet shows the host-only Invite to Speak / Co-host CTAs. */
  isHost?: boolean;
  /** When true the sheet shows a third "Gift Points" CTA that
   *  opens the GiftPointsModal. Independent of isHost — admins can
   *  gift from any room, not just ones they host. */
  viewerCanGiftPoints?: boolean;
  /** Fires when the host taps "Invite to Speak". The parent
   *  (MobileLiveLayout) closes the sheet + sends the invite. */
  onInviteToSpeak?: (host: MobileHost) => void;
  /** Fires when the host taps "Invite to Co-host". Higher-trust
   *  promotion than speaker — co-hosts get equal billing on the
   *  audience grid + can pin/unpin content. */
  onInviteToCohost?: (host: MobileHost) => void;
}) {
  // Local state for the GiftPointsModal — opens on top of the
  // profile sheet, closes back to it. Kept inside the sheet so the
  // gift flow stays contained (no plumbing to MobileLiveLayout).
  const [giftOpen, setGiftOpen] = useState(false);
  const demo = useDemoMode();
  type SheetPost = {
    id: string;
    body: string;
    createdAtIso: string;
    likeCount: number;
    replyCount: number;
    repostCount: number;
  };
  const [profile, setProfile] = useState<{
    username: string;
    displayName: string | null;
    avatarUrl: string | null;
    bannerUrl: string | null;
    bio: string | null;
    followersCount: number;
    followingCount: number;
    referralCount: number;
    streamCount: number;
    postCount: number;
    points: number;
    posts: SheetPost[];
  } | null>(null);

  // Fetch the heavier profile data (banner / bio / follower counts +
  // post / stream / referral / points totals + recent posts) when the
  // sheet first opens for this host. Failures fall through silently —
  // the sheet still renders the seed data passed in.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(
          `/api/users/${encodeURIComponent(host.username)}/profile`,
          { cache: "no-store" }
        );
        if (!res.ok) return;
        const data: {
          profile?: {
            username: string;
            displayName: string | null;
            avatarUrl: string | null;
            bannerUrl: string | null;
            bio: string | null;
            followersCount: number;
            followingCount: number;
            referralCount: number;
            streamCount: number;
            postCount: number;
            points: number;
            posts?: SheetPost[];
          };
        } = await res.json();
        if (cancelled) return;
        if (data.profile) {
          setProfile({
            ...data.profile,
            // Older endpoint deployments may not include `posts` yet
            // — default to an empty list so the feed renders the
            // empty state instead of crashing on `.map`.
            posts: data.profile.posts ?? [],
          });
        }
      } catch {
        /* silently ignore — sheet still renders seed data */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [host.username]);

  // Use fetched values when available, otherwise fall back to the
  // grid's seed values so the sheet has SOMETHING to show during
  // the brief loading window.
  const displayName = profile?.displayName ?? host.displayName;
  const avatarUrl = profile?.avatarUrl ?? host.avatarUrl;
  const bannerUrl = profile?.bannerUrl ?? null;
  const bio = profile?.bio ?? null;

  // Mocked banner — when the user has no uploaded bannerUrl we
  // generate a per-user gradient so each profile card feels distinct.
  // Hash the username into a hue so the same user always gets the same
  // gradient between sessions.
  const hue = useMemo(() => {
    let h = 0;
    for (let i = 0; i < host.username.length; i++) {
      h = (h * 31 + host.username.charCodeAt(i)) % 360;
    }
    return h;
  }, [host.username]);
  const mockedBannerStyle: React.CSSProperties = bannerUrl
    ? {
        backgroundImage: `url(${bannerUrl})`,
        backgroundSize: "cover",
        backgroundPosition: "center",
      }
    : {
        // Three-color radial-on-linear gradient — feels like an
        // abstract album cover, varies by username.
        backgroundImage: `radial-gradient(ellipse at 20% 0%, hsl(${hue}, 70%, 38%) 0%, transparent 55%), radial-gradient(ellipse at 80% 100%, hsl(${(hue + 60) % 360}, 65%, 32%) 0%, transparent 55%), linear-gradient(135deg, hsl(${(hue + 200) % 360}, 45%, 18%) 0%, hsl(${(hue + 280) % 360}, 50%, 12%) 100%)`,
      };

  const router = useRouter();
  const goToFullProfile = () => {
    router.push(`/profile/${host.username}`);
    onClose();
  };

  return (
    <div
      // Outer overlay is fully transparent — the area ABOVE the
      // sheet shows the live space behind it. Only the sheet itself
      // is solid. Taps anywhere outside the sheet dismiss.
      // Bottom-sheet on every viewport: slides up from the bottom
      // edge of its containing block (the live-room modal frame on
      // desktop, the viewport on mobile). Most of the room above
      // stays visible; the sheet just covers the bottom portion +
      // the action bar.
      className="fixed inset-0 z-[130] flex items-end justify-center bg-transparent pointer-events-none"
      role="presentation"
    >
      {/* Outside-tap catcher — invisible but pointer-active layer
          that sits BEHIND the sheet so taps in the live-space area
          dismiss the sheet without obscuring the room visuals. */}
      <div
        className="absolute inset-0 pointer-events-auto"
        onClick={onClose}
        aria-hidden
      />
      <div
        onClick={(e) => e.stopPropagation()}
        // Sheet container — bottom-sheet on all viewports.
        //   • Mobile: tall sheet (~560px / 50vh) since the phone
        //     viewport is the entire surface.
        //   • Desktop: compact bottom-sheet inside the live-room
        //     modal frame. ~40% of the frame's height (380px max,
        //     min 300px) so most of the live room above stays
        //     visible. Same top-rounded chrome on both surfaces —
        //     no centered-modal variant.
        className={cn(
          "relative w-full max-w-md rounded-t-3xl border-t-2 border-white/15 bg-ink-800 shadow-2xl overflow-hidden pointer-events-auto",
          // Mobile: tall bottom-sheet — clamp(420px, 50vh, 560px).
          "h-[min(50vh,560px)] min-h-[420px]",
          // Desktop: ~40% of the modal frame height, capped at
          // 380px so the sticky chrome stays compact and the bio +
          // posts get a small scroll area below the CTAs.
          "lg:max-w-[520px] lg:h-[min(380px,40%)] lg:min-h-[300px]"
        )}
        style={{
          paddingBottom: "env(safe-area-inset-bottom)",
          boxShadow:
            "0 -16px 40px rgba(0, 0, 0, 0.65), inset 0 1px 0 rgba(255, 255, 255, 0.05)",
        }}
        role="dialog"
        aria-label={`Profile: ${displayName ?? host.username}`}
      >
        {/* Drag handle — small white-ish pill at the very top of the
            sheet, signaling that this is a dismissable peek. */}
        <div className="absolute top-0 left-0 right-0 z-10 flex items-center justify-center pt-2 pb-1 pointer-events-none">
          <div className="h-1 w-10 rounded-full bg-white/40" />
        </div>

        {/* Close X — top-right; always accessible regardless of
            scroll position. */}
        <button
          type="button"
          onClick={onClose}
          aria-label="Close profile"
          className="absolute top-2 right-2 z-20 h-7 w-7 rounded-full inline-flex items-center justify-center bg-black/55 backdrop-blur-sm border border-white/15 text-white/85 hover:text-white hover:bg-black/70 transition"
        >
          <X size={12} />
        </button>

        {/* Sheet body — flex column with three regions:
              1. Sticky top chrome (shrink-0): banner + lifted
                 avatar + name + handle + points + stats row.
                 ALWAYS fully visible at a glance — no scrolling
                 needed to see who you're looking at + their key
                 numbers.
              2. Scrollable middle (flex-1 + min-h-0 + overflow):
                 bio + post feed. Lets the user scroll through the
                 long-tail content without losing the chrome.
              3. Sticky footer (shrink-0): host-only Invite CTAs. */}
        <div className="h-full flex flex-col">
          {/* ── Sticky chrome (shrink-0) ─────────────────────────── */}
          <div className="shrink-0">
            {/* Banner — h-36 so the upload / mocked gradient has
                room to breathe before the avatar overlap kicks in.
                Tappable to open the full profile. The bottom-fade
                blends the banner into the sheet body so the avatar
                cutout isn't sitting on a hard color seam. */}
            <button
              type="button"
              onClick={goToFullProfile}
              className="block w-full focus:outline-none focus-visible:ring-2 focus-visible:ring-green-400/40"
              aria-label={`Open ${host.username}'s full profile`}
            >
              <div className="relative h-36 w-full" style={mockedBannerStyle}>
                <div className="absolute inset-x-0 bottom-0 h-12 bg-gradient-to-b from-transparent to-zinc-950" />
              </div>
            </button>

            {/* Avatar — sits ON TOP of the banner via negative top
                margin + an explicit `relative z-10` so the stacking
                context is unambiguous. `-mt-16` lifts the avatar
                64px up over the banner's bottom edge — about
                three-quarters of the avatar overlaps the banner,
                the remainder hangs into the body, matching the
                full profile header. `ring-4 ring-zinc-950` punches
                a clean cutout through the banner so the corners
                read crisply regardless of what's behind. */}
            <div className="relative z-10 px-4 -mt-16">
              <button
                type="button"
                onClick={goToFullProfile}
                className="block h-20 w-20 rounded-xl ring-4 ring-zinc-950 overflow-hidden bg-ink-800 shadow-xl focus:outline-none focus-visible:ring-green-400/60"
                aria-label={`Open ${host.username}'s full profile`}
                style={{
                  // Subtle drop shadow so the lifted avatar reads as
                  // sitting above the banner rather than embedded
                  // in it. Mirrors the same shadow on the real
                  // profile header avatar.
                  boxShadow:
                    "0 6px 16px rgba(0, 0, 0, 0.55), 0 2px 4px rgba(0, 0, 0, 0.35)",
                }}
              >
                {avatarUrl ? (
                  /* eslint-disable-next-line @next/next/no-img-element */
                  <img
                    src={avatarUrl}
                    alt={host.username}
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <div className="h-full w-full inline-flex items-center justify-center text-white font-bold text-2xl">
                    {host.username.slice(0, 1).toUpperCase()}
                  </div>
                )}
              </button>
            </div>

            {/* Name + handle row — full width, with Sigma Points
                anchored to the right so the green Gem + glowing
                count sit on the same horizontal line as the display
                name (matches the points pill placement on the full
                profile header). */}
            <div className="px-4 mt-2 flex items-start gap-3">
              <button
                type="button"
                onClick={goToFullProfile}
                className="flex-1 min-w-0 text-left focus:outline-none focus-visible:underline"
                aria-label={`Open ${host.username}'s full profile`}
              >
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span className="text-lg font-extrabold text-white truncate">
                    {displayName ?? `@${host.username}`}
                  </span>
                  {host.badges && host.badges.length > 0 && (
                    <BadgeRow badges={host.badges} size={14} max={3} />
                  )}
                </div>
                <div className="text-[12px] text-ink-300 truncate">
                  @{host.username}
                </div>
              </button>

              {/* Sigma Points — Gem diamond + glowing green count,
                  same `text-green-400` + green-glow text-shadow as
                  the full profile header. Drop-shadow on the icon
                  matches the same green halo. */}
              <button
                type="button"
                onClick={goToFullProfile}
                title="Sigma Points"
                aria-label="Sigma Points"
                className="shrink-0 inline-flex items-center gap-1.5 mt-1 focus:outline-none focus-visible:underline"
              >
                <Gem
                  size={15}
                  strokeWidth={2}
                  className="text-green-400"
                  style={{
                    filter:
                      "drop-shadow(0 0 5px rgba(74,222,128,0.85)) drop-shadow(0 0 10px rgba(74,222,128,0.45))",
                  }}
                />
                {profile ? (
                  <span
                    className="text-[13px] font-extrabold tabular-nums text-green-400"
                    style={{
                      textShadow:
                        "0 0 6px rgba(74, 222, 128, 0.85), 0 0 12px rgba(74, 222, 128, 0.5)",
                    }}
                  >
                    {formatPoints(profile.points)}
                  </span>
                ) : (
                  <span className="inline-block h-3 w-10 rounded bg-ink-800 animate-pulse" />
                )}
              </button>
            </div>

            {/* Five-cell stat row — Following / Followers / Posts /
                Streams / Referrals — same order + same divider
                treatment as /profile/[username]. */}
            <div className="mx-4 grid grid-cols-5 border-t border-b border-zinc-700 divide-x divide-zinc-700">
              <SheetStat label="Following" value={profile?.followingCount} onTap={goToFullProfile} />
              <SheetStat label="Followers" value={profile?.followersCount} onTap={goToFullProfile} />
              <SheetStat label="Posts" value={profile?.postCount} onTap={goToFullProfile} />
              <SheetStat label="Streams" value={profile?.streamCount} onTap={goToFullProfile} />
              <SheetStat label="Referrals" value={profile?.referralCount} onTap={goToFullProfile} />
            </div>

            {/* CTA row — host-only invite buttons + admin-only Gift
                Points. Renders when the viewer is on stage (host
                actions) OR has the canGiftPoints privilege (gift
                action). Each button is independently gated so an
                admin who isn't a host still sees just Gift Points,
                and a host without admin privileges still sees just
                the invite buttons. */}
            {(isHost || viewerCanGiftPoints) && (
              <div className="px-4 pt-3 pb-2 flex items-center gap-2 flex-wrap">
                {isHost && onInviteToSpeak && (
                  <button
                    type="button"
                    onClick={() => {
                      onInviteToSpeak(host);
                      onClose();
                    }}
                    className="flex-1 min-w-[120px] h-9 rounded-lg bg-green-500 hover:bg-green-400 text-black text-[11px] font-extrabold uppercase tracking-wider inline-flex items-center justify-center gap-1.5 transition"
                    style={{
                      boxShadow:
                        "0 0 10px rgba(74, 222, 128, 0.4), 0 0 18px rgba(74, 222, 128, 0.2)",
                    }}
                  >
                    <Mic size={12} />
                    Invite to Speak
                  </button>
                )}
                {isHost && onInviteToCohost && (
                  <button
                    type="button"
                    onClick={() => {
                      onInviteToCohost(host);
                      onClose();
                    }}
                    className="flex-1 min-w-[120px] h-9 rounded-lg bg-transparent border-2 border-green-400/60 text-green-300 hover:bg-green-400/10 text-[11px] font-extrabold uppercase tracking-wider inline-flex items-center justify-center gap-1.5 transition"
                  >
                    <User size={12} />
                    Invite to Co-host
                  </button>
                )}
                {viewerCanGiftPoints && (
                  <button
                    type="button"
                    onClick={() => setGiftOpen(true)}
                    className="flex-1 min-w-[120px] h-9 rounded-lg bg-transparent border-2 border-emerald-400/60 text-emerald-300 hover:bg-emerald-400/10 text-[11px] font-extrabold uppercase tracking-wider inline-flex items-center justify-center gap-1.5 transition"
                  >
                    <DiamondGlyph size={12} />
                    Gift Points
                  </button>
                )}
              </div>
            )}
          </div>

          {/* ── Scrollable middle (flex-1 + min-h-0 + overflow-y) ──
              Holds the long-tail content — bio + posts. Sized via
              flex-1 min-h-0 so it claims whatever vertical space is
              left over after the sticky chrome above and the
              optional host CTA footer below. */}
          <div className="flex-1 min-h-0 overflow-y-auto">
            {/* Bio — relocated here from above the stats row so the
                chrome above (banner + avatar + name + handle +
                points + stats) stays sticky and a long bio just
                pushes content down inside the scroll area instead
                of pushing the chrome off-screen. */}
            {bio && (
              <div className="px-4 pt-3 pb-1 text-[13px] text-ink-100 leading-snug whitespace-pre-wrap">
                {bio}
              </div>
            )}

            {/* Real post feed — fed by the extended profile endpoint.
                Each card is its own button that opens the post
                detail page. Loading: skeleton row so the height
                doesn't pop. Empty (e.g. fake users in the test
                fixture, or truly post-less accounts): we fall back
                to a small set of mock posts so the sheet always
                feels alive — the goal of this surface is "scrollable
                preview", and a blank empty state breaks that. The
                mock posts route to the full profile on tap so they
                don't 404 against fake post ids. */}
            <div className="px-4 pt-3 pb-4">
              {profile ? (
                // The MOCK_PROFILE_POSTS fallback attributes invented posts
                // (with invented like/reply/repost counts) to whoever's PFP
                // was tapped — including REAL accounts that simply have no
                // posts yet. That puts words in a real user's mouth, so it is
                // demo-only (the viewer's demo switch); a real empty profile
                // now says it's empty.
                profile.posts.length === 0 && demo ? (
                  <div className="space-y-2">
                    {MOCK_PROFILE_POSTS.map((p) => (
                      <SheetPostCard
                        key={p.id}
                        post={p}
                        author={{
                          username: host.username,
                          displayName: displayName ?? null,
                          avatarUrl: avatarUrl ?? null,
                          badges: host.badges,
                        }}
                        // Mock ids aren't real posts — route taps to
                        // the full profile instead so we don't push
                        // the user to a 404.
                        onClose={onClose}
                        forceProfileNav
                      />
                    ))}
                  </div>
                ) : profile.posts.length === 0 ? (
                  // Real account with nothing posted yet — say so rather than
                  // render an empty slab (or, as before, invented posts).
                  <div className="rounded-xl border border-ink-700 bg-ink-800/60 px-3 py-6 text-center text-[12px] text-ink-400">
                    No posts yet.
                  </div>
                ) : (
                  <div className="space-y-2">
                    {profile.posts.map((p) => (
                      <SheetPostCard
                        key={p.id}
                        post={p}
                        author={{
                          username: host.username,
                          displayName: displayName ?? null,
                          avatarUrl: avatarUrl ?? null,
                          badges: host.badges,
                        }}
                        onClose={onClose}
                      />
                    ))}
                  </div>
                )
              ) : (
                <div className="space-y-2">
                  {[0, 1, 2].map((i) => (
                    <div
                      key={i}
                      className="rounded-xl border border-ink-700 bg-ink-800 px-3 py-2.5"
                    >
                      <div className="h-3 w-24 rounded bg-ink-800 animate-pulse" />
                      <div className="mt-2 h-3 w-3/4 rounded bg-ink-800 animate-pulse" />
                      <div className="mt-1.5 h-3 w-1/2 rounded bg-ink-800 animate-pulse" />
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Host-only sticky footer was removed — invite CTAs were
              moved into the sticky chrome (right after the stats
              row) so they're always visible without scrolling. */}
        </div>
      </div>

      {/* Admin-only Gift Points modal — opens on top of the
          profile sheet (z-[80] vs the sheet's lower z-index), so
          the host can hand out engagement points without breaking
          out of the live experience. Closes back to the sheet. */}
      {giftOpen && (
        <GiftPointsModal
          recipient={{
            id: host.userId,
            username: host.username,
            displayName: host.displayName,
          }}
          onClose={() => setGiftOpen(false)}
          onSent={() => {
            // Closing the gift modal is enough — the sheet stays
            // open so the admin can confirm the gift went through
            // by glancing at the recipient's points number, then
            // close the sheet themselves.
          }}
        />
      )}
    </div>
  );
}

/* Single cell of the 5-stat row inside UserProfileSheet. Mirrors the
   StatLink treatment on the full /profile/[username] page — small
   centered number above a uppercase microlabel — but rendered as a
   button so each cell can navigate to the full profile on tap.
   Falls back to a skeleton while the API populates. */
function SheetStat({
  label,
  value,
  onTap,
}: {
  label: string;
  value: number | undefined;
  onTap?: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onTap}
      className="py-2 text-center hover:bg-ink-900/40 transition focus:outline-none focus-visible:bg-ink-900/40"
    >
      {typeof value === "number" ? (
        <div className="text-[14px] font-extrabold tabular-nums text-white leading-none">
          {value.toLocaleString()}
        </div>
      ) : (
        <div className="mx-auto h-3.5 w-8 rounded bg-ink-800 animate-pulse" />
      )}
      <div className="mt-1 text-[9px] uppercase tracking-wider text-ink-400">
        {label}
      </div>
    </button>
  );
}

/* Compact post card rendered in the UserProfileSheet's scrollable
   feed. Mirrors the lightweight PostCard pattern from /profile but
   trimmed for the cramped sheet width (avatar + handle + 2-line
   body + 3-up engagement counts). Tapping a card navigates to the
   post detail page and dismisses the sheet so the user lands in a
   clean view. */
// Mock posts shown in UserProfileSheet's feed when the API returns
// an empty list. Keeps the sheet feeling like a live profile preview
// instead of an empty state — useful in the test fixture where most
// users are fakes, but also covers real accounts with zero posts.
// `id` values are intentionally `mock-*` so consumers can tell them
// apart from real post ids and route taps somewhere safe.
const MOCK_PROFILE_POSTS = [
  {
    id: "mock-1",
    body:
      "shipping daily · founder culture is the only edge that compounds. lock in.",
    createdAtIso: new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString(),
    likeCount: 142,
    replyCount: 11,
    repostCount: 18,
  },
  {
    id: "mock-2",
    body:
      "Hot take: most live audio products fail because they treat hosting as content delivery instead of a fight club for ideas. Sigma flips that.",
    createdAtIso: new Date(Date.now() - 14 * 60 * 60 * 1000).toISOString(),
    likeCount: 87,
    replyCount: 24,
    repostCount: 9,
  },
  {
    id: "mock-3",
    body:
      "Pump.Max launch math + Q&A for builders — going live in 30. Bring your hardest token-design questions.",
    createdAtIso: new Date(Date.now() - 5 * 24 * 60 * 60 * 1000).toISOString(),
    likeCount: 56,
    replyCount: 7,
    repostCount: 12,
  },
];

function SheetPostCard({
  post,
  author,
  onClose,
  forceProfileNav,
}: {
  post: {
    id: string;
    body: string;
    createdAtIso: string;
    likeCount: number;
    replyCount: number;
    repostCount: number;
  };
  author: {
    username: string;
    displayName: string | null;
    avatarUrl: string | null;
    badges?: UserBadge[];
  };
  onClose: () => void;
  /** When true (mock posts in fallback mode), tapping the card
   *  navigates to the user's full profile instead of /posts/[id] —
   *  protects against pushing users into 404s for fake post ids. */
  forceProfileNav?: boolean;
}) {
  const router = useRouter();
  const rel = useMemo(() => {
    const ms = Date.now() - new Date(post.createdAtIso).getTime();
    const m = Math.floor(ms / 60_000);
    if (m < 1) return "now";
    if (m < 60) return `${m}m`;
    const h = Math.floor(m / 60);
    if (h < 24) return `${h}h`;
    const d = Math.floor(h / 24);
    if (d < 7) return `${d}d`;
    const w = Math.floor(d / 7);
    return `${w}w`;
  }, [post.createdAtIso]);

  const onTap = () => {
    if (forceProfileNav) {
      router.push(`/profile/${author.username}`);
    } else {
      router.push(`/posts/${post.id}`);
    }
    onClose();
  };

  // Mock counts for the cells the API doesn't carry yet. Bookmark
  // count varies by post id so the preview doesn't repeat the same
  // number on every card. These are display-only — the sheet is a
  // read-only preview, real engagement happens on the post detail
  // page.
  const bookmarkCount = useMemo(() => {
    let h = 0;
    for (let i = 0; i < post.id.length; i++) {
      h = (h * 31 + post.id.charCodeAt(i)) % 97;
    }
    return h;
  }, [post.id]);

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onTap}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onTap();
        }
      }}
      className="block w-full text-left rounded-xl border border-ink-700 bg-ink-800 px-3 py-2.5 hover:bg-ink-700 transition focus:outline-none focus-visible:ring-1 focus-visible:ring-green-400/40 cursor-pointer"
    >
      {/* Header row — avatar + name + handle + relative time. */}
      <div className="flex items-center gap-2 min-w-0">
        {author.avatarUrl ? (
          /* eslint-disable-next-line @next/next/no-img-element */
          <img
            src={author.avatarUrl}
            alt={author.username}
            loading="lazy"
            decoding="async"
            className="h-6 w-6 rounded-md object-cover bg-ink-800 shrink-0"
          />
        ) : (
          <div className="h-6 w-6 rounded-md bg-ink-700 inline-flex items-center justify-center text-white font-bold text-[10px] shrink-0">
            {author.username.slice(0, 1).toUpperCase()}
          </div>
        )}
        <span className="text-[12px] font-bold text-white truncate">
          {author.displayName ?? `@${author.username}`}
        </span>
        {author.badges && author.badges.length > 0 && (
          <span className="inline-flex items-center shrink-0">
            <BadgeRow badges={author.badges} size={11} max={2} />
          </span>
        )}
        <span className="text-[11px] text-ink-400 shrink-0">·</span>
        <span className="text-[11px] text-ink-400 shrink-0 tabular-nums">
          {rel}
        </span>
      </div>

      {/* Body — 3-line clamp keeps each card compact without
          chopping mid-sentence on the most common short posts. */}
      <div className="mt-1.5 text-[13px] text-ink-100 leading-snug whitespace-pre-wrap line-clamp-3">
        {post.body}
      </div>

      {/* Engagement bar — exact same icon set + order as the real
          PostCard's bottom row: Reply / Repost / Like / Bookmark
          on the left, 3-dot menu pinned to the right. Each cell is
          a `<span>` (not a button) because the entire card is the
          single tap target — taking action on individual icons
          happens on the post detail page where the real PostCard
          lives. We still stop propagation on the 3-dot menu so it
          can grow into a real popover later without firing the
          card's tap. */}
      <div className="mt-2 flex items-center justify-between gap-2 text-ink-400">
        <div className="flex items-center justify-between flex-1 max-w-[260px]">
          <SheetPostAction
            icon={<MessageCircle size={14} />}
            count={post.replyCount}
            label="Reply"
          />
          <SheetPostAction
            icon={<Repeat2 size={14} />}
            count={post.repostCount}
            label="Repost"
          />
          <SheetPostAction
            icon={<Heart size={14} />}
            count={post.likeCount}
            label="Like"
          />
          <SheetPostAction
            icon={<Bookmark size={14} />}
            count={bookmarkCount}
            label="Bookmark"
          />
        </div>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            // No popover wired in the sheet preview yet — taps just
            // bubble to the parent's tap path so the user lands in
            // the full post where the real menu lives.
            onTap();
          }}
          aria-label="More"
          className="shrink-0 inline-flex items-center justify-center h-6 w-6 rounded-full text-ink-400 hover:text-white hover:bg-ink-800 transition"
        >
          <MoreHorizontal size={14} />
        </button>
      </div>
    </div>
  );
}

/** Single icon + count cell inside SheetPostCard's engagement bar.
 *  Mirrors the visual rhythm of the real PostCard's `ActionButton`
 *  (icon on the left, formatted count on the right) without wiring
 *  any per-cell tap handlers — the whole card is one tap target. */
function SheetPostAction({
  icon,
  count,
  label,
}: {
  icon: React.ReactNode;
  count: number;
  label: string;
}) {
  return (
    <span
      className="inline-flex items-center gap-1 text-[11px] tabular-nums"
      aria-label={`${label} ${count}`}
    >
      {icon}
      {count > 0 ? count.toLocaleString() : ""}
    </span>
  );
}

/* ── Invite to Speak toast ────────────────────────────────────────── */

// Surfaces on the INVITED user's screen when a host taps "Invite" on
// their profile sheet. Mirrors X Spaces' invite toast: a small dark
// pill near the top of the room with the host's avatar + name and
// Decline / Accept buttons. Auto-dismisses after 15s if the invitee
// doesn't respond.
//
// In production this would be triggered by a Supabase realtime event
// scoped to the invited user's session; the test page synthesizes
// the same shape locally so the host can preview what listeners see.
export interface InviteToSpeakNotice {
  id: string;
  fromHost: {
    username: string;
    displayName: string | null;
    avatarUrl: string | null;
  };
  /** "speak" → mic seat, "video" → camera seat (legacy alias for
   *  speak in Video / STAGE rooms), "cohost" → co-host promotion
   *  with full pin/mute/share rights. Drives both the verb in the
   *  modal copy and tells the accept handler which seat to grant. */
  kind: "speak" | "video" | "cohost";
  /** The space the invite is for. Surfaces in the modal copy under
   *  the inviter's name so the invitee knows which room they're
   *  being pulled into. Optional for backwards compat with older
   *  callers that don't pass it. */
  spaceTitle?: string;
  /** Epoch ms when the invite arrived — used by the auto-dismiss
   *  timer in the consumer. */
  receivedAt: number;
}

/** Centered invite modal shown on the invitee's screen when a host
 *  taps "Invite to Speak" or "Invite to Co-host" on their profile
 *  sheet. Replaces the old top-of-screen toast — bigger Accept /
 *  Decline buttons, room-title context, and an auto-dismiss timer
 *  (decline at 6s if the invitee hasn't acted). */
function InviteToSpeakToast({
  notice,
  onAccept,
  onDecline,
}: {
  notice: InviteToSpeakNotice;
  onAccept: () => void;
  onDecline: () => void;
}) {
  // Auto-decline timer lives in the parent (MobileLiveLayout's
  // `inviteTimerRef`, fires at 6_000ms and calls
  // `onDeclineSpeakInvite`). Keeping the timer there means the
  // dismiss state and the parent state stay in sync without a
  // double-fire race.

  const verb =
    notice.kind === "cohost"
      ? "co-host"
      : notice.kind === "video"
        ? "go on video"
        : "speak";
  const acceptIcon =
    notice.kind === "cohost" ? (
      <User size={16} />
    ) : notice.kind === "video" ? (
      <Camera size={16} />
    ) : (
      <Mic size={16} />
    );

  return (
    <div
      // Centered overlay — full-viewport inside the live room (or
      // the desktop modal frame, thanks to contained-fixed). Dark
      // backdrop so the modal pops; clicking the backdrop counts
      // as a decline.
      className="fixed inset-0 z-[140] flex items-center justify-center px-4 pointer-events-none"
      role="alert"
      aria-live="polite"
    >
      <button
        type="button"
        aria-label="Decline invite"
        onClick={onDecline}
        className="absolute inset-0 bg-black/70 backdrop-blur-sm cursor-default pointer-events-auto"
      />
      <div
        className="relative w-full max-w-[360px] pointer-events-auto rounded-2xl border-2 border-green-500/50 bg-ink-800 px-5 py-5"
        style={{
          boxShadow:
            "0 24px 60px rgba(0, 0, 0, 0.7), 0 0 24px rgba(74, 222, 128, 0.3), inset 0 0 0 1px rgba(74, 222, 128, 0.1)",
        }}
        role="dialog"
        aria-modal="true"
        aria-label={`Invite from ${notice.fromHost.displayName ?? notice.fromHost.username}`}
      >
        {/* Inviter PFP + name + space title */}
        <div className="flex flex-col items-center text-center">
          {notice.fromHost.avatarUrl ? (
            /* eslint-disable-next-line @next/next/no-img-element */
            <img
              src={notice.fromHost.avatarUrl}
              alt={notice.fromHost.username}
              className="h-16 w-16 rounded-2xl object-cover bg-ink-800 ring-2 ring-green-400/50"
              style={{
                boxShadow:
                  "0 0 12px rgba(74, 222, 128, 0.4), 0 6px 16px rgba(0, 0, 0, 0.55)",
              }}
            />
          ) : (
            <div className="h-16 w-16 rounded-2xl bg-ink-700 inline-flex items-center justify-center text-white font-extrabold text-xl ring-2 ring-green-400/50">
              {notice.fromHost.username.slice(0, 1).toUpperCase()}
            </div>
          )}
          <div className="mt-3 text-[15px] font-extrabold text-white">
            {notice.fromHost.displayName ?? `@${notice.fromHost.username}`}
          </div>
          <div className="mt-0.5 text-[12px] text-ink-300">
            invited you to {verb}
          </div>
          {notice.spaceTitle && (
            <div className="mt-2 px-3 py-1 rounded-full bg-ink-800 border border-ink-700 text-[11px] text-ink-200 max-w-full truncate">
              {notice.spaceTitle}
            </div>
          )}
        </div>

        {/* Two big buttons — Decline (outline) + Accept (solid green) */}
        <div className="mt-4 flex items-center gap-2">
          <button
            type="button"
            onClick={onDecline}
            className="flex-1 h-11 rounded-xl border-2 border-ink-600 text-ink-100 text-[13px] font-extrabold uppercase tracking-wider hover:bg-ink-800 transition"
          >
            Decline
          </button>
          <button
            type="button"
            onClick={onAccept}
            className="flex-1 h-11 rounded-xl bg-green-500 hover:bg-green-400 text-black text-[13px] font-extrabold uppercase tracking-wider inline-flex items-center justify-center gap-1.5 transition"
            style={{
              boxShadow:
                "0 0 12px rgba(74, 222, 128, 0.5), 0 0 24px rgba(74, 222, 128, 0.3)",
            }}
          >
            {acceptIcon}
            Accept
          </button>
        </div>

        {/* Auto-close hint — small footer text so the user knows
            inaction will auto-decline. */}
        <div className="mt-3 text-center text-[10px] uppercase tracking-widest text-ink-500">
          Auto-declines in 6s
        </div>
      </div>
    </div>
  );
}

/* ── "Turn on camera" prompt after a video promotion ─────────────── */

// Surfaces for ~10s on the freshly-promoted user's screen when they
// transition from listener → speaker in Video / STAGE mode and their
// camera is still off. Mirrors the InviteToSpeakToast layout (small
// pill below the TopBar) so the live-room chrome feels consistent
// regardless of which prompt is in flight. One-tap fires the parent's
// `toggleCam` callback; the secondary "Not now" button just dismisses
// the prompt and trusts the user to enable the camera later via the
// action bar's existing camera toggle.
function CameraPromotionPrompt({
  onTurnOn,
  onDismiss,
}: {
  onTurnOn: () => void;
  onDismiss: () => void;
}) {
  return (
    <div
      className="fixed inset-x-3 z-[140] pointer-events-none flex justify-center"
      style={{
        top: `calc(max(env(safe-area-inset-top), ${TOP_BAR_MIN_INSET_PX}px) + 56px)`,
      }}
      role="alert"
      aria-live="polite"
    >
      <div
        className="w-full max-w-md pointer-events-auto rounded-2xl border-2 border-green-500/40 bg-ink-800 px-3 py-2.5"
        style={{
          boxShadow:
            "0 14px 32px rgba(0, 0, 0, 0.6), 0 0 18px rgba(74, 222, 128, 0.22), inset 0 0 0 1px rgba(74, 222, 128, 0.08)",
        }}
      >
        <div className="flex items-center gap-2.5">
          <div
            className="h-9 w-9 rounded-xl bg-green-500/15 inline-flex items-center justify-center text-green-300 shrink-0"
            style={{
              boxShadow:
                "0 0 10px rgba(74, 222, 128, 0.35), 0 0 18px rgba(74, 222, 128, 0.18)",
            }}
            aria-hidden
          >
            <Camera size={16} />
          </div>
          <div className="flex-1 min-w-0">
            <div className="text-[13px] font-bold text-white truncate">
              You're on the stage
            </div>
            <div className="text-[11px] text-ink-300">
              Turn on your camera to share video
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={onDismiss}
              className="h-8 px-2.5 rounded-md border border-ink-600 text-ink-200 text-[11px] font-bold uppercase tracking-wider hover:bg-ink-800 transition"
            >
              Not now
            </button>
            <button
              type="button"
              onClick={onTurnOn}
              className="h-8 px-2.5 rounded-md bg-green-500 hover:bg-green-400 text-black text-[11px] font-extrabold uppercase tracking-wider inline-flex items-center gap-1 transition"
              style={{
                boxShadow:
                  "0 0 10px rgba(74, 222, 128, 0.45), 0 0 20px rgba(74, 222, 128, 0.25)",
              }}
            >
              <Camera size={12} />
              Turn on
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ── Pinned super chats (locked, snap-scroll between 2) ───────────── */

function PinnedSuperChats({
  items,
  onTapItem,
  isHost,
  viewMode,
  topPinnedSuperChatId,
  onTogglePinTop,
  onUnpin,
  onOverlayOnVideo,
  onReport,
  onTextReadout,
}: {
  items?: SpoofSuperChat[];
  /** Optional tap handler — when provided, every pinned super-chat
   *  card becomes a button that opens the expanded reader modal.
   *  When omitted the cards are read-only (legacy behavior). */
  onTapItem?: (sc: SpoofSuperChat) => void;
  /** Drives the per-row 3-dot menu's host vs viewer split. When
   *  any of the action handlers below are also provided the menu
   *  renders; when none are provided, no menu shows (legacy look). */
  isHost?: boolean;
  /** Active room view mode — the menu hides "Overlay on Video" on
   *  AUDIO / PODCAST since there's no video surface there. */
  viewMode?: ViewMode;
  /** Id of the super chat currently in the top elevated slot, if
   *  any. Drives the menu's "Pin to Top" / "Unpin from Top" label
   *  flip on the matching row. */
  topPinnedSuperChatId?: string | null;
  /** Host action — toggles whether a super chat occupies the
   *  single top elevated slot. Receives the chat id. */
  onTogglePinTop?: (sc: SpoofSuperChat) => void;
  /** Host action — removes a super chat from the pinned drawer. */
  onUnpin?: (sc: SpoofSuperChat) => void;
  /** Host action — replays the typewriter banner for a super chat
   *  on the video surface. STAGE / TRADE only (handler bails on
   *  AUDIO / PODCAST and the menu hides the item there). */
  onOverlayOnVideo?: (sc: SpoofSuperChat) => void;
  /** Viewer action — placeholder for "Report sender". */
  onReport?: (sc: SpoofSuperChat) => void;
  /** Host action — fires the typewriter readout for a super
   *  chat. Wired to the Σ glyph button on each bubble. STAGE /
   *  TRADE only. */
  onTextReadout?: (sc: SpoofSuperChat) => void;
}) {
  const list = items ?? [];
  const { ref: scrollerRef, activeIndex } = useCarouselTracking(list.length);

  return (
    <div className="px-3 pt-2 pb-1 shrink-0">
      {list.length === 0 ? (
        // Placeholder bubble. Was `bg-green-500/[0.06]` (6% green
        // wash) which became unreadable over bright avatars and any
        // backdrop with light content underneath. Now `bg-black/70`
        // + `backdrop-blur-sm` — same dark, semi-translucent recipe
        // the populated bubble uses below, so the empty + populated
        // states read with consistent contrast regardless of what's
        // behind them. Italic placeholder text upgraded from
        // `text-green-300/80` to `text-green-300` since the darker
        // background makes the dimmer color hard to read.
        <div className="rounded-2xl border border-green-500/40 bg-black/70 backdrop-blur-sm px-3 py-2.5 flex items-center gap-2.5">
          <SigmaGlyph />
          <div className="flex-1 min-w-0 text-[11px] text-green-300 italic">
            Pinned super chats appear here
          </div>
        </div>
      ) : (
        // Horizontal snap-x carousel — one card visible at a time,
        // swipe left/right for the next. `pump-max-feed` (defined in
        // globals.css) hides the WebKit scrollbar so it reads as a
        // media surface rather than a scrolling document. We do NOT
        // add `scroll-smooth` here — it only affects programmatic
        // scrollTo() and conflicts with native momentum scrolling on
        // touch/wheel. The hook adds wheel-to-horizontal redirect.
        <div
          ref={scrollerRef}
          className="flex gap-2 overflow-x-auto snap-x snap-mandatory pump-max-feed"
          style={{
            overscrollBehaviorX: "contain",
            scrollSnapType: "x mandatory",
          }}
        >
          {list.map((sc) => {
            // Per-row prop pack for SuperChatRow's 3-dot menu.
            // Both branches below (button-wrapped tappable vs
            // read-only) share the same row config so the menu
            // works identically regardless of how the carousel
            // wraps the row.
            const rowProps = {
              sc,
              isHost,
              viewMode,
              isTopPinned: topPinnedSuperChatId === sc.id,
              onTogglePinTop: onTogglePinTop
                ? () => onTogglePinTop(sc)
                : undefined,
              onUnpin: onUnpin ? () => onUnpin(sc) : undefined,
              onOverlayOnVideo: onOverlayOnVideo
                ? () => onOverlayOnVideo(sc)
                : undefined,
              onReport: onReport ? () => onReport(sc) : undefined,
              onTextReadout: onTextReadout
                ? () => onTextReadout(sc)
                : undefined,
            };
            return (
              <div
                key={sc.id}
                className="snap-start snap-always shrink-0 w-full"
              >
                {onTapItem ? (
                  // Outer tap target — a div with `role="button"`
                  // rather than a real <button> because
                  // SuperChatRow renders its OWN <button> for the
                  // Σ "Read on video" affordance in the top-right
                  // corner, and a <button> inside a <button> is
                  // invalid HTML (React's hydration check throws
                  // an error that breaks the chat panel). The
                  // div preserves the original behavior:
                  //   • `onClick` → fires the parent's onTapItem
                  //   • `onKeyDown` → Enter / Space activate, same
                  //     as a real button
                  //   • `tabIndex=0` → keyboard reachable
                  //   • `role="button"` + aria-label → assistive
                  //     tech still announces this as a button
                  //   • focus-visible ring → unchanged
                  // Note we DON'T stopPropagation on the inner Σ
                  // button — it already does that itself (see
                  // SuperChatRow's onTextReadout handler).
                  <div
                    role="button"
                    tabIndex={0}
                    onClick={() => onTapItem(sc)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        onTapItem(sc);
                      }
                    }}
                    className="block w-full text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-green-400/60 rounded-2xl cursor-pointer"
                    aria-label={`Open super chat from ${sc.username}`}
                  >
                    <SuperChatRow {...rowProps} />
                  </div>
                ) : (
                  <SuperChatRow {...rowProps} />
                )}
              </div>
            );
          })}
        </div>
      )}
      {list.length > 1 && (
        <CarouselDots count={list.length} active={activeIndex} className="mt-1.5" />
      )}
    </div>
  );
}

function SigmaGlyph() {
  // Sized to match the 42px Avatar used inside SuperChatRow so the
  // empty-state placeholder lines up perfectly with real super chats
  // when they render in the same vertical rhythm.
  //
  // Shape: ROUNDED SQUARE (was rounded-full). Sigma brand rule —
  // every bordered Σ chip is a rounded square, never a circle. Same
  // shape language used by MaxCoHostTile's inline Σ Delta chip,
  // MobileLiveLayout's chat-row Σ chip, and the in-room ActionBar's
  // centered Σ super-chat button. `rounded-xl` gives ~12px corner
  // radius — chunkier than the 14px Σ chips in chat rows (rounded-md)
  // because this glyph is bigger (42px), so the corner-radius-to-
  // size ratio stays roughly consistent.
  return (
    <span
      className="shrink-0 rounded-xl bg-black border-2 border-green-400 inline-flex items-center justify-center text-green-400 font-black"
      style={{
        height: 42,
        width: 42,
        fontSize: 22,
        lineHeight: 1,
        textShadow:
          "0 0 8px rgba(74, 222, 128, 0.95), 0 0 14px rgba(74, 222, 128, 0.6)",
        boxShadow:
          "0 0 10px rgba(74, 222, 128, 0.55), 0 0 22px rgba(74, 222, 128, 0.3)",
      }}
      aria-hidden
    >
      Σ
    </span>
  );
}

function SuperChatRow({
  sc,
  isHost,
  viewMode,
  isTopPinned,
  onTogglePinTop,
  onUnpin,
  onOverlayOnVideo,
  onReport,
  onTextReadout,
}: {
  sc: SpoofSuperChat;
  /** Drives which actions appear in the 3-dot menu. Hosts get
   *  Pin/Unpin/Overlay management; non-hosts get a slim
   *  read-only menu (View sender, Report). When omitted (the menu
   *  isn't rendered at all) the row stays byte-identical to its
   *  pre-menu look. */
  isHost?: boolean;
  /** Active room view mode — the "Overlay on Video" item is
   *  context-sensitive: only meaningful inside STAGE / TRADE views
   *  (where there's a video surface to overlay onto), so we hide
   *  it on AUDIO / PODCAST so hosts don't tap a no-op item. */
  viewMode?: ViewMode;
  /** True when this super chat is currently in the room's top
   *  elevated slot (set via "Pin to Top"). Drives the menu's
   *  toggle label so the host sees "Unpin from Top" instead of
   *  "Pin to Top" when they re-open the menu on the same row. */
  isTopPinned?: boolean;
  /** Host action — toggles whether this super chat occupies the
   *  single top elevated slot. Atomic replace upstream so only
   *  one item ever sits there. */
  onTogglePinTop?: () => void;
  /** Host action — removes this super chat from the pinned
   *  drawer entirely. */
  onUnpin?: () => void;
  /** Host action — fires a video-overlay typewriter for this
   *  super chat (re-uses the live tickerBanner path). No-op on
   *  AUDIO / PODCAST views; the menu item is hidden in those
   *  modes so this prop's only contract is "STAGE/TRADE will
   *  see it." */
  onOverlayOnVideo?: () => void;
  /** Viewer action — placeholder for "Report sender". Stubbed at
   *  the call site for now; routed through the menu so the slot
   *  exists when the real moderation pipeline lands. */
  onReport?: () => void;
  /** Text-readout trigger — fires the typewriter banner across
   *  the top of the video for THIS specific super chat. Wired to
   *  the Σ glyph in the bubble's top-right corner (a button now,
   *  not a decoration). Was previously the Overlay menu's
   *  behavior; that's been moved off so Overlay can mount the
   *  full bubble on the video surface. STAGE / TRADE only. */
  onTextReadout?: () => void;
}) {
  // Whether the menu has any actions to show — when the parent
  // wired none of them, the 3-dot button + popover are skipped
  // entirely (preserves the legacy header-only look on surfaces
  // that don't need actions yet).
  const hasAnyAction =
    !!onTogglePinTop ||
    !!onUnpin ||
    !!onOverlayOnVideo ||
    !!onReport;

  return (
    <div
      // `min-h-[72px]` reserves the full two-line message height
      // even when the message itself is one line, so adjacent cards
      // in the snap carousel stay the same height regardless of
      // body length. Without this the carousel jumps as the user
      // swipes between short and long messages.
      //
      // Bubble chrome — `bg-black/85 backdrop-blur-md` (was solid
      // `bg-emerald-900`). The previous "fully opaque" choice was
      // made to avoid corner aliasing at the rounded edges; the
      // new recipe avoids that problem a different way:
      // `backdrop-blur-md` smears whatever's underneath enough
      // that the sub-pixel alpha blending on the rounded curve
      // has nothing high-contrast to alias AGAINST. So we keep
      // clean corners AND get a dark, semi-translucent bubble
      // that's readable over bright avatars and any backdrop.
      // `bg-black/85` gives us strong contrast for the green text
      // inside; the slim 15% translucency lets a hint of room
      // backdrop bleed through (the "video peeks through" feel
      // the design has historically wanted) without washing the
      // text out. Both the empty placeholder and populated bubble
      // now use the same dark+blur recipe so the two states read
      // as one consistent component family.
      className="relative rounded-2xl overflow-hidden border-2 border-green-400 bg-black/85 backdrop-blur-md px-3 py-2.5 flex items-center gap-3 min-h-[72px]"
    >
      <div
        style={{
          boxShadow:
            "0 0 8px rgba(74, 222, 128, 0.7), 0 0 16px rgba(74, 222, 128, 0.4)",
        }}
      >
        <Avatar
          src={sc.avatarUrl ?? undefined}
          alt={sc.username}
          size={42}
          className="border-2 border-green-400 shrink-0"
        />
      </div>
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-1 text-[12px] font-extrabold text-green-300 tabular-nums">
          ${sc.amountUsd.toFixed(2)}
          <span className="text-green-200/80 font-semibold ml-1.5">
            · @{sc.username}
          </span>
          {sc.badges && sc.badges.length > 0 && (
            <span className="inline-flex items-center ml-0.5">
              <BadgeRow badges={sc.badges} size={11} max={2} />
            </span>
          )}
        </div>
        {/* `min-h-[2.5em]` reserves vertical space for two lines of
            message text even when there's only one — so a one-line
            "yes!" message gets the same row height as a two-line
            paragraph. Combined with the `min-h-[72px]` outer cap,
            every super chat card in the carousel stays uniform.
            `pr-7` reserves enough right-edge breathing room that
            the message text never collides with the bottom-right
            3-dot trigger when it wraps to two lines (the trigger
            is 24px + 8px right inset = 32px total exclusion zone,
            and `pr-7` = 28px which is the closest Tailwind step). */}
        <div
          className="text-[12px] text-green-100 mt-0.5 leading-snug line-clamp-2 pr-7"
          style={{ minHeight: "2.5em" }}
        >
          {sc.message}
        </div>
      </div>
      {/* Σ glyph — top-right corner. Was decorative; now a real
          button when `onTextReadout` is wired (host on video
          modes). Tapping fires the typewriter readout for this
          specific super chat. When no handler is wired (audio
          mode, or non-host), it falls back to a decorative
          <span> so the brand mark still renders. */}
      {onTextReadout ? (
        <button
          type="button"
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            onTextReadout();
          }}
          aria-label="Read this super chat aloud on video"
          title="Read on video"
          className="absolute top-2 right-2 h-5 w-5 rounded-md bg-transparent border border-green-400 inline-flex items-center justify-center text-green-400 font-black shrink-0 leading-none hover:bg-green-500/20 transition"
          style={{
            textShadow:
              "0 0 4px rgba(74, 222, 128, 0.95), 0 0 8px rgba(74, 222, 128, 0.6)",
            boxShadow:
              "0 0 6px rgba(74, 222, 128, 0.55), 0 0 12px rgba(74, 222, 128, 0.3)",
          }}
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
        </button>
      ) : (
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
      )}
      {/* 3-dot menu — bottom-right corner. Mirrors the placement +
          chrome used by PinnedPostCard's top-right menu so the
          two pinned-item types (super chats, posts) read as part
          of the same family. The host vs viewer split is enforced
          by the parent: hosts arrive here with Pin/Unpin/Overlay
          handlers wired, listeners with just the slim viewer set.
          Skipped entirely when no action is wired so legacy call
          sites that didn't pass any handlers stay unchanged. */}
      {hasAnyAction && (
        <SuperChatActionsMenu
          isHost={!!isHost}
          viewMode={viewMode}
          onUnpin={onUnpin}
          onOverlayOnVideo={onOverlayOnVideo}
          onReport={onReport}
        />
      )}
    </div>
  );
}

/* ── SuperChatActionsMenu ──────────────────────────────────────────
 *  3-dot menu surfaced on every pinned super-chat bubble. Two role
 *  variants:
 *    • Host — full management surface: Pin to Top (toggleable),
 *             Overlay on Video (STAGE / TRADE only), Unpin (red).
 *    • Viewer — slim surface: Report (placeholder for the real
 *               moderation pipeline). Always rendered so the
 *               bubble visually matches what the host sees, even
 *               though the actions are limited.
 *  Self-contained open/close state. The trigger sits absolute in
 *  the bubble's bottom-right; the popover renders just above the
 *  trigger so it never gets clipped by the carousel's overflow.
 *  Click-outside scrim dismisses; stopPropagation on every
 *  interactive element keeps the parent carousel / row tap from
 *  firing through the menu. */
function SuperChatActionsMenu({
  isHost,
  viewMode,
  onUnpin,
  onOverlayOnVideo,
  onReport,
}: {
  isHost: boolean;
  viewMode?: ViewMode;
  onUnpin?: () => void;
  onOverlayOnVideo?: () => void;
  onReport?: () => void;
}) {
  const [open, setOpen] = useState(false);
  // Overlay only makes sense on surfaces with a video pane —
  // hide the item on AUDIO / PODCAST so the host doesn't tap a
  // dead option. The handler is also gated upstream (it bails
  // silently on non-STAGE/TRADE views) so this is just UX polish.
  const showOverlay =
    isHost &&
    !!onOverlayOnVideo &&
    (viewMode === "STAGE" || viewMode === "TRADE");

  // Mount-once flag for portal — SSR can't reference document.body,
  // so we wait for the first client render to flip it true.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  // Trigger ref + computed popover position. The popover is
  // portalled to document.body so the carousel's overflow-x-auto
  // can't clip it; we read the trigger's bounding rect on each
  // open and position the popover just BELOW + RIGHT-ALIGNED with
  // the trigger. This gives the user a familiar "downward
  // dropdown" feel instead of the previous centered modal.
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const [pos, setPos] = useState<{ top: number; right: number } | null>(
    null
  );
  function openMenu() {
    const el = triggerRef.current;
    if (el) {
      const rect = el.getBoundingClientRect();
      setPos({
        // 8px gap below the trigger so the menu doesn't kiss the
        // bubble edge.
        top: rect.bottom + 8,
        // Anchor the popover's RIGHT edge to the trigger's right
        // edge using `right` from the viewport. window.innerWidth
        // - rect.right gives the right offset from the right edge.
        right: window.innerWidth - rect.right,
      });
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
          if (open) {
            setOpen(false);
          } else {
            openMenu();
          }
        }}
        aria-label="Super chat actions"
        title="Actions"
        // Naked dots — no circle chrome. The 3-dots glyph sits
        // directly on the green bubble. Larger tap target stays
        // (h-7 w-7) for finger reachability but the visual is
        // just the icon. Hover lightens the dots for press
        // feedback without painting a background.
        className="absolute bottom-2 right-2 h-7 w-7 inline-flex items-center justify-center text-white/85 hover:text-white transition z-10"
      >
        <span className="text-[18px] leading-none font-bold">⋯</span>
      </button>
      {mounted &&
        open &&
        pos &&
        createPortal(
          // Invisible click-outside catcher — covers the full
          // viewport at a lower z so taps anywhere outside the
          // dropdown dismiss it. No backdrop scrim (this is a
          // dropdown, not a modal — the live room stays fully
          // interactive behind it).
          <>
            <div
              className="fixed inset-0 z-[179]"
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setOpen(false);
              }}
              aria-hidden
            />
            {/* Downward dropdown — anchored to the trigger's
                bottom-right via `position: fixed` + computed top/
                right offsets. Carousel `overflow-x-auto` can't
                clip it because the popover is portalled to
                document.body. Translucent green chrome matching
                the bubble's identity, with a higher opacity for
                legibility against the live video. */}
            <div
              className="fixed z-[180] min-w-[180px] rounded-xl border border-green-500/55 bg-black/90 py-1"
              style={{
                top: pos.top,
                right: pos.right,
                boxShadow:
                  "0 0 14px rgba(74, 222, 128, 0.22), 0 12px 28px rgba(0, 0, 0, 0.65)",
              }}
              role="menu"
              aria-label="Super chat actions"
              onClick={(e) => e.stopPropagation()}
            >
              {isHost ? (
                <>
                  {showOverlay && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        setOpen(false);
                        onOverlayOnVideo?.();
                      }}
                      role="menuitem"
                      className="w-full text-left px-3 py-2 text-[13px] text-green-100 hover:bg-green-500/15 font-semibold transition"
                    >
                      Overlay
                    </button>
                  )}
                  {onUnpin && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        setOpen(false);
                        onUnpin();
                      }}
                      role="menuitem"
                      className="w-full text-left px-3 py-2 text-[13px] text-red-300 hover:bg-red-500/15 font-semibold transition"
                    >
                      Unpin
                    </button>
                  )}
                  {/* Host with neither Overlay (audio view) nor Unpin (no
                      owner setter threaded) — don't render an empty
                      popover; reuse the viewer fallback copy. */}
                  {!showOverlay && !onUnpin && (
                    <div className="px-3 py-2 text-[12px] text-green-300/70 italic">
                      No actions available
                    </div>
                  )}
                </>
              ) : onReport ? (
                <button
                  type="button"
                  onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setOpen(false);
                    onReport();
                  }}
                  role="menuitem"
                  className="w-full text-left px-3 py-2 text-[13px] text-green-100 hover:bg-green-500/15 font-semibold transition"
                >
                  Report
                </button>
              ) : (
                <div className="px-3 py-2 text-[12px] text-green-300/70 italic">
                  No actions available
                </div>
              )}
            </div>
          </>,
          document.body
        )}
    </>
  );
}

/* ── Super Chat Celebration (Video mode) ──────────────────────────── */

// Video-mode-only premium celebration overlay. Fires for ~3s when an
// incoming Super Chat hits one of the four tier breakpoints:
//
//   • diamond  ($20–$49)   → diamond + fire particle burst
//   • confetti ($50–$99)   → multi-color confetti explosion
//   • galaxy   ($100–$199) → spinning star-field + cosmic glow
//   • rose     ($200+)     → rose nebula petals + warm pink halo
//
// Each tier renders a center burst of particles that drift outward
// with random angles + delays, plus a tier-specific center pulse.
// Particles are pure DOM nodes with CSS keyframe animations so the
// browser can hardware-accelerate them; no canvas / RAF needed.
//
// `pointer-events-none` on the whole overlay so the heart-tap on the
// video below still fires through every gap. The amount + sender
// caption renders at the top so the audience sees who lit it off.
function SuperChatCelebration({
  sc,
  viewMode,
  tickerOverlayActive,
}: {
  sc: SpoofSuperChat;
  /** Active room mode — drives whether the sliding Super Chat bar
   *  renders. Diamonds + center number paint on every mode; the
   *  bar is Video-only. */
  viewMode: ViewMode;
  /** True when a ticker info pill is currently overlaid on the
   *  video (the sparkline + price + percentage card anchored at
   *  `bottom: 12px`). When set, the sliding Super Chat bar lifts
   *  higher so the two surfaces don't overlap. */
  tickerOverlayActive?: boolean;
}) {
  const points = useMemo(() => getSuperChatPoints(sc.amountUsd), [sc.amountUsd]);
  const formattedPoints = useMemo(() => points.toLocaleString(), [points]);
  const diamonds = useMemo(() => buildDiamondParticles(), []);

  return (
    <div
      className="absolute inset-0 z-[120] pointer-events-none overflow-hidden"
      aria-live="polite"
      aria-label={`Super Chat celebration from ${sc.username}`}
    >
      {/* Full-bleed radial green glow — anchors the visual weight
          in the center of the video. Fades through 3s so the
          celebration leaves the screen clean. */}
      <div
        className="absolute inset-0 sigma-celebrate-glow"
        style={{
          background:
            "radial-gradient(circle at 50% 45%, rgba(34, 197, 94, 0.45) 0%, rgba(34, 197, 94, 0.15) 35%, transparent 65%)",
        }}
        aria-hidden
      />

      {/* Diamond field — 36 glyphs burst from center along random
          angles. Each diamond is a custom inline SVG with neon
          green stroke + multi-facet inner geometry so it reads as
          a real cut diamond, not an emoji 💎. */}
      {diamonds.map((p, i) => (
        <span
          key={i}
          className="absolute sigma-celebrate-diamond select-none"
          style={{
            left: "50%",
            top: "50%",
            ["--tx" as string]: `${p.tx}px`,
            ["--ty" as string]: `${p.ty}px`,
            ["--rot" as string]: `${p.rot}deg`,
            ["--scale" as string]: `${p.scale}`,
            animationDelay: `${p.delay}ms`,
            animationDuration: `${p.duration}ms`,
          }}
          aria-hidden
        >
          <NeonDiamond size={p.size} />
        </span>
      ))}

      {/* Center points readout — clean glowing green tabular figure
          on its own. The diamond icon was removed so the burst of
          neon Matrix diamonds around the number carries the visual
          theme and the center stays a single, focused statistic.
          Inherits the overshoot pop animation via the parent's
          `sigma-celebrate-center` class. */}
      <div
        className="absolute inset-0 flex items-center justify-center sigma-celebrate-center"
        aria-hidden
      >
        <div
          className="font-black tabular-nums text-green-400 leading-none"
          style={{
            fontSize: 96,
            textShadow:
              "0 0 18px rgba(74, 222, 128, 0.95), 0 0 38px rgba(74, 222, 128, 0.7), 0 0 70px rgba(34, 197, 94, 0.45)",
            letterSpacing: "-0.02em",
          }}
        >
          {formattedPoints}
        </div>
      </div>

      {/* Sliding Super Chat bar — Video / STAGE mode only. The
          same green-bordered card that shows in the pinned strip
          on Audio mode. Slides in from the left, parks at the
          bottom for the full 7s window, fades out at the very
          end. Audio mode skips this layer because the pinned
          strip above the audience grid is already the persistent
          record on that surface — no need to also slide the bar
          across.

          Vertical anchor:
            • Default → 80px from the bottom (clears the action bar
              + lift inset).
            • Ticker overlay active → 200px from the bottom. The
              sparkline info pill sits at `bottom: 12px` and the
              full ticker overlay (chart line + info pill) is taller
              than its plain text suggests because the chart svg
              extends upward from `bottom: 64`. Bumping the bar to
              200px gives ~70px of clearance above the pill so the
              two surfaces read cleanly side by side instead of
              overlapping. */}
      {viewMode === "STAGE" && (
        <div
          className="absolute inset-x-0 sigma-celebrate-bar px-3"
          style={{
            bottom: tickerOverlayActive
              ? "calc(200px + env(safe-area-inset-bottom))"
              : "calc(80px + env(safe-area-inset-bottom))",
          }}
          aria-hidden
        >
          <div className="w-full max-w-md mx-auto">
            <SuperChatRow sc={sc} />
          </div>
        </div>
      )}
    </div>
  );
}

/* ── Neon Matrix diamond glyph ────────────────────────────────────
   Custom SVG used by the celebration burst. Two layers of facets so
   the diamond reads as a real cut stone with internal geometry —
   way richer than a plain 💎 emoji. Stroke is the Sigma green;
   filter:drop-shadow drives the neon halo around each piece. */
function NeonDiamond({ size }: { size: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      style={{
        filter:
          "drop-shadow(0 0 4px rgba(74, 222, 128, 0.95)) drop-shadow(0 0 10px rgba(34, 197, 94, 0.7)) drop-shadow(0 0 18px rgba(34, 197, 94, 0.4))",
      }}
    >
      {/* Outer diamond outline */}
      <path
        d="M16 2 L28 12 L16 30 L4 12 Z"
        stroke="#4ade80"
        strokeWidth="1.2"
        fill="rgba(34, 197, 94, 0.08)"
        strokeLinejoin="round"
      />
      {/* Top horizontal facet line */}
      <path
        d="M4 12 L28 12"
        stroke="#4ade80"
        strokeWidth="1"
        opacity="0.95"
      />
      {/* Crown facet bevels (top half) — three lines from the table
          edges down to the girdle, giving the top its diamond cut. */}
      <path
        d="M16 2 L10 12 M16 2 L22 12 M10 12 L16 12 L22 12"
        stroke="#86efac"
        strokeWidth="0.8"
        opacity="0.8"
      />
      {/* Pavilion facet bevels (bottom half) — three lines from the
          girdle down to the culet for the lower cut geometry. */}
      <path
        d="M4 12 L16 30 L28 12 M10 12 L16 22 M22 12 L16 22"
        stroke="#86efac"
        strokeWidth="0.7"
        opacity="0.7"
      />
      {/* Center sparkle — single bright point at the table */}
      <circle cx="16" cy="12" r="0.8" fill="#bbf7d0" opacity="0.9" />
    </svg>
  );
}

interface DiamondParticle {
  /** End-state translate X, in px from center. */
  tx: number;
  /** End-state translate Y, in px from center. */
  ty: number;
  /** End-state rotation in degrees. */
  rot: number;
  /** End-state scale. */
  scale: number;
  /** Animation delay in ms — staggers the burst so particles don't
   *  all leave the center on the same frame. */
  delay: number;
  /** Animation duration in ms. */
  duration: number;
  /** Render size in px. */
  size: number;
}

/** Build the diamond burst — 36 particles fanning out along random
 *  angles. Distances + sizes vary so the burst feels organic rather
 *  than mechanically uniform. Per-diamond animation duration runs
 *  5.0–6.0s so each diamond drifts slowly across the celebration's
 *  full 6s window (with the keyframe holding most of that window
 *  at full opacity before the final fade). Math.random is fine
 *  here; each celebration mounts fresh so jitter is fine. */
function buildDiamondParticles(): DiamondParticle[] {
  const count = 36;
  const out: DiamondParticle[] = [];
  for (let i = 0; i < count; i++) {
    const angle = Math.random() * Math.PI * 2;
    const distance = 130 + Math.random() * 240;
    out.push({
      tx: Math.cos(angle) * distance,
      ty: Math.sin(angle) * distance,
      rot: (Math.random() - 0.5) * 540,
      scale: 0.6 + Math.random() * 1.2,
      delay: Math.random() * 320,
      duration: 5000 + Math.random() * 1000,
      size: 22 + Math.random() * 26,
    });
  }
  return out;
}

/* ── Expanded super chat reader modal ─────────────────────────────── */

// Tap-a-pinned-card modal. Lifts the truncated `line-clamp-2` body
// off into a full reader so long messages don't get cut off in the
// pinned strip. Optional Replay button (only when read-aloud is
// enabled) re-triggers the same speech path the auto-readout uses.
function ExpandedSuperChatModal({
  sc,
  onClose,
  onReplay,
}: {
  sc: SpoofSuperChat;
  onClose: () => void;
  onReplay?: () => void;
}) {
  return (
    <div
      className="fixed inset-0 z-[135] flex items-center justify-center bg-black/70 backdrop-blur-sm px-4"
      onClick={onClose}
      role="presentation"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md rounded-2xl border-2 border-green-500/40 bg-ink-800 p-5 shadow-2xl"
        style={{
          boxShadow:
            "0 24px 60px rgba(0, 0, 0, 0.65), 0 0 24px rgba(74, 222, 128, 0.18), inset 0 0 0 1px rgba(74, 222, 128, 0.08)",
        }}
        role="dialog"
        aria-label={`Super chat from ${sc.username}`}
      >
        {/* Header — avatar + handle + amount, mirrors the row header
            but at a larger scale for the focused reading view. */}
        <div className="flex items-start gap-3">
          <div
            style={{
              boxShadow:
                "0 0 8px rgba(74, 222, 128, 0.7), 0 0 16px rgba(74, 222, 128, 0.4)",
            }}
          >
            <Avatar
              src={sc.avatarUrl ?? undefined}
              alt={sc.username}
              size={52}
              className="border-2 border-green-400 shrink-0"
            />
          </div>
          <div className="flex-1 min-w-0">
            <div className="flex items-baseline gap-2 flex-wrap">
              <span className="text-xl font-extrabold text-green-300 tabular-nums">
                ${sc.amountUsd.toFixed(sc.amountUsd % 1 === 0 ? 0 : 2)}
              </span>
              <span className="text-[13px] font-semibold text-green-200/85">
                @{sc.username}
              </span>
              {sc.badges && sc.badges.length > 0 && (
                <span className="inline-flex items-center">
                  <BadgeRow badges={sc.badges} size={13} max={3} />
                </span>
              )}
            </div>
            <div className="text-[11px] uppercase tracking-wider text-green-400/70 mt-0.5">
              Super Chat
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="shrink-0 h-8 w-8 rounded-full inline-flex items-center justify-center bg-ink-800 hover:bg-ink-700 text-ink-200 hover:text-white transition"
          >
            <X size={14} />
          </button>
        </div>

        {/* Body — full message, no clamp. `whitespace-pre-wrap`
            preserves line breaks the sender added. `break-words`
            keeps long URLs from busting the modal width. */}
        <div className="mt-4 text-[15px] text-green-50 leading-relaxed whitespace-pre-wrap break-words">
          {sc.message}
        </div>

        {/* Footer — replay button (only when TTS is enabled at the
            layout level). Done button always present so the modal
            has a clear primary dismiss action. */}
        <div className="mt-5 flex items-center justify-end gap-2">
          {onReplay && (
            <button
              type="button"
              onClick={onReplay}
              className="h-9 px-3 rounded-lg bg-green-500/15 border border-green-500/40 text-green-200 text-[12px] font-extrabold uppercase tracking-wider inline-flex items-center gap-1.5 hover:bg-green-500/25 transition"
            >
              <span style={{ fontSize: 13, lineHeight: 1 }}>Σ</span>
              Replay
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="h-9 px-4 rounded-lg bg-white text-black text-[12px] font-extrabold uppercase tracking-wider hover:bg-zinc-100 transition"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}

/* ── Pinned posts carousel (locked, clickable) ────────────────────── */

function PinnedPosts({
  posts,
  tickers,
  pinnedTickerAddresses,
  onUnpin,
  onOverlay,
  onTickerTap,
  presales,
  onOpenPresale,
  onUnpinPresale,
  onOverlayPresale,
  maxResponses,
  onExpandMaxResponse,
  onOverlayMaxResponse,
  drawerOpen,
}: {
  posts?: SpoofPinnedPost[];
  tickers?: FakePumpFunToken[];
  pinnedTickerAddresses?: Set<string>;
  onUnpin?: (postId: string) => void;
  onOverlay?: (post: SpoofPinnedPost) => void;
  onTickerTap?: (token: FakePumpFunToken) => void;
  /** Pinned Max-AI responses — rendered as cards at the head of
   *  the carousel (before presales/tickers/posts). Empty array
   *  or undefined means none pinned. */
  maxResponses?: PinnedMaxResponse[];
  /** Tap handler for a pinned Max-AI card — opens the Q&A
   *  thread expand modal at the layout level. */
  onExpandMaxResponse?: (r: PinnedMaxResponse) => void;
  /** Host action — paints the response as a floating bubble on
   *  the video pane. Wired through the card's 3-dot menu's
   *  "Overlay on video" item. Hidden on AUDIO mode where there's
   *  no video surface (same gating as the presale overlay). */
  onOverlayMaxResponse?: (r: PinnedMaxResponse) => void;
  /** Pump.Max presale launches the host has pinned via the
   *  PresalePanel drawer's Pin button. Rendered as compact chip
   *  cards inside the same horizontal scroll carousel as posts +
   *  tickers so they share dot-pagination + scroll behavior. */
  presales?: any[];
  /** Tap handler for a pinned presale chip — opens the contribute
   *  modal at the live-room root. */
  onOpenPresale?: (launch: FakePumpMaxLaunch) => void;
  /** Host action — unpin the launch from the drawer carousel.
   *  Wires through the chip's 3-dot menu's "Unpin" item. */
  onUnpinPresale?: (launch: FakePumpMaxLaunch) => void;
  /** Host action — elevate the launch to the on-video overlay
   *  bubble. Wires through the chip's 3-dot menu's "Overlay"
   *  item. Hidden on AUDIO mode where there's no video surface. */
  onOverlayPresale?: (launch: FakePumpMaxLaunch) => void;
  /** True when the carousel is currently visible to the user.
   *  AUDIO mode passes `true` (the pinned strip is always shown);
   *  STAGE/TRADE pass `pinnedExpanded`. Drives the bulletproof
   *  scroll reset — each transition to true scrolls the carousel
   *  back to the leftmost item so a freshly-pinned launch is
   *  always the first thing the user sees on drawer open. */
  drawerOpen?: boolean;
}) {
  // ──────────────────────────────────────────────────────────────
  // ALL HOOKS MUST RUN ABOVE ANY EARLY RETURN — Rules of Hooks.
  // The previous implementation early-returned for the empty state
  // BEFORE calling useCarouselTracking + the scroll-reset effect,
  // which meant the very first render with no pins called zero
  // hooks, then a later render with a pin called several hooks.
  // React then refused to fire those late-arriving effects
  // reliably, which is why the scroll reset never landed. Fix:
  // every hook lives here, before any branching.
  // ──────────────────────────────────────────────────────────────
  const postList = posts ?? [];
  const rawTickerList = tickers ?? [];
  const presaleList = (presales ?? []) as FakePumpMaxLaunch[];
  const maxResponseList = maxResponses ?? [];
  const isPinned = (t: FakePumpFunToken) =>
    pinnedTickerAddresses === undefined || pinnedTickerAddresses.has(t.address);
  const tickerList =
    pinnedTickerAddresses === undefined
      ? rawTickerList
      : [
          ...rawTickerList.filter((t) => isPinned(t)),
          ...rawTickerList.filter((t) => !isPinned(t)),
        ];
  const totalCount =
    maxResponseList.length +
    tickerList.length +
    postList.length +
    presaleList.length;
  const { ref: scrollerRef, activeIndex } = useCarouselTracking(totalCount);

  // Reset the carousel to the first item whenever a new presale is
  // pinned (length grows). Minimal version: one synchronous write
  // + one raf to catch the post-layout settle. No snap manipulation,
  // no setTimeouts, no drawerOpen handling — those interfered with
  // normal user scrolling. The carousel is otherwise free to scroll.
  useEffect(() => {
    const el = scrollerRef.current;
    if (!el) return;
    el.scrollLeft = 0;
    const raf = requestAnimationFrame(() => {
      if (scrollerRef.current) {
        scrollerRef.current.scrollLeft = 0;
      }
    });
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [presales?.length]);


  // Empty state — rendered AFTER all hooks have run so React's
  // hook-order invariants stay satisfied across renders.
  if (
    postList.length === 0 &&
    tickerList.length === 0 &&
    presaleList.length === 0 &&
    maxResponseList.length === 0
  ) {
    return (
      <div className="px-3 pt-1 pb-2 shrink-0">
        <div className="rounded-2xl border border-ink-700 bg-ink-800 px-3 py-2.5 flex items-center gap-2 text-[11px] text-ink-400 italic">
          <Pin size={11} className="shrink-0" />
          Pinned posts and tickers from the room appear here
        </div>
      </div>
    );
  }

  return (
    <div className="px-3 pt-1 pb-2 shrink-0">
      {/* Cards have explicit viewport-width sizing + `snap-start
          snap-always` so the scroll engine pulls every swipe to the
          nearest card boundary. `snap-mandatory` for snappy swipe
          UX. The scroll-reset effect above briefly disables snap
          via inline style during its writes so the snap engine
          can't restore the previous target, then clears the inline
          override so this className's snap behavior takes back
          over for user swipes. */}
      <div
        ref={scrollerRef}
        className="flex gap-2 overflow-x-auto snap-x snap-mandatory pump-max-feed pb-1"
        style={{
          // Stop the OS from interpreting an end-of-list swipe as a
          // history back/forward gesture.
          overscrollBehaviorX: "contain",
        }}
      >
        {/* Pinned Max-AI responses render FIRST. Tapping opens
            the Q&A thread expand modal at the layout level.
            Same width/snap behavior as every other card in the
            carousel so the scroll engine treats it identically. */}
        {maxResponseList.map((r) => (
          <PinnedMaxResponseCard
            key={`max:${r.id}`}
            response={r}
            onExpand={onExpandMaxResponse}
            onOverlay={onOverlayMaxResponse}
          />
        ))}
        {/* Pinned Pump.Max presales render next so a freshly-pinned
            launch lands on the visible page immediately when no
            Max responses exist (no horizontal scroll required).
            Tickers and posts follow after. Same outer wrapper
            sizing (snap-start, width: 100%) keeps the scroll
            engine treating every child as an equivalent page. */}
        {presaleList.map((launch) => (
          <PinnedPresaleChipCard
            key={`presale:${launch.id}`}
            launch={launch}
            onOpen={onOpenPresale}
            onUnpin={onUnpinPresale}
            onOverlay={onOverlayPresale}
          />
        ))}
        {/* Tickers next. Within tickers, pinned ones come before
            unpinned ones (handled by the partition above), and
            each card knows whether to draw itself in the strong
            pinned style or the subdued unpinned style. */}
        {tickerList.map((t) => (
          <PinnedTickerCard
            key={`ticker:${t.address}`}
            token={t}
            onTap={onTickerTap}
            pinned={isPinned(t)}
          />
        ))}
        {postList.map((post) => (
          <PinnedPostCard
            key={`post:${post.id}`}
            post={post}
            onUnpin={onUnpin}
            onOverlay={onOverlay}
          />
        ))}
      </div>
      {totalCount > 1 && (
        <CarouselDots count={totalCount} active={activeIndex} className="mt-1.5" />
      )}
    </div>
  );
}

// Shared hook for the pinned carousels. Wires up:
//   • Vertical mouse-wheel → horizontal scroll, so a regular wheel
//     scrolls the carousel like a Mac trackpad horizontal swipe.
//   • Active-index tracking by measuring each child's `offsetLeft`
//     against the scroller's `scrollLeft`. This is more reliable than
//     a presumed stride formula — it works regardless of card width
//     drift, gap rounding, or rubberband overshoot, so the dot
//     indicator stays accurate.
// Native CSS scroll-snap (mandatory + snap-always on each child) does
// the actual snapping; we just observe the result.
function useCarouselTracking(itemCount: number) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);

  // Active-index tracking via the scroll event.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (itemCount <= 1) {
      setActiveIndex(0);
      return;
    }
    let raf = 0;
    const update = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const cards = Array.from(el.children) as HTMLElement[];
        if (cards.length === 0) return;
        const target = el.scrollLeft;
        let bestIdx = 0;
        let bestDist = Infinity;
        for (let i = 0; i < cards.length; i++) {
          const dist = Math.abs(cards[i].offsetLeft - target);
          if (dist < bestDist) {
            bestDist = dist;
            bestIdx = i;
          }
        }
        setActiveIndex(bestIdx);
      });
    };
    el.addEventListener("scroll", update, { passive: true });
    update(); // initial sync
    return () => {
      el.removeEventListener("scroll", update);
      cancelAnimationFrame(raf);
    };
  }, [itemCount]);

  // Translate vertical wheel deltas into horizontal scroll. We only
  // hijack the wheel when the user's primary intent is vertical
  // (deltaY > deltaX); a Mac trackpad horizontal swipe already
  // produces native deltaX and we let it through untouched.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
      e.preventDefault();
      el.scrollBy({ left: e.deltaY, behavior: "auto" });
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  return { ref, activeIndex };
}

// Tiny row of dots that visually previews how many items are in a
// horizontal carousel and which one is currently visible. Active
// dot is white and slightly wider; inactive dots are dim circles.
function CarouselDots({
  count,
  active,
  className,
}: {
  count: number;
  active: number;
  className?: string;
}) {
  if (count <= 1) return null;
  return (
    <div
      className={cn(
        "flex items-center justify-center gap-1.5",
        className
      )}
      aria-hidden
    >
      {Array.from({ length: count }).map((_, i) => {
        const isActive = i === active;
        return (
          <span
            key={i}
            className={cn(
              "block rounded-full transition-all duration-200",
              isActive ? "bg-white" : "bg-white/30"
            )}
            style={{
              height: 4,
              width: isActive ? 14 : 4,
            }}
          />
        );
      })}
    </div>
  );
}

// Full-viewport-width card representing a pinned ticker. Sits in the
// same horizontal snap carousel as PinnedPostCard so only ONE pinned
// item is visible at a time. The card has a faint area-chart
// background (green if up, red if down) plus a Super-Chat-style
// colored glow for the same direction. Tap → opens chat drawer's
// Ticker tab focused on this token.
function PinnedTickerCard({
  token,
  onTap,
  pinned = true,
}: {
  token: FakePumpFunToken;
  onTap?: (token: FakePumpFunToken) => void;
  /** When true (default), the card uses the strong tinted styling
   *  (green/red border, colored glow, "Pinned ticker" label). When
   *  false, it switches to a subdued neutral look — same dimensions
   *  + sparkline, but a muted white border, no glow, no Pin label.
   *  The percent change keeps its red/green tint either way since
   *  it's an information-conveying glyph, not part of the chrome. */
  pinned?: boolean;
}) {
  const up = token.change24h >= 0;
  // Stable pseudo-random sparkline path seeded by the token address
  // so re-renders don't reshuffle the line. 14 points across 100 wide
  // × 30 tall, with an upward (or downward) bias matching the 24h
  // change direction.
  const path = useMemo(
    () => buildSparklinePath(token.address, up),
    [token.address, up]
  );
  return (
    <button
      type="button"
      onClick={() => onTap?.(token)}
      className={cn(
        // Outer envelope — `border-2 rounded-2xl p-3` is the
        // platform standard for audio-side pinned cards (matches
        // PinnedPresaleChipCard). Same dims across every pin type
        // so the carousel pages have uniform stride.
        "snap-start snap-always shrink-0 relative rounded-2xl border-2 p-3 flex flex-col items-start gap-2 transition active:scale-[0.99] text-left overflow-hidden",
        // Background: `bg-black/75 backdrop-blur-md` — translucent
        // dark, matching PinnedPresaleChipCard's exact recipe so
        // every audio-side pinned card type reads at the same
        // translucency. Directional info surfaces via the
        // BORDER color (green-500/40 up / red-500/40 down) + the
        // percent text + sparkline tint — chrome consistent
        // across every pinned card type, content tells you
        // whether the ticker is up or down.
        "bg-black/75 backdrop-blur-md",
        pinned
          ? up
            ? "border-green-500/40 hover:bg-black/85"
            : "border-red-500/40 hover:bg-black/85"
          : "border-white/15 hover:bg-black/85"
      )}
      style={{
        // Card takes the full width of the carousel's flex container
        // (its visible viewport). Previously this was hardcoded to
        // `calc(100vw - 1.5rem)`, which was tuned for the Audio
        // pinned strip's `px-3` parent (1.5rem total inset). In the
        // Video drawer the parent padding stacks higher (`px-3` on
        // the video container + `px-2` drawer gutter), so the
        // viewport-derived calc overshot the available space and the
        // card's right edge — chart fill + price text — got clipped.
        // `width: 100%` on a flex `shrink-0` child resolves against
        // the flex container's offsetWidth, so the card now adapts
        // to whatever padding stack wraps the carousel.
        width: "100%",
        // Pinned-only: tinted outer glow + faint inset border. Unpinned
        // cards get no glow — they're meant to read as "still here for
        // reference, but not actively pinned."
        boxShadow: pinned
          ? up
            ? "0 0 14px rgba(74, 222, 128, 0.18), inset 0 0 0 1px rgba(74, 222, 128, 0.08)"
            : "0 0 14px rgba(248, 113, 113, 0.18), inset 0 0 0 1px rgba(248, 113, 113, 0.08)"
          : undefined,
      }}
    >
      {/* Background sparkline — area chart filling the bottom 60% of
          the card, faint opacity so the foreground text reads. SVG
          stretches to the card via preserveAspectRatio="none". */}
      <svg
        aria-hidden
        className="absolute inset-x-0 bottom-0 h-[60%] w-full pointer-events-none"
        viewBox="0 0 100 30"
        preserveAspectRatio="none"
      >
        <defs>
          <linearGradient id={`spark-${token.address}`} x1="0" x2="0" y1="0" y2="1">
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
        {/* Filled area below the line */}
        <path
          d={`${path} L 100 30 L 0 30 Z`}
          fill={`url(#spark-${token.address})`}
        />
        {/* Stroke on top */}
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

      {/* Foreground content — sits on top of the sparkline. The
          "Pinned ticker" label only renders for actually-pinned
          cards; unpinned cards drop straight to the $TICKER row. */}
      {pinned && (
        <div className="relative flex items-center gap-1.5 text-[10px] text-ink-300 uppercase tracking-widest font-bold">
          <Pin size={10} className="text-ink-300" />
          Pinned ticker
        </div>
      )}
      <div className="relative flex items-end gap-2 w-full">
        {/* Bumped from text-xl → text-2xl to match the new larger
            card height. The ticker symbol is the most-scanned bit
            of the card; scaling it up reinforces the size difference
            against super chat rows (which top out at text-[12px]). */}
        <span className="text-2xl font-extrabold text-white truncate leading-none">
          ${token.ticker}
        </span>
        <span
          className={cn(
            "text-[12px] font-extrabold tabular-nums leading-none pb-0.5",
            up ? "text-green-300" : "text-red-300"
          )}
        >
          {up ? "+" : ""}
          {token.change24h.toFixed(2)}%
        </span>
        <span className="ml-auto text-[11px] text-ink-300 tabular-nums leading-none pb-0.5">
          ${formatTokenPrice(token.priceUsd)}
        </span>
      </div>
      <span className="relative text-[11px] text-ink-300 truncate w-full">
        {token.name}
      </span>
    </button>
  );
}

// Generate a stable 14-point sparkline path (in viewBox 0..100 ×
// 0..30) that biases UP when `up` is true, DOWN otherwise. Seeded by
// the token address so repeat renders stay identical and each token
// has its own unique-but-stable shape.
function buildSparklinePath(seed: string, up: boolean): string {
  // Tiny xorshift-ish hash → seeded PRNG.
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const rand = () => {
    h ^= h << 13;
    h ^= h >>> 17;
    h ^= h << 5;
    return ((h >>> 0) % 1000) / 1000;
  };
  const points = 14;
  const startY = up ? 22 : 8;
  const endY = up ? 6 : 24;
  const xs: number[] = [];
  const ys: number[] = [];
  for (let i = 0; i < points; i++) {
    const t = i / (points - 1);
    const baseline = startY + (endY - startY) * t;
    const jitter = (rand() - 0.5) * 6;
    xs.push((100 * i) / (points - 1));
    ys.push(Math.max(2, Math.min(28, baseline + jitter)));
  }
  return xs
    .map((x, i) => `${i === 0 ? "M" : "L"} ${x.toFixed(1)} ${ys[i].toFixed(1)}`)
    .join(" ");
}

// Pretty-print a token price with sensible decimal places. Sub-$1
// tokens show more decimals; $1+ tokens show 2.
function formatTokenPrice(p: number): string {
  if (p >= 1) return p.toLocaleString(undefined, { maximumFractionDigits: 2 });
  if (p >= 0.01) return p.toFixed(3);
  if (p >= 0.0001) return p.toFixed(5);
  return p.toExponential(2);
}

/* ── PinnedMaxResponseCard ─────────────────────────────────────────
 * One pinned Max-AI response card inside the live-room pinned-content
 * carousel. Same outer chrome as PinnedTickerCard (`min-h-[100px]`,
 * `rounded-2xl`, full-carousel width, snap-start) so the scroll
 * engine treats it identically to every other pinned item.
 *
 * Visual hierarchy:
 *   • Header row: small <MaxOrb> + "MAX AI" tracker label +
 *     question echo (truncated) if one exists.
 *   • Body: line-clamp-3 preview of Max's full response.
 *   • Tinted green border + faint inset glow — same brand
 *     accent that distinguishes Max anywhere else in the app.
 * Tap fires `onExpand` with the full pinned-response object —
 * MobileLiveLayout pops the expanded Q&A modal in response. */
function PinnedMaxResponseCard({
  response,
  onExpand,
  onOverlay,
}: {
  response: PinnedMaxResponse;
  onExpand?: (r: PinnedMaxResponse) => void;
  /** Host action — paints the response as a floating bubble on
   *  top of the video pane. When omitted (listener viewing AUDIO
   *  mode, etc.), the Overlay menu item is hidden. */
  onOverlay?: (r: PinnedMaxResponse) => void;
}) {
  // Local state for the 3-dot menu's open/closed status. Same
  // outside-click + stop-propagation pattern as the drawer's
  // message menu so the trigger doesn't immediately close itself.
  const [menuOpen, setMenuOpen] = useState(false);
  useEffect(() => {
    if (!menuOpen) return;
    const close = () => setMenuOpen(false);
    window.addEventListener("click", close);
    return () => window.removeEventListener("click", close);
  }, [menuOpen]);

  return (
    // Card outer is now a `<div role="button">` (was `<button>`)
    // so the inner 3-dot menu can be a real button without
    // nesting two interactive controls (would 400 hydration).
    // Keyboard support preserved via onKeyDown for Enter / Space.
    <div
      role="button"
      tabIndex={0}
      onClick={() => onExpand?.(response)}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onExpand?.(response);
        }
      }}
      className={cn(
        // ── CHROME — matches PinnedPresaleChipCard's recipe ──
        // `rounded-2xl overflow-hidden border-2 border-green-400
        // bg-black/75 backdrop-blur-md`. Was bg-black/85 (matched
        // super chat exactly), but the user wants every pinned
        // card in the video-side drawer (presale / ticker / Max)
        // to share the EXACT same translucency so they read as
        // one family. The presale chip's /75 is the family
        // standard; everything else (Max, ticker, post) now
        // aligns to it.
        "rounded-2xl overflow-hidden border-2 border-green-400 bg-black/75 backdrop-blur-md",
        // ── LAYOUT + INTERACTION (Max-card-specific) ─────────
        // `p-3` matches the platform standard for audio-side
        // pinned cards (ticker/presale/post). `flex-col items-
        // start gap-2` lets the header row + body stack
        // vertically inside the bubble. `snap-start snap-always
        // shrink-0` keeps it in lockstep with the carousel.
        // `cursor-pointer` + focus ring expose the role=button
        // behavior the outer `div` carries.
        "snap-start snap-always shrink-0 relative p-3 flex flex-col items-start gap-2 transition active:scale-[0.99] text-left cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-green-400/60"
      )}
      style={{ width: "100%" }}
      aria-label={`Pinned Max AI response — tap to expand`}
    >
      {/* Header row — Max orb + two-tone "Max AI" label + question
          echo. `pr-7` reserves room for the 3-dot menu trigger
          anchored to the top-right. */}
      <div className="flex items-center gap-2 w-full min-w-0 pr-7">
        <span
          className="inline-flex items-center justify-center shrink-0"
          aria-hidden
          style={{
            filter:
              "brightness(1.25) saturate(2.4) contrast(1.25)",
          }}
        >
          <MaxOrb size={30} glow breathing />
        </span>
        <span className="text-[11px] uppercase tracking-widest font-extrabold leading-none whitespace-nowrap shrink-0">
          <span className="text-white">Max</span>
          <span className="text-white/40"> </span>
          <span
            className="text-green-300"
            style={{
              textShadow:
                "0 0 4px rgba(74, 222, 128, 0.6), 0 0 8px rgba(74, 222, 128, 0.3)",
            }}
          >
            AI
          </span>
        </span>
        {response.question && (
          <span
            className="text-[10px] text-green-200/70 truncate min-w-0 flex-1"
            title={response.question}
          >
            · Q: {response.question}
          </span>
        )}
      </div>

      {/* Body — response preview, 2-line clamp (was 3) so the
          body doesn't crowd the top-right 3-dot menu trigger at
          the new compact p-3 envelope. The whole card is
          tappable to expand, and the 3-dot menu's "Expand to
          view" gives an explicit affordance, so the absolute
          "Tap to expand" hint that used to live in the footer
          is no longer needed. */}
      <div
        className="text-[12px] text-green-50 leading-snug w-full"
        style={{
          display: "-webkit-box",
          WebkitLineClamp: 2,
          WebkitBoxOrient: "vertical",
          overflow: "hidden",
          textShadow: "0 0 3px rgba(74, 222, 128, 0.18)",
        }}
      >
        {response.response}
      </div>

      {/* 3-dot menu trigger — top-right of the card. e.stopPropagation
          prevents the outer card's onClick (expand) from firing on
          menu-button taps. */}
      <button
        type="button"
        aria-label="Pinned response actions"
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        onClick={(e) => {
          e.stopPropagation();
          setMenuOpen((prev) => !prev);
        }}
        className={cn(
          "absolute top-2 right-2 h-7 w-7 rounded-full inline-flex items-center justify-center transition",
          "text-green-300/80 hover:text-green-200 hover:bg-green-500/15",
          menuOpen
            ? "opacity-100 bg-green-500/15"
            : "opacity-70 hover:opacity-100"
        )}
      >
        <MoreHorizontal size={14} />
      </button>

      {/* Dropdown — opens below the trigger so it isn't clipped
          by the carousel's outer overflow-hidden. Stop propagation
          on the menu container so clicks inside don't trigger the
          outer expand-on-click. */}
      {menuOpen && (
        <div
          role="menu"
          onClick={(e) => e.stopPropagation()}
          className="absolute z-30 right-2 top-9 min-w-[160px] rounded-lg border border-green-500/40 bg-black/95 backdrop-blur-md shadow-[0_8px_24px_rgba(0,0,0,0.65)] py-1"
        >
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setMenuOpen(false);
              onExpand?.(response);
            }}
            className="w-full px-3 py-1.5 text-left text-[12px] text-white hover:bg-green-500/15 hover:text-green-100 inline-flex items-center gap-2 transition"
          >
            <Maximize2 size={12} className="shrink-0 text-green-300" />
            Expand to view
          </button>
          {onOverlay && (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setMenuOpen(false);
                onOverlay(response);
              }}
              className="w-full px-3 py-1.5 text-left text-[12px] text-white hover:bg-green-500/15 hover:text-green-100 inline-flex items-center gap-2 transition"
            >
              <PictureInPicture2
                size={12}
                className="shrink-0 text-green-300"
              />
              Overlay on video
            </button>
          )}
        </div>
      )}
    </div>
  );
}

/* ── PinnedMaxResponseExpandModal ──────────────────────────────────
 * Tap a PinnedMaxResponseCard → this modal pops at the layout level
 * (mirrors ExpandedSuperChatModal). Renders the full Q&A thread:
 *   • Q (the user's preceding chat message) — when present.
 *   • A (Max's full reply) — no clamp, whitespace preserved.
 *
 * Sized like the super-chat expand modal (max-w-md, rounded-2xl,
 * green-accent border) so the two surfaces feel like siblings. */
function PinnedMaxResponseExpandModal({
  response,
  onClose,
}: {
  response: PinnedMaxResponse;
  onClose: () => void;
}) {
  return (
    <div
      className="fixed inset-0 z-[135] flex items-center justify-center bg-black/70 backdrop-blur-sm px-4"
      onClick={onClose}
      role="presentation"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md rounded-2xl border-2 border-green-500/40 bg-ink-800 p-5 shadow-2xl"
        style={{
          boxShadow:
            "0 24px 60px rgba(0, 0, 0, 0.65), 0 0 24px rgba(74, 222, 128, 0.18), inset 0 0 0 1px rgba(74, 222, 128, 0.08)",
        }}
        role="dialog"
        aria-label="Pinned Max AI response"
      >
        {/* Header — small Max orb + name on left, close X on right */}
        <div className="flex items-start gap-3">
          <span
            className="inline-flex items-center justify-center shrink-0"
            aria-hidden
            style={{
              filter:
                "brightness(1.25) saturate(2.4) contrast(1.25)",
            }}
          >
            <MaxOrb size={36} glow breathing />
          </span>
          <div className="flex-1 min-w-0">
            <MaxIdentityName className="text-[16px] font-extrabold text-white leading-tight" />
            <div className="text-[11px] uppercase tracking-wider text-green-400/70 mt-0.5">
              Pinned response
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="shrink-0 h-8 w-8 rounded-full inline-flex items-center justify-center bg-ink-800 hover:bg-ink-700 text-ink-200 hover:text-white transition"
          >
            <X size={14} />
          </button>
        </div>

        {/* Q&A thread. The viewer's question (if there was one)
            shows above Max's reply with a subtle "Q:" prefix so
            the threading reads at a glance. The greeting case
            (`question === null`) just shows Max's reply by itself. */}
        <div className="mt-4 space-y-3">
          {response.question && (
            <div>
              <div className="text-[10px] uppercase tracking-widest text-ink-300 font-bold mb-1">
                Question
              </div>
              <div className="text-[14px] text-white/90 leading-relaxed whitespace-pre-wrap break-words">
                {response.question}
              </div>
            </div>
          )}
          <div>
            <div className="text-[10px] uppercase tracking-widest text-green-300 font-bold mb-1">
              Max AI
            </div>
            <div className="text-[14px] text-green-50 leading-relaxed whitespace-pre-wrap break-words">
              {response.response}
            </div>
          </div>
        </div>

        {/* Footer — Done button. No replay/share for now; could be
            added later (Share, Copy, Unpin host-only) if needed. */}
        <div className="mt-5 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="h-9 px-4 rounded-lg bg-white text-black text-[12px] font-extrabold uppercase tracking-wider hover:bg-zinc-100 transition"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}

/* ── PinnedPresaleChipCard ─────────────────────────────────────────
 * One pinned-presale entry inside the live-room pinned-content
 * carousel. Sized to match `PinnedPostCard` (full carousel-viewport
 * width, snap-start, same rounded-2xl chrome) so a swipe through
 * the carousel pages through Super Chats → Posts → Presales with
 * uniform stride.
 *
 * Visual hierarchy:
 *   • Header strip ("PINNED PRESALE · tap to contribute")
 *   • Avatar (creator PFP) + ticker name + raised / pct
 *   • Slim progress bar at the bottom
 * Tap fires `onOpen` with the full launch — the live-room root
 * routes that into PumpMaxActionModal so viewers contribute without
 * leaving the room. */
function PinnedPresaleChipCard({
  launch,
  onOpen,
  onUnpin,
  onOverlay,
}: {
  launch: FakePumpMaxLaunch;
  onOpen?: (launch: FakePumpMaxLaunch) => void;
  /** Host action — unpin from drawer. When omitted (or no host
   *  actions wired at all) the 3-dot menu is hidden entirely. */
  onUnpin?: (launch: FakePumpMaxLaunch) => void;
  /** Host action — elevate to on-video overlay. Hidden when
   *  omitted (audio surface). */
  onOverlay?: (launch: FakePumpMaxLaunch) => void;
}) {
  // USD-first: figures stated at the live rate; withheld when down.
  const { price: pmSolUsd } = useSolUsd();
  const pct = Math.min(
    100,
    (launch.raisedSol / PUMP_MAX_MAX_RAISE_SOL) * 100
  );
  const hasMenu = !!onUnpin || !!onOverlay;
  return (
    <div
      className="snap-start snap-always shrink-0 relative"
      style={{ width: "100%" }}
    >
      <button
        type="button"
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          onOpen?.(launch);
        }}
        aria-label={`Open ${launch.ticker} presale`}
        // Outer envelope — `border-2 rounded-2xl p-3` is the
        // platform standard for audio-side pinned cards. Every
        // pin type (ticker, presale, post, Max) renders at this
        // compact size so the video-drawer carousel pages have
        // uniform stride. Internal styling (blue chrome, avatar,
        // progress bar) untouched.
        className="
          block w-full text-left rounded-2xl overflow-hidden
          border-2 border-blue-400/70 hover:border-blue-300
          bg-black/75
          p-3
          transition active:scale-[0.99] touch-manipulation
        "
      >
        <div className="flex items-center gap-1.5 text-[10px] mb-1.5 text-blue-300 uppercase tracking-widest font-bold">
          <Pin size={10} className="text-blue-300" />
          Pinned presale
          <span className="text-ink-600">·</span>
          <span className="text-ink-400 normal-case tracking-normal font-semibold">
            tap to contribute
          </span>
        </div>
        <div className="flex items-center gap-2.5">
          <Avatar
            src={launch.creator.avatarUrl ?? undefined}
            alt={launch.creator.username}
            size={42}
            className="border-2 border-blue-400/80 shrink-0"
          />
          <div className="flex-1 min-w-0 pr-9">
            <div className="flex items-center gap-1.5 text-[12px] mb-0.5">
              <span className="font-extrabold text-white truncate">
                ${launch.ticker.toUpperCase()}
              </span>
              <span className="text-ink-500 truncate font-semibold">
                {launch.name}
              </span>
            </div>
            <div className="text-[11px] text-blue-200/90 leading-snug tabular-nums font-semibold">
              {pmSolUsd != null
                ? `$${Math.round(launch.raisedSol * pmSolUsd).toLocaleString()} / $${Math.round(PUMP_MAX_MAX_RAISE_SOL * pmSolUsd).toLocaleString()}`
                : "— / —"}
              <span className="text-ink-500 font-normal mx-1.5">·</span>
              <span className="text-blue-300">{Math.round(pct)}%</span>
            </div>
          </div>
        </div>
        {/* Slim progress bar — visualises raise progress without
            stealing height from the avatar/name row. */}
        <div className="mt-2 h-1 w-full rounded-full bg-blue-950/70 overflow-hidden">
          <div
            className="h-full bg-gradient-to-r from-blue-400 to-blue-300"
            style={{ width: `${pct}%` }}
          />
        </div>
      </button>
      {/* 3-dot menu — top-right corner. Matches the placement
          used by PinnedMaxResponseCard so every pinned card's
          actions menu lives in the same spot. Hidden entirely
          when neither host action is wired (e.g. listener view). */}
      {hasMenu && (
        <PinnedPresaleActionsMenu
          launch={launch}
          onUnpin={onUnpin}
          onOverlay={onOverlay}
        />
      )}
    </div>
  );
}

/* ── PinnedPresaleActionsMenu ──────────────────────────────────────
 * Compact 3-dot menu pinned to the top-right of a
 * PinnedPresaleChipCard. Same portal-anchored open/close pattern as
 * SuperChatActionsMenu / PinnedPostCard's menu so the dropdown
 * escapes the carousel's overflow clip and lands at the right
 * viewport position. Hosts get Overlay (when wired) + Unpin (red).
 * Listeners never see this menu — the parent gates the entire chip
 * on `hasMenu`. */
function PinnedPresaleActionsMenu({
  launch,
  onUnpin,
  onOverlay,
}: {
  launch: FakePumpMaxLaunch;
  onUnpin?: (launch: FakePumpMaxLaunch) => void;
  onOverlay?: (launch: FakePumpMaxLaunch) => void;
}) {
  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const [pos, setPos] = useState<{ top: number; right: number } | null>(
    null
  );
  function openMenu() {
    const el = triggerRef.current;
    if (el) {
      const rect = el.getBoundingClientRect();
      setPos({
        top: rect.bottom + 8,
        right: window.innerWidth - rect.right,
      });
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
          if (open) {
            setOpen(false);
          } else {
            openMenu();
          }
        }}
        aria-label="Presale actions"
        title="Actions"
        className="absolute top-2 right-2 h-7 w-7 inline-flex items-center justify-center text-white/85 hover:text-white transition z-10"
      >
        <span className="text-[18px] leading-none font-bold">⋯</span>
      </button>
      {mounted &&
        open &&
        pos &&
        createPortal(
          <>
            <div
              className="fixed inset-0 z-[179]"
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setOpen(false);
              }}
            />
            <div
              role="menu"
              aria-label="Presale actions"
              className="fixed z-[180] min-w-[180px] rounded-xl border-2 border-blue-400/55 bg-black/90 py-1"
              style={{
                top: pos.top,
                right: pos.right,
                boxShadow:
                  "0 0 14px rgba(59, 130, 246, 0.25), 0 12px 28px rgba(0, 0, 0, 0.65)",
              }}
              onClick={(e) => e.stopPropagation()}
            >
              {onOverlay && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    onOverlay(launch);
                    setOpen(false);
                  }}
                  className="w-full text-left px-3 py-2 text-[13px] text-white hover:bg-ink-800 transition flex items-center gap-2"
                >
                  Overlay on video
                </button>
              )}
              {onUnpin && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    onUnpin(launch);
                    setOpen(false);
                  }}
                  className="w-full text-left px-3 py-2 text-[13px] text-red-400 hover:bg-red-500/10 transition flex items-center gap-2"
                >
                  Unpin
                </button>
              )}
            </div>
          </>,
          document.body
        )}
    </>
  );
}

// Re-export of PUMP_MAX.MAX_RAISE_SOL for the chip above (avoids a
// secondary import block here — the constant is already pulled
// into the file via fake-pump-max + pump-max imports).
const PUMP_MAX_MAX_RAISE_SOL = 60;

function PinnedPostCard({
  post,
  onUnpin,
  onOverlay,
}: {
  post: SpoofPinnedPost;
  onUnpin?: (postId: string) => void;
  /** Host action — overlays this pinned post on the video pane.
   *  Receives the full post object (the parent reads body/author
   *  out of it directly to render the on-video overlay card).
   *  Optional; when omitted, the menu hides Overlay. */
  onOverlay?: (post: SpoofPinnedPost) => void;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  // Portal mount-once guard + computed popover position. Same
  // technique used by SuperChatActionsMenu — the dropdown is
  // portalled to <body> so the video container's `overflow-hidden`
  // can't clip the menu off the bottom edge of the visible drawer.
  // On open, getBoundingClientRect on the trigger gives us the
  // viewport coordinates; we render the menu at `position: fixed`
  // anchored to the trigger's bottom-right.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const [pos, setPos] = useState<{ top: number; right: number } | null>(
    null
  );
  function openMenu() {
    const el = triggerRef.current;
    if (el) {
      const rect = el.getBoundingClientRect();
      setPos({
        top: rect.bottom + 6,
        right: window.innerWidth - rect.right,
      });
    }
    setMenuOpen(true);
  }
  return (
    // Card takes the full width of the carousel's flex container
    // (its visible viewport). Previously this was hardcoded to
    // `calc(100vw - 1.5rem)`, which only matched the Audio strip's
    // px-3 parent and overshot the available width when the same
    // carousel rendered inside the Video drawer (which adds extra
    // padding stacks). `width: 100%` on a flex shrink-0 child
    // resolves against the flex container's offsetWidth so the
    // card adapts to whatever wrapper padding sits above it.
    <div
      className="snap-start snap-always shrink-0 relative"
      style={{ width: "100%" }}
    >
      <Link
        href={`/posts/${post.id}`}
        // Outer envelope — `border-2 rounded-2xl p-3` is the
        // platform standard for audio-side pinned cards (matches
        // PinnedPresaleChipCard). Translucent dark + border-ink-500
        // internal styling preserved.
        className="
          block rounded-2xl overflow-hidden
          border-2 border-ink-500 hover:border-white
          bg-black/75
          p-3
          transition active:scale-[0.99]
        "
      >
        <div className="flex items-center gap-1.5 text-[10px] mb-1.5 text-ink-400 uppercase tracking-widest font-bold">
          <Pin size={10} className="text-ink-400" />
          Pinned post
          <span className="text-ink-600">·</span>
          <span className="text-ink-400 normal-case tracking-normal font-semibold">
            tap to open
          </span>
        </div>
        <div className="flex items-start gap-2.5">
          {/* Avatar — switched from a custom h-9 w-9 div to the
              shared `<Avatar>` component at size 42 with a 2px
              border so it matches the Super Chat bubble's avatar
              treatment (same rounded-square silhouette, same
              outer dimensions, same border weight). Border color
              stays neutral (ink-500) since this is a post card,
              not a Super Chat — only the shape needs to match. */}
          <Avatar
            src={post.avatarUrl ?? undefined}
            alt={post.username}
            size={42}
            className="border-2 border-ink-500 shrink-0"
          />
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-1 text-[12px] mb-0.5">
              <span className="font-bold text-white truncate">
                {post.displayName ?? post.username}
              </span>
              {post.badges && post.badges.length > 0 && (
                <span className="inline-flex items-center">
                  <BadgeRow badges={post.badges} size={12} max={2} />
                </span>
              )}
              <span className="text-ink-500 ml-0.5">@{post.username}</span>
              <span className="text-ink-500">·</span>
              <span className="text-ink-500">{post.createdAtRel}</span>
            </div>
            <div className="text-[13px] text-ink-100 leading-snug line-clamp-3 whitespace-pre-wrap">
              {post.body}
            </div>
          </div>
        </div>
      </Link>
      {/* 3-dot menu — top-right corner. Trigger has a ref so we
          can compute the dropdown's portal position from the
          trigger's bounding rect. */}
      <button
        ref={triggerRef}
        type="button"
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          if (menuOpen) {
            setMenuOpen(false);
          } else {
            openMenu();
          }
        }}
        aria-label="Pinned post options"
        // Naked dots — matches Super Chat + pinned-presale chip
        // treatment. No background, no border. Larger glyph since
        // there's no chrome to give it visual weight.
        className="absolute top-2 right-2 h-7 w-7 inline-flex items-center justify-center text-white/85 hover:text-white transition z-10"
      >
        <span className="text-[18px] leading-none font-bold">⋯</span>
      </button>
      {mounted &&
        menuOpen &&
        pos &&
        createPortal(
          // Portalled to <body> so the video container's
          // `overflow-hidden` can't clip the menu off the bottom
          // edge of the visible drawer. Same chrome as the Super
          // Chat downward-dropdown popover (opaque dark + green-
          // tinted border + halo) so the two pinned-item dropdowns
          // read as one consistent popover family.
          <>
            <div
              className="fixed inset-0 z-[179]"
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setMenuOpen(false);
              }}
              aria-hidden
            />
            <div
              className="fixed z-[180] min-w-[180px] rounded-xl border border-green-500/55 bg-black/90 py-1"
              style={{
                top: pos.top,
                right: pos.right,
                boxShadow:
                  "0 0 14px rgba(74, 222, 128, 0.22), 0 12px 28px rgba(0, 0, 0, 0.65)",
              }}
              role="menu"
              aria-label="Pinned post actions"
              onClick={(e) => e.stopPropagation()}
            >
              {onOverlay || onUnpin ? (
                <>
                  {onOverlay && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        setMenuOpen(false);
                        onOverlay(post);
                      }}
                      role="menuitem"
                      className="w-full text-left px-3 py-2 text-[13px] text-white hover:bg-white/10 font-semibold transition"
                    >
                      Overlay
                    </button>
                  )}
                  {onUnpin && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        setMenuOpen(false);
                        onUnpin(post.id);
                      }}
                      role="menuitem"
                      // Destructive item — matches SuperChatActionsMenu's
                      // Unpin treatment (text-red-300 + red/15 hover +
                      // `transition` so the bg fade is smooth, not a
                      // jarring snap). Previously this was
                      // `text-red-400 hover:bg-ink-800` with NO
                      // transition class, which made the hover feel
                      // glitchy / transparent on the audio side.
                      className="w-full text-left px-3 py-2 text-[13px] text-red-300 hover:bg-red-500/15 font-semibold transition"
                    >
                      Unpin
                    </button>
                  )}
                </>
              ) : (
                <div className="px-3 py-2 text-[12px] text-ink-500 italic">
                  No actions available
                </div>
              )}
            </div>
          </>,
          document.body
        )}
    </div>
  );
}

/* ── PFP tile ─────────────────────────────────────────────────────── */

function SpacesTile({
  host,
  isSpeaker,
  raisedHand,
  micOn,
  role,
  reactionEmoji,
  cameraTrackByIdentity,
  pendingRequest,
  onTap,
}: {
  host: MobileHost;
  isSpeaker: boolean;
  raisedHand?: boolean;
  micOn?: boolean;
  /** When provided, renders the new Audio-mode layout: explicit role
   *  label below the PFP + raised-hand emoji on the PFP top-right +
   *  muted-only mic indicator on the label row. When omitted (other
   *  modes), keeps the original behavior so Stage / Podcast tiles
   *  don't change. */
  role?: "host" | "cohost" | "speaker" | "listener";
  /** When set, renders a big emoji centered over this tile's PFP.
   *  Cleared by the parent after ~2.5s (Audio-mode reaction overlay). */
  reactionEmoji?: string | null;
  cameraTrackByIdentity?: Map<string, any>;
  /** True when this user has a pending speak / video request. Drives
   *  a small green dot in the bottom-right of the PFP — visible to
   *  EVERYONE in the room (not just hosts) so anyone scrolling the
   *  audience grid can see who's currently asking to come up. */
  pendingRequest?: boolean;
  /** Tap / long-press handler — fires once for either gesture. The
   *  parent decides what to do (typically open the user-profile
   *  bottom sheet). When omitted, falls back to navigating to the
   *  full profile page (legacy behavior for non-grid call sites). */
  onTap?: (host: MobileHost) => void;
}) {
  const router = useRouter();
  const greenBorder = isSpeaker || !!raisedHand;
  const trackRef = cameraTrackByIdentity?.get(host.username);

  // Two distinct click targets on the tile per spec:
  //   • The PFP image (avatar / video track) → `fireAvatarTap`
  //     opens the bottom-sheet profile preview when a parent
  //     wired `onTap`. Falls back to navigating to the full
  //     profile route when no `onTap` was passed.
  //   • The handle + role label rows below the PFP → always
  //     navigate to the full /profile/[username] page (regardless
  //     of whether `onTap` is wired).
  // Splitting these gestures lets the user "peek" at a speaker
  // (avatar tap) or "open" their full profile (handle tap)
  // without having to long-press or remember a hidden gesture.
  function fireAvatarTap() {
    if (onTap) onTap(host);
    else router.push(`/profile/${host.username}`);
  }
  function fireHandleTap() {
    router.push(`/profile/${host.username}`);
  }

  return (
    <div className="flex flex-col items-center gap-2.5 select-none relative">
      <div
        role="button"
        tabIndex={0}
        onClick={fireAvatarTap}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            fireAvatarTap();
          }
        }}
        className={cn(
          "relative w-full aspect-square rounded-xl overflow-hidden bg-ink-900 cursor-pointer",
          // New Audio-mode layout: tiered border styling.
          //   • Hand raised → soft violet glow (priority over speaker
          //     state in case both flags are set).
          //   • Host / Co-host / Speaker → soft green glow.
          //   • Listener → very subtle white hairline.
          // Other modes (role undefined) keep the original
          // green-or-ink ring so Stage / Podcast tiles don't change.
          role !== undefined
            ? raisedHand
              ? "ring-1 ring-amber-300/70"
              : role === "host" || role === "cohost" || role === "speaker"
                ? "ring-2 ring-green-500/70"
                : "ring-1 ring-white/15"
            : greenBorder
              ? "ring-2 ring-green-500"
              : "ring-1 ring-ink-700"
        )}
        style={
          role !== undefined
            ? raisedHand
              ? {
                  // Toned-down amber halo — thinner ring + tighter
                  // single-layer glow that doesn't bleed onto
                  // adjacent tiles. Still warm/amber to read as
                  // "raised hand" vs the green speaker glow, just
                  // less shouty.
                  boxShadow:
                    "0 0 6px rgba(252, 211, 77, 0.45)",
                }
              : role === "host" || role === "cohost" || role === "speaker"
                ? {
                    boxShadow:
                      "0 0 8px rgba(74, 222, 128, 0.45), 0 0 16px rgba(74, 222, 128, 0.22)",
                  }
                : undefined
            : undefined
        }
      >
        {trackRef ? (
          <VideoTrack
            trackRef={trackRef}
            className="w-full h-full object-cover"
          />
        ) : host.avatarUrl ? (
          <Image
            src={host.avatarUrl}
            alt={host.username}
            fill
            sizes="(max-width: 640px) 22vw, (max-width: 1024px) 14vw, 10vw"
            className="object-cover"
          />
        ) : (
          <div className="absolute inset-0 flex items-center justify-center bg-ink-700 text-white font-bold text-xl">
            {host.username.slice(0, 1).toUpperCase()}
          </div>
        )}
        {/* Raised-hand emoji — top-right corner of the PFP. Sits a
            few px inside the tile so the fingers (which point up &
            right on most platforms' ✋ glyph) don't get clipped by
            the parent's `overflow-hidden`. Plain cartoon hand glyph
            (no backdrop pill, no glow, no animation) — the PFP itself
            carries the subtle amber halo as the "noticeable" visual. */}
        {role !== undefined && raisedHand && (
          <div
            className="absolute top-1 right-1 leading-none pointer-events-none"
            style={{
              fontSize: 24,
              filter: "drop-shadow(0 1px 2px rgba(0,0,0,0.55))",
            }}
            aria-label="Hand raised"
          >
            ✋
          </div>
        )}
        {/* Pending speak / video request indicator — tiny gently
            pulsing green dot at the bottom-right of the PFP.
            Visible to EVERYONE in the room (not just hosts) so any
            viewer scrolling the audience grid can see who's
            currently asking to come up. Hard-gated on
            `role === "listener"`: speakers, co-hosts, and the host
            can never wear this dot even if a stale id leaks into
            the request set. Smaller (h-1.5 w-1.5) + thinner ring
            + softer glow than the legacy 3px version, with a
            gentle 1.6s pulse via animate-pulse so it reads as a
            "live" beacon without being noisy. */}
        {pendingRequest && role === "listener" && (
          <div
            className="absolute bottom-1 right-1 h-1.5 w-1.5 rounded-full bg-green-400 ring-1 ring-ink-900 pointer-events-none animate-pulse"
            style={{
              boxShadow:
                "0 0 4px rgba(74, 222, 128, 0.75), 0 0 8px rgba(74, 222, 128, 0.4)",
              animationDuration: "1.6s",
            }}
            aria-label="Requested to join the stage"
          />
        )}
        {/* Live emoji reaction — large, centered over the PFP. The
            keyframe runs across the full 1500ms display window
            (matching the parent's setTimeout) so we get a smooth
            fade-in → hold → fade-out feel like X Spaces, not a hard
            unmount. ease-in-out softens the curve at both edges. */}
        {reactionEmoji && (
          <div
            key={reactionEmoji}
            className="absolute inset-0 flex items-center justify-center pointer-events-none z-10"
            style={{
              filter: "drop-shadow(0 2px 12px rgba(0,0,0,0.9))",
              animation: "sigma-tile-emoji-pop 1500ms ease-in-out forwards",
            }}
            aria-hidden
          >
            {/* Bumped from 56 → 80px so the emoji fills more of the
                tile (covers ~80% of a typical PFP) for the same
                expressive feel as the X Spaces reactions. The earlier
                70% font-size attempt would have resolved against the
                parent text size (~11px), so a hardcoded px value
                stays predictable across tile sizes. */}
            <span style={{ fontSize: 80, lineHeight: 1 }}>
              {reactionEmoji}
            </span>
          </div>
        )}
      </div>

      {/* Handle + role label — wrapped in a single button so taps
          on the @handle, badges, mic glyph, or role label all
          route to the FULL /profile/[username] page. The avatar
          above stays the dedicated "open profile sheet" target.
          Hosts get the explicit "open profile" affordance via the
          underline-on-hover treatment so the gesture is
          discoverable. */}
      <button
        type="button"
        onClick={fireHandleTap}
        className="flex flex-col items-center w-full px-0.5 cursor-pointer focus:outline-none focus-visible:underline hover:underline"
        aria-label={`Open ${host.username}'s profile`}
      >
        <div className="flex items-center justify-center gap-1 w-full">
          <span className="text-[12px] font-extrabold text-white truncate min-w-0 leading-tight">
            @{truncateHandle(host.username)}
          </span>
          {host.badges && host.badges.length > 0 && (
            <span className="shrink-0 inline-flex items-center">
              <BadgeRow badges={host.badges} size={14} max={2} />
            </span>
          )}
          {/* Old layout (Stage/Podcast/etc.) — only show the mic
              glyph when the person is UNMUTED. Muted speakers and
              listeners get no icon at all so silence stays silent.
              The Audio-mode layout (role provided) handles its own
              mic indicator on the label row below. */}
          {role === undefined && isSpeaker && micOn === true && (
            <span className="shrink-0 inline-flex">
              <MicGlyph on={true} />
            </span>
          )}
        </div>

        {role !== undefined ? (
          // Audio-mode label row — explicit role with the mic glyph
          // FIRST (only when unmuted), then the role label. A bit
          // more vertical breathing room from the @handle row above
          // (`mt-1` instead of `-mt-0.5`) so the two lines feel
          // separate.
          //   • Host / Co-host / Speaker → bright "matrix" stencil
          //     green (`text-green-400`) with a soft glow so the
          //     on-stage labels carry the same green-tech aesthetic
          //     as the rest of the Sigma chrome (DiamondGlyph,
          //     points pill, super-chat halo).
          //   • Listener → plain white (matches the @handle row
          //     above), no glow, so the audience reads as quiet
          //     and the green is reserved for on-stage roles only.
          // Mic icon only renders when the person is UNMUTED (was
          // previously the inverse — showing a red MicOff glyph
          // when muted). The new rule: silence is silent, not
          // signposted.
          <div className="flex items-center justify-center gap-1 mt-1">
            {role !== "listener" && micOn === true && (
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
                "text-[10px] uppercase tracking-widest font-extrabold leading-none",
                role === "host" ||
                  role === "cohost" ||
                  role === "speaker"
                  ? "text-green-400"
                  : "text-white"
              )}
              style={
                role === "host" ||
                role === "cohost" ||
                role === "speaker"
                  ? {
                      textShadow:
                        "0 0 4px rgba(74, 222, 128, 0.7), 0 0 8px rgba(74, 222, 128, 0.35)",
                    }
                  : undefined
              }
            >
              {/* Max AI override — when SpacesTile is somehow asked
                  to render the bot (canonical identity "max-ai" /
                  username "maxai"), label as "Co-Pilot" regardless
                  of the computed `role`. Currently Max-bot is
                  rendered through `<MaxCoHostTile />` upstream and
                  shouldn't reach SpacesTile, but this defensive
                  branch keeps the label consistent if a future
                  surface adds him to `speakers` or `audience`.
                  Human "Co-host" / "Host" / "Speaker" / "Listener"
                  labels are untouched. */}
              {host.userId === "max-ai" || host.username === "maxai"
                ? "Co-Pilot"
                : role === "host"
                  ? "Host"
                  : role === "cohost"
                    ? "Co-host"
                    : role === "speaker"
                      ? "Speaker"
                      : "Listener"}
            </span>
          </div>
        ) : host.isCreator ? (
          <div
            className="text-[10px] uppercase tracking-widest font-extrabold text-green-400 mt-1 leading-none"
            style={{
              textShadow:
                "0 0 4px rgba(74, 222, 128, 0.7), 0 0 8px rgba(74, 222, 128, 0.35)",
            }}
          >
            Host
          </div>
        ) : isSpeaker ? (
          <div
            className="text-[10px] uppercase tracking-widest font-extrabold text-green-400 mt-1 leading-none"
            style={{
              textShadow:
                "0 0 4px rgba(74, 222, 128, 0.7), 0 0 8px rgba(74, 222, 128, 0.35)",
            }}
          >
            Speaker
          </div>
        ) : raisedHand ? (
          <div className="text-[10px] uppercase tracking-widest font-extrabold text-green-300 mt-1 leading-none">
            Hand
          </div>
        ) : null}
      </button>
    </div>
  );
}

function MicGlyph({ on }: { on: boolean }) {
  return on ? (
    <Mic
      size={10}
      className="text-green-400 shrink-0"
      style={{ filter: "drop-shadow(0 0 2px rgba(74, 222, 128, 0.6))" }}
    />
  ) : (
    <MicOff size={10} className="text-red-400 shrink-0" />
  );
}

function ReactionPicker({
  onClose,
  onPick,
}: {
  onClose: () => void;
  onPick: (emoji: string) => void;
}) {
  return (
    <>
      <div className="fixed inset-0 z-40" onClick={onClose} aria-hidden />
      <div
        className="
          absolute z-50 -top-12 left-1/2 -translate-x-1/2
          flex items-center gap-1 px-2 py-1.5
          rounded-full bg-black/90 backdrop-blur-md border border-ink-700
        "
        style={{
          boxShadow:
            "0 8px 24px rgba(0, 0, 0, 0.6), 0 0 0 1px rgba(255,255,255,0.08)",
        }}
        role="dialog"
        aria-label="Pick a reaction"
      >
        {REACTION_EMOJIS.map((e) => (
          <button
            key={e}
            type="button"
            onClick={(ev) => {
              ev.stopPropagation();
              onPick(e);
            }}
            className="h-8 w-8 inline-flex items-center justify-center text-base hover:scale-125 active:scale-100 transition"
            aria-label={`Send ${e}`}
          >
            {e}
          </button>
        ))}
      </div>
    </>
  );
}

// Pinned tickers no longer have their own component — they share the
// PinnedPosts carousel above so the user sees one continuous pinned
// row of cards (tickers + posts) right below the Super Chats stack.

function ChatHandle({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="
        mx-3 mb-1 px-3 h-10 rounded-full
        bg-ink-900/90 backdrop-blur
        border-2 border-white/40
        text-white text-xs font-bold tracking-wide
        flex items-center justify-center gap-2
        hover:bg-ink-800 hover:border-white transition shrink-0
      "
    >
      <MessageCircle size={14} />
      Open live chat
    </button>
  );
}

/* ── Podcast view (full-bleed video, overlay tools) ──────────────── */

function PodcastView({
  creator,
  coHosts,
  hosts,
  cameraTrackByIdentity,
  raisedHandUserIds,
  bodyMode,
  setBodyMode,
  onOpenChat,
  onTapHost,
}: MobileLiveLayoutProps & {
  bodyMode: "video" | "faces";
  setBodyMode: (m: "video" | "faces") => void;
  onOpenChat: () => void;
  onTapHost: () => void;
}) {
  const stageHosts = [creator, ...coHosts.slice(0, 3)].filter(
    Boolean
  ) as MobileHost[];
  const tileCount = Math.max(stageHosts.length, 1);

  const gridClass =
    tileCount === 1
      ? "grid-cols-1 grid-rows-1"
      : tileCount === 2
        ? "grid-cols-1 grid-rows-2"
        : "grid-cols-2 grid-rows-2";

  return (
    <div className="relative h-full">
      {bodyMode === "video" ? (
        <div className={cn("grid gap-1 w-full h-full p-1", gridClass)}>
          {stageHosts.map((h) => (
            <PodcastTile
              key={h.userId}
              host={h}
              cameraTrackByIdentity={cameraTrackByIdentity}
              onTap={h.isCreator ? onTapHost : undefined}
            />
          ))}
        </div>
      ) : (
        <div className="h-full overflow-y-auto p-3">
          <div className="grid grid-cols-5 sm:grid-cols-6 lg:grid-cols-8 gap-x-3 gap-y-4">
            {stageHosts.map((h) => (
              <SpacesTile
                key={h.userId}
                host={h}
                isSpeaker
              />
            ))}
            {hosts
              .filter((h) => !stageHosts.find((s) => s.userId === h.userId))
              .map((h) => (
                <SpacesTile
                  key={h.userId}
                  host={h}
                  isSpeaker={false}
                  raisedHand={raisedHandUserIds?.has(h.userId)}
                />
              ))}
          </div>
        </div>
      )}

      <OverlayBottomTools
        bodyMode={bodyMode}
        setBodyMode={setBodyMode}
        onOpenChat={onOpenChat}
      />
    </div>
  );
}

function PodcastTile({
  host,
  cameraTrackByIdentity,
  onTap,
}: {
  host: MobileHost;
  cameraTrackByIdentity: Map<string, any>;
  onTap?: () => void;
}) {
  const trackRef = cameraTrackByIdentity.get(host.username);
  return (
    <div
      className="relative rounded-2xl overflow-hidden border border-white/15 bg-ink-900 min-h-0"
      style={{ boxShadow: "0 6px 18px rgba(0,0,0,0.5)" }}
    >
      {trackRef ? (
        <VideoTrack trackRef={trackRef} className="w-full h-full object-cover" />
      ) : (
        <div className="absolute inset-0 flex items-center justify-center">
          <Avatar
            src={host.avatarUrl}
            alt={host.username}
            size={120}
            className="!rounded-2xl"
          />
        </div>
      )}
      {onTap ? (
        <button
          type="button"
          onClick={onTap}
          aria-label={`Open ${host.username}'s host info`}
          className="absolute bottom-2 left-2 bg-black/70 hover:bg-black/85 transition rounded-md px-2 py-1 text-left"
        >
          <div className="flex items-center gap-1 text-[11px] font-bold text-white">
            <span>@{host.username}</span>
            {host.badges && host.badges.length > 0 && (
              <BadgeRow badges={host.badges} size={11} max={2} />
            )}
          </div>
          <div className="text-[9px] text-ink-300 uppercase tracking-wider">
            {host.isCreator ? "Host" : "Co-host"}
          </div>
        </button>
      ) : (
        <div className="absolute bottom-2 left-2 bg-black/70 rounded-md px-2 py-1">
          <div className="flex items-center gap-1 text-[11px] font-bold text-white">
            <span>@{host.username}</span>
            {host.badges && host.badges.length > 0 && (
              <BadgeRow badges={host.badges} size={11} max={2} />
            )}
          </div>
          <div className="text-[9px] text-ink-300 uppercase tracking-wider">
            {host.isCreator ? "Host" : "Co-host"}
          </div>
        </div>
      )}
    </div>
  );
}

/* ── Trade view ──────────────────────────────────────────────────── */

function TradeView({
  isCreator,
  tradeToken,
  setTradeToken,
  creator,
  coHosts,
  hosts,
  cameraTrackByIdentity,
  raisedHandUserIds,
  bodyMode,
  setBodyMode,
  onOpenChat,
  onTapHost,
}: MobileLiveLayoutProps & {
  bodyMode: "video" | "faces";
  setBodyMode: (m: "video" | "faces") => void;
  onOpenChat: () => void;
  onTapHost: () => void;
}) {
  return (
    <div className="relative h-full">
      {bodyMode === "video" ? (
        <div className="absolute inset-0">
          {tradeToken ? (
            <>
              <CandlestickChart
                seed={tradeToken.address}
                up={tradeToken.change24h >= 0}
              />
              <div className="absolute top-16 right-3 z-20">
                <TokenChip
                  token={tradeToken}
                  canClear={isCreator}
                  onClear={() => setTradeToken(null)}
                />
              </div>
            </>
          ) : (
            <div className="absolute inset-0 flex items-center justify-center px-6">
              <div className="w-full max-w-sm">
                {isCreator ? (
                  <TokenSearch onSelect={setTradeToken} />
                ) : (
                  <div className="text-center text-ink-400 text-sm">
                    Host hasn't picked a token yet…
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className="h-full flex flex-col">
          <div className="flex-1 min-h-0 overflow-y-auto p-3">
            <div className="grid grid-cols-5 sm:grid-cols-6 lg:grid-cols-8 gap-x-3 gap-y-4">
              {creator && <SpacesTile host={creator} isSpeaker />}
              {coHosts.map((h) => (
                <SpacesTile key={h.userId} host={h} isSpeaker />
              ))}
              {hosts
                .filter(
                  (h) =>
                    h.userId !== creator?.userId &&
                    !coHosts.find((c) => c.userId === h.userId)
                )
                .map((h) => (
                  <SpacesTile
                    key={h.userId}
                    host={h}
                    isSpeaker={false}
                    raisedHand={raisedHandUserIds?.has(h.userId)}
                  />
                ))}
            </div>
          </div>
          {tradeToken && (
            <div className="shrink-0 h-20 px-3 border-t border-ink-800 bg-black/60 backdrop-blur relative">
              <div className="absolute inset-0 px-3 opacity-30">
                <CandlestickChart
                  seed={tradeToken.address}
                  up={tradeToken.change24h >= 0}
                />
              </div>
              <div className="relative z-10 h-full flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-xs font-bold text-white truncate">
                    ${tradeToken.ticker}
                  </div>
                  <div className="text-[10px] text-ink-400 truncate">
                    {tradeToken.name}
                  </div>
                </div>
                <div
                  className={cn(
                    "text-xs font-bold tabular-nums",
                    tradeToken.change24h >= 0 ? "text-green-300" : "text-red-300"
                  )}
                >
                  {tradeToken.change24h >= 0 ? "+" : ""}
                  {tradeToken.change24h.toFixed(1)}%
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      <OverlayBottomTools
        bodyMode={bodyMode}
        setBodyMode={setBodyMode}
        onOpenChat={onOpenChat}
      />
    </div>
  );
}

function TokenChip({
  token,
  canClear,
  onClear,
}: {
  token: FakePumpFunToken;
  canClear: boolean;
  onClear: () => void;
}) {
  return (
    <div className="inline-flex items-center gap-2 px-3 h-9 rounded-full bg-black/70 backdrop-blur-md border border-blue-500/40">
      <span className="text-xs font-bold text-white">${token.ticker}</span>
      <span className="text-[10px] text-ink-300 truncate max-w-[120px]">
        {token.name}
      </span>
      <span
        className={cn(
          "text-[10px] font-bold tabular-nums",
          token.change24h >= 0 ? "text-green-300" : "text-red-300"
        )}
      >
        {token.change24h >= 0 ? "+" : ""}
        {token.change24h.toFixed(1)}%
      </span>
      {canClear && (
        <button
          type="button"
          onClick={onClear}
          aria-label="Clear token"
          className="text-ink-300 hover:text-white"
        >
          <X size={12} />
        </button>
      )}
    </div>
  );
}

/* ── Real Sigma launch directory (trade-surface data source) ────────
   The room's tradable-token searches used to run over the DEV-ONLY
   FAKE_PUMPFUN_TOKENS fixture list. Only REAL Sigma launches are
   tradable through our on-chain programs (arbitrary SPL mints have no
   curve Market or DEX Pool), so both searches in this file now run
   over /api/launchpad/live — the same Prisma-backed feed /dex uses —
   filtered to LIVE (bonding curve) + GRADUATED (AMM) launches. */

/** A tradable drawer token = a REAL Sigma launch, shaped as the
 *  FakePumpFunToken the room's pin/overlay/chart plumbing already
 *  speaks, plus the phase the trade sheet needs to route curve ↔ AMM. */
interface SigmaTradableToken extends FakePumpFunToken {
  phase: "live" | "graduated";
  imageUrl: string | null;
}

// Short module-level cache so TokenSearch + the chat drawer's Ticker
// tab (which can both be mounted in one room) share a single fetch,
// while a reopen after the TTL still refreshes prices. Same pattern as
// useSigma's Config cache.
const TRADABLE_CACHE_TTL_MS = 60_000;
let tradableCache: {
  promise: Promise<SigmaTradableToken[]>;
  fetchedAt: number;
} | null = null;

// Mounted useSigmaTradableTokens instances, notified when the cache is
// force-invalidated so they re-fetch IN PLACE (their fetch effect runs
// once per mount otherwise). Used after an on-chain trade rejection on
// a phase:"live" launch — the likeliest cause is that the token
// graduated while we were holding a ≤60s-stale snapshot, so a fresh
// fetch lets the retry route to the AMM instead of the closed curve.
const tradableCacheListeners = new Set<() => void>();

/** Drop the cached launch feed and tell every mounted hook to re-fetch. */
function invalidateTradableCache() {
  tradableCache = null;
  tradableCacheListeners.forEach((notify) => notify());
}

async function fetchSigmaTradableTokens(): Promise<SigmaTradableToken[]> {
  const res = await fetch("/api/launchpad/live", { cache: "no-store" });
  if (!res.ok) throw new Error(`launchpad feed ${res.status}`);
  const body = (await res.json()) as { launches?: LaunchCardData[] };
  return (body.launches ?? [])
    .filter((l) => l.phase === "live" || l.phase === "graduated")
    .map((l) => ({
      ticker: l.ticker,
      name: l.name,
      address: l.mint,
      priceUsd: l.priceUsd,
      change24h: l.change24h,
      marketCapUsd: l.marketCapUsd,
      // The feed doesn't index an all-time-high yet. `null` — NOT the
      // current price — so the chart pill hides its ATH stat instead
      // of rendering the current market cap under an "ATH" label
      // (anchoring at the current price would falsely claim every
      // retraced token is trading at its peak). Mirrors the
      // serializeForCard treatment: athUsd null → hide the readout.
      athUsd: null,
      phase: l.phase as "live" | "graduated",
      imageUrl: l.imageUrl,
    }));
}

/** Load the tradable Sigma launches. `tokens` is null while loading;
 *  `error` is true when the feed request failed (callers render an
 *  honest error row, never a fixture fallback). */
function useSigmaTradableTokens(): {
  tokens: SigmaTradableToken[] | null;
  error: boolean;
} {
  const [tokens, setTokens] = useState<SigmaTradableToken[] | null>(null);
  const [error, setError] = useState(false);
  // Bumped by invalidateTradableCache() so the fetch effect re-runs
  // in place (previous tokens stay rendered until the refresh lands —
  // no loading flash on an invalidation-driven refetch).
  const [version, setVersion] = useState(0);
  useEffect(() => {
    const bump = () => setVersion((v) => v + 1);
    tradableCacheListeners.add(bump);
    return () => {
      tradableCacheListeners.delete(bump);
    };
  }, []);
  useEffect(() => {
    let cancelled = false;
    setError(false);
    if (
      !tradableCache ||
      Date.now() - tradableCache.fetchedAt > TRADABLE_CACHE_TTL_MS
    ) {
      tradableCache = {
        promise: fetchSigmaTradableTokens(),
        fetchedAt: Date.now(),
      };
    }
    tradableCache.promise
      .then((list) => {
        if (!cancelled) setTokens(list);
      })
      .catch(() => {
        // Drop the failed fetch from the cache so the next mount retries.
        tradableCache = null;
        if (!cancelled) setError(true);
      });
    return () => {
      cancelled = true;
    };
  }, [version]);
  return { tokens, error };
}

/** Search the real launch list. Same priority order the old fixture
 *  search used: exact ticker → ticker prefix → ticker contains →
 *  mint address contains. Also matches the display name so "sigma"
 *  finds "$SGMA · Sigma Reserve"-style launches. */
function searchSigmaTokens(
  tokens: SigmaTradableToken[],
  query: string,
  limit: number
): SigmaTradableToken[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const exact: SigmaTradableToken[] = [];
  const prefix: SigmaTradableToken[] = [];
  const contains: SigmaTradableToken[] = [];
  const byAddress: SigmaTradableToken[] = [];
  for (const t of tokens) {
    const tk = t.ticker.toLowerCase();
    const nm = t.name.toLowerCase();
    const ad = t.address.toLowerCase();
    if (tk === q) exact.push(t);
    else if (tk.startsWith(q)) prefix.push(t);
    else if (tk.includes(q) || nm.includes(q)) contains.push(t);
    else if (ad.includes(q)) byAddress.push(t);
  }
  return [...exact, ...prefix, ...contains, ...byAddress].slice(0, limit);
}

function TokenSearch({
  onSelect,
}: {
  onSelect: (t: FakePumpFunToken) => void;
}) {
  const [query, setQuery] = useState("");
  // Real Sigma launches (LIVE + GRADUATED) — no fixture fallback, and
  // no silent-empty either: loading / feed-failure states render
  // honest rows below (mirrors TickerMode's dropdown treatment).
  const { tokens, error } = useSigmaTradableTokens();
  const results = useMemo(
    () => searchSigmaTokens(tokens ?? [], query, 5),
    [tokens, query]
  );
  return (
    <div>
      <input
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="Search Sigma launches (ticker or mint)"
        autoCapitalize="off"
        autoCorrect="off"
        spellCheck={false}
        className="h-11 w-full rounded-2xl bg-ink-900 border border-ink-600 px-4 text-white text-sm placeholder:text-ink-500 focus:outline-none focus:border-blue-400/70 transition font-mono"
      />
      {query.trim() !== "" && (results.length > 0 || tokens === null || error) && (
        <ul className="mt-2 rounded-2xl border border-ink-700 bg-ink-800 overflow-hidden">
          {/* Honest feed states — a query against a still-loading or
              failed feed is NOT the same as "no match". */}
          {tokens === null && !error && (
            <li className="px-3 py-2 text-[11px] text-ink-400">
              Loading Sigma launches…
            </li>
          )}
          {error && (
            <li className="px-3 py-2 text-[11px] text-rose-300">
              Couldn&apos;t load Sigma launches — try again shortly.
            </li>
          )}
          {results.map((t) => (
            <li key={t.address}>
              <button
                type="button"
                onClick={() => onSelect(t)}
                className="w-full text-left px-3 py-2 hover:bg-ink-800 transition flex items-center gap-2"
              >
                <span className="text-sm font-bold text-white">${t.ticker}</span>
                <span className="text-xs text-ink-400 truncate flex-1">
                  {t.name}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function OverlayBottomTools({
  bodyMode,
  setBodyMode,
  onOpenChat,
}: {
  bodyMode: "video" | "faces";
  setBodyMode: (m: "video" | "faces") => void;
  onOpenChat: () => void;
}) {
  return (
    <div className="absolute left-3 right-3 bottom-3 z-20 flex items-center justify-between gap-3 pointer-events-none">
      <div className="inline-flex p-1 rounded-2xl border border-ink-700 bg-black/70 backdrop-blur-md pointer-events-auto">
        <ToolToggle
          active={bodyMode === "video"}
          onClick={() => setBodyMode("video")}
          icon={<VideoIcon size={13} />}
          label="Video"
        />
        <ToolToggle
          active={bodyMode === "faces"}
          onClick={() => setBodyMode("faces")}
          icon={<LayoutGrid size={13} />}
          label="Faces"
        />
      </div>

      <button
        type="button"
        onClick={onOpenChat}
        aria-label="Open chat"
        className="
          h-11 w-11 rounded-full
          bg-black/70 backdrop-blur-md border border-white/30 text-white
          inline-flex items-center justify-center
          hover:bg-black/85 transition pointer-events-auto
        "
        style={{ boxShadow: "0 6px 18px rgba(0,0,0,0.5)" }}
      >
        <MessageCircle size={16} />
      </button>
    </div>
  );
}

function ToolToggle({
  active,
  onClick,
  icon,
  label,
}: {
  active: boolean;
  onClick: () => void;
  icon: React.ReactNode;
  label: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "h-8 px-3 rounded-xl inline-flex items-center gap-1.5 text-xs font-bold transition",
        active ? "bg-white text-black" : "text-ink-200 hover:text-white"
      )}
    >
      {icon}
      {label}
    </button>
  );
}

/* ── Slide-up chat drawer ─────────────────────────────────────────── */

export function ChatDrawer({
  open,
  onClose,
  streamId,
  currentUser,
  spoofMessages,
  pinnedSuperChats,
  pinnedPosts,
  isHost,
  chatMode,
  onSetChatMode,
  myRequestPending,
  onRequestToJoinVideo,
  busy,
  pinnedTickers,
  setPinnedTickers,
  pinnedTickerAddresses,
  setPinnedTickerAddresses,
  overlayTicker,
  setOverlayTicker,
  pinnedCollections,
  setPinnedCollections,
  overlayCollection,
  setOverlayCollection,
  viewMode,
  initialTab,
  initialTicker,
  speakRequests,
  bannerDismissedIds,
  onAcceptSpeakRequest,
  onDeclineSpeakRequest,
  onDismissSpeakBanner,
  onOpenAllRequests,
}: {
  open: boolean;
  onClose: () => void;
  streamId: string;
  currentUser: { id: string; username: string; displayName?: string | null };
  spoofMessages?: SpoofChatMessage[];
  pinnedSuperChats?: SpoofSuperChat[];
  pinnedPosts?: SpoofPinnedPost[];
  isHost: boolean;
  /** Left-drawer chat mode. Hosts/co-hosts/speakers default to "stage" (the
   *  Max-managed stage chat) and can toggle to "public"; audience is always
   *  "public" (the toggle is host-only). */
  chatMode?: "stage" | "public";
  onSetChatMode?: (m: "stage" | "public") => void;
  myRequestPending: boolean;
  onRequestToJoinVideo: () => void | Promise<void>;
  busy?: boolean;
  /** All tokens in the bar (pinned + retained-after-unpin). */
  pinnedTickers: FakePumpFunToken[];
  /** Speaker/co-host/host setter. Pass undefined for listeners. */
  setPinnedTickers?: (tokens: FakePumpFunToken[]) => void;
  /** Subset of pinnedTickers that's actually pinned (gets the strong
   *  styling + sorts to the front of the bar). */
  pinnedTickerAddresses?: Set<string>;
  /** Setter for the pinned-addresses set. Undefined for listeners. */
  setPinnedTickerAddresses?: (next: Set<string>) => void;
  /** Currently overlaid ticker (Video mode only). null when none. */
  overlayTicker: FakePumpFunToken | null;
  /** Speaker/co-host/host setter for the Video-mode overlay. Pass
   *  undefined for listeners. */
  setOverlayTicker?: (t: FakePumpFunToken | null) => void;
  /** Pinned NFT collections (Magic Eden) — same role as
   *  pinnedTickers, mirrored for collections. */
  pinnedCollections: MagicEdenCollection[];
  setPinnedCollections?: (cols: MagicEdenCollection[]) => void;
  /** Currently overlaid NFT collection (Video mode only). */
  overlayCollection: MagicEdenCollection | null;
  setOverlayCollection?: (c: MagicEdenCollection | null) => void;
  /** Active room view mode — drives which buttons render in the
   *  Ticker tab (Audio = Pin only, Video = Pin + Overlay). */
  viewMode: ViewMode;
  /** When provided, set tab to this on drawer open. */
  initialTab?: "chat" | "ticker";
  /** When provided, preselect this token in the Ticker tab. */
  initialTicker?: FakePumpFunToken | null;
  /** Pending speak/video requests — host-side. The drawer renders
   *  the inline notification banner above the Chat / Ticker tab row
   *  whenever the chat tab is active and there's a pending request
   *  the host hasn't dismissed yet. */
  speakRequests?: SpeakRequest[];
  bannerDismissedIds?: Set<string>;
  onAcceptSpeakRequest?: (userId: string) => Promise<void>;
  onDeclineSpeakRequest?: (userId: string) => Promise<void>;
  onDismissSpeakBanner?: (userId: string) => void;
  onOpenAllRequests?: () => void;
}) {
  // Drawer's tab toggle (chat ↔ ticker). Local state — can be overridden
  // by initialTab when the drawer opens from a carousel tap.
  const [tab, setTab] = useState<"chat" | "ticker">("chat");

  // Local "currently viewing" ticker — defaults to initialTicker (if provided),
  // else the first pinned ticker, else null. Each viewer can search for a
  // different one locally, but reopening / clearing falls back to the array.
  const [tickerToken, setTickerToken] = useState<FakePumpFunToken | null>(
    initialTicker ?? pinnedTickers[0] ?? null
  );

  // ── Chat composer state ─────────────────────────────────────────
  // The drawer owns the composer's draft, the local "messages this
  // viewer just sent" buffer, and the active reply target so the
  // chat behaves end-to-end without round-tripping through the
  // (still-stubbed) backend.
  //
  // Why local: the spoof live-room flow doesn't have a setter for
  // `spoofMessages` (those come from immutable test fixtures), and
  // the real ChatPanel uses Supabase broadcasts that the spoof flow
  // doesn't run. Holding the just-sent messages here lets the user's
  // own input show up immediately in the chat — which is what the
  // bug was about: previously the composer cleared the field on
  // Send but never appended anywhere, so nothing rendered.
  //
  // When the real backend lands, swap `appendedMessages` for the
  // broadcast subscription's local cache. The composer's send
  // handler is the only call site that mutates it, so the swap is
  // a single function-body edit, not a refactor.
  const [chatDraft, setChatDraft] = useState("");
  const [appendedMessages, setAppendedMessages] = useState<
    SpoofChatMessage[]
  >([]);
  // Reply target — null when sending a top-level message, populated
  // (with a snapshot of the parent's @username + body snippet) when
  // the user tapped Reply on an existing bubble. Cleared on send,
  // on Esc, and via the X in the inline "Replying to @user" pill
  // above the composer.
  const [replyTarget, setReplyTarget] = useState<
    SpoofChatMessage["replyTo"] | null
  >(null);

  // Combined list rendered by FakeChatList: seed fixtures first,
  // then the messages this viewer has sent in this session. Order
  // matches send time so newest-at-bottom feels natural.
  const combinedMessages: SpoofChatMessage[] = [
    ...(spoofMessages ?? []),
    ...appendedMessages,
  ];

  function sendChatDraft() {
    const body = chatDraft.trim();
    if (!body) return;
    // Optimistic local append — paint the user's own message
    // instantly so the composer feels responsive. The realtime echo
    // (delivered via the Supabase subscription below) will replace
    // this local entry with the canonical server row, matched by
    // `userId` + `body` since the optimistic id won't match.
    const localId = `local-${Date.now()}-${Math.random()
      .toString(36)
      .slice(2, 8)}`;
    setAppendedMessages((prev) => [
      ...prev,
      {
        id: localId,
        username: currentUser.username,
        // Spoof flow doesn't carry the active viewer's avatar URL
        // through MobileLiveLayoutProps yet (see CreateClipModal
        // viewerAvatarUrl note for the same gap). Render with a
        // null avatar — Avatar component falls back to its initial
        // placeholder so the row still looks complete.
        avatarUrl: null,
        body,
        // Snapshot the reply context if any. Cloning rather than
        // referencing means the bubble keeps rendering "Replying
        // to ..." even if the parent ever changes.
        replyTo: replyTarget ?? undefined,
      },
    ]);
    setChatDraft("");
    setReplyTarget(null);

    // Fire the real POST. This is what makes the server-side
    // mention pipeline run — the chat-route handler detects
    // `@maxai` / `hey max` patterns in the body, fires
    // `respondToMaxMention`, and Max's reply arrives back through
    // the same realtime channel we subscribe to below.
    // Best-effort: errors are logged but don't roll back the
    // optimistic local entry, because rolling back mid-conversation
    // feels worse than showing a message that "stuck" locally.
    void fetch(`/api/streams/${streamId}/chat`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ body }),
    })
      .then(async (r) => {
        if (!r.ok) {
          const text = await r.text().catch(() => "");
          // eslint-disable-next-line no-console
          console.error(
            `[ChatDrawer] chat POST failed status=${r.status}:`,
            text
          );
        }
      })
      .catch((err) => {
        // eslint-disable-next-line no-console
        console.error("[ChatDrawer] chat POST threw:", err);
      });
  }

  // ── Initial chat history fetch ────────────────────────────────
  // For real live streams (no spoofMessages seed), pull the current
  // chat history once on mount via GET /api/streams/[id]/chat. The
  // response shape is the same one Max's mention orchestrator
  // writes — { id, body, user: { username, avatarUrl, displayName,
  // isSystemAI } } — so we just convert each message to a
  // SpoofChatMessage and seed `appendedMessages` with them. Without
  // this, opening the drawer on a stream with existing history
  // would show an empty list until the next realtime broadcast.
  // Gated on a ref so we only fetch once per stream session.
  const initialFetchDoneRef = useRef<string | null>(null);
  useEffect(() => {
    if (!streamId) return;
    // Spoof mode owns its own seed via `spoofMessages` — don't hit
    // the API in test fixtures (the test-audio-space streamId
    // resolves to a real DB row now via ensureTestStream, so the
    // GET would actually succeed, but the spoof seed is the
    // authoritative source for the test page's curated content).
    if (spoofMessages) return;
    if (initialFetchDoneRef.current === streamId) return;
    initialFetchDoneRef.current = streamId;
    void fetch(`/api/streams/${streamId}/chat`)
      .then((r) => (r.ok ? r.json() : Promise.reject(r.status)))
      .then((data) => {
        const msgs = (data?.messages ?? []) as Array<{
          id: string;
          body: string;
          user?: {
            username?: string;
            displayName?: string | null;
            avatarUrl?: string | null;
            isSystemAI?: boolean | null;
          };
        }>;
        const seed = msgs
          .filter((m) => m?.id && m?.body && m?.user?.username)
          .map<SpoofChatMessage>((m) => ({
            id: m.id,
            username: m.user!.username!,
            avatarUrl: m.user!.avatarUrl ?? null,
            body: m.body,
            isSystemAI: m.user!.isSystemAI ?? null,
          }));
        // Replace `appendedMessages` once — the initial seed
        // becomes the baseline, and subsequent realtime echoes
        // append on top. Dedupes by id in the subscription handler.
        setAppendedMessages(seed);
      })
      .catch((err) => {
        // eslint-disable-next-line no-console
        console.warn(
          `[ChatDrawer] initial chat fetch failed stream=${streamId}:`,
          err
        );
      });
  }, [streamId, spoofMessages]);

  // ── Realtime subscription ─────────────────────────────────────
  // Listens to the `chat:{streamId}` broadcast channel that the
  // chat POST route + Max-mention orchestrator both write to.
  // Two flavors of inbound message:
  //   (a) ECHOES of THIS user's own POST — match the local
  //       optimistic entry by `userId` + `body` and replace its
  //       `local-*` id with the canonical server id.
  //   (b) NEW messages from anyone else (most importantly: Max
  //       AI's mention reply) — append as a fresh entry.
  // Either way, the converted shape lands in `appendedMessages` so
  // `combinedMessages` (= seed spoofs + appended) renders it
  // through the existing FakeChatList — no new render path needed.
  useEffect(() => {
    if (!streamId) return;
    const supabase = createSupabaseClient();
    const channel = supabase
      .channel(`chat:${streamId}`)
      // ── THE BROADCAST IS A SIGNAL; THE MESSAGE COMES FROM THE GATED GET ──
      // This channel is default-public, so casting its payload meant anyone
      // with the bundled anon key could render a line under the creator's
      // handle — or, via isSystemAI, as Max AI with the orb and green name —
      // in a room they had no access to, persisted nowhere so it never reached
      // the moderator transcript. The server now sends {messageId} only.
      //
      // Everything below this point is unchanged: the same dedupe and the same
      // optimistic-row reconciliation, just fed from server-authored state
      // instead of from whatever arrived on the wire.
      .on("broadcast", { event: "message" }, (payload) => {
        const sig = payload.payload as { messageId?: string };
        if (!sig?.messageId) return;
        void (async () => {
          let m: {
            id?: string;
            body?: string;
            userId?: string;
            user?: {
              id?: string;
              username?: string;
              displayName?: string | null;
              avatarUrl?: string | null;
              isSystemAI?: boolean | null;
            };
          } | undefined;
          try {
            const res = await fetch(`/api/streams/${streamId}/chat`);
            if (!res.ok) return;
            const d = await res.json();
            m = (Array.isArray(d?.messages) ? d.messages : []).find(
              (x: { id?: string }) => x?.id === sig.messageId
            );
          } catch {
            return; // a failed refetch just means this tick shows nothing new
          }
          if (!m?.id || !m?.body || !m?.user?.username) return;
        const incoming: SpoofChatMessage = {
          id: m.id,
          username: m.user.username,
          avatarUrl: m.user.avatarUrl ?? null,
          body: m.body,
          // Crucial: thread `isSystemAI` through so FakeChatList can
          // tell Max apart from human authors when rendering this
          // row. Without it, Max's replies arrive but get rendered
          // as a regular user (no orb, no green name, no gold check).
          isSystemAI: m.user.isSystemAI ?? null,
        };
        setAppendedMessages((prev) => {
          // Already in the list (subsequent broadcast or fast
          // dedupe race) — ignore. Keyed on the server-issued id.
          if (prev.some((p) => p.id === incoming.id)) return prev;
          // Match an optimistic local- entry from the current user
          // with identical body, and replace its id in-place. We
          // match on body + sender username (since the optimistic
          // entry used `currentUser.username`) so we don't swap a
          // local entry with a different user's broadcast.
          const localIdx = prev.findIndex(
            (p) =>
              p.id.startsWith("local-") &&
              p.username === currentUser.username &&
              p.body === incoming.body
          );
          if (localIdx >= 0) {
            const next = [...prev];
            next[localIdx] = { ...next[localIdx], ...incoming };
            return next;
          }
          // Brand-new inbound message (e.g. Max's mention reply,
          // or another participant's chat).
          return [...prev, incoming];
        });
              })();
      })
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [streamId, currentUser.username]);

  // When initialTab is provided and drawer opens, switch to that tab.
  useEffect(() => {
    if (open && initialTab) setTab(initialTab);
  }, [open, initialTab]);

  // Keep local view in sync when the host pins change, or when initialTicker
  // is provided (carousel tap), or when the drawer reopens with a fresh
  // pin landed via broadcast.
  useEffect(() => {
    setTickerToken(initialTicker ?? pinnedTickers[0] ?? null);
  }, [initialTicker, pinnedTickers, open]);

  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, [open]);

  // Portal-mount: SSR returns null; once mounted on the client we
  // render through document.body so the drawer escapes
  // MobileLiveLayout's z-30 stacking context. Without this portal
  // the drawer's z-[200] is LOCAL to the MobileLiveLayout subtree —
  // it paints at z-30 in the viewport, behind the BottomMobileNav
  // (z-[100]), which clips the bottom of the drawer (and hides the
  // composer that lives there).
  //
  // Override target: when the live room is mounted inside the
  // desktop modal (DesktopLiveRoomModal), the modal supplies its
  // own frame element via PortalRootContext so the drawer renders
  // INSIDE the modal — staying within the modal's transform /
  // containment scope instead of escaping to the page. On mobile +
  // the regular live-room page the override is null and we fall
  // back to document.body — the original behavior.
  const portalRootOverride = usePortalRoot();
  const [portalReady, setPortalReady] = useState(false);
  useEffect(() => setPortalReady(true), []);
  if (!portalReady) return null;
  const portalTarget = portalRootOverride ?? document.body;

  return createPortal(
    <>
      {/* Scrim — only RENDERED when open. Mounting/unmounting
          guarantees no stuck pointer-events when closed (more
          robust than relying on a Tailwind class flip). */}
      {open && (
        <div
          className="fixed inset-0 z-[199] bg-black/55"
          onClick={onClose}
          aria-hidden
        />
      )}
      <div
        className="fixed inset-x-0 bottom-0 z-[200] rounded-t-3xl border-t border-ink-700 bg-ink-800 shadow-2xl transition-transform duration-300 ease-out flex flex-col lg:bottom-0"
        style={{
          // Drawer's TOP is anchored just below the main view's
          // pinned area (top bar + title + pinned super chats +
          // pinned post). The bottom now sits flush against the
          // viewport edge — BottomMobileNav is hidden inside live
          // rooms, so we just respect safe-area-inset-bottom for the
          // home indicator on phones. With both `top` and `bottom`
          // (via marginBottom) set, the drawer's height is
          // auto-computed from those constraints.
          // Anchor below the pinned area + the floored top inset
          // (max of notch safe-area and the non-notched device floor)
          // so the drawer top never tucks under the cutout on phones.
          top: `calc(${DRAWER_TOP_PX}px + max(env(safe-area-inset-top), ${TOP_BAR_MIN_INSET_PX}px))`,
          marginBottom: "env(safe-area-inset-bottom)",
          transform: open
            ? "translateY(0)"
            : "translateY(calc(100% + env(safe-area-inset-bottom)))",
        }}
        role="dialog"
        aria-modal="true"
        aria-label="Live room companion"
      >
        <div className="flex items-center justify-center pt-2 pb-1">
          <div className="h-1 w-10 rounded-full bg-ink-600" />
        </div>

        {/* Stage / Public chat toggle — host-side only. Hosts, co-hosts and
            speakers land in Stage Chat (Max-managed) by default and can flip
            to the public room chat; the audience never sees this (they only
            have public chat). The two surfaces share this drawer; wiring
            Stage to its own Max-managed channel (vs the public channel) is the
            backend seam — the role-based drawer logic + toggle are complete. */}
        {isHost && onSetChatMode && (
          <div className="flex justify-center px-3 pb-1.5">
            <div
              role="radiogroup"
              aria-label="Chat mode"
              className="inline-flex rounded-full border border-ink-700 bg-ink-900/80 p-0.5"
            >
              {(["stage", "public"] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  role="radio"
                  aria-checked={(chatMode ?? "stage") === m}
                  onClick={() => onSetChatMode(m)}
                  className={cn(
                    "rounded-full px-3.5 py-1 text-[12px] font-bold transition",
                    (chatMode ?? "stage") === m
                      ? "bg-green-500 text-black"
                      : "text-ink-400 hover:text-white"
                  )}
                >
                  {m === "stage" ? "Stage Chat" : "Public"}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Pending speak / video request notification — host-side
            only, and visible only when the Chat tab is active.
            Sits above the Chat/Ticker tab row. Replaces the old
            full-width top-of-screen banner. */}
        {isHost && tab === "chat" && (
          <SpeakRequestBanner
            requests={speakRequests ?? []}
            dismissedIds={bannerDismissedIds ?? new Set<string>()}
            onAccept={async (userId) => {
              if (onAcceptSpeakRequest) await onAcceptSpeakRequest(userId);
            }}
            onDecline={async (userId) => {
              if (onDeclineSpeakRequest) await onDeclineSpeakRequest(userId);
            }}
            onDismissBanner={(userId) => onDismissSpeakBanner?.(userId)}
            onOpenAll={() => onOpenAllRequests?.()}
            inline
            // Active room mode drives banner copy ("wants to speak"
            // in Audio, "wants to join video" in Video / STAGE) so
            // the host always sees what they'd actually be granting.
            viewMode={viewMode}
          />
        )}

        {/* Drawer header — Chat / Ticker tab toggle on the left,
            close X on the right. */}
        <div className="flex items-center gap-2 px-3 pb-2">
          <div
            role="radiogroup"
            aria-label="Drawer mode"
            className="inline-flex p-1 rounded-2xl border border-ink-700 bg-ink-900/80"
          >
            <DrawerTab
              active={tab === "chat"}
              onClick={() => setTab("chat")}
              icon={<MessageCircle size={13} />}
              label="Chat"
            />
            <DrawerTab
              active={tab === "ticker"}
              onClick={() => setTab("ticker")}
              icon={<LineChart size={13} />}
              label="Ticker"
            />
          </div>
          <div className="flex-1" />
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="h-8 w-8 rounded-full inline-flex items-center justify-center text-ink-300 hover:text-white hover:bg-ink-800 transition shrink-0"
          >
            <X size={14} />
          </button>
        </div>

        {tab === "chat" ? (
          // `flex-1 min-h-0` (NOT `h-full`) so this wrapper takes
          // only the REMAINING height after the drawer's drag
          // handle + tab row above. With `h-full` it can overflow
          // those siblings and either clip the composer at the
          // bottom or break the messages-area scroll.
          <div className="flex-1 min-h-0 flex flex-col">
            {/* Request-to-join only. Pinned super chats and pinned
                post were removed from the drawer per the new spec —
                they live exclusively on the main live-room screen
                now (above the audience grid / video). The drawer's
                Chat tab is just messages + composer; Ticker tab is
                its own thing. */}
            {!isHost && (
              <div className="shrink-0 px-3 pt-2 pb-1">
                <button
                  type="button"
                  onClick={onRequestToJoinVideo}
                  disabled={busy}
                  className={cn(
                    "w-full h-12 rounded-2xl border-2 inline-flex items-center justify-center gap-2 text-sm font-extrabold tracking-wide transition disabled:opacity-50",
                    myRequestPending
                      ? "bg-white text-black border-white"
                      : "border-green-400 text-green-400 hover:bg-green-400/10"
                  )}
                  style={
                    !myRequestPending
                      ? {
                          boxShadow:
                            "0 0 12px rgba(74, 222, 128, 0.45), 0 0 22px rgba(74, 222, 128, 0.25)",
                        }
                      : undefined
                  }
                >
                  <Hand size={14} />
                  {myRequestPending
                    ? "Request sent — tap to cancel"
                    : "Request to join video"}
                </button>
              </div>
            )}

            {/* Chat messages — fills the remaining space, scrolls.
                ALWAYS renders through FakeChatList now (was a
                ternary that fell through to the legacy ChatPanel
                for real streams). The legacy ChatPanel internally
                renders <SuperChatsPanel> — the OLD design with the
                Sparkles header icon, no per-bubble 3-dot menu, no
                Σ glyph in the corner, and no donor avatar. That
                styling diverges from the rest of the room's
                visual language.
                FakeChatList renders the newer styled chat rows
                (including the Max AI orb + green name + gold check
                + Σ chip treatment from earlier work). Both real
                live streams AND spoof fixtures use this same
                render path now — spoofMessages is just the
                "preloaded seed" the test page provides; the
                realtime subscription + initial-fetch logic above
                handles the same job for production streams. */}
            <div className="flex-1 min-h-0 overflow-y-auto px-2 pt-1 pb-2">
              <FakeChatList
                // For real streams `combinedMessages` is just
                // `appendedMessages` (no spoof seed); for the test
                // space it's seed-fixtures-then-appended.
                messages={combinedMessages}
                isHost={isHost}
                onInviteToVideo={(username) => {
                  // eslint-disable-next-line no-console
                  console.log("[chat] invite to video:", username);
                }}
                // Tap-to-reply — sets the inline pill above the
                // composer to a snapshot of the target's @handle
                // and a 60-char body snippet. Sending fires the
                // pill into the appended message's replyTo field.
                onReply={(target) =>
                  setReplyTarget({
                    username: target.username,
                    bodySnippet:
                      target.body.length > 60
                        ? `${target.body.slice(0, 60)}…`
                        : target.body,
                  })
                }
              />
            </div>

            {/* "Replying to @user" pill — only mounts when the user
                has tapped Reply on a bubble. Sits above the composer
                so the relationship between the pill and the input is
                obvious. The X cancels the reply (composer reverts to
                a top-level send); Esc inside the input does the same. */}
            {replyTarget && (
              <div className="shrink-0 mx-3 mb-2 flex items-start gap-2 rounded-2xl border border-zinc-700 bg-ink-800 px-3 py-2">
                <div className="flex-1 min-w-0">
                  <div className="text-[10px] uppercase tracking-widest font-bold text-zinc-400">
                    Replying to @{replyTarget.username}
                  </div>
                  <div className="mt-0.5 text-[12px] text-zinc-300 leading-snug truncate">
                    {replyTarget.bodySnippet}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setReplyTarget(null)}
                  aria-label="Cancel reply"
                  className="shrink-0 h-7 w-7 rounded-full inline-flex items-center justify-center text-zinc-300 hover:text-white hover:bg-zinc-800 transition"
                >
                  <X size={14} />
                </button>
              </div>
            )}

            {/* Composer — built as <div role="form"> not <form>
                because the <form> element has been HMR-fragile in
                this file. Submit logic on the input's
                onKeyDown(Enter) and the button's onClick — no real
                HTML form submission needed. Stock zinc-* palette
                only so no transparent-palette-token surprises. */}
            <div
              role="form"
              aria-label="Send a chat message"
              className="shrink-0 flex items-center gap-2 px-3 py-3 min-h-[68px] border-t border-zinc-800 bg-ink-800"
            >
              <input
                type="text"
                value={chatDraft}
                onChange={(e) => setChatDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    sendChatDraft();
                  } else if (e.key === "Escape" && replyTarget) {
                    // Escape clears an active reply target without
                    // also clearing the draft text the user has typed.
                    e.preventDefault();
                    setReplyTarget(null);
                  }
                }}
                placeholder={
                  replyTarget
                    ? `Reply to @${replyTarget.username}…`
                    : "Send a message…"
                }
                autoCapitalize="sentences"
                autoCorrect="on"
                className="flex-1 h-11 rounded-full bg-zinc-800 border border-zinc-700 px-4 text-white text-sm placeholder:text-zinc-400 focus:outline-none focus:border-white transition"
              />
              <button
                type="button"
                aria-label={replyTarget ? "Send reply" : "Send message"}
                disabled={!chatDraft.trim()}
                onClick={sendChatDraft}
                className="h-11 w-11 shrink-0 rounded-full bg-white text-black inline-flex items-center justify-center hover:bg-zinc-100 active:scale-95 transition disabled:opacity-40 disabled:cursor-not-allowed"
              >
                <Send size={18} />
              </button>
            </div>
          </div>
        ) : (
          <TickerMode
            selected={tickerToken}
            onSelect={setTickerToken}
            onClear={() => setTickerToken(null)}
            isHost={isHost}
            pinnedTickers={pinnedTickers}
            setPinnedTickers={setPinnedTickers}
            pinnedTickerAddresses={pinnedTickerAddresses}
            setPinnedTickerAddresses={setPinnedTickerAddresses}
            overlayTicker={overlayTicker}
            setOverlayTicker={setOverlayTicker}
            pinnedCollections={pinnedCollections}
            setPinnedCollections={setPinnedCollections}
            overlayCollection={overlayCollection}
            setOverlayCollection={setOverlayCollection}
            viewMode={viewMode}
          />
        )}

      </div>
    </>,
    portalTarget
  );
}

/* Single tab pill used in the drawer header. Same shape as the
   existing AudioVideoToggle so the room reads consistently across
   surfaces. */
function DrawerTab({
  active,
  onClick,
  icon,
  label,
}: {
  active: boolean;
  onClick: () => void;
  icon: React.ReactNode;
  label: string;
}) {
  // Shared tab pill used by the chat drawer's Chat / Ticker toggle.
  // Style mirrors PresalePanel's tabs so the three drawers (chat,
  // ticker, presale/predictions) feel like one coordinated set:
  //   • h-9 rounded-xl with a 2px black border for a clean rectangle
  //     silhouette that registers against the dark drawer chrome.
  //   • Yellow translucent fill — a stronger tint when active, a
  //     subtler version when inactive, so the active tab pops
  //     without losing the family identity.
  // Hover state on inactive tabs nudges the fill brighter to signal
  // tappability without going all the way to active.
  return (
    <button
      type="button"
      role="radio"
      aria-checked={active}
      onClick={onClick}
      className={cn(
        "h-9 px-3.5 rounded-xl border-2 border-black inline-flex items-center gap-1.5 text-[12px] font-extrabold tracking-tight transition",
        active
          ? "bg-yellow-400/40 text-white"
          : "bg-yellow-400/25 text-black/70 hover:bg-yellow-400/35 hover:text-black/90"
      )}
    >
      {icon}
      {label}
    </button>
  );
}

/* Ticker mode body for the chat drawer. Search input pinned at the
   top, big live chart below. The chart uses the same Moralis iframe
   pattern as TradeView (with a procedural placeholder underlay so
   the surface never reads as empty / loading). */
function TickerMode({
  selected,
  onSelect,
  onClear,
  isHost,
  pinnedTickers,
  setPinnedTickers,
  pinnedTickerAddresses,
  setPinnedTickerAddresses,
  overlayTicker,
  setOverlayTicker,
  pinnedCollections,
  setPinnedCollections,
  overlayCollection,
  setOverlayCollection,
  viewMode,
}: {
  selected: FakePumpFunToken | null;
  onSelect: (t: FakePumpFunToken) => void;
  onClear: () => void;
  /** True for speakers / co-hosts / hosts (anyone on stage). Listeners
   *  pass false so the Pin / Overlay action row is hidden entirely. */
  isHost: boolean;
  /** All tokens currently in the bar (pinned + retained-after-unpin). */
  pinnedTickers: FakePumpFunToken[];
  /** Speaker-side setter — when omitted, the action row is hidden. */
  setPinnedTickers?: (tokens: FakePumpFunToken[]) => void;
  /** Addresses of tokens in pinnedTickers that are currently pinned.
   *  Drives the Pin/Unpin label and the strong-vs-subdued styling on
   *  the cards. */
  pinnedTickerAddresses?: Set<string>;
  /** Setter for the pinned-addresses set. */
  setPinnedTickerAddresses?: (next: Set<string>) => void;
  /** Currently overlaid ticker (Video mode only). */
  overlayTicker: FakePumpFunToken | null;
  /** Speaker-side setter for the in-video overlay. When omitted (or
   *  not in Video mode), the Overlay button doesn't render. */
  setOverlayTicker?: (t: FakePumpFunToken | null) => void;
  /** Pinned NFT collections + setter — Magic Eden equivalent of
   *  pinnedTickers. */
  pinnedCollections: MagicEdenCollection[];
  setPinnedCollections?: (cols: MagicEdenCollection[]) => void;
  /** Overlaid NFT collection (Video mode only). */
  overlayCollection: MagicEdenCollection | null;
  setOverlayCollection?: (c: MagicEdenCollection | null) => void;
  /** Active view mode — drives which action buttons render. */
  viewMode: ViewMode;
}) {
  // USD-first: figures stated at the live rate; withheld when down.
  const { price: nftSolUsd } = useSolUsd();
  const [query, setQuery] = useState("");
  const [showResults, setShowResults] = useState(false);
  // Real Sigma launches (LIVE curve + GRADUATED AMM) — the only mints
  // tradable through our programs. The search runs locally over the
  // fetched feed; sigmaTokens === null means the feed is still loading.
  const { tokens: sigmaTokens, error: sigmaTokensError } =
    useSigmaTradableTokens();
  const results = useMemo(
    () => searchSigmaTokens(sigmaTokens ?? [], query, 6),
    [sigmaTokens, query]
  );

  // Magic Eden collection search. Debounced + cancellable so we don't
  // hammer the proxy on every keystroke. `collectionResults` is the
  // most recent fetch's payload; empty when the query is too short
  // or didn't match anything on Magic Eden.
  const [collectionResults, setCollectionResults] = useState<
    MagicEdenCollection[]
  >([]);
  const [collectionsLoading, setCollectionsLoading] = useState(false);
  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      setCollectionResults([]);
      setCollectionsLoading(false);
      return;
    }
    let cancelled = false;
    setCollectionsLoading(true);
    const handle = window.setTimeout(async () => {
      const cols = await searchMagicEdenCollections(trimmed);
      if (cancelled) return;
      setCollectionResults(cols);
      setCollectionsLoading(false);
    }, 300);
    return () => {
      cancelled = true;
      window.clearTimeout(handle);
    };
  }, [query]);

  // Locally-selected NFT collection — mirrors `selected` (token) but
  // is a separate slot, so the user can browse collections without
  // losing their previously-selected token. The action row below
  // looks at whichever is currently selected to decide what to
  // pin / overlay.
  const [selectedCollection, setSelectedCollection] =
    useState<MagicEdenCollection | null>(null);

  // Chart is now an inline SVG candlestick component (CandlestickChart
  // from TradeViewLayout). Deterministic per token address, renders
  // synthetic OHLC data so spoof tokens still look like a real chart
  // surface. Empty seed → "No chart data" empty state. No iframe, no
  // network, no async race conditions.

  // Whether the currently-viewed ticker is already in the pinned array.
  // Drives the Pin / Unpin label.
  // True when the currently-viewed token is actually pinned (gets the
  // strong styling). With the new model, "in pinnedTickers" is no
  // longer the same as "pinned" — a token can be in pinnedTickers but
  // unpinned (subdued styling). When pinnedTickerAddresses is provided,
  // it's the source of truth; falling back to "in pinnedTickers" only
  // when the prop is omitted (legacy callers).
  const isCurrentPinned =
    !!selected &&
    (pinnedTickerAddresses
      ? pinnedTickerAddresses.has(selected.address)
      : pinnedTickers.some((t) => t.address === selected.address));
  // Same check, but for the currently-viewed collection.
  const isCollectionPinned =
    !!selectedCollection &&
    pinnedCollections.some((c) => c.symbol === selectedCollection.symbol);
  // Listeners (isHost === false) can't pin or overlay — the entire
  // action row is hidden. Speakers / co-hosts / hosts get the row.
  const canManagePin = isHost && !!setPinnedTickers;
  const canManageCollectionPin = isHost && !!setPinnedCollections;
  // Overlay is Video-mode only and requires a setter from the parent.
  const canOverlay =
    isHost && viewMode === "STAGE" && !!setOverlayTicker;
  const canOverlayCollection =
    isHost && viewMode === "STAGE" && !!setOverlayCollection;
  const isCurrentOverlay =
    !!selected && !!overlayTicker && overlayTicker.address === selected.address;
  const isCollectionOverlay =
    !!selectedCollection &&
    !!overlayCollection &&
    overlayCollection.symbol === selectedCollection.symbol;

  return (
    <div className="flex-1 min-h-0 flex flex-col">
      {/* Search row — input + selected chip + clear. The chip can
          represent EITHER a token (existing) OR a Magic Eden NFT
          collection — whichever the user picked from the dropdown. */}
      <div className="shrink-0 px-3 pt-1 pb-2">
        {selected ? (
          <div className="flex items-center gap-2">
            <div className="flex-1 min-w-0 flex items-center gap-2 px-3 h-10 rounded-2xl bg-black/40 backdrop-blur-md border border-blue-500/40">
              <span className="text-sm font-bold text-white">
                ${selected.ticker}
              </span>
              <span className="text-xs text-ink-200/80 truncate flex-1">
                {selected.name}
              </span>
              <span
                className={cn(
                  "text-[11px] font-bold tabular-nums",
                  selected.change24h >= 0
                    ? "text-green-300"
                    : "text-red-300"
                )}
              >
                {selected.change24h >= 0 ? "+" : ""}
                {selected.change24h.toFixed(1)}%
              </span>
            </div>
            <button
              type="button"
              onClick={() => {
                setQuery("");
                setShowResults(false);
                onClear();
              }}
              aria-label="Clear ticker"
              className="h-10 w-10 rounded-full inline-flex items-center justify-center bg-black/40 backdrop-blur-md border border-white/20 text-ink-200 hover:text-white hover:border-white transition"
            >
              <X size={14} />
            </button>
          </div>
        ) : selectedCollection ? (
          <div className="flex items-center gap-2">
            <div className="flex-1 min-w-0 flex items-center gap-2 px-3 h-10 rounded-2xl bg-black/40 backdrop-blur-md border border-purple-500/40">
              <span className="text-[10px] uppercase tracking-widest font-extrabold text-purple-300 shrink-0">
                NFT
              </span>
              <span className="text-sm font-bold text-white truncate">
                {selectedCollection.name}
              </span>
              <span className="text-[11px] text-ink-200/80 tabular-nums shrink-0 ml-auto">
                {nftSolUsd != null
                  ? `$${(selectedCollection.floorPriceSol * nftSolUsd).toFixed(2)}`
                  : "—"}
              </span>
            </div>
            <button
              type="button"
              onClick={() => {
                setSelectedCollection(null);
                setQuery("");
                setShowResults(false);
              }}
              aria-label="Clear collection"
              className="h-10 w-10 rounded-full inline-flex items-center justify-center bg-black/40 backdrop-blur-md border border-white/20 text-ink-200 hover:text-white hover:border-white transition"
            >
              <X size={14} />
            </button>
          </div>
        ) : (
          <div className="relative">
            <input
              type="text"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setShowResults(true);
              }}
              onFocus={() => setShowResults(true)}
              onBlur={() => setTimeout(() => setShowResults(false), 120)}
              placeholder="Search Sigma launches or NFT collections…"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              className="h-10 w-full rounded-2xl bg-black/40 backdrop-blur-md border border-white/20 px-3 text-white text-sm placeholder:text-ink-300 focus:outline-none focus:border-blue-400/70 transition font-mono"
            />
            {showResults &&
              query.trim() !== "" &&
              (results.length > 0 ||
                sigmaTokens === null ||
                sigmaTokensError ||
                collectionResults.length > 0 ||
                collectionsLoading) && (
                <div className="absolute z-10 mt-1 left-0 right-0 rounded-2xl border border-white/15 bg-black/80 backdrop-blur-md shadow-2xl max-h-72 overflow-y-auto">
                  {/* Token results — real Sigma launches from
                      /api/launchpad/live. Honest loading / error rows
                      while the feed resolves; no fixture fallback. */}
                  {sigmaTokens === null && !sigmaTokensError && (
                    <div className="px-3 py-2 text-[11px] text-ink-400">
                      Loading Sigma launches…
                    </div>
                  )}
                  {sigmaTokensError && (
                    <div className="px-3 py-2 text-[11px] text-rose-300">
                      Couldn&apos;t load Sigma launches — try again shortly.
                    </div>
                  )}
                  {results.length > 0 && (
                    <>
                      <div className="px-3 pt-2 pb-1 text-[10px] uppercase tracking-widest font-bold text-ink-400">
                        Tokens
                      </div>
                      <ul>
                        {results.map((t) => (
                          <li key={t.address}>
                            <button
                              type="button"
                              onMouseDown={(e) => {
                                e.preventDefault();
                                setSelectedCollection(null);
                                onSelect(t);
                                setQuery("");
                                setShowResults(false);
                              }}
                              className="w-full text-left px-3 py-2 hover:bg-ink-800 transition flex items-center gap-2"
                            >
                              <span className="text-sm font-bold text-white shrink-0">
                                ${t.ticker}
                              </span>
                              <span className="text-xs text-ink-300 truncate flex-1">
                                {t.name}
                              </span>
                              <span
                                className={cn(
                                  "text-[11px] font-bold tabular-nums shrink-0",
                                  t.change24h >= 0 ? "text-green-300" : "text-red-300"
                                )}
                              >
                                {t.change24h >= 0 ? "+" : ""}
                                {t.change24h.toFixed(1)}%
                              </span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    </>
                  )}

                  {/* NFT collection results — Magic Eden. Only render
                      the section if either we found something or we're
                      still loading; we explicitly skip rendering the
                      section when we know there's nothing on ME. */}
                  {(collectionResults.length > 0 || collectionsLoading) && (
                    <>
                      <div className="px-3 pt-2 pb-1 text-[10px] uppercase tracking-widest font-bold text-purple-300/80">
                        NFT Collections
                        {collectionsLoading && (
                          <span className="ml-1 text-ink-500 normal-case tracking-normal">
                            searching…
                          </span>
                        )}
                      </div>
                      <ul>
                        {collectionResults.map((c) => (
                          <li key={c.symbol}>
                            <button
                              type="button"
                              onMouseDown={(e) => {
                                e.preventDefault();
                                onClear(); // clear any token selection
                                setSelectedCollection(c);
                                setQuery("");
                                setShowResults(false);
                              }}
                              className="w-full text-left px-3 py-2 hover:bg-ink-800 transition flex items-center gap-2"
                            >
                              {/* tiny thumbnail if ME provides one */}
                              {c.image ? (
                                /* eslint-disable-next-line @next/next/no-img-element */
                                <img
                                  src={c.image}
                                  alt=""
                                  loading="lazy"
                                  decoding="async"
                                  className="h-6 w-6 rounded-md object-cover shrink-0 bg-ink-800"
                                />
                              ) : (
                                <div className="h-6 w-6 rounded-md bg-ink-800 shrink-0" />
                              )}
                              <span className="text-sm font-bold text-white truncate flex-1">
                                {c.name}
                              </span>
                              <span className="text-[11px] text-ink-300 tabular-nums shrink-0">
                                {nftSolUsd != null
                                  ? `$${(c.floorPriceSol * nftSolUsd).toFixed(2)}`
                                  : "—"}
                              </span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    </>
                  )}
                </div>
              )}
          </div>
        )}
      </div>

      {/* Action row — hosts / co-hosts / speakers only. The buttons
          target whichever the user is currently viewing — a token
          (existing path) OR a Magic Eden NFT collection (new). */}
      {canManagePin && selectedCollection ? (
        // ── Collection action row ──
        <div className="shrink-0 px-3 pb-2">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                if (!setPinnedCollections) return;
                if (isCollectionPinned) {
                  setPinnedCollections(
                    pinnedCollections.filter(
                      (c) => c.symbol !== selectedCollection.symbol
                    )
                  );
                } else if (
                  !pinnedCollections.some(
                    (c) => c.symbol === selectedCollection.symbol
                  )
                ) {
                  setPinnedCollections([
                    ...pinnedCollections,
                    selectedCollection,
                  ]);
                }
              }}
              disabled={!canManageCollectionPin}
              className={cn(
                "flex-1 h-9 rounded-2xl border-2 inline-flex items-center justify-center gap-1.5 text-[12px] font-extrabold tracking-wide transition disabled:opacity-40 disabled:cursor-not-allowed",
                isCollectionPinned
                  ? "bg-white text-black border-white"
                  : "border-purple-400 text-purple-300 hover:bg-purple-400/10"
              )}
              style={
                !isCollectionPinned
                  ? {
                      boxShadow:
                        "0 0 10px rgba(168, 85, 247, 0.4), 0 0 20px rgba(168, 85, 247, 0.22)",
                    }
                  : undefined
              }
            >
              <Pin size={12} />
              {isCollectionPinned
                ? `Unpin ${selectedCollection.name}`
                : `Pin ${selectedCollection.name}`}
            </button>
            {canOverlayCollection && (
              <button
                type="button"
                onClick={() => {
                  if (!setOverlayCollection) return;
                  setOverlayCollection(
                    isCollectionOverlay ? null : selectedCollection
                  );
                }}
                className={cn(
                  "flex-1 h-9 rounded-2xl border-2 inline-flex items-center justify-center gap-1.5 text-[12px] font-extrabold tracking-wide transition",
                  isCollectionOverlay
                    ? "bg-white text-black border-white"
                    : "border-blue-400 text-blue-300 hover:bg-blue-400/10"
                )}
                style={
                  !isCollectionOverlay
                    ? {
                        boxShadow:
                          "0 0 10px rgba(96, 165, 250, 0.4), 0 0 20px rgba(96, 165, 250, 0.22)",
                      }
                    : undefined
                }
              >
                <LineChart size={12} />
                {isCollectionOverlay ? "Hide Overlay" : "Overlay"}
              </button>
            )}
          </div>
          {(() => {
            // Only count actually-pinned tokens here, not the full bar
            // (the bar can hold tokens that have been unpinned but
            // retained for reference). Falls back to pinnedTickers
            // for callers that haven't migrated to the addresses set.
            const pinnedTickerNames = pinnedTickerAddresses
              ? pinnedTickers
                  .filter((t) => pinnedTickerAddresses.has(t.address))
                  .map((t) => `$${t.ticker}`)
              : pinnedTickers.map((t) => `$${t.ticker}`);
            const pinnedCollectionNames = pinnedCollections.map((c) =>
              c.symbol.toUpperCase()
            );
            const allPinned = [...pinnedTickerNames, ...pinnedCollectionNames];
            if (allPinned.length === 0) return null;
            return (
              <div className="text-[10px] text-ink-400 text-center mt-1">
                Pinned: {allPinned.join(", ")}
              </div>
            );
          })()}
        </div>
      ) : canManagePin ? (
        // ── Token action row (original path) ──
        <div className="shrink-0 px-3 pb-2">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                if (!setPinnedTickers || !selected) return;
                // New unpin semantics:
                //   • Pin   = add token to bar (if not already there) AND
                //             mark its address as pinned.
                //   • Unpin = leave token in bar (it stays visible in
                //             subdued styling), just remove its address
                //             from the pinned set.
                // The legacy single-array fallback is kept for callers
                // that haven't migrated (no pinnedTickerAddresses prop)
                // — those still get the old "remove on unpin" behavior.
                if (isCurrentPinned) {
                  if (setPinnedTickerAddresses && pinnedTickerAddresses) {
                    const next = new Set(pinnedTickerAddresses);
                    next.delete(selected.address);
                    setPinnedTickerAddresses(next);
                  } else {
                    // Legacy path — only hit when caller hasn't wired
                    // the addresses set + setter. Keeps old behavior.
                    setPinnedTickers(
                      pinnedTickers.filter((t) => t.address !== selected.address)
                    );
                  }
                } else {
                  if (!pinnedTickers.some((t) => t.address === selected.address)) {
                    setPinnedTickers([...pinnedTickers, selected]);
                  }
                  if (setPinnedTickerAddresses) {
                    const next = new Set(pinnedTickerAddresses ?? []);
                    next.add(selected.address);
                    setPinnedTickerAddresses(next);
                  }
                }
              }}
              disabled={!selected}
              className={cn(
                "flex-1 h-9 rounded-2xl border-2 inline-flex items-center justify-center gap-1.5 text-[12px] font-extrabold tracking-wide transition disabled:opacity-40 disabled:cursor-not-allowed",
                isCurrentPinned
                  ? "bg-white text-black border-white"
                  : "border-green-400 text-green-400 hover:bg-green-400/10"
              )}
              style={
                !isCurrentPinned && selected
                  ? {
                      boxShadow:
                        "0 0 10px rgba(74, 222, 128, 0.4), 0 0 20px rgba(74, 222, 128, 0.22)",
                    }
                  : undefined
              }
            >
              <Pin size={12} />
              {isCurrentPinned
                ? `Unpin $${selected!.ticker}`
                : selected
                  ? `Pin $${selected.ticker}`
                  : "Pin"}
            </button>
            {canOverlay && (
              <button
                type="button"
                onClick={() => {
                  if (!setOverlayTicker || !selected) return;
                  setOverlayTicker(isCurrentOverlay ? null : selected);
                }}
                disabled={!selected}
                className={cn(
                  "flex-1 h-9 rounded-2xl border-2 inline-flex items-center justify-center gap-1.5 text-[12px] font-extrabold tracking-wide transition disabled:opacity-40 disabled:cursor-not-allowed",
                  isCurrentOverlay
                    ? "bg-white text-black border-white"
                    : "border-blue-400 text-blue-300 hover:bg-blue-400/10"
                )}
                style={
                  !isCurrentOverlay && selected
                    ? {
                        boxShadow:
                          "0 0 10px rgba(96, 165, 250, 0.4), 0 0 20px rgba(96, 165, 250, 0.22)",
                      }
                    : undefined
                }
                aria-label={
                  isCurrentOverlay
                    ? `Hide overlay for $${selected!.ticker}`
                    : selected
                      ? `Overlay $${selected.ticker} on the video`
                      : "Overlay a ticker on the video"
                }
              >
                <LineChart size={12} />
                {isCurrentOverlay
                  ? "Hide Overlay"
                  : selected
                    ? `Overlay $${selected.ticker}`
                    : "Overlay"}
              </button>
            )}
          </div>
          {(() => {
            // Only count actually-pinned tokens here, not the full bar
            // (the bar can hold tokens that have been unpinned but
            // retained for reference). Falls back to pinnedTickers
            // for callers that haven't migrated to the addresses set.
            const pinnedTickerNames = pinnedTickerAddresses
              ? pinnedTickers
                  .filter((t) => pinnedTickerAddresses.has(t.address))
                  .map((t) => `$${t.ticker}`)
              : pinnedTickers.map((t) => `$${t.ticker}`);
            const pinnedCollectionNames = pinnedCollections.map((c) =>
              c.symbol.toUpperCase()
            );
            const allPinned = [...pinnedTickerNames, ...pinnedCollectionNames];
            if (allPinned.length === 0) return null;
            return (
              <div className="text-[10px] text-ink-400 text-center mt-1">
                Pinned: {allPinned.join(", ")}
              </div>
            );
          })()}
        </div>
      ) : null}

      {/* Chart — fills the rest of the drawer. Same level of
          translucency as the search bar so both surfaces feel like
          the same glass panel sitting on top of the video. The
          ChartPlaceholder line keeps its bright green stroke; the
          Moralis iframe is dimmed via mix-blend-screen so its dark
          background doesn't reintroduce opacity but the chart's
          green stroke + activity stays readable. */}
      <div className="flex-1 min-h-0 px-3 pb-3">
        <div className="relative w-full h-full rounded-2xl overflow-hidden border border-white/15 bg-black/30 backdrop-blur-md">
          {selected ? (
            <>
              {/* Pump.fun-style candlestick chart. Deterministic per
                  address; gracefully renders "No chart data" if seed
                  is empty. `priceUsd` lets the right-axis labels
                  show real dollar ticks anchored to the token's
                  current price. */}
              <CandlestickChart
                seed={selected.address}
                up={selected.change24h >= 0}
                priceUsd={selected.priceUsd}
              />

              {/* Top-left chart stats — market cap + 24h % change.
                  Same translucent glass treatment as the search bar
                  so it feels like part of the same panel. The %
                  flips green/red based on direction. */}
              <div className="absolute top-3 left-3 z-10 inline-flex flex-col gap-0.5 px-2.5 py-1.5 rounded-xl bg-black/55 backdrop-blur-md border border-white/15 pointer-events-none">
                <div className="text-[10px] uppercase tracking-widest font-bold text-ink-300 leading-none">
                  MC
                </div>
                <div className="text-[13px] font-extrabold text-white tabular-nums leading-tight">
                  ${formatCompactUsd(selected.marketCapUsd)}
                </div>
                <div
                  className={cn(
                    "text-[11px] font-bold tabular-nums leading-tight",
                    selected.change24h >= 0
                      ? "text-green-300"
                      : "text-red-300"
                  )}
                  style={
                    selected.change24h >= 0
                      ? {
                          textShadow:
                            "0 0 6px rgba(74, 222, 128, 0.6)",
                        }
                      : {
                          textShadow:
                            "0 0 6px rgba(248, 113, 113, 0.55)",
                        }
                  }
                >
                  {selected.change24h >= 0 ? "+" : ""}
                  {selected.change24h.toFixed(1)}% · 24h
                </div>
              </div>
            </>
          ) : selectedCollection ? (
            // NFT collection — no chart yet (per spec: "Start simple
            // — just search + display the collection. We'll add
            // charts later"). Render a hero card with the
            // collection's stats: floor, lifetime volume, listed.
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 px-6 text-center">
              {selectedCollection.image ? (
                /* eslint-disable-next-line @next/next/no-img-element */
                <img
                  src={selectedCollection.image}
                  alt={selectedCollection.name}
                  className="h-24 w-24 rounded-2xl object-cover bg-ink-800 ring-2 ring-purple-400/40"
                />
              ) : (
                <div className="h-24 w-24 rounded-2xl bg-ink-800 ring-2 ring-purple-400/40" />
              )}
              <div>
                <div className="text-base font-extrabold text-white">
                  {selectedCollection.name}
                </div>
                <div className="text-[11px] uppercase tracking-widest text-purple-300/80 font-bold mt-0.5">
                  {selectedCollection.symbol}
                </div>
              </div>
              <div className="grid grid-cols-3 gap-3 w-full max-w-xs text-center">
                <div>
                  <div className="text-[10px] uppercase tracking-widest text-ink-400 font-bold">
                    Floor
                  </div>
                  <div className="text-[13px] font-extrabold text-white tabular-nums">
                    {nftSolUsd != null
                      ? `$${(selectedCollection.floorPriceSol * nftSolUsd).toFixed(2)}`
                      : "—"}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] uppercase tracking-widest text-ink-400 font-bold">
                    Vol All
                  </div>
                  <div className="text-[13px] font-extrabold text-white tabular-nums">
                    {nftSolUsd != null
                      ? `$${formatCompactUsd(selectedCollection.volumeAllSol * nftSolUsd).replace(/^\$/, "")}`
                      : "—"}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] uppercase tracking-widest text-ink-400 font-bold">
                    Listed
                  </div>
                  <div className="text-[13px] font-extrabold text-white tabular-nums">
                    {formatCount(selectedCollection.listedCount)}
                  </div>
                </div>
              </div>
              <div className="text-[10px] text-ink-500 italic">
                Source: Magic Eden · charts coming soon
              </div>
            </div>
          ) : (
            <div className="absolute inset-0 flex items-center justify-center px-6 text-center text-ink-200 text-sm">
              Search a ticker or NFT collection above to load it here.
            </div>
          )}
        </div>
      </div>

      {/* Buy / Sell surface. Only REAL Sigma launches trade here —
          a LIVE launch routes to the bonding curve (useSigma buy/
          sell), a GRADUATED one to the AMM (useSigmaDex swap), both
          via the shared useTokenTrade router the desktop swap panels
          use. `launch` is the selected token matched against the
          real feed; null (after load) renders an honest "not
          tradable" state — non-Sigma SPL mints have no on-chain
          Market/Pool in our programs, so we never pretend. */}
      {selected && (
        <div className="shrink-0 px-3 pb-3">
          <BuySellButton
            token={selected}
            launch={
              sigmaTokens?.find((t) => t.address === selected.address) ?? null
            }
            launchesLoading={sigmaTokens === null && !sigmaTokensError}
          />
        </div>
      )}
    </div>
  );
}

/** The connected wallet's SPL position in the selected mint. Raw is
 *  the exact on-chain amount (what a full-balance sell submits);
 *  ui/decimals drive display + typed-amount → raw conversion. */
interface SplPosition {
  raw: bigint;
  ui: number;
  decimals: number;
}

/** Strip non-numerics AND collapse to a single decimal point (so
 *  "1.2.3" can't slip through parseFloat as a silently-different
 *  value). Mirrors the desktop DecksDrawer helper. */
function tradeDecimalOnly(v: string): string {
  return v.replace(/[^0-9.]/g, "").replace(/(\..*)\./g, "$1");
}

/** Decimal string → raw token bigint WITHOUT a float round-trip
 *  (parseFloat("0.1") * 1e6 style math drops precision on big
 *  balances). Truncates extra fractional digits past `decimals`. */
function uiAmountToRaw(amount: string, decimals: number): bigint {
  const [whole, frac = ""] = amount.split(".");
  const fracPadded = (frac + "0".repeat(decimals)).slice(0, decimals);
  try {
    return (
      BigInt(whole || "0") * 10n ** BigInt(decimals) +
      BigInt(fracPadded || "0")
    );
  } catch {
    return 0n;
  }
}

/** Raw token bigint → compact display string. */
function rawToUiString(raw: bigint, decimals: number): string {
  const ui = Number(raw) / 10 ** decimals;
  if (!Number.isFinite(ui)) return "—";
  if (ui >= 1_000_000) return `${(ui / 1_000_000).toFixed(2)}M`;
  if (ui >= 1_000) return `${(ui / 1_000).toFixed(2)}K`;
  return ui.toLocaleString("en-US", { maximumFractionDigits: 4 });
}

/** Ask the server whether `wallet` may buy on `mint`'s bonding curve
 *  (Whitelist-Only Bonding Curve gate). Local mirror of the module-
 *  private helper in SimpleSwapPanel — fails OPEN on any network/parse
 *  error so a transient outage never blocks normal trading; the
 *  on-chain program remains the final arbiter either way. */
async function checkCurveWhitelist(
  mint: string,
  wallet: string
): Promise<{ allowed: boolean; reason: string }> {
  try {
    const res = await fetch(
      `/api/launchpad/whitelist/check?mint=${encodeURIComponent(
        mint
      )}&wallet=${encodeURIComponent(wallet)}`
    );
    if (!res.ok) return { allowed: true, reason: "" };
    const body = (await res.json()) as { allowed?: boolean; reason?: string };
    return { allowed: body.allowed !== false, reason: body.reason ?? "" };
  } catch {
    return { allowed: true, reason: "" };
  }
}

function BuySellButton({
  token,
  launch,
  launchesLoading,
}: {
  /** The drawer's selected token (visual identity — ticker/name). */
  token: FakePumpFunToken;
  /** The matching REAL Sigma launch, or null when the selected token
   *  isn't in the live feed (not tradable through our programs). */
  launch: SigmaTradableToken | null;
  /** True while the launch feed is still loading (no verdict yet). */
  launchesLoading: boolean;
}) {
  // Three-state CTA, now driven by REAL state:
  //   1. Signed out / wallet not provisioned → disabled "Sign in to
  //      trade". Privy embedded wallets are provisioned at signup, so
  //      signed-in users always have one — there is NO separate
  //      "connect" step to offer, and we never fake one.
  //   2. Wallet ready, 0 balance in this mint → single green Buy.
  //   3. Wallet ready, > 0 held               → Buy + Sell pair.
  // Ownership comes from a real SPL balance read (ATA lookup on the
  // shared devnet connection, same pattern as lib/privy/balances.ts).
  const wallet = useSigmaWallet();
  const [position, setPosition] = useState<SplPosition | null>(null);
  // Bumped after every confirmed trade to re-read the position (so a
  // first buy immediately reveals the Sell button).
  const [positionVersion, setPositionVersion] = useState(0);
  const [sheetSide, setSheetSide] = useState<"buy" | "sell" | null>(null);
  // True while the sheet's tx is signed-and-broadcast (set via
  // TradeSheet's onSendingChange). A ref, not state: it only gates the
  // close-on-selection-change effect below and must be readable inside
  // it without re-running anything.
  const sendingRef = useRef(false);
  // The launch the open sheet was opened FOR. Lets the sheet render
  // even after the drawer's selection moves to a token with no Sigma
  // launch (launch prop → null) while a tx is in flight — the
  // `!launch` early-return below must never unmount a mid-send sheet.
  const sheetLaunchRef = useRef<SigmaTradableToken | null>(null);

  const walletAddress = wallet.ready ? wallet.address : null;
  const mintAddress = launch?.address ?? null;

  // Close any open trade sheet when the selection changes — carrying
  // a half-typed BONK buy onto a different mint would be a mis-trade.
  // EXCEPT while a tx is in flight: unmounting mid-send would orphan
  // an already-broadcast transaction (the user never sees the
  // signature, balances never refresh, and the natural "it went away"
  // reaction is to submit AGAIN — a real double-spend). The sheet
  // pins its own launch at mount, so staying open is safe.
  useEffect(() => {
    if (!sendingRef.current) setSheetSide(null);
  }, [mintAddress]);

  useEffect(() => {
    let cancelled = false;
    setPosition(null);
    if (!walletAddress || !mintAddress) return;
    (async () => {
      try {
        // Token-2022 aware: every post-pivot launch mint is Token-2022,
        // whose ATA differs from the legacy SPL-Token one.
        const ata = await associatedTokenAddressFor(
          getConnection(),
          new PublicKey(mintAddress),
          new PublicKey(walletAddress)
        );
        const bal = await getConnection().getTokenAccountBalance(
          ata,
          "confirmed"
        );
        if (cancelled) return;
        setPosition({
          raw: BigInt(bal.value.amount),
          ui: bal.value.uiAmount ?? 0,
          decimals: bal.value.decimals,
        });
      } catch {
        // ATA doesn't exist (never held this mint) or RPC hiccup —
        // treat as zero. Launchpad mints init with 6 decimals (see
        // aggregateSweep TOKEN_DECIMALS); only the sell path needs
        // decimals and it re-reads them from a real balance anyway.
        if (!cancelled) setPosition({ raw: 0n, ui: 0, decimals: 6 });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [walletAddress, mintAddress, positionVersion]);

  // 1. Signed out / Privy still bootstrapping — honest disabled state.
  if (!walletAddress) {
    return (
      <button
        type="button"
        disabled
        className="w-full h-12 rounded-2xl bg-white/10 border border-white/15 text-ink-300 text-sm font-extrabold tracking-wide cursor-not-allowed inline-flex items-center justify-center"
      >
        Sign in to trade
      </button>
    );
  }

  // Feed still loading — no tradability verdict yet.
  if (launchesLoading) {
    return (
      <button
        type="button"
        disabled
        className="w-full h-12 rounded-2xl bg-white/10 border border-white/15 text-ink-300 text-sm font-extrabold tracking-wide cursor-not-allowed inline-flex items-center justify-center gap-2"
      >
        <Loader2 size={14} className="animate-spin" />
        Loading Sigma markets…
      </button>
    );
  }

  // In-drawer trade sheet replaces the button row while open. Rendered
  // BEFORE the `!launch` gate below: the sheet pins the launch it was
  // opened for, and a selection change to a NON-tradable token (launch
  // prop → null) while a tx is in flight must not unmount it — same
  // orphaned-broadcast hazard the guarded close effect above prevents.
  // Prefer the live feed row when it's still the same mint (so a
  // phase flip after a cache invalidation reaches the sheet).
  if (sheetSide && sheetLaunchRef.current) {
    const sheetLaunch =
      launch && launch.address === sheetLaunchRef.current.address
        ? launch
        : sheetLaunchRef.current;
    return (
      <TradeSheet
        launch={sheetLaunch}
        side={sheetSide}
        position={position}
        solBalance={wallet.solBalance}
        onClose={() => setSheetSide(null)}
        onSendingChange={(inFlight) => {
          sendingRef.current = inFlight;
        }}
        onTraded={() => {
          // Confirmed on-chain — re-read both sides of the wallet.
          setPositionVersion((v) => v + 1);
          void wallet.refresh();
        }}
      />
    );
  }

  // Selected token isn't a Sigma launch — our programs can't trade it.
  if (!launch) {
    return (
      <button
        type="button"
        disabled
        className="w-full h-12 rounded-2xl bg-white/10 border border-white/15 text-ink-400 text-sm font-extrabold tracking-wide cursor-not-allowed inline-flex items-center justify-center"
      >
        <span className="truncate">
          ${token.ticker} isn&apos;t a Sigma launch — not tradable here
        </span>
      </button>
    );
  }

  /** Open the sheet — pins the launch it's opened for (see
   *  sheetLaunchRef) so later selection changes can't swap it. */
  function openSheet(side: "buy" | "sell") {
    sheetLaunchRef.current = launch;
    setSheetSide(side);
  }

  // 2. Wallet ready, no position — single green Buy.
  if (!position || position.raw <= 0n) {
    return (
      <BuyTokenButton
        token={token}
        fullWidth
        onClick={() => openSheet("buy")}
      />
    );
  }

  // 3. Wallet ready with a position — Buy + Sell side-by-side at
  // equal widths (`flex-1` on both keeps them matched regardless of
  // ticker length).
  return (
    <div className="flex gap-2 w-full">
      <BuyTokenButton token={token} onClick={() => openSheet("buy")} />
      <SellTokenButton token={token} onClick={() => openSheet("sell")} />
    </div>
  );
}

/** Green Buy button — used either solo (when the user holds 0 of
 *  this token) or as the left half of the Buy + Sell pair. Opens the
 *  in-drawer trade sheet. */
function BuyTokenButton({
  token,
  fullWidth,
  onClick,
}: {
  token: FakePumpFunToken;
  /** When true, the button takes the full width of the container.
   *  Otherwise it uses `flex-1` to share the row with a Sell sibling. */
  fullWidth?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "h-12 rounded-2xl bg-green-500 text-black text-sm font-extrabold tracking-wide hover:bg-green-400 transition active:scale-[0.98] inline-flex items-center justify-center",
        fullWidth ? "w-full" : "flex-1 min-w-0"
      )}
      style={{
        boxShadow:
          "0 0 12px rgba(34, 197, 94, 0.45), 0 0 22px rgba(34, 197, 94, 0.22)",
      }}
    >
      <span className="truncate">Buy ${token.ticker}</span>
    </button>
  );
}

/** Red Sell button — only renders when the user holds a balance,
 *  paired with BuyTokenButton on the left. Opens the trade sheet. */
function SellTokenButton({
  token,
  onClick,
}: {
  token: FakePumpFunToken;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="h-12 flex-1 min-w-0 rounded-2xl bg-red-600 text-white text-sm font-extrabold tracking-wide hover:bg-red-500 transition active:scale-[0.98] inline-flex items-center justify-center"
      style={{
        boxShadow:
          "0 0 12px rgba(239, 68, 68, 0.45), 0 0 22px rgba(239, 68, 68, 0.22)",
      }}
    >
      <span className="truncate">Sell ${token.ticker}</span>
    </button>
  );
}

/** FLOOR for the SOL kept out of a max-buy. The real reserve is
 *  sized per-trade from the ACTIVE preset's execution plan (see
 *  tradeFeeBufferSol) — a flat 0.01 under-reserves whenever the user
 *  configured a high priority fee or a sniper preset (whose Jito tip
 *  ALONE can be 0.01 SOL), and sniper plans skip preflight, so an
 *  under-funded Max buy would fail ON-CHAIN and still burn its fees. */
const SOL_FEE_BUFFER = 0.01;
/** Rent-exempt minimum for a 165-byte SPL token account (lamports) —
 *  a first buy of a mint creates the buyer's ATA, so Max reserves it. */
const ATA_RENT_LAMPORTS = 2_039_280;
/** Base signature fee for a single-signer tx (lamports). */
const BASE_FEE_LAMPORTS = 5_000;

/** SOL a buy must keep back for execution overhead under the CURRENT
 *  trade preset: base fee + priority fee (CU budget × the plan's
 *  per-CU price) + builder tip (sniper presets) + ATA rent, floored at
 *  SOL_FEE_BUFFER. Mirrors WithdrawModal's reserve, but trade-aware. */
function tradeFeeBufferSol(): number {
  const plan = resolveSniperPlan();
  // µLamports/CU × CU ÷ 1e6 → lamports of priority fee.
  const priorityLamports =
    (plan.computeUnitPriceMicroLamports * ASSUMED_COMPUTE_UNITS) / 1e6;
  const lamports =
    BASE_FEE_LAMPORTS + priorityLamports + plan.tipLamports + ATA_RENT_LAMPORTS;
  return Math.max(SOL_FEE_BUFFER, lamports / LAMPORTS_PER_SOL);
}

/** Compact in-drawer trade sheet. Routes by launch phase through the
 *  SAME hook the desktop swap panels use (useTokenTrade): LIVE →
 *  bonding-curve buy/sell (useSigma), GRADUATED → AMM swap
 *  (useSigmaDex) with the resolved referral wallet. The hook owns the
 *  quote → min-out (slippage) derivation and the sign/send/confirm
 *  path — no new signing plumbing here.
 *
 *  State machine: input → confirm → sending → success | error.
 *  `sending` disables the confirm CTA (double-send guard); error and
 *  success both offer a way back, so the sheet can never get stuck. */
function TradeSheet({
  launch: launchProp,
  side,
  position,
  solBalance,
  onClose,
  onSendingChange,
  onTraded,
}: {
  launch: SigmaTradableToken;
  side: "buy" | "sell";
  /** Wallet's SPL position in this mint — null while the read is in
   *  flight. The sell side needs it for Max + ui→raw conversion. */
  position: SplPosition | null;
  /** Wallet SOL balance (whole SOL) from the wallet snapshot; null
   *  while loading. Bounds the buy side (with a fee buffer). */
  solBalance: number | null;
  onClose: () => void;
  /** Mirrors the sign-and-broadcast window (true while a tx is in
   *  flight). The parent uses it to keep this sheet MOUNTED across
   *  selection changes — unmounting mid-send orphans a broadcast tx. */
  onSendingChange: (inFlight: boolean) => void;
  /** Fired once per CONFIRMED trade so the parent re-reads balances. */
  onTraded: () => void;
}) {
  // The sheet trades the launch it was OPENED for. While a tx is in
  // flight the parent keeps us mounted even if the drawer's selection
  // moves on (see BuySellButton's guarded close effect), so pin the
  // launch at mount and absorb ONLY same-mint updates (e.g. a phase
  // flip live→graduated after invalidateTradableCache re-fetches the
  // feed) — never a different token's row mid-flight.
  const [launch, setLaunch] = useState(launchProp);
  useEffect(() => {
    if (launchProp.address === launch.address) setLaunch(launchProp);
  }, [launchProp, launch.address]);

  // Same router the desktop panels construct: phase decides the venue.
  const trade = useTokenTrade({ mint: launch.address, phase: launch.phase });
  // Referral payout wallet (?ref= link or signup referrer) — the hook
  // forwards it to the AMM swap only; the curve has no referrer leg.
  const referrer = useReferrerWallet();

  const [amount, setAmount] = useState("");
  const [step, setStep] = useState<
    "input" | "confirm" | "sending" | "success" | "error"
  >("input");
  // Estimated out-amount for the confirm step — null while the spot
  // quote is in flight, "" when the estimate isn't available (we still
  // allow the trade; min-out protection happens inside the hook).
  const [estOut, setEstOut] = useState<string | null>(null);
  const [signature, setSignature] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  // Signature of a BROADCAST tx whose confirmation failed/timed out
  // (TxError.signature) — it may still land on-chain, so the error
  // card must surface it and warn before inviting a retry.
  const [errorSignature, setErrorSignature] = useState<string | null>(null);

  const numeric = Number(amount);
  const isBuy = side === "buy";
  const decimals = position?.decimals ?? 6;
  // USD-first (founder 2026-08-23): the BUY amount is typed in dollars;
  // the SOL leg is sized at the live rate and fails closed without it.
  const { price: sheetSolUsd } = useSolUsd();
  const buySol =
    isBuy && sheetSolUsd != null && sheetSolUsd > 0
      ? numeric / sheetSolUsd
      : null;

  // Max: buy = SOL balance minus the fee buffer; sell = full position.
  // The buffer is sized from the ACTIVE preset's execution plan (tip +
  // priority fee + ATA rent), not the flat floor — see tradeFeeBufferSol.
  const feeBuffer = tradeFeeBufferSol();
  const maxBuy =
    solBalance !== null ? Math.max(0, solBalance - feeBuffer) : null;
  const maxSell = position?.ui ?? 0;

  const sellRaw = isBuy ? 0n : uiAmountToRaw(amount, decimals);
  // Validation: > 0 always; upper bound enforced when the balance is
  // known (unknown balances fall through — the chain rejects overdrafts
  // and the error surfaces below).
  const amountValid =
    amount !== "" &&
    Number.isFinite(numeric) &&
    numeric > 0 &&
    (isBuy
      ? buySol != null && (maxBuy === null || buySol <= maxBuy)
      : position !== null && sellRaw > 0n && sellRaw <= position.raw);

  /** input → confirm. Kicks off the spot estimate in the background;
   *  the confirm card shows "estimating…" until it lands. */
  function review() {
    if (!amountValid) return;
    setStep("confirm");
    setEstOut(null);
    void (async () => {
      try {
        if (isBuy) {
          // Dollars → SOL → tokens at the active venue's spot price.
          if (buySol == null) {
            setEstOut("");
            return;
          }
          const rawOut = await trade.tokensForSol(buySol);
          setEstOut(
            rawOut > 0n ? `≈ ${rawToUiString(rawOut, decimals)} ${launch.ticker}` : ""
          );
        } else {
          // Tokens → SOL via the venue's tokens-per-SOL spot rate.
          const perSol = await trade.tokensForSol(1);
          if (perSol > 0n) {
            const sol = Number(sellRaw) / Number(perSol);
            setEstOut(
              Number.isFinite(sol) && sheetSolUsd != null
                ? `≈ $${(sol * sheetSolUsd).toFixed(2)}`
                : ""
            );
          } else {
            setEstOut("");
          }
        }
      } catch {
        setEstOut(""); // estimate unavailable — trade still allowed
      }
    })();
  }

  /** confirm → sending → success | error. Mirrors SimpleSwapPanel's
   *  submit: whitelist gate on curve buys, shared slippage preset,
   *  referrer forwarded (AMM-only inside the hook). */
  async function submit() {
    if (step === "sending") return; // double-send guard
    setStep("sending");
    setErrorMsg(null);
    setErrorSignature(null);
    // Tell the parent a tx is (about to be) in flight so the sheet
    // can't be unmounted out from under an already-broadcast send.
    onSendingChange(true);
    try {
      if (!trade.configured) {
        throw new TxError({
          message: `Trading isn't configured in this environment (${trade.missingEnvKeys.join(", ")}).`,
          code: "NOT_CONFIGURED",
        });
      }
      const slippagePct = getActivePreset().slippagePct;
      let result;
      if (isBuy) {
        // Whitelist-Only Bonding Curve gate — curve buys only
        // (graduated tokens aren't whitelist-gated). Fails open.
        if (!trade.isAmm && trade.walletAddress) {
          const gate = await checkCurveWhitelist(
            launch.address,
            trade.walletAddress
          );
          if (!gate.allowed) {
            throw new TxError({
              message:
                gate.reason || "This coin's bonding curve is whitelist-only.",
              code: "WHITELIST_ONLY",
            });
          }
        }
        if (buySol == null) {
          throw new TxError({
            message: "Live price unavailable — try again in a moment.",
            code: "NO_LIVE_PRICE",
          });
        }
        result = await trade.buy(buySol, slippagePct, { referrer });
      } else {
        result = await trade.sell(sellRaw, slippagePct, { referrer });
      }
      setSignature(result.signature);
      setStep("success");
      onTraded();
    } catch (e) {
      if (e instanceof NoWalletError) {
        setErrorMsg("Wallet not ready to sign — reload and try again.");
      } else if (e instanceof TxError) {
        setErrorMsg(`${e.code}: ${e.message}`);
        // CONFIRM_FAILED / TX_ERROR carry the broadcast signature —
        // the tx may still land within blockhash validity, so the
        // error card shows it + a "check before retrying" warning
        // instead of a bare retry invitation.
        setErrorSignature(e.signature ?? null);
        // A rejected phase:"live" trade is the classic graduation-
        // while-the-sheet-was-open symptom (our phase snapshot is up
        // to 60s stale). Re-fetch the feed so a retry — and every
        // other consumer — routes against the CURRENT phase.
        if (launch.phase === "live") invalidateTradableCache();
      } else {
        setErrorMsg(e instanceof Error ? e.message : "Trade failed.");
      }
      setStep("error");
    } finally {
      onSendingChange(false);
    }
  }

  const venueLabel =
    launch.phase === "graduated" ? "Sigma AMM" : "Bonding curve";

  return (
    <div className="w-full rounded-2xl bg-black/60 backdrop-blur-md border border-white/15 p-3 space-y-2.5">
      {/* Header — side + ticker + venue chip + close. */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2 min-w-0">
          <span
            className={cn(
              "text-sm font-extrabold tracking-wide",
              isBuy ? "text-green-300" : "text-red-300"
            )}
          >
            {isBuy ? "Buy" : "Sell"} ${launch.ticker}
          </span>
          <span className="shrink-0 px-1.5 py-0.5 rounded-md bg-white/10 text-[9px] uppercase tracking-widest font-bold text-ink-300">
            {venueLabel}
          </span>
        </div>
        {/* Close is DISABLED while the tx is in flight — dismissing a
            sheet whose transaction is already broadcast hides the
            outcome and invites a duplicate submit. Guarded twice
            (disabled + handler check) so a stale pointer event can't
            slip through. */}
        <button
          type="button"
          onClick={() => {
            if (step !== "sending") onClose();
          }}
          disabled={step === "sending"}
          aria-label="Close trade sheet"
          className="h-7 w-7 rounded-full inline-flex items-center justify-center text-ink-300 hover:text-white hover:bg-white/10 transition disabled:opacity-30 disabled:pointer-events-none"
        >
          <X size={13} />
        </button>
      </div>

      {step === "success" ? (
        // ── Success — real signature + devnet explorer link. ──
        <div className="space-y-2">
          <div className="rounded-xl border border-green-400/50 bg-green-500/15 px-3 py-2 text-[12px] text-green-200 font-bold space-y-1">
            <div className="inline-flex items-center gap-1.5">
              <Check size={13} />
              {isBuy ? "Bought" : "Sold"} ${launch.ticker} — confirmed
            </div>
            <div className="font-mono text-[10px] text-green-100/90 break-all">
              tx: {signature?.slice(0, 32)}…
            </div>
            <a
              href={`https://explorer.solana.com/tx/${signature}${EXPLORER_CLUSTER_PARAM}`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-block text-[11px] underline text-green-300 hover:text-green-200"
            >
              View on Solana Explorer
            </a>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-full h-10 rounded-xl bg-white/10 border border-white/15 text-white text-[12px] font-extrabold tracking-wide hover:bg-white/15 transition"
          >
            Done
          </button>
        </div>
      ) : step === "error" ? (
        // ── Error — readable message, never stuck: back to input.
        // When the failure carries a SIGNATURE (confirm timeout on a
        // BROADCAST tx), the trade may still land on-chain — so show
        // the sig + explorer link and warn before the retry CTA;
        // blindly resubmitting would be a second real trade. ──
        <div className="space-y-2">
          <div className="rounded-xl border border-rose-400/45 bg-rose-500/10 px-3 py-2 text-[11px] text-rose-200 font-bold break-words space-y-1">
            <div>{errorMsg}</div>
            {errorSignature && (
              <>
                <div className="font-mono text-[10px] font-normal text-rose-100/90 break-all">
                  tx: {errorSignature.slice(0, 32)}…
                </div>
                <div className="font-normal text-rose-200/90">
                  This transaction WAS broadcast and may still confirm —
                  check the explorer before retrying, or you could trade
                  twice.
                </div>
                <a
                  href={`https://explorer.solana.com/tx/${errorSignature}${EXPLORER_CLUSTER_PARAM}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-block text-[11px] underline text-rose-100 hover:text-white"
                >
                  View on Solana Explorer
                </a>
              </>
            )}
          </div>
          <button
            type="button"
            onClick={() => setStep("input")}
            className="w-full h-10 rounded-xl bg-white/10 border border-white/15 text-white text-[12px] font-extrabold tracking-wide hover:bg-white/15 transition"
          >
            {errorSignature ? "Back (check explorer first)" : "Try again"}
          </button>
        </div>
      ) : step === "confirm" || step === "sending" ? (
        // ── Confirm / sending — amount recap + est. out + slippage. ──
        <div className="space-y-2">
          <div className="rounded-xl bg-white/5 border border-white/10 px-3 py-2 space-y-1 text-[12px]">
            <div className="flex justify-between text-ink-200">
              <span>You {isBuy ? "pay" : "sell"}</span>
              <span className="font-bold text-white tabular-nums">
                {isBuy ? `$${amount}` : `${amount} ${launch.ticker}`}
              </span>
            </div>
            <div className="flex justify-between text-ink-200">
              <span>You receive</span>
              <span className="font-bold text-white tabular-nums">
                {estOut === null
                  ? "estimating…"
                  : estOut === ""
                    ? "est. unavailable"
                    : estOut}
              </span>
            </div>
            <div className="flex justify-between text-ink-400 text-[10px]">
              <span>Max slippage</span>
              <span className="tabular-nums">
                {getActivePreset().slippagePct}%
              </span>
            </div>
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setStep("input")}
              disabled={step === "sending"}
              className="flex-1 h-11 rounded-xl bg-white/10 border border-white/15 text-white text-[12px] font-extrabold tracking-wide hover:bg-white/15 transition disabled:opacity-40"
            >
              Back
            </button>
            <button
              type="button"
              onClick={submit}
              disabled={step === "sending"}
              className={cn(
                "flex-[2] h-11 rounded-xl text-[12px] font-extrabold tracking-wide transition inline-flex items-center justify-center gap-1.5 disabled:opacity-60",
                isBuy
                  ? "bg-green-500 text-black hover:bg-green-400"
                  : "bg-red-600 text-white hover:bg-red-500"
              )}
            >
              {step === "sending" ? (
                <>
                  <Loader2 size={13} className="animate-spin" />
                  Sending tx…
                </>
              ) : (
                `Confirm ${isBuy ? "buy" : "sell"}`
              )}
            </button>
          </div>
        </div>
      ) : (
        // ── Input — amount (SOL for buy / tokens for sell) + Max. ──
        <div className="space-y-2">
          <div className="flex items-center gap-2">
            <input
              value={amount}
              onChange={(e) => setAmount(tradeDecimalOnly(e.target.value))}
              inputMode="decimal"
              autoFocus
              placeholder={isBuy ? "Amount in USD" : `${launch.ticker} to sell`}
              className="h-11 w-full min-w-0 rounded-xl bg-black/40 border border-white/15 px-3 text-white text-sm font-semibold placeholder:text-ink-400 focus:outline-none focus:border-green-400/60 transition"
            />
            <span className="shrink-0 text-[11px] font-bold text-ink-300 w-10 text-center">
              {isBuy ? "USD" : launch.ticker.slice(0, 6)}
            </span>
            <button
              type="button"
              onClick={() => {
                if (isBuy) {
                  // FLOOR in DOLLARS — flooring then dividing by the
                  // same live rate always lands ≤ maxBuy, so the Max
                  // tap can never trip its own validation.
                  if (maxBuy !== null && maxBuy > 0 && sheetSolUsd != null)
                    setAmount(
                      String(Math.floor(maxBuy * sheetSolUsd * 100) / 100)
                    );
                } else if (maxSell > 0) {
                  setAmount(String(maxSell));
                }
              }}
              disabled={
                isBuy
                  ? maxBuy === null || maxBuy <= 0 || sheetSolUsd == null
                  : maxSell <= 0
              }
              className="shrink-0 h-11 px-3 rounded-xl bg-white/10 border border-white/15 text-[11px] font-extrabold text-ink-200 hover:text-white transition disabled:opacity-40"
            >
              Max
            </button>
          </div>
          {/* Honest balance line — real wallet reads, "—" while loading. */}
          <div className="text-[10px] text-ink-400 tabular-nums">
            {isBuy
              ? `Balance: ${
                  solBalance !== null && sheetSolUsd != null
                    ? `$${(solBalance * sheetSolUsd).toFixed(2)}`
                    : "—"
                } · keeps ${
                  sheetSolUsd != null
                    ? `$${(feeBuffer * sheetSolUsd).toFixed(2)}`
                    : "a small amount"
                } for fees`
              : `Balance: ${position !== null ? `${position.ui.toLocaleString("en-US", { maximumFractionDigits: 4 })} ${launch.ticker}` : "—"}`}
          </div>
          {amount !== "" && !amountValid && (
            <div className="text-[10px] text-rose-300 font-bold">
              {numeric <= 0 || !Number.isFinite(numeric)
                ? "Enter an amount above 0."
                : isBuy
                  ? sheetSolUsd == null
                    ? "Live price unavailable — try again in a moment."
                    : "Not enough funds (fee buffer included)."
                  : `Exceeds your ${launch.ticker} balance.`}
            </div>
          )}
          <button
            type="button"
            onClick={review}
            disabled={!amountValid}
            className={cn(
              "w-full h-11 rounded-xl text-[12px] font-extrabold tracking-wide transition disabled:opacity-40 disabled:cursor-not-allowed",
              isBuy
                ? "bg-green-500 text-black hover:bg-green-400"
                : "bg-red-600 text-white hover:bg-red-500"
            )}
          >
            Review {isBuy ? "buy" : "sell"}
          </button>
        </div>
      )}
    </div>
  );
}

// Presentational message list. Each row's PFP + @handle is tappable.
// Behavior depends on the viewer:
//   • Host    → opens an action sheet (View Profile / Invite to Video)
//   • Listener→ navigates straight to the user's profile
// The drawer renders a dedicated DrawerChatInput row below this so the
// input stays anchored to the bottom of the drawer.
function FakeChatList({
  messages,
  isHost,
  onInviteToVideo,
  onReply,
}: {
  messages: SpoofChatMessage[];
  isHost: boolean;
  /** Host-only action — fires when "Invite to Video" is tapped from
   *  the action sheet. Receives the target user's @handle. Spoof mode
   *  no-ops; real rooms wire to the cohost-invite API. */
  onInviteToVideo?: (username: string) => void;
  /** Tap-to-reply — fires when the per-row reply icon is tapped.
   *  Available to every viewer (host AND listener). The drawer
   *  shows the resulting "Replying to @user — snippet" pill above
   *  the composer; sending fires the pill into the appended
   *  message's `replyTo` field. */
  onReply?: (target: SpoofChatMessage) => void;
}) {
  const router = useRouter();
  const [actionTarget, setActionTarget] = useState<SpoofChatMessage | null>(
    null
  );
  // Auto-scroll the list to the bottom when the message count grows
  // (i.e. a new message just landed — either a seed message arrived
  // late, or, much more commonly, the local viewer just sent one).
  // Without this, the user's own message can land below the
  // viewport's fold and look like it didn't post.
  const scrollRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    // smooth on subsequent appends, but instant on the very first
    // mount so we don't animate from 0 → seed-list bottom.
    el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
  }, [messages.length]);

  function handleTap(m: SpoofChatMessage) {
    if (isHost) {
      // Open the action sheet so the host picks View Profile vs Invite.
      setActionTarget(m);
    } else {
      // Listeners go straight to the profile — no extra menu.
      router.push(`/profile/${m.username}`);
    }
  }

  return (
    <>
      <div
        ref={scrollRef}
        className="h-full overflow-y-auto px-2 py-1 space-y-2"
      >
        {messages.map((m) => {
          // Max AI gets a distinct render: glowing orb avatar in
          // place of the regular Avatar, styled "Max AI" label with
          // green AI, and inline gold check + Σ Delta chip — same
          // treatment used on MaxCoHostTile so the identity reads
          // consistently across every surface (cohost tile, chat,
          // future participant list). Branching at the row level
          // (rather than swapping just the Avatar) lets us also tune
          // the badges row + name styling without leaking conditional
          // logic deep into the JSX.
          const isMax = isMaxAI(m);
          return (
          <div key={m.id} className="group flex items-start gap-2">
            {/* Tappable PFP. Two distinct rendering paths:
                  • Human → existing 28×28 rounded-lg avatar via
                    AuthorAvatar → Avatar (unchanged).
                  • Max (isMax) → 28×28 SOLID-BLACK rounded square
                    with the orb rendered INSIDE at OVERSAMPLED 40px
                    and clipped by overflow-hidden. The oversample
                    is the trick that makes the orb actually
                    readable at chat-row scale: MaxOrb's internal
                    geometry (orbit radius, particle sprite, halo
                    radii) is computed from its `size` prop, and at
                    a literal 28px those values resolve sub-pixel
                    (particles render as a green smear). Passing
                    size=40 gives the simulation a 40×40 internal
                    resolution, then the button's overflow-hidden
                    crops down to the visible 28×28 viewport — so
                    we see the center of a denser, more vivid orb
                    rather than the whole-but-tiny one.
                    A `brightness/saturate` filter on top punches
                    the green even harder so it reads against pure
                    black instead of fading into it.
                    bg-black is LITERAL — no inset green glow this
                    time (the prior version tinted the tile to
                    off-black). Co-host tile keeps its own dialed
                    rendering; this is chat-only. */}
            <button
              type="button"
              onClick={() => handleTap(m)}
              aria-label={`Open ${m.username}`}
              className={
                isMax
                  ? "shrink-0 inline-flex items-center justify-center bg-black rounded-lg overflow-hidden focus:outline-none focus:ring-2 focus:ring-white/30"
                  : "shrink-0 rounded-lg overflow-hidden focus:outline-none focus:ring-2 focus:ring-white/30"
              }
              style={isMax ? { width: 28, height: 28 } : undefined}
            >
              {isMax ? (
                // Inline filter wrapper — brightness + saturate +
                // contrast lift make the orb pop against the
                // pure-black tile. Inline style instead of Tailwind
                // utility classes so the build can't possibly fail
                // to emit the rules. Filter is GPU-cheap; the Max
                // path is the only path that pays it.
                <span
                  className="inline-flex items-center justify-center"
                  style={{
                    filter:
                      "brightness(1.55) saturate(1.55) contrast(1.1)",
                  }}
                >
                  <AuthorAvatar
                    user={{
                      id: "max-ai",
                      username: m.username,
                      avatarUrl: null,
                      isSystemAI: true,
                    }}
                    // Oversample: 40px internal canvas inside a
                    // 28px overflow-hidden clip window. Tuned by
                    // eye — small enough that the orb's main ring
                    // still fits inside the clipped viewport,
                    // large enough that the particle sprite +
                    // halo radii resolve at usable px counts
                    // (at a literal 28px those values resolve
                    // sub-pixel and the orb reads as a green
                    // smear; at 40px the trail + sprite become
                    // legible).
                    size={40}
                    glow
                  />
                </span>
              ) : (
                <AuthorAvatar
                  user={{
                    username: m.username,
                    avatarUrl: m.avatarUrl,
                    isSystemAI: false,
                  }}
                  size={28}
                />
              )}
            </button>
            <div className="flex-1 min-w-0">
              {/* Reply context — only renders for messages that were
                  sent as a reply. Small, dim, prefixed with a corner
                  glyph so it reads as "this is responding to..."
                  without looking like its own message. */}
              {m.replyTo && (
                <div className="mb-0.5 flex items-center gap-1 text-[10px] text-ink-400 leading-tight truncate">
                  <span aria-hidden>↳</span>
                  <span className="font-semibold text-ink-300">
                    @{m.replyTo.username}
                  </span>
                  <span className="text-ink-500 truncate">
                    {m.replyTo.bodySnippet}
                  </span>
                </div>
              )}
              {/* Tappable name + badges row. Two branches:
                    • Max → "Max AI" label (green AI) + gold check +
                      small Σ Delta chip. Identity treatment matches
                      MaxCoHostTile exactly so Max reads the same way
                      in chat as on the speaker grid.
                    • Human → existing @handle + optional BadgeRow. */}
              <button
                type="button"
                onClick={() => handleTap(m)}
                className="flex items-center gap-1 text-[11px] font-bold text-white hover:text-ink-100 transition focus:outline-none"
              >
                {isMax ? (
                  <>
                    <MaxIdentityName className="text-[11px] font-extrabold leading-tight" />
                    {/* Platform-standard 16px badge size — same
                        across drawer + live-chat row + cohost
                        tile + participant list. Gold check + Σ
                        chip sized identically so the pair reads
                        as one balanced badge row. */}
                    <VerifiedCheck
                      size={16}
                      title="Sigma — verified Co-Host"
                    />
                    <span
                      aria-label="Sigma"
                      title="Sigma"
                      className="shrink-0 inline-flex items-center justify-center bg-black ring-1 ring-green-400 text-green-300 leading-none"
                      style={{
                        width: 16,
                        height: 16,
                        borderRadius: 3,
                        boxShadow:
                          "0 0 5px rgba(74, 222, 128, 0.5), inset 0 0 3px rgba(74, 222, 128, 0.2)",
                      }}
                    >
                      <SigmaMark
                        size={12}
                        fill="transparent"
                        stroke="transparent"
                        glyphFill="currentColor"
                        title="Sigma"
                      />
                    </span>
                    {/* @maxai handle — subtle metadata after the
                        badges. Same 11px font size as the main
                        name, but normal weight + 55% opacity so
                        it reads as a reference instead of a
                        competing name. `ml-1.5` (6px) plus the
                        parent's `gap-1` gives the handle proper
                        breathing room from the Σ chip. Hints to
                        users they can @-mention Max from the
                        chat composer to summon a reply. */}
                    <span className="text-[11px] font-normal text-white/55 ml-1.5">
                      @maxai
                    </span>
                  </>
                ) : (
                  <>
                    <span className="truncate">@{m.username}</span>
                    {m.badges && m.badges.length > 0 && (
                      <span className="inline-flex items-center shrink-0">
                        <BadgeRow badges={m.badges} size={11} max={2} />
                      </span>
                    )}
                  </>
                )}
              </button>
              <div className="text-[12px] text-ink-100 leading-snug">
                {m.body}
              </div>
            </div>
            {/* Per-row Reply icon — visible on hover (desktop) and
                always tappable on touch. Sits to the right of the
                bubble so it doesn't push the message body around.
                Hidden entirely when no onReply handler is wired (i.e.
                the parent doesn't want this affordance — keeps the
                component reusable). */}
            {onReply && (
              <button
                type="button"
                onClick={() => onReply(m)}
                aria-label={`Reply to @${m.username}`}
                title="Reply"
                className="shrink-0 self-center h-7 w-7 rounded-full inline-flex items-center justify-center text-ink-400 hover:text-white hover:bg-ink-800 transition opacity-60 hover:opacity-100 focus:outline-none focus:ring-2 focus:ring-white/30 md:opacity-0 md:group-hover:opacity-100 md:focus:opacity-100"
              >
                <MessageCircle size={14} />
              </button>
            )}
          </div>
          );
        })}
      </div>

      {/* Host action sheet — appears above the drawer. Tap-out closes. */}
      {actionTarget && (
        <ChatUserActionSheet
          target={actionTarget}
          onClose={() => setActionTarget(null)}
          onViewProfile={() => {
            const u = actionTarget.username;
            setActionTarget(null);
            router.push(`/profile/${u}`);
          }}
          onInvite={() => {
            const u = actionTarget.username;
            setActionTarget(null);
            onInviteToVideo?.(u);
          }}
        />
      )}
    </>
  );
}

/* Bottom-sheet action menu shown when the host taps a user in the
   chat feed. Two primary actions + a Cancel button. Tap-out closes.
   Sits above the chat drawer so it's not clipped by the drawer's
   z-index. */
function ChatUserActionSheet({
  target,
  onClose,
  onViewProfile,
  onInvite,
}: {
  target: SpoofChatMessage;
  onClose: () => void;
  onViewProfile: () => void;
  onInvite: () => void;
}) {
  return (
    <>
      {/* Backdrop — z above the chat drawer (z-[115]) but below the
          host info modal (z-[120]). */}
      <div
        className="fixed inset-0 z-[118] bg-black/55 backdrop-blur-sm"
        onClick={onClose}
        aria-hidden
      />
      <div
        className="fixed inset-x-3 bottom-3 z-[119] rounded-3xl border border-white/15 bg-ink-800 p-3 shadow-2xl"
        role="dialog"
        aria-modal="true"
        aria-label={`Actions for @${target.username}`}
        style={{
          paddingBottom: "calc(0.75rem + env(safe-area-inset-bottom))",
        }}
      >
        {/* Header — who you're acting on */}
        <div className="flex items-center gap-2 px-2 pb-3">
          <Avatar
            src={target.avatarUrl}
            alt={target.username}
            size={36}
            className="!rounded-xl shrink-0"
          />
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-1 text-sm font-bold text-white">
              <span className="truncate">@{target.username}</span>
              {target.badges && target.badges.length > 0 && (
                <BadgeRow badges={target.badges} size={12} max={2} />
              )}
            </div>
            <div className="text-[10px] text-ink-400 uppercase tracking-widest font-bold">
              Host actions
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="h-8 w-8 rounded-full inline-flex items-center justify-center text-ink-300 hover:text-white hover:bg-ink-800 transition"
          >
            <X size={14} />
          </button>
        </div>

        {/* Action rows */}
        <div className="space-y-1.5">
          <button
            type="button"
            onClick={onInvite}
            className="
              w-full h-12 rounded-2xl
              bg-green-500/10 border-2 border-green-400 text-green-300
              font-extrabold text-sm tracking-wide
              inline-flex items-center justify-center gap-2
              hover:bg-green-500/20 transition
            "
            style={{
              boxShadow:
                "0 0 10px rgba(74, 222, 128, 0.4), 0 0 22px rgba(74, 222, 128, 0.2)",
            }}
          >
            <Hand size={14} />
            Invite to video
          </button>
          <button
            type="button"
            onClick={onViewProfile}
            className="
              w-full h-12 rounded-2xl
              bg-ink-800 border-2 border-white/30 text-white
              font-bold text-sm tracking-wide
              inline-flex items-center justify-center gap-2
              hover:bg-ink-800 hover:border-white transition
            "
          >
            <User size={14} />
            View profile
          </button>
          <button
            type="button"
            onClick={onClose}
            className="
              w-full h-10 rounded-2xl
              text-ink-300 hover:text-white text-xs font-bold uppercase tracking-wider
              transition
            "
          >
            Cancel
          </button>
        </div>
      </div>
    </>
  );
}

/* ── Helpers ──────────────────────────────────────────────────────── */

/** @handle truncator — keeps the first 5 chars of the local part and
 *  appends `…` for anything longer. Used inside speaker / audience
 *  tiles where the @handle column is narrow and a long username
 *  would otherwise either wrap, push the badge row off-tile, or
 *  swallow the gold check / Delta badge.
 *  Tuned to 5 chars (was 4) deliberately — Sigma's branding leans
 *  on short, memorable @-handles, and showing any handle that's
 *  ≤5 letters in full preserves the "I can read the whole name at
 *  a glance" feel the product is built around. The chip + badge
 *  row still fits on iPhone SE width at 5 chars; if a future
 *  redesign pushes the cell narrower we'll need to revisit the
 *  badge stack rather than the handle length. */
function truncateHandle(username: string): string {
  if (username.length <= 5) return username;
  return `${username.slice(0, 5)}…`;
}

/** Live-room title cap — single line max, 25 chars, ellipsis after.
 *  Mirror of `truncateLiveTitle` in @/lib/mock-content; duplicated
 *  here so the live-room file doesn't pull a design-review fixture
 *  module into its dependency graph. */
function truncateLiveTitleInline(title: string, max = 25): string {
  if (title.length <= max) return title;
  return `${title.slice(0, max).trimEnd()}…`;
}

function formatCount(n: number) {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(n);
}

/** USD formatter for big numbers — used by the ticker market-cap chip
 *  in the chat drawer. Drops decimals at the upper bands and shows
 *  one decimal at the lower ones for readable density. */
function formatCompactUsd(n: number) {
  if (n >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(2)}B`;
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(0)}K`;
  return `${n.toFixed(0)}`;
}

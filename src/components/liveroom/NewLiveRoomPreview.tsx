"use client";

// NewLiveRoomPreview — composes the new Live Room out of the verbatim-
// copied chrome components + the one new ContentSlot.
//
// Layout (top → bottom), all inside a 520px dark phone frame:
//   <LiveTopBar>   — absolute top band (LIVE / counts / title / ⋯ menu)
//   <ContentSlot>  — the NEW switchable panel
//   <SpeakerGrid>  — flex-1 scrolling 4-col grid (Host → Max → rest)
//   <LiveActionBar>— absolute bottom bar (transparent variant)
//
// The frame applies the same containing-block trick LiveStreamShell
// uses (transform / contain / isolation) so the absolute-positioned
// TopBar + ActionBar resolve INSIDE the frame, not the viewport.
//
// No LiveKit connection — tiles fall back to avatar/initials.

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { X } from "lucide-react";
// The viewer's demo switch (beta header toggle over the DEMO_MODE build
// ceiling) and the one contract for which room ids are demo rooms. Together
// they decide `demoFurniture` below, which the room hands to every drawer
// through RoomDemoProvider.
import { useDemoMode } from "@/components/beta/DemoModeContext";
import { phoneLayoutNow } from "@/components/feed/home/usePhoneLayout";
import { isDemoRoomId } from "@/lib/streams/demoRoomIds";
import { RoomDemoProvider } from "./roomDemo";
// ONE CAST, ONE STORY — the eight canonical demo personas (and the audience
// extras) that the feed, the leaderboard, the callout board and the live-space
// cards all read from. The room's mock participants are built from these, so a
// viewer who clicks @kirawave's space finds the people they already recognise
// inside it instead of a second, parallel cohort.
import { getPersonaByHandle } from "@/lib/mock-content";
import { resetLiveChatForRoom } from "./chat/liveChatStore";
import {
  readTokenBalanceRaw,
  quoteSellTokensForTargetSol,
} from "@/lib/solana/quickSell";
import { readWindowSigner } from "@/lib/solana/useSigma";
// ⚠️ ALIASED. `connection` in this file is the LIVEKIT RoomConnection; passing
// it where a Solana Connection belongs is a collision TypeScript caught once
// and the alias stops from recurring.
import { getConnection as getSolanaConnection } from "@/lib/solanaConfig";
import { useRoomChat } from "./hooks/useRoomChat";
import { useRoomConnection } from "./hooks/useRoomConnection";
import { RoomAudioProvider } from "./RoomAudioProvider";
import { describeAudioFailure, MIC_COPY } from "./audioCopy";
// The subscriber gate is the legacy room's, verbatim — same blurred lock
// card, same Subscribe CTA, same checkout sheet. Importing it keeps ONE
// implementation of the paid-room wall rather than a second, thinner one.
import { SubscriberGateOverlay } from "@/components/streams/LiveKitAudioWrapper";
import { CreatorSubscribeModal } from "@/components/creator-subs/CreatorSubscribeModal";
import type { MobileHost } from "@/components/stream/MobileLiveLayout";
import type { UserBadge } from "@/components/org/BadgeIcon";
import {
  liveFairLaunches,
  type FakeSigmaLaunch,
} from "@/components/launchpad/fakeLaunches";
import { LiveTopBar } from "./chrome/LiveTopBar";
import { LiveActionBar, type SpamMode } from "./chrome/LiveActionBar";
// ── Fast Buy bolt (bottom bar, centre) ────────────────────────────────
// The REAL trade stack the Sigma Terminal's Fast Buy runs on — same hooks,
// same venue routing, same slippage source, same mock-entry detector. The
// bolt is a second entry point into that one path, never a second
// implementation of it.
//
// ⚠️ AMENDED 2026-08-13, and read the amendment carefully. There is now a
// SECOND, EXPLICITLY LABELLED branch for fixture tokens — see THE SIMULATED
// FILL below. It is not a simulation OF the real path: it is what happens
// INSTEAD of it, when the guard ladder has already established that no
// transaction is possible. Every real-path gate is untouched, a fixture mint
// still never reaches `dex.swap` / `sigma.buy`, and the two outcomes are made
// un-confusable by construction (no signature, no diamonds, ⚠️ SAMPLE, amber)
// — on the NOTICE and the CELEBRATION. As of the founder's 2026-08-13 call the
// deck chart's buy marker is deliberately identical for both; see THE BUY
// MARKER in DecksDrawer and point 4 of THE SIMULATED FILL below.
import { LAMPORTS_PER_SOL, PublicKey } from "@solana/web3.js";
import { NoWalletError, TxError, useSigma } from "@/lib/solana/useSigma";
import { useSigmaDex } from "@/lib/solana/useSigmaDex";
import { applySlippage } from "@/lib/solana/marketDecode";
import { solanaTradeBlock } from "@/lib/launchpad/tradeChainGuard";
import { getTerminalEntryByMint } from "@/components/launchpad/terminalData";
import { useQuickBuy } from "@/lib/quickbuy";
// The app's SHIPPED trading-reward rule + the REAL SOL/USD oracle. Both are
// reused, never re-derived — see buyDiamondsFor().
import { TRADE_DIAMONDS_PER_USD } from "@/lib/points";
import { useSolUsd } from "@/lib/launchpad/useSolUsd";
import { SpeakerGrid } from "./stage/SpeakerGrid";
import {
  ReactionsOverlay,
  type FloatingReaction,
} from "./stage/ReactionsOverlay";
import {
  DecksDrawer,
  type DeckBuyMarker,
  type DeckBetMark,
  type DeckMarket,
  type DeckOpenSubject,
} from "./decks/DecksDrawer";
import type { DeckTarget } from "./decks/deckTarget";
import {
  ClipRecBubble,
  CLIP_MAX_SEC,
  CLIP_STUB_URL,
  type ClipMode,
} from "./clip/ClipRecorder";
// The clip editor — review / trim / add title / post. It portals
// full-screen (its authentic behavior); opened after recording stops.
// V2 Clip Studio (drop-in prop superset of the legacy CreateClipModal —
// same alias grammar as ClipViewerModal): unlike the legacy editor's
// placeholder handlePost (sleep + close, clip silently lost), the
// studio really POSTs /api/clips.
import { CreateClipStudio as CreateClipModal } from "@/components/clips/editor/CreateClipStudio";
import {
  ContentSlot,
  type ContentMode,
  type ChartToken,
} from "./content/ContentSlot";
// The EXISTING, battle-tested Super Chat composer from the old room — the
// center Σ button opens this exact panel (same slider, quick-pick chips,
// recipient picker, USDC/Stripe pay path, layout, and copy).
import { SuperChatModal, type SuperChatSend } from "./money/SuperChatModal";
import { SuperChatComposer } from "@/components/stream/SuperChatComposer";
import { MaxAILoreModal } from "@/components/stream/MaxAILoreModal";
import {
  SuperChatCelebration,
  FastBuyCelebration,
  type SuperChatAward,
  type FastBuyFill,
  type BurstOrigin,
} from "./money/SuperChatCelebration";
import type { IncomingSuperChat } from "./money/SuperChatSlideIn";
// Max AI Super Chat read-aloud — the EXACT old-room voice engine (browser Web
// Speech, British-male, "$N super chat from @user. <message>" intro phrasing).
import {
  speakSuperChat,
  cancelAllSpeech,
  type SuperChatSpeechController,
} from "@/lib/sounds";
// Bottom chat drawer (Live Chat / Stage Chat / Requests) — opened by the
// bottom-left chat icon. Accepting a request promotes the listener onto the
// stage (speaker/co-host) or into the video grid.
import {
  ChatDrawer,
  MAX_SPEAKERS,
  MAX_COHOSTS,
  MAX_VIDEO_GUESTS,
  type SpeakRequest,
  type StageParticipant,
} from "./chat/ChatDrawer";
import type { VideoParticipant } from "./stage/VideoStageGrid";
import { setSpeakingVideoId } from "./stage/speakingVideoStore";
import { RoomSpeakingBridge } from "./stage/RoomSpeakingBridge";
import { RoomParticipantsBridge } from "./stage/RoomParticipantsBridge";
import {
  deriveLiveAudience,
  type LiveParticipantRow,
} from "./stage/liveAudience";
import { onBroadcast } from "@/lib/realtime/sharedBroadcast";
import { useCustomOverlays } from "@/lib/liveroom/useCustomOverlays";
import {
  useLiveAds,
  DEFAULT_AD_CONFIG,
  type LiveAd,
} from "@/lib/liveroom/useLiveAds";
import { AdManagerModal } from "./ads/AdManagerModal";
import { HostInfoModal } from "./host/HostInfoModal";
import { useHostFollow } from "./host/useHostFollow";
import { MaxChatModal } from "./max/MaxChatModal";
import { AudienceInviteSheet } from "./host/AudienceInviteSheet";
// Type-only (erased at compile time, so no runtime cycle with the controller's
// dynamic import of this module): the opened room's identity meta.
import type { LiveRoomMeta } from "./LiveRoomController";
import { useDiamondRewards } from "@/components/rewards/DiamondRewards";
import { flashItemToast } from "@/components/launchpad/standardItemActions";

const noop = () => {};

// Persisted Max AI Super Chat preferences (⋯ → Max AI). Module-level so the
// hydration effect can depend on stable references.
/** Most trade marks kept per mint. A chart is a record of the session, not a
 *  ledger — and every mark is an absolutely-positioned node repositioned on
 *  every pan frame, so the count has to be bounded by something. */
const MAX_TRADE_MARKS_PER_MINT = 20;
const READ_ALOUD_KEY = "sigma:readSuperChatsAloud";
const SHOW_OVERLAY_KEY = "sigma:showSuperChatsOverlay";

// Preview demo advertisements — LOCAL state so the green-dot → play → return
// loop is demoable out of the box. The REAL room reads the `useLiveAds` store
// that the create-space Advanced → Advertisements field writes to. One enabled
// video ad (green dot shows immediately) + one disabled image ad.
const SEED_ADS: LiveAd[] = [
  {
    id: "ad-demo-video",
    name: "Sigma — Trailer",
    url: CLIP_STUB_URL,
    kind: "video",
    enabled: true,
  },
  {
    id: "ad-demo-image",
    name: "Anchor Harbor Presale",
    url: "/Anchor.jpg",
    kind: "image",
    enabled: false,
  },
];

// ── Mock participants ─────────────────────────────────────────────────
// 6 MobileHost-shaped objects. Roles are derived by SpeakerGrid from
// `speakerIds` (on-stage set); the creator flag marks the Host.
// Fallback Host — used ONLY when nobody is logged in (currentUser === null).
// When the viewer is signed in, the page passes their real profile down and
// this mock is never rendered.
// The canonical gold VerifiedCheck + amber Δ pair (the host's badges). Every
// mock profile uses these so the Requests tab / speaker grid / video bubbles
// all show the correct check + Delta, styled + placed exactly like the host's.
const SIGMA_BADGES: UserBadge[] = [
  { orgSlug: "sigma", orgName: "Sigma", badgeUrl: null, goldCheck: true },
  { kind: "DELTA", orgSlug: "sigma", orgName: "Sigma", badgeUrl: null },
];

/**
 * Build a mock participant from a CANONICAL persona handle.
 *
 * The room used to hardcode its own cohort — @devon, @ivy, @kai, @lea, @mo —
 * none of whom appear anywhere else in the app. Because LiveRoomController
 * mounts ONE NewLiveRoomPreview for every surface (space cards, the dock, the
 * minimize bubble), that invented cast was the whole interior of every live
 * room in the demo. These are now mock-content personas: same @handle, same
 * display name and same face as their feed posts, clips, leaderboard rows and
 * live-space cards.
 *
 * Badges stay SIGMA_BADGES (gold check + Δ) for every mock profile, exactly as
 * before — the badge row is part of the room's LOCKED design, and per-persona
 * badge sets would change how many chips each tile renders. Only WHO appears
 * changed here, never the layout.
 */
function mockParticipant(handle: string, isCreator = false): MobileHost {
  const p = getPersonaByHandle(handle);
  return {
    userId: `u-${handle}`,
    username: p?.username ?? handle,
    displayName: p?.displayName ?? handle,
    avatarUrl: p?.avatarUrl ?? null,
    isCreator,
    badges: SIGMA_BADGES,
  };
}

// Fallback host, used ONLY when nobody is signed in. It renders with demo
// OFF too (a logged-out viewer still needs a host object), so the canonical
// identity is the demo variant and the demo-off fallback is left
// byte-identical to what it has always been rather than swapped for a
// different invented name. The component picks one by the viewer's switch —
// a module constant cannot know which viewer it is serving.
const MOCK_CREATOR_DEMO: MobileHost = mockParticipant("tobimakes", true);
const MOCK_CREATOR_PLAIN: MobileHost = {
  userId: "u-max",
  username: "max",
  displayName: "Max",
  avatarUrl: null,
  isCreator: true,
  badges: SIGMA_BADGES,
};

// Juno — Delta Labs partner. Co-hosts with Tobi and Aria on the feed's
// office-hours space too, so the seeded stage is a trio that really works
// together in the fixture data.
const COHOST: MobileHost = mockParticipant("junodelta");

// Aria — VC scout, the seeded speaker.
const SPEAKER_ARIA: MobileHost = mockParticipant("ariascout");

// Every mock profile carries the same gold-check + Δ pair as the host, so the
// Requests tab, speaker grid, and video bubbles all render them consistently.
const LISTENER_ASH: MobileHost = mockParticipant("ashbuilds");

const LISTENER_RONAN: MobileHost = mockParticipant("ronanmint");

const LISTENER_LEO: MobileHost = mockParticipant("leofounder");

// The stage/host model + the ✋ / pending-dot indicator sets are all derived
// per-render inside the component from `stage` + the live `speakRequests`.

// Listeners who can be promoted from the Requests tab.
const LISTENERS: MobileHost[] = [LISTENER_ASH, LISTENER_RONAN, LISTENER_LEO];

// Seed pending requests from the mock listeners (newest first via the
// descending requestedAt — fixed values, not Date.now(), to stay SSR-stable).
// Carries the listener's badges so the incoming row shows the check + Δ too.
const mkReq = (
  l: MobileHost,
  kind: "speak" | "video",
  requestedAt: number
): SpeakRequest => ({
  userId: l.userId,
  username: l.username,
  displayName: l.displayName,
  avatarUrl: l.avatarUrl,
  badges: l.badges,
  kind,
  requestedAt,
});

// NOTE: Ash is the audience viewer's identity (currentUserId when role =
// "audience"), so Ash is intentionally NOT pre-seeded here — the bottom-nav
// mic starts neutral and Ash's request only appears once the viewer taps
// "Request to Speak" (which then also shows up in the Requests tab).
const SEED_REQUESTS: SpeakRequest[] = [
  mkReq(LISTENER_RONAN, "speak", 3),
  mkReq(LISTENER_LEO, "video", 1),
];

// The server's stage cap for a REAL space: StreamHost rows, the creator's
// slot-0 row included (requests/[reqId] and cohost-invites both refuse at 4).
const SERVER_MAX_HOST_ROWS = 4;

// Server error codes from the stage routes → words a host can act on.
function stageErrorCopy(code: unknown, fallback: string): string {
  switch (code) {
    case "MAX_HOSTS_REACHED":
    case "STAGE_FULL":
      return "The stage is full — remove someone first.";
    case "ALREADY_HOST":
      return "They're already on stage.";
    case "ALREADY_RESOLVED":
      return "That request was already handled.";
    case "STAGE_CHANGED":
      return "The stage just changed — try again.";
    case "USER_NOT_FOUND":
      return "That account no longer exists.";
    case "FORBIDDEN":
      return "Only the space's creator can do that.";
    case "UNAUTHORIZED":
      return "Sign in to do that.";
    case "NOT_FOUND":
      return "That request is gone — it may have been cancelled.";
    default:
      return fallback;
  }
}

// Mock incoming Super Chats (from OTHER viewers) — the preview cycles through
// these to fire the public slide-in notification. The real room feeds these
// from the live Super Chat event stream.
//
// Senders are canonical personas: Kira's $50 is the same Super Chat the For
// You timeline already talks about ("Kira just super-chatted $50 into the
// room… Mint's tonight"), and Leo is one of the listeners sitting in the
// audience grid — so the notification names someone the viewer can see.
const INCOMING_SUPERCHATS: {
  username: string;
  amountUsd: number;
  message: string;
}[] = [
  { username: "kirawave", amountUsd: 50, message: "mint's tonight 💎" },
  { username: "nightcap", amountUsd: 5, message: "gm from tokyo ☀️" },
  {
    username: "daltonbuilds",
    amountUsd: 20,
    message: "wen next drop? bullish af",
  },
  { username: "kestrelco", amountUsd: 100, message: "straight to Valhalla 🐳" },
  { username: "leofounder", amountUsd: 15, message: "great alpha — thanks host!" },
];

// Preview-only tokens for the state selector so a reviewer can jump straight to
// the Bonding Curve or Graduated top-bar WITHOUT going through the Link Token
// picker. Bonding uses a realistic sub-$69K cap; graduated a large DEX cap.
// `true`: this is the review bench's own fixture seed (the state selector
// only), not a switch read — the bench preview tokens are always fixtures.
const _fairSeed = liveFairLaunches(true)[0] as FakeSigmaLaunch;
/** Bench-only host wallet (see the preview tokens below). */
const PREVIEW_HOST_WALLET = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const BONDING_PREVIEW_TOKEN: FakeSigmaLaunch = {
  ..._fairSeed,
  ticker: "SIGMA",
  marketCapUsd: 42_000,
  // Gives the bench's preview host a wallet so the Buy/Sell bubble overlay's
  // path is reviewable here. It seeds IDENTITY only — the bubbles themselves
  // still come from the real /trades endpoint, so this fixture shows none
  // until that table has fills for this address.
  creatorWallet: PREVIEW_HOST_WALLET,
};
const GRADUATED_PREVIEW_TOKEN: FakeSigmaLaunch = {
  ..._fairSeed,
  ticker: "SIGMA",
  creatorWallet: PREVIEW_HOST_WALLET,
  marketCapUsd: 1_420_000,
};

// The signed-in viewer's real profile, fetched server-side by the page and
// passed down. null when nobody is logged in → the mock Host is used.
export type PreviewCurrentUser = {
  id: string;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
  badges: UserBadge[];
};

/** The room's linked-token dimension, as a value a SURFACE can supply.
 *  "none" = a plain content-creator room; "bonding" = linked to a token still
 *  on its bonding curve; "graduated" = linked to a graduated token (ATH bar).
 *  Mirrors exactly the three states the room's own standalone review bar sets. */
export type LiveRoomTokenState = "none" | "bonding" | "graduated";

/** Resolve a token state to the room's preview token. Kept module-local so the
 *  fixtures stay private — a surface names a STATE, never a token object. */
function tokenForState(
  state: LiveRoomTokenState | undefined
): FakeSigmaLaunch | null {
  if (state === "bonding") return BONDING_PREVIEW_TOKEN;
  if (state === "graduated") return GRADUATED_PREVIEW_TOKEN;
  return null;
}

export function NewLiveRoomPreview({
  currentUser = null,
  embedded = false,
  roomId = null,
  roomMeta = null,
  openChatSignal = 0,
  paused = false,
  tokenState,
  superChatPing,
  onMinimize,
  onClose,
  onEnded,
  onFullscreenChange,
}: {
  currentUser?: PreviewCurrentUser | null;
  /** The OPENED room's id (from LiveRoomController) — builds the room's real
   *  /streams/[id] link for the ⋯ → Share Space copy action. */
  roomId?: string | null;
  /** The OPENED room's identity (title / host / listener count / viewer role)
   *  from LiveRoomController's openRoom meta. Consumed when embedded so the
   *  room renders the space that was actually clicked — not the viewer's own
   *  identity or the preview's hardcoded title. Joined rooms (meta without
   *  viewerIsHost) run as AUDIENCE: every host/moderation control is hidden. */
  roomMeta?: LiveRoomMeta | null;
  /** "Land with the Live Chat drawer open" — the one-shot signal from
   *  LiveRoomController.openRoom({ openChat: true }), which the Discover live
   *  space card's COMMENT button fires (a space's reply surface IS this
   *  drawer; there is no second comment thread for a space).
   *
   *  0 / omitted → nothing happens, which is every existing call site. Any
   *  CHANGE to a non-zero value pulls the chat drawer up once. It is a
   *  changing number rather than a boolean because the room instance is keyed
   *  on roomId and does NOT remount when comment is clicked on the room that
   *  is already open — a boolean would be read once and then be stale.
   *
   *  It opens a drawer the viewer could open themselves from the action bar;
   *  it grants nothing. Host/moderation controls inside the drawer stay
   *  gated by `isHost` exactly as before. */
  openChatSignal?: number;
  /** The room is mounted but PARKED (minimized to the floating bubble). It
   *  stays rendered so audio survives, but all the preview's fake-data timers
   *  (speaker rotator, incoming Super Chats) stop and the heavy Sigma app-share
   *  iframe detaches — so a backgrounded room isn't burning the main thread. */
  paused?: boolean;
  /** OPTIONAL surface-supplied linked-token state — the prop seam for the one
   *  room dimension that used to be reachable ONLY from the room's own
   *  standalone review bar (so an EMBEDDED mount could never be token-linked).
   *
   *  Omitted (the default, and what every app caller does today) → the room
   *  starts unlinked and nothing below runs: behaviour is byte-identical to
   *  before this prop existed. Supplied → the room's linked-token state seeds
   *  from it and re-syncs whenever the surface changes it.
   *
   *  This is ROOM CONTENT, not a permission. It says what the room is linked
   *  to, exactly like `roomMeta` says who is hosting — it grants the viewer
   *  nothing. Linking (Decks → + → Link Token) stays `canLinkToken={isHost}`
   *  and un-linking (⋯ → Remove Token) stays `isCreator`-gated, so an audience
   *  member still cannot change it from inside the room. */
  tokenState?: LiveRoomTokenState;
  /** OPTIONAL dev/bench seam: bump this number to fire ONE incoming Super Chat
   *  (the same event the standalone review bar's "Incoming SC →" button fires,
   *  and the same one a demo room fires on a timer). It exists so an EMBEDDED
   *  mount — where that review bar is suppressed — can still drive the Super
   *  Chat overlay banner on demand. Omitted → never fires. Purely additive:
   *  it triggers an inbound-content animation, never a control or a grant. */
  superChatPing?: number;
  /** When mounted inside the app (modal / dock / bubble surfaces via
   *  LiveRoomHost) rather than the standalone /liveroom-v2-preview page:
   *  hides the dev-only Host/Audience/token preview toggle bar and lets the
   *  room fill its container (the surface owns sizing) instead of the
   *  centered 520px phone frame. */
  embedded?: boolean;
  /** Minimize-to-bubble (the room's X). Wired by LiveRoomHost's surface
   *  chrome; the room stays mounted so audio keeps playing. */
  onMinimize?: () => void;
  /** Fully leave/close the room (Leave Space, and the fallback for End). */
  onClose?: () => void;
  /** The space is OVER (ended by its host, or found ended on a re-read).
   *  The controller closes the room, refuses to reopen it this session and
   *  refreshes the live lists. Falls back to onClose when absent. */
  onEnded?: () => void;
  /** Reports the room's fullscreen/theater state to the hosting surface.
   *  LiveRoomHost's dock surface scales the room with a CSS transform, and a
   *  transform ancestor would trap the frame's `fixed inset-0` fullscreen
   *  inside the dock box — so the host drops the transform while this reports
   *  true. Omitted → nothing changes. */
  onFullscreenChange?: (fullscreen: boolean) => void;
}) {
  /* ── IS THIS A REAL SPACE, OR DEMO FURNITURE? ────────────────────────────
     Decided FIRST, because the host chrome, the token mint, the chat store
     and every fixture seed below depend on it.

     moderationLive — an embedded room whose id is a real stream. Every demo
       id shape (space-, __fake_, __demo_, ls_, sigma-live-; see
       demoRoomIds.ts) is NOT one: those have no Stream row, so a token POST
       404s and server chat binds to nothing. The old test was a `space-`
       prefix alone, which opened every other fixture id as a broken REAL
       room. The standalone preview (not embedded) is never a real space.
     demoFurniture — the viewer's demo switch is ON *and* this is not a real
       space. A REAL space never shows fixtures, even with the switch on;
       that is what keeps a real space from filling with invented people. */
  const demoOn = useDemoMode();
  const moderationLive =
    embedded && typeof roomId === "string" && !isDemoRoomId(roomId);
  const demoFurniture = demoOn && !moderationLive;

  // Is the signed-in viewer this room's creator? The standalone preview page
  // defaults to the Host toggle; EMBEDDED rooms (opened via openRoom) are
  // host-role ONLY when the opener said so (a Go Live / own-room path) —
  // rooms joined from a card/drawer default to AUDIENCE (deny by default).
  // Host when: not embedded (the standalone preview), the opener explicitly
  // said so, OR the viewer demonstrably IS this room's host (id match, or
  // handle match for openers that only carry a handle). Everything else is
  // audience — deny by default.
  const viewerIsRoomHost =
    !embedded ||
    Boolean(roomMeta?.viewerIsHost) ||
    // DEMO showcase (founder 2026-08-10): fixture spaces — drawer/board rows
    // with no real stream behind them, opened under a demo id — run with FULL
    // host chrome, the way the standalone preview always demoed, so the ⋯
    // menu shows the complete broadcast set (Advanced, Overlays, OBS, Max AI,
    // Mute All, …; all stubs in these mock rooms). Real streams (DB ids) keep
    // the deny-by-default audience gate, and demoFurniture keeps this out of
    // a viewer with the switch off and out of any non-demo build. Only an
    // OPENED demo room: an embedded mount with no id (the live-spaces bench's
    // role toggle) keeps the role its opener asked for.
    (demoFurniture && isDemoRoomId(roomId)) ||
    Boolean(
      currentUser &&
        ((roomMeta?.hostUserId && roomMeta.hostUserId === currentUser.id) ||
          (roomMeta?.hostUsername &&
            roomMeta.hostUsername === currentUser.username))
    );

  // The signed-in VIEWER — the chat author (and the room's creator only when
  // viewerIsRoomHost). The room HOST can change via hand-off, so the display
  // host is `currentHost` (derived below from `currentHostId`), else the mock
  // creator when logged out.
  const viewer: MobileHost = currentUser
    ? {
        userId: currentUser.id,
        username: currentUser.username,
        displayName: currentUser.displayName ?? currentUser.username,
        avatarUrl: currentUser.avatarUrl,
        isCreator: viewerIsRoomHost,
        badges: currentUser.badges ?? [],
      }
    : demoOn
      ? MOCK_CREATOR_DEMO
      : MOCK_CREATOR_PLAIN;

  // The space's creator and title as the SERVER reports them (written by
  // hydrateStage, real spaces only). Display-only fallbacks for a room that
  // was opened without the opener's meta — accepting a co-host invite from
  // the toast, for one — which otherwise showed a literal "@host" with no
  // face. Never an input to viewerIsRoomHost: they decide nothing.
  const [serverCreator, setServerCreator] = useState<{
    username: string;
    displayName: string | null;
    avatarUrl: string | null;
  } | null>(null);
  const [serverTitle, setServerTitle] = useState<string | null>(null);

  // The REAL host of a joined embedded room, built from the opener's meta —
  // never the viewer — with the server's creator filling any gap. Badges stay
  // empty (we don't know the host's real badges; fabricating the gold check
  // here would be dishonest).
  const roomHostUsername =
    roomMeta?.hostUsername ??
    serverCreator?.username ??
    roomMeta?.hostName ??
    "host";
  const roomHost: MobileHost | null =
    embedded && !viewerIsRoomHost
      ? {
          userId: `room-host:${roomHostUsername}`,
          username: roomHostUsername,
          displayName:
            roomMeta?.hostName ??
            serverCreator?.displayName ??
            roomMeta?.hostUsername ??
            serverCreator?.username ??
            null,
          avatarUrl: roomMeta?.hostAvatarUrl ?? serverCreator?.avatarUrl ?? null,
          isCreator: true,
          badges: [],
        }
      : null;

  const [contentMode, setContentMode] = useState<ContentMode>("video");
  // The Go Live graphic (beta item 14, founder 2026-10-23): shown at the top
  // of the space instead of the host's PFP until the host picks a content
  // mode or turns a camera on. The opener hands it over in the meta
  // (Go Live, /streams/[id]); card and drawer openers get it from the
  // stream row on hydration. contentMode is local to each viewer and not
  // broadcast, so an audience member keeps the graphic until their own
  // room re-opens — the same limit every mode switch already has.
  const [serverBackgroundUrl, setServerBackgroundUrl] = useState<string | null>(null);
  const [graphicDismissed, setGraphicDismissed] = useState(false);
  const roomBackgroundUrl =
    roomMeta?.backgroundUrl ?? serverBackgroundUrl ?? null;
  const [role, setRole] = useState<"host" | "audience">(
    viewerIsRoomHost ? "host" : "audience"
  );
  // Max Co-Pilot. A REAL space reads the flag from the stream row (hydrate
  // below, re-read on the `stream:{id}:copilot` toggled broadcast) and starts
  // OFF until it has — defaulting ON put a live-mic Max tile in every real
  // room, including ones created with Co-Pilot off. Fixture rooms keep the
  // old local default.
  const [coPilotEnabled, setCoPilotEnabled] = useState(!moderationLive);
  // Max's per-space lore (Stream.coPilotContext). Host-private: GET
  // /api/streams/[id] returns it only in the host branch, so for everyone
  // else it stays "" — and only the creator can open the editor anyway.
  const [coPilotContext, setCoPilotContext] = useState("");
  const [maxLoreOpen, setMaxLoreOpen] = useState(false);
  // The host's per-space charity wallet (public on the stream row) — feeds
  // the real Super Chat composer's recipient picker.
  const [serverCharityWallet, setServerCharityWallet] = useState<string | null>(
    null
  );

  // ── Max AI Super Chat: Read Aloud + Show as Overlay ──────────────────
  // Two independent, persisted toggles (⋯ → Max AI), restored verbatim from the
  // old room. Read Aloud → Max reads each new Super Chat with voice; Show as
  // Overlay → each new Super Chat types out as a banner over the video. Both
  // default OFF; the per-message Σ logo reads on demand regardless.
  const [readAloud, setReadAloud] = useState(false);
  const [showOverlayEnabled, setShowOverlayEnabled] = useState(false);
  // Hydrate both toggles from localStorage AFTER mount (SSR-safe: server + first
  // client render stay identical, then the saved choice syncs in).
  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      const ra = window.localStorage.getItem(READ_ALOUD_KEY);
      if (ra === "1") setReadAloud(true);
      else if (ra === "0") setReadAloud(false);
      const so = window.localStorage.getItem(SHOW_OVERLAY_KEY);
      if (so === "1") setShowOverlayEnabled(true);
      else if (so === "0") setShowOverlayEnabled(false);
    } catch {
      /* localStorage may be blocked — keep defaults */
    }
  }, []);
  // The Super Chat currently typing out over the video (Show as Overlay). A new
  // id restarts the typewriter; ContentSlot clears it via onOverlayDone.
  const [overlaySuperChat, setOverlaySuperChat] =
    useState<IncomingSuperChat | null>(null);
  // Dedup guard for AUTO read-aloud — an id, once seen, is never auto-read again
  // (survives re-renders + toggle flips). Manual Σ taps bypass this.
  const readSuperChatIdsRef = useRef<Set<string>>(new Set());
  // The in-flight speech controller, so a new readout / toggle-off cancels it.
  const speechCtrlRef = useRef<SuperChatSpeechController | null>(null);
  // Toggle handlers persist the choice; turning Read Aloud OFF cancels any
  // in-flight readout, and Show Overlay OFF clears any typing banner.
  const toggleReadAloud = () => {
    setReadAloud((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(READ_ALOUD_KEY, next ? "1" : "0");
      } catch {
        /* ignore */
      }
      if (!next) cancelAllSpeech();
      return next;
    });
  };
  const toggleShowOverlay = () => {
    setShowOverlayEnabled((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(SHOW_OVERLAY_KEY, next ? "1" : "0");
      } catch {
        /* ignore */
      }
      if (!next) setOverlaySuperChat(null);
      return next;
    });
  };
  // Read a Super Chat aloud with Max AI's voice (the sounds.ts engine composes
  // the "$N super chat from @user. <message>" intro). Cancels any prior readout.
  const readSuperChatNow = (sc: {
    username: string;
    amountUsd: number;
    message: string;
  }) => {
    speechCtrlRef.current = speakSuperChat({
      amountUsd: sc.amountUsd,
      username: sc.username,
      message: sc.message,
    });
  };
  // Auto-read funnel for INCOMING chats: record the id eagerly (so an OFF→ON
  // flip can't replay chats seen while off), then read only if the toggle is on.
  const tryAutoReadSuperChat = (sc: IncomingSuperChat) => {
    if (readSuperChatIdsRef.current.has(sc.id)) return;
    readSuperChatIdsRef.current.add(sc.id);
    if (!readAloud) return;
    readSuperChatNow(sc);
  };
  // Cancel any in-flight readout when the room unmounts — Web Speech is a
  // page-global singleton, so an SPA route change alone won't stop Max's voice
  // (it would keep reading the chat aloud on the next page).
  useEffect(() => {
    return () => cancelAllSpeech();
  }, []);
  // The token linked to the room (⋯ → Link Token). null = a plain content
  // creator room; linking one "upgrades" it to a token creator room and flips
  // the top bar to the token identity + bonding curve (or the ATH bar once
  // graduated). Starts unlinked so the upgrade flow is demoable.
  // Seeded from the OPTIONAL `tokenState` prop — undefined resolves to null,
  // i.e. exactly the `useState(null)` this was before the prop existed.
  const [attachedToken, setAttachedToken] = useState<FakeSigmaLaunch | null>(
    () => tokenForState(tokenState)
  );
  // Preview: graduate the token → the bonding curve swaps to the ATH bar.
  const [graduated, setGraduated] = useState(tokenState === "graduated");
  // Follow the surface when IT changes the link state (the bench's No token /
  // Bonding curve / Graduated switch). Guarded two ways so no existing caller
  // is touched: it early-returns when the prop is absent, and it skips the
  // mount pass (the state above already carries the seed), so the room's own
  // in-room Link / Remove Token actions are never fought over by this effect.
  const tokenStateRef = useRef(tokenState);
  useEffect(() => {
    if (tokenState === undefined) return;
    if (tokenStateRef.current === tokenState) return;
    tokenStateRef.current = tokenState;
    setAttachedToken(tokenForState(tokenState));
    setGraduated(tokenState === "graduated");
  }, [tokenState]);
  // Preview: who tagged the token → the badge next to the ticker.
  const [taggedBy, setTaggedBy] = useState<"creator" | "team" | "community">(
    "creator"
  );
  // Content drawer (Super Chats / Pinned / …) pulled down over the video.
  const [drawerOpen, setDrawerOpen] = useState(false);
  const toggleDrawer = () => setDrawerOpen((v) => !v);
  // Super Chat composer — opened by the center Σ button in the bottom action
  // bar. `diamondTotal` is the top-bar counter that ticks up when a Super Chat
  // awards the sender diamonds; `superChatAward` drives the frame-scoped
  // diamond-explosion celebration (bumped on every send so it re-fires).
  const [superChatOpen, setSuperChatOpen] = useState(false);
  // Demo seed only — a real room hydrates this from
  // GET /api/streams/[id]/diamonds below. Outside a demo room it starts at 0
  // rather than inventing engagement the room never earned.
  const [diamondTotal, setDiamondTotal] = useState(demoFurniture ? 430 : 0);
  const [superChatAward, setSuperChatAward] = useState<SuperChatAward | null>(
    null
  );
  // A Super Chat from SOMEONE ELSE — drives the public slide-in notification
  // (across the top of the video → into the drawer). `receivedSuperChats` is
  // the running list that gets filed into the drawer's Super Chats pager.
  const [incomingSuperChat, setIncomingSuperChat] =
    useState<IncomingSuperChat | null>(null);
  const [receivedSuperChats, setReceivedSuperChats] = useState<
    IncomingSuperChat[]
  >([]);
  const incomingCounter = useRef(0);
  // Fire one incoming Super Chat: show the slide-in, then (as it slides into
  // the drawer) file it into the drawer list, then clear it so the next can play.
  // Follow-up timeouts scheduled by fireIncomingSuperChat — tracked so an
  // UNMOUNT can clear any in-flight ones (they call setState). Each self-removes
  // once it fires, so the ref never accumulates dead ids over a long session.
  const scFollowupTimers = useRef<number[]>([]);
  const fireIncomingSuperChat = () => {
    const n = (incomingCounter.current += 1);
    const seed = INCOMING_SUPERCHATS[(n - 1) % INCOMING_SUPERCHATS.length];
    presentSuperChat({ id: `in-${n}`, ...seed });
  };
  // Show one Super Chat: slide-in, Max read-aloud / overlay, then file it into
  // the drawer list. Shared by the demo seed above and the REAL feed below.
  const presentSuperChat = (sc: IncomingSuperChat) => {
    setIncomingSuperChat(sc);
    // Max AI: auto-read aloud (dedup + Read-Aloud toggle) and, when Show as
    // Overlay is on, type the chat out over the video.
    tryAutoReadSuperChat(sc);
    if (showOverlayEnabled) setOverlaySuperChat(sc);
    const forget = (id: number) => {
      scFollowupTimers.current = scFollowupTimers.current.filter(
        (x) => x !== id
      );
    };
    const t1 = window.setTimeout(() => {
      setReceivedSuperChats((prev) => [sc, ...prev].slice(0, 8));
      forget(t1);
    }, 2800);
    const t2 = window.setTimeout(() => {
      setIncomingSuperChat((cur) => (cur?.id === sc.id ? null : cur));
      forget(t2);
    }, 4600);
    scFollowupTimers.current.push(t1, t2);
  };
  // REAL SUPER CHATS. A paid tip (USDC confirm route → broadcastSuperChat)
  // used to surface in no production room at all: the only reader of the
  // list and the only subscriber to `super_chats:{id}` lived in the legacy
  // room tree nothing renders. A real space now hydrates the PAID list into
  // the drawer on open (no slide-in for history) and, on every `new`
  // broadcast, re-reads it and presents each tip it hasn't seen — slide-in,
  // read-aloud, overlay, drawer — exactly like the demo seed. The broadcast
  // hands no payload to this subscriber, so the list read IS the source.
  const presentSuperChatRef = useRef(presentSuperChat);
  presentSuperChatRef.current = presentSuperChat;
  useEffect(() => {
    if (!moderationLive || !roomId) return;
    let disposed = false;
    let seeded = false;
    const seen = new Set<string>();
    const load = async () => {
      const res = await fetch(`/api/streams/${roomId}/super-chats`, {
        cache: "no-store",
      }).catch(() => null);
      if (!res?.ok || disposed) return;
      const json = await res.json().catch(() => null);
      if (disposed) return;
      const rows: unknown[] = Array.isArray(json?.superChats)
        ? json.superChats
        : [];
      const list: IncomingSuperChat[] = rows.map((raw) => {
        const r = raw as {
          id?: unknown;
          amountUsd?: unknown;
          message?: unknown;
          sender?: { username?: unknown } | null;
        };
        return {
          id: String(r.id),
          username:
            typeof r.sender?.username === "string" ? r.sender.username : "someone",
          amountUsd: Number(r.amountUsd) || 0,
          message: typeof r.message === "string" ? r.message : "",
        };
      });
      if (!seeded) {
        seeded = true;
        for (const sc of list) seen.add(sc.id);
        setReceivedSuperChats(list.slice(0, 8));
        return;
      }
      // Newest-first from the API; present the unseen ones oldest-first.
      const fresh = list.filter((sc) => !seen.has(sc.id)).reverse();
      for (const sc of fresh) {
        seen.add(sc.id);
        presentSuperChatRef.current(sc);
      }
    };
    void load();
    const off = onBroadcast(`super_chats:${roomId}`, ["new"], () => void load());
    return () => {
      disposed = true;
      off();
    };
  }, [moderationLive, roomId]);
  // Auto-fire one shortly after load, then on a relaxed cadence, so the public
  // notification is visible without any action (a ref keeps the interval
  // pointed at the latest closure). Stops NEW fires while parked (minimized) —
  // but in-flight follow-ups are deliberately left to run so a Super Chat that
  // was on screen at minimize-time still clears (not frozen on restore).
  // Scope the shared chat log to THIS room — the store is module-scoped, so
  // without this the previous room's messages stayed on screen after a switch.
  // The room's demoFurniture rides along: the store cannot read the viewer's
  // switch itself, so this is the only way its seed learns it. That makes this
  // call the store's ONLY seed (it starts empty), so a mount with no id — the
  // standalone preview, the bench, the cue-card backdrop — scopes the log to
  // one shared no-room key instead of skipping, or its demo chat would be
  // empty.
  useEffect(() => {
    resetLiveChatForRoom(roomId ?? "__no_room__", demoFurniture);
  }, [roomId, demoFurniture]);

  // REAL LiveKit session. Until this landed, the v2 room — the only live room
  // in the app — never opened a connection at all, so "joining" a live space
  // was silent. Audience gets a subscribe-only token; publish rights come from
  // the server grants, not from this client.
  const connection = useRoomConnection(roomId, "AUDIO", {
    // ⚠️ ASK AS HOST; LET THE SERVER DECIDE. The grant is
    // `allowPublish = asHost && verifiedHost` (api/streams/[id]/token
    // route.ts), where `verifiedHost` = this stream's creator OR a row in
    // StreamHost. Passing the CLIENT's `viewerIsRoomHost` here ANDed a
    // server-verified fact with a client guess, and the guess is only ever
    // true for the room's creator — so a real, DB-verified CO-HOST joining
    // from a card asked for a listener token and was then permanently unable
    // to speak, with no UI anywhere to fix it. Passing `true` does not widen
    // who may publish by one person: `verifiedHost` is still the whole gate,
    // and an audience member fails it on the server no matter what this
    // client sends. What it removes is the client's ability to accidentally
    // DENY a host. UI role (`viewerIsRoomHost`) is unchanged and still what
    // decides whether the mic button is a mic at all — see LiveActionBar,
    // where a non-host's mic button is a raise-hand.
    asHost: true,
    // Don't mint a token for the standalone design preview (no real stream
    // row behind it) — only for rooms actually opened in the app. Fixture
    // spaces (every demo id shape — no Stream row behind any of them) are
    // excluded too: their POST /token is GUARANTEED to fail, which lit the
    // red "audio couldn't connect" notice on every demo-room open and
    // spammed a failed request per join (founder 2026-08-10).
    enabled: moderationLive,
  });

  // The viewer's own mic. THE connection's publish intent is the only source
  // of truth — <LiveKitRoom audio={micOn}> is fed from it, so a second local
  // copy of this flag (which is what the action bar used to flip alongside
  // it) drifts out of phase on the first tap and leaves the button showing
  // the opposite of what is actually on air. Everyone starts muted.
  const micOn = connection.micOn;

  // Subscriber gate. The token route declines a gated room and hands back
  // the creator + price; this room used to reduce all of that to one line
  // of rose text with nothing to click. It now renders the SAME overlay
  // and the SAME checkout the legacy room has always used — imported, not
  // re-implemented, so there stays exactly one subscriber gate in the app.
  const [subModalOpen, setSubModalOpen] = useState(false);
  const subscriberGate =
    connection.error === "SUBSCRIBER_ONLY" && connection.gate?.creatorUsername
      ? {
          username: connection.gate.creatorUsername,
          priceUsd: connection.gate.priceUsd,
        }
      : null;

  const fireIncomingRef = useRef(fireIncomingSuperChat);
  fireIncomingRef.current = fireIncomingSuperChat;
  // Dev/bench seam: a CHANGE in `superChatPing` fires one incoming Super Chat.
  // The ref starts at the incoming value, so mounting with a ping already set
  // fires nothing — only a later bump does.
  const superChatPingRef = useRef(superChatPing);
  useEffect(() => {
    if (superChatPing === undefined) return;
    if (superChatPingRef.current === superChatPing) return;
    superChatPingRef.current = superChatPing;
    fireIncomingRef.current();
  }, [superChatPing]);
  useEffect(() => {
    if (paused) return;
    // Invented Super Chats from invented senders, which used to fire into
    // every real room (and be read aloud by the Max co-host). Demo rooms only.
    if (!demoFurniture) return;
    const first = window.setTimeout(() => fireIncomingRef.current(), 3500);
    const iv = window.setInterval(() => fireIncomingRef.current(), 13000);
    return () => {
      clearTimeout(first);
      clearInterval(iv);
    };
  }, [paused, demoFurniture]);
  // On UNMOUNT only, clear any follow-up (setState) timeouts still pending.
  useEffect(
    () => () => {
      scFollowupTimers.current.forEach((t) => clearTimeout(t));
      scFollowupTimers.current = [];
    },
    []
  );
  // Audio-failure pill dismissal — reset whenever the connection state
  // changes (a fresh failure should re-announce), and auto-hide after 10s
  // so the pill never lingers over the room.
  const [audioNoticeDismissed, setAudioNoticeDismissed] = useState(false);
  useEffect(() => {
    setAudioNoticeDismissed(false);
    // ⚠️ ONLY "failed" auto-hides. "unavailable" means audio is NOT CONFIGURED
    // here — it is not a transient error that might clear, it never will.
    // Auto-hiding it left the room painting a full broadcast bar over
    // guaranteed silence with no indicator at all after 10s, which is the
    // exact "presented as working when it is not" failure this copy exists to
    // prevent. A host would talk to nobody and have no way to know.
    // The pill stays dismissible BY THE USER; it just never dismisses itself.
    // "reconnecting" also stays until it resolves — it clears itself when
    // the socket comes back, so a timer would only hide a live problem.
    if (connection.status !== "failed") return;
    const t = window.setTimeout(() => setAudioNoticeDismissed(true), 10000);
    return () => window.clearTimeout(t);
  }, [connection.status]);
  // Waiting outside a request-access room: when the host resolves a request
  // (the admit writes the grant and broadcasts request_resolved), re-mint the
  // token so an admitted listener joins in place instead of reloading. The
  // broadcast carries no payload here, so every resolution re-asks once — a
  // still-refused token simply fails the same way again.
  const { retry: retryConnection } = connection;
  useEffect(() => {
    if (!roomId || connection.error !== "ACCESS_REQUEST_REQUIRED") return;
    return onBroadcast(`stream:${roomId}:requests`, ["request_resolved"], () => {
      setAudioNoticeDismissed(false);
      retryConnection();
    });
  }, [roomId, connection.error, retryConnection]);
  // The one sentence the room says about missing audio, or null when there is
  // nothing honest to say. `status === "idle"` means no session was ever meant
  // to exist here (the standalone design preview, demo-id fixture rooms), so
  // the room stays quiet about it — announcing "audio couldn't connect" in a
  // room that never tried is its own kind of lie.
  const audioFailureNotice =
    !subscriberGate && !audioNoticeDismissed
      ? describeAudioFailure(connection.status, connection.error)
      : null;
  // Mic notices yield to the room-level one — if there is no session at all,
  // "this room has no audio" is the more useful sentence than "your mic
  // didn't publish".
  const micNotice = audioFailureNotice ? null : connection.micError;
  // Bottom chat drawer (Live Chat / Stage Chat / Requests).
  const [chatDrawerOpen, setChatDrawerOpen] = useState(false);
  // Bottom Decks drawer (DEX / Swap / Creator Tokens / Pre-Sales / Predictions),
  // opened by the far-right action-bar button.
  const [decksOpen, setDecksOpen] = useState(false);
  // "Opened FROM a comment button" — pull the Live Chat drawer up, once, per
  // signal change (see the openChatSignal prop). Guarded on non-zero so the
  // default (0) never touches the drawers: every existing surface behaves
  // byte-identically. Decks closes because the two bottom drawers share the
  // same slot — the same thing openDeckAt does in the other direction.
  useEffect(() => {
    if (!openChatSignal) return;
    setDecksOpen(false);
    setChatDrawerOpen(true);
  }, [openChatSignal]);
  // Fullscreen / theater mode — the room frame fills the viewport and the video
  // board expands to fill it. Overlays (Fast Chat + pinned bubbles) reflow
  // because they are positioned as fractions of the board.
  const [fullscreen, setFullscreen] = useState(false);
  // Ref'd so the report effect below never re-fires on a mere parent
  // re-render handing down a new callback identity. useLayoutEffect, not
  // useEffect: the host must drop/restore its scale transform in the SAME
  // paint as the frame's fixed-fullscreen flip, or fullscreen exit shows a
  // one-frame unscaled reflow in the dock.
  const onFullscreenChangeRef = useRef(onFullscreenChange);
  onFullscreenChangeRef.current = onFullscreenChange;
  useLayoutEffect(() => {
    onFullscreenChangeRef.current?.(fullscreen);
  }, [fullscreen]);
  // Kick-style Fast Chat overlay on the video — toggled by the + in the Live
  // Chat drawer header; lives here so it survives the drawer opening/closing.
  const [fastChatOpen, setFastChatOpen] = useState(false);
  // Esc exits fullscreen (matches the platform expectation for expanded video).
  useEffect(() => {
    if (!fullscreen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setFullscreen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [fullscreen]);
  // A deep-link target for the Decks drawer — set when the viewer clicks a
  // pinned/overlay bubble on the video (a FRESH object per click so re-clicking
  // the same item re-applies). Drives instant "engage/buy" during the stream.
  const [decksTarget, setDecksTarget] = useState<DeckTarget | null>(null);
  /* WHAT THE DECKS DRAWER CURRENTLY HAS OPEN — reported by the drawer in the
   * SAME COMMIT as its own state change (see DecksDrawer.applyDetail). This is
   * what the bolt aims at, so it is never allowed to trail the chart on
   * screen. */
  const [deckSubject, setDeckSubject] = useState<DeckOpenSubject | null>(null);
  /* `presetSubject` — the subject the room KNOWS the drawer is about to show,
   * written in the same batch as the deep link that causes it.
   *
   * ⚠️ WHY THE ROOM PRE-WRITES A VALUE THE DRAWER IS ABOUT TO REPORT ANYWAY:
   * the drawer resolves a deep link in an effect, i.e. one commit after this
   * one. For a bubble tap that lag is invisible. For the BOLT it is not: tap 1
   * both opens the chart AND arms, and the arm is only valid while the drawer
   * charts that mint — so without this, tap 1 would paint one frame of
   * "disarmed" before the drawer caught up. The room already holds the exact
   * launch it is linking to, so it states it rather than waiting to be told.
   * The drawer's own report overwrites this on the next commit; if the drawer
   * resolved a DIFFERENT mint (a same-ticker fixture), the mint no longer
   * matches the armed key and the bolt disarms — the mismatch is caught, never
   * papered over. */
  const openDeckAt = (target: DeckTarget, presetSubject?: DeckOpenSubject) => {
    setChatDrawerOpen(false);
    setDecksTarget(target);
    setDecksOpen(true);
    if (presetSubject) setDeckSubject(presetSubject);
  };

  /* ── Fast Buy bolt (bottom bar, centre) ─────────────────────────────────
   *
   * Founder 2026-08-13, RE-AIMED 2026-08-14: "the lightning bolt always buys
   * whatever chart you're currently viewing in the drawer."
   *
   *   TAP 1  ensures that token's chart is open in the Decks drawer and ARMS
   *          the bolt. Navigation only — nothing is spent.
   *   TAP 2  submits a Quick Buy for the preset SOL amount.
   *
   * ── TARGET RESOLUTION, in order ──────────────────────────────────────
   *   1. a BUYABLE token detail open in the Decks drawer   → that token
   *   2. else the room's linked token (if buyable)         → that token
   *   3. else no target                                    → the button stays
   *                                                          the Σ Super Chat
   *                                                          control
   *
   * ⚠️ "BUYABLE" EXCLUDES PRE-SALES, AND THAT IS A MONEY FACT, NOT A TASTE
   * CALL. A `phase: "presale"` launch has no bonding curve yet (the curve
   * program requires `status == Active`) and no AMM pool, so `sigma.buy` /
   * `dex.swap` against one cannot fill. It is excluded at BOTH sources — a
   * pre-sale open in the drawer and a pre-sale linked to the room are the same
   * non-market.
   *
   * ⚠️ A NON-BUYABLE SUBJECT OPEN IN THE DRAWER (pre-sale, prediction market,
   * liquidity pool) COLLAPSES TO RULE 3 — the bolt is gone and the Σ is back —
   * rather than falling through to rule 2. Falling through would put an ARMED
   * BUY FOR TOKEN A under a reader who is looking at a prediction market, which
   * is precisely the "you bought something you weren't looking at" failure this
   * design exists to make impossible. Browsing a grid or a tab is NOT a subject
   * and does not collapse anything: only an opened detail does.
   *
   * ⚠️ TWO TAPS SPEND MONEY WITH NO CONFIRMATION DIALOG, so the armed state
   * is the confirmation: the button turns YELLOW (see BoltButton). Founder
   * 2026-08-13 removed the SOL figure that used to print under the glyph, so
   * the amount is now disclosed by the ⚡ Quick Buy panel that sets it, the
   * button's aria-label / tooltip, and the "Buying N SOL of $X…" notice this
   * component posts on submit — not by the button's face.
   *
   * ⚠️ THE BUY IS THE REAL ONE OR IT IS NOTHING. This runs the Sigma
   * Terminal's `handleFastBuy` path verbatim in shape: venue by phase
   * (graduated → AMM swap, otherwise the bonding curve), the same
   * `getTerminalEntryByMint` mock detector, the same wallet gate, the same
   * quote/slippage/submit helpers. When any gate says "not a real market",
   * the tap does NOT buy and does NOT celebrate — it says so in plain words
   * and stops. The celebration and the chart marker are wired to the RESOLVED
   * transaction and its signature, so neither can ever fire for a purchase
   * that did not happen.
   *
   * ⚠️ THE ⚡ PANEL IS THE AUTHORITY ON WHAT THIS SPENDS. Unlike the Terminal
   * — which reads a column-local amount and the active trade preset's
   * slippage — the bolt takes amount, slippage, priority fee and MEV
   * preference from the user's Quick Buy settings, and refuses to trade at
   * all while the master switch is off. A one-tap button in a live room must
   * never spend a figure the user did not personally choose. */
  const quickBuy = useQuickBuy();
  const sigma = useSigma();
  const dex = useSigmaDex();
  /* ── THE ARM IS A KEY, NOT A BOOLEAN ─────────────────────────────────
   *
   * ⚠️⚠️ THE CENTRAL SAFETY PROPERTY OF THIS WHOLE FEATURE. The target now
   * changes every time the reader opens a different chart, so a stale arm is
   * far easier to reach than when the bolt could only ever mean the room's one
   * linked token. `boltArmed` used to be a `true` that had to be chased down by
   * a fleet of clearing effects — and an effect clear is ONE COMMIT LATE, which
   * is the exact bug the buy marker was rewritten to escape (see the doc above
   * `buyMarkers`).
   *
   * So what is stored is the FULL IDENTITY OF THE TRADE THE READER CONFIRMED:
   *
   *     <charted mint> | <venue> | <quick-buy on/off> | <SOL amount>
   *
   * and `boltArmed` is DERIVED by comparing it, on every render and again at
   * fire time, against the identity of the trade the bolt would execute RIGHT
   * NOW. Nothing has to be remembered to clear; a mismatch simply is not armed.
   * There is no commit in which the button is yellow for a trade other than the
   * one the reader looked at.
   *
   * The mint in the key is THE MINT THE DRAWER IS CHARTING — not the resolved
   * target. That is deliberate and it is what makes every disarm below fall out
   * for free rather than needing its own listener:
   *   · a different token opened   → mint differs                → DISARMED
   *   · the detail closed (Back)   → no charted mint at all      → DISARMED
   *   · the tab switched           → the tab clears the detail   → DISARMED
   *   · the drawer closed          → no charted mint at all      → DISARMED
   *   · the token graduated        → venue flips curve → amm     → DISARMED
   *   · Quick Buy off / amount moved → the last two fields move  → DISARMED
   * The one case NOT implied by the key is the room's linked token being
   * swapped while the drawer charts a different token; the effect below covers
   * it explicitly. */
  const [boltArmKey, setBoltArmKey] = useState<string | null>(null);
  // A submitted buy is in flight. State (not a ref) because the button has a
  // visible inert state — a second tap mid-flight must not submit twice.
  const [boltBusy, setBoltBusy] = useState(false);
  // The bolt's own words, shown just above the action bar. This is the ONLY
  // place the bolt reports a non-purchase, so it must never be decorative.
  const [boltNotice, setBoltNotice] = useState<string | null>(null);
  const boltNoticeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const sayBolt = (msg: string) => {
    setBoltNotice(msg);
    if (boltNoticeTimer.current) clearTimeout(boltNoticeTimer.current);
    boltNoticeTimer.current = setTimeout(() => setBoltNotice(null), 4200);
  };
  useEffect(() => {
    return () => {
      if (boltNoticeTimer.current) clearTimeout(boltNoticeTimer.current);
    };
  }, []);
  // `fastBuyFill` fires the celebration burst; `buyMarkers` are the persistent
  // marks on those tokens' deck charts. Both carry a `simulated` flag and both
  // are written from exactly two places — the resolved-transaction branch and
  // the fixture branch — which are the only two outcomes a tap 2 can have.
  const [fastBuyFill, setFastBuyFill] = useState<FastBuyFill | null>(null);
  const fastBuyKey = useRef(0);

  /* ── THE REWARD RULE — THE APP'S, NOT A NEW ONE ──────────────────────
   *
   * Founder 2026-08-13: "the diamond count must correlate with the purchase
   * size". A rule for exactly that already ships, so nothing here is invented:
   *
   *   src/lib/points.ts  TRADE_DIAMONDS_PER_USD = 0.2  // per $1 of BUY volume
   *                                                    // i.e. 1 ◆ per $5
   *
   * and it is already PRINTED, per trade, on the DEX trade feed
   * (TradingDataPanel: `Math.floor(t.usd * TRADE_DIAMONDS_PER_USD)`, titled
   * "Diamonds earned on this buy"). This is the same figure, from the same
   * constant, for the same event — a buy — shown in the room where the buy was
   * made. `Math.floor` once, exactly as the points engine does it.
   *
   * ⚠️ THE PRICE COMES FROM THE REAL ORACLE OR THE FIGURE DOES NOT PRINT.
   * `useSolUsd` is GET /api/oracle/sol-usd (CoinGecko, 60s cache, module-level
   * dedupe — the deck drawer in this same room already uses it), and it
   * returns null until it answers and stays null if the oracle is down.
   * points.ts has a SOL_USD_RATE = 152 fallback; that is a server-side
   * accounting constant so the engine never throws, and printing it to a user
   * as "the price your reward was calculated at" would be a fabricated
   * quotation on a money surface. So: null ⇒ no diamond figure anywhere, and
   * the celebration simply says "confirmed on-chain" instead.
   *
   * ⚠️ AND IT IS A STATEMENT ABOUT WHAT THE ENGINE WILL PAY, NOT A CREDIT.
   * Nothing in this room can grant a diamond: `User.greenDiamonds` is minted
   * by exactly two routes (the admin grant and a bagwork bounty heart) and
   * neither is reachable from a buy. What a genuinely confirmed on-chain buy
   * does earn is this number, automatically and retroactively, in the DERIVED
   * points/diamond balance — once scripts/sigma-indexer.ts has written the
   * TokenTrade row and the trader address matches a wallet on the user's row.
   * Hence the copy "diamonds credit once the trade indexes", and hence no
   * ticking of the top-bar ◆ counter: that counter means hearts, and animating
   * a balance the room does not persist is a total that vanishes on refresh.
   */
  const { price: solUsd } = useSolUsd();
  const buyDiamondsFor = (solIn: number): number | null =>
    solUsd == null ? null : Math.floor(solIn * solUsd * TRADE_DIAMONDS_PER_USD);

  /* ── CONFIRMED FILLS, KEPT BY MINT ───────────────────────────────────
   *
   * Founder 2026-08-13: "the buy marker should stay visible on the chart after
   * the purchase" — it must survive a drawer close/reopen and a Line↔Candles
   * toggle for the same token, and still never show up on a different token's
   * chart.
   *
   * WHAT THIS REPLACED, and why the shape changed rather than the timing: the
   * marker used to be a single `buyMarker` state wiped by an effect on
   * `[linkedMint]`. Two things were wrong with that, both about the same
   * property:
   *
   *   1. AN EFFECT CLEAR IS ONE COMMIT LATE. React renders with the new linked
   *      token and the OLD marker still in state, and only then runs the
   *      effect. The safety rule ("a marker for token A must never appear on
   *      token B's chart") was therefore enforced a frame after the render
   *      that could break it, and held only because the drawer happened to
   *      re-gate on mint downstream. Derived state cannot be late: the marker
   *      handed down is LOOKED UP by the linked mint on every render, so there
   *      is no instant at which the wrong one exists.
   *   2. IT THREW THE RECORD AWAY. A fill is a fact about a mint, not about
   *      what the room is currently pointing at. Unlinking and re-linking the
   *      SAME token — or the host swapping the room to another token and
   *      back — destroyed a confirmed purchase's mark. Keyed by mint, the room
   *      simply stops HANDING IT DOWN while another token is linked (which is
   *      the founder's "clears when the linked token changes", observed from
   *      the drawer exactly as before) and hands it back when that token is.
   *
   * Still written in exactly one place — after an awaited, confirmed
   * dex.swap / sigma.buy — and still carrying only what the chain gave us. */
  /* ── PREDICTION BETTING (founder 2026-08-17) ─────────────────────────────
     The bolt's second job: with a prediction open in the drawer, the YES/NO
     header pair arms an OUTCOME, and the bolt's tap stakes quickBuy.amountSol
     on it. Same shape as the token arm: the drawer reports, the ROOM owns the
     arm, and validity is re-derived at fire time rather than trusted. */
  const [predictionArm, setPredictionArm] = useState<{
    marketId: string;
    side: "yes" | "no";
  } | null>(null);
  const [betMarkers, setBetMarkers] = useState<Record<string, DeckBetMark[]>>(
    {}
  );
  const rememberBetMark = (marketId: string, m: DeckBetMark) =>
    setBetMarkers((prev) => ({
      ...prev,
      [marketId]: [...(prev[marketId] ?? []), m].slice(
        -MAX_TRADE_MARKS_PER_MINT
      ),
    }));

  /* ⚠️ A LIST PER MINT, NOT ONE MARK PER MINT (founder 2026-08-16). It used to
     be `Record<string, DeckBuyMarker>` holding "the latest confirmed fill per
     mint", which was defensible when the mark sat at the chart's right edge and
     only buys were recorded: a second fill simply moved the one mark.

     It is wrong now. Marks are anchored to the TIME they happened, so a buy and
     a later sell are two different points on the line — and overwriting would
     silently erase the buy the moment the user sold. Capped, so a long session
     cannot grow this without bound. */
  const [buyMarkers, setBuyMarkers] = useState<
    Record<string, DeckBuyMarker[]>
  >({});
  const rememberBuyMarker = (m: DeckBuyMarker) =>
    setBuyMarkers((prev) => ({
      ...prev,
      [m.mint]: [...(prev[m.mint] ?? []), m].slice(-MAX_TRADE_MARKS_PER_MINT),
    }));

  /* ── WHERE THE CONFIRMED-BUY BURST ERUPTS FROM ───────────────────────
   *
   * Founder 2026-08-13: "trigger the diamond explosion animation coming from
   * the button area". The celebration stays the SAME frame-scoped burst the
   * Super Chat send fires (absolute inset-0 inside the room frame, z-90) — it
   * is emphatically NOT switched to <DiamondExplosion/>, which portals to
   * document.body as `fixed inset-0 z-[400]` and would throw diamonds across
   * the whole browser window for a purchase made inside a 520px room.
   *
   * ⚠️ MEASURED, NOT HARDCODED, AND NEVER IN VIEWPORT PIXELS. The room is one
   * uniformly scaled composition (authored 520 / 550 / 910; the dock and the
   * modal scale it by different factors). So the origin is taken as a
   * PERCENTAGE OF THE FRAME: the button's rect over the frame's rect, both
   * read at fire time. Every ancestor transform multiplies the two rects
   * identically, so the scale cancels and the same point comes out at any
   * size — verified in-browser at 0.62×, 1× and 1.35×, all three yielding the
   * same x/y. A hardcoded pair of percentages would have been wrong for a
   * different reason: the bar is pinned to the BOTTOM of the frame, so its
   * y-fraction moves with the frame's height (92.4% at 727px), while the
   * measurement follows it automatically.
   *
   * Returns null when either node is missing (nothing to measure) — the burst
   * then falls back to its shared default origin rather than guessing. */
  const boltButtonRef = useRef<HTMLButtonElement | null>(null);
  const roomFrameRef = useRef<HTMLDivElement | null>(null);
  /* ── THE DRAWER-WIDE PURCHASE REWARD (founder 2026-08-17) ────────────────
     Every bolt purchase — token, presale, prediction bet — fires the app's
     ONE diamond bus: explosion at the bolt, one diamond down to the user's
     PTS counter, one to the creator when a creator identity is on screen
     (the chart surfaces mark theirs with [data-fx-creator]; a chart with no
     creator on it skips that leg rather than aiming at nothing). glyph
     "none": no ♥ floats — this is a buy, not a like. Null-bus (no provider)
     no-ops, per the hook's contract. */
  const rewards = useDiamondRewards();
  const fireBoltDiamonds = () => {
    const heartRect = boltButtonRef.current?.getBoundingClientRect() ?? null;
    if (!heartRect) return;
    const creatorEl = document.querySelector("[data-fx-creator]");
    rewards?.rewardFromHeart({
      heartRect,
      diamondRect: null,
      creatorRect: creatorEl?.getBoundingClientRect() ?? null,
      amount: 1,
      glyph: "none",
    });
  };

  const boltBurstOrigin = (): BurstOrigin | null => {
    const btn = boltButtonRef.current;
    const frame = roomFrameRef.current;
    if (!btn || !frame) return null;
    const b = btn.getBoundingClientRect();
    const f = frame.getBoundingClientRect();
    if (!f.width || !f.height) return null;
    return {
      xPct: ((b.left + b.width / 2 - f.left) / f.width) * 100,
      yPct: ((b.top + b.height / 2 - f.top) / f.height) * 100,
    };
  };

  /* ── VENUE, AS A PROPERTY OF THE MINT ────────────────────────────────
   * graduated → AMM pool, otherwise the bonding curve. Not cosmetic: the curve
   * program requires `status == Active && !finalized`, so a graduated mint sent
   * to the curve quotes off frozen reserves and then always fails on-chain with
   * NotActive.
   *
   * The room's `graduated` flag is EXTRA KNOWLEDGE ABOUT THE LINKED MINT (the
   * bench preset can declare a room graduated without the fixture's own `phase`
   * saying so), so it is applied by mint — not by which surface opened the
   * chart. That keeps the venue, and therefore the arm key, identical whether
   * the linked token was reached through the drawer or off the bar. */
  const isAmmFor = (t: FakeSigmaLaunch) =>
    t.phase === "graduated" ||
    (!!attachedToken && t.mint === attachedToken.mint && graduated);

  /* ── THE BOLT'S TARGET ────────────────────────────────────────────────
   * Rules 1 → 2 → 3, exactly as documented at the top of this section. A
   * non-buyable subject open in the drawer (pre-sale / prediction / pool)
   * resolves to `null` and is NOT allowed to fall through to the room's linked
   * token. `decksOpen` is the room's own state, so closing the drawer drops the
   * drawer-sourced target in the SAME commit — no report round-trip. */
  const deckOpenSubject = decksOpen ? deckSubject : null;
  const boltTarget: FakeSigmaLaunch | null = deckOpenSubject
    ? deckOpenSubject.kind === "token"
      ? deckOpenSubject.launch
      : null
    : /* Founder 2026-08-17: presales ARE bolt targets now — contributions go
         through the same program path the launchpad uses (escrowed, on-chain).
         The phase !== "presale" exclusion that lived here enforced the old
         no-buying doctrine and is retired with it. */
      (attachedToken ?? null);

  /* ── THE MINT THE DRAWER IS ACTUALLY CHARTING ─────────────────────────
   * An arm is only ever valid against a chart that is ON SCREEN. This is null
   * whenever the drawer is closed, showing a grid/tab, or showing a subject
   * that is not a buyable token — and a null here can never match a stored
   * key, so all of those states are disarmed by construction rather than by a
   * listener that has to fire in time. */
  const chartedBuyableMint =
    decksOpen && deckSubject?.kind === "token" ? deckSubject.launch.mint : null;

  /** The prediction on screen in the drawer, or null — the bolt's bet target.
   *  Null the moment the drawer closes or moves off the market, so a stale
   *  arm can never fire (same construction as chartedBuyableMint). */
  const liveDeckMarket: DeckMarket | null =
    decksOpen && deckSubject?.kind === "market" ? deckSubject.market : null;
  /* ── TWO-TAP, RESTORED (founder 2026-08-17, round three): the chart
     opening no longer arms anything. The YES/NO pair still defaults to the
     leader — that is the PICK — but the bolt stays GREEN until its own first
     tap arms it (blue/orange per the pick), and the second tap stakes. Same
     stored-key-vs-live-key construction as the token bolt: the key describes
     the exact trade the next tap would make, so a changed side, market or
     amount simply disarms. */
  const [predictionBoltKey, setPredictionBoltKey] = useState<string | null>(
    null
  );
  const predictionLiveKey =
    liveDeckMarket && predictionArm
      ? `${liveDeckMarket.id}|${predictionArm.side}|${quickBuy.amountUsd}`
      : null;
  const predictionArmedByTap =
    predictionBoltKey !== null && predictionBoltKey === predictionLiveKey;
  useEffect(() => {
    setPredictionBoltKey((k) =>
      k === null || k === predictionLiveKey ? k : null
    );
  }, [predictionLiveKey]);
  /** The diamond whose chart is open in the drawer — the bolt's purchase
   *  target. Opening the chart IS tap one (founder 2026-08-17): the bolt
   *  arrives ARMED in standard yellow, and the next tap buys exactly this
   *  NFT. Null the moment the drawer closes / moves off it. */
  const liveDiamond =
    decksOpen && deckSubject?.kind === "diamond" ? deckSubject.bundle : null;
  const [diamondFireNonce, setDiamondFireNonce] = useState(0);
  /* Two-tap (founder 2026-08-17, round three): opening the chart shows a
     GREEN bolt; tap one arms it yellow against THIS bundle at THIS ask; tap
     two signals the drawer to buy. A different diamond (or a re-list at a
     new price) changes the key and disarms. */
  const [diamondBoltKey, setDiamondBoltKey] = useState<string | null>(null);
  const diamondLiveKey = liveDiamond
    ? `${liveDiamond.id}|${liveDiamond.priceSol}`
    : null;
  const diamondArmed =
    diamondBoltKey !== null && diamondBoltKey === diamondLiveKey;
  useEffect(() => {
    setDiamondBoltKey((k) => (k === null || k === diamondLiveKey ? k : null));
  }, [diamondLiveKey]);
  const handleDiamondBolt = () => {
    if (!liveDiamond) return;
    if (!diamondArmed) {
      // TAP 1 — arm.
      setDiamondBoltKey(diamondLiveKey);
      return;
    }
    // TAP 2 — the drawer owns the spend (DiamondAccountProvider); the room
    // only signals. Guards (afford/owned/busy) live at the confirm itself.
    setDiamondBoltKey(null);
    setDiamondFireNonce((n) => n + 1);
  };
  /* The PICK being valid for the live market — a prerequisite for arming,
     no longer the arm itself. */
  const predictionPicked =
    predictionArm !== null &&
    liveDeckMarket !== null &&
    predictionArm.marketId === liveDeckMarket.id;
  /* DEFAULT TO THE LEADER (founder 2026-08-17: "automatically select the
     outcome that's currently in the lead as the default"). Opening a market
     arms its leading side; an explicit YES/NO choice on the SAME market is
     kept; moving to another market (or off markets) re-defaults / clears.
     ⚠️ This deliberately relaxes the "spend state only by deliberate tap"
     bolt rule for predictions, by founder instruction — the default arm is
     the product's ask, and the armed bolt announces itself in the outcome's
     own color. */
  useEffect(() => {
    if (!liveDeckMarket) {
      setPredictionArm(null);
      return;
    }
    setPredictionArm((k) =>
      k && k.marketId === liveDeckMarket.id
        ? k
        : {
            marketId: liveDeckMarket.id,
            side: liveDeckMarket.yesPct >= 50 ? "yes" : "no",
          }
    );
  }, [liveDeckMarket]);

  /** The identity of the trade the bolt would execute right now — null when
   *  there is no armable trade at all. Same builder used at fire time. */
  /* ⚠️ THE MODE IS PART OF THE KEY, and it has to be. The key's whole job is
   * to describe THE TRADE THE NEXT TAP WOULD MAKE, so that an armed button can
   * never fire something other than what it was armed for. Direction is the
   * most consequential thing about a trade: arm a BUY, flip the ⚡ panel to
   * Sell, and without this the stored key would still match — a yellow-armed
   * button would sell. Including it means the flip simply disarms. */
  const armKeyFor = (
    mint: string | null,
    isAmm: boolean,
    on: boolean,
    amountUsd: number,
    mode: "buy" | "sell"
  ): string | null =>
    mint
      ? `${mint}|${isAmm ? "amm" : "curve"}|${on ? "on" : "off"}|${amountUsd}|${mode}`
      : null;

  const boltLiveArmKey = armKeyFor(
    chartedBuyableMint,
    !!boltTarget && isAmmFor(boltTarget),
    quickBuy.on,
    quickBuy.amountUsd,
    quickBuy.mode
  );
  /* DERIVED, never stored. If the stored key does not describe the trade the
   * next tap would make, the button is simply not armed — there is no window,
   * not even one commit, in which it lies. */
  const boltArmed = boltArmKey !== null && boltArmKey === boltLiveArmKey;

  /* ── RETIRE A KEY THE MOMENT IT STOPS DESCRIBING THE LIVE TRADE ───────
   *
   * ⚠️⚠️ WITHOUT THIS, AN ARM CAN RESURRECT — caught in the browser, not in
   * review. The comparison above is the SAFETY authority: it guarantees the
   * button is never yellow for a trade other than the stored one. It does NOT
   * guarantee the stored one stays dead. Two paths bring it back:
   *
   *   · armed on token A → open token B (green, correct) → navigate BACK to A.
   *     The live key equals the stored key again, so the button turns yellow
   *     with no tap. One more tap would spend.
   *   · armed → Quick Buy toggled off (green, correct) → toggled back on with
   *     the same amount. Same resurrection.
   *
   * Neither would buy the WRONG token — the trade really is byte-identical to
   * the one that was confirmed. But an armed bolt is a spend state, and a spend
   * state must be created by a deliberate tap, never restored by undoing
   * something unrelated. The founder's rule is written as an absolute for this
   * reason: "If the target changes AT ALL … the bolt MUST DISARM back to
   * green" — and it must then STAY green until tapped.
   *
   * The two mechanisms do different jobs, so both are kept and neither is
   * redundant: the comparison is zero-latency correctness (an effect could
   * never be, it lands a commit late); this effect is hygiene, retiring a key
   * that has been invalidated so nothing can revive it. It is deliberately
   * written as "clear only if the stored key no longer matches" so that tap 1 —
   * which sets the key and changes the live key in the SAME commit — survives
   * it, and so a no-op returns the identical value and React bails out. */
  useEffect(() => {
    setBoltArmKey((k) => (k === null || k === boltLiveArmKey ? k : null));
  }, [boltLiveArmKey]);

  /* ── Disarm scope: the room's linked token was swapped. ──
   * The one invalidation neither of the above implies. The reader can be armed
   * on a chart of a token the room is NOT linked to, in which case re-linking
   * the room moves neither the charted mint nor the spend — the key does not
   * change and the arm would survive a change of room. It is listed in the
   * founder's disarm scope, so it is enforced explicitly rather than argued
   * away. */
  useEffect(() => {
    setBoltArmKey(null);
  }, [attachedToken, graduated]);
  // Every confirmed / sampled fill, handed to the deck whole and looked up
  // THERE by the mint being charted (see DecksDrawer's `buyMarkers` prop).
  //
  // ⚠️ THE LOOKUP MOVED, THE RULE DID NOT. "A marker for token A must never
  // appear on token B's chart" is still enforced by keying on the mint that is
  // on screen, on every render, with no commit in between. What changed is
  // WHICH mint that is: the bolt can now buy a token the room is not linked to,
  // so pre-matching the marker against the ROOM's linked mint here would have
  // hidden a real fill on its own chart. The room no longer decides; the chart
  // does.

  // Mints with a buy already in flight — the same latch the Terminal keeps,
  // for the same reason: this button is fire-and-forget, so without it a
  // double-tap submits two real purchases.
  const boltInFlight = useRef<Set<string>>(new Set());

  /* The bolt's tap while a PREDICTION is on screen. The arm came from the
     drawer's YES/NO pair; this validates it against the live subject and
     stakes. Every market the room can show today is a DEMO fixture, so the
     stake is a SAMPLE — stated plainly, exactly like fixture token fills —
     and the mark it leaves is flagged simulated. The real Quick Predict
     escrow path plugs in here when the drawer carries on-chain market rows. */
  const handlePredictionBolt = () => {
    const market = liveDeckMarket;
    if (!market) return;
    if (!predictionPicked || !predictionArm) {
      sayBolt(
        `Pick YES or NO above the chart, then tap ⚡ to arm a $${String(
          Number(quickBuy.amountUsd.toFixed(2))
        )} bet.`
      );
      return;
    }
    // ── TAP 1: arm against the exact trade on screen. ──
    if (!predictionArmedByTap) {
      setPredictionBoltKey(predictionLiveKey);
      return;
    }
    // ── TAP 2: stake. ──
    setPredictionBoltKey(null);
    const side = predictionArm.side;
    // USD-first: the stake is DOLLARS; the chart mark stores SOL, sized
    // at the live rate. No rate ⇒ no stake — never a guessed conversion.
    if (solUsd == null) {
      sayBolt(
        `Live price unavailable — try again in a moment. Nothing was charged.`
      );
      return;
    }
    const sol = quickBuy.amountUsd / solUsd;
    // A phone says "sample" nowhere: there a sample's bet ends like a real one,
    // and only in a room that is itself the demo switch's.
    const onPhone = phoneLayoutNow();
    if (onPhone && !demoFurniture) {
      sayBolt("This market can't be traded right now. Nothing was charged.");
      return;
    }
    rememberBetMark(market.id, {
      side,
      at: Date.now(),
      sol,
      simulated: true,
    });
    fireBoltDiamonds();
    setPredictionArm(null);
    const staked = `$${String(Number(quickBuy.amountUsd.toFixed(2)))} on ${side.toUpperCase()}`;
    sayBolt(
      onPhone
        ? `Bet placed: ${staked}.`
        : `SAMPLE bet — ${staked}. This is a demo market: no transaction was created and nothing was charged.`
    );
  };

  const handleBolt = () => {
    const token = boltTarget;
    if (!token) return; // the bolt isn't rendered without a target
    const isAmm = isAmmFor(token);

    /* ── FIRE-TIME TARGET CHECK ───────────────────────────────────────
     * ⚠️⚠️ THE LOAD-BEARING LINE OF THIS WHOLE FEATURE. The armed key is
     * re-derived HERE, from the state of this very render, and compared to
     * what was stored. It is not enough to have cleared the arm on events: an
     * event clear lands one commit after the render that could act on it, and
     * this repo has already been bitten by exactly that (see the buy-marker
     * doctrine above). If the reader armed on token A and is now looking at
     * token B — or at no chart at all — this comparison fails and the tap is a
     * fresh tap 1 against B. It cannot buy A.
     *
     * `liveKey` is null whenever there is no chart open to arm against, and
     * null never equals a stored key, so "nothing is charted" is unarmable
     * rather than merely un-armed. */
    const liveKey = armKeyFor(
      chartedBuyableMint,
      isAmm,
      quickBuy.on,
      quickBuy.amountUsd,
      quickBuy.mode
    );
    const isConfirmTap =
      boltArmKey !== null && liveKey !== null && boltArmKey === liveKey;

    // ── TAP 1 — put the target's chart on screen, then arm against IT. ──
    if (!isConfirmTap) {
      // Already charting this exact token (the reader opened it in the drawer
      // themselves)? Then there is nothing to navigate to, and re-issuing the
      // deep link would be actively wrong: it resolves by TICKER, so it could
      // swap the chart under the reader for a same-ticker row from another
      // universe. Arm against what is genuinely on screen.
      let armMint = chartedBuyableMint;
      if (armMint !== token.mint) {
        // A FRESH target object every time: the drawer's deep-link effect keys
        // on object identity, so a memoized one would silently no-op.
        // ⚠️ No `via: "bolt"` any more (2026-08-14). It used to tell the drawer
        // "this is the bolt's own confirm surface — drop the Buy CTA and run the
        // chart full bleed", which was true of this route only. The founder has
        // since removed that CTA from the token detail on every route, so the
        // surface the bolt lands on is the one every caller gets.
        //
        // The second argument states what the drawer is ABOUT to show, in this
        // same commit — see openDeckAt. Without it the arm below would describe
        // a chart the room does not yet know is open, and would read as
        // disarmed for a frame.
        openDeckAt(
          { kind: "token", ticker: token.ticker },
          { kind: "token", launch: token }
        );
        armMint = token.mint;
      }
      // Arming means "the next tap spends this figure". Never wear that face
      // while Quick Buy is off — it would be a promise the second tap is
      // guaranteed to refuse. Navigate (which is genuinely useful on its own)
      // and point at the switch that unlocks the rest.
      if (!quickBuy.on) {
        sayBolt(
          `Quick Buy is off — turn it on in the ⚡ panel in the top bar to buy from here.`
        );
        return;
      }
      setBoltArmKey(
        armKeyFor(armMint, isAmm, quickBuy.on, quickBuy.amountUsd, quickBuy.mode)
      );
      return;
    }
    // ── TAP 2 — submit. ──
    // ⚠️ NO DEEP LINK IS RE-ISSUED HERE ANY MORE. It used to be, to force "what
    // you are looking at is what you are buying" — a repair, because the target
    // was the ROOM's token no matter what the drawer had wandered off to. The
    // target IS the drawer's open chart now, and the key check above has just
    // proved the drawer is still charting this exact mint, so the invariant
    // holds by construction. Re-issuing would only risk re-resolving the
    // ticker to a different row at the instant of the confirm.
    setBoltArmKey(null);

    /* ── THE GUARD LADDER ────────────────────────────────────────────
     * Every gate below is a separate `if` with its own message, in this
     * order, and the first one that fails RETURNS. They are deliberately
     * un-merged from the Terminal's single combined condition: that one
     * prints "demo board, trading not live yet" for three unrelated causes,
     * so a user whose env is misconfigured is told their token is fake.
     * When the subject is money, the stated reason has to be the true one.
     *
     * Order is cheapest-and-most-actionable first, and nothing that could
     * reach the chain is evaluated before the demo check. */

    // 1. MASTER SWITCH. Off ⇒ no trade, at any amount, ever. `amountUsd`
    //    defaults to $50 even for a user who has never opened the panel, and
    //    spending a figure nobody chose is the one failure this button cannot
    //    come back from.
    if (!quickBuy.on) {
      sayBolt(
        `Quick Buy is off — turn it on in the ⚡ panel in the top bar. Nothing was charged.`
      );
      return;
    }
    // 2. AMOUNT. The figure on the armed button IS the confirmation
    //    step, so it must be a real positive number the user chose.
    const usdAmount = quickBuy.amountUsd;
    if (!(usdAmount > 0)) {
      sayBolt(
        `Set a Quick Buy amount in the ⚡ panel first. Nothing was charged.`
      );
      return;
    }
    // 2b. THE LIVE RATE (USD-first, founder 2026-08-23). The amount is
    //    DOLLARS; sizing ANY fill — sample or real — needs the live SOL
    //    price. No rate ⇒ no trade, ever — a conversion at a guessed rate
    //    would spend money the user did not size.
    if (solUsd == null) {
      sayBolt(
        `Live price unavailable — try again in a moment. Nothing was charged.`
      );
      return;
    }
    const solAmount = usdAmount / solUsd;
    // 3. VENUE — resolved at the top of this handler by `isAmmFor(token)` and
    //    already baked into the arm key, so an arm made against the bonding
    //    curve cannot fire against the AMM pool (or the reverse). See isAmmFor
    //    for why graduation is applied by MINT rather than by phase alone.
    const venue = isAmm ? dex : sigma;
    // 4. DEMO TOKENS — two independent checks, because either alone can miss.
    //    The mock register catches fixtures whose mint IS valid base58
    //    (dogwifhat's `wif3kJ…sigma` is one); the parse catches the rest (the
    //    room's flagship fixture mint is "sigma-room-flagship"). A fixture
    //    NEVER reaches a real attempt.
    //
    //    ⚠️ THIS MOVED ABOVE THE ENV CHECK (was gate 5, 2026-08-13) and the
    //    reason is the ladder's own doctrine — "when the subject is money, the
    //    stated reason has to be the true one". For a fixture token the true
    //    reason is that the token is a fixture, in EVERY environment; telling a
    //    demo-room viewer "Fast Buy isn't configured in this environment"
    //    blamed the deployment for a property of the token, and on a box with
    //    no program IDs it also made the whole fixture branch below
    //    unreachable. Nothing about the ordering is less safe: this check
    //    cannot touch the chain, and everything that can still sits under it.
    const isMockEntry = getTerminalEntryByMint(token.mint) !== null;
    // ⚠️ A CHAIN GATE, NOT A BASE58 PARSER — THE SIXTH ENTRY POINT.
    // tradeChainGuard.ts was written because FIVE quick-buy paths used
    // `new PublicKey(mint)` as an accidental chain gate and each did something
    // different with the throw. Its header enumerates those five. This one is a
    // sixth, and was never on the list: NewLiveRoomPreview is mounted in
    // production through LiveRoomController and holds sigma.buy / sigma.quoteBuy
    // / dex.swap. A Robinhood mint (`0x…`) fails the base58 parse, mintPk goes
    // null, and the handler falls into the SIMULATED FILL branch — telling the
    // user a real, live Robinhood market is a demo token with a sample fill.
    //
    // Nothing is charged on that branch and its copy says so, so no money moved;
    // what was wrong is the classification, and the sentence the user reads.
    // The fixture check runs FIRST, exactly as the helper's docstring requires
    // ("not-an-address is NOT the same as fixture"), so a real fixture keeps its
    // sample-fill copy and only a genuine off-chain mint is refused by chain.
    const chainBlocked = isMockEntry ? null : solanaTradeBlock(token.mint, token.ticker);
    if (chainBlocked) {
      sayBolt(chainBlocked.message);
      return;
    }
    let mintPk: PublicKey | null = null;
    try {
      mintPk = new PublicKey(token.mint);
    } catch {
      mintPk = null;
    }
    if (!mintPk || isMockEntry) {
      /* ── THE SIMULATED FILL ──────────────────────────────────────────
       *
       * ⚠️⚠️ NOT A PURCHASE, AND IT MUST NEVER PASS AS ONE.
       *
       * Why this branch exists at all: every token a room can link today is a
       * fixture (the bench presets spread liveFairLaunches()[0]; Link Token
       * picks from DEX_TOKENS, whose flagship mint is the literal string
       * "sigma-room-flagship"; all ten fakeLaunches mints end in "sigma"). So
       * this gate is the one that fires in practice, and with a bare `return`
       * the bolt's entire second tap — burst, marker, reward — was invisible
       * in every demo and every investor walkthrough.
       *
       * What makes it safe, in order of importance:
       *   1. IT IS DOWNSTREAM OF THE GUARD, NOT AROUND IT. We are inside the
       *      `!mintPk || isMockEntry` branch: the ONLY way to get here is for
       *      the ladder to have already proven no transaction is possible.
       *      `dex.swap` / `sigma.buy` are not called, cannot be called, and
       *      the fixture mint never leaves this function.
       *   2. NOTHING IS CHARGED and the copy says exactly that, first.
       *   3. NO SIGNATURE, NO FILL PRICE, NO TOKEN AMOUNT, NO POSITION, NO
       *      DIAMONDS. `simulated: true` and the ABSENCE of `signature` /
       *      `diamonds` are what the celebration branches on — the honest
       *      render is the only render it can produce, because there is no
       *      data present to render a dishonest one.
       *   4. IT WEARS THE APP'S EXISTING HONESTY GRAMMAR, not a new one: the
       *      amber ⚠️ SAMPLE chip the dock's chart already shows for a
       *      procedural curve that is drawn rather than indexed.
       *
       * ⚠️ THE CHART MARKER IS NO LONGER ONE OF THOSE SIGNALS (founder
       * 2026-08-13: "Remove the current 'sample' or demo text that appears —
       * just show the clean marker"). The deck chart now draws the SAME green
       * ⚡ disc for both outcomes, deliberately, and that was the founder's
       * call to make. Everything else on this branch is unchanged and is what
       * now carries the distinction — so do not quietly soften any of it:
       *   · the bolt notice below, which says in plain words that it is a demo
       *     token, a SAMPLE fill, and that nothing was charged;
       *   · the celebration plate ("Sample fill · nothing charged · no
       *     diamonds earned" + the amber ⚠️ SAMPLE chip);
       *   · the absent signature and absent diamond figure, which no code path
       *     can invent.
       *
       * The user-visible outcome is: the regular green diamond burst from the
       * bolt, a green ⚡ mark on the chart, and three plain sentences saying no
       * transaction was created. An investor reading the notice cannot mistake
       * it for a confirmed fill; a real fill carries a signature and a diamond
       * figure, and says "confirmed on-chain".
       *
       * ON A PHONE (founder, 2026-12-27: "Make sure their is no sample market
       * text after it's done. No preview data badges nothing. Market ready") a
       * sample ends like a real trade, as every sample there does. So the demo
       * switch must be what put it on screen: a token of a real space that
       * cannot be traded says so, and nothing is drawn as bought. */
      const onPhone = phoneLayoutNow();
      if (onPhone && !demoFurniture) {
        sayBolt(`$${token.ticker} can't be traded right now. Nothing was charged.`);
        return;
      }
      fastBuyKey.current += 1;
      setFastBuyFill({
        key: fastBuyKey.current,
        ticker: token.ticker,
        solIn: solAmount,
        simulated: true,
        // Measured at fire time against the frame — the scale cancels. Same
        // call, same anchor, as the confirmed path below.
        origin: boltBurstOrigin(),
        // USD-first: the plate prints the dollars the user sized.
        amountText: `$${String(Number(usdAmount.toFixed(2)))}`,
        // No `signature`. No `diamonds`. Deliberately absent, not falsy —
        // see the doc on FastBuyFill.
      });
      rememberBuyMarker({
        mint: token.mint,
        ticker: token.ticker,
        side: "buy",
        at: Date.now(),
        solIn: solAmount,
        simulated: true,
      });
      fireBoltDiamonds();
      // Kept to three lines at the notice's 300px / 11px: it shares the column
      // above the bolt with the burst and the celebration plate, and a longer
      // sentence grows UPWARD into them (the notice is pinned 98px off the
      // frame's bottom). Says the three things that matter, in order: it is a
      // demo token, it is a SAMPLE, nothing happened.
      sayBolt(
        onPhone
          ? `Bought $${String(Number(usdAmount.toFixed(2)))} of $${token.ticker}.`
          : `$${token.ticker} is a demo token — SAMPLE fill only. No transaction was created and nothing was charged.`
      );
      return;
    }
    // 5. ENV. `configured` is env-only (program IDs + treasury parse). It says
    //    nothing about the wallet — that is gate 7, below, and conflating the
    //    two is how "not configured" ends up shown to a logged-out user.
    if (!venue.configured) {
      sayBolt(
        phoneLayoutNow()
          ? `$${token.ticker} can't be traded right now. Nothing was charged.`
          : `Fast Buy isn't configured in this environment. Nothing was charged.`
      );
      return;
    }
    // 6. IN-FLIGHT LATCH — mandatory, keyed by mint. A ref, so it is set
    //    synchronously inside this tap; a state flag would not have committed
    //    before a fast second click read it.
    if (boltInFlight.current.has(token.mint)) {
      sayBolt(`$${token.ticker} — a buy is already in progress.`);
      return;
    }
    boltInFlight.current.add(token.mint);
    setBoltBusy(true);
    const mint = mintPk;
    void (async () => {
      // 7. WALLET — the last gate before money, and the only async one, which
      // is why it sits inside the latch rather than above it. Same as the
      // Terminal's and the DEX screener's: never fire a buy that is
      // guaranteed to throw NoWalletError. Deliberately NOT auto-buying after
      // the connect resolves — that would move real money on a tap the user
      // made before the wallet existed.
      if (!venue.ready) {
        await venue.connect();
        // RE-READ readiness before claiming anything. connect() resolving does
        // NOT mean the user completed or accepted the connection — it can
        // resolve having been dismissed. Asserting "Wallet connected" on the
        // strength of the await alone states a fact we have not established,
        // which is the same class of untruth as a fake purchase success.
        // Nothing is charged either way; only the copy differs.
        sayBolt(
          venue.ready
            ? `Wallet connected — tap the bolt again to buy $${token.ticker}.`
            : `Connect a wallet to buy $${token.ticker}. Nothing was charged.`
        );
        return;
      }
      const selling = quickBuy.mode === "sell";
      sayBolt(
        selling
          ? `Selling ~$${String(Number(usdAmount.toFixed(2)))} of $${token.ticker}…`
          : `Buying $${String(Number(usdAmount.toFixed(2)))} of $${token.ticker}…`
      );
      // ── 8. THE USER'S SETTINGS, NOT THE PLATFORM'S ──
      // The Terminal takes slippage from the active trade preset (P1 = 20%)
      // and never reads the ⚡ panel at all. The bolt is a different promise:
      // it is armed from a panel the user opened, so it trades on the numbers
      // that panel shows. Same helpers, same submit — different source of
      // truth for the parameters.
      const slippagePct = quickBuy.maxSlippagePct;
      const execution = {
        priorityFeeSol: quickBuy.priorityFeeSol,
        mevProtection: quickBuy.mevProtection,
      };
      /* ── SELL — THE SAME SOL NUMBER, THE OTHER DIRECTION ────────────────
         The user set ONE amount and it means "about this much SOL" both ways.
         On-chain, though, `sell` takes RAW TOKENS, so the number has to be
         converted — and it is converted against the live curve rather than
         guessed:

           tokensIn = quoteSellTokensForSol(market, targetLamports)

         which is the exact algebraic inverse of the quote the program itself
         uses (see marketDecode.ts). Rounded UP, so the fill lands a hair over
         the requested SOL rather than under it.

         TWO REFUSALS, both before anything is signed:
           · they hold none of the token — nothing to sell, and the founder
             asked for that to be said plainly rather than failing at the
             wallet;
           · they hold some, but less than the trade needs — we sell what they
             HAVE instead of submitting a transaction guaranteed to fail. That
             is the honest reading of "sell about this much": the whole
             position is the most it can mean. */
      if (selling) {
        if (token.phase === "presale") {
          // A presale CONTRIBUTION is escrowed until graduation — there is
          // nothing sellable yet, and the claim (sigma.claimPresale) only
          // exists after the market finalizes. Refuse plainly before anything
          // is signed rather than letting the quote fail cryptically.
          sayBolt(
            `$${token.ticker} is a presale — contributions can't be sold before graduation.`
          );
          setBoltArmKey(null);
          return null;
        }
        // The ATA the sell instruction will actually spend from, read off
        // the wallet that is going to sign — not off any cached UI figure.
        const held = await readTokenBalanceRaw(
          getSolanaConnection(),
          mint,
          readWindowSigner()?.address ?? null
        );
        if (held <= 0n) {
          sayBolt(`You hold 0 of $${token.ticker}.`);
          setBoltArmKey(null);
          return;
        }
        const target = BigInt(Math.round(solAmount * LAMPORTS_PER_SOL));
        let tokensIn = await quoteSellTokensForTargetSol(
          { fetchMarket: sigma.fetchMarket, fetchPoolState: dex.fetchPoolState },
          mint,
          target,
          isAmm
        );
        if (tokensIn <= 0n) {
          sayBolt(
            `Can't size that sell of $${token.ticker} right now.`
          );
          setBoltArmKey(null);
          return;
        }
        if (tokensIn > held) tokensIn = held;

        const sellRes = isAmm
          ? await dex.swap(mint, tokensIn, false, { slippagePct, execution })
          : await (async () => {
              const quote = await sigma.quoteSell(mint, tokensIn);
              const minSolOut = applySlippage(quote, slippagePct);
              // Same fail-closed rule the buy leg carries: a min-out of 0 is
              // an UNPROTECTED sell that accepts any fill at all.
              if (minSolOut <= 0n) {
                throw new TxError({
                  message:
                    "amount too small — the quote rounds below the protectable minimum at this slippage.",
                  code: "AMOUNT_TOO_SMALL",
                });
              }
              return sigma.sell(mint, tokensIn, { minSolOut, execution });
            })();

        /* ⚠️ THE SELL LEG RECORDED NOTHING UNTIL NOW, which is why the chart
           has only ever shown buys — the founder's red bolt had no data source
           at all. Written on the SAME terms as the buy leg: after an awaited,
           confirmed swap/sell, carrying only what we actually know. `solIn` is
           the SOL the sell was sized to return, not a settled amount. */
        rememberBuyMarker({
          mint: token.mint,
          ticker: token.ticker,
          side: "sell",
          at: Date.now(),
          solIn: solAmount,
          ...(sellRes?.signature ? { signature: sellRes.signature } : {}),
        });
        sayBolt(`Sold $${token.ticker}.`);
        setBoltArmKey(null);
        return sellRes;
      }

      const res = isAmm
        ? await dex.swap(
            mint,
            BigInt(Math.round(solAmount * LAMPORTS_PER_SOL)),
            true,
            { slippagePct, execution }
          )
        : token.phase === "presale"
          ? /* ── PRESALE CONTRIBUTION (founder 2026-08-17: "presales should be
               purchasable directly from the DEX drawer and live room… we use
               an escrow wallet, so it is on-chain and trackable").

               THE LAUNCHPAD'S OWN PATH, VERBATIM — LaunchActionPanel has
               always contributed to presales through the SAME sigma.buy call,
               deliberately WITHOUT minTokensOut: contributions are
               fixed-price and the program ignores min_tokens_out, so quoting
               first (the live-curve guard below) would throw on a market that
               is not trading yet. The escrow semantics live in the program;
               tokens are claimed after graduation via sigma.claimPresale. */
            await sigma.buy(mint, solAmount, { execution })
          : await (async () => {
            const quote = await sigma.quoteBuy(mint, solAmount);
            const minTokensOut = applySlippage(quote, slippagePct);
            // FAIL CLOSED — the guard the AMM path already has and the curve
            // path does not (useSigmaDex throws AMOUNT_TOO_SMALL here). A
            // min-out of 0 satisfies the program's `out >= min_tokens_out`
            // check trivially, i.e. it is an UNPROTECTED buy that will accept
            // any fill at all. `useSigma.buy` would take it (`?? 0n`), so the
            // refusal has to happen here, before anything is signed.
            if (minTokensOut <= 0n) {
              throw new TxError({
                message:
                  "amount too small — the quote rounds below the protectable minimum at this slippage.",
                code: "AMOUNT_TOO_SMALL",
              });
            }
            return sigma.buy(mint, solAmount, { minTokensOut, execution });
          })();
      // Past this line the transaction is CONFIRMED and we hold its
      // signature — the only point at which the room may celebrate.
      fastBuyKey.current += 1;
      setFastBuyFill({
        key: fastBuyKey.current,
        ticker: token.ticker,
        solIn: solAmount,
        signature: res.signature,
        // USD-first: the plate prints the dollars the user sized.
        amountText: `$${String(Number(usdAmount.toFixed(2)))}`,
        // THE APP'S SHIPPED RULE, priced by the REAL oracle — or null, and
        // then no figure prints at all. See buyDiamondsFor().
        diamonds: buyDiamondsFor(solAmount),
        // Measured HERE, at the moment of the confirmed fill, so the burst
        // erupts from wherever the bolt actually is on this surface right now.
        origin: boltBurstOrigin(),
      });
      // Recorded AGAINST THE MINT, so the mark belongs to the token that was
      // bought rather than to whatever the room is pointing at later.
      rememberBuyMarker({
        mint: token.mint,
        ticker: token.ticker,
        side: "buy",
        at: Date.now(),
        solIn: solAmount,
        signature: res.signature,
      });
      fireBoltDiamonds();
      sayBolt(
        `Buy confirmed — $${String(Number(usdAmount.toFixed(2)))} of $${token.ticker} (${res.signature.slice(0, 8)}…).`
      );
    })()
      .catch((err) => {
        console.error("[Live Room] Bolt fast buy failed:", err);
        // Same error branching the Terminal's Fast Buy surfaces.
        sayBolt(
          err instanceof NoWalletError
            ? "Buy failed — wallet not ready. Reconnect and try again."
            : err instanceof TxError
              ? `Buy failed — ${err.code}: ${err.message}`
              : err instanceof Error && err.message
                ? `Buy failed — ${err.message}`
                : "Buy failed — the trade did not go through."
        );
      })
      .finally(() => {
        boltInFlight.current.delete(token.mint);
        setBoltBusy(false);
      });
  };

  // "Create Clip" flow: the Video/Screen mode is picked inside the Plus popover
  // → record (~2 min, bottom-right bubble) → review in the real editor.
  const [clipPhase, setClipPhase] = useState<"idle" | "recording" | "review">(
    "idle"
  );
  const [clipMode, setClipMode] = useState<ClipMode>("video");
  const [clipElapsed, setClipElapsed] = useState(0);
  // Floating emoji reactions (Plus menu → emoji picker) that rise over the
  // speaker PFPs and fade. The parent owns the queue + cleanup.
  const [floatingEmojis, setFloatingEmojis] = useState<FloatingReaction[]>([]);
  // 3-state emoji mode: off (gray) + spam (green) both pop the emoji OVER the
  // viewer's PFP (spam just keeps the picker open); float (blue) flutters
  // emojis up off the profiles.
  const [spamMode, setSpamMode] = useState<SpamMode>("off");
  // The emoji currently popping over the viewer's OWN tile (off/spam modes) —
  // a temporary tile reaction that fades after a beat, like the old room. The
  // `key` is a per-click nonce so spamming the SAME emoji re-fires the pop.
  const [selfReaction, setSelfReaction] = useState<{
    emoji: string;
    key: number;
  } | null>(null);
  const selfReactionTimer = useRef<number | null>(null);
  const selfReactionNonce = useRef(0);
  // Room heart counter (top bar) — hearts sent via the emoji picker's heart.
  // Demo seed only; a real room hydrates from GET /api/streams/[id]/hearts.
  const [heartTotal, setHeartTotal] = useState(demoFurniture ? 9200 : 0);
  // Hearts sent this session toward the next diamond (every 25 → a diamond for
  // the sender AND the host). Ref so rapid taps don't race a state update.
  const heartsAccruedRef = useRef(0);
  // Bumped whenever 25 hearts award a diamond — drives the top-bar green
  // explosion + the diamond that flutters onto the diamond counter.
  const [diamondAwardKey, setDiamondAwardKey] = useState(0);
  // `moderationLive` / `demoFurniture` are declared at the top of the
  // component (IS THIS A REAL SPACE, OR DEMO FURNITURE?) — above the request
  // AND stage state, because both SEEDS depend on them.
  // Pending incoming requests from listeners.
  // SEED_REQUESTS / the seeded stage below are demo furniture: invented
  // people (some gold-verified) shown as if they were really in the room.
  // ⚠️ DEMO SURFACES ONLY. This used to check DEMO_MODE alone, and beta runs
  // with DEMO_MODE on — so every REAL space opened with Ronan and Leo already
  // waiting in the host's Requests tab, and accepting one put a fixture
  // account on stage. demoFurniture is false in a real space whatever the
  // viewer's switch says; a real space fills this from the server instead
  // (see hydrateStage below).
  const [speakRequests, setSpeakRequests] = useState<SpeakRequest[]>(
    demoFurniture ? SEED_REQUESTS : []
  );
  /* ── WHO IS REALLY HERE ──────────────────────────────────────────────────
     Remote LiveKit participants, reported by RoomParticipantsBridge (mounted
     inside RoomAudioProvider below). Real spaces build their listener list
     from this; demo rooms never mount the bridge. */
  const [liveParticipants, setLiveParticipants] = useState<
    LiveParticipantRow[]
  >([]);
  // Server facts the real roster needs, written by hydrateStage: the
  // stream's creator (so they are never listed as a listener), and how many
  // StreamHost rows exist (the server's seat cap is 4 rows, creator included).
  const [serverCreatorId, setServerCreatorId] = useState<string | null>(null);
  const [serverHostCount, setServerHostCount] = useState(0);

  /* Everyone on stage (NOT the host), each with INDEPENDENT flags.
     ⚠️ THE FIXTURE SEED IS FOR DEMO SURFACES ONLY, AND THAT MATTERS NOW.
     In a REAL space this hydrates from the server (see the effect below), and
     seeding invented people first would flash two strangers into the roster
     and — far worse — offer them as Kick/Ban targets whose userIds
     ("u-junodelta") belong to nobody. Real spaces therefore start EMPTY and
     fill from the host rows. */
  const [stage, setStage] = useState<StageParticipant[]>(
    demoFurniture
      ? [
          // Seeded video-ON so the Video content mode shows a populated
          // 3-tile grid (host + Juno + Aria) out of the box.
          { host: COHOST, cohost: true, video: true, muted: false },
          { host: SPEAKER_ARIA, cohost: false, video: true, muted: false },
        ]
      : []
  );

  /* ── HYDRATE THE STAGE FROM THE SERVER'S HOST ROWS ───────────────────────
     The roster used to be fixtures in every room, which is what made the
     Kick/Ban controls undeliverable: they posted synthetic ids that matched
     no User row. This is the other half of that feature.

     GET /api/streams/[id] already returns `hosts` with a PUBLIC_USER_SELECT
     join, so there is no new endpoint here — and because that route is
     deliberately unauthenticated it returns only public columns, which is
     exactly the set a roster row renders.

     WHICH FLAGS COME FROM WHERE, because they do not all have the same
     authority:
       · muted  — SERVER. `mutedAt != null` is the durable force-mute the
                  moderation route writes. Reading it here is what makes a
                  reload show who is actually silenced instead of resetting
                  everyone to "unmuted".
       · cohost — SERVER, and always true: StreamHost IS the co-host row in
                  this schema ("up to 4 equal hosts"). There is no
                  speaker-vs-co-host column to read.
       · video  — LOCAL. A presentation choice with no server counterpart, so
                  a prior value is preserved across refetches rather than
                  being reset to false under someone mid-broadcast.

     The CREATOR is filtered out on purpose: they render as `currentHost`, not
     as a stage row, and the moderation route refuses to act on them anyway —
     listing them would offer a Kick button that can only ever 400. */
  /* ── REAL CHAT ───────────────────────────────────────────────────────────
     Same `moderationLive` gate as the roster and the moderation actions: a
     real stream id gets the server-backed chat (history + broadcast + POST),
     a demo room keeps the local log and its fixture cast.

     Binding this also switches liveChatStore out of demo-furniture mode, so a
     real room stops seeding a fabricated conversation and stops pushing an
     invented line every 2.4s — which is live behaviour today, because
     NEXT_PUBLIC_DEMO_MODE=1 is set on beta. */
  const roomChat = useRoomChat(roomId ?? null, {
    enabled: moderationLive,
    // Only the optimistic row's author — the SERVER decides who actually
    // wrote the message, so this can never be used to post as someone else.
    viewer: currentUser
      ? { username: currentUser.username, avatarUrl: currentUser.avatarUrl }
      : null,
  });

  /* ── ORDERED, NOT RACED ───────────────────────────────────────────────────
     Several reads can be in flight at once (an action's own follow-up, a
     broadcast, a reconnect), and whichever answered LAST used to win — so a
     slow read taken before a promotion could land after a fresh one and pull
     the new speaker back off stage, or bring an accepted request back for a
     second Accept. Each read now carries a sequence number and is applied
     only if nothing newer has been applied. An optimistic edit (Accept,
     Decline, Request to Speak, Remove) invalidates every read already in
     flight, because each of those read the database before the tap. */
  const hydrateSeq = useRef(0);
  const hydrateApplied = useRef(0);
  const invalidateHydrates = () => {
    hydrateApplied.current = ++hydrateSeq.current;
  };
  // Request ids an Accept / Decline is settling right now: never re-shown by
  // a read that raced the action.
  const settlingRequestIds = useRef(new Set<string>());
  // The listener's own Request to Speak while its POST / DELETE is in flight,
  // so a read that raced it neither drops the lit button nor relights it.
  const ownSpeakPending = useRef<"raise" | "cancel" | null>(null);
  const viewerId = viewer.userId;
  // Is THIS room instance still mounted? The room is keyed on roomId, so
  // switching from room A to room B unmounts A while one of its reads may
  // still be in flight — and the close it reaches is the controller's
  // room-agnostic close(), which would tear down B. Set true in the effect
  // body (not only at init) so StrictMode's mount → unmount → mount ends
  // alive.
  const aliveRef = useRef(true);
  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  const hydrateStage = useCallback(async () => {
    if (!moderationLive || !roomId) return;
    const seq = ++hydrateSeq.current;
    try {
      /* TWO SOURCES, ON PURPOSE.
         · /api/streams/[id]      — public, unauthenticated: who is on stage,
                                    with public profile columns only.
         · …/moderation (GET)     — host-gated: who is force-muted. `mutedAt`
                                    is deliberately NOT in the public payload
                                    (see that route's `select` note), so mute
                                    state has to come from here.
         Only the creator and stage members may read the mute list. Every
         listener runs this on every broadcast, so a listener no longer sends
         the guaranteed-403 moderation GET at all; the creator starts both at
         once. no-store throughout: a cached answer would replay the roster
         from before the change that triggered the read. */
      const readModeration = () =>
        fetch(`/api/streams/${roomId}/moderation`, {
          cache: "no-store",
        }).catch(() => null);
      const streamReq = fetch(`/api/streams/${roomId}`, { cache: "no-store" });
      const earlyMod = viewerIsRoomHost ? readModeration() : null;
      const streamRes = await streamReq;
      if (!streamRes.ok) return;
      const json = await streamRes.json();

      // ⚠️ THE PAYLOAD IS WRAPPED: { stream: { …, hosts: [] } }. Reading
      // `json.hosts` here silently yielded [] — an empty roster with no error
      // anywhere, which is exactly the failure that looks like "the feature
      // does nothing" rather than "the feature is broken".
      const stream = json?.stream ?? json;
      const rows: any[] = Array.isArray(stream?.hosts) ? stream.hosts : [];
      const creatorId: string | null = stream?.creatorId ?? null;
      // The `ended` broadcast is fire-and-forget: a listener whose socket
      // blinked at that moment would sit in a dead room. Every re-read (a
      // channel rejoin, a visible tab, a LiveKit resync) checks the row too.
      // Only while this instance is mounted: a late read from a room the
      // viewer already left must not close the one they switched to (the
      // sequence check below cannot tell rooms apart; confirmEnded has its
      // own `disposed`).
      if (stream?.status === "ENDED") {
        if (aliveRef.current && !endingRef.current) {
          flashItemToast("This space has ended.");
          (onEndedRef.current ?? onCloseRef.current)?.();
        }
        return;
      }

      const modRes = earlyMod
        ? await earlyMod
        : rows.some((h) => h?.userId === viewerId)
          ? await readModeration()
          : null;
      let mutedIds = new Set<string>();
      if (modRes && modRes.ok) {
        const mod = await modRes.json().catch(() => null);
        mutedIds = new Set(
          (mod?.mutedSpeakers ?? []).map((m: any) => m.userId)
        );
      } else if (
        modRes &&
        modRes.status === 403 &&
        rows.some((h) => h?.userId === viewerId)
      ) {
        // The moderation GET refuses a stage member ONLY when their own row
        // is force-muted (its predicate is `mutedAt == null`). That refusal
        // is the one way a muted speaker learns it: without this their own
        // row read unmuted, and their mic notice told them to reopen the
        // space — which mints the same muted grant, forever.
        mutedIds.add(viewerId);
      }

      // A newer read already painted: this one saw an older database.
      if (seq <= hydrateApplied.current) return;
      hydrateApplied.current = seq;

      setServerCreatorId(creatorId);
      setServerHostCount(rows.length);
      const creator = stream?.creator;
      setServerCreator(
        typeof creator?.username === "string" && creator.username
          ? {
              username: creator.username,
              displayName: creator.displayName ?? null,
              avatarUrl: creator.avatarUrl ?? null,
            }
          : null
      );
      setServerTitle(
        typeof stream?.title === "string" && stream.title ? stream.title : null
      );
      setServerBackgroundUrl(
        typeof stream?.backgroundUrl === "string" && stream.backgroundUrl
          ? stream.backgroundUrl
          : null
      );
      if (typeof stream?.coPilotEnabled === "boolean") {
        setCoPilotEnabled(stream.coPilotEnabled);
      }
      if (typeof stream?.coPilotContext === "string") {
        setCoPilotContext(stream.coPilotContext);
      }
      setServerCharityWallet(
        typeof stream?.charityWalletAddress === "string" &&
          stream.charityWalletAddress
          ? stream.charityWalletAddress
          : null
      );

      /* REAL REQUESTS. The same payload carries every PENDING speak request
         for a host (creator or StreamHost row) and only the viewer's OWN rows
         for anyone else — which is exactly what each side renders: the
         host's Requests tab, and a listener's lit "Request to Speak" button
         surviving a reload. Server kinds are HAND / SPEAK; both mean "let me
         speak" here. One entry per person (newest row's id first, the rest
         kept so a Cancel or Decline settles all of them), and nobody already
         on stage. */
      const onStage = new Set(rows.map((h) => h?.userId));
      const reqRows: any[] = Array.isArray(stream?.speakRequests)
        ? stream.speakRequests
        : [];
      const byUser = new Map<string, SpeakRequest>();
      const idsByUser = new Map<string, { id: string; at: number }[]>();
      for (const r of reqRows) {
        const u = r?.user;
        if (!u?.username || typeof r?.userId !== "string") continue;
        if (r.status && r.status !== "PENDING") continue;
        if (onStage.has(r.userId)) continue;
        if (typeof r.id !== "string" || settlingRequestIds.current.has(r.id))
          continue;
        const requestedAt = Date.parse(r.createdAt) || 0;
        const ids = idsByUser.get(r.userId) ?? [];
        ids.push({ id: r.id, at: requestedAt });
        idsByUser.set(r.userId, ids);
        const prior = byUser.get(r.userId);
        if (prior && prior.requestedAt >= requestedAt) continue;
        byUser.set(r.userId, {
          userId: r.userId,
          username: u.username,
          displayName: u.displayName ?? null,
          avatarUrl: u.avatarUrl ?? null,
          kind: "speak",
          requestedAt,
        });
      }
      const serverRequests: SpeakRequest[] = [...byUser.values()].map((r) => {
        const ids = (idsByUser.get(r.userId) ?? [])
          .sort((a, b) => b.at - a.at)
          .map((x) => x.id);
        return { ...r, requestId: ids[0], otherRequestIds: ids.slice(1) };
      });
      setSpeakRequests((prev) => {
        const own = ownSpeakPending.current;
        if (own === "cancel")
          return serverRequests.filter((r) => r.userId !== viewerId);
        if (own === "raise" && !serverRequests.some((r) => r.userId === viewerId)) {
          const mine = prev.find((r) => r.userId === viewerId);
          if (mine) return [...serverRequests, mine];
        }
        return serverRequests;
      });

      setStage((prev) =>
        rows
          .filter((h) => h?.user?.username && h.userId !== creatorId)
          .map((h) => {
            const prior = prev.find((p) => p.host.userId === h.userId);
            return {
              host: {
                userId: h.userId,
                username: h.user.username,
                displayName: h.user.displayName ?? null,
                avatarUrl: h.user.avatarUrl ?? null,
                isCreator: false,
                badges: prior?.host.badges,
              },
              cohost: true,
              video: prior?.video ?? false,
              muted: mutedIds.has(h.userId),
            } satisfies StageParticipant;
          })
      );
    } catch {
      // Offline / transient — keep whatever the roster already shows rather
      // than blanking a host's stage list on one failed poll.
    }
  }, [moderationLive, roomId, viewerId, viewerIsRoomHost]);

  useEffect(() => {
    void hydrateStage();
  }, [hydrateStage]);

  /* ── LIVE UPDATES FOR THE STAGE AND THE REQUESTS QUEUE ───────────────────
     The server already broadcasts every change that moves someone on or off
     stage or into the queue — host_added / host_removed on :hosts (promote,
     invite accept, removal), request_created / request_resolved on
     :requests, and the moderation verbs on :moderation. Nothing in this room
     listened, so a promotion showed up on nobody's screen until a reload and
     the promoted listener kept a raise-hand button.

     ⚠️ SIGNALS, NEVER DATA. These channels are public and forgeable (anyone
     with the bundled anon key can send on them), so an event carries nothing
     into this room: onBroadcast hands the callback no message at all, and
     each event only schedules a re-read of the authoritative GET.

     THE SCHEDULE IS BOUNDED BOTH WAYS, because a forged or merely busy
     stream of events must neither starve the room nor flood the server:
       · trailing debounce (250 ms, plus up to 500 ms of per-listener jitter
         so a full room does not refetch in the same tick) — a burst costs
         one read;
       · MAX_WAIT — a read is guaranteed within 1.5 s of the first event of a
         burst, so a steady stream can no longer reset the timer forever and
         swallow a real host_added; it also caps forged load at one read per
         1.5 s per client;
       · one read in flight at a time, plus exactly one follow-up if events
         arrived meanwhile.

     MISSED EVENTS. A broadcast is fire-and-forget: a listener whose socket
     blinked during host_added would keep a raise-hand over a live mic grant.
     So the room also re-reads when a channel (re)joins, when the tab becomes
     visible again, and on LiveKit's own stateful signals (reconnect, any
     permission change — see RoomParticipantsBridge's onResync). */
  const hydrateRef = useRef(hydrateStage);
  hydrateRef.current = hydrateStage;
  // The surface's close, read through a ref so the subscription below is not
  // torn down and re-joined whenever the opener hands down a new function.
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const onEndedRef = useRef(onEnded);
  onEndedRef.current = onEnded;
  // True while THIS viewer's own End is in flight. The end route broadcasts
  // `ended` before it answers, so the host's own room can hear it first; the
  // End path owns that moment (its "Space ended" toast and close), and the
  // listener paths below stand down instead of announcing "the host ended
  // this space" to the host.
  const endingRef = useRef(false);
  const refetchSoonRef = useRef<(() => void) | null>(null);
  const requestRefetch = useCallback(() => refetchSoonRef.current?.(), []);
  useEffect(() => {
    if (!moderationLive || !roomId) return;
    const DEBOUNCE_MS = 250;
    const MAX_WAIT_MS = 1500;
    const HOLD_MS = 8000;
    const jitterMs = viewerIsRoomHost ? 0 : Math.floor(Math.random() * 500);
    let timer: ReturnType<typeof setTimeout> | null = null;
    let burstStart = 0;
    let running = false;
    let again = false;
    let disposed = false;
    const run = async () => {
      if (running) {
        again = true;
        return;
      }
      running = true;
      let holdTimer: ReturnType<typeof setTimeout> | null = null;
      try {
        // A read that hangs (a dead cellular link, a slow access check) must
        // not hold every catch-up hostage. After HOLD_MS the guard is
        // released; if the slow read ever lands, the sequence check drops it
        // whenever a newer read has already painted.
        await Promise.race([
          hydrateRef.current(),
          new Promise<void>((resolve) => {
            holdTimer = setTimeout(resolve, HOLD_MS);
          }),
        ]);
      } finally {
        if (holdTimer !== null) clearTimeout(holdTimer);
        running = false;
        if (again && !disposed) {
          again = false;
          schedule();
        }
      }
    };
    const schedule = () => {
      if (disposed) return;
      const now = Date.now();
      if (timer === null) burstStart = now;
      else clearTimeout(timer);
      const wait = Math.max(
        0,
        Math.min(DEBOUNCE_MS + jitterMs, burstStart + MAX_WAIT_MS - now)
      );
      timer = setTimeout(() => {
        timer = null;
        void run();
      }, wait);
    };
    refetchSoonRef.current = schedule;
    /* THE SPACE ENDED. The creator's End (end/route.ts) broadcasts `ended` on
       the room's base topic; this room never listened, so everyone else sat
       in a space that was over. Same rule as the legacy room
       (AudioSpaceLayout): the topic is public and forgeable, so the event
       only triggers a read, and the room closes only when the REST route
       confirms ENDED. A failed or unreachable read is not evidence the room
       ended — it stays open. */
    const confirmEnded = async () => {
      try {
        const res = await fetch(`/api/streams/${roomId}`, { cache: "no-store" });
        if (!res.ok) return;
        const data = (await res.json()) as { stream?: { status?: string } };
        if (data?.stream?.status !== "ENDED") return;
      } catch {
        return;
      }
      if (disposed || endingRef.current) return;
      flashItemToast("The host ended this space.");
      (onEndedRef.current ?? onCloseRef.current)?.();
    };
    const offs = [
      onBroadcast(`stream:${roomId}`, ["ended"], () => void confirmEnded()),
      onBroadcast(`stream:${roomId}:hosts`, ["host_added", "host_removed"], schedule, {
        onSubscribed: schedule,
      }),
      onBroadcast(
        `stream:${roomId}:requests`,
        ["request_created", "request_resolved"],
        schedule,
        { onSubscribed: schedule }
      ),
      onBroadcast(`stream:${roomId}:moderation`, "*", schedule, {
        onSubscribed: schedule,
      }),
      // A host flipped Max Co-Pilot (PUT …/copilot broadcasts `toggled`):
      // re-read the row so the Max tile appears / disappears for everyone.
      onBroadcast(`stream:${roomId}:copilot`, ["toggled"], schedule),
    ];
    const onVisible = () => {
      if (document.visibilityState === "visible") schedule();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      disposed = true;
      if (timer !== null) clearTimeout(timer);
      if (refetchSoonRef.current === schedule) refetchSoonRef.current = null;
      for (const off of offs) off();
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [moderationLive, roomId, viewerIsRoomHost]);
  // Which participant is the room host (hand-off flips this). A joined
  // embedded room seeds the REAL host from the opener's meta — the viewer is
  // the host only in their own room (key={roomId} remounts per room, so the
  // initial value is always the freshly-opened room's host).
  const [currentHostId, setCurrentHostId] = useState(
    roomHost ? roomHost.userId : viewer.userId
  );
  // Host Info modal (with the hand-off flow).
  const [hostInfoOpen, setHostInfoOpen] = useState(false);
  // Max AI chat modal — opened by tapping the Max co-host avatar (anyone can
  // chat with Max). Only shown when Max is enabled as a co-host.
  const [maxChatOpen, setMaxChatOpen] = useState(false);
  // Demo host profile figures surfaced in the Host Info modal (diamond PTS
  // total + receive wallets). Local so Fast Refresh always re-evaluates it.
  // These addresses are INVENTED. Rendering them with copy buttons in a
  // real room invites an audience member to send SOL to a wallet nobody
  // controls, so outside a demo room there is no address to copy — the Host
  // Info modal falls back to "not shared" (see the modal's null handling).
  const HOST_INFO_DEMO = demoFurniture
    ? {
        points: 128_400,
        walletAddress: "8sX2kQ9mVnQ4rT7pZ1cLbW3hJ6yD5fA2gN0uE8sHkRq",
        charityWalletAddress: "So1anaG1veF0rGoodC4useV4u1tPubKey11111111111",
      }
    : {
        // No points read behind a real host: the modal hides the PTS pill
        // (never a hardcoded "0 PTS").
        points: undefined as number | undefined,
        walletAddress: null as string | null,
        charityWalletAddress: null as string | null,
      };
  // The host's camera for the solo VideoPanel (shown when nobody else is on
  // video) reads the SAME source of truth as their grid tile — cameraOnIds —
  // so toggling it in either view stays in sync across the solo↔grid switch.
  // (Derived below, once currentHost + cameraOnIds are in scope.)
  // The host's active branded overlay (a Preset picked from ⋯ → Overlays), or
  // null. Rendered as a full-panel image over the video by ContentSlot.
  const [activeOverlayUrl, setActiveOverlayUrl] = useState<string | null>(null);
  // Keep the active overlay valid — if its Preset gets deleted (e.g. in another
  // tab via the create-space form), fall back to "No overlay" so we never leave
  // a dangling image over the video or an orphaned menu selection.
  const { overlays: savedOverlays } = useCustomOverlays();
  useEffect(() => {
    if (
      activeOverlayUrl &&
      !savedOverlays.some((o) => o.url === activeOverlayUrl)
    ) {
      setActiveOverlayUrl(null);
    }
  }, [savedOverlays, activeOverlayUrl]);
  // ── Advertisements (host video/image ads played on the video board) ──
  // `activeAd` is the ad playing now (ContentSlot swaps it in over the feed,
  // then clears on end); the green top-bar dot shows whenever any ad is
  // enabled.
  //
  // The room used to seed LOCAL demo ads in every room, so a host's uploaded
  // spots never made it out of the create-space form and a demo trailer
  // played in their place. It now reads the same useLiveAds store the form
  // writes to — including the creator's skippable / skip-delay policy.
  //
  // That store is per-BROWSER (localStorage), so it is authoritative only
  // when this viewer IS the host; an audience member's own saved ads must
  // never leak into someone else's room. Ads shown to the audience need a
  // server-side StreamAd table, which the store's header already anticipates.
  const liveAds = useLiveAds();
  const [previewAds, setPreviewAds] = useState<LiveAd[]>(SEED_ADS);
  const usesAdStore = embedded && Boolean(roomId);
  const ads: LiveAd[] = usesAdStore
    ? viewerIsRoomHost
      ? liveAds.ads
      : []
    : previewAds;
  // Ad playback QUEUE — plays one or more ads back-to-back. `activeAd` is the
  // front of the queue; advanceAd() steps to the next and clears at the end.
  const [adPlayback, setAdPlayback] = useState<{
    queue: LiveAd[];
    index: number;
  }>({ queue: [], index: 0 });
  const activeAd = adPlayback.queue[adPlayback.index] ?? null;
  const adQueuePosition =
    adPlayback.queue.length > 0
      ? { index: adPlayback.index, total: adPlayback.queue.length }
      : null;
  const playAds = (list: LiveAd[]) =>
    setAdPlayback({ queue: list, index: 0 });
  const advanceAd = () =>
    setAdPlayback((p) => {
      const next = p.index + 1;
      if (next >= p.queue.length) return { queue: [], index: 0 };
      return { queue: p.queue, index: next };
    });
  // Creator skip policy — the host's own choice from the create-space form;
  // the standalone preview has no saved config, so it keeps the default.
  const adConfig = usesAdStore ? liveAds.adConfig : DEFAULT_AD_CONFIG;
  const [adManagerOpen, setAdManagerOpen] = useState(false);
  const enabledAds = ads.filter((a) => a.enabled);
  const setAdEnabled = (id: string, enabled: boolean) => {
    if (usesAdStore) liveAds.setEnabled(id, enabled);
    else
      setPreviewAds((prev) =>
        prev.map((a) => (a.id === id ? { ...a, enabled } : a))
      );
  };
  const removeAd = (id: string) => {
    if (usesAdStore) liveAds.remove(id);
    else setPreviewAds((prev) => prev.filter((a) => a.id !== id));
  };
  // Preview-only: restore a demo ad from the manager's empty state. A real
  // host's ad list must never gain a stub reel, so this is not offered there
  // (AdManagerModal hides the button when the handler is absent).
  const addSampleAd = usesAdStore
    ? undefined
    : () =>
        setPreviewAds((prev) => [
          ...prev,
          {
            id: `ad-${Date.now().toString(36)}`,
            name: "Sample advertisement",
            url: CLIP_STUB_URL,
            kind: "video",
            enabled: true,
          },
        ]);
  // Preview-only: which video-grid tile is currently "talking". A small rotator
  // (below) cycles this among the on-camera tiles so the X-style name bubbles
  // demo their speak→show / idle→fade behavior. The real room feeds
  // StageTile.speaking instead of this simulation.
  //
  // Deliberately NOT useState: this component's render output is the whole
  // room, with no memo boundary between it and the leaves, so a 2.8s tick used
  // to re-render ~14k lines to move one name bubble. It lives in
  // speakingVideoStore and is read by the ONE leaf that needs it
  // (VideoStageTile), so a tick now re-renders only the video tiles.
  // Per-tile camera on/off in the video grid — the set of userIds whose camera
  // is ON. Empty by default, so every tile STARTS OFF (profile picture shown,
  // slash icon). Only the LOCAL user gets a toggle (see videoGridParticipants),
  // so a host can never flip someone else's camera. The real room would
  // publish/unpublish the LiveKit camera track instead.
  const [cameraOnIds, setCameraOnIds] = useState<Set<string>>(new Set());
  const toggleTileCamera = (userId: string) =>
    setCameraOnIds((prev) => {
      const next = new Set(prev);
      if (next.has(userId)) next.delete(userId);
      else next.add(userId);
      return next;
    });
  // Audience quick-invite: the tapped listener → Invite to Speak / Co-Host.
  const [inviteTarget, setInviteTarget] = useState<MobileHost | null>(null);

  // ⚠️ NO ACTION-BAR LIFT (founder 2026-08-10). A previous build measured the
  // slack under the last avatar row and raised the bar into it — that was a
  // workaround for the era when the room was NOT scaled and the bar fell
  // below the fold. With one uniform scale on the whole composition the bar
  // belongs where it was authored: at the BOTTOM of the 520×910 frame. The
  // lift left ~110px of dead space beneath the nav (the "giant empty
  // footer") because the frame still ran to 910. Do not reintroduce it.
  const frameRef = useRef<HTMLDivElement | null>(null);
  const isHost = role === "host";

  // ── Derived stage / host model ────────────────────────────────────────
  // Look up any known participant by id — covers all mock users (+ the real
  // host of a joined embedded room) so a handed-off host (removed from
  // `stage`) is still resolvable.
  // A REAL space resolves only real people: the viewer, the room's host and
  // whoever the server has on stage. The fixture cast exists only in demo
  // rooms — in a real one, a fixture id here would be a Kick/Ban/hand-off
  // target that belongs to nobody.
  const participantsById = new Map<string, MobileHost>(
    [
      viewer,
      ...(roomHost ? [roomHost] : []),
      ...(moderationLive
        ? stage.map((p) => p.host)
        : [COHOST, SPEAKER_ARIA, ...LISTENERS]),
    ].map((p) => [p.userId, p])
  );
  // Current room host (display) — isCreator:true so the grid renders "Host".
  const currentHost: MobileHost = {
    ...(participantsById.get(currentHostId) ?? roomHost ?? viewer),
    isCreator: true,
  };
  // The viewer is the acting host until they hand off → gates hand-off + End.
  const isCurrentHost = currentHostId === viewer.userId;
  const isCreator = isHost && isCurrentHost;
  // Who the viewer IS in the room: embedded rooms always use the signed-in
  // viewer's identity (host or listener); the standalone preview keeps its
  // Ash-as-audience demo convention for the Audience toggle.
  const currentUserId =
    embedded || isHost ? viewer.userId : LISTENER_ASH.userId;

  // Host Info's Follow. A REAL space follows the host's real @handle (the
  // opener's, else the server's creator — never the display-name or "host"
  // fallbacks) through the follow API, read from the server on every open.
  // Demo furniture flips locally and sends nothing. Anything else, or the
  // viewer themself, gets no Follow at all (the modal renders none without
  // a handler).
  const realHostHandle = moderationLive
    ? roomMeta?.hostUsername ?? serverCreator?.username ?? null
    : null;
  const hostFollow = useHostFollow({
    handle: moderationLive
      ? realHostHandle &&
        realHostHandle.toLowerCase() !== currentUser?.username?.toLowerCase()
        ? realHostHandle
        : null
      : demoFurniture && currentHost.username !== viewer.username
        ? currentHost.username
        : null,
    // The acting host never sees Follow, so never reads it either.
    active: hostInfoOpen && !(isHost && isCurrentHost),
    demo: demoFurniture,
  });

  // Co-hosts = hand-off targets.
  const coHosts: MobileHost[] = stage
    .filter((p) => p.cohost)
    .map((p) => p.host);

  // Counts (everyone on stage is at least a Speaker).
  const speakerCount = stage.length;
  const cohostCount = stage.filter((p) => p.cohost).length;
  const videoCount = stage.filter((p) => p.video).length;

  // Grid = host + stage + audience (mock listeners not on stage / not host).
  // In an embedded joined room the signed-in viewer appears in the audience
  // (they joined as a listener) — that's also what anchors their self-reaction
  // pops + the lit "Request to Speak" state to a real tile.
  const stageIds = new Set(stage.map((p) => p.host.userId));
  /* ── THE LISTENER LIST ──────────────────────────────────────────────────
     REAL SPACE: everyone LiveKit says is connected (RoomParticipantsBridge),
     minus the host and the stage, plus the viewer's own tile when they are a
     listener. This is what was missing: the list used to be the viewer plus
     three fixtures, so the host never saw a real joiner and had nobody real
     to invite.
     DEMO ROOM / STANDALONE PREVIEW: unchanged — the viewer's self-branch,
     padded with the fixture listeners when demoFurniture. */
  // Memoized: the real list is rebuilt only when its inputs change, so the
  // room's other re-renders (hearts, timers) hand the grid the SAME tiles and
  // its memoized tiles skip. `viewer` is a fresh object every render, so its
  // content stands in for it in the deps.
  const stageKey = stage.map((p) => p.host.userId).join("|");
  const viewerTileKey = [
    viewer.userId,
    viewer.username,
    viewer.displayName ?? "",
    viewer.avatarUrl ?? "",
    viewer.badges?.length ?? 0,
  ].join("\u0000");
  const roomHostName = roomHost?.username ?? null;
  const realAudience = useMemo(
    () =>
      moderationLive
        ? deriveLiveAudience({
            live: liveParticipants,
            creatorId: serverCreatorId,
            roomHostUsername: roomHostName,
            stageIds: new Set(stageKey ? stageKey.split("|") : []),
            viewer,
            isHost,
            currentHostId,
          })
        : null,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      moderationLive,
      liveParticipants,
      serverCreatorId,
      roomHostName,
      stageKey,
      viewerTileKey,
      isHost,
      currentHostId,
    ]
  );
  const audience: MobileHost[] = realAudience
    ? realAudience
    : [
        ...(embedded &&
        !isHost &&
        viewer.userId !== currentHostId &&
        !stageIds.has(viewer.userId)
          ? [{ ...viewer, isCreator: false }]
          : []),
        // LISTENERS are three fixture accounts (Ash / Ronan / Leo). Padding a
        // real room's audience with people who aren't there overstates the
        // room and makes the listener count a lie — demo seam only.
        ...(demoFurniture
          ? LISTENERS.filter(
              (l) => !stageIds.has(l.userId) && l.userId !== currentHostId
            )
          : []),
      ];
  // A listener the host promoted is on stage now: their action bar must
  // offer a real mic instead of the raise-hand. UI ROLE IS NOT CHANGED — the
  // Requests tab, End and the broadcast menu stay with the creator, and the
  // server's publish grant (RoomMicBridge reads it live) is still the gate.
  const viewerOnStage = moderationLive && stageIds.has(viewer.userId);
  // The mic button follows the SERVER's stage rows, but the publish right
  // comes from LiveKit — and the live push can miss (a failed or
  // unconfigured projection, a token minted before the promotion). Then the
  // generic "you're a listener, a host has to bring you up" would be false:
  // they ARE up, and the fix is theirs, not the host's.
  const myStageRow = viewerOnStage
    ? stage.find((p) => p.host.userId === viewer.userId)
    : undefined;
  const shownMicNotice =
    micNotice === MIC_COPY.notPermitted && myStageRow
      ? myStageRow.muted
        ? MIC_COPY.onStageMuted
        : MIC_COPY.onStageNoGrant
      : micNotice;
  // Tapping a tile. Stable identity (the logic lives in a ref) so the grid's
  // memoized tiles are not invalidated by a new closure every render.
  // Inviting to stage is a host/co-host action — never available to a plain
  // listener, and never targeting yourself. Tapping an AUDIENCE member opens
  // the quick-invite sheet (X-Spaces style); on-stage tiles and your own tile
  // do nothing here.
  const tapUserRef = useRef<(h: MobileHost) => void>(() => {});
  tapUserRef.current = (h: MobileHost) => {
    if (!isHost) return;
    if (h.userId === currentUserId) return;
    if (audience.some((a) => a.userId === h.userId)) setInviteTarget(h);
  };
  const onTapUser = useCallback(
    (h: MobileHost) => tapUserRef.current(h),
    []
  );
  const hosts: MobileHost[] = [
    currentHost,
    ...stage.map((p) => ({ ...p.host, isCreator: false })),
    ...audience,
  ];
  const speakerIds = new Set<string>([
    currentHost.userId,
    ...stage.map((p) => p.host.userId),
  ]);
  const hostMic = new Map<string, boolean>([
    // The acting host's tile mirrors the viewer's real mic when that host
    // IS the viewer; other hosts stay unmuted (no remote mic state yet).
    [currentHost.username, currentHost.userId === currentUserId ? micOn : true],
    ...stage.map(
      (p) =>
        [
          p.host.username,
          // The viewer's OWN stage tile shows their real mic; other speakers
          // show unmuted unless force-muted (no remote mic state yet).
          p.host.userId === currentUserId ? !p.muted && micOn : !p.muted,
        ] as [string, boolean]
    ),
  ]);
  // Raised-hand (✋) + pending-dot indicators track the live requests.
  const raisedHandUserIds = new Set(
    speakRequests.filter((r) => r.kind === "speak").map((r) => r.userId)
  );
  const pendingRequestUserIds = new Set(
    speakRequests.filter((r) => r.kind === "video").map((r) => r.userId)
  );

  // Video grid: host first, then everyone with video on (their role), capped at
  // 4 (1/2/3/4 layout). Empty → Video mode keeps its placeholder.
  const onVideo = stage.filter((p) => p.video);
  const hostCameraOn = cameraOnIds.has(currentHost.userId);
  // Show the host tile whenever the HOST's own camera is on (even with no video
  // guests) so the solo host appears — in Video mode AND every Streamer Mode
  // (which have no separate host fallback). Otherwise only when a guest is on
  // camera; empty → Video mode's VideoPanel placeholder / Streamer "Facecam".
  const showHostTile = hostCameraOn || onVideo.length > 0;
  // Stable ordered id list of the on-camera tiles (host first) — drives the
  // speaking rotator's dep and the per-tile `speaking` flag below.
  const videoTileIds = showHostTile
    ? [currentHost.userId, ...onVideo.map((p) => p.host.userId)].slice(0, 4)
    : [];
  const videoTileKey = videoTileIds.join("|");
  const videoGridParticipants: VideoParticipant[] = showHostTile
    ? [
        // `speaking` is deliberately omitted — each tile subscribes to
        // speakingVideoStore itself, so the rotator's 2.8s tick no longer
        // rebuilds this array (and the whole room with it).
        {
          host: currentHost,
          cameraOn: cameraOnIds.has(currentHost.userId),
          // Toggle ONLY on the local user's own tile.
          onToggleCamera:
            currentHost.userId === currentUserId
              ? () => toggleTileCamera(currentHost.userId)
              : undefined,
        },
        ...onVideo.map((p) => ({
          host: p.host,
          role: (p.cohost ? "cohost" : "speaker") as "cohost" | "speaker",
          cameraOn: cameraOnIds.has(p.host.userId),
          onToggleCamera:
            p.host.userId === currentUserId
              ? () => toggleTileCamera(p.host.userId)
              : undefined,
        })),
      ].slice(0, 4)
    : [];

  // LiveKit identity → the userId the stage tiles are keyed by. The token
  // route mints `identity: user.username` (token/route.ts), and every tile in
  // this room is keyed by `userId`, so real speech can only be attributed
  // through this map. Covers the viewer, the room's real host (whose synthetic
  // `room-host:<handle>` id is what the tile actually uses) and anyone on
  // stage. Built fresh each render and read only through a ref inside the
  // bridge, so it never churns the subscription.
  const speakingIdentityMap: Record<string, string> = {};
  if (viewer.username) speakingIdentityMap[viewer.username] = viewer.userId;
  if (currentHost.username)
    speakingIdentityMap[currentHost.username] = currentHost.userId;
  for (const p of stage) {
    if (p.host.username) speakingIdentityMap[p.host.username] = p.host.userId;
  }

  // Active-speaker signal.
  //
  // When a REAL session is expected (`connection.expected`), RoomSpeakingBridge
  // owns the store and drives it from RoomEvent.ActiveSpeakersChanged — so this
  // rotator must stand down completely, including its initial write, or the two
  // would fight over the same key. Silence then reads as silence, which is the
  // honest answer: an expected-but-unconnected room shows the audio notice, not
  // invented conversation.
  //
  // Otherwise (the standalone design preview, and demo-id fixture rooms —
  // neither of which has a Stream row to connect to) the
  // preview rotator runs exactly as before: cycle the "talking" tile every 2.8s
  // so each non-active tile sits silent long enough (>4s) to fade its bubbles
  // out, then snaps them back on its turn. Re-arms only when the on-camera set
  // changes.
  const realSpeakingExpected = connection.expected;
  useEffect(() => {
    if (realSpeakingExpected) return;
    const ids = videoTileKey ? videoTileKey.split("|") : [];
    if (ids.length === 0) {
      setSpeakingVideoId(null);
      return;
    }
    let i = 0;
    setSpeakingVideoId(ids[0]);
    // Only RUN the rotator when the room is visible AND the video grid is
    // actually on screen. It setState's the top-level component every 2.8s, so
    // running it while parked (minimized) or while a non-video mode (chart /
    // screen share / Sigma) is showing would re-render the whole ~1400-line
    // tree for no visible benefit.
    const showsVideoGrid =
      contentMode === "video" ||
      contentMode === "videochart" ||
      contentMode === "streamer" ||
      contentMode === "streamer2" ||
      contentMode === "streamer3" ||
      contentMode === "streamer4" ||
      // Camera + Screen Share and Four Mid-Shot Grid draw the SAME
      // <VideoStageGrid/> tiles (via FacecamArea), so they need the rotator
      // too — without them the tiles' @handle bubbles faded after 4s and never
      // came back in those two modes.
      contentMode === "camshare" ||
      contentMode === "camsharefull" ||
      contentMode === "camsharedual" ||
      contentMode === "quadcam";
    if (paused || !showsVideoGrid) return;
    const iv = setInterval(() => {
      i = (i + 1) % ids.length;
      setSpeakingVideoId(ids[i]);
    }, 2800);
    return () => clearInterval(iv);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [videoTileKey, paused, contentMode, realSpeakingExpected]);

  // ── Requests-tab actions ──────────────────────────────────────────────
  // Local removal only. Real rooms reconcile from the server right after.
  const dropRequest = (userId: string) =>
    setSpeakRequests((prev) => prev.filter((r) => r.userId !== userId));
  const allRequestIds = (r: SpeakRequest | undefined): string[] =>
    r?.requestId ? [r.requestId, ...(r.otherRequestIds ?? [])] : [];
  // The host's Decline. In a real space every open row of theirs is
  // DISMISSED on the server too, or it would reappear on the next refetch.
  const declineRequest = (userId: string) => {
    const req = speakRequests.find((r) => r.userId === userId);
    dropRequest(userId);
    const ids = allRequestIds(req);
    if (!moderationLive || !roomId || ids.length === 0) return;
    invalidateHydrates();
    for (const id of ids) settlingRequestIds.current.add(id);
    void Promise.all(
      ids.map((id) =>
        fetch(`/api/streams/${roomId}/requests/${id}`, { method: "DELETE" })
          .then(async (res) => {
            if (res.ok || res.status === 404) return true;
            const json = await res.json().catch(() => null);
            sayBolt(stageErrorCopy(json?.error, "Couldn't decline that request."));
            return false;
          })
          .catch(() => false)
      )
    ).finally(() => {
      for (const id of ids) settlingRequestIds.current.delete(id);
      invalidateHydrates();
      void hydrateStage();
    });
  };
  // The in-flight Request to Speak POST, resolving to the new row's id — so a
  // Cancel tapped before it answers still reaches the server.
  const speakPostRef = useRef<Promise<string | null> | null>(null);
  // Bumped on every Request to Speak tap: an older tap's follow-up must not
  // undo a newer one (raise → cancel → raise inside one round trip used to
  // let the cancel's delayed DELETE kill the re-raise).
  const speakGen = useRef(0);
  // Audience "Request to Speak" (bottom-nav mic). Toggles MY pending speak
  // request on/off — the button illuminates while it's live (myRequestPending)
  // and stays lit until a host/co-host accepts me from the Requests tab, which
  // promotes me onto the stage and drops the request. Only meaningful as an
  // audience viewer (currentUserId = a listener); no-ops for the host.
  const toggleSpeakRequest = () => {
    if (isHost) return;
    // The viewer's own identity (embedded rooms) or the Ash demo listener
    // (standalone preview's Audience toggle) — both resolve from the map.
    const me = participantsById.get(currentUserId);
    if (!me) return;
    const mine = speakRequests.find((r) => r.userId === currentUserId);
    setSpeakRequests((prev) =>
      prev.some((r) => r.userId === currentUserId)
        ? prev.filter((r) => r.userId !== currentUserId)
        : [...prev, mkReq(me, "speak", Date.now())]
    );
    /* REAL SPACE: the request has to reach the host. This used to stop at
       the local list above, so a raised hand lit the listener's own button
       and nothing else — the host's Requests tab never heard of it. The
       local edit stays as the optimistic update; the server's answer
       replaces it (and a refusal puts the button back). */
    if (!moderationLive || !roomId) return;
    invalidateHydrates();
    const gen = ++speakGen.current;
    const base = `/api/streams/${roomId}/requests`;

    if (!mine) {
      ownSpeakPending.current = "raise";
      const raise = (kind: "SPEAK" | "HAND") =>
        fetch(base, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ kind }),
        });
      const failed = (json: any) =>
        sayBolt(stageErrorCopy(json?.error, "Couldn't send your request. Try again."));
      const idOf = (json: any): string | null =>
        typeof json?.request?.id === "string" ? json.request.id : null;
      /* SPEAK FIRST, HAND WHEN SPEAK IS THE ACCESS GRANT. In a private
         (request-access) space the token route admits a listener only on a
         SPEAK row that is PROMOTED — so every listener there already holds
         one, and the route answers a second SPEAK with 409 ALREADY_APPROVED
         to protect that grant. Treating that as "nothing to raise" made the
         button light, go dark, and never reach the host, for every listener
         in every private space. A HAND row is never the grant, so the raise
         goes there instead; SPEAK stays first because for someone outside a
         private space it IS the access request. */
      const p: Promise<string | null> = raise("SPEAK")
        .then(async (res) => {
          const json = await res.json().catch(() => null);
          if (res.ok) return idOf(json);
          if (res.status === 409 && json?.error === "ALREADY_APPROVED") {
            const retry = await raise("HAND");
            const retryJson = await retry.json().catch(() => null);
            if (retry.ok) return idOf(retryJson);
            failed(retryJson);
            return null;
          }
          failed(json);
          return null;
        })
        .catch(() => {
          failed(null);
          return null;
        });
      speakPostRef.current = p;
      void p.then((id) => {
        if (speakPostRef.current === p) speakPostRef.current = null;
        if (gen === speakGen.current && ownSpeakPending.current === "raise")
          ownSpeakPending.current = null;
        // Attach the id to the optimistic row (if it is still there) so a
        // Cancel goes straight to the server instead of waiting on a read.
        // Only the LATEST tap may attach its id: an older raise's id on a newer
        // optimistic row made a following Cancel skip waiting for the newer
        // POST, which then revived the request it was cancelling.
        if (id && gen === speakGen.current)
          setSpeakRequests((prev) =>
            prev.map((r) =>
              r.userId === currentUserId && !r.requestId
                ? { ...r, requestId: id }
                : r
            )
          );
        // Any read that started before this answered may predate the commit.
        invalidateHydrates();
        void hydrateStage();
      });
      return;
    }

    // Cancel. With the POST still in flight there is no id yet: wait for it,
    // then cancel what it created — otherwise the request reached the host
    // anyway and the next read relit the listener's button.
    ownSpeakPending.current = "cancel";
    const known = allRequestIds(mine);
    const idsP: Promise<string[]> = known.length
      ? Promise.resolve(known)
      : (speakPostRef.current ?? Promise.resolve(null)).then((id) =>
          // A later tap re-raised: it revives this same row, so deleting it
          // now would cancel the listener's LAST intent.
          id && gen === speakGen.current ? [id] : []
        );
    void idsP
      .then((ids) =>
        Promise.all(
          ids.map((id) =>
            fetch(`${base}/${id}`, { method: "DELETE" }).then(async (res) => {
              if (res.ok || res.status === 404) return;
              const json = await res.json().catch(() => null);
              sayBolt(stageErrorCopy(json?.error, "Couldn't cancel your request."));
            })
          )
        )
      )
      // M4: no answer is said like a refusal. The read below then shows
      // whether the request is still standing.
      .catch(() => sayBolt("Couldn't cancel your request."))
      .finally(() => {
        if (gen === speakGen.current && ownSpeakPending.current === "cancel")
          ownSpeakPending.current = null;
        invalidateHydrates();
        void hydrateStage();
      });
  };
  // Accept → add to the stage. A "wants to join video" request is granted WITH
  // video: the request's kind used to be ignored here, so accepting a video
  // request handed out audio only and the host had to find the Video toggle in
  // Current Stage to finish the job. The video flag still respects
  // MAX_VIDEO_GUESTS (the Requests tab disables Accept at that ceiling; this is
  // the belt-and-braces check). Co-host promotion still happens in Current
  // Stage.
  // Co-Pilot toggle. In a real space this is the server's flag: PUT
  // …/copilot writes it, spawns / stops the Max bot and gates @max replies,
  // then broadcasts `toggled` to every viewer. Optimistic, reverted on a
  // refusal. Fixture rooms stay local.
  const toggleCoPilot = (next: boolean) => {
    if (!moderationLive || !roomId) {
      setCoPilotEnabled(next);
      return;
    }
    const prev = coPilotEnabled;
    setCoPilotEnabled(next);
    void fetch(`/api/streams/${roomId}/copilot`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ coPilotEnabled: next }),
    })
      .then(async (res) => {
        const json = await res.json().catch(() => null);
        if (!res.ok) {
          setCoPilotEnabled(prev);
          const code = typeof json?.error === "string" ? json.error : null;
          sayBolt(
            code === "MUTED"
              ? "You're muted by the host, so you can't switch Maxx Co-Pilot right now."
              : code === "FORBIDDEN"
                ? "Only people on stage can switch Maxx Co-Pilot."
                : code === "CREATOR_ONLY_CONTEXT"
                  ? "Only the space's creator can change Maxx's context."
                  : res.status === 403
                    ? "You can't switch Maxx Co-Pilot right now."
                    : "Couldn't switch Maxx Co-Pilot — try again."
          );
          return;
        }
        if (typeof json?.coPilotEnabled === "boolean") {
          setCoPilotEnabled(json.coPilotEnabled);
        }
      })
      .catch(() => {
        setCoPilotEnabled(prev);
        sayBolt("Couldn't switch Maxx Co-Pilot — try again.");
      });
  };
  // Edit Max AI Lore (⋯ menu, creator-only, Co-Pilot on). Same PUT the
  // legacy stream shell's MaxAILoreModal saves through: re-sends the current
  // enabled flag (no flip) with the new context. The server allows only the
  // creator to change context (403 CREATOR_ONLY_CONTEXT) and caps it at
  // 1000 chars. Optimistic, reverted on refusal.
  const saveMaxLore = async (next: string) => {
    if (!roomId) return;
    const trimmed = next.trim();
    const prev = coPilotContext;
    setCoPilotContext(trimmed);
    try {
      const res = await fetch(`/api/streams/${roomId}/copilot`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          coPilotEnabled,
          coPilotContext: trimmed || null,
        }),
      });
      if (!res.ok) {
        const json = await res.json().catch(() => null);
        setCoPilotContext(prev);
        sayBolt(
          json?.error === "CREATOR_ONLY_CONTEXT"
            ? "Only the space's creator can change Maxx's lore."
            : json?.error === "BAD_REQUEST"
              ? "Maxx's lore is too long — keep it under 1,000 characters."
              : "Couldn't save Maxx's lore — try again."
        );
      }
    } catch {
      setCoPilotContext(prev);
      sayBolt("Couldn't save Maxx's lore — try again.");
    }
  };
  const acceptRequest = (
    userId: string,
    kind: SpeakRequest["kind"] = "speak"
  ) => {
    /* REAL SPACE: promote on the server. PATCH …/requests/[reqId] writes the
       StreamHost row, settles the person's other open requests, grants
       publish on the running LiveKit room and broadcasts host_added — so the
       listener's tile moves to the stage on every screen and their mic works
       without rejoining. Nothing is added locally: the stage fills from the
       refetch, never from a guess. A second tap while the first is in flight
       is ignored rather than sent. */
    if (moderationLive && roomId) {
      const req = speakRequests.find((r) => r.userId === userId);
      const id = req?.requestId;
      if (!req || !id) {
        void hydrateStage();
        return;
      }
      if (settlingRequestIds.current.has(id)) return;
      const ids = allRequestIds(req);
      for (const x of ids) settlingRequestIds.current.add(x);
      invalidateHydrates();
      dropRequest(userId);
      void fetch(`/api/streams/${roomId}/requests/${id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "promote" }),
      })
        .then(async (res) => {
          const json = await res.json().catch(() => null);
          if (!res.ok) {
            sayBolt(stageErrorCopy(json?.error, "Couldn't bring them on stage."));
          } else if (json?.admitted) {
            // Request-access room: the first Accept lets them IN to listen
            // (no stage seat, no mic). A raise from inside is the stage ask.
            sayBolt(`@${req.username} can listen now.`);
          } else if (
            json?.live?.status === "failed" ||
            json?.live?.status === "not_configured"
          ) {
            sayBolt(
              `@${req.username} is on stage — their mic unlocks when they rejoin.`
            );
          }
        })
        .catch(() => sayBolt("Couldn't bring them on stage."))
        .finally(() => {
          for (const x of ids) settlingRequestIds.current.delete(x);
          invalidateHydrates();
          void hydrateStage();
        });
      return;
    }
    if (stage.length >= MAX_SPEAKERS) return;
    const listener = LISTENERS.find((l) => l.userId === userId);
    if (listener && !stage.some((p) => p.host.userId === userId)) {
      const withVideo = kind === "video" && videoCount < MAX_VIDEO_GUESTS;
      setStage((prev) => [
        ...prev,
        { host: listener, cohost: false, video: withVideo, muted: false },
      ]);
    }
    dropRequest(userId);
  };
  const setFlag = (
    userId: string,
    key: "cohost" | "video" | "muted",
    value: boolean
  ) =>
    setStage((prev) =>
      prev.map((p) => (p.host.userId === userId ? { ...p, [key]: value } : p))
    );
  const toggleCohost = (userId: string) => {
    const p = stage.find((x) => x.host.userId === userId);
    if (!p) return;
    if (!p.cohost && cohostCount >= MAX_COHOSTS) return;
    setFlag(userId, "cohost", !p.cohost);
  };
  const toggleVideo = (userId: string) => {
    const p = stage.find((x) => x.host.userId === userId);
    if (!p) return;
    if (!p.video && videoCount >= MAX_VIDEO_GUESTS) return;
    setFlag(userId, "video", !p.video);
    if (!p.video) {
      setContentMode("video"); // surface the grid when turning on
      setGraphicDismissed(true); // a camera is video: the graphic yields
    }
  };
  /* ── REAL MODERATION, NOT STAGE DECORATION ────────────────────────────────
     Everything below used to stop at the local `stage` array — the muted flag
     drove a mic glyph and a speaking ring and nothing else, so "Mute All
     Speakers" silenced icons while every one of those speakers stayed on air.
     These handlers now project to the server, which writes the durable row and
     applies it to the running LiveKit room.

     THE LOCAL WRITE IS KEPT AND STAYS FIRST, for two reasons: it is the
     optimistic update (the roster must not lag a network round trip), and it
     is the ONLY behaviour in demo/mock spaces, which have no stream row to
     moderate. `moderationLive` is what tells those apart — the same
     demo-id test (isDemoRoomId) the token mint and reactions persistence use. */
  // (`moderationLive` is declared at the top of the component — the host
  // chrome, the token mint and the seeds all depend on it.)

  const callModeration = useCallback(
    async (body: Record<string, unknown>) => {
      if (!moderationLive || !roomId) return null;
      try {
        const res = await fetch(`/api/streams/${roomId}/moderation`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        });
        const json = await res.json().catch(() => null);
        if (!res.ok) {
          console.warn("[liveroom/moderation]", body.action, json?.error ?? res.status);
          return null;
        }
        /* ── THE SERVER SAID OK. THAT IS NOT THE SAME AS "THEY ARE OFF AIR" ──
           `live` is the server's honest report of what actually reached
           LiveKit, and the route returns HTTP 200 even when that leg failed —
           correctly, because the durable row IS committed and will be honoured
           on their next connect. But the moderator is watching someone
           disappear from the roster, and if LiveKit refused the call that
           person is STILL BROADCASTING to the whole room right now.

           ⚠️ `live` HAS TWO SHAPES and an earlier version of this check only
           understood one. mute/unmute return the LivePermissionResult OBJECT
           ({status, mutedTracks, stillPublishing}); kick/ban return a bare
           STATUS STRING ("applied" | "not_in_room" | "failed" |
           "not_configured"). Reading `json.live.stillPublishing` on a string
           yields undefined, so every failed kick and every failed ban was
           reported to the moderator as a clean success. */
        const live = json?.live;
        const liveStatus = typeof live === "string" ? live : live?.status;
        const couldNotReachLiveKit =
          liveStatus === "failed" || liveStatus === "not_configured";
        const stillAudible =
          (typeof live === "object" && live?.stillPublishing) ||
          (json?.stillPublishing ?? 0) > 0;
        // The BULK verbs carry no `live` at all — they report per-target
        // counts instead, so their failures have to be read from `failed`.
        const bulkFailed = (json?.failed ?? 0) > 0;

        if (couldNotReachLiveKit || bulkFailed || stillAudible) {
          console.warn(
            `[liveroom/moderation] ${body.action}: live=${liveStatus} stillAudible=${!!stillAudible}`
          );
          // Told, not logged. A moderator who is not informed will assume it
          // worked — that assumption is the actual harm here.
          window.alert(
            stillAudible
              ? "Saved — but they may still be audible.\n\nThe change is recorded and will apply the moment they reconnect, but the live room did not confirm they went silent. Check whether you can still hear them."
              : "Saved — but it could not be applied to the live room.\n\nThe change is recorded and will take effect when they next reconnect. Until then they may still be connected with their current permissions."
          );
        }
        /* RECONCILE. The optimistic edit above was a guess about what the
           server would do; this replaces it with what the server actually
           did. It matters most for the cases the client cannot model: a kick
           or ban deletes the host row (so the person leaves the roster for
           real, not just locally), and a mute writes `mutedAt` (so the glyph
           survives a reload instead of resetting to unmuted). */
        void hydrateStage();
        return json;
      } catch {
        return null;
      }
    },
    [moderationLive, roomId, hydrateStage]
  );

  /* Optimistic, but NOT credulous: if the server refuses (a co-host trying a
     creator-only verb, or a LiveKit failure), the roster is put back. A mic
     glyph that says "muted" over someone the server never muted is the exact
     class of lie this whole change exists to remove. */
  const toggleMute = (userId: string) => {
    const p = stage.find((x) => x.host.userId === userId);
    if (!p) return;
    const next = !p.muted;
    setFlag(userId, "muted", next);
    void callModeration({ action: next ? "mute" : "unmute", userId }).then(
      (ok) => {
        if (!ok && moderationLive) setFlag(userId, "muted", !next);
      }
    );
  };
  // ⋯ → Mute / Unmute All Speakers.
  const setAllSpeakersMuted = (muted: boolean) => {
    const before = stage;
    setStage((prev) => prev.map((p) => ({ ...p, muted })));
    void callModeration({
      action: muted ? "muteAll" : "unmuteAll",
    }).then((ok) => {
      // `unmuteAll` is creator-only server-side, so a co-host hitting this
      // gets a 403 — and must see the stage snap back rather than a room
      // full of speakers the server still has muted.
      if (!ok && moderationLive) setStage(before);
    });
  };
  /* Demote off the stage — NOT a kick. They stay in the room as a listener,
     they just lose the mic.

     This was the FOURTH UI-only moderation control: it dropped the row from
     the local roster and nothing else, so a demoted co-host kept publishing to
     everyone for the rest of the session and came back a host on rejoin. The
     endpoint to do it properly already existed — DELETE .../hosts/[userId]
     deletes the row and then projects the revoke onto the running room — it
     simply was never called from here. */
  const removeFromStage = (userId: string) => {
    // Where they stood, in case the request never reaches the server.
    const at = stage.findIndex((p) => p.host.userId === userId);
    const removed = at >= 0 ? stage[at] : null;
    setStage((prev) => prev.filter((p) => p.host.userId !== userId));
    if (!moderationLive || !roomId) return;
    // A read already in flight saw them on stage; don't let it put them back.
    invalidateHydrates();
    void fetch(`/api/streams/${roomId}/hosts/${userId}`, {
      method: "DELETE",
    })
      .then(async (res) => {
        const json = await res.json().catch(() => null);
        if (!res.ok) {
          console.warn("[liveroom/moderation] removeFromStage", json?.error ?? res.status);
          // The demotion did NOT happen — put them back rather than leaving
          // the roster claiming a change the server rejected.
          invalidateHydrates();
          void hydrateStage();
          return;
        }
        if (json?.live?.stillPublishing) {
          window.alert(
            "Removed from stage — but they may still be audible.\n\nThe change is recorded and applies when they reconnect, but the live room did not confirm they went silent."
          );
        }
        invalidateHydrates();
        void hydrateStage();
      })
      .catch(() => {
        // M4: no answer, so nothing says the demotion happened. They go back
        // on the roster where they stood, as they do after a refusal, and the
        // roster is read again: that read is what settles it.
        if (removed) {
          setStage((prev) => {
            if (prev.some((p) => p.host.userId === userId)) return prev;
            const next = [...prev];
            next.splice(Math.min(at, next.length), 0, removed);
            return next;
          });
        }
        invalidateHydrates();
        void hydrateStage();
      });
  };

  /* KICK — eject the connection. They may rejoin; that is the documented
     difference from ban, and the confirm copy says so. */
  const kickFromRoom = (userId: string) => {
    setStage((prev) => prev.filter((p) => p.host.userId !== userId));
    void callModeration({ action: "kick", userId });
  };

  /* BAN — eject AND bar them from getting another token for this space.
     Creator-only on the server; the UI gate below mirrors that so a co-host is
     never shown a button that will 403. */
  const banFromRoom = (userId: string) => {
    setStage((prev) => prev.filter((p) => p.host.userId !== userId));
    void callModeration({ action: "ban", userId });
  };

  // Audience quick-invite (X-Spaces style): tap a listener → invite them
  // straight onto the stage as a Speaker (or Co-Host), no request needed.
  const inviteToStage = (userId: string, asCohost: boolean) => {
    /* REAL SPACE: send a real invitation. POST …/cohost-invites delivers it
       to that listener's CoHostInviteToast; when they accept, the server
       writes the StreamHost row, grants publish and broadcasts host_added,
       and the stage fills from the refetch. Speaker and Co-Host produce the
       same row — StreamHost is the only stage role the server has. */
    if (moderationLive && roomId) {
      setInviteTarget(null);
      const target = audience.find((a) => a.userId === userId);
      void fetch(`/api/streams/${roomId}/cohost-invites`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ userId }),
      })
        .then(async (res) => {
          const json = await res.json().catch(() => null);
          if (!res.ok) {
            sayBolt(stageErrorCopy(json?.error, "Couldn't send the invite."));
            return;
          }
          sayBolt(
            `Invite sent${target ? ` to @${target.username}` : ""} — they join the stage when they accept.`
          );
        })
        .catch(() => sayBolt("Couldn't send the invite."));
      return;
    }
    if (stage.length >= MAX_SPEAKERS) return;
    if (asCohost && cohostCount >= MAX_COHOSTS) return;
    const listener = LISTENERS.find((l) => l.userId === userId);
    if (listener && !stage.some((p) => p.host.userId === userId)) {
      setStage((prev) => [
        ...prev,
        { host: listener, cohost: asCohost, video: false, muted: false },
      ]);
    }
    dropRequest(userId);
    setInviteTarget(null);
  };

  // Super Chat sent → award diamonds 1:1 to the sender + creator, tick the
  // top-bar diamond counter (the viewer's side), and fire the big diamond
  // explosion. Mock: no real payment/award — the production money + grant path
  // is a separate follow-up.
  const handleSuperChatSend = (send: SuperChatSend) => {
    // No payment is taken and no diamonds are actually granted here (the money
    // + grant path is a separate follow-up), so outside a demo room this must
    // not tick the viewer's real diamond counter or fire an award animation —
    // that reads as a completed purchase that never happened.
    //
    // The composer is no longer mounted outside a demo room (see the mount
    // site below), so this guard is now belt-and-braces. It closes FIRST
    // either way: the old ordering returned before `setSuperChatOpen(false)`,
    // so a Send press left the sheet sitting open with no response of any
    // kind.
    if (!demoFurniture) {
      setSuperChatOpen(false);
      return;
    }
    setDiamondTotal((d) => d + send.diamonds);
    setSuperChatAward((prev) => ({
      key: (prev?.key ?? 0) + 1,
      diamonds: send.diamonds,
      senderUsername: viewer.username,
      creatorUsername: currentHost.username,
    }));
    setSuperChatOpen(false);
  };

  // Float one emoji up over the speaker PFPs, auto-removing after `duration`.
  const floatEmoji = (emoji: string, duration: number) => {
    const id = `e-${Date.now()}-${Math.round(performance.now())}`;
    const left = 30 + Math.random() * 40; // 30–70% spread
    setFloatingEmojis((prev) => [...prev, { id, left, emoji, duration }]);
    window.setTimeout(() => {
      setFloatingEmojis((prev) => prev.filter((e) => e.id !== id));
    }, duration);
  };

  // Pop an emoji OVER the viewer's own tile (fills the square, grows, fades) —
  // the old-room self-reaction. Re-firing resets the timer so rapid picks keep
  // the latest emoji showing.
  const showSelfReaction = (emoji: string) => {
    selfReactionNonce.current += 1;
    setSelfReaction({ emoji, key: selfReactionNonce.current });
    if (selfReactionTimer.current) {
      window.clearTimeout(selfReactionTimer.current);
    }
    selfReactionTimer.current = window.setTimeout(
      () => setSelfReaction(null),
      1500
    );
  };

  // Emoji reaction — behavior depends on the 3-state mode:
  //   • off / spam → pop the emoji OVER your PFP (spam only differs in that the
  //     picker stays open — handled in the picker)
  //   • float      → flutter the emoji UP off the profiles, fading quickly
  const onEmojiReact = (emoji: string) => {
    if (spamMode === "float") {
      floatEmoji(emoji, 1500);
    } else {
      showSelfReaction(emoji);
    }
  };

  // Cycle the mode: off → spam → float → off.
  const cycleSpamMode = () =>
    setSpamMode((prev) =>
      prev === "off" ? "spam" : prev === "spam" ? "float" : "off"
    );

  // ── Room hearts / diamonds (persisted) ────────────────────────────────
  // Hearting a space from its card writes through /api/streams/[id]/hearts
  // (LiveCardReactions); hearting INSIDE the room used to move a local
  // number only, so the same gesture had two different data outcomes. Both
  // surfaces now hit the same endpoints. Only a real room persists — the
  // standalone design preview has no stream row behind it, and neither does
  // any demo id (a hearts GET/POST for `space-x` could only 404).
  const reactionsPersist = moderationLive;

  // Seed both counters from the server so the top bar shows the room's real
  // engagement instead of an invented number.
  useEffect(() => {
    if (!reactionsPersist || !roomId) return;
    let cancelled = false;
    const seed = async (
      kind: "hearts" | "diamonds",
      set: (n: number) => void
    ) => {
      try {
        const res = await fetch(`/api/streams/${roomId}/${kind}`, {
          cache: "no-store",
        });
        if (!res.ok) return;
        const data = (await res.json()) as { total?: number };
        if (!cancelled && typeof data.total === "number") set(data.total);
      } catch {
        /* offline — the counter keeps its current value */
      }
    };
    void seed("hearts", setHeartTotal);
    void seed("diamonds", setDiamondTotal);
    return () => {
      cancelled = true;
    };
  }, [reactionsPersist, roomId]);

  // Taps are buffered into ONE POST after a short idle window (and flushed
  // immediately at the endpoint's 50-per-request cap), the same batching the
  // legacy room's heart button uses so spamming can't hammer the API.
  const heartBufferRef = useRef(0);
  const heartFlushTimer = useRef<number | null>(null);
  const postReaction = async (kind: "hearts" | "diamonds", count: number) => {
    if (!reactionsPersist || !roomId || count <= 0) return;
    try {
      const res = await fetch(`/api/streams/${roomId}/${kind}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ count: Math.min(count, 50) }),
      });
      if (!res.ok) return;
      const data = (await res.json()) as { total?: number };
      const total = data.total;
      if (typeof total !== "number") return;
      // Reconcile UP only: the server total includes everyone else's taps,
      // but taps made while this request was in flight are already counted
      // locally and would otherwise flicker backwards.
      //
      // Hearts only. The diamond counter renders `diamondTotal +
      // bonusDiamonds`, where LiveTopBar's bonus is the award animation's own
      // in-session tally — reconciling the base against a server total that
      // ALREADY contains that diamond would show it twice.
      if (kind === "hearts") {
        setHeartTotal((prev) => (total >= prev ? total : prev));
      }
    } catch {
      /* best-effort — the optimistic counter already moved */
    }
  };
  const flushHearts = () => {
    const batch = heartBufferRef.current;
    heartBufferRef.current = 0;
    if (heartFlushTimer.current) {
      window.clearTimeout(heartFlushTimer.current);
      heartFlushTimer.current = null;
    }
    void postReaction("hearts", batch);
  };
  // Flush what is still buffered when the room unmounts (or switches rooms),
  // so taps inside the last idle window aren't dropped on leave.
  useEffect(() => {
    return () => {
      if (heartFlushTimer.current) {
        window.clearTimeout(heartFlushTimer.current);
        heartFlushTimer.current = null;
      }
      const batch = heartBufferRef.current;
      heartBufferRef.current = 0;
      if (batch <= 0 || !reactionsPersist || !roomId) return;
      // keepalive: the request must outlive the unmount / page transition.
      void fetch(`/api/streams/${roomId}/hearts`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ count: Math.min(batch, 50) }),
        keepalive: true,
      }).catch(() => {
        // Best-effort flush on leave: the optimistic counter already moved.
      });
    };
  }, [reactionsPersist, roomId]);

  // Heart (emoji picker) → always bump the room heart counter + float a heart,
  // regardless of the spam mode. Every 25 hearts earns 1 diamond for the sender
  // (the viewer) AND 1 for the host (the host's matching diamond is a
  // server-side award that doesn't exist yet).
  const onHeart = () => {
    setHeartTotal((t) => t + 1);
    // The heart obeys the current mode like any other emoji: it flutters UP
    // only in Float mode, and otherwise pops OVER the viewer's profile picture.
    if (spamMode === "float") floatEmoji("❤️", 1500);
    else showSelfReaction("❤️");
    heartBufferRef.current += 1;
    if (heartBufferRef.current >= 50) {
      flushHearts();
    } else {
      if (heartFlushTimer.current) window.clearTimeout(heartFlushTimer.current);
      heartFlushTimer.current = window.setTimeout(flushHearts, 700);
    }
    heartsAccruedRef.current += 1;
    if (heartsAccruedRef.current >= 25) {
      heartsAccruedRef.current = 0;
      // Every 25 hearts → fire the top-bar green diamond explosion; one diamond
      // flutters to the counter and LiveTopBar ticks it up on landing.
      setDiamondAwardKey((k) => k + 1);
      void postReaction("diamonds", 1);
    }
  };

  // ── Create-Clip flow ──────────────────────────────────────────────────
  // The mode (Video / Screen) is chosen in the Plus popover, which calls this
  // directly to begin recording.
  const pickClipMode = (m: ClipMode) => {
    setClipMode(m);
    setClipElapsed(0);
    setClipPhase("recording");
  };
  const stopClip = () => setClipPhase("review"); // X or timer → the editor
  const closeClip = () => setClipPhase("idle");
  // Recording timer — counts up once a second; caps at CLIP_MAX_SEC (~2 min).
  useEffect(() => {
    if (clipPhase !== "recording") return;
    if (clipElapsed >= CLIP_MAX_SEC) {
      setClipPhase("review");
      return;
    }
    const t = window.setTimeout(() => setClipElapsed((s) => s + 1), 1000);
    return () => window.clearTimeout(t);
  }, [clipPhase, clipElapsed]);

  // Leave the space (offered after hand-off). Embedded rooms CLOSE the
  // controller surface (same as ⋯ → Leave Space) so leaving actually leaves;
  // the standalone preview just closes the panel so you stay on the page.
  const onLeaveSpace = () => {
    setHostInfoOpen(false);
    onClose?.();
  };
  /* ⋯ → END SPACE (the creator's item). It used to only close the surface, so
     in a real space the row stayed LIVE, the Max bot and the HLS egress kept
     running and the LiveKit room was never deleted — end/route.ts does all of
     that, and its only caller was the legacy room, which no host reaches any
     more. Now:
       · a demo room / the standalone preview has no row → just close;
       · ok → the space is over: close (everyone else gets `ended`);
       · 403 → not the creator (a co-host an opener granted host chrome):
         nothing of theirs to end, so leave;
       · 404 → no row left to end, so leave;
       · anything else (401, 5xx, offline) → STAY OPEN and say so. Closing
         would leave a LIVE row and a running room behind the host's back. */
  const endSpace = async () => {
    if (!moderationLive || !roomId || !viewerIsRoomHost) {
      onClose?.();
      return;
    }
    endingRef.current = true;
    const res = await fetch(`/api/streams/${roomId}/end`, {
      method: "POST",
    }).catch(() => null);
    // OK / 404: the space is over (404 = no row left). Say so — the room
    // just disappearing read as "End did nothing" — then close it for good:
    // no reopening it from a list that has not caught up yet.
    if (res && (res.ok || res.status === 404)) {
      flashItemToast("Space ended");
      (onEnded ?? onClose)?.();
      return;
    }
    // 403: not the creator (a co-host an opener granted host chrome) — the
    // space goes on without them; they just leave.
    if (res && res.status === 403) {
      onClose?.();
      return;
    }
    endingRef.current = false;
    sayBolt("Couldn't end the space — try again.");
  };
  // Host hand-off: the target co-host becomes host; the old host is added back
  // to the stage as a co-host. "handoff" mode leaves immediately after.
  const handOff = (targetUserId: string, mode: "transfer" | "handoff") => {
    // A REAL space has no server route that moves host authority. A local
    // transfer there dropped the new host from every list, drew the creator
    // twice, and was undone by the next refetch — so it is not offered (see
    // HostInfoModal's canHandOff) and refused here as well.
    if (moderationLive) return;
    const target = stage.find(
      (p) => p.host.userId === targetUserId && p.cohost
    );
    if (!target) return;
    const oldHost = currentHost;
    setStage((prev) => {
      let next = prev.filter((p) => p.host.userId !== targetUserId);
      if (!next.some((p) => p.host.userId === oldHost.userId)) {
        next = [
          ...next,
          {
            host: { ...oldHost, isCreator: false },
            cohost: true,
            video: false,
            muted: false,
          },
        ];
      }
      return next;
    });
    setCurrentHostId(targetUserId);
    if (mode === "handoff") onLeaveSpace();
  };

  // Host-controlled Video-lock: an audience member cannot change the
  // content mode away from what the host set. In this preview the host
  // "locks" video — so when viewing as audience, the menu pick is a
  // no-op that keeps the current mode. (Simple preview rule.)
  const handlePickContentMode = (next: ContentMode) => {
    if (!isHost && contentMode === "video") return; // host locked video
    setContentMode(next);
    setGraphicDismissed(true); // the host chose chart / video / …
  };

  // Token passed to the top bar: null when detached; graduated overlays
  // phase + an ATH price (above the current price) so the ATH bar has a
  // target to climb toward.
  // `graduated` is authoritative for the top-bar bar (bonding vs ATH) — force
  // the phase either way so toggling it OFF also works for a token that was
  // itself linked as a DEX/graduated variant.
  const activeToken = !attachedToken
    ? null
    : graduated
      ? {
          ...attachedToken,
          phase: "graduated" as const,
          // Undefined is a demo fixture, which gets a target to climb toward.
          // NULL is a real row with no ATH on record: it stays null so the bar
          // hides its readout. `??` treated the two alike and fabricated one.
          athUsd:
            attachedToken.athUsd === undefined
              ? attachedToken.priceUsd * 1.6
              : attachedToken.athUsd,
        }
      : { ...attachedToken, phase: "live" as const };
  // The room's title + listener count. Embedded rooms render the OPENED
  // space's real title/count from the controller meta (fallback copy matches
  // the controller's own title-bar fallback); the standalone preview keeps its
  // demo values.
  const roomTitle = embedded
    ? (roomMeta?.title ?? serverTitle ?? "Live Room")
    : "Sigma Live — The Social Σxchange";
  // A REAL space counts the real listener list once LiveKit is connected;
  // before that (or with no audio in this environment) it shows the count
  // the opener knew.
  const listenerCount = embedded
    ? moderationLive && connection.status === "connected"
      ? audience.length
      : (roomMeta?.listenerCount ?? 0)
    : 1284;
  // Chart identity for the Chart / Video + Chart modes follows the linked
  // token (null → no chart until a token is attached).
  const activeChart: ChartToken | null = attachedToken
    ? {
        seed: attachedToken.mint,
        up: attachedToken.change24h >= 0,
        priceUsd: attachedToken.priceUsd,
        ticker: attachedToken.ticker,
        // The metric row the chart pane now renders (founder): the attached
        // launch row's OWN figures, straight through — the pane fabricates
        // nothing and hides a cell whose field is missing.
        marketCapUsd: attachedToken.marketCapUsd,
        change24h: attachedToken.change24h,
        volumeUsd24h: attachedToken.volumeUsd24h,
        holders: attachedToken.holders,
        // Buy/Sell bubbles read the trades endpoint by mint and keep only the
        // HOST's fills. The host of a token's room is its creator, so their
        // wallet is the launch's creatorWallet, with the mock host's solWallet
        // as the demo-cohort stand-in. Null → the overlay does not fetch.
        mint: attachedToken.mint,
        hostWallet:
          attachedToken.creatorWallet ??
          attachedToken.mockHost?.solWallet ??
          null,
      }
    : null;

  return (
    // RoomDemoProvider hands this room's demoFurniture to every drawer inside
    // it (chat, decks, content slot, Max), so none of them can disagree with
    // the room about whether this is a demo room.
    // RoomAudioProvider mounts the ONE <LiveKitRoom> + <RoomAudioRenderer>
    // for this room. It renders children unwrapped until a token exists, so
    // the room chrome never blocks on the connection.
    <RoomDemoProvider value={demoFurniture}>
    <RoomAudioProvider connection={connection}>
    <div
      className={
        // `relative` is load-bearing, not cosmetic: the notice below and the
        // subscriber overlay are both absolutely positioned, and without a
        // positioned ancestor here they resolved against the FIXED surface
        // wrapper — which is how the denial strip ended up painting over
        // (and click-blocking) the dock's own Minimize and Leave buttons.
        (embedded ? "w-full h-full" : "w-full flex flex-col items-center") +
        " relative"
      }
    >
      {/* Renders nothing. Drives the speaking indicator from real LiveKit
          active-speaker events when a session exists — through the external
          store, so it can never re-render this tree. */}
      <RoomSpeakingBridge identityToUserId={speakingIdentityMap} />
      {/* Renders nothing. Reports who is really connected, so a real space's
          listener list is real people (demo rooms never mount it). */}
      {moderationLive && (
        <RoomParticipantsBridge
          onChange={setLiveParticipants}
          onResync={requestRefetch}
        />
      )}
      {/* Audio failure notice — NON-BLOCKING (founder 2026-08-09: the old
          full-width red bar sat over the room's top edge). Now a compact
          floating pill low in the frame: dismissible, auto-hides after 10s,
          and never covers the top bar or controls. Rendered on a hard failure
          AND when LiveKit simply isn't configured in this environment — a
          room that cannot possibly have sound has to SAY it cannot, rather
          than showing a full broadcast bar over silence. Suppressed when the
          subscriber gate renders (that overlay says the same thing with a
          price and a way to act on it). Copy lives in audioCopy.ts. */}
      {audioFailureNotice && (
        <div
          role="status"
          className="pointer-events-none absolute inset-x-0 bottom-28 z-50 flex justify-center px-4"
        >
          <div className="pointer-events-auto inline-flex max-w-full items-center gap-2 rounded-full border border-rose-400/30 bg-rose-950/85 py-1.5 pl-3.5 pr-1.5 text-[11px] font-semibold text-rose-100 shadow-[0_10px_30px_-10px_rgba(0,0,0,0.8)] backdrop-blur-sm">
            <span className="truncate">{audioFailureNotice}</span>
            <button
              type="button"
              onClick={() => setAudioNoticeDismissed(true)}
              aria-label="Dismiss audio notice"
              className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-rose-200/80 transition hover:bg-rose-100/10 hover:text-white"
            >
              <X size={11} />
            </button>
          </div>
        </div>
      )}
      {/* Microphone notice — why the LAST tap did not go on air. Amber, not
          rose: the room is fine, the mic isn't. Same slot as the audio pill
          and mutually exclusive with it (a room with no session says the
          bigger thing first). Self-clears after 6s. */}
      {shownMicNotice && (
        <div
          role="status"
          className="pointer-events-none absolute inset-x-0 bottom-28 z-50 flex justify-center px-4"
        >
          <div className="pointer-events-auto inline-flex max-w-full items-start gap-2 rounded-2xl border border-amber-400/30 bg-amber-950/90 py-1.5 pl-3.5 pr-1.5 text-[11px] font-semibold text-amber-100 shadow-[0_10px_30px_-10px_rgba(0,0,0,0.8)] backdrop-blur-sm">
            <span className="max-w-[300px] leading-snug">{shownMicNotice}</span>
            <button
              type="button"
              onClick={connection.dismissMicError}
              aria-label="Dismiss microphone notice"
              className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-amber-200/80 transition hover:bg-amber-100/10 hover:text-white"
            >
              <X size={11} />
            </button>
          </div>
        </div>
      )}
      {/* Subscribers-only room — the blurred lock card over the room, with
          the creator's real price and a working Subscribe CTA. On a verified
          subscribe we re-mint the token instead of reloading, so the room
          joins in place. */}
      {subscriberGate && (
        <>
          <SubscriberGateOverlay
            username={subscriberGate.username}
            priceUsd={subscriberGate.priceUsd}
            onSubscribeClick={() => setSubModalOpen(true)}
          />
          <CreatorSubscribeModal
            creator={{ username: subscriberGate.username }}
            open={subModalOpen}
            onClose={() => setSubModalOpen(false)}
            onSubscribed={() => {
              setSubModalOpen(false);
              connection.retry();
            }}
          />
        </>
      )}
      {/* Preview-only controls (plain, not app-styled). Hidden when the room is
          embedded in the app (modal / dock / bubble surfaces). */}
      {!embedded && (
        <div className="mb-4 flex items-center gap-3">
          <div className="inline-flex rounded-lg border border-neutral-700 overflow-hidden text-sm">
            <button
              type="button"
              onClick={() => setRole("host")}
              className={
                "px-4 py-1.5 font-semibold transition " +
                (role === "host"
                  ? "bg-neutral-200 text-neutral-900"
                  : "bg-neutral-900 text-neutral-400 hover:text-neutral-200")
              }
            >
              Host
            </button>
            <button
              type="button"
              onClick={() => setRole("audience")}
              className={
                "px-4 py-1.5 font-semibold transition " +
                (role === "audience"
                  ? "bg-neutral-200 text-neutral-900"
                  : "bg-neutral-900 text-neutral-400 hover:text-neutral-200")
              }
            >
              Audience
            </button>
          </div>
          {/* Token STATE preview — jump straight to each top-bar state so review
            isn't blocked. The real "Link Token" picker lives ONLY in the room's
            ⋯ menu; these three just preview: plain room / bonding curve / ATH. */}
          <div className="inline-flex rounded-lg border border-neutral-700 overflow-hidden text-sm">
            <button
              type="button"
              onClick={() => setAttachedToken(null)}
              className={
                "px-3 py-1.5 font-semibold transition " +
                (!attachedToken
                  ? "bg-neutral-200 text-neutral-900"
                  : "bg-neutral-900 text-neutral-400 hover:text-neutral-200")
              }
            >
              No Token
            </button>
            <button
              type="button"
              onClick={() => {
                setAttachedToken(BONDING_PREVIEW_TOKEN);
                setGraduated(false);
              }}
              className={
                "px-3 py-1.5 font-semibold transition border-l border-neutral-700 " +
                (attachedToken && !graduated
                  ? "bg-neutral-200 text-neutral-900"
                  : "bg-neutral-900 text-neutral-400 hover:text-neutral-200")
              }
            >
              Bonding Curve
            </button>
            <button
              type="button"
              onClick={() => {
                setAttachedToken(GRADUATED_PREVIEW_TOKEN);
                setGraduated(true);
              }}
              className={
                "px-3 py-1.5 font-semibold transition border-l border-neutral-700 " +
                (attachedToken && graduated
                  ? "bg-neutral-200 text-neutral-900"
                  : "bg-neutral-900 text-neutral-400 hover:text-neutral-200")
              }
            >
              Graduated
            </button>
          </div>
          {/* Cycle who tagged the token → the badge (Creator / Team / Community). */}
          <button
            type="button"
            onClick={() =>
              setTaggedBy((t) =>
                t === "creator"
                  ? "team"
                  : t === "team"
                    ? "community"
                    : "creator"
              )
            }
            disabled={!attachedToken}
            className={
              "px-4 py-1.5 rounded-lg border text-sm font-semibold capitalize transition border-neutral-700 bg-neutral-900 text-neutral-300 hover:text-neutral-100" +
              (!attachedToken ? " opacity-40 cursor-not-allowed" : "")
            }
          >
            Tag: {taggedBy}
          </button>
          {/* Fire an incoming Super Chat (from another viewer) → the public
            slide-in notification. Also auto-fires on a timer. */}
          <button
            type="button"
            onClick={fireIncomingSuperChat}
            className="px-4 py-1.5 rounded-lg border text-sm font-semibold transition border-green-700 bg-green-950/40 text-green-300 hover:bg-green-900/40"
          >
            Incoming SC →
          </button>
        </div>
      )}

      {/* 520px dark phone frame. Applies the containing-block trick so
          the absolute TopBar / ActionBar resolve inside it. In fullscreen the
          frame fixes to the viewport (no transformed ancestor above it), so it
          truly fills the screen; the video board (absolute inset-0 inside)
          then fills the frame and every overlay reflows with it. When embedded
          (modal / dock / bubble) the surface owns sizing, so the frame just
          fills its container (w-full h-full). */}
      <div
        // The celebration overlays are `absolute inset-0` children of THIS
        // element, so it is the box a burst origin is a percentage OF. Held so
        // boltBurstOrigin() can divide the bolt's rect by it (see above).
        ref={roomFrameRef}
        className={
          "overflow-hidden border border-ink-600 " +
          (fullscreen
            ? "fixed inset-0 z-[90] rounded-none"
            : embedded
              ? "relative w-full h-full rounded-2xl"
              : "relative w-full max-w-[520px] mx-auto rounded-3xl shadow-[0_24px_60px_rgba(0,0,0,0.7),0_0_0_1px_rgba(74,222,128,0.15)]")
        }
        style={{
          background: "#18181B",
          // In fullscreen, inset-0 (top/right/bottom/left:0) sizes the frame to
          // the viewport WITHOUT the 100vw scrollbar-gutter overflow that would
          // clip the right edge on classic (non-overlay) scrollbars.
          height: fullscreen
            ? undefined
            : embedded
              ? "100%"
              // dvh, NOT vh: on iOS Safari 92vh resolves against the LARGE
              // viewport, so at 375x812 the frame runs ~56px under the browser
              // toolbar and the LiveActionBar is below the fold, untappable.
              // dvh == vh on desktop, so >=lg is unchanged.
              : "min(880px, 92dvh)",
          transform: "translateZ(0)",
          contain: "layout style paint",
          isolation: "isolate",
        }}
      >
        {/* Chrome + content stacked in NORMAL FLOW (not absolute) so the
            whole top cluster — LIVE pill, metrics, title — sits at the top
            of the frame and rides UP together as the video grows. No magic
            padding-top offset, no gap above the LIVE pill. paddingBottom
            reserves room for the transparent (absolute) action bar. */}
        <div
          ref={frameRef}
          className="h-full flex flex-col"
          style={{ paddingBottom: 96 }}
        >
          <LiveTopBar
            title={roomTitle}
            token={activeToken}
            host={{
              username: currentHost.username,
              displayName: currentHost.displayName ?? undefined,
              avatarUrl: currentHost.avatarUrl,
              badges: currentHost.badges,
            }}
            taggedBy={taggedBy}
            floating={false}
            listenerCount={listenerCount}
            heartTotal={heartTotal}
            diamondAwardKey={diamondAwardKey}
            diamondTotal={diamondTotal}
            isHost={isHost}
            isCreator={isCreator}
            coPilotEnabled={coPilotEnabled}
            readAloudEnabled={readAloud}
            showOverlayEnabled={showOverlayEnabled}
            pendingRequestsCount={speakRequests.length}
            contentMode={contentMode}
            onPickContentMode={handlePickContentMode}
            onPickOverlay={setActiveOverlayUrl}
            activeOverlayUrl={activeOverlayUrl}
            onTapHostInfo={() => setHostInfoOpen(true)}
            toggleReadAloud={toggleReadAloud}
            toggleShowOverlay={toggleShowOverlay}
            onToggleCoPilot={toggleCoPilot}
            // Edit Max AI Lore: a real space opens the lore editor (the
            // menu item itself is creator + Co-Pilot-on gated in
            // LiveTopBar). Fixture rooms have no row to save to, so the
            // item stays hidden there.
            onOpenMaxLoreEditor={
              moderationLive && roomId ? () => setMaxLoreOpen(true) : undefined
            }
            onOpenRequests={isHost ? noop : undefined}
            muteAllSpeakers={() => setAllSpeakersMuted(true)}
            unmuteAllSpeakers={() => setAllSpeakersMuted(false)}
            endSpace={endSpace}
            // Non-creator Leave Space must CLOSE the embedded room surface
            // (same controller close() as End Space) — a bare navigation left
            // the room modal open over the /streams page underneath. The
            // standalone preview (no onClose) keeps the /streams fallback.
            onLeave={onClose}
            // Edit Title is HIDDEN until a real title editor is wired — a
            // noop item that closed the menu with no editor read as broken.
            onEditTitle={undefined}
            onRemoveToken={isCreator ? () => setAttachedToken(null) : undefined}
            drawerOpen={drawerOpen}
            onToggleDrawer={toggleDrawer}
            // The chip's title is "Trade $TICKER" — deep-link the Decks
            // drawer to the attached token's chart (the same route the
            // pinned/overlay bubbles use for in-stream buys).
            onOpenTicker={
              attachedToken
                ? () =>
                    openDeckAt({
                      kind: "token",
                      ticker: attachedToken.ticker,
                    })
                : noop
            }
            hasAd={isCreator && enabledAds.length > 0}
            onOpenAds={() => setAdManagerOpen(true)}
            onManageAds={isCreator ? () => setAdManagerOpen(true) : undefined}
            roomId={roomId}
          />

          {/* NEW switchable content panel — taller now, sitting directly
              under the title with a small cushion. Hosts a pull-down
              drawer (Super Chats / Pinned / …) over the video. */}
          <ContentSlot
            mode={contentMode}
            paused={paused}
            chart={activeChart}
            token={attachedToken}
            videoOverlayUrl={activeOverlayUrl}
            incomingSuperChat={incomingSuperChat}
            receivedSuperChats={receivedSuperChats}
            onReadSuperChat={readSuperChatNow}
            onOpenDeck={openDeckAt}
            overlaySuperChat={overlaySuperChat}
            onOverlayDone={() => setOverlaySuperChat(null)}
            activeAd={activeAd}
            onAdEnded={advanceAd}
            adOptions={{
              skippable: adConfig.skippable,
              skipAfterSec: adConfig.skipAfterSec,
              queuePosition: adQueuePosition,
            }}
            videoParticipants={videoGridParticipants}
            videoHost={{
              username: currentHost.username,
              avatarUrl: currentHost.avatarUrl,
            }}
            // The Go Live graphic, until the host switches mode or a camera
            // turns on; null falls back to the host PFP placeholder.
            backgroundUrl={
              !graphicDismissed && !cameraOnIds.has(currentHost.userId)
                ? roomBackgroundUrl
                : null
            }
            hostCameraOn={cameraOnIds.has(currentHost.userId)}
            // Toggle ONLY when the viewer IS the host — same rule as the
            // per-tile onToggleCamera above (a viewer can never flip someone
            // else's camera).
            onToggleHostCamera={
              currentHost.userId === currentUserId
                ? () => toggleTileCamera(currentHost.userId)
                : undefined
            }
            drawerOpen={drawerOpen}
            onToggleDrawer={toggleDrawer}
            fullscreen={fullscreen}
            onToggleFullscreen={() =>
              setFullscreen((v) => {
                const next = !v;
                // Entering fullscreen closes the bottom drawers so neither is
                // left stranded (invisible + unusable) behind the expanded video.
                if (next) {
                  setChatDrawerOpen(false);
                  setDecksOpen(false);
                }
                return next;
              })
            }
            fastChatOpen={fastChatOpen}
            onToggleFastChat={() => setFastChatOpen((v) => !v)}
            canToggleFastChat={isHost}
            // Pinning changes what EVERY viewer sees — a broadcast control,
            // so host/co-host only (the locked audience-gating rule).
            canPin={isHost}
            recordingOverlay={
              clipPhase === "recording" ? (
                <ClipRecBubble
                  elapsed={clipElapsed}
                  max={CLIP_MAX_SEC}
                  onStop={stopClip}
                />
              ) : undefined
            }
          />

          {/* Speaker grid + the bottom chat drawer share this region so the
              drawer slides up over the speakers, stopping just above the top
              row (the grid's pt-3 is the cushion). */}
          <div className="relative flex-1 min-h-0 flex flex-col">
            <SpeakerGrid
              hosts={hosts}
              speakerIds={speakerIds}
              currentUserId={currentUserId}
              coPilotEnabled={coPilotEnabled}
              hostMicByIdentity={hostMic}
              raisedHandUserIds={raisedHandUserIds}
              pendingRequestUserIds={pendingRequestUserIds}
              selfReactionEmoji={selfReaction?.emoji ?? null}
              selfReactionKey={selfReaction?.key}
              onTapUser={onTapUser}
              onOpenMaxCoPilotChat={() => setMaxChatOpen(true)}
            />
            <ChatDrawer
              open={chatDrawerOpen}
              onClose={() => setChatDrawerOpen(false)}
              fastChatOn={fastChatOpen}
              onToggleFastChat={() => setFastChatOpen((v) => !v)}
              currentUser={{
                username: viewer.username,
                avatarUrl: viewer.avatarUrl,
                badges: viewer.badges,
              }}
              isHost={isHost}
              canSeeStage={isHost}
              requests={speakRequests}
              stage={stage}
              speakerCount={speakerCount}
              cohostCount={cohostCount}
              videoCount={videoCount}
              onAccept={acceptRequest}
              onDecline={declineRequest}
              onToggleCohost={toggleCohost}
              onToggleVideo={toggleVideo}
              onToggleMute={toggleMute}
              onRemoveFromStage={removeFromStage}
              onSendMessage={moderationLive ? roomChat.send : undefined}
              onKick={kickFromRoom}
              onBan={banFromRoom}
              // Ban is creator-only on the server (moderation route's
              // CREATOR_ONLY set). Gating on the same fact here means a
              // co-host never sees a button that would come back 403.
              canBan={isCreator}
            />
            {/* Decks drawer — slides up over the speakers just like the chat
                drawer, opened by the far-right action-bar button. Its + menu now
                owns the Link Token flow (the old ⋯-menu picker was removed). */}
            <DecksDrawer
              open={decksOpen}
              onClose={() => setDecksOpen(false)}
              target={decksTarget}
              isHost={isHost}
              onHeart={() => floatEmoji("❤️", 1500)}
              // Link Token (host/co-host only — the + menu already gates the
              // entry, and we default-deny here too): attaching upgrades the
              // room to a token room (bonding/ATH top bar + token drawer tabs).
              onLinkToken={
                isHost
                  ? (t) => {
                      setAttachedToken(t);
                      setGraduated(t.phase === "graduated");
                    }
                  : undefined
              }
              // Every bolt fill, keyed by mint. The drawer looks up the one for
              // the mint it is charting — a token the room need not be linked
              // to, now that the bolt buys whatever chart is open.
              buyMarkers={buyMarkers}
              predictionArm={predictionArm}
              onArmPrediction={(m, side) =>
                setPredictionArm({ marketId: m.id, side })
              }
              betMarkers={betMarkers}
              diamondFireNonce={diamondFireNonce}
              // The bolt deep-links here and then buys THIS row, so the deck
              // must chart this row and not a same-ticker fixture.
              linkedToken={attachedToken}
              // ⚠️ THE BOLT'S AIM. Reported in the drawer's own commit, so the
              // room's target can never trail the chart on screen — the arm is
              // a spend, and a stale target is the one failure this must not
              // have. See DecksDrawer.applyDetail and boltArmKey.
              onOpenSubjectChange={setDeckSubject}
            />
            {/* Floating emoji reactions rise over the speaker PFPs (z-35, over
                the drawers so a burst is always visible). */}
            <ReactionsOverlay reactions={floatingEmojis} />
          </div>
        </div>

        {/* Click-outside-to-close: while a bottom drawer (Chat / Decks) is open,
            a transparent full-frame catcher closes it on any click OUTSIDE the
            drawer. z-[25] sits below the drawers + action bar (z-30) and the top
            bar (z-40) — so those stay interactive — but above the video/speaker
            grid, so tapping the video/background dismisses the drawer. */}
        {(chatDrawerOpen || decksOpen) && (
          <button
            type="button"
            aria-label="Close drawer"
            onClick={() => {
              setChatDrawerOpen(false);
              setDecksOpen(false);
            }}
            className="absolute inset-0 z-[25] cursor-default"
          />
        )}

        {/* The bolt's plain-words receipt, docked directly above the action
            bar so it reads as that button's own output.

            ⚠️ This is the surface that has to be believed. It carries "demo
            token — nothing was charged", "wallet connected — tap again",
            "buy failed", and the confirmed signature. It sits ABOVE the
            drawers (z-[46] vs their z-30) because the drawer is open in
            exactly the case the bolt reports on — a notice hidden behind it
            would be a silent tap on a money button. Non-interactive so it
            never eats the next tap. */}
        {boltNotice && (
          <div
            className="pointer-events-none absolute inset-x-0 z-[46] flex justify-center px-6"
            style={{ bottom: "calc(env(safe-area-inset-bottom) + 98px)" }}
            role="status"
            aria-live="polite"
            data-testid="liveroom-bolt-notice"
          >
            <div className="max-w-[300px] rounded-xl border border-green-400/35 bg-black/90 px-3 py-2 text-center text-[11px] font-bold leading-snug text-white shadow-[0_6px_24px_rgba(0,0,0,0.7)] backdrop-blur-sm">
              {boltNotice}
            </div>
          </div>
        )}

        {/* Bottom action bar (absolute, transparent variant) — pinned to the
            BOTTOM of the 520×910 composition, as authored. */}
        <LiveActionBar
          // `isHost` here only chooses mic vs raise-hand. A listener the host
          // promoted gets the mic; nothing else about their chrome changes.
          isHost={isHost || viewerOnStage}
          micOn={micOn}
          toggleMic={() => {
            // Publishes (or unpublishes) the real mic track through
            // RoomMicBridge — this click is also the only moment the browser's
            // microphone prompt can appear. Audience never reaches here (the
            // bar routes non-hosts to toggleSpeakRequest) and, if they did,
            // the grant minted at /api/streams/[id]/token carries
            // canPublish:false, so the server refuses regardless.
            void connection.toggleMic();
          }}
          myRequestPending={speakRequests.some(
            (r) => r.userId === currentUserId
          )}
          toggleSpeakRequest={toggleSpeakRequest}
          viewMode="AUDIO"
          onOpenChat={() => {
            // Toggle: tapping Chat again while it's open closes it.
            setDecksOpen(false);
            setChatDrawerOpen((v) => !v);
          }}
          onOpenSuperChat={() => setSuperChatOpen(true)}
          // Create Clip has no capture behind it yet (ClipRecorder is a
          // mock and the studio opens with no take), so a real space doesn't
          // offer it: a REC timer that records nothing is a false promise.
          // Fixture rooms keep the design flow.
          onOpenCreateClip={moderationLive ? undefined : pickClipMode}
          onOpenPresale={noop}
          onOpenDecks={() => {
            // Toggle: tapping Decks again while it's open closes it.
            setChatDrawerOpen(false);
            setDecksOpen((v) => !v);
          }}
          onEmojiReact={onEmojiReact}
          spamMode={spamMode}
          onCycleSpamMode={cycleSpamMode}
          onHeart={onHeart}
          transparent
          // A buyable target (drawer chart first, else the room's linked token)
          // → the centre Σ becomes the Fast Buy bolt. No target → both props
          // are absent and the bar renders the Σ, unchanged. That includes the
          // deliberate case where the drawer has a pre-sale / prediction /
          // pool open: there is nothing to fast-buy, so the button says so by
          // not being a buy button.
          bolt={
            boltTarget
              ? {
                  ticker: boltTarget.ticker,
                  armed: boltArmed,
                  amountUsd: quickBuy.amountUsd,
                  // Straight from the ⚡ panel the user armed from, so the
                  // button's colour and the trade it submits cannot disagree.
                  mode: quickBuy.mode,
                  busy: boltBusy,
                }
              : liveDeckMarket
                ? {
                    /* PREDICTION MODE (founder 2026-08-17): with a market on
                       screen the bolt bets YES/NO instead of buying. Ticker is
                       unused in this mode — the bet payload names the market. */
                    ticker: "",
                    armed: predictionArmedByTap,
                    amountUsd: quickBuy.amountUsd,
                    mode: "buy",
                    busy: false,
                    bet: {
                      side: predictionArm?.side ?? "yes",
                      question: liveDeckMarket.question,
                    },
                  }
                : liveDiamond
                  ? {
                      /* DIAMOND MODE (founder 2026-08-17): the open chart IS
                         tap one, so armed is unconditionally true — standard
                         yellow, "just like tokens" — and the next tap buys
                         THIS NFT at its ask (stated in dollars at the
                         live rate; withheld while the rate is down) so the
                         armed figure is the real spend, not the ⚡ preset. */
                      ticker: "",
                      armed: diamondArmed,
                      amountUsd:
                        solUsd != null ? liveDiamond.priceSol * solUsd : null,
                      mode: "buy",
                      busy: false,
                      diamond: {
                        label: `${liveDiamond.tier === "gold" ? "Gold" : liveDiamond.tier === "blue" ? "Blue" : "Green"} #${String(liveDiamond.serial).padStart(4, "0")}`,
                        priceUsd:
                          solUsd != null ? liveDiamond.priceSol * solUsd : null,
                      },
                    }
                  : null
          }
          onBolt={
            boltTarget
              ? handleBolt
              : liveDeckMarket
                ? handlePredictionBolt
                : liveDiamond
                  ? handleDiamondBolt
                  : undefined
          }
          // The bolt's node, so a confirmed fill can measure its burst origin
          // off the real button instead of assuming where the bar put it.
          boltRef={boltButtonRef}
        />

        {/* Super Chat. A DEMO room keeps the redesigned v2 mock composer
            (SuperChatModal — fixture balances, its Send moves no money).

            A REAL space mounts the production money component,
            SuperChatComposer: it quotes against POST …/super-chats (the
            server's 75 / 25 split, charity option when the host set one),
            signs the USDC transfer with the Sigma Wallet, waits for it to
            confirm and verifies it through …/confirm. The paid tip then
            arrives in every viewer's room through the `super_chats:{id}`
            feed above — the sender's own included — so nothing is faked
            locally here. */}
        {/* Max AI lore editor — portals to document.body itself. */}
        {moderationLive && roomId && (
          <MaxAILoreModal
            open={maxLoreOpen}
            initialContext={coPilotContext}
            onSave={saveMaxLore}
            onClose={() => setMaxLoreOpen(false)}
          />
        )}

        {superChatOpen &&
          (moderationLive && roomId ? (
            <SuperChatComposer
              streamId={roomId}
              hostUsername={currentHost.username}
              charityWalletAddress={serverCharityWallet}
              onClose={() => setSuperChatOpen(false)}
            />
          ) : demoFurniture ? (
            <SuperChatModal
              hostUsername={currentHost.username}
              hostAvatarUrl={currentHost.avatarUrl}
              onClose={() => setSuperChatOpen(false)}
              onSend={handleSuperChatSend}
            />
          ) : (
            // A fixture room with the demo switch OFF: no stream to tip and
            // no mock to show. Say so rather than take input.
            <div
              role="dialog"
              aria-modal="true"
              aria-label="Super Chat"
              className="absolute inset-0 z-[60] flex items-center justify-center bg-black/70 px-6 backdrop-blur-sm"
              onClick={() => setSuperChatOpen(false)}
            >
              <div
                className="w-full max-w-[300px] rounded-2xl border border-ink-600 bg-ink-900 px-5 py-5 text-center"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="mx-auto mb-3 inline-flex h-11 w-11 items-center justify-center rounded-full border-2 border-green-400/60 text-[20px] font-extrabold leading-none text-green-400">
                  Σ
                </div>
                <h3 className="text-[15px] font-extrabold text-white">
                  Super Chats need a live space
                </h3>
                <p className="mt-1.5 text-[12px] leading-relaxed text-ink-400">
                  This preview isn&apos;t a real space, so there&apos;s no one to
                  tip. Nothing has been charged and nothing was sent.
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

        {/* Diamond-explosion celebration — fires on send, over the bonding
            curve / top of the frame. Sits below the modal (which closes first)
            and above the room; pointer-events-none. */}
        <SuperChatCelebration award={superChatAward} />

        {/* The bolt's confirmed-purchase burst — the SAME frame-scoped
            celebration the Super Chat send fires, with the buy's own true
            copy. Driven by a resolved transaction, so it cannot play for a
            purchase that did not happen. */}
        <FastBuyCelebration fill={fastBuyFill} />

        {/* Create-Clip flow. The Video/Screen mode is picked inside the Plus
            popover; the REC bubble + timer live on the video
            (ContentSlot.recordingOverlay); stopping opens the REAL editor to
            review / trim / title / post. */}
        {/* Screen Record → a red capture ring frames the WHOLE room modal
            (Video Record only rings the video panel, inside ContentSlot). */}
        {clipPhase === "recording" && clipMode === "screen" && (
          <div
            className="pointer-events-none absolute inset-0 z-[60] rounded-3xl animate-pulse"
            style={{ boxShadow: "inset 0 0 0 2px rgba(239,68,68,0.7)" }}
            aria-hidden
          />
        )}
        {clipPhase === "review" && (
          <CreateClipModal
            open
            onClose={closeClip}
            space={{
              id: "preview",
              title: roomTitle,
              backgroundUrl: roomBackgroundUrl ?? currentHost.avatarUrl ?? null,
              mode: "STAGE",
              durationSec: Math.max(1, clipElapsed),
              host: {
                username: currentHost.username,
                displayName: currentHost.displayName ?? null,
                avatarUrl: currentHost.avatarUrl,
                badges: currentHost.badges,
              },
            }}
            viewerAvatarUrl={viewer.avatarUrl}
            // NOT the Sintel stub. Capture is still mocked (ClipRecorder
            // records nothing), and the studio treats any http(s) source as a
            // real addressable master — it would POST /api/clips and publish
            // third-party sample footage as the viewer's clip, with a backing
            // timeline Post fanned out to their followers. With no master the
            // studio keeps its no-media close, so nothing is fabricated.
            // Restore a URL here only once the recorder captures for real.
            recordedVideoUrl={null}
          />
        )}

        {/* Advertisements manager (⋯ → Advertisements) — play / enable / remove
            the host's ads. Scoped to the frame like the other sheets. */}
        <AdManagerModal
          open={adManagerOpen}
          onClose={() => setAdManagerOpen(false)}
          ads={ads}
          onSetEnabled={setAdEnabled}
          onPlay={(ad) => {
            setAdManagerOpen(false);
            playAds([ad]);
          }}
          onPlayAll={() => {
            setAdManagerOpen(false);
            playAds(enabledAds);
          }}
          onRemove={removeAd}
          onAddSample={addSampleAd}
        />

        {/* Host Info modal (opened from the ⋯ menu) — identity + the host
            hand-off flow (Transfer Host / Hand Off & Leave). */}
        <HostInfoModal
          open={hostInfoOpen}
          onClose={() => setHostInfoOpen(false)}
          host={currentHost}
          // Host controls show ONLY when the viewer is the acting host (the
          // Host role AND the current host); audience members never see them.
          isCurrentHost={isHost && isCurrentHost}
          // The charity wallet's Save is local only (no per-space field or
          // route), so its Add / Edit / Save is demo furniture. A real space
          // shows the read-only line, never an edit that saves nothing.
          isCreator={isCreator && demoFurniture}
          coHosts={coHosts}
          canHandOff={!moderationLive}
          onTransfer={(userId) => handOff(userId, "transfer")}
          onHandOffLeave={(userId) => handOff(userId, "handoff")}
          onLeave={onLeaveSpace}
          points={HOST_INFO_DEMO.points}
          // INVENTED, exactly like the wallet addresses above: synthesized
          // from the handle and matching nothing in the real referral
          // attribution system, so a code copied out of a real room credits
          // nobody. Demo furniture only; the modal hides the field when unset.
          referralCode={
            demoFurniture
              ? `SIGMA-${currentHost.username.toUpperCase()}`
              : undefined
          }
          // null in a real space (the host's wallet is not read here): the
          // modal hides the Solana wallet row rather than claim there is none.
          walletAddress={HOST_INFO_DEMO.walletAddress}
          charityWalletAddress={HOST_INFO_DEMO.charityWalletAddress}
          isFollowing={hostFollow.following}
          onToggleFollow={hostFollow.toggle}
          followBusy={hostFollow.busy}
          followError={hostFollow.error}
        />

        {/* Max AI chat — opened by tapping the Max co-host avatar; anyone in the
            room can chat. A message's ⋮ offers only the wired Send via DM; Pin
            (and Post / Quote / Overlay) return when the room's pin state is
            wired, gated to hosts / co-hosts / speakers as before. */}
        <MaxChatModal
          open={maxChatOpen}
          onClose={() => setMaxChatOpen(false)}
          currentUser={{
            username: viewer.username,
            displayName: viewer.displayName ?? undefined,
            avatarUrl: viewer.avatarUrl,
            badges: viewer.badges,
          }}
        />

        {/* Audience quick-invite — opened by tapping a listener's avatar. */}
        <AudienceInviteSheet
          target={inviteTarget}
          onClose={() => setInviteTarget(null)}
          onInviteSpeaker={(userId) => inviteToStage(userId, false)}
          onInviteCohost={(userId) => inviteToStage(userId, true)}
          // A real space is capped by the SERVER: 4 StreamHost rows, the
          // creator's included. Offering a fifth seat would only 400.
          speakersFull={
            moderationLive
              ? serverHostCount >= SERVER_MAX_HOST_ROWS
              : speakerCount >= MAX_SPEAKERS
          }
          cohostsFull={
            moderationLive
              ? serverHostCount >= SERVER_MAX_HOST_ROWS
              : cohostCount >= MAX_COHOSTS
          }
        />
      </div>
    </div>
    </RoomAudioProvider>
    </RoomDemoProvider>
  );
}

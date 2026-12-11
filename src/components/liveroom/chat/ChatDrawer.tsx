"use client";

// ChatDrawer — the bottom chat drawer for the Live Room v2 preview.
//
// Slides UP from the bottom, overlaying the speaker-grid region (its parent is
// a `relative` wrapper around SpeakerGrid), stopping just above the top speaker
// row with a small cushion (the grid's own pt-3). A charcoal, blurred gradient
// scrim dims the speakers behind it — mirroring the TOP ContentDrawer's scrim
// (rgba(24,24,27,·) + blur(6px)), just anchored to the bottom.
//
// Three tabs:
//   • Live Chat — all users, Kik-style rows (small square-rounded PFP left of
//     each message). Replicated from the old FakeChatList row.
//   • Stage Chat — hosts / co-hosts / speakers + Max AI only. Replicated from
//     the old MaxStageChatDrawer rows (Max orb + two-tone name; role chips).
//   • Requests — hosts / co-hosts only. Two sections: Current Stage (top) with
//     per-person icon controls (Speaker / Co-Host / Video / Mute / Remove,
//     independent flags) and Incoming Requests (below; Accept = add as Speaker,
//     or Decline). Replicated from the old RequestsPanel + stage management.
//
// This is the MOCK preview: chat is local optimistic-append (no fetch), Max's
// reply is a canned local echo, and the mic is visual-only. Requests + accepts
// are owned by the parent (they promote into the real speaker grid / video).

import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import {
  Send,
  MessageCircle,
  X,
  Mic,
  MicOff,
  Hand,
  ChevronDown,
  AudioLines,
  Star,
  Video,
  Plus,
  UserMinus,
  MoreVertical,
  LogOut,
  Ban,
} from "lucide-react";
import { cn } from "@/lib/utils";
// House bottom-centre toast chip — the SAME helper every other unwired action
// in the app uses. The broadcast scene strip below is a SCAFFOLD, so each
// button says so out loud instead of silently doing nothing.
import { flashItemToast } from "@/components/launchpad/standardItemActions";
// The four Sigma overlay channels' labels + colours — the SAME array the
// room's ⋯ → Overlays page reads, so the OCV buttons here and the Preset rows
// there are guaranteed to match.
import {
  OCV_CHANNELS,
  OCV_BUTTON_BASE,
  OCV_SURFACE_GRADIENT,
  ocvScaffoldHint,
} from "@/lib/liveroom/ocvChannels";
// The host's "Sigma overlays" switch, set in the room's ⋯ → Overlays page.
// Read straight from the store (the same way the ⋯ menu reads the host's saved
// overlays) rather than threaded down as a prop — see the store's header.
import { useSigmaOverlaysEnabled } from "@/lib/liveroom/useSigmaOverlays";
// The voice layer's silence gate. This drawer owns the PRIVATE axis — see the
// effect in StageChatTab for why it is pushed rather than read.
import { setVoiceGate } from "@/components/max/maxVoice";
// Demo furniture is the ROOM's call (demo switch AND not a real space).
import { useRoomDemoFurniture } from "../roomDemo";
// The canonical demo cast — the same eight personas the feed, the leaderboard
// and the live-space cards use. The room's seeded stage chat reads from here
// instead of inventing its own handles.
import { getPersonaByHandle } from "@/lib/mock-content";
// Real "Send via DM" engine — recipient picker + the conversations API,
// portaled to <body> (z-[200]) so it sits above the room surface.
import { useShareDM } from "@/components/launchpad/useShareDM";
// Mount only what is on screen. The drawer's panel (and its slide) stays put;
// the CONTENT unmounts once the close animation has finished, and the state it
// owned is checkpointed in a bag held by this always-mounted shell.
import {
  useDrawerContentMounted,
  useStickyBag,
  useStickyScrollTop,
  useStickyState,
  type StickyBag,
} from "../drawerContentMount";
import { AuthorAvatar } from "@/components/ui/AuthorAvatar";
import { Avatar } from "@/components/ui/Avatar";
import { BadgeRow, type UserBadge } from "@/components/org/BadgeIcon";
import type { MobileHost } from "@/components/stream/MobileLiveLayout";
import { MaxOrb } from "@/components/max/MaxOrb";
import { MaxIdentityName } from "@/components/max/MaxIdentityName";
import { VerifiedCheck } from "@/components/verification/VerifiedCheck";
import { SigmaMark } from "@/components/ui/SigmaMark";
import { useLiveChat, sendLiveChat } from "./liveChatStore";

/* ── Shared types ─────────────────────────────────────────────────────── */

// The audience "wants to speak / join video" request (old SpeakRequest shape).
export interface SpeakRequest {
  userId: string;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
  kind: "speak" | "video";
  requestedAt: number;
  /** Org badges (gold check + Δ) — rendered next to the @handle like a profile. */
  badges?: UserBadge[];
  /** The server's SpeakRequest.id (the newest open row), in a REAL space.
   *  Accept promotes this row; demo-room requests have none. */
  requestId?: string;
  /** Any older open rows of the same person (a HAND next to a SPEAK).
   *  Cancel and Decline settle these too, so none resurfaces later. */
  otherRequestIds?: string[];
}

/** Room-side accept limits. The old code only ever capped co-hosts (creator +
 *  3 = 4 total hosts); the 8-speaker cap is new per the room design. */
export const MAX_SPEAKERS = 8;
export const MAX_COHOSTS = 3;
// The video grid renders the host + up to 3 guests (4 tiles = the 1/2/3/4
// layout ceiling), so at most 3 listeners can be accepted for video.
export const MAX_VIDEO_GUESTS = 3;

// An on-stage participant (not the host). Speaker is the base; Co-Host, Video,
// and Muted are INDEPENDENT flags — any combination is valid and each can be
// toggled at any time from the Current Stage section.
export interface StageParticipant {
  host: MobileHost;
  cohost: boolean;
  video: boolean;
  muted: boolean;
}

// Stage chat message — the old StageMessage shape (trimmed to preview needs).
interface StageMsg {
  id: string;
  kind: "user" | "max";
  body: string;
  senderUsername?: string;
  senderDisplayName?: string | null;
  senderAvatarUrl?: string | null;
  role?: "host" | "cohost" | "speaker" | "listener";
  badges?: UserBadge[];
  viaSTT?: boolean;
  private?: boolean;
}

type Tab = "live" | "stage" | "requests";

type CurrentUser = {
  username: string;
  avatarUrl: string | null;
  badges?: UserBadge[];
};

/* ── Seed fixtures (mock) ─────────────────────────────────────────────── */

/* ONE CAST, ONE STORY. The stage-chat seed used to be a conversation between
 * two invented accounts (@devon / @ivy) who existed nowhere else in the app —
 * so the room's interior introduced a second cohort the moment a viewer
 * opened the drawer. The speakers here are now the SAME people the room's
 * speaker grid seats: @junodelta (co-host) and @ariascout (speaker), both
 * canonical mock-content personas, rendered with their real display names and
 * avatars so the rows show faces instead of letter tiles.
 *
 * DEMO FURNITURE. These three messages are fabricated — a real room must not
 * open with a conversation nobody had — so StageChatTab seeds them only when
 * the room says demo furniture is allowed (useRoomDemoFurniture), the same
 * answer the live chat's SEED follows in liveChatStore. The fixture itself is
 * unconditional: a module constant cannot know which viewer it is serving.
 * Otherwise the stage chat starts genuinely empty and only real sends appear. */
const stageFace = (handle: string) =>
  getPersonaByHandle(handle)?.avatarUrl ?? null;

const DEMO_SEED_STAGE: StageMsg[] = [
  {
    id: "s1",
    kind: "user",
    body: "Max, summarize the last 5 min for anyone just joining?",
    senderUsername: "junodelta",
    senderDisplayName: "Juno",
    senderAvatarUrl: stageFace("junodelta"),
    role: "cohost",
  },
  {
    id: "s2",
    kind: "max",
    body: "On it — the host walked through the buyback design, MC crossed $2M, and two co-hosts joined to talk liquidity. Ask me to go deeper on any of it.",
  },
  {
    id: "s3",
    kind: "user",
    body: "psst — keep the next drop quiet until we're ready to announce",
    senderUsername: "ariascout",
    senderDisplayName: "Aria",
    senderAvatarUrl: stageFace("ariascout"),
    role: "speaker",
    private: true,
  },
];

/* ── Component ────────────────────────────────────────────────────────── */

export function ChatDrawer({
  open,
  onClose,
  currentUser,
  isHost,
  canSeeStage,
  requests,
  stage,
  speakerCount,
  cohostCount,
  videoCount,
  onAccept,
  onDecline,
  onToggleCohost,
  onToggleVideo,
  onToggleMute,
  onRemoveFromStage,
  onKick,
  onBan,
  canBan = false,
  onSendMessage,
  stageStreamId = null,
  fastChatOn = false,
  onToggleFastChat,
}: {
  open: boolean;
  onClose: () => void;
  /** The signed-in viewer — used as the author of optimistic sends. */
  currentUser: CurrentUser;
  /** Whether the Kick-style Fast Chat overlay is currently shown on the video —
   *  drives the highlighted state of the Live Chat header + button. */
  fastChatOn?: boolean;
  /** Toggle the Fast Chat overlay (the + button in the Live Chat header). */
  onToggleFastChat?: () => void;
  /** Host OR co-host — sees the Requests tab and can post to Stage chat. */
  isHost: boolean;
  /** Host / co-host / speaker (+ Max) — sees the Stage tab. */
  canSeeStage: boolean;
  /** Pending incoming requests from listeners. */
  requests: SpeakRequest[];
  /** Everyone currently on stage (not the host) with their independent flags. */
  stage: StageParticipant[];
  speakerCount: number;
  cohostCount: number;
  videoCount: number;
  /** Accept an incoming request → adds them to the stage. `kind` is the
   *  request's OWN kind: a "video" request must be granted WITH video, not
   *  silently downgraded to audio. */
  onAccept: (userId: string, kind: SpeakRequest["kind"]) => void;
  onDecline: (userId: string) => void;
  /** Toggle a stage participant's flags (promote/demote, video, mute). */
  onToggleCohost: (userId: string) => void;
  onToggleVideo: (userId: string) => void;
  onToggleMute: (userId: string) => void;
  onRemoveFromStage: (userId: string) => void;
  /** REAL moderation, applied to the running LiveKit room — see the handlers
   *  in NewLiveRoomPreview. Kick ejects the connection; Ban additionally bars
   *  them from getting another token for this space. Both live behind the
   *  `tab === "requests" && isHost` gate that already wraps this roster. */
  onKick: (userId: string) => void;
  onBan: (userId: string) => void;
  /** REAL chat send (useRoomChat). Omitted in demo spaces → the composer
   *  keeps its local-only append. See LiveChatTab's note. */
  onSendMessage?: (body: string) => void | Promise<void>;
  /** The REAL stream behind this room (D10). Set, the host's Stage Chat
   *  posts to /api/streams/[id]/max-stage-chat and shows Max's real reply;
   *  null (demo furniture, a demo room) keeps the local demo exchange. */
  stageStreamId?: string | null;
  /** Creator-only, mirroring the server. See RequestsTab's note. */
  canBan?: boolean;
}) {
  // The selected tab lives HERE, in the shell that never unmounts, so it
  // survives a close/open cycle unchanged.
  const [tab, setTab] = useState<Tab>("live");

  // Keep the active tab legal as roles change (e.g. host → audience).
  useEffect(() => {
    if (tab === "requests" && !isHost) setTab("live");
    if (tab === "stage" && !canSeeStage) setTab("live");
  }, [tab, isHost, canSeeStage]);

  // ── Closed drawer = no work. ────────────────────────────────────────────
  // The panel below (and its transform) is ALWAYS mounted, so the slide is
  // untouched; its contents are mounted only while the drawer is open or still
  // sliding shut. A closed drawer therefore holds no chat rows, no roster and —
  // crucially — no useLiveChat subscription, which is what let the 2.4s ambient
  // stream re-render 60 invisible rows for the whole session.
  const contentMounted = useDrawerContentMounted(open);
  // Everything the unmounted tabs own (drafts, stage-chat log, scroll offsets)
  // is checkpointed in here — see useStickyState.
  const bag = useStickyBag();

  // The Stage tab's Public/Private switch writes the module-global maxVoice
  // "privateMode" axis. That tab is now unmounted whenever the drawer is shut,
  // so releasing the axis moved UP here, to the shell that lives as long as the
  // room does: closing the drawer must not silently give Max its voice back,
  // but leaving the room must not leave it muted app-wide either.
  useEffect(() => {
    return () => setVoiceGate({ privateMode: false });
  }, []);

  const tabs: { id: Tab; label: string; show: boolean }[] = [
    { id: "live", label: "Live Chat", show: true },
    { id: "stage", label: "Stage Chat", show: canSeeStage },
    { id: "requests", label: "Requests", show: isHost },
  ];

  // The slide, authored ONCE so the seam sliver below and the panel itself
  // move in the same commit. They must never drift apart mid-slide.
  const slideTransform = open ? "translateY(0)" : "translateY(100%)";
  const slideTransition = "transform 320ms cubic-bezier(0.4, 0, 0.2, 1)";

  return (
    <>
      {/* SEAM LAYER — the same fix DecksDrawer carries, and Chat needs it MORE:
          measured bleed here was med 95 at scale 0.945 and med 165 at 0.767,
          full width.
          WHY A SEPARATE LAYER: the shell below is `overflow-hidden`, and Chrome
          PIXEL-SNAPS an overflow clip while anti-aliasing ordinary paint. The
          room frame's height is min(880px, 92dvh) = 726.797 at 790, so the
          drawer's bottom lands on a FRACTIONAL line; once the room is
          transform-scaled, the room's last partially-covered row falls just
          OUTSIDE the drawer's snapped clip — the room paints it, the drawer
          does not. No amount of background inside the clip can reach it.
          So this sibling sits outside, with a clip that permits 4px of
          overshoot, and paints a flat sliver across the boundary.
          HEIGHT 64: at 24 the sliver is only ~14.9 DEVICE px at scale 0.62 and
          the scrim's backdrop-filter samples past its top edge into the still
          visible speaker grid. Measured — more overshoot changed nothing,
          more HEIGHT took it to zero.
          Gated on `contentMounted`, so a CLOSED drawer still paints nothing. */}
      <div
        className="absolute inset-0 z-30 pointer-events-none"
        aria-hidden
        style={{ clipPath: "inset(0px 0px -4px 0px)" }}
      >
        <div
          className="absolute inset-0"
          style={{ transform: slideTransform, transition: slideTransition }}
        >
          {contentMounted && (
            <div
              className="absolute inset-x-0"
              style={{ bottom: -4, height: 64, background: "rgb(24,24,27)" }}
            />
          )}
        </div>
      </div>

    <div
      className="absolute inset-0 z-30 overflow-hidden"
      aria-hidden={!open}
      // inert (React 19) — matches DecksDrawer. During the 320ms slide-out the
      // content is still mounted, so keep it out of the tab order the instant
      // the drawer is dismissed rather than when it finally unmounts.
      inert={!open}
      style={{ pointerEvents: open ? "auto" : "none" }}
    >
      <div
        className="absolute inset-0 flex flex-col"
        style={{
          transform: slideTransform,
          transition: slideTransition,
          // CONTAINER-LEVEL SEAL. The drawer's own box is opaque across its full
          // height in #18181B — the room-frame charcoal — so nothing behind it can
          // show through regardless of what its children do or do not paint.
          // The seal used to be EMERGENT (it depended on ChartSurface's root
          // happening to paint down to the edge), which is why a later refactor
          // looked like it broke the bleed fix and why I mis-diagnosed it.
          // The panel's transform makes it the stacking context, so this paints
          // FIRST — behind the scrim, the chart, the marker and the strip. The
          // metrics strip keeps NO background of its own; the seal is one level up.
          // Gated on `contentMounted` so a CLOSED drawer still paints nothing.
          // ⚠️ RESTORED: shipped as 3c63634, lost when main was reset underneath it.
          background: contentMounted ? "#18181B" : undefined,
        }}
      >
        {contentMounted && (
          <>
            {/* Charcoal, blurred gradient scrim BEHIND the drawer content — dims
                the speakers underneath, same treatment as the top ContentDrawer,
                just weighted darker toward the bottom for composer readability. */}
            <div
              className="absolute inset-0 pointer-events-none"
              aria-hidden
              style={{
                zIndex: -1,
                // Bottom 24px fully opaque, matching DecksDrawer. A 0deg
                // gradient puts its FIRST stop at the bottom, so the old
                // 0.92 floor passed 8% of whatever sat behind the drawer's
                // bottom edge — which is the speaker grid's third avatar row,
                // clipped at exactly this shell's bottom. That read as a gap
                // above the footer nav. #18181B is byte-identical to the room
                // frame the 96px band below paints, so the edge is seamless.
                background:
                  "linear-gradient(0deg, rgb(24,24,27) 0px, rgb(24,24,27) 24px, rgba(24,24,27,0.92) 48px, rgba(24,24,27,0.58) 100%)",
                backdropFilter: "blur(6px)",
                WebkitBackdropFilter: "blur(6px)",
              }}
            />

            {/* Header — grab handle centered (tap to close); the three tabs are
                small square-rounded ICON buttons pinned to the top-right corner.
                On the Stage tab, the Max-AI identity sits in the top-LEFT corner on
                the same eye line as the tab icons (its own banner row is gone, so
                the stage messages start right below this header). */}
            <div className="relative shrink-0 flex items-center justify-end gap-1.5 px-2 pt-2 pb-2">
              <button
                type="button"
                onClick={onClose}
                aria-label="Close chat"
                className="absolute left-1/2 top-2 -translate-x-1/2 py-1 cursor-pointer"
              >
                <span className="block h-1 w-10 rounded-full bg-white/35" />
              </button>
              {tab === "live" && (
                <div
                  className="absolute left-2.5 top-1/2 -translate-y-1/2 flex items-center gap-2 min-w-0"
                  style={{ maxWidth: "calc(50% - 44px)" }}
                >
                  {/* + = toggle the Kick-style Fast Chat overlay on the video. Stays
                      highlighted (green) while the overlay is active. Replaces the
                      old Σ logo that used to sit here. HOST / CO-HOST ONLY — the
                      overlay is a broadcast control, so audience members (isHost
                      false) don't get the toggle; the "Live Chat" label still shows
                      for everyone. */}
                  {isHost && (
                    <button
                      type="button"
                      onClick={onToggleFastChat}
                      aria-label="Toggle Fast Chat overlay"
                      aria-pressed={fastChatOn}
                      title={fastChatOn ? "Hide Fast Chat" : "Show Fast Chat"}
                      className={cn(
                        "shrink-0 h-7 w-7 rounded-lg inline-flex items-center justify-center border transition",
                        fastChatOn
                          ? "bg-green-500 text-black border-green-400 shadow-[0_0_10px_rgba(74,222,128,0.55)]"
                          : "bg-ink-800 text-green-300 border-ink-700 hover:bg-ink-700 hover:text-white"
                      )}
                    >
                      <Plus size={16} />
                    </button>
                  )}
                  <div className="text-[13px] font-extrabold text-white leading-none truncate">
                    Live Chat
                  </div>
                </div>
              )}
              {tab === "stage" && (
                <div
                  className="absolute left-3 top-1/2 -translate-y-1/2 flex items-center gap-2 min-w-0"
                  style={{ maxWidth: "calc(50% - 44px)" }}
                >
                  <span
                    className="shrink-0 inline-flex items-center justify-center"
                    style={{
                      filter: "brightness(1.25) saturate(2.4) contrast(1.25)",
                    }}
                  >
                    <MaxOrb size={20} glow breathing />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="text-[12px] font-extrabold text-white leading-none truncate">
                      Stage chat with MAX{" "}
                      <span
                        className="text-green-300"
                        style={{
                          textShadow:
                            "0 0 6px rgba(74,222,128,0.85), 0 0 14px rgba(74,222,128,0.45)",
                        }}
                      >
                        AI
                      </span>
                    </div>
                    <div className="text-[10px] text-ink-400 leading-none mt-1 truncate">
                      Shared with every stage member.
                    </div>
                  </div>
                </div>
              )}
              {/* Requests tab — "Current Stage" sits on the tabs' eyeline (top-left),
                  with the capacity counts as its subtitle, so the tab content starts
                  straight at the roster and no longer wastes a header row. */}
              {tab === "requests" && (
                <div
                  className="absolute left-3 top-1/2 -translate-y-1/2 min-w-0"
                  style={{ maxWidth: "calc(50% - 44px)" }}
                >
                  <div className="text-[13px] font-extrabold text-white leading-none truncate">
                    Current Stage
                  </div>
                  <div className="text-[10px] tabular-nums font-bold text-ink-400 leading-none mt-1 truncate">
                    {speakerCount}/{MAX_SPEAKERS} spk · {cohostCount}/{MAX_COHOSTS}{" "}
                    co · {videoCount}/{MAX_VIDEO_GUESTS} vid
                  </div>
                </div>
              )}
              {tabs
                .filter((t) => t.show)
                .map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setTab(t.id)}
                    aria-label={t.label}
                    aria-pressed={tab === t.id}
                    title={t.label}
                    className={cn(
                      "relative h-8 w-8 rounded-lg inline-flex items-center justify-center border transition",
                      tab === t.id
                        ? "bg-green-500 text-black border-green-400"
                        : "bg-ink-800 text-ink-300 border-ink-700 hover:text-white"
                    )}
                  >
                    {t.id === "live" && <MessageCircle size={16} />}
                    {t.id === "stage" && (
                      <SigmaMark
                        size={16}
                        fill="transparent"
                        stroke="transparent"
                        glyphFill="currentColor"
                        title="Sigma"
                      />
                    )}
                    {t.id === "requests" && <Hand size={16} />}
                    {/* Pending-count pip — only while NOT on the Requests tab (so a
                        green badge doesn't blend into the active green icon). */}
                    {t.id === "requests" &&
                      requests.length > 0 &&
                      tab !== "requests" && (
                        <span className="absolute -top-1 -right-1 inline-flex items-center justify-center h-4 min-w-[16px] px-1 rounded-full bg-green-500 text-black text-[9px] font-extrabold tabular-nums ring-1 ring-ink-900">
                          {requests.length}
                        </span>
                      )}
                  </button>
                ))}
            </div>

            {/* Tab content. */}
            {tab === "live" && (
              <LiveChatTab
                currentUser={currentUser}
                open={open}
                bag={bag}
                onSendMessage={onSendMessage}
              />
            )}
            {tab === "stage" && canSeeStage && (
              <StageChatTab
                currentUser={currentUser}
                canPost={isHost}
                open={open}
                bag={bag}
                streamId={stageStreamId}
              />
            )}
            {tab === "requests" && isHost && (
              <RequestsTab
                requests={requests}
                stage={stage}
                speakerCount={speakerCount}
                cohostCount={cohostCount}
                videoCount={videoCount}
                onAccept={onAccept}
                onDecline={onDecline}
                onToggleCohost={onToggleCohost}
                onToggleVideo={onToggleVideo}
                onToggleMute={onToggleMute}
                onRemoveFromStage={onRemoveFromStage}
                onKick={onKick}
                onBan={onBan}
                canBan={canBan}
              />
            )}
          </>
        )}
      </div>
    </div>
    </>
  );
}

/* ── Live Chat tab (Kik-style rows + composer) ───────────────────────── */

export function LiveChatTab({
  currentUser,
  open,
  bag,
  onSendMessage,
}: {
  currentUser: CurrentUser;
  open: boolean;
  /** REAL send, from useRoomChat: optimistic append → POST → reconcile.
   *
   *  Omitted in demo spaces and in the cue-card review catalog, where the
   *  composer falls back to the local-only append that used to be the only
   *  behaviour. Passing it is what makes a message reach anyone else. */
  onSendMessage?: (body: string) => void | Promise<void>;
  /** The drawer shell's checkpoint. This tab is UNMOUNTED while the drawer is
   *  closed (that is how a closed drawer stops rendering + stops subscribing to
   *  the live-chat stream), so the draft, the reply target and the scroll
   *  offset are parked here instead of dying with the subtree. Omitted when the
   *  tab is mounted standalone (the cue-card review catalog) — then it is plain
   *  local state, exactly as before. */
  bag?: StickyBag;
}) {
  // Shared with the Fast Chat overlay — sends here appear there and vice-versa.
  // The LOG itself needs no bag: it lives in the module-level liveChatStore, so
  // unmounting only drops the subscription, never the history.
  const messages = useLiveChat();
  const [draft, setDraft] = useStickyState(bag, "live.draft", "");
  const [reply, setReply] = useStickyState<{
    username: string;
    bodySnippet: string;
  } | null>(bag, "live.reply", null);
  // A single shared per-message ⋮ menu (Send via DM) — same infra as the Stage
  // tab: one state so opening one closes any other, anchored in panel
  // coordinates + rendered at panel level so it is never clipped by the
  // messages scroller.
  const [msgMenu, setMsgMenu] = useState<{
    id: string;
    style: CSSProperties;
  } | null>(null);
  // Real DM share (recipient picker + conversations API).
  const { shareViaDM, dmModal } = useShareDM();
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  // Where the reader was in the log — restored before paint on reopen. Nothing
  // saved (first-ever open) → the bottom, i.e. where the auto-scroll below used
  // to leave it.
  const onScroll = useStickyScrollTop(bag, "live.scroll", scrollRef, "bottom");
  // Is the reader pinned to the newest message? Sampled on every scroll — i.e.
  // BEFORE the next message lands and grows scrollHeight, the only moment the
  // answer is unambiguous. Starts true: a first-ever open lands at the bottom.
  const stuckToBottom = useRef(true);
  const handleScroll = () => {
    const el = scrollRef.current;
    if (el) {
      stuckToBottom.current =
        el.scrollHeight - el.scrollTop - el.clientHeight < 48;
    }
    onScroll();
  };

  // Follow the newest message — but NOT on the mount pass, where the restore
  // above owns the offset (otherwise every reopen yanked the log to the bottom
  // and threw away where the reader was), and NOT while the reader has scrolled
  // back: a demo room pushes a message every 2400ms, so an unconditional
  // force-scroll made scrollback impossible (yanked to the bottom within 2.4s,
  // every time). The sticky-offset restore on line above is untouched.
  const scrolledOnce = useRef(false);
  useEffect(() => {
    const el = scrollRef.current;
    if (!scrolledOnce.current) {
      scrolledOnce.current = true;
      // Prime from the RESTORED offset (that layout effect has already run):
      // reopening mid-log must not read as pinned.
      if (el) {
        stuckToBottom.current =
          el.scrollHeight - el.scrollTop - el.clientHeight < 48;
      }
      return;
    }
    if (el && stuckToBottom.current) {
      el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
    }
  }, [messages.length]);
  // A stale anchored menu must never come back, so this one is deliberately NOT
  // sticky: closing the drawer drops it (and the unmount that follows the slide
  // drops it again).
  useEffect(() => {
    if (!open) setMsgMenu(null);
  }, [open]);

  const openMsgMenuAt = (id: string, rect: DOMRect) => {
    const panel = panelRef.current;
    // Single-item menu (~44px); slight over-estimate just flips it up earlier.
    const menuH = 56;
    let style: CSSProperties = { right: 8, top: 8 };
    if (panel) {
      const p = panel.getBoundingClientRect();
      // Effective render scale: the docked room scales the whole panel, so
      // rect deltas arrive in scaled viewport px while this style applies in
      // the panel's local px — divide deltas (not local constants) by s.
      const s = panel.offsetWidth ? p.width / panel.offsetWidth : 1;
      const openUp = rect.bottom + menuH * s > p.bottom;
      style = {
        right: Math.max(6, (p.right - rect.right) / s),
        top: openUp
          ? Math.max(6, (rect.top - p.top) / s - menuH - 4)
          : (rect.bottom - p.top) / s + 4,
      };
    }
    setMsgMenu({ id, style });
  };

  // The message the open ⋮ menu belongs to (share payload source).
  const menuMsg = msgMenu
    ? (messages.find((m) => m.id === msgMenu.id) ?? null)
    : null;

  const send = () => {
    const body = draft.trim();
    if (!body) return;
    // Sending is an explicit "take me to the newest" — re-pin even if the
    // reader had scrolled back, so your own message is never off screen.
    stuckToBottom.current = true;

    /* ── ONE COMPOSER, TWO DESTINATIONS ──────────────────────────────────
       In a REAL room `onSendMessage` is useRoomChat's send: optimistic
       append, POST, reconcile against the server's row (and remove it again
       if the send fails). In a demo space there is no server, so this falls
       back to the local-only append that used to be the ONLY behaviour.

       ⚠️ `replyTo` is deliberately kept on the local path only. The chat
       route's schema is `{ body }` — it has no reply column — so threading a
       reply through it would render a quote locally that no other person in
       the room can see. Rather than invent a half-feature, the reply chrome
       stays exactly as designed and the message itself sends as its body;
       real threading needs a schema change, not a client trick. */
    if (onSendMessage) {
      void onSendMessage(body);
    } else {
      sendLiveChat({
        username: currentUser.username,
        avatarUrl: currentUser.avatarUrl,
        badges: currentUser.badges,
        body,
        replyTo: reply ?? undefined,
      });
    }
    setDraft("");
    setReply(null);
  };

  return (
    <div ref={panelRef} className="relative flex-1 min-h-0 flex flex-col">
      <div
        ref={scrollRef}
        onScroll={handleScroll}
        className="flex-1 min-h-0 overflow-y-auto px-2.5 py-1.5 space-y-3"
      >
        {messages.map((m) => (
          <div key={m.id} className="group flex items-start gap-2">
            <span className="shrink-0 rounded-lg overflow-hidden">
              <AuthorAvatar
                user={{
                  username: m.username,
                  avatarUrl: m.avatarUrl,
                  isSystemAI: false,
                }}
                size={34}
              />
            </span>
            <div className="flex-1 min-w-0">
              {m.replyTo && (
                <div className="mb-1 flex items-center gap-1 text-[12px] text-ink-400 leading-tight truncate">
                  <span aria-hidden>↳</span>
                  <span className="font-semibold text-ink-300">
                    @{m.replyTo.username}
                  </span>
                  <span className="text-ink-500 truncate">
                    {m.replyTo.bodySnippet}
                  </span>
                </div>
              )}
              <div className="flex items-center gap-1 text-[13px] font-bold text-white">
                <span className="truncate">@{m.username}</span>
                {m.badges && m.badges.length > 0 && (
                  <span className="inline-flex items-center shrink-0">
                    <BadgeRow badges={m.badges} size={11} max={2} />
                  </span>
                )}
              </div>
              <div className="text-[15px] text-ink-100 leading-relaxed">
                {m.body}
              </div>
            </div>
            {/* Trailing controls: quick Reply + the per-message ⋮ menu. */}
            <div className="shrink-0 self-center flex items-center">
              <button
                type="button"
                onClick={() =>
                  setReply({
                    username: m.username,
                    bodySnippet:
                      m.body.length > 60 ? `${m.body.slice(0, 60)}…` : m.body,
                  })
                }
                aria-label={`Reply to @${m.username}`}
                title="Reply"
                className="h-7 w-7 rounded-full inline-flex items-center justify-center text-ink-400 hover:text-white hover:bg-ink-800 transition opacity-60 hover:opacity-100"
              >
                <MessageCircle size={14} />
              </button>
              <MsgMenuButton
                active={msgMenu?.id === m.id}
                onOpen={(rect) => openMsgMenuAt(m.id, rect)}
              />
            </div>
          </div>
        ))}
      </div>
      <Composer
        draft={draft}
        setDraft={setDraft}
        onSend={send}
        placeholder={reply ? `Reply to @${reply.username}…` : "Send a message…"}
        reply={reply}
        onCancelReply={() => setReply(null)}
      />
      {msgMenu && menuMsg && (
        <ChatMsgMenu
          style={msgMenu.style}
          onShareDM={() =>
            shareViaDM({
              title: `@${menuMsg.username}`,
              subtitle: "Live Chat",
              avatarUrl: menuMsg.avatarUrl ?? undefined,
              message: `"${menuMsg.body}" — @${menuMsg.username} in Live Chat`,
            })
          }
          onClose={() => setMsgMenu(null)}
        />
      )}
      {dmModal}
    </div>
  );
}

/* ── Stage Chat tab (Max AI + on-stage members) ──────────────────────── */

// The ⋯ trigger on each chat message. Reports its on-screen rect to the
// parent so the SINGLE shared menu can anchor next to it (open up / down
// depending on room) — mirroring ContentSlot's openMenuAt so it is never
// clipped by the messages' overflow-y-auto scroller.
function MsgMenuButton({
  active,
  onOpen,
}: {
  active: boolean;
  onOpen: (rect: DOMRect) => void;
}) {
  return (
    <button
      type="button"
      onClick={(e) => onOpen(e.currentTarget.getBoundingClientRect())}
      aria-haspopup="menu"
      aria-expanded={active}
      aria-label="Message options"
      className={cn(
        "h-7 w-7 shrink-0 -mr-1 rounded-full inline-flex items-center justify-center transition",
        active
          ? "bg-ink-700 text-white"
          : "text-ink-400 hover:text-white hover:bg-ink-800"
      )}
    >
      <MoreVertical size={16} />
    </button>
  );
}

// The single per-message action menu, styled to match ContentSlot's
// CardActionSheet + the Decks drawer's card menu. Anchored via `style` (panel
// coordinates) and rendered OUTSIDE the scroll container so it is never clipped.
// Shared by the Live + Stage chat tabs.
//
// Send via DM is the one WIRED action (the real recipient picker +
// conversations API via useShareDM). The old Post / Quote Post / React / Pin /
// Overlay items are HIDDEN until their engines (ReactStudioLauncher, the posts
// API, the room pin/overlay state) are wired into the room — unwired items that
// silently closed the menu read as broken.
function ChatMsgMenu({
  style,
  onShareDM,
  onClose,
  isPrivate = false,
}: {
  style: CSSProperties;
  /** Opens the real Share-via-DM modal pre-loaded with this message. */
  onShareDM: () => void;
  onClose: () => void;
  /** Stage-only ("Private") note — forwarding it off the stage would defeat
   *  the visibility the sender chose, so the DM action is withheld and the
   *  menu says why instead of silently offering it. */
  isPrivate?: boolean;
}) {
  return (
    <>
      <div className="absolute inset-0 z-40" onClick={onClose} aria-hidden />
      <div
        role="menu"
        className="absolute z-50 min-w-[184px] rounded-xl border border-white/15 shadow-2xl py-1"
        style={{ ...style, background: "#242429" }}
      >
        {isPrivate ? (
          <p className="px-3 py-2 text-[12.5px] font-semibold leading-snug text-ink-400">
            Private note — stage only
          </p>
        ) : (
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              onShareDM();
              onClose();
            }}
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

export function StageChatTab({
  currentUser,
  canPost,
  open,
  bag,
  streamId = null,
}: {
  currentUser: CurrentUser;
  canPost: boolean;
  open: boolean;
  /** The real stream id — see ChatDrawer's `stageStreamId`. */
  streamId?: string | null;
  /** The drawer shell's checkpoint — see LiveChatTab. Unlike the live chat,
   *  THIS log is component state, so without the bag closing the drawer would
   *  throw the whole stage conversation away. */
  bag?: StickyBag;
}) {
  const demo = useRoomDemoFurniture();
  const [messages, setMessages] = useStickyState<StageMsg[]>(
    bag,
    "stage.messages",
    demo ? DEMO_SEED_STAGE : []
  );
  const [draft, setDraft] = useStickyState(bag, "stage.draft", "");
  // Old stage-chat mechanic: each message is Public (Max replies) or Private
  // (stage-only, rendered blue, Max stays silent).
  const [visibility, setVisibility] = useStickyState<"public" | "private">(
    bag,
    "stage.visibility",
    "public"
  );
  const [visMenuOpen, setVisMenuOpen] = useState(false);

  // ⚠️ PUSH THE AUTHORITATIVE PRIVATE STATE INTO THE VOICE LAYER.
  // This control is the source of truth for "Max stays silent", but until now
  // it only decided whether the CHAT rendered a reply — the voice layer had no
  // idea it existed, so the Super Chat read-aloud path kept talking straight
  // through private mode. `setVoiceGate` is the one place that answers "may Max
  // speak?", and flipping to private cancels anything mid-utterance.
  //
  // On teardown we clear OUR axis rather than blanket-unsilencing: leaving
  // privateMode stuck true would mute Max everywhere once this drawer closed.
  useEffect(() => {
    setVoiceGate({ privateMode: visibility === "private" });
  }, [visibility]);
  // ⚠️ WHO RELEASES THE GATE. This tab now unmounts every time the drawer
  // finishes sliding shut, and a merely-closed drawer must NOT un-silence Max
  // behind the host's back — so when the drawer shell is there (it passes a
  // bag), IT owns the release and clears the axis when the room goes away.
  // Standalone (the review catalog, no bag) this tab is the only owner, so it
  // keeps the original unmount cleanup.
  useEffect(() => {
    if (bag) return;
    return () => setVoiceGate({ privateMode: false });
  }, [bag]);
  // Mic = Max speech-to-speech. Real STT/TTS lives in the room (useStageVoice
  // + speakText); the preview toggles a listening state so the flow reads.
  const [listening, setListening] = useStickyState(bag, "stage.listening", false);
  // A single shared per-message ⋯ menu: which message it belongs to + where to
  // anchor it (panel coordinates). One state ⇒ opening one closes any other in
  // a single click, and rendering it at the panel level dodges the scroll clip.
  const [msgMenu, setMsgMenu] = useState<{
    id: string;
    style: CSSProperties;
  } | null>(null);
  // Real DM share (recipient picker + conversations API).
  const { shareViaDM, dmModal } = useShareDM();
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const isPrivate = visibility === "private";
  // Same deal as the Live tab: this tab is unmounted while the drawer is
  // closed, so the reader's offset is parked in the shell's bag.
  const onScroll = useStickyScrollTop(bag, "stage.scroll", scrollRef, "bottom");

  const scrolledOnce = useRef(false);
  useEffect(() => {
    if (!scrolledOnce.current) {
      scrolledOnce.current = true;
      return;
    }
    const el = scrollRef.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
  }, [messages.length, listening]);
  // Deliberately NOT sticky — a stale menu anchored to an outdated rect must
  // never come back on reopen.
  useEffect(() => {
    if (!open) setMsgMenu(null);
  }, [open]);

  // Anchor the action menu next to the tapped ⋯ button, in panel coordinates,
  // flipping up or down based on available room (same math as ContentSlot's
  // openMenuAt) so it is never clipped by the messages scroller.
  const openMsgMenuAt = (id: string, rect: DOMRect) => {
    const panel = panelRef.current;
    // Single-item menu (~44px); slight over-estimate just flips it up earlier.
    const menuH = 56;
    let style: CSSProperties = { right: 8, top: 8 };
    if (panel) {
      const p = panel.getBoundingClientRect();
      // Effective render scale: the docked room scales the whole panel, so
      // rect deltas arrive in scaled viewport px while this style applies in
      // the panel's local px — divide deltas (not local constants) by s.
      const s = panel.offsetWidth ? p.width / panel.offsetWidth : 1;
      const openUp = rect.bottom + menuH * s > p.bottom;
      style = {
        right: Math.max(6, (p.right - rect.right) / s),
        top: openUp
          ? Math.max(6, (rect.top - p.top) / s - menuH - 4)
          : (rect.bottom - p.top) / s + 4,
      };
    }
    setMsgMenu({ id, style });
  };

  // ── Send (D10, founder 2026-12-11: "wire everything now") ─────────────
  // This appended the host's line and then a CANNED Max line ("Got it —
  // every stage member can see this…") that no model wrote
  // (sweep-dead-clicks-10). In a real space (`streamId`) the line now goes to
  // POST /api/streams/[id]/max-stage-chat — the route the Max stage drawer
  // uses — and what shows is what the server answered: the host's message as
  // it was broadcast to the stage, and Max's REAL reply (none for a private
  // note, which Max never answers). Both come from this authenticated
  // response, never from the public broadcast channel, so nothing anyone else
  // can publish on that channel is rendered here (authz-social-routes-03 is
  // about that receiver). A refusal is said in a toast and nothing is shown
  // as sent. Demo furniture (no stream) keeps its local exchange.
  const [sending, setSending] = useState(false);
  const send = () => {
    const body = draft.trim();
    if (!body) return;
    const priv = isPrivate;
    const viaSTT = listening;
    if (streamId) {
      if (sending) return;
      setSending(true);
      void (async () => {
        try {
          const res = await fetch(
            `/api/streams/${encodeURIComponent(streamId)}/max-stage-chat`,
            {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ body, private: priv, viaSTT }),
            }
          );
          const data = (await res.json().catch(() => null)) as {
            ok?: boolean;
            dedupeSkipped?: boolean;
            message?: string;
            error?: string;
            userMessage?: {
              id?: string;
              body?: string;
              senderUsername?: string;
              senderDisplayName?: string | null;
              role?: StageMsg["role"];
              viaSTT?: boolean;
              private?: boolean;
            };
            reply?: { id?: string; body?: string } | null;
          } | null;
          if (!res.ok || !data?.ok) {
            flashItemToast(
              res.status === 429 && data?.message
                ? data.message
                : res.status === 401
                  ? "Sign in to use Stage Chat."
                  : res.status === 403
                    ? "Only people on stage can use Stage Chat."
                    : "Couldn't send to the stage — try again."
            );
            return;
          }
          setDraft("");
          // The same line sent twice in a row is dropped by the route.
          if (data.dedupeSkipped) return;
          const u = data.userMessage;
          const next: StageMsg[] = [];
          if (u?.id && typeof u.body === "string") {
            next.push({
              id: u.id,
              kind: "user",
              body: u.body,
              senderUsername: u.senderUsername ?? currentUser.username,
              senderDisplayName: u.senderDisplayName ?? null,
              senderAvatarUrl: currentUser.avatarUrl,
              role: u.role ?? "host",
              badges: currentUser.badges,
              private: !!u.private,
              viaSTT: !!u.viaSTT,
            });
          }
          const r = data.reply;
          if (r?.id && typeof r.body === "string" && r.body) {
            next.push({ id: r.id, kind: "max", body: r.body });
          }
          if (next.length) setMessages((m) => [...m, ...next]);
        } catch {
          flashItemToast("Couldn't reach Sigma. Check your connection and try again.");
        } finally {
          setSending(false);
        }
      })();
      return;
    }
    const base = messages.length;
    setMessages((m) => [
      ...m,
      {
        id: `su-${base}`,
        kind: "user",
        body,
        senderUsername: currentUser.username,
        senderDisplayName: currentUser.username,
        senderAvatarUrl: currentUser.avatarUrl,
        role: "host",
        badges: currentUser.badges,
        private: priv,
        viaSTT,
      },
    ]);
    setDraft("");
    // Demo furniture only: Max replies ONLY to public messages — private
    // notes stay stage-only (in a real space this is the /max-stage-chat
    // LLM + speakText TTS, above).
    if (!priv) {
      setMessages((m) => [
        ...m,
        {
          id: `sm-${base}`,
          kind: "max",
          body: "Got it — every stage member can see this. Want me to pin the key point or say it aloud to the room?",
        },
      ]);
    }
  };

  return (
    <div ref={panelRef} className="relative flex-1 min-h-0 flex flex-col">
      {/* The Max-AI identity now lives in the drawer's top-left header (same eye
          line as the tab icons), so the messages begin right at the top here. */}
      <div
        ref={scrollRef}
        onScroll={onScroll}
        className="flex-1 min-h-0 overflow-y-auto px-3 pt-2 pb-2 space-y-3"
      >
        {messages.map((m) =>
          m.kind === "max" ? (
            <div key={m.id} className="relative flex items-start gap-2 pr-2">
              <span
                className="shrink-0 inline-flex items-center justify-center"
                style={{
                  filter: "brightness(1.25) saturate(2.4) contrast(1.25)",
                }}
              >
                <MaxOrb size={32} glow breathing />
              </span>
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-1.5 text-[11px] font-bold leading-tight">
                  <MaxIdentityName className="text-[11px] font-extrabold leading-tight" />
                  <VerifiedCheck size={16} title="Sigma — verified Co-Pilot" />
                  <DeltaChip title="Sigma" />
                  <span className="text-[11px] font-normal text-white/55 ml-1.5">
                    @maxai
                  </span>
                </div>
                <div className="text-[14px] text-ink-100 leading-snug whitespace-pre-wrap break-words">
                  {m.body}
                </div>
              </div>
              <MsgMenuButton
                active={msgMenu?.id === m.id}
                onOpen={(rect) => openMsgMenuAt(m.id, rect)}
              />
            </div>
          ) : (
            <div key={m.id} className="relative flex items-start gap-2 pr-2">
              <Avatar
                src={m.senderAvatarUrl ?? undefined}
                alt={m.senderDisplayName ?? m.senderUsername ?? "user"}
                size={32}
                className="shrink-0"
              />
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-1.5 text-[11px] font-bold leading-tight">
                  <span className="truncate text-white font-extrabold">
                    {m.senderDisplayName ?? m.senderUsername}
                  </span>
                  {m.role === "host" && (
                    <VerifiedCheck size={16} title="Host" />
                  )}
                  {m.role === "cohost" && <DeltaChip title="Co-host" />}
                  {m.badges && m.badges.length > 0 && (
                    <BadgeRow badges={m.badges} size={14} max={2} />
                  )}
                  <span className="text-[11px] font-normal text-white/55 ml-1.5 truncate">
                    @{m.senderUsername}
                  </span>
                  {m.viaSTT && (
                    <span className="inline-flex items-center text-green-300/70 shrink-0">
                      <Mic size={10} />
                    </span>
                  )}
                  {m.private && (
                    <span
                      className="inline-flex items-center text-[9px] uppercase tracking-widest font-extrabold text-blue-300 ml-1"
                      style={{ textShadow: "0 0 4px rgba(96,165,250,0.65)" }}
                    >
                      Private
                    </span>
                  )}
                </div>
                <div
                  className={cn(
                    "text-[14px] leading-snug whitespace-pre-wrap break-words",
                    m.private ? "text-blue-300" : "text-ink-100"
                  )}
                  style={
                    m.private
                      ? { textShadow: "0 0 6px rgba(96,165,250,0.35)" }
                      : undefined
                  }
                >
                  {m.body}
                </div>
              </div>
              <MsgMenuButton
                active={msgMenu?.id === m.id}
                onOpen={(rect) => openMsgMenuAt(m.id, rect)}
              />
            </div>
          )
        )}

        {/* Speech-to-speech listening indicator — shown while the mic is on. */}
        {listening && (
          <div className="flex items-center gap-2 pr-2">
            <Avatar
              src={currentUser.avatarUrl ?? undefined}
              alt={currentUser.username}
              size={24}
              className="shrink-0"
            />
            <span className="text-[11px] font-extrabold uppercase tracking-wider text-green-300">
              Listening · @{currentUser.username}
            </span>
            <span className="flex items-center gap-1">
              {[0, 1, 2].map((i) => (
                <span
                  key={i}
                  className="h-1.5 w-1.5 rounded-full bg-green-400 animate-pulse"
                  style={{ animationDelay: `${i * 180}ms` }}
                />
              ))}
            </span>
          </div>
        )}
      </div>

      {canPost ? (
        <div className="shrink-0 border-t border-zinc-800 bg-ink-800 px-2 py-2">
          <div className="flex items-center gap-2">
            {/* Public / Private dropdown — Private = stage-only, blue, no Max. */}
            <div className="relative shrink-0">
              <button
                type="button"
                onClick={() => setVisMenuOpen((v) => !v)}
                aria-haspopup="menu"
                aria-expanded={visMenuOpen}
                className={cn(
                  "h-11 px-2.5 rounded-full border inline-flex items-center gap-1 text-[12px] font-bold transition",
                  isPrivate
                    ? "border-blue-400/60 text-blue-300 bg-blue-500/10"
                    : "border-zinc-700 text-ink-200 bg-zinc-800 hover:text-white"
                )}
              >
                {isPrivate ? "Private" : "Public"}
                <ChevronDown size={13} />
              </button>
              {visMenuOpen && (
                <>
                  <div
                    className="fixed inset-0 z-10"
                    onClick={() => setVisMenuOpen(false)}
                    aria-hidden
                  />
                  <div
                    role="menu"
                    className="absolute bottom-full mb-1 left-0 z-20 min-w-[176px] rounded-lg border border-ink-700 bg-ink-800 shadow-2xl py-1"
                  >
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setVisibility("public");
                        setVisMenuOpen(false);
                      }}
                      className="w-full text-left px-3 py-1.5 hover:bg-ink-700 transition"
                    >
                      <div className="text-[12px] font-bold text-white">
                        Public
                      </div>
                      <div className="text-[10px] text-ink-400">
                        Everyone on stage · Max replies
                      </div>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setVisibility("private");
                        setVisMenuOpen(false);
                      }}
                      className="w-full text-left px-3 py-1.5 hover:bg-ink-700 transition"
                    >
                      <div className="text-[12px] font-bold text-blue-300">
                        Private
                      </div>
                      <div className="text-[10px] text-ink-400">
                        Stage-only · Max stays silent
                      </div>
                    </button>
                  </div>
                </>
              )}
            </div>
            {/* Mic — toggle Max AI speech-to-speech voice mode on/off
                (green glow + listening indicator while active). */}
            <button
              type="button"
              onClick={() => setListening((v) => !v)}
              aria-pressed={listening}
              aria-label={
                listening ? "Turn off Max voice mode" : "Talk to Max (voice)"
              }
              title="Talk to Max — speech to speech"
              className={cn(
                "h-11 w-11 shrink-0 rounded-full inline-flex items-center justify-center border transition",
                listening
                  ? "bg-green-500/25 border-green-400 text-green-100"
                  : "bg-zinc-800 border-zinc-700 text-ink-300 hover:text-white"
              )}
              style={
                listening
                  ? {
                      boxShadow:
                        "0 0 8px rgba(74,222,128,0.55), 0 0 16px rgba(74,222,128,0.3)",
                    }
                  : undefined
              }
            >
              <Mic size={18} />
            </button>
            <input
              type="text"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") send();
              }}
              placeholder={
                isPrivate ? "Private note to the stage…" : "Ask Max…"
              }
              className={cn(
                "flex-1 h-11 rounded-full border px-4 text-white text-sm placeholder:text-zinc-400 focus:outline-none transition",
                isPrivate
                  ? "bg-blue-500/10 border-blue-400/50 focus:border-blue-300"
                  : "bg-zinc-800 border-zinc-700 focus:border-white"
              )}
            />
            <button
              type="button"
              aria-label="Send message"
              disabled={!draft.trim() || sending}
              aria-busy={sending || undefined}
              onClick={send}
              className="h-11 w-11 shrink-0 rounded-full bg-white text-black inline-flex items-center justify-center hover:bg-zinc-100 active:scale-95 transition disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <Send size={18} />
            </button>
          </div>
        </div>
      ) : (
        <div className="shrink-0 px-3 py-3 text-center text-[11px] text-ink-400 border-t border-white/10">
          Only hosts, co-hosts, and speakers can post to stage chat.
        </div>
      )}

      {/* Single shared per-message ⋯ menu, anchored in panel coordinates. */}
      {msgMenu &&
        (() => {
          const m = messages.find((x) => x.id === msgMenu.id);
          if (!m) return null;
          const uname = m.kind === "max" ? "maxai" : (m.senderUsername ?? "user");
          return (
            <ChatMsgMenu
              style={msgMenu.style}
              onShareDM={() =>
                shareViaDM({
                  title: `@${uname}`,
                  subtitle: "Stage Chat",
                  avatarUrl: m.senderAvatarUrl ?? undefined,
                  message: `"${m.body}" — @${uname} in Stage Chat`,
                })
              }
              isPrivate={!!m.private}
              onClose={() => setMsgMenu(null)}
            />
          );
        })()}
      {dmModal}
    </div>
  );
}

/* ── Requests tab (host / co-host only) ──────────────────────────────── */

/* ── Broadcast — the OCV channel row. SCAFFOLD, UI ONLY ───────────────────
 *
 * ⚠️ NOTHING HERE IS WIRED, ON PURPOSE. No scene change, no overlay appears.
 * Each button flashes the house bottom-centre toast chip (flashItemToast)
 * saying so, and changes NO room state. The "Preview" pill in the section
 * header says the same thing on the surface. This exists so the shape of the
 * control set can be reviewed and moved.
 *
 * WHAT USED TO BE HERE. Three source chips — Camera / Screen Share / Split
 * View — sat above the OCV row under a "Sources" sub-label. They are GONE
 * (array, markup, icons and label), leaving the four OCV buttons as the whole
 * of Broadcast. With only one row left, the "Sigma overlays" sub-label went
 * too: it was there to stop the second row reading as four more sources, and
 * with the sources gone it only separated the header from the buttons the
 * founder asked to sit DIRECTLY under it. The section header now names the
 * one thing in the section.
 *
 * PLACEMENT: the TOP of the Requests (raised-hand) panel — the host-only,
 * stage-management side of the drawer — above the Current Stage roster.
 *
 * AUDIENCE GATING BY CONSTRUCTION: <RequestsTab/> only ever renders inside
 * `{tab === "requests" && isHost && …}`, the Requests tab button is itself
 * `show: isHost`, and a role change force-redirects the tab back to "live".
 * So for an audience member these nodes are NOT IN THE DOM AT ALL — they are
 * not merely aria-hidden / pointer-events:none, so there is no tab-order leak
 * of the kind a previous round shipped.
 */
function BroadcastSceneStrip() {
  // The host's switch, from the shared store the ⋯ → Overlays page writes.
  // OFF by default — the buttons appear only once the host turns Sigma
  // overlays on, which is the whole point of the gate.
  const { enabled: sigmaOverlaysOn } = useSigmaOverlaysEnabled();

  return (
    <div className="px-3 pt-2 pb-2.5 border-b border-white/10">
      {/* Section label — same recipe as "Incoming Requests" below, plus an
          honest "Preview" pill (the house Off-state pill shape). */}
      <div className="flex items-center justify-between pb-1.5">
        <span className="text-[11px] uppercase tracking-widest font-extrabold text-ink-300">
          Broadcast
        </span>
        <span
          title="Scaffold — these controls are not wired yet."
          className="inline-flex items-center justify-center h-5 px-2 rounded-full bg-ink-800 text-ink-400 border border-ink-700 text-[10px] font-extrabold uppercase tracking-wider"
        >
          Preview
        </span>
      </div>

      {/* ── Sigma overlay channels — OCV 1..4 ──────────────────────────────
          GATED: rendered only when the host has switched Sigma overlays on in
          ⋯ → Overlays. Off, the buttons are ABSENT — not hidden, not disabled
          — so nothing is left in the DOM or the tab order.

          ⚠️ INERT BY CONSTRUCTION. Each button's onClick flashes the house
          toast and does nothing else: it sets no state, calls no prop, and
          this component takes no props at all, so there is no room state it
          could reach. The four Sigma-designed overlays these will map to do
          not exist yet.

          The colours come from OCV_CHANNELS, the SAME array the room's ⋯ →
          Overlays page reads for Presets 1–4 — so the dot beside "OCV 1" here
          and the dot beside "Preset 1" there are literally the same value. The
          SURFACE carries no colour at all: a black gradient (the room's own
          "gradient black" fill) behind a neutral white/10 hairline, with the
          channel colour on exactly two things, the dot and the label. */}
      {sigmaOverlaysOn ? (
        <div className="flex items-center gap-1.5">
          {OCV_CHANNELS.map((ch) => (
            <button
              key={ch.id}
              type="button"
              onClick={() => flashItemToast(ocvScaffoldHint(ch))}
              title={ocvScaffoldHint(ch)}
              aria-label={ch.title}
              style={{ backgroundImage: OCV_SURFACE_GRADIENT }}
              className={cn(OCV_BUTTON_BASE, ch.text)}
            >
              <span
                aria-hidden
                className={cn("h-2 w-2 shrink-0 rounded-full", ch.dot)}
              />
              <span className="truncate">{ch.label}</span>
            </button>
          ))}
        </div>
      ) : (
        /* One dim line so the empty section is explained and the switch is
           findable — the drawer's own muted-hint recipe, not a new one. It is
           NOT a control and it disappears the moment the switch goes on, so
           nothing ever sits between the header and the OCV row. */
        <div className="text-[11px] text-ink-500 italic">
          Sigma overlays are off — turn them on in ⋯ → Overlays.
        </div>
      )}
    </div>
  );
}

export function RequestsTab({
  requests,
  stage,
  speakerCount,
  cohostCount,
  videoCount,
  onAccept,
  onDecline,
  onToggleCohost,
  onToggleVideo,
  onToggleMute,
  onRemoveFromStage,
  onKick,
  onBan,
  canBan = false,
}: {
  requests: SpeakRequest[];
  stage: StageParticipant[];
  speakerCount: number;
  cohostCount: number;
  videoCount: number;
  onAccept: (userId: string, kind: SpeakRequest["kind"]) => void;
  onDecline: (userId: string) => void;
  onToggleCohost: (userId: string) => void;
  onToggleVideo: (userId: string) => void;
  onToggleMute: (userId: string) => void;
  onRemoveFromStage: (userId: string) => void;
  /** Eject the connection. They may rejoin — see the confirm copy. */
  onKick: (userId: string) => void;
  /** Eject AND bar them from this space for good. */
  onBan: (userId: string) => void;
  /** CREATOR-ONLY, and it gates BOTH destructive controls (kick + ban).
   *
   *  Everyone in this roster holds a StreamHost row, and `StreamHost` IS the
   *  co-host row in this schema — so every row here is a PEER moderator, and
   *  the server refuses a co-host moderating a peer by any verb (see the
   *  permission-model note in api/streams/[id]/moderation/route.ts). A Kick
   *  button shown to a co-host here would therefore 403 on every row it could
   *  possibly be pointed at.
   *
   *  Not rendered at all rather than rendered-and-disabled: a disabled Ban
   *  implies "someone here can do this to you" in a list where everyone
   *  present is a potential target. */
  canBan?: boolean;
}) {
  const sorted = [...requests].sort((a, b) => b.requestedAt - a.requestedAt);
  const speakersFull = speakerCount >= MAX_SPEAKERS;
  const cohostsFull = cohostCount >= MAX_COHOSTS;
  const videoFull = videoCount >= MAX_VIDEO_GUESTS;

  return (
    <div className="flex-1 min-h-0 overflow-y-auto">
      {/* ── Section 0 — Broadcast scene controls (SCAFFOLD, nothing wired) ── */}
      <BroadcastSceneStrip />

      {/* ── Section 1 — Current Stage roster. Its "Current Stage" heading + the
          capacity counts now live on the drawer header's eyeline (see the
          requests-tab header block), so the roster starts here directly. ── */}
      {stage.length === 0 ? (
        <div className="px-4 py-3 text-center text-[12px] text-ink-500 italic">
          No one on stage yet.
        </div>
      ) : (
        <ul className="pb-1">
          {stage.map((p) => (
            <li
              key={p.host.userId}
              className="px-3 py-2 flex items-center gap-2 border-b border-white/5"
            >
              <Avatar
                src={p.host.avatarUrl}
                alt={p.host.username}
                size={32}
                className="shrink-0 ring-1 ring-white/15"
              />
              <div className="flex-1 min-w-0 flex items-center gap-1.5">
                <span className="text-[13px] font-bold text-white truncate">
                  @{p.host.username}
                </span>
                {p.host.badges && p.host.badges.length > 0 && (
                  <BadgeRow badges={p.host.badges} size={12} max={2} />
                )}
              </div>
              {/* Compact icon controls — all on one line; active = highlighted. */}
              <div className="flex items-center gap-1 shrink-0">
                {/* Speaker — the base role (always active). Tap to take them
                    off the stage (demote back to the audience). */}
                <StageIcon
                  active
                  label="Speaker — tap to remove from stage"
                  onClick={() => onRemoveFromStage(p.host.userId)}
                >
                  <AudioLines size={14} />
                </StageIcon>
                {/* Co-Host — promote / demote. */}
                <StageIcon
                  active={p.cohost}
                  disabled={!p.cohost && cohostsFull}
                  label={
                    p.cohost
                      ? "Demote to Speaker"
                      : cohostsFull
                        ? `Co-Host (max ${MAX_COHOSTS})`
                        : "Promote to Co-Host"
                  }
                  onClick={() => onToggleCohost(p.host.userId)}
                >
                  <Star size={14} />
                </StageIcon>
                {/* Video — add / remove; a small + hint when off. */}
                <StageIcon
                  active={p.video}
                  disabled={!p.video && videoFull}
                  plus={!p.video && !videoFull}
                  label={
                    p.video
                      ? "Remove from video"
                      : videoFull
                        ? `Video (max ${MAX_VIDEO_GUESTS})`
                        : "Add to video"
                  }
                  onClick={() => onToggleVideo(p.host.userId)}
                >
                  <Video size={14} />
                </StageIcon>
                {/* Mute — shows the muted state (red). */}
                <StageIcon
                  active={p.muted}
                  danger
                  label={p.muted ? "Unmute mic" : "Mute mic"}
                  onClick={() => onToggleMute(p.host.userId)}
                >
                  {p.muted ? <MicOff size={14} /> : <Mic size={14} />}
                </StageIcon>
                {/* Remove from stage entirely — a DEMOTION. They stay in the
                    room as a listener; this is not a kick. */}
                <StageIcon
                  active={false}
                  destructive
                  label="Remove from stage"
                  onClick={() => onRemoveFromStage(p.host.userId)}
                >
                  <UserMinus size={14} />
                </StageIcon>
                {/* ── KICK ───────────────────────────────────────────────
                    Ejects them from the room. Confirmed, because unlike every
                    control to its left this one is not reversible by tapping
                    it again, and the copy states the one thing a moderator
                    will otherwise assume wrongly: a kick does NOT stop them
                    coming back. */}
                {canBan && (
                  <StageIcon
                    active={false}
                    destructive
                    label="Kick from room (they can rejoin)"
                    onClick={() => {
                      if (
                        window.confirm(
                          `Kick @${p.host.username} from the room?\n\nThey will be disconnected immediately, but nothing stops them rejoining. Use Ban to keep them out.`
                        )
                      )
                        onKick(p.host.userId);
                    }}
                  >
                    <LogOut size={14} />
                  </StageIcon>
                )}
                {/* ── BAN — creator only, see canBan ─────────────────────── */}
                {canBan && (
                  <StageIcon
                    active={false}
                    destructive
                    label="Ban from this space"
                    onClick={() => {
                      if (
                        window.confirm(
                          `Ban @${p.host.username} from this space?\n\nThey will be disconnected and refused entry if they try to rejoin. You can undo this from the ban list.`
                        )
                      )
                        onBan(p.host.userId);
                    }}
                  >
                    <Ban size={14} />
                  </StageIcon>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

      {/* ── Section 2 — Incoming Requests (below) ─────────────────────── */}
      <div className="flex items-center justify-between px-3 pt-3 pb-1.5 border-t border-white/10">
        <span className="text-[11px] uppercase tracking-widest font-extrabold text-ink-300">
          Incoming Requests
        </span>
        {sorted.length > 0 && (
          <span className="text-[11px] tabular-nums font-bold text-green-300">
            {sorted.length}
          </span>
        )}
      </div>
      {sorted.length === 0 ? (
        <div className="px-4 pb-4 text-center text-[12px] text-ink-500 italic">
          No pending requests.
        </div>
      ) : (
        <ul className="pb-2">
          {sorted.map((r) => (
            <li
              key={r.userId}
              className="px-3 py-2 flex items-center gap-2.5 border-b border-white/5"
            >
              <Avatar
                src={r.avatarUrl}
                alt={r.username}
                size={38}
                className="shrink-0 ring-1 ring-white/20"
              />
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-1.5">
                  <span
                    aria-hidden
                    className="inline-block h-2 w-2 rounded-full bg-green-400 shrink-0"
                    style={{
                      boxShadow:
                        "0 0 6px rgba(74, 222, 128, 0.85), 0 0 12px rgba(74, 222, 128, 0.45)",
                    }}
                  />
                  <span className="text-[13px] font-bold text-white truncate">
                    @{r.username}
                  </span>
                  {r.badges && r.badges.length > 0 && (
                    <BadgeRow badges={r.badges} size={12} max={2} />
                  )}
                </div>
                <div className="text-[11px] text-ink-400 truncate">
                  {r.kind === "video"
                    ? "wants to join video"
                    : "wants to speak"}
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => onDecline(r.userId)}
                  className="h-8 px-2.5 rounded-md border border-ink-600 text-ink-200 text-[11px] font-bold uppercase tracking-wider hover:bg-ink-800 transition"
                >
                  Decline
                </button>
                {/* Accept — grants what the row SAYS was asked for: a "wants
                    to join video" request lands on stage WITH video (it used
                    to be silently downgraded to audio, since r.kind was never
                    read here), so it is gated on the video ceiling too. Other
                    role changes still happen in Current Stage above. */}
                <button
                  type="button"
                  disabled={speakersFull || (r.kind === "video" && videoFull)}
                  onClick={() => onAccept(r.userId, r.kind)}
                  title={
                    speakersFull
                      ? `Stage full (max ${MAX_SPEAKERS})`
                      : r.kind === "video" && videoFull
                        ? `Video full (max ${MAX_VIDEO_GUESTS})`
                        : r.kind === "video"
                          ? "Accept to video"
                          : "Accept as Speaker"
                  }
                  className="h-8 px-2.5 rounded-md bg-green-500 hover:bg-green-400 text-black text-[11px] font-extrabold uppercase tracking-wider transition disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  Accept
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/* ── Shared bits ─────────────────────────────────────────────────────── */

// The canonical green Σ "Delta" chip (host co-host / Max marker).
function DeltaChip({ title }: { title: string }) {
  return (
    <span
      aria-label={title}
      title={title}
      className="shrink-0 inline-flex items-center justify-center bg-black ring-1 ring-green-400 text-green-300 leading-none"
      style={{
        width: 16,
        height: 16,
        borderRadius: 3,
        boxShadow:
          "0 0 5px rgba(74,222,128,0.5), inset 0 0 3px rgba(74,222,128,0.2)",
      }}
    >
      <SigmaMark
        size={12}
        fill="transparent"
        stroke="transparent"
        glyphFill="currentColor"
        title={title}
      />
    </span>
  );
}

// Compact square-rounded icon toggle for the Current Stage controls. Active =
// highlighted (green, or red when `danger`, e.g. Mute). `plus` shows a small +
// pip — the "add" affordance (Video, when off).
function StageIcon({
  children,
  active,
  danger,
  destructive,
  disabled,
  plus,
  onClick,
  label,
}: {
  children: ReactNode;
  active: boolean;
  danger?: boolean;
  /** A one-shot action (Remove) — ink, red on hover; not a toggle. */
  destructive?: boolean;
  disabled?: boolean;
  plus?: boolean;
  onClick: () => void;
  label: string;
}) {
  return (
    <span className="group relative shrink-0 inline-flex">
      <button
        type="button"
        onClick={onClick}
        disabled={disabled}
        aria-label={label}
        aria-pressed={destructive ? undefined : active}
        className={cn(
          "relative h-7 w-7 rounded-lg inline-flex items-center justify-center border transition disabled:opacity-40 disabled:cursor-not-allowed",
          destructive
            ? "bg-ink-800 border-ink-700 text-ink-400 hover:bg-red-600 hover:text-white hover:border-red-600"
            : active
              ? danger
                ? "bg-rose-500/20 border-rose-500/60 text-rose-300"
                : "bg-green-500/25 border-green-400 text-green-100"
              : "bg-ink-800 border-ink-700 text-ink-400 hover:text-white hover:border-white/30"
        )}
      >
        {children}
        {plus && (
          <span
            aria-hidden
            className="absolute -top-1 -right-1 h-3 w-3 rounded-full bg-green-500 text-black inline-flex items-center justify-center ring-1 ring-ink-900"
          >
            <Plus size={9} strokeWidth={3} />
          </span>
        )}
      </button>
      {/* Hover tooltip — instant, above the icon.
          RIGHT-ALIGNED (right-0), not centred. This is what used to put a
          horizontal scrollbar under the Current Stage roster: the tooltip is
          ALWAYS in the DOM (only `opacity-0`), it is `whitespace-nowrap`, and a
          centred one on the last icon in the row — which sits 12px from the
          drawer's right edge — stuck ~30px past it. Absolutely-positioned boxes
          still count toward an ancestor's scrollable overflow, so the Requests
          panel measured scrollWidth 548 vs clientWidth 518 and, because
          `overflow-y:auto` forces overflow-x from `visible` to `auto`, grew a
          horizontal scrollbar that also ate 6px of the panel's height.
          Anchoring the tooltips to their button's RIGHT edge keeps every one of
          the five controls exactly where it was, fully visible and unclipped,
          and lets the widest label ("Speaker — tap to remove from stage",
          ~190px) grow LEFTWARDS into the row's own empty name space instead of
          off the edge. No overflow:hidden, nothing clipped. */}
      <span className="pointer-events-none absolute bottom-full right-0 mb-1.5 whitespace-nowrap rounded-md bg-black/90 px-2 py-1 text-[10px] font-semibold text-white opacity-0 shadow-lg transition group-hover:opacity-100 z-50">
        {label}
      </span>
    </span>
  );
}

function Composer({
  draft,
  setDraft,
  onSend,
  placeholder,
  reply,
  onCancelReply,
}: {
  draft: string;
  setDraft: (v: string) => void;
  onSend: () => void;
  placeholder: string;
  reply?: { username: string; bodySnippet: string } | null;
  onCancelReply?: () => void;
}) {
  return (
    <div className="shrink-0">
      {reply && (
        <div className="mx-3 mb-2 flex items-start gap-2 rounded-2xl border border-zinc-700 bg-ink-800 px-3 py-2">
          <div className="flex-1 min-w-0">
            <div className="text-[10px] uppercase tracking-widest font-bold text-zinc-400">
              Replying to @{reply.username}
            </div>
            <div className="mt-0.5 text-[12px] text-zinc-300 leading-snug truncate">
              {reply.bodySnippet}
            </div>
          </div>
          <button
            type="button"
            onClick={onCancelReply}
            aria-label="Cancel reply"
            className="shrink-0 h-7 w-7 rounded-full inline-flex items-center justify-center text-zinc-300 hover:text-white hover:bg-zinc-800 transition"
          >
            <X size={14} />
          </button>
        </div>
      )}
      <div
        role="form"
        aria-label="Send a chat message"
        className="flex items-center gap-2 px-3 py-3 border-t border-zinc-800 bg-ink-800"
      >
        <input
          type="text"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") onSend();
          }}
          placeholder={placeholder}
          autoCapitalize="sentences"
          autoCorrect="on"
          className="flex-1 h-11 rounded-xl bg-zinc-800 border border-zinc-700 px-4 text-white text-sm placeholder:text-zinc-400 focus:outline-none focus:border-green-400 transition"
        />
        <button
          type="button"
          aria-label="Send message"
          disabled={!draft.trim()}
          onClick={onSend}
          className="h-11 w-11 shrink-0 rounded-xl bg-green-500 text-black inline-flex items-center justify-center hover:bg-green-400 active:scale-95 transition disabled:opacity-40 disabled:cursor-not-allowed"
        >
          <Send size={18} />
        </button>
      </div>
    </div>
  );
}

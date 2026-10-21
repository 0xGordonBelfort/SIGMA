"use client";

// ChatRoom — the shared Telegram-style room engine behind the Community
// (/c/[mint]) and Syndicate (/s/[id]) chat views. Bubble grammar is the
// DM thread's (ConversationThread), extended Telegram-ward per the
// founder's refinement pass (2026-08-18):
//   • the content column is CAPPED (~40% narrower than the old full-bleed
//     feed) and centered, over a full-bleed space-doodle wallpaper in the
//     house green at ~20% opacity;
//   • the composer is a compact centered RECTANGLE (rounded-xl, h-9) with
//     a paperclip attach menu (Photo / GIF) on the left;
//   • the pinned bar shows ONE pinned message at a time, Telegram-exact:
//     clicking scrolls the feed to that message (with a highlight flash)
//     and cycles to the next pin.
//
// Data comes from one of two places, decided by the room's first answer. A
// room the backend knows fetches and polls /api/rooms/[roomKey]/messages, and
// the server IS its history (THE SEND MODEL, below). A room it does not know
// is the local layer: lib/chat/store's seeded deterministic history (the
// viewer's demo switch, plus plain `next dev`) plus the viewer's own messages
// and pin overrides in localStorage.

import React, {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import {
  AlertTriangle,
  Ban,
  Clapperboard,
  Headphones,
  Heart,
  ImagePlus,
  LineChart,
  Link2,
  Loader2,
  Lock,
  MessageCircleOff,
  MoreHorizontal,
  MoreVertical,
  Paperclip,
  Pin,
  PinOff,
  Plus,
  Send,
  Trash2,
  User,
  UserX,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { Avatar } from "@/components/ui/Avatar";
import {
  appendRoomMessage,
  banRoomUser,
  ensureRoomLivePin,
  ensureRoomTokenPin,
  loadRoomState,
  recordRoomDiamonds,
  recordRoomHeart,
  recordRoomReaction,
  removeRoomMessage,
  seededHeartsFor,
  seedRoomHistory,
  setRoomLivePinHidden,
  setRoomPin,
  setRoomTokenPinHidden,
  type ChatAuthorVM,
  type ChatMessageVM,
} from "@/lib/chat/store";
import {
  EMPTY_FEED,
  UNMEASURED_CLOCK,
  addSend,
  answerSend,
  confirmByCopy,
  copyIdOf,
  discardSend as dropFromFeed,
  dropAuthorRows,
  dropRow,
  forgetLifted,
  freshMemberNotices,
  liftBan,
  makeSend,
  memberNoticeFloor,
  newSendRoute,
  receivePoll,
  replyTargetId,
  requeueSend,
  roomView,
  serialChain,
  settleQueue,
  startPost,
  stillLifted,
  type Feed,
  type HiddenRow,
  type MemberNotice,
  type RoomSettle,
  type ServerClock,
} from "@/lib/chat/sendModel";
import {
  MODERATION_NO_ANSWER,
  ROOM_BANNED,
  ROOM_CHAT_DISABLED,
  ROOM_FETCH_RETRY,
  ROOM_GATE_NOT_MET,
  ROOM_MEMBERS_ONLY,
  ROOM_NO_ACCESS,
  fetchRoomMessagesDetailed,
  isServerMessageId,
  moderateRoomMessage,
  newClientId,
  noticeKindOf,
  sendRoomMessage,
  type RoomBanEntry,
  type RoomFetchDetail,
  type RoomFetchResult,
  type ServerRoomMessage,
} from "@/lib/chat/serverSync";
import { BannedUsersSheet } from "@/components/chat/BannedUsersSheet";
import { seedFrom } from "@/lib/communities/demo";
import { DEMO_MODE } from "@/lib/demoMode";
import { useDemoMode } from "@/components/beta/DemoModeContext";
import { REACTION_EMOJIS } from "@/components/post/ReactionButton";
import { Radio } from "lucide-react";
import { useDiamondRewards } from "@/components/rewards/DiamondRewards";
import { DiamondGlyph } from "@/components/ui/DiamondGlyph";
import { useShareDM } from "@/components/launchpad/useShareDM";
import { useTokenQuote } from "@/components/launchpad/useTokenQuote";
import type { FakeSigmaLaunch } from "@/components/launchpad/fakeLaunches";
import { QuoteStreamModal } from "@/components/streams/QuoteStreamModal";
import { ReactStudioLauncher } from "@/components/post/ReactStudioLauncher";
import { makeReactionSource } from "@/lib/reaction-sources";
import type { ReactionSourceClip } from "@/lib/clip-studio";
import type { StreamShareTarget } from "@/lib/streams/liveTypes";
import { isDemoRoomId } from "@/lib/streams/demoRoomIds";
import { isFixtureMint } from "@/lib/launchpad/fixtureMint";

// The post composer only loads when a pinned message is quoted.
const CreatePostModal = lazy(() =>
  import("@/components/post/CreatePostModal").then((m) => ({
    default: m.CreatePostModal,
  }))
);

/** Plain `next dev` without the beta flag keeps its local seeds (the chat
 *  store's own rule); a beta build follows the viewer's switch alone. A
 *  build constant, not the switch. */
const DEV_SEEDS = !DEMO_MODE && process.env.NODE_ENV === "development";

/** A room that answered "no access" asks again this often while visible
 *  (and at once on the host's join / gate cue). */
const NO_ACCESS_RECHECK_MS = 30_000;
/** A first read that failed for a reason that says nothing (429 / 5xx /
 *  transport) is retried once this soon, before the 6 s poll takes over. */
const FIRST_RETRY_MS = 1_500;
/** The most pages (the rooms API's PAGE = 100 rows each) one restore read
 *  pages through for the rows an unban gave back that are older than the
 *  room's first page — a bound, so a server that never passes them cannot
 *  keep the read going. */
const RESTORE_PAGES = 10;

/** A FIRST read's answer (the mount's, a no-access recheck's): 403
 *  MEMBERS_ONLY and 403 GATE_NOT_MET are plain no access there — this mount
 *  never read the room. Only once the room was readable can either mean the
 *  viewer's membership went. */
function firstRead(
  x: RoomFetchDetail
): Exclude<RoomFetchDetail, typeof ROOM_MEMBERS_ONLY | typeof ROOM_GATE_NOT_MET> {
  return x === ROOM_MEMBERS_ONLY || x === ROOM_GATE_NOT_MET ? ROOM_NO_ACCESS : x;
}

/** Why a send the server refused could not go, where the code says something
 *  the viewer can act on (the "Not sent" line's note). */
function refusalNote(error: string): string | undefined {
  if (error === "JOIN_REQUIRED") return "Join to post here";
  if (error === "RATE_LIMITED") return "Too many messages — wait a moment";
  if (error === "TOO_LONG") return "Too long — 2,000 characters max";
  return undefined;
}

type UserModeration = "warn" | "kick" | "ban";
const MODERATION_VERB: Record<UserModeration, { past: string; base: string }> = {
  warn: { past: "warned", base: "warn" },
  kick: { past: "removed", base: "remove" },
  ban: { past: "banned", base: "ban" },
};

/** The moderation PATCH's refusal, in words — the server's code mapped to
 *  what happened (nothing did) and why. */
function moderationFailureCopy(action: UserModeration, error: string, handle: string): string {
  const who = `@${handle}`;
  switch (error) {
    case "NOT_ADMIN":
      return "Only this room's owner can moderate it.";
    case "CANNOT_MODERATE_OWNER":
      return "The room's owner can't be moderated.";
    case "CANNOT_MODERATE_SELF":
      return "You can't moderate yourself.";
    case "CANNOT_MODERATE_NOTICE":
      return "That's a moderation notice, not a message.";
    case "KICK_NOT_APPLICABLE":
      return "This room has no membership to remove — ban instead.";
    case "NOT_A_MEMBER":
      return `${who} isn't a member any more — there was no one to remove.`;
    case "BAD_REASON":
      return "That reason is too long — 280 characters at most.";
    case "NEED_ONE_MEMBER":
      return `A frat keeps at least one member besides its founder, so ${who} stays.`;
    case "PAYOUTS_NEEDS_3_VERIFIED":
      return `Payouts are on — the roster must keep 3+ Verified members, so ${who} stays.`;
    case "ROSTER_CHANGED":
      return `The roster just changed — nothing was done to ${who}. Try again.`;
    case "RATE_LIMITED":
      return "Too many moderation actions — wait a minute and try again.";
    case "NOT_FOUND":
      return "That message is gone — nothing changed.";
    case "UNAUTHORIZED":
      return "Sign in again to moderate.";
    case "CHAT_DISABLED":
      return "This chat is off.";
    case MODERATION_NO_ANSWER:
      return `No answer from the server — if ${who} was ${MODERATION_VERB[action].past}, the notice will show here.`;
    default:
      return `Couldn't ${MODERATION_VERB[action].base} ${who}.`;
  }
}

/** Room panel tabs (Chat / Chart / Leaderboard) — owned by the host room,
 *  rendered beside the pinned bubble. */
export type RoomPanelMode = "chat" | "chart" | "leaderboard";

const MENU_PANEL_CLASS =
  "z-30 w-[150px] overflow-hidden rounded-xl border border-ink-600 bg-ink-800 py-1 shadow-[0_18px_50px_-20px_rgba(0,0,0,0.9)]";
const MENU_ITEM_CLASS =
  "flex w-full items-center gap-2.5 px-3 py-2 text-left text-[13px] font-semibold text-white transition hover:bg-white/[0.06]";
/** Warn / Kick / Ban while another moderation is still out. */
const MODERATION_BUSY_CLASS =
  "disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent";

function formatTime(ts: number): string {
  return new Date(ts).toLocaleTimeString([], {
    hour: "numeric",
    minute: "2-digit",
  });
}

/** The composer's centered cap — the ONE band that stays narrow
 *  (founder 2026-08-18: the chat area runs full width, the message bar
 *  does not). */
const COMPOSER_COLUMN = "mx-auto w-full max-w-[560px]";

/* ── Space wallpaper — hand-drawn doodle tile (stars, moon, rocket,
      planet) stroked in the house green at ~0.2 alpha. Encoded once;
      repeats behind the feed at full bleed. ── */
const SPACE_TILE_SVG = `<svg xmlns='http://www.w3.org/2000/svg' width='260' height='260' viewBox='0 0 260 260'>
<g fill='none' stroke='rgba(74,222,128,0.20)' stroke-width='1.5' stroke-linecap='round'>
<circle cx='36' cy='40' r='1.6' fill='rgba(74,222,128,0.20)' stroke='none'/>
<circle cx='214' cy='26' r='1.3' fill='rgba(74,222,128,0.18)' stroke='none'/>
<circle cx='120' cy='94' r='1.4' fill='rgba(74,222,128,0.16)' stroke='none'/>
<circle cx='190' cy='170' r='1.6' fill='rgba(74,222,128,0.20)' stroke='none'/>
<circle cx='58' cy='210' r='1.3' fill='rgba(74,222,128,0.18)' stroke='none'/>
<path d='M84 22 l0 8 M80 26 l8 0'/>
<path d='M236 120 l0 7 M232.5 123.5 l7 0'/>
<path d='M20 150 l0 6 M17 153 l6 0'/>
<path d='M150 236 l0 8 M146 240 l8 0'/>
<path d='M172 60 a13 13 0 1 0 10 21 a10 10 0 0 1 -10 -21'/>
<circle cx='60' cy='110' r='11'/>
<ellipse cx='60' cy='110' rx='19' ry='5' transform='rotate(-18 60 110)'/>
<g transform='rotate(38 210 214)'>
<path d='M210 200 q6 8 0 22 q-6 -14 0 -22'/>
<path d='M206 216 l-5 6 M214 216 l5 6'/>
<path d='M210 224 l0 6'/>
</g>
<path d='M96 176 q4 -8 12 -8 q2 -6 9 -6 q7 0 9 6 q8 1 8 8 l-38 0 q0 0 0 0' opacity='0.5'/>
</g>
</svg>`;
const SPACE_TILE_URI = `url("data:image/svg+xml,${encodeURIComponent(SPACE_TILE_SVG)}")`;

/* ── Bubbles (DM grammar) ─────────────────────────────────────────────── */
function TextBubble({ body, mine }: { body: string; mine: boolean }) {
  return (
    <div
      className={cn(
        "max-w-full rounded-2xl px-3.5 py-2 text-[14.5px] leading-snug shadow-sm",
        mine
          ? "rounded-br-md bg-green-500 text-black"
          : // Official two-tone (founder 2026-08-18): charcoal surface +
            // ink-700 hairline — the Create-panel card relationship, so
            // bubbles lift off the ink-900 base instead of sinking flat.
            "rounded-bl-md border border-ink-700/70 bg-ink-800 text-white"
      )}
    >
      <p className="whitespace-pre-wrap break-words">{body}</p>
    </div>
  );
}

function ImageBubble({
  src,
  mine,
  onLoad,
}: {
  src: string;
  mine: boolean;
  /** Fires when the image decodes — the feed re-anchors if it was at the
   *  bottom (an <img> with no reserved height grows the scroller late). */
  onLoad?: () => void;
}) {
  return (
    <div
      className={cn(
        "max-w-[240px] overflow-hidden rounded-2xl border border-ink-700/70 shadow-sm",
        mine ? "rounded-br-md" : "rounded-bl-md"
      )}
    >
      {/* object-contain — a tall meme letterboxes instead of cropping. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={src}
        alt="Shared image"
        onLoad={onLoad}
        className="block max-h-[280px] max-w-full object-contain"
      />
    </div>
  );
}

/* ── One message row ──────────────────────────────────────────────────── */
function MessageRow({
  m,
  newGroup,
  groupEnd,
  highlighted,
  canManage,
  menuOpen,
  onMenu,
  onTogglePin,
  onDelete,
  onWarn,
  onKick,
  onBan,
  moderationBusy = false,
  onReply,
  onShareDm,
  onRetry,
  onDiscard,
  failNote,
  hearts,
  hearted,
  floating,
  onHeart,
  reactions,
  onReact,
  onImageLoad,
}: {
  m: ChatMessageVM;
  newGroup: boolean;
  groupEnd: boolean;
  highlighted: boolean;
  /** Pin / Unpin / Delete in the ⋮ menu (founder 2026-08-18: admin chrome).
   *  The room decides it per row: on a server row it is the SERVER's admin
   *  verdict, never the host's visual grant, so it is never offered where
   *  the PATCH would answer 403. */
  canManage: boolean;
  /** Which menu is open for this row: ⋮ | user moderation | emoji picker. */
  menuOpen: "actions" | "user" | "emoji" | null;
  onMenu: (kind: "actions" | "user" | "emoji" | null) => void;
  onTogglePin: (m: ChatMessageVM) => void;
  onDelete: (m: ChatMessageVM) => void;
  /** Warn / Kick / Ban — passed only where they really act: the server's
   *  moderation PATCH on a server row the server's admin may moderate (see
   *  canModerateServerRow), or the demo walkthrough of a room with no backend
   *  (walkthroughModeration). Absent = no item, no avatar menu. */
  onWarn?: (m: ChatMessageVM) => void;
  onKick?: (m: ChatMessageVM) => void;
  onBan?: (m: ChatMessageVM) => void;
  /** A server moderation is still out: Warn / Kick / Ban show, disabled,
   *  until it answers (the room runs one at a time). */
  moderationBusy?: boolean;
  onReply: (m: ChatMessageVM) => void;
  /** "Send DM" to the author — passed only for a real server row by someone
   *  else (see dmAuthor); absent = no item, never a toast. */
  onShareDm?: (m: ChatMessageVM) => void;
  /** The viewer's own send the server has not confirmed (m.status): Retry
   *  sends it again (only where a send can go), Discard drops it. Absent =
   *  no button. */
  onRetry?: (m: ChatMessageVM) => void;
  onDiscard?: (m: ChatMessageVM) => void;
  /** Why a "Not sent" send could not go, when the room knows (a room this
   *  session may not post in). Absent = no reason shown. */
  failNote?: string;
  hearts: number;
  hearted: boolean;
  floating: number;
  onHeart: (m: ChatMessageVM, el: HTMLElement) => void;
  reactions: Record<string, number>;
  onReact: (m: ChatMessageVM, emoji: string) => void;
  onImageLoad?: () => void;
}) {
  // Long-press (desktop hold or touch) on the heart opens the emoji
  // picker; a completed long-press swallows the click so it doesn't ALSO
  // heart.
  const pressTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const longPressFired = useRef(false);
  // Rows near the TOP of the scroller clip an upward popup, and anchors
  // near the RIGHT edge clip a left-anchored one (overflow-y clips both
  // axes) — measure the room around the anchor at open time against what
  // THIS popup needs and flip whichever side won't fit.
  const [popupPos, setPopupPos] = useState({ down: false, right: false });
  // Ban is two taps: the first arms it ("Confirm ban"), the second bans. It
  // disarms whenever the menu closes.
  const [banArmed, setBanArmed] = useState(false);
  useEffect(() => {
    if (menuOpen !== "user") setBanArmed(false);
  }, [menuOpen]);
  const measureDrop = (el: HTMLElement | null, needAbove: number) => {
    const scroller = el?.closest("[data-chat-scroll]");
    if (!el || !scroller) return;
    const er = el.getBoundingClientRect();
    const sr = scroller.getBoundingClientRect();
    setPopupPos({
      down: er.top - sr.top < needAbove,
      right: sr.right - er.left < 208,
    });
  };
  const startPress = (el: HTMLElement) => {
    longPressFired.current = false;
    pressTimer.current = setTimeout(() => {
      // Measure only when the press COMPLETES — a plain heart tap must
      // not restyle a sibling menu that is reading the shared position.
      longPressFired.current = true;
      measureDrop(el, 130);
      onMenu("emoji");
    }, 450);
  };
  const endPress = () => {
    if (pressTimer.current) clearTimeout(pressTimer.current);
    pressTimer.current = null;
  };
  const mine = m.mine === true;
  if (m.system) {
    // A server notice (its kind) reads as the room's line, tinted by what
    // happened — never as the owner who acted speaking.
    return (
      <div data-msgid={m.id} data-notice={m.notice} className="my-3 flex justify-center">
        <span
          className={cn(
            "rounded-full px-3 py-1 text-[11px] font-bold ring-1 ring-inset",
            m.notice === "ban" || m.notice === "kick"
              ? "bg-rose-500/10 text-rose-300 ring-rose-400/25"
              : m.notice === "warn"
                ? "bg-amber-400/10 text-amber-200 ring-amber-300/25"
                : "bg-green-500/10 text-green-300 ring-green-400/25"
          )}
        >
          {m.text}
        </span>
      </div>
    );
  }
  const canModerateUser = !mine && (onKick !== undefined || onBan !== undefined);
  // ⋮ menu height for the flip measurement: Reply + whatever this row offers.
  const actionCount =
    1 +
    (onShareDm && !mine ? 1 : 0) +
    (canManage ? 2 : 0) +
    (onWarn ? 1 : 0);
  return (
    <div
      data-msgid={m.id}
      className={cn(
        "group/msg flex flex-col rounded-xl px-1.5 transition-colors duration-500",
        // Founder 2026-08-18: ONE rail on desktop — own messages stay
        // LEFT at lg+ (the green bubble is the identity) so the convo
        // never ping-pongs across a wide room; mobile keeps the classic
        // right-side split.
        mine ? "items-end lg:items-start" : "items-start",
        newGroup ? "mt-3" : "mt-0.5",
        highlighted && "bg-green-500/10"
      )}
    >
      <div
        className={cn(
          "flex max-w-[80%] items-end gap-2",
          mine && "flex-row-reverse lg:flex-row"
        )}
      >
        {/* Desktop-only gutter so own bubbles line up with the avatar
            column of everyone else's. */}
        {mine && <span className="hidden w-[26px] shrink-0 lg:block" aria-hidden />}
        {!mine &&
          (newGroup ? (
            <span className="relative">
              {canModerateUser ? (
                <button
                  type="button"
                  onClick={(e) => {
                    measureDrop(e.currentTarget, 130);
                    onMenu(menuOpen === "user" ? null : "user");
                  }}
                  aria-label={`Moderate @${m.handle}`}
                  className="block transition hover:-translate-y-px"
                >
                  <Avatar
                    src={m.avatarUrl}
                    alt={m.displayName}
                    size={26}
                    className="mb-0.5 shrink-0 !rounded-lg"
                  />
                </button>
              ) : (
                <Avatar
                  src={m.avatarUrl}
                  alt={m.displayName}
                  size={26}
                  className="mb-0.5 shrink-0 !rounded-lg"
                />
              )}
              {menuOpen === "user" && (
                <>
                  <button
                    type="button"
                    aria-label="Close menu"
                    onClick={() => onMenu(null)}
                    className="fixed inset-0 z-20 cursor-default"
                    tabIndex={-1}
                  />
                <div
                  role="menu"
                  className={cn(
                    "absolute left-0",
                    popupPos.down ? "top-8" : "bottom-8",
                    MENU_PANEL_CLASS
                  )}
                >
                  {onKick && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => onKick(m)}
                      disabled={moderationBusy}
                      aria-disabled={moderationBusy}
                      className={cn(MENU_ITEM_CLASS, MODERATION_BUSY_CLASS)}
                    >
                      Kick @{m.handle.slice(0, 10)}
                    </button>
                  )}
                  {onBan && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => (banArmed ? onBan(m) : setBanArmed(true))}
                      disabled={moderationBusy}
                      aria-disabled={moderationBusy}
                      className={cn(
                        MENU_ITEM_CLASS,
                        MODERATION_BUSY_CLASS,
                        banArmed ? "bg-rose-500/15 text-rose-200" : "text-rose-300"
                      )}
                    >
                      {banArmed ? "Tap to confirm ban" : `Ban @${m.handle.slice(0, 10)}`}
                    </button>
                  )}
                </div>
                </>
              )}
            </span>
          ) : (
            <span className="w-[26px] shrink-0" aria-hidden />
          ))}
        <div
          className={cn(
            "flex min-w-0 flex-col gap-1",
            mine ? "items-end lg:items-start" : "items-start"
          )}
        >
          {!mine && newGroup && (
            <span className="px-1 text-[11px] font-bold text-ink-300">
              {m.displayName}
            </span>
          )}
          {m.replyTo && (
            <span
              className={cn(
                "max-w-full truncate rounded-lg border-l-2 border-green-400/70 bg-white/[0.04] px-2 py-1 text-[11px] text-ink-300",
                mine && "bg-black/10"
              )}
            >
              <span className="font-bold text-green-300">
                {m.replyTo.displayName}
              </span>{" "}
              {m.replyTo.text}
            </span>
          )}
          <span
            className={cn(
              "relative flex max-w-full flex-col gap-1",
              (m.status === "pending" || m.status === "unknown") && "opacity-70"
            )}
          >
          {m.imageUrl && <ImageBubble src={m.imageUrl} mine={mine} onLoad={onImageLoad} />}
          {m.text.trim() !== "" && <TextBubble body={m.text} mine={mine} />}
          {/* Heart — a corner badge at the bubble's bottom-right
              (founder 2026-08-18). HOLLOW until the viewer hearts it.
              Local flutter per tap; every 25th room tap fires the
              app-wide explosion (see heartMessage). */}
          <span className="absolute -bottom-2.5 -right-2">
          <span className="relative">
          <button
            type="button"
            onClick={(e) => {
              if (longPressFired.current) {
                longPressFired.current = false;
                return;
              }
              onHeart(m, e.currentTarget);
            }}
            onPointerDown={(e) => startPress(e.currentTarget)}
            onPointerUp={endPress}
            onPointerLeave={endPress}
            onContextMenu={(e) => e.preventDefault()}
            aria-pressed={hearted}
            aria-label={
              hearted
                ? `Hearted${hearts > 0 ? ` (${hearts})` : ""} — hold for reactions`
                : `Heart this message${hearts > 0 ? ` (${hearts})` : ""} — hold for reactions`
            }
            className={cn(
              "flex h-6 min-w-6 items-center gap-1 rounded-full border border-ink-700/70 bg-ink-900/90 px-1.5 text-rose-300/80 opacity-0 shadow-sm transition hover:scale-105 hover:text-rose-200 group-hover/msg:opacity-100 [@media(hover:none)]:opacity-100",
              (hearts > 0 || hearted) && "opacity-100",
              hearted && "text-rose-200"
            )}
          >
            <Heart size={13} fill={hearted ? "currentColor" : "none"} strokeWidth={2.25} />
            {hearts > 0 && (
              <span className="text-[11px] font-extrabold tabular-nums">
                {hearts}
              </span>
            )}
          </button>
          {menuOpen === "emoji" && (
            <>
              <button
                type="button"
                aria-label="Close reactions"
                onClick={() => onMenu(null)}
                className="fixed inset-0 z-20 cursor-default"
                tabIndex={-1}
              />
              <div
                role="menu"
                aria-label="React with an emoji"
                // w-max is load-bearing: an absolute box shrink-to-fits
                // against its tiny anchor span otherwise, collapsing the
                // 6 grid tracks to ~1px and piling the emojis up.
                className={cn(
                  "absolute z-30 grid w-max grid-cols-6 gap-0.5 rounded-2xl border border-ink-600 bg-ink-800 p-1.5 shadow-[0_18px_50px_-20px_rgba(0,0,0,0.9)]",
                  popupPos.down ? "top-8" : "bottom-8",
                  popupPos.right ? "right-0" : "left-0"
                )}
              >
                {[...REACTION_EMOJIS, "💎"].map((emoji) => (
                  <button
                    key={emoji}
                    type="button"
                    role="menuitem"
                    onClick={() => onReact(m, emoji)}
                    aria-label={`React ${emoji}`}
                    className="grid h-7 w-7 place-items-center rounded-full text-[15px] transition hover:scale-125 hover:bg-white/10"
                  >
                    {emoji}
                  </button>
                ))}
              </div>
            </>
          )}
          {Array.from({ length: floating }).map((_, i) => (
            <span
              key={i}
              aria-hidden
              className="pointer-events-none absolute left-1 top-0 text-rose-300"
              style={{ animation: "sigma-chat-heart-float 0.9s ease-out forwards" }}
            >
              <Heart size={11} fill="currentColor" />
            </span>
          ))}
        </span>
          </span>
          </span>
          {Object.keys(reactions).length > 0 && (
            <span className={cn("mt-2.5 flex max-w-full flex-wrap gap-1 pr-9", mine && "justify-end lg:justify-start")}>
              {Object.entries(reactions).slice(0, 3).map(([emoji, count]) => (
                <span
                  key={emoji}
                  className="inline-flex items-center gap-0.5 rounded-full bg-white/[0.06] px-1.5 py-0.5 text-[11px] ring-1 ring-inset ring-white/10"
                >
                  {emoji}
                  {count > 1 && (
                    <span className="text-[9px] font-bold tabular-nums text-ink-300">
                      {count}
                    </span>
                  )}
                </span>
              ))}
              {Object.entries(reactions).length > 3 && (
                <span className="inline-flex items-center rounded-full bg-white/[0.06] px-1.5 py-0.5 text-[9px] font-bold tabular-nums text-ink-300 ring-1 ring-inset ring-white/10">
                  +{Object.entries(reactions).length - 3}
                </span>
              )}
            </span>
          )}
        </div>
        <span className="relative mb-1 shrink-0">
          <button
            type="button"
            onClick={(e) => {
              // Tall menus (an admin's runs 4-5 items) need the headroom.
              measureDrop(e.currentTarget, Math.max(140, 40 + 42 * actionCount));
              onMenu(menuOpen === "actions" ? null : "actions");
            }}
            aria-label="Message actions"
            className={cn(
              "grid h-6 w-6 place-items-center rounded-[5px] text-ink-500 opacity-0 transition hover:bg-white/10 hover:text-white focus-visible:opacity-100 group-hover/msg:opacity-100 [@media(hover:none)]:opacity-60",
              (m.pinned || menuOpen === "actions") && "text-green-300 opacity-100"
            )}
          >
            <MoreHorizontal size={13} />
          </button>
          {menuOpen === "actions" && (
            <>
              <button
                type="button"
                aria-label="Close menu"
                onClick={() => onMenu(null)}
                className="fixed inset-0 z-20 cursor-default"
                tabIndex={-1}
              />
            <div
              role="menu"
              className={cn(
                "absolute",
                popupPos.down ? "top-8" : "bottom-8",
                popupPos.right ? "right-0" : "left-0",
                MENU_PANEL_CLASS
              )}
            >
              <button type="button" role="menuitem" onClick={() => onReply(m)} className={MENU_ITEM_CLASS}>
                Reply
              </button>
              {onShareDm && !mine && (
                <button type="button" role="menuitem" onClick={() => onShareDm(m)} className={MENU_ITEM_CLASS}>
                  Send DM
                </button>
              )}
              {canManage && (
                <button type="button" role="menuitem" onClick={() => onTogglePin(m)} className={MENU_ITEM_CLASS}>
                  {m.pinned ? <PinOff size={14} className="text-green-300" /> : <Pin size={14} className="text-green-300" />}
                  {m.pinned ? "Unpin" : "Pin"}
                </button>
              )}
              {onWarn && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => onWarn(m)}
                  disabled={moderationBusy}
                  aria-disabled={moderationBusy}
                  className={cn(MENU_ITEM_CLASS, MODERATION_BUSY_CLASS)}
                >
                  <AlertTriangle size={14} className="text-amber-300" /> Warn
                </button>
              )}
              {canManage && (
                <button type="button" role="menuitem" onClick={() => onDelete(m)} className={cn(MENU_ITEM_CLASS, "text-rose-300")}>
                  <Trash2 size={14} /> Delete
                </button>
              )}
            </div>
            </>
          )}
        </span>
      </div>
      {/* A send that is not a server row yet says so — never the plain
          timestamp a delivered message wears. */}
      {m.status === "pending" ? (
        <span
          role="status"
          className={cn(
            "mt-1 inline-flex items-center gap-1 px-1 text-[10.5px] font-medium text-ink-400",
            !mine ? "pl-[42px]" : "lg:pl-[42px]"
          )}
        >
          <Loader2 size={10} className="animate-spin" /> Sending…
        </span>
      ) : m.status === "unknown" ? (
        // The POST got no usable answer: nothing is sending it, and it may
        // have landed — say neither (a poll's copy settles it).
        <span
          role="status"
          className={cn(
            "mt-1 inline-flex flex-wrap items-center gap-x-2 gap-y-0.5 px-1 text-[10.5px] font-medium text-ink-400",
            !mine ? "pl-[42px]" : "lg:pl-[42px]"
          )}
        >
          <span className="inline-flex items-center gap-1">
            <AlertTriangle size={10} /> Not confirmed
          </span>
          {onRetry && (
            <button
              type="button"
              onClick={() => onRetry(m)}
              className="font-bold text-white underline-offset-2 transition hover:underline"
            >
              Retry
            </button>
          )}
          {onDiscard && (
            <button
              type="button"
              onClick={() => onDiscard(m)}
              className="font-semibold text-ink-400 transition hover:text-white"
            >
              Discard
            </button>
          )}
        </span>
      ) : m.status === "failed" ? (
        <span
          role="alert"
          className={cn(
            "mt-1 inline-flex flex-wrap items-center gap-x-2 gap-y-0.5 px-1 text-[10.5px] font-semibold text-rose-300",
            !mine ? "pl-[42px]" : "lg:pl-[42px]"
          )}
        >
          <span className="inline-flex items-center gap-1">
            <AlertTriangle size={10} /> Not sent
          </span>
          {failNote && (
            <span className="font-medium text-rose-300/80">{failNote}</span>
          )}
          {onRetry && (
            <button
              type="button"
              onClick={() => onRetry(m)}
              className="font-bold text-white underline-offset-2 transition hover:underline"
            >
              Tap to retry
            </button>
          )}
          {onDiscard && (
            <button
              type="button"
              onClick={() => onDiscard(m)}
              className="font-semibold text-ink-400 transition hover:text-white"
            >
              Discard
            </button>
          )}
        </span>
      ) : (
        groupEnd && (
          <span
            className={cn(
              "mt-1 px-1 text-[10.5px] font-medium text-ink-400",
              !mine ? "pl-[42px]" : "lg:pl-[42px]"
            )}
          >
            {formatTime(m.ts)}
          </span>
        )
      )}
    </div>
  );
}

/* ── Viewer identity for hosts that do not pass one ───────────────────── */
// `mine` keys off the viewer's handle (vmFromServerMessage), and so does
// "never offer Send DM on your own message". Four mounts never passed one
// (the market comments + frat wall, the dock token chat, collection rooms),
// so the viewer's own server rows read as someone else's: mis-aligned, and
// offering to DM themselves. A host that omits the prop now gets it resolved
// here — one /api/me read per page, shared by every room mounted on it.
const VIEWER_TTL_MS = 60_000;
let viewerLookup: { at: number; p: Promise<string | null> } | null = null;
function loadViewerHandle(): Promise<string | null> {
  if (viewerLookup && Date.now() - viewerLookup.at < VIEWER_TTL_MS) {
    return viewerLookup.p;
  }
  const p = fetch("/api/me", { cache: "no-store" })
    .then((r) => (r.ok ? r.json() : null))
    .then((d: { user?: { username?: unknown } } | null) => {
      const u = d?.user?.username;
      return typeof u === "string" ? u.toLowerCase() : null;
    })
    .catch(() => null);
  const entry = { at: Date.now(), p };
  viewerLookup = entry;
  // Signed out (or a failed read) is not remembered: the next mount asks
  // again, so signing in is never masked by a stale "nobody".
  void p.then((h) => {
    if (h === null && viewerLookup === entry) viewerLookup = null;
  });
  return p;
}

/** The page a room's link points at, where the key names one. The m-/p-/
 *  col- keys carry an id the route does not use (a market slug, a
 *  collection slug), so those fall back to the page the viewer is on —
 *  which hosts the room. */
function roomPathFor(roomKey: string): string | null {
  if (roomKey.startsWith("c-")) return `/c/${roomKey.slice(2)}`;
  if (roomKey.startsWith("sq-")) return `/sq/${roomKey.slice(3)}`;
  if (roomKey.startsWith("s-")) return `/sq/${roomKey.slice(2)}`;
  return null;
}

/** Clip a quoted body to a budget, on a word boundary where one is near. */
function clipText(text: string, max: number): string {
  const t = text.trim().replace(/\s+/g, " ");
  if (t.length <= max) return t;
  const cut = t.slice(0, Math.max(0, max - 1));
  const space = cut.lastIndexOf(" ");
  return `${space > max * 0.6 ? cut.slice(0, space) : cut}…`;
}

/** One pinned-bar action. Every item handed to PinActionsMenu has a real
 *  handler — the bar builds the list from what is actually wired. */
interface PinAction {
  label: string;
  onClick: () => void;
  icon?: ReactNode;
  danger?: boolean;
}

/** The pinned bar's ⋮ — trigger + menu. Renders NOTHING when there are no
 *  items: a ⋮ that opens onto nothing (or onto fake items) is a dead
 *  control. */
function PinActionsMenu({
  label,
  items,
  open,
  setOpen,
}: {
  label: string;
  items: PinAction[];
  open: boolean;
  setOpen: (open: boolean) => void;
}) {
  if (items.length === 0) return null;
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        aria-label={label}
        className="mr-1.5 grid h-7 w-7 shrink-0 place-items-center rounded-lg text-ink-400 transition hover:bg-white/10 hover:text-white"
      >
        <MoreVertical size={14} />
      </button>
      {open && (
        <>
          <button
            type="button"
            aria-label="Close menu"
            onClick={() => setOpen(false)}
            className="fixed inset-0 z-20 cursor-default"
            tabIndex={-1}
          />
          <div
            role="menu"
            aria-label={label}
            className={cn("absolute right-0 top-[calc(100%+4px)]", MENU_PANEL_CLASS)}
          >
            {items.map((item) => (
              <button
                key={item.label}
                type="button"
                role="menuitem"
                onClick={() => {
                  setOpen(false);
                  item.onClick();
                }}
                className={cn(MENU_ITEM_CLASS, item.danger && "text-rose-300")}
              >
                {item.icon}
                {item.label}
              </button>
            ))}
          </div>
        </>
      )}
    </>
  );
}

/* ── The room ─────────────────────────────────────────────────────────── */
export function ChatRoom({
  roomKey,
  roomName,
  cast,
  composerDisabled = false,
  composerHint,
  gateLock,
  headerLead,
  viewerHandle,
  joinGate,
  isAdmin = false,
  panelTabs,
  engagementTargets,
  onEngagement,
  livePin,
  tokenPin,
  onLinkToken,
  onViewProfile,
  profilePin,
  openRead,
  announceRef,
  backendless = false,
  onMembershipLost,
  onUserModerated,
  onMemberNotice,
  onRoomMeta,
}: {
  /** Stable id — storage + seed key (e.g. `c-<mint>` / `s-<syndicate id>`). */
  roomKey: string;
  roomName: string;
  /** Seeded speakers; cast[0] is the room's founder/creator voice. */
  cast: ChatAuthorVM[];
  composerDisabled?: boolean;
  composerHint?: ReactNode;
  /** The viewer's @handle — system announcements (null → "you") and which
   *  server rows are the viewer's own. null = the host knows nobody is
   *  signed in; OMITTED (undefined) = the room resolves it from /api/me. */
  viewerHandle?: string | null;
  /** Founder 2026-08-18 (open communities): typing is LOCKED until the
   *  viewer joins — the composer shifts left and a long rounded-rectangle
   *  Join button sits beside it. onJoin resolves true on success, which
   *  posts the "@user just joined the chat" announcement. */
  joinGate?: {
    joined: boolean;
    busy?: boolean;
    onJoin: () => Promise<boolean>;
  };
  /** TOKEN-GATE LOCK (founder 2026-10-16). The viewer can see that a room
   *  exists but cannot READ it or join until they hold the token: the feed
   *  blurs on top of the un-joined gray-out, Join is disabled, and a small
   *  disclaimer says why.
   *
   *  ⚠️ THE BLUR IS NOT THE SECURITY BOUNDARY, and must never be treated as
   *  one. /api/rooms/[roomKey]/messages already gates `c-<mint>` reads on
   *  "joined OR gate-pass" and answers 403 otherwise, and the room shows a
   *  403 its seeded history alone (and refuses every send) — so a locked
   *  viewer never receives a real message at all. What blurs here is the client-side SEEDED history,
   *  which is procedurally generated filler. If that server gate were ever
   *  relaxed, this blur would become a privacy hole rather than a teaser:
   *  CSS is a picture, and devtools removes it in one click. */
  gateLock?: { ticker: string } | null;
  /** Admin chrome — the HOST's visual grant. It governs the demo layer's
   *  rows and the live / token pins' local Unpin; on SERVER rows the room
   *  follows the rooms API's own admin verdict instead (see serverAdmin), and
   *  Warn / Kick / Ban appear only in the demo walkthrough (see
   *  walkthroughModeration). */
  isAdmin?: boolean;
  /** Rendered on the header's control eye line, immediately LEFT of the +
   *  (founder 2026-10-16). The host owns what it is; the pre-launch room
   *  passes its grind-window countdown. Absent everywhere else. */
  headerLead?: ReactNode;
  /** Chat / Chart / Leaderboard buttons beside the pinned bubble — the
   *  host room owns what each mode docks. */
  panelTabs?: {
    options: RoomPanelMode[];
    active: RoomPanelMode;
    onSelect: (mode: RoomPanelMode) => void;
  };
  /** Header flight targets for the every-25-hearts diamond explosion
   *  (live-room parity): the room's ◆ counter + the creator identity. */
  engagementTargets?: {
    diamondRef?: React.RefObject<HTMLElement | null>;
    creatorRef?: React.RefObject<HTMLElement | null>;
  };
  /** Reports the room's heart/diamond totals for the header counter. */
  onEngagement?: (hearts: number, diamonds: number) => void;
  /** Creator-is-live special pin (founder 2026-08-18): a green bar at
   *  the top of the strip; clicking it joins the Live Space directly.
   *  `share` is the REAL stream behind the pin — pass it only for a real
   *  Stream row (never a demo space-<handle> / fixture id). It is what the
   *  pin's ⋮ Repost / Quote / React / Send via DM act on; without it the ⋮
   *  offers none of them. */
  livePin?: {
    label: string;
    listeners?: number;
    onJoin: () => void;
    share?: StreamShareTarget;
  };
  /** Linked-token entry — a NORMAL pin-stack member like the live entry
   *  (Frats' + → Link a Token). onOpen loads the chart in the dock. `mint`
   *  is what the ⋮ actions resolve: only a mint that answers a REAL launch
   *  (/api/launchpad/[mint], not a fixture) gets Repost / Quote / React /
   *  Send via DM. */
  tokenPin?: {
    label: string;
    sub?: string;
    glyph?: string | null;
    imageUrl?: string | null;
    mint?: string | null;
    onOpen: () => void;
  };
  /** Adds "Link a Token" to the + menu (Frat rooms). */
  onLinkToken?: () => void;
  /** Adds "View profile" to the + menu — routes to the room's profile
   *  page (community /c/<mint>/profile, frat /sq/<id>/profile). */
  onViewProfile?: () => void;
  /** Adds "Pin to Profile" / "Unpin" to the + menu. The HOST owns the real
   *  write and its feedback. It used to be a localStorage flag nothing ever
   *  read, with a toast claiming the room was on the viewer's profile while
   *  the profile never changed; with no handler there is no item. */
  profilePin?: { pinned: boolean; onToggle: () => void };
  /** May this room's MESSAGES leave it — forwarded by DM or quoted to the
   *  timeline? Defaults by key: m-/p-/col- are open to any signed-in user
   *  (the rooms API's resolveAccess), so yes; c- only when the host says the
   *  community is ungated; sq-/s- frat rooms are members-only and never.
   *  Where it is false, a pinned message is shared as the room link alone,
   *  so a member cannot leak gated content to a non-member. */
  openRead?: boolean;
  /** Imperative system-announcement hook — the host writes
   *  announceRef.current?.("@you linked $TICK") after out-of-chat actions
   *  (token linking). Wired to the same post_system the join gate uses. */
  announceRef?: React.MutableRefObject<((text: string) => void) | null>;
  /** The HOST knows this room has no server backend — a demo-cohort frat, a
   *  frat only this browser created, a fixture mint's community — so the room
   *  is the local layer from the first frame, as it always was, with no GET
   *  to wait on (a throttled or failed one would hold it on a spinner). Pass
   *  it only on that knowledge: a room that HAS a backend, settled local,
   *  would show sends as delivered that never reached anyone. Omitted, the
   *  room asks the server (one round trip). */
  backendless?: boolean;
  /** The server says the viewer's membership is gone — the owner removed
   *  (kicked) or banned them: a send refused JOIN_REQUIRED while the host's
   *  joinGate said joined, a kick / ban notice about the viewer, 403
   *  MEMBERS_ONLY in a room this mount could read, or 403 BANNED. The host
   *  flips its own membership state (CommunityPage: isMember → false, so the
   *  join gate comes back). Called once per loss. */
  onMembershipLost?: () => void;
  /** The owner's Warn / Kick / Ban (a message's ⋯) or Unban (the Banned
   *  users sheet) HAPPENED — fired only once the rooms API's PATCH answered
   *  ok, never on a refusal or no answer, and never for the demo
   *  walkthrough's local items. `removedMember` is the server's own word that
   *  a Kick / Ban took a community membership or a frat roster row with it
   *  (always false for Warn and Unban), so a host can move its member count
   *  without a re-read it would otherwise have to guess at: FratRoom re-reads
   *  its roster, CommunityPage shows `memberCount` — the community's count as
   *  the removal left it, from the PATCH's own transaction, ABSOLUTE — or,
   *  from an older server that answers none, takes one off its header count.
   *  `memberCount` is absent whenever no membership went (a frat, Warn,
   *  Unban, a Ban of a non-member). */
  onUserModerated?: (
    action: "warn" | "kick" | "ban" | "unban",
    target: { id: string; handle: string },
    removedMember: boolean,
    memberCount?: number
  ) => void;
  /** EVERY OTHER reader's half of a Kick / Ban (founder 2026-10-21: "other
   *  viewers won't see the updated member count until their next roster
   *  load") — every viewer the room serves pages to; one it refuses merges
   *  no page and hears none. The Kick and Ban notices that are NEWS to this
   *  mount on a page it merged — a poll's, a restore read's, a re-opened
   *  room's — told ONCE PER PAGE, as one list, never empty, on the room's
   *  own 6-second poll (no push channel; none is added), so a host that
   *  re-reads (FratRoom re-reads its roster) makes one read per page, never
   *  one per notice.
   *  Never for history: nothing the mount's first page carried, nothing older
   *  than its newest row (sendModel's memberNoticeFloor / freshMemberNotices).
   *  Never for the moderator's own Kick / Ban — onUserModerated told the host
   *  that one, with the server's removedMember; the notices a page brings
   *  while the PATCH is out wait for the answer, the one the answer names is
   *  dropped and the rest are told as one list (moderateOnServer). A notice
   *  is not a count — a Ban's does not even say whether it took a
   *  membership — so a host re-reads on one, or counts from onRoomMeta,
   *  never moves a count on its word. The target may be the viewer
   *  themself — onMembershipLost tells that half. */
  onMemberNotice?: (list: readonly MemberNotice[]) => void;
  /** The room's member count as the server read it for a page this mount
   *  merged (RoomFetchResult.memberCount — a community room's
   *  Community.memberCount, on every page the rooms GET serves, to every
   *  viewer it lets read, member or not; a viewer it refuses — signed out, a
   *  gated non-holder, banned — merges no page, so is told no count and
   *  keeps the page-load one), with when that page was asked
   *  (`askedAt`, serverSync's pageClock). ABSOLUTE: the host shows it, and
   *  orders it against its own moves by `askedAt`. Told for every served
   *  page that carries one — a first page, an empty poll, a restore read —
   *  and LAST, after whatever that page told the host about the viewer's own
   *  membership (onMembershipLost), so the host's move is stamped first and
   *  a page read before it is the older word. Not told while this mount's
   *  own moderation PATCH is out in the same room: such a page may or may not
   *  count that Kick / Ban, and the host takes its count from the answer
   *  (onUserModerated's memberCount) — the next page, asked after it, is
   *  told. */
  onRoomMeta?: (meta: { memberCount: number; askedAt: number }) => void;
}) {
  /** The local layer (see the hydrate below); null until it is read. */
  const [localRows, setLocalRows] = useState<ChatMessageVM[] | null>(null);
  const [pinnedIdx, setPinnedIdx] = useState(0);
  const [highlightId, setHighlightId] = useState<string | null>(null);
  const [attachOpen, setAttachOpen] = useState(false);
  const [draft, setDraft] = useState("");
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const highlightTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // The viewer's demo switch (pinned per page): seeded history and the
  // seeded heart baseline below render only when it is on.
  const demo = useDemoMode();

  // The viewer's handle: the host's when it passed one (null included), else
  // resolved here (see loadViewerHandle). Read through a ref by the server
  // merge, so a handle that resolves late re-flags rows (below) instead of
  // restarting the poll — a restart unsettles the room for a moment.
  const [fetchedViewer, setFetchedViewer] = useState<string | null>(null);
  useEffect(() => {
    if (viewerHandle !== undefined) return;
    let alive = true;
    void loadViewerHandle().then((h) => {
      if (alive) setFetchedViewer(h);
    });
    return () => {
      alive = false;
    };
  }, [viewerHandle]);
  const viewer = viewerHandle !== undefined ? viewerHandle : fetchedViewer;
  const viewerRef = useRef(viewer);
  viewerRef.current = viewer;
  /** The host's prop as given — undefined means the room resolves the
   *  handle itself, and the settling merge waits for it (see settleOn). */
  const viewerHandleRef = useRef(viewerHandle);
  viewerHandleRef.current = viewerHandle;

  // Hydrate AFTER mount: seeded history derives timestamps from `now` and
  // local messages come from localStorage — both diverge SSR vs client. This
  // is the LOCAL layer: what a room with no backend shows, exactly as before
  // the server sync existed. A room this session may not read shows only its
  // seeded part (sendModel's roomView): what this device stored under a real
  // room's key never reached anyone.
  useEffect(() => {
    const now = Date.now();
    const seeded = seedRoomHistory(roomKey, roomName, cast, now, demo);
    const local = loadRoomState(roomKey);
    const merged = [...seeded, ...local.messages]
      .filter(
        (m) =>
          !local.removed[m.id] &&
          (m.system === true || !local.banned.includes(m.handle))
      )
      .map((m) =>
        local.pins[m.id] !== undefined ? { ...m, pinned: local.pins[m.id] } : m
      )
      .sort((a, b) => a.ts - b.ts);
    setLocalRows(merged);
    setHeartDeltas(local.hearts);
    setRoomTaps(local.heartTaps);
    setRoomDiamondsAdded(local.diamonds);
    setReactions(local.reactions);
    setPinTimes(local.pinTimes);
    // The cast is stable per room; roomKey identifies the room.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roomKey, demo]);

  // ── Server sync (founder vision 2026-08-27: real chat backend) ──
  // Rooms the backend knows (real communities, server frats, market
  // comments) fetch + poll /api/rooms/[roomKey]/messages; rooms it doesn't
  // (demo cohort, benches) get one 404 and stay on the local layer.
  /** How the room settled — a ref for the handlers, state for the render. */
  const settledRef = useRef<RoomSettle>(null);
  const [settled, setSettled] = useState<RoomSettle>(null);
  const settle = useCallback((s: RoomSettle) => {
    settledRef.current = s;
    setSettled(s);
  }, []);
  // Which actions the room offers depends on it (a server-backed room never
  // shows the demo walkthrough's Warn / Kick / Ban).
  const serverBacked = settled === null ? null : settled === "server";
  /** The SERVER's admin verdict for this viewer (GET's `admin`) — the only
   *  authority for moderating server rows. The host's isAdmin is a visual
   *  grant (beta frats grant it to every viewer), and the PATCH answers 403
   *  NOT_ADMIN to anyone the server does not agree is admin. */
  const [serverAdmin, setServerAdmin] = useState(false);
  const lastServerIdRef = useRef<string | null>(null);
  /** The server says this room's creator launched without a chat (409
   *  CHAT_DISABLED). Renders the "chat is off" state in place of the feed and
   *  the composer — never the local demo layer, which would invent a
   *  conversation and accept messages nobody can read. */
  const [chatOff, setChatOff] = useState(false);

  // ══ THE SEND MODEL ══
  // The server is the history. A server-backed room shows the server's rows
  // (GET + polls, one row per server id; its deleted / pinned flags are the
  // only authority, and no local overlay touches them) plus THIS mount's
  // sends it has not confirmed. Those live in memory only — never written to
  // localStorage, never read from it — so no reload, tab or second ChatRoom
  // ever has to judge another's send. Rows stored by the old local-first
  // model are not shown once a room settles server-backed: the server is
  // canonical. The pure halves are lib/chat/sendModel.ts.
  //  1. "Sending…" from tap until the POST answers. A row: it replaces the
  //     send. A refusal the server stated: "Not sent" (Retry / Discard). No
  //     usable answer: "Not confirmed" (it may have landed; Retry / Discard)
  //     until a poll shows the viewer's own copy, stamped no earlier than
  //     shortly before that POST began on the server's clock.
  //  2. A poll's copy of an in-flight send is held, not shown, until the POST
  //     answers — one copy per send, in order of POST start.
  //  3. Typed before the room settles, a send waits here. Server-backed: they
  //     go in typing order. No backend: they are plain local messages. No
  //     access or chat off: "Not sent", as is every send typed there after.
  //     No access is not final: the room asks again — slowly, and at once
  //     when the viewer joins or the token gate lifts — and on a page it
  //     becomes server-backed, its "Not sent" rows gaining Retry.
  //  4. One POST at a time per room (serialChain). A reply to the viewer's own
  //     send goes once that send has its server id — the row its POST
  //     answered, or the copy that delivered it — unthreaded, and showing no
  //     quote, if it never got one.
  //  5. Retry only where a send can go. Updaters are pure; nothing a room
  //     started touches the screen after it changes or unmounts (epochRef).
  //  6. A server row that leaves (an admin's delete) takes the "Not
  //     confirmed" send it delivered with it (dropRow) — it never comes back.
  //  7. System lines (a join, a linked token) are this mount's, in memory,
  //     everywhere but a room with no backend — stamped on the server's clock
  //     like a send, and stored only once the room settles local. The
  //     server's own lines (moderation notices: kind warn / kick / ban /
  //     unban) are server rows like any other, rendered as system lines.
  //  8. Every send carries a clientId, made when it is typed and reused by
  //     every Retry: the POST answers the row it already wrote for that key,
  //     so a retried "Not confirmed" send never lands twice. A row carrying a
  //     clientId is its send's copy EXACTLY (no text / time guess, and no
  //     `mine` either: the server serves a key to its sender only — and it
  //     delivers even a "Not sent" send or a Retry still waiting in line,
  //     being proof it landed; that Retry's turn then posts nothing); a row
  //     with none (another client, an older row) keeps the rule in 1. A
  //     deleted row carrying it (a tombstone, or a Retry's idempotent
  //     answer) takes the send with it: no empty row, no Retry.
  //  9. 403 BANNED on any read or send, or 403 MEMBERS_ONLY once the room was
  //     readable, settles the room final ("banned" / "removed"), like chat
  //     off: nothing shows and nothing sends. A banned room alone still asks
  //     again slowly (askWhileBanned): only a real page — the server serving
  //     the viewer the room again, an unban — reopens it; an unban that
  //     leaves them no member answers for itself (a frat: "removed"; a gate
  //     they no longer meet: no access, asked again as any such room is).
  // 10. A ban takes the person's rows out of every open copy of the room (its
  //     notice, on the poll); an unban gives them back the same way: its
  //     notice lifts the ban (liftBan) and cues one restore read — the room's
  //     first page, then, for the rows it gave back that are older than that
  //     page, the pages from the oldest of them on (RESTORE_PAGES at most) —
  //     every page merged like any page: each row once, never a deleted one,
  //     and the poll's cursor never moved.
  // A room with no backend is the local layer, exactly as it always was: at
  // once when the host knows it (`backendless`), after the room's one 404
  // otherwise — the one change from the local-first model, which showed every
  // room's local layer before it asked.
  /** The feed: the latest truth in a ref (every handler reads it), the
   *  state its render. Every change is one pure sendModel function applied
   *  once, in event order (commitFeed) — no updater StrictMode could rerun. */
  const feedRef = useRef<Feed>(EMPTY_FEED);
  const [feed, setFeed] = useState<Feed>(EMPTY_FEED);
  const commitFeed = useCallback((fn: (f: Feed) => Feed) => {
    const next = fn(feedRef.current);
    if (next === feedRef.current) return;
    feedRef.current = next;
    setFeed(next);
  }, []);
  useEffect(() => {
    if (!viewer) return;
    const me = viewer.toLowerCase();
    // Server rows merged before the handle was known read as someone else's.
    const theirs = (m: ChatMessageVM) =>
      !m.mine && !!m.userId && m.handle.toLowerCase() === me;
    commitFeed((f) =>
      f.rows.some(theirs)
        ? { ...f, rows: f.rows.map((m) => (theirs(m) ? { ...m, mine: true } : m)) }
        : f
    );
  }, [viewer, commitFeed]);

  /** System lines (a join, a linked token) this mount announced in a room
   *  not settled local: its own, in memory (rule 7). A local room keeps them
   *  in its layer. The ref is what a settle reads. */
  const noticesRef = useRef<ChatMessageVM[]>([]);
  const [notices, setNotices] = useState<ChatMessageVM[]>([]);
  const setNoticeList = useCallback((list: ChatMessageVM[]) => {
    noticesRef.current = list;
    setNotices(list);
  }, []);
  /** local id -> server id, for this mount's delivered sends (rule 4). */
  const serverIdOfRef = useRef<Map<string, string>>(new Map());
  const chainRef = useRef(serialChain());
  /** Bumped when the room changes or unmounts: nothing an older room
   *  started touches the feed. */
  const epochRef = useRef(0);
  const clockRef = useRef<ServerClock>(UNMEASURED_CLOCK);

  // ── THE VIEWER'S SIDE OF MODERATION ──
  // A ban or a removal reaches the viewer on their next read or send (polls
  // run every 6 s; there is no push channel). 403 BANNED anywhere, or 403
  // MEMBERS_ONLY in a room this mount could read, settles the room FINAL
  // ("banned" / "removed"): its own state, no feed, no composer, no local
  // layer. A community kick leaves the room readable (the gate still passes)
  // but the membership gone: the composer band says so, the host's join gate
  // comes back (onMembershipLost) and a rejoin opens it again.
  const onMembershipLostRef = useRef(onMembershipLost);
  onMembershipLostRef.current = onMembershipLost;
  const onUserModeratedRef = useRef(onUserModerated);
  onUserModeratedRef.current = onUserModerated;
  const onMemberNoticeRef = useRef(onMemberNotice);
  onMemberNoticeRef.current = onMemberNotice;
  /** While this mount's own Kick / Ban PATCH is out (moderateOnServer), the
   *  member notices its pages bring wait here, in the room (`epoch`) they
   *  came from, for its answer: the one it names is the moderator's own,
   *  already told through onUserModerated. null: no PATCH is out. */
  const parkedNoticesRef = useRef<{ epoch: number; list: MemberNotice[] } | null>(null);
  /** Tell the host of member notices that are news (onMemberNotice) — once,
   *  as one list, never an empty one — or park them while this mount's own
   *  moderation is out in the same room. */
  const tellMemberNotices = useCallback((list: readonly MemberNotice[]) => {
    const parked = parkedNoticesRef.current;
    if (parked && parked.epoch === epochRef.current) {
      parked.list.push(...list);
      return;
    }
    if (list.length > 0) onMemberNoticeRef.current?.(list);
  }, []);
  const onRoomMetaRef = useRef(onRoomMeta);
  onRoomMetaRef.current = onRoomMeta;
  /** Tell the host the member count a served page carried (onRoomMeta) —
   *  unless this mount's own moderation is out in the same room: that page
   *  may or may not count the Kick / Ban, and the host moves its count on the
   *  answer. A page with no count (any room but a community's, an older
   *  server) or no askedAt tells nothing. */
  const tellRoomMeta = useCallback((page: RoomFetchResult) => {
    if (page.memberCount === undefined || page.askedAt === undefined) return;
    const parked = parkedNoticesRef.current;
    if (parked && parked.epoch === epochRef.current) return;
    onRoomMetaRef.current?.({ memberCount: page.memberCount, askedAt: page.askedAt });
  }, []);
  const joinedRef = useRef(joinGate?.joined === true);
  joinedRef.current = joinGate?.joined === true;
  /** The loss was told to the host — once, until the viewer joins again. */
  const lostRef = useRef(false);
  const membershipLost = useCallback(() => {
    if (lostRef.current) return;
    lostRef.current = true;
    onMembershipLostRef.current?.();
  }, []);
  /** The composer band's line once the membership went. "removed": this
   *  mount SAW a live kick / ban notice about the viewer — the owner acted.
   *  "not-member": the server says the viewer is no member (a send refused
   *  JOIN_REQUIRED, a read refused the gate) while the host said joined —
   *  which a stale host flag says too (a join remembered per browser, not per
   *  account), so it never claims an owner's action. */
  const [removedNote, setRemovedNote] = useState<"removed" | "not-member" | null>(null);
  /** A live kick / ban notice about the viewer was seen, until they join again. */
  const removalSeenRef = useRef(false);
  const noteRemoval = useCallback(
    (seen: boolean) => {
      if (seen) removalSeenRef.current = true;
      setRemovedNote(removalSeenRef.current ? "removed" : "not-member");
      membershipLost();
    },
    [membershipLost]
  );
  /** Why a refused send could not go, by send id (the "Not sent" note). */
  const [refusals, setRefusals] = useState<Record<string, string>>({});
  /** What a stated refusal of a send does to the room — set below, once
   *  settleWith exists; runSend calls it. */
  const refusedRef = useRef<(id: string, error: string) => void>(() => {});

  /** Put one send on the room's chain (rules 1, 4). It goes out only if it
   *  is still waiting when its turn comes. */
  const runSend = useCallback(
    (id: string) => {
      const room = roomKey;
      const epoch = epochRef.current;
      void chainRef.current(async () => {
        const s = feedRef.current.sends.find((x) => x.id === id);
        if (!s || s.phase !== "queued" || epochRef.current !== epoch) return;
        // A Retry whose own row (its clientId — an earlier try's write)
        // arrived while it waited in line: it landed, so nothing goes again.
        const landed = copyIdOf(feedRef.current, id);
        if (landed !== null) {
          serverIdOfRef.current.set(id, landed);
          commitFeed((f) => confirmByCopy(f, id));
          return;
        }
        const parent = s.replyToId;
        const replyToId = replyTargetId(feedRef.current, parent, serverIdOfRef.current);
        commitFeed((f) =>
          startPost(f, id, Date.now(), clockRef.current, parent !== null && replyToId === null)
        );
        const out = await sendRoomMessage(room, {
          body: s.body,
          imageUrl: s.imageUrl,
          replyToId,
          // The key made when it was typed — the same on every Retry, so the
          // server answers a row it already wrote instead of a second one.
          clientId: s.clientId,
        });
        if (epochRef.current !== epoch) return;
        if (out.kind === "sent" && !out.message.deleted) serverIdOfRef.current.set(id, out.message.id);
        commitFeed((f) => answerSend(f, id, out));
        if (out.kind === "refused") refusedRef.current(id, out.error);
      });
    },
    [roomKey, commitFeed]
  );

  /** The room answered: what waited goes where the answer says (rules 3, 7). */
  const settleWith = useCallback(
    (verdict: Exclude<RoomSettle, null>) => {
      settle(verdict);
      const plan = settleQueue(
        feedRef.current.sends.filter((s) => s.phase === "queued"),
        verdict,
        noticesRef.current
      );
      commitFeed(plan.apply);
      // A local room's notices live in its layer from here on.
      if (verdict === "local" && noticesRef.current.length > 0) setNoticeList([]);
      if (plan.local.length > 0) {
        for (const row of plan.local) appendRoomMessage(roomKey, row);
        setLocalRows((prev) => [...(prev ?? []), ...plan.local].sort((a, b) => a.ts - b.ts));
      }
      if (verdict === "chat-off") setChatOff(true);
      // Final: a ban, or a roster that no longer holds the viewer. Both took
      // the membership with them (the server removes it with the ban).
      if (verdict === "banned" || verdict === "removed") membershipLost();
      for (const id of plan.post) runSend(id);
    },
    [roomKey, settle, commitFeed, runSend, setNoticeList, membershipLost]
  );

  // A refusal that is about the VIEWER, not the message. Assigned every
  // render: settleWith is stable, the refs are read fresh.
  refusedRef.current = (id: string, error: string) => {
    if (error === "BANNED") {
      settleWith("banned");
      return;
    }
    if (error === "MEMBERS_ONLY" && settledRef.current === "server") {
      settleWith("removed");
      return;
    }
    if (error === "JOIN_REQUIRED" && joinedRef.current) {
      // The host said joined; the server says not. An owner's removal only
      // when this mount saw its notice — the host's flag can be stale.
      setRefusals((p) => ({
        ...p,
        [id]: removalSeenRef.current
          ? "You were removed from this chat"
          : "You're not a member of this chat — join to post",
      }));
      noteRemoval(false);
      return;
    }
    const note = refusalNote(error);
    if (note) setRefusals((p) => ({ ...p, [id]: note }));
  };

  /** While the room answers "no access" (or "banned"): ask it again. Set by
   *  the sync effect, run on its slow tick and on the host's cue (below) —
   *  never by restarting the effect, which would reset what the room shows
   *  and drop the sends it refused. */
  const recheckRef = useRef<(() => void) | null>(null);
  /** An unban was seen (a poll's notice, or the owner's own Unban): the
   *  restore read — the room's first page again, then the older pages the
   *  rows it gave back sit in — merged. Set by the sync effect (see
   *  askFirstPage there); null while the room is not syncing. */
  const restoreRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    settle(null);
    setServerAdmin(false);
    setChatOff(false);
    setRemovedNote(null);
    removalSeenRef.current = false;
    setRefusals({});
    lostRef.current = false;
    commitFeed(() => EMPTY_FEED);
    setNoticeList([]);
    lastServerIdRef.current = null;
    serverIdOfRef.current = new Map();
    chainRef.current = serialChain();
    clockRef.current = UNMEASURED_CLOCK;
    recheckRef.current = null;
    restoreRef.current = null;
    // ── A ROOM THE HOST KNOWS HAS NO BACKEND IS LOCAL AT ONCE ──
    // No GET to wait on, so no spinner and no "Sending…" while a throttled
    // or failed read retries — the local layer, as it always was.
    if (backendless) {
      settleWith("local");
      return () => {
        epochRef.current += 1;
      };
    }
    let stop = false;
    /** A settle is waiting on the viewer — the poll must not start another. */
    let settling = false;
    /** A tick's read is in flight — the next tick waits its turn. */
    let ticking = false;
    let timer: ReturnType<typeof setInterval> | null = null;
    let quick: ReturnType<typeof setTimeout> | null = null;
    let recheckTimer: ReturnType<typeof setInterval> | null = null;
    let viewerWait: ReturnType<typeof setTimeout> | null = null;
    /** Where this mount's member notices start (memberNoticeFloor): null
     *  until its first page merges — that page sets it and tells nothing. */
    let noticeFloor: number | null = null;
    /** `live`: a poll's page (rows newer than what the mount had), never a
     *  first page — whose kick / ban notices about the viewer are history (a
     *  viewer kicked last week who rejoined must not read as removed now).
     *  `restoring`: a page of the restore read an unban cued (askFirstPage)
     *  — it never moves the poll's cursor, which keeps its own place. */
    const merge = (page: RoomFetchResult, viewer: string | null, live = false, restoring = false) => {
      setServerAdmin(page.admin);
      if (page.serverClockOffsetMs !== undefined) {
        clockRef.current = { offsetMs: page.serverClockOffsetMs, measured: true };
      }
      const batch = page.messages;
      // ── A KICK / BAN NOTICE ON THIS POLL IS TOLD TO THE HOST ONCE ──
      // The first page this mount merges (settleOn's — nothing merges before
      // the room settles) is history: it sets the floor and tells the host
      // of no notice, an empty one included. Every later page — a poll, a
      // restore read, a re-opened room's page — tells it of the Kick / Ban
      // notices that are news (freshMemberNotices: not held, no older than
      // the floor), as one list; the moderator's own notices wait on their
      // PATCH (tellMemberNotices). The header COUNT is the page's own memberCount
      // (tellRoomMeta, last), never a move made on a notice.
      const floor = noticeFloor;
      if (floor === null) noticeFloor = memberNoticeFloor(batch);
      if (batch.length === 0) {
        // Most polls are empty, and a join writes no row: the count rides
        // on every page all the same.
        tellRoomMeta(page);
        return;
      }
      if (!restoring) lastServerIdRef.current = batch[batch.length - 1].id;
      // ── AN UNBAN GIVES THE PERSON'S HISTORY BACK, ON THIS SAME POLL ──
      // The room has no push channel: every viewer learns of an unban from
      // its notice, on the poll it already runs. The rows the ban hid are
      // OLDER than the poll's cursor, so no poll ever brings them — a fresh
      // unban notice cues the restore read (the room's first page, then the
      // older pages its rows sit in), merged through receivePoll like any
      // page: the lifted ban (liftBan) lets them join, once each, and nothing
      // deleted comes back.
      //
      // ANY page's fresh unban notice cues it, a first page's too: the rooms
      // GET reads its ban list and its page as two statements, so a page read
      // across an unban's commit can carry the notice and still leave that
      // person's rows out. Read again, the page has them (the lift committed
      // with the notice). Only a notice the feed does not already hold cues,
      // so the read that re-carries it cues nothing: one more read, never a
      // loop.
      const had = feedRef.current;
      const unbanned = batch.some(
        (raw) =>
          noticeKindOf(raw) === "unban" &&
          !raw.deleted &&
          !had.gone[raw.id] &&
          !had.rows.some((r) => r.id === raw.id)
      );
      const memberNews = floor === null ? [] : freshMemberNotices(had, batch, floor);
      commitFeed((f) => receivePoll(f, batch, viewer));
      if (unbanned) askFirstPage();
      if (memberNews.length > 0) tellMemberNotices(memberNews);
      // A fresh kick / ban notice about the viewer: their membership went.
      const me = viewer?.toLowerCase();
      if (
        live &&
        me &&
        batch.some(
          (raw) =>
            (raw.kind === "kick" || raw.kind === "ban") &&
            raw.target?.handle.toLowerCase() === me
        )
      ) {
        noteRemoval(true);
      }
      // ── THE HEADER'S MEMBER COUNT: THE SERVER'S, FROM EVERY SERVED PAGE ──
      // Last: a removal this page told the host of (onMembershipLost) moved
      // its count first and stamped it, so this page — asked before that
      // move, its count read before its rows — is the older word to it.
      tellRoomMeta(page);
      // Server pins join the recency stack with their server timestamps.
      setPinTimes((prev) => {
        const out = { ...prev };
        for (const raw of batch) {
          if (raw.pinnedAt) out[raw.id] = Date.parse(raw.pinnedAt) || Date.now();
        }
        return out;
      });
    };
    // ── THE RESTORE READ AN UNBAN CUES ──
    // Every ask is counted; a read covers the asks made before it began, so
    // an unban seen while a read is out gets a read of its own. A read that
    // fails (a 429, a 5xx, a blip) leaves its asks open, and the next tick
    // asks again — within one poll, never a loop. Any answer but a page is
    // the poll's to act on (BANNED, removed, chat off), never this read's.
    let firstAsks = 0;
    let firstServed = 0;
    let readingFirst = false;
    // ── …AND THE ROWS OLDER THAN THAT FIRST PAGE ──
    // The first page is the room's newest PAGE rows; a mount open a while
    // holds far more, and a row the ban took from deep in it is older than
    // any first page. So the rows the unban gave back that the first page
    // did not carry (Feed.lifted, as it stood when the read began — a later
    // unban's rows are that unban's read) are paged for: from the OLDEST of
    // them (inclusive), forward, each page merged as a restoring page (the
    // poll's cursor never moves), until every one is back, a page passes the
    // newest of them or reaches the poll's cursor, the room runs out, or
    // RESTORE_PAGES pages were read. What none of those pages carried is not
    // served (deleted, banned again, or past the bound) and is forgotten
    // (forgetLifted), so no later read pages for it again. A row as new as
    // the first page's oldest needs no page: the first page carried it if it
    // is served at all. A page that fails ends the read unserved — its asks
    // stay open, and the next read pages again for what is still missing.
    const restoreOlder = async (
      first: readonly ServerRoomMessage[],
      asked: Readonly<Record<string, HiddenRow>>
    ): Promise<boolean> => {
      const oldestFirst = first.length > 0 ? Date.parse(first[0].createdAt) : -Infinity;
      const want = Object.entries(stillLifted(feedRef.current, asked)).filter(
        ([, row]) => row.ts < oldestFirst
      );
      if (want.length > 0) {
        const newest = Math.max(...want.map(([, row]) => row.ts));
        let cursor = want.reduce((a, b) => (b[1].ts < a[1].ts ? b : a))[0];
        let inclusive = true;
        for (let n = 0; n < RESTORE_PAGES; n++) {
          const page = await fetchRoomMessagesDetailed(roomKey, cursor, inclusive);
          if (stop || settledRef.current !== "server") return false;
          if (typeof page !== "object" || page === null) return false;
          merge(page, viewerRef.current, false, true);
          if (Object.keys(stillLifted(feedRef.current, asked)).length === 0) return true;
          const rows = page.messages;
          if (rows.length === 0) break;
          const last = rows[rows.length - 1];
          if (Date.parse(last.createdAt) >= newest) break;
          if (rows.some((r) => r.id === lastServerIdRef.current)) break;
          cursor = last.id;
          inclusive = false;
        }
      }
      commitFeed((f) => forgetLifted(f, asked));
      return true;
    };
    const readFirstPage = async () => {
      if (stop || readingFirst || firstServed >= firstAsks || settledRef.current !== "server") return;
      readingFirst = true;
      const covers = firstAsks;
      // What the lifts seen before this read began gave back (Feed.lifted).
      const asked = feedRef.current.lifted;
      let served = false;
      try {
        const page = await fetchRoomMessagesDetailed(roomKey);
        if (stop || settledRef.current !== "server") return;
        if (typeof page !== "object" || page === null) return;
        merge(page, viewerRef.current, false, true);
        if (!(await restoreOlder(page.messages, asked))) return;
        firstServed = covers;
        served = true;
      } finally {
        readingFirst = false;
      }
      if (served && firstServed < firstAsks) void readFirstPage();
    };
    const askFirstPage = () => {
      firstAsks += 1;
      void readFirstPage();
    };
    restoreRef.current = askFirstPage;
    /** The room's first real page: it IS server-backed. A host that passed no
     *  handle waits (5 s at most) for the shared /api/me read, so the
     *  viewer's own rows read as theirs from the first page on. */
    const settleOn = async (page: RoomFetchResult) => {
      settling = true;
      const viewer =
        viewerHandleRef.current !== undefined
          ? viewerRef.current
          : await new Promise<string | null>((resolve) => {
              viewerWait = setTimeout(() => resolve(null), 5_000);
              void loadViewerHandle().then(resolve);
            });
      if (viewerWait) clearTimeout(viewerWait);
      settling = false;
      if (stop) return false;
      merge(page, viewer);
      settleWith("server");
      // The page itself cued a restore read (a fresh unban notice in it):
      // asked before the room was server-backed, read now.
      if (firstServed < firstAsks) void readFirstPage();
      return true;
    };
    const startPoll = () => {
      if (timer === null) timer = setInterval(() => void tick(), 6000);
    };
    const stopPoll = () => {
      if (timer) clearInterval(timer);
      timer = null;
      if (quick) clearTimeout(quick);
      quick = null;
    };
    const endRecheck = () => {
      recheckRef.current = null;
      if (recheckTimer) clearInterval(recheckTimer);
      recheckTimer = null;
    };
    // ── A BAN IS FINAL UNTIL THE SERVER SERVES THE ROOM AGAIN ──
    // A banned room polls no more (nothing to show, nothing to send), so the
    // unban's notice — which every other open copy of the room hears on its
    // poll — never reaches the one person it is about. Their room asks again
    // the way a no-access room does: every NO_ACCESS_RECHECK_MS while
    // visible, and at once on the host's join / gate cue (recheckRef). Only a
    // real page reopens it — merged and settled "server", the poll started
    // (settleOn), never before the server answers.
    //
    // The rooms API asks the ban BEFORE the roster and the gate
    // (resolveAccess), so two answers say no live ban stands any more — the
    // room must stop saying "banned" — and what is left is the room's answer
    // to someone who is no member now (the ban took their membership, and an
    // unban gives none back):
    //   403 MEMBERS_ONLY (a frat) → "removed": no longer on the roster —
    //       final, as it is everywhere (a re-add opens it on the next visit)
    //   403 GATE_NOT_MET (a gated community they no longer hold enough of) →
    //       no access (noAccess): the seeded view with the Join / gate cue,
    //       and its own re-ask, which a real page opens
    // Neither shows a composer before a real page. BANNED again, a failed
    // read, a 404, or any other 401 / 403 (signed out — nothing about the
    // ban) leave the banned state exactly as it is; chat off is the room's
    // own final answer, as it is to a no-access room's re-ask.
    const askWhileBanned = () => {
      endRecheck();
      let asking = false;
      const recheck = async () => {
        if (stop || asking || settling || settledRef.current !== "banned") return;
        asking = true;
        try {
          const raw = await fetchRoomMessagesDetailed(roomKey);
          if (stop || settledRef.current !== "banned") return;
          if (raw === ROOM_MEMBERS_ONLY) {
            endRecheck();
            settleWith("removed");
            return;
          }
          if (raw === ROOM_GATE_NOT_MET) {
            endRecheck();
            noAccess();
            return;
          }
          const page = firstRead(raw);
          if (page === ROOM_CHAT_DISABLED) {
            endRecheck();
            settleWith("chat-off");
            return;
          }
          if (typeof page !== "object" || page === null) return;
          endRecheck();
          if (await settleOn(page)) startPoll();
        } finally {
          asking = false;
        }
      };
      recheckRef.current = () => void recheck();
      recheckTimer = setInterval(() => {
        if (document.visibilityState === "visible") void recheck();
      }, NO_ACCESS_RECHECK_MS);
    };
    // ── NO ACCESS IS NOT FINAL ──
    // A 401 / 403 says THIS session may not read the room now. Joining, buying
    // the token or a refreshed session changes that on the same page, so the
    // room asks again: every NO_ACCESS_RECHECK_MS while visible, and at once
    // when the host's join / gate state moves. The first real page settles it
    // server-backed — the sends it refused become Retry-able "Not sent" rows.
    const noAccess = () => {
      settleWith("no-access");
      let asking = false;
      const recheck = async () => {
        if (stop || asking || settling || settledRef.current !== "no-access") return;
        asking = true;
        try {
          const page = firstRead(await fetchRoomMessagesDetailed(roomKey));
          if (stop || settledRef.current !== "no-access") return;
          if (page === ROOM_CHAT_DISABLED) {
            endRecheck();
            settleWith("chat-off");
            return;
          }
          if (page === ROOM_BANNED) {
            endRecheck();
            settleWith("banned");
            askWhileBanned();
            return;
          }
          // Still no access, a failed read, or a 404 (the room's entity is
          // gone): the room stays as it is.
          if (typeof page !== "object" || page === null) return;
          endRecheck();
          if (await settleOn(page)) startPoll();
        } finally {
          asking = false;
        }
      };
      recheckRef.current = () => void recheck();
      recheckTimer = setInterval(() => {
        if (document.visibilityState === "visible") void recheck();
      }, NO_ACCESS_RECHECK_MS);
    };
    const tick = async () => {
      // A final room (a refused send settled it) polls no more — a banned
      // one asks again slowly instead (askWhileBanned).
      if (settledRef.current === "banned" || settledRef.current === "removed") {
        stopPoll();
        if (settledRef.current === "banned") askWhileBanned();
        return;
      }
      // Hidden tabs skip the poll — nothing to paint, nothing to fetch.
      if (document.visibilityState !== "visible" || settling || ticking) return;
      ticking = true;
      try {
        const read = await fetchRoomMessagesDetailed(roomKey, lastServerIdRef.current);
        if (stop || settling || read === ROOM_FETCH_RETRY) return;
        const unsettled = settledRef.current === null;
        if (read === ROOM_BANNED) {
          // Banned — on a first answer or on any later poll: final, asked
          // again slowly.
          stopPoll();
          settleWith("banned");
          askWhileBanned();
          return;
        }
        if (read === ROOM_MEMBERS_ONLY && settledRef.current === "server") {
          // The room was readable and its roster no longer holds the viewer.
          stopPoll();
          settleWith("removed");
          return;
        }
        if (read === ROOM_GATE_NOT_MET && settledRef.current === "server" && joinedRef.current) {
          // Members skip the gate, so a gate refusal while the host says
          // joined is the server saying the viewer is no member now (a kick
          // they never got to read — this refusal hides its notice — or a
          // stale host flag), holding too little to read as anyone else.
          // Never a silently frozen feed under an open composer: the Join
          // gate comes back (neutral copy: no notice was seen) and the room
          // asks again the way any no-access room does.
          stopPoll();
          noteRemoval(false);
          noAccess();
          return;
        }
        const inc = read === ROOM_MEMBERS_ONLY || read === ROOM_GATE_NOT_MET ? ROOM_NO_ACCESS : read;
        if (inc === ROOM_CHAT_DISABLED) {
          // A throttled first fetch finally answering (or a later setter):
          // stop syncing and say so, whatever was shown before.
          settleWith("chat-off");
          stopPoll();
          return;
        }
        if (inc === null || inc === ROOM_NO_ACCESS) {
          // After a confirmed sync this is a blip on a live room (a lapsed
          // session shows on the next send instead, as "Not sent") — ignored.
          // Unsettled, it is the throttled mount's first real answer.
          if (unsettled) {
            stopPoll();
            if (inc === null) settleWith("local");
            else noAccess();
          }
          return;
        }
        if (unsettled) {
          await settleOn(inc);
          return;
        }
        merge(inc, viewerRef.current, true);
        // A restore read an unban asked for that has not been served yet.
        if (firstServed < firstAsks) void readFirstPage();
      } finally {
        ticking = false;
      }
    };
    (async () => {
      // ── A THROTTLED MOUNT IS NOT AN UNBACKED ROOM ──
      // A 429 (the 40/min read limiter), a 5xx or a dropped connection says
      // nothing about whether the room has a backend: ROOM_FETCH_RETRY leaves
      // it unsettled and the room asks again — once soon, then on the poll
      // (lastServerIdRef is still null, so that is the same full fetch). Only
      // a real answer settles.
      const first = firstRead(await fetchRoomMessagesDetailed(roomKey));
      if (stop) return;
      if (first === ROOM_CHAT_DISABLED) {
        // No poll: the answer is permanent for this room.
        settleWith("chat-off");
        return;
      }
      if (first === ROOM_BANNED) {
        // Final too: the room says so and shows nothing else — no poll, only
        // the slow re-ask an unban answers with a page.
        settleWith("banned");
        askWhileBanned();
        return;
      }
      if (first === null) {
        settleWith("local");
        return;
      }
      if (first === ROOM_NO_ACCESS) {
        noAccess();
        return;
      }
      if (first === ROOM_FETCH_RETRY) {
        quick = setTimeout(() => {
          quick = null;
          void tick();
        }, FIRST_RETRY_MS);
      } else if (!(await settleOn(first))) {
        return;
      }
      startPoll();
    })();
    return () => {
      stop = true;
      epochRef.current += 1;
      stopPoll();
      endRecheck();
      if (restoreRef.current === askFirstPage) restoreRef.current = null;
      if (viewerWait) clearTimeout(viewerWait);
    };
  }, [roomKey, backendless, settle, commitFeed, settleWith, setNoticeList, noteRemoval, tellMemberNotices, tellRoomMeta]);

  // The host's cue for a no-access room: the viewer just joined, or the token
  // gate lifted (rule 3). A no-op in any other state.
  const joinedNow = joinGate?.joined === true;
  const gateOpen = gateLock == null;
  useEffect(() => {
    recheckRef.current?.();
  }, [joinedNow, gateOpen]);
  // Joined again (after a kick): the loss is over — the next one is told
  // to the host again.
  useEffect(() => {
    if (!joinedNow) return;
    lostRef.current = false;
    removalSeenRef.current = false;
    setRemovedNote(null);
  }, [joinedNow]);

  /** What the feed shows (THE SEND MODEL; sendModel's roomView): server-
   *  backed, the server's rows with this mount's notices and unconfirmed
   *  sends; a local room, the local layer; a room this session may not read,
   *  the seeded history (never a stored row) with its refused sends and
   *  notices; before the room answers, only what this mount typed. */
  const messages = useMemo<ChatMessageVM[] | null>(
    () => roomView(settled, feed, localRows, notices),
    [settled, feed, notices, localRows]
  );

  const scrollToBottom = useCallback((behavior: ScrollBehavior) => {
    const el = scrollRef.current;
    if (!el) return;
    // Hidden documents suspend smooth-scroll animations entirely — a
    // message sent from a background tab must still anchor.
    const effective =
      behavior === "smooth" && document.visibilityState !== "visible"
        ? "auto"
        : behavior;
    el.scrollTo({ top: el.scrollHeight, behavior: effective });
  }, []);
  const isNearBottom = useCallback((slack = 48) => {
    const el = scrollRef.current;
    return !el || el.scrollHeight - el.scrollTop - el.clientHeight < slack;
  }, []);

  // Autoscroll on APPEND only — a pin toggle re-maps the array but must
  // never yank a reader who scrolled up into the history.
  const lastIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (!messages || messages.length === 0) return;
    const lastId = messages[messages.length - 1].id;
    if (lastIdRef.current === lastId) return;
    const first = lastIdRef.current === null;
    lastIdRef.current = lastId;
    scrollToBottom(first ? "auto" : "smooth");
  }, [messages, scrollToBottom]);

  // A late-decoding image grows the scroller after the append-scroll ran —
  // re-anchor if the feed is within an image-height of the bottom.
  const onImageLoad = useCallback(() => {
    if (isNearBottom(340)) scrollToBottom("auto");
  }, [isNearBottom, scrollToBottom]);

  const [pinTimes, setPinTimes] = useState<Record<string, number>>({});
  // Most-recent pin first (founder 2026-08-18); the seeded welcome pin
  // carries no timestamp so it cycles last.
  const pinned = useMemo(
    () =>
      (messages ?? [])
        .filter((m) => m.pinned)
        .sort((a, b) => (pinTimes[b.id] ?? 0) - (pinTimes[a.id] ?? 0)),
    [messages, pinTimes]
  );

  // Founder 2026-08-18: ONE pin slot. The Creator-is-Live entry is a
  // normal member of the pin stack, stamped when first seen — an admin
  // pinning a message AFTER that moment covers it ("that's on them").
  const [livePinMeta, setLivePinMeta] = useState<{
    at: number;
    hidden: boolean;
  } | null>(null);
  const liveActive = livePin !== undefined;
  useEffect(() => {
    if (liveActive) setLivePinMeta(ensureRoomLivePin(roomKey));
    else setLivePinMeta(null);
  }, [roomKey, liveActive]);
  const liveShown = liveActive && livePinMeta !== null && !livePinMeta.hidden;
  // The linked-token entry — same recency competition (Frats).
  const [tokenPinMeta, setTokenPinMeta] = useState<{
    at: number;
    hidden: boolean;
  } | null>(null);
  const tokenActive = tokenPin !== undefined;
  // Deps include the tokenPin OBJECT (hosts pass a memoized value): a
  // relink swaps the identity, re-reading the fresh stamp/unhide that
  // ensureRoomTokenPin(roomKey, true) just wrote — without this the
  // mounted room ignores relinks until remount.
  useEffect(() => {
    if (tokenActive) setTokenPinMeta(ensureRoomTokenPin(roomKey));
    else setTokenPinMeta(null);
  }, [roomKey, tokenActive, tokenPin]);
  const tokenShown =
    tokenActive && tokenPinMeta !== null && !tokenPinMeta.hidden;
  type PinEntry =
    | { kind: "msg"; m: ChatMessageVM; t: number }
    | { kind: "live"; t: number }
    | { kind: "token"; t: number };
  const pinStack = useMemo<PinEntry[]>(() => {
    const entries: PinEntry[] = pinned.map((m) => ({
      kind: "msg",
      m,
      t: pinTimes[m.id] ?? 0,
    }));
    if (liveShown)
      entries.push({ kind: "live", t: livePinMeta?.at ?? 0 });
    if (tokenShown)
      entries.push({ kind: "token", t: tokenPinMeta?.at ?? 0 });
    return entries.sort((a, b) => b.t - a.t);
  }, [pinned, pinTimes, liveShown, livePinMeta, tokenShown, tokenPinMeta]);
  // Keep the cycling pointer valid as pins come and go.
  useEffect(() => {
    if (pinnedIdx >= pinStack.length) setPinnedIdx(0);
  }, [pinStack.length, pinnedIdx]);

  /** Telegram behavior: the bar shows ONE pin; clicking scrolls the feed
   *  to that message (highlight flash) and advances to the next pin. The
   *  live entry has no message — its body click just cycles (Join chip
   *  owns the join), or joins when it is the only pin. */
  const jumpToPinned = useCallback(() => {
    if (pinStack.length === 0) return;
    const entry = pinStack[Math.min(pinnedIdx, pinStack.length - 1)];
    if (entry.kind === "live") {
      if (pinStack.length > 1) setPinnedIdx((i) => (i + 1) % pinStack.length);
      else livePin?.onJoin();
      return;
    }
    if (entry.kind === "token") {
      if (pinStack.length > 1) setPinnedIdx((i) => (i + 1) % pinStack.length);
      else tokenPin?.onOpen();
      return;
    }
    const el = scrollRef.current?.querySelector(
      `[data-msgid="${CSS.escape(entry.m.id)}"]`
    );
    el?.scrollIntoView({
      block: "center",
      behavior: document.visibilityState === "visible" ? "smooth" : "auto",
    });
    setHighlightId(entry.m.id);
    if (highlightTimer.current) clearTimeout(highlightTimer.current);
    highlightTimer.current = setTimeout(() => setHighlightId(null), 1400);
    setPinnedIdx((i) => (i + 1) % pinStack.length);
  }, [pinStack, pinnedIdx, livePin]);
  useEffect(
    () => () => {
      if (highlightTimer.current) clearTimeout(highlightTimer.current);
    },
    []
  );

  // post() never touches the draft — callers own it (caption snapshot
  // semantics for uploads).
  const post = useCallback(
    (
      text: string,
      imageUrl?: string,
      replyTo?: ChatMessageVM["replyTo"],
      replyToId?: string | null
    ) => {
      const body = text.trim();
      if (body === "" && !imageUrl) return;
      const row: ChatMessageVM = {
        id: `local-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        handle: "you",
        displayName: "You",
        avatarUrl: null,
        text: body,
        imageUrl: imageUrl ?? null,
        ts: Date.now() + clockRef.current.offsetMs,
        mine: true,
        replyTo: replyTo ?? null,
      };
      const route = newSendRoute(settledRef.current);
      if (route === "local") {
        // No backend: the local row IS the message, as it always was.
        appendRoomMessage(roomKey, row);
        setLocalRows((prev) => [...(prev ?? []), row]);
        return;
      }
      // Everything else is THE SEND MODEL's — memory only. blob: object URLs
      // are page-lifetime (signed-out fallback): the server copy would 404
      // for everyone, so that send goes text-only.
      const shipped = imageUrl && !imageUrl.startsWith("blob:") ? imageUrl : null;
      // Its idempotency key, made now and reused by every Retry.
      const s = makeSend(row, shipped, replyToId ?? null, route === "refused" ? "refused" : "queued", newClientId());
      commitFeed((f) => addSend(f, s));
      if (route === "post") runSend(s.id);
    },
    [roomKey, commitFeed, runSend]
  );

  /** "Not sent" / "Not confirmed" → Retry: the same message goes back in
   *  line. Only where a send can go (rule 5) — never in a room settled off
   *  the server, where nothing would send it. */
  const retrySend = useCallback(
    (m: ChatMessageVM) => {
      if (settledRef.current !== "server") return;
      const before = feedRef.current;
      commitFeed((f) => requeueSend(f, m.id, Date.now() + clockRef.current.offsetMs));
      if (feedRef.current === before) return;
      setRefusals((p) => {
        if (!(m.id in p)) return p;
        const rest = { ...p };
        delete rest[m.id];
        return rest;
      });
      runSend(m.id);
    },
    [commitFeed, runSend]
  );
  const discardSend = useCallback(
    (m: ChatMessageVM) => commitFeed((f) => dropFromFeed(f, m.id)),
    [commitFeed]
  );

  // Toasts are declared up here because the moderation handlers below
  // report their outcome through them.
  const [toast, setToast] = useState<string | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const showToast = useCallback((text: string) => {
    setToast(text);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 2400);
  }, []);
  useEffect(
    () => () => {
      if (toastTimer.current) clearTimeout(toastTimer.current);
    },
    []
  );

  // ── A SERVER ROW CHANGES ONLY WHEN THE SERVER SAYS IT DID ──
  // Pin / Unpin / Delete on a server row used to fire the PATCH, ignore its
  // answer, flip local state and toast "Message deleted" — so a viewer the
  // server refused (403 NOT_ADMIN: every beta frat visitor, whom the host
  // grants admin chrome) watched the delete "succeed" on their device alone.
  // The room now offers these only to the server's admin (serverAdmin), and
  // applies them only after the PATCH answers ok; a refusal leaves the row as
  // it was and says so. Rows the server does not own (the demo layer's
  // seeded / local rows) keep their local-only behaviour.
  /** Apply a moderation result to the rows it touched: the server's (the
   *  feed) or the local layer's. */
  const editRows = useCallback(
    (server: boolean, fn: (rows: ChatMessageVM[]) => ChatMessageVM[]) => {
      if (server) commitFeed((f) => ({ ...f, rows: fn(f.rows) }));
      else setLocalRows((prev) => (prev ? fn(prev) : prev));
    },
    [commitFeed]
  );
  const togglePin = useCallback(
    async (m: ChatMessageVM) => {
      const next = !m.pinned;
      const serverRow = settledRef.current === "server" && isServerMessageId(m.id);
      if (serverRow) {
        const res = await moderateRoomMessage(
          roomKey,
          m.id,
          next ? "pin" : "unpin"
        );
        if (!res.ok) {
          showToast(
            next ? "Couldn't pin that message." : "Couldn't unpin that message."
          );
          return;
        }
      }
      // The local overlay is the whole state for the local layer's rows. A
      // server row's pin lives on the server (the next mount's fetch carries
      // pinnedAt); the merge never reads an overlay for it, so none is
      // written — the in-memory flip below is the admin's view until then.
      if (!serverRow) setRoomPin(roomKey, m.id, next);
      setPinTimes((prev) => {
        const out = { ...prev };
        if (next) out[m.id] = Date.now();
        else delete out[m.id];
        return out;
      });
      editRows(serverRow, (rows) =>
        rows.map((x) => (x.id === m.id ? { ...x, pinned: next } : x))
      );
      // A fresh pin becomes the bar's default (index 0 after the sort).
      if (next) setPinnedIdx(0);
    },
    [roomKey, showToast, editRows]
  );

  async function attachMeme(file: File) {
    if (!file.type.startsWith("image/")) {
      setError("Images only (.jpg, .png, .gif).");
      return;
    }
    if (file.size > 8 * 1024 * 1024) {
      setError("Image must be under 8MB.");
      return;
    }
    setError(null);
    // Snapshot the caption NOW — anything typed while the upload runs is a
    // fresh draft that survives.
    const caption = draft;
    setDraft("");
    setUploading(true);
    try {
      const form = new FormData();
      form.append("file", file);
      const res = await fetch("/api/upload/chat-media", {
        method: "POST",
        body: form,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        // No session (dev bench) — page-lifetime object URL fallback
        // (loadRoomState expires stored blob: URLs honestly).
        if (res.status === 401) {
          post(caption, URL.createObjectURL(file));
          return;
        }
        throw new Error(data.message ?? data.error ?? "Upload failed.");
      }
      post(caption, data.publicUrl);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Upload failed.");
      if (caption) setDraft((d) => (d === "" ? caption : d));
    } finally {
      setUploading(false);
    }
  }

  // One open row-menu at a time; a toast strip for lightweight action
  // confirmations (house pill grammar, self-contained).
  const [openMenu, setOpenMenu] = useState<{
    id: string;
    kind: "actions" | "user" | "emoji";
  } | null>(null);
  const [pinMenuOpen, setPinMenuOpen] = useState(false);
  // "Pin to Profile" is the host's (profilePin) — see the prop.
  const [plusMenuOpen, setPlusMenuOpen] = useState(false);
  /** The owner's Banned users sheet (the + menu). */
  const [bansOpen, setBansOpen] = useState(false);

  const deleteMessage = async (m: ChatMessageVM) => {
    setOpenMenu(null);
    const serverRow = settledRef.current === "server" && isServerMessageId(m.id);
    if (serverRow) {
      const res = await moderateRoomMessage(roomKey, m.id, "delete");
      if (!res.ok) {
        showToast("Couldn't delete that message.");
        return;
      }
    }
    // A server row's delete is the server's tombstone, and the "Not
    // confirmed" send it delivered goes with it (rule 6) — never back as a
    // send whose Retry would post the deleted text again. The local layer's
    // rows keep the `removed` overlay (it is what hides a seeded row).
    if (serverRow) {
      commitFeed((f) => dropRow(f, m.id));
    } else {
      removeRoomMessage(roomKey, m.id);
      editRows(false, (rows) => rows.filter((x) => x.id !== m.id));
    }
    showToast("Message deleted");
  };
  const warnUser = (m: ChatMessageVM) => {
    setOpenMenu(null);
    post_system(`@${m.handle} was warned by an admin`);
  };
  const kickUser = (m: ChatMessageVM) => {
    setOpenMenu(null);
    post_system(`@${m.handle} was kicked from the chat`);
  };
  const banUser = (m: ChatMessageVM) => {
    banRoomUser(roomKey, m.handle);
    editRows(false, (rows) => rows.filter((x) => x.system || x.handle !== m.handle));
    setOpenMenu(null);
    post_system(`@${m.handle} was banned from the chat`);
  };
  // ── THE WALKTHROUGH'S WARN / KICK / BAN NEVER RUN ON A REAL ROOM ──
  // These three (warnUser / kickUser / banUser) have no server action: Warn
  // and Kick only write a local system line nobody else sees, and Ban hides
  // the user on this device alone. They are offered only where the whole room
  // is the local demo layer — settled "local" (no backend for this room: a
  // room this session may not READ has one), and the viewer's demo switch on
  // (or a plain `next dev`). A server room's Warn / Kick / Ban are the
  // server's (moderateOnServer, below): success only after the PATCH answers.
  const walkthroughModeration =
    isAdmin && settled === "local" && (demo || DEV_SEEDS);
  /** Pin / Unpin / Delete for one row: the server's verdict on a server row,
   *  the host's grant on the rows of a room with no backend — nowhere else
   *  (a no-access room's rows, a server room's notices: no server action, so
   *  a pin / delete would happen on this device alone). */
  const canManageRow = (m: ChatMessageVM) =>
    // An unconfirmed send is not on the server and not a demo row: there is
    // nothing to pin or delete but the row itself (Discard does that).
    m.status === undefined &&
    // A server id in the local layer (a landed send the old local-first model
    // stored) in a room not settled server-backed: no PATCH would run, so a
    // pin / delete would happen on this device alone.
    (serverBacked === true || !isServerMessageId(m.id)) &&
    (serverBacked === true && isServerMessageId(m.id) ? serverAdmin : settled === "local" && isAdmin);

  // ── Hearts + diamonds (live-room parity: every 25 taps → explosion,
  //    one diamond to the room/token + one to the creator). ──
  const rewards = useDiamondRewards();
  const [heartDeltas, setHeartDeltas] = useState<Record<string, number>>({});
  const [roomTaps, setRoomTaps] = useState(0);
  const [roomDiamondsAdded, setRoomDiamondsAdded] = useState(0);
  const [floats, setFloats] = useState<{ id: string; msgId: string }[]>([]);
  // Seeded room baseline so the counter reads alive on first visit — demo
  // switch (or plain dev) only. Switch-off, the counter is the room's real
  // taps from 0: there is no room-hearts aggregate to start it from.
  const baseHearts =
    demo || DEV_SEEDS ? 40 + (seedFrom(`${roomKey}-hearts`) % 180) : 0;
  const baseDiamonds = Math.floor(baseHearts / 25);
  const totalHearts = baseHearts + roomTaps;
  const totalDiamonds = baseDiamonds + roomDiamondsAdded;
  useEffect(() => {
    onEngagement?.(totalHearts, totalDiamonds);
  }, [totalHearts, totalDiamonds, onEngagement]);

  const [reactions, setReactions] = useState<
    Record<string, Record<string, number>>
  >({});
  const addReaction = (m: ChatMessageVM, emoji: string) => {
    if (!recordRoomReaction(roomKey, m.id, emoji)) return;
    setReactions((prev) => ({
      ...prev,
      [m.id]: { ...(prev[m.id] ?? {}), [emoji]: 1 },
    }));
    setOpenMenu(null);
  };

  const heartMessage = (m: ChatMessageVM, el: HTMLElement) => {
    // ONE heart per message — repeat taps no-op (founder: no spamming).
    if ((heartDeltas[m.id] ?? 0) >= 1) return;
    const taps = recordRoomHeart(roomKey, m.id);
    if (taps === null) return;
    setHeartDeltas((prev) => ({ ...prev, [m.id]: 1 }));
    setRoomTaps((prev) => prev + 1);
    // Local flutter on every tap.
    const floatId = `${m.id}-${Date.now().toString(36)}`;
    setFloats((prev) => [...prev, { id: floatId, msgId: m.id }]);
    setTimeout(
      () => setFloats((prev) => prev.filter((f) => f.id !== floatId)),
      950
    );
    // Every 25th tap: the app-wide explosion — one diamond flies to the
    // room's ◆ counter, one to the creator (bus also credits the viewer's
    // PTS footer).
    if ((baseHearts + taps) % 25 === 0) {
      rewards?.rewardFromHeart({
        heartRect: el.getBoundingClientRect(),
        diamondRect:
          engagementTargets?.diamondRef?.current?.getBoundingClientRect() ??
          null,
        creatorRect:
          engagementTargets?.creatorRef?.current?.getBoundingClientRect() ??
          null,
        glyph: "heart",
      });
      recordRoomDiamonds(roomKey, 2);
      setRoomDiamondsAdded((prev) => prev + 2);
    }
  };

  // ── Threaded replies ──
  const [replyTarget, setReplyTarget] = useState<ChatMessageVM | null>(null);
  const startReply = (m: ChatMessageVM) => {
    setReplyTarget(m);
    setOpenMenu(null);
    // Highlight the original (the pinned-jump flash).
    setHighlightId(m.id);
    if (highlightTimer.current) clearTimeout(highlightTimer.current);
    highlightTimer.current = setTimeout(() => setHighlightId(null), 1400);
  };

  // ── SHARING: EVERY ITEM IS WIRED TO A REAL FLOW, OR IT IS NOT SHOWN ──
  // Founder 2026-10-19: no action may show success unless the thing actually
  // happened. "Send DM" and the three pinned-bar menus (Repost / Quote post /
  // React / Send via DM) only toasted that a DM went out or a post was on its
  // way — nothing was sent or posted. Each now goes through the platform's
  // real flow — the DM composer (success only after both conversation POSTs),
  // POST /api/posts, the Clip Studio — and only where a real referent exists:
  // a server row, a real Stream, a real TokenLaunch. Demo and fixture rows get
  // none of them.
  const { shareViaDM, dmModal } = useShareDM();
  const tokenQuote = useTokenQuote();
  const [quoteStream, setQuoteStream] = useState<StreamShareTarget | null>(null);
  const [reactSource, setReactSource] = useState<ReactionSourceClip | null>(null);
  /** Prefilled body of a pinned-message text quote (CreatePostModal). */
  const [textQuote, setTextQuote] = useState<string | null>(null);
  const [reposting, setReposting] = useState(false);

  // May a message's content leave this room? (see the openRead prop). The
  // frat keys are members-only on the server whatever a host says.
  const memberRoom = roomKey.startsWith("sq-") || roomKey.startsWith("s-");
  const contentMayLeave =
    !memberRoom &&
    (openRead ??
      (roomKey.startsWith("m-") ||
        roomKey.startsWith("p-") ||
        roomKey.startsWith("col-")));
  const roomUrl = () => {
    const path = roomPathFor(roomKey);
    if (typeof window === "undefined") return path ?? "";
    return path ? `${window.location.origin}${path}` : window.location.href;
  };

  const viewerLc = viewer?.toLowerCase() ?? null;
  /** "Send DM" means DM the AUTHOR (the label says so): only on a server row
   *  (which alone carries the author's user id) by somebody else. */
  const canDmAuthor = (m: ChatMessageVM) =>
    viewerLc !== null &&
    !m.mine &&
    !m.system &&
    !!m.userId &&
    isServerMessageId(m.id) &&
    m.handle.toLowerCase() !== viewerLc;

  // ── WARN / KICK / BAN ON A SERVER ROOM ARE THE SERVER'S ──
  // The rooms API's PATCH moderates the AUTHOR of a message: the server looks
  // the person up from the message (never a handle or id the client sends),
  // refuses anyone but the room's owner (403 NOT_ADMIN), the owner, the
  // actor themself and a notice, and applies a frat's roster rules to a kick
  // or ban. Offered only where it can succeed: a server-backed room whose GET
  // says this viewer is its admin (serverAdmin — never the host's visual
  // grant), on a real, confirmed server row that is somebody else's message —
  // known to be, so never while the viewer's handle is unknown (a host that
  // passed none and an /api/me that failed: every row would read as someone
  // else's, the owner's own included). Success is the server's notice row
  // joining the feed — every viewer's poll carries the same line; a refusal
  // changes nothing and says why. Kick is never offered in a collection
  // room: it has no membership to remove.
  const kickApplies = !roomKey.startsWith("col-");
  const canModerateServerRow = (m: ChatMessageVM) =>
    serverBacked === true &&
    serverAdmin &&
    isServerMessageId(m.id) &&
    m.status === undefined &&
    !m.system &&
    !m.notice &&
    !m.mine &&
    viewerLc !== null &&
    m.handle.toLowerCase() !== viewerLc;
  /** One moderation at a time. While one is out, the Warn / Kick / Ban items
   *  are disabled (`moderating`), and a tap that still gets through is told
   *  to wait — never dropped without a word. */
  const moderatingRef = useRef(false);
  const [moderating, setModerating] = useState(false);
  const moderateOnServer = async (m: ChatMessageVM, action: UserModeration) => {
    setOpenMenu(null);
    if (moderatingRef.current) {
      showToast("Wait for the last moderation to finish, then try again.");
      return;
    }
    moderatingRef.current = true;
    setModerating(true);
    const epoch = epochRef.current;
    // ── THE MODERATOR'S OWN NOTICE IS TOLD ONCE: THROUGH onUserModerated ──
    // A poll can carry the notice before the PATCH's answer does (it commits
    // first). Member notices a page brings while this is out wait here
    // (tellMemberNotices) for the answer: the one it names is this Kick /
    // Ban, which the host hears below with the server's removedMember —
    // never again as a notice. The rest are told once it answers. No notice
    // in the answer (an older server, which says no removedMember either), a
    // refusal or no answer: whatever came is told as any viewer's would be —
    // nothing told the host of it. A room changed meanwhile tells nothing.
    // While it is out, no page's member count is told either (tellRoomMeta):
    // the answer's own memberCount is the word (an older server's answer has
    // none, and the host takes one off), and the next page is told.
    const parked = { epoch, list: [] as MemberNotice[] };
    parkedNoticesRef.current = parked;
    /** The notice this PATCH answered with, once it has. */
    let own: string | null = null;
    try {
      const res = await moderateRoomMessage(roomKey, m.id, action);
      if (epochRef.current !== epoch) return;
      if (!res.ok) {
        showToast(moderationFailureCopy(action, res.error, m.handle));
        return;
      }
      const notice = res.notice;
      own = notice?.id ?? null;
      // The server's notice row is the success: it joins the feed exactly as
      // every other viewer's poll will carry it (a ban's also takes the
      // person's earlier rows with it — receivePoll).
      if (notice) commitFeed((f) => receivePoll(f, [notice], viewerRef.current));
      else showToast(`@${m.handle} was ${MODERATION_VERB[action].past}.`);
      if (action === "ban" && !notice) {
        const until = Date.now() + clockRef.current.offsetMs;
        commitFeed((f) => dropAuthorRows(f, { id: m.userId, handle: m.handle }, until));
      }
      // The host's half (its member count), only now — after the server's
      // ok — with the server's own word on whether a membership went, and
      // the count that removal left (absent when none went, or from an older
      // server).
      onUserModeratedRef.current?.(
        action,
        { id: notice?.target?.id ?? m.userId ?? "", handle: notice?.target?.handle ?? m.handle },
        res.removedMember,
        res.memberCount
      );
    } finally {
      moderatingRef.current = false;
      setModerating(false);
      if (parkedNoticesRef.current === parked) parkedNoticesRef.current = null;
      if (epochRef.current === epoch) tellMemberNotices(parked.list.filter((n) => n.id !== own));
    }
  };
  const warnOnServer = (m: ChatMessageVM) => void moderateOnServer(m, "warn");
  const kickOnServer = (m: ChatMessageVM) => void moderateOnServer(m, "kick");
  const banOnServer = (m: ChatMessageVM) => void moderateOnServer(m, "ban");
  /** The owner's list of who is banned here (GET /bans, Unban): a room that
   *  has an owner — never m- / p-, whose admin is nobody. */
  const canReviewBans =
    serverBacked === true && serverAdmin && /^(c|sq|s|col)-/.test(roomKey);
  /** The owner's Unban in the Banned users sheet answered that no live ban
   *  exists for that person now: `lifted` — this PATCH lifted it, `notice`
   *  the "unban" line every viewer's poll will carry — or NOT_FOUND (lifted
   *  from another tab). Their history is the server's again, so the owner
   *  sees it at once: the ban this mount remembered is lifted (the notice
   *  through receivePoll, exactly as a poll brings it; without one, liftBan
   *  at the server's now) and the room runs its restore read — the same
   *  read a poll's unban notice cues. The host hears of it only on the ok. A
   *  sheet answering for another room (the room changed under it) is
   *  ignored. */
  const unbannedInSheet = useCallback(
    (room: string, b: RoomBanEntry, notice: ServerRoomMessage | null, lifted: boolean) => {
      if (room !== roomKey || settledRef.current !== "server") return;
      if (notice) commitFeed((f) => receivePoll(f, [notice], viewerRef.current));
      else {
        const at = Date.now() + clockRef.current.offsetMs;
        commitFeed((f) => liftBan(f, { id: b.userId, handle: b.handle }, at));
      }
      restoreRef.current?.();
      if (lifted) onUserModeratedRef.current?.("unban", { id: b.userId, handle: b.handle }, false);
    },
    [roomKey, commitFeed]
  );
  // ── A GATED ROOM'S WORDS DO NOT RIDE OUT IN A DM ──
  // The prefill used to quote the message ("Re: “…” in <room>") on the theory
  // that quoting the author back to themselves leaks nothing — but the DM
  // composer let the sender press Change and pick ANYONE, so members-only and
  // token-gated text went to people the room's own server gate refuses. Two
  // locks now, either sufficient alone: the recipient is fixed to the author
  // (lockRecipient — no Change), and where the content may not leave the room
  // the prefill is the room link alone, exactly as pinnedMessageItems shares
  // a gated pin. The recipient meets the room's gate on the other side.
  const dmAuthor = (m: ChatMessageVM) => {
    setOpenMenu(null);
    if (!m.userId) return;
    const body = m.text.trim();
    const url = roomUrl();
    shareViaDM({
      title: `@${m.handle}`,
      subtitle: roomName,
      avatarUrl: m.avatarUrl ?? undefined,
      recipient: {
        id: m.userId,
        username: m.handle,
        displayName: m.displayName,
        avatarUrl: m.avatarUrl,
      },
      lockRecipient: true,
      message:
        contentMayLeave && body
          ? `Re: “${clipText(body, 140)}” in ${roomName}`
          : `Re: your message in ${roomName}${
              !contentMayLeave && url ? `\n${url}` : ""
            }`,
    });
  };

  // The live pin's real stream — never a demo room id, whatever the host sent.
  const liveShare =
    livePin?.share && !isDemoRoomId(livePin.share.id) ? livePin.share : null;
  async function repostStream(stream: StreamShareTarget) {
    if (reposting) return;
    setReposting(true);
    try {
      const res = await fetch("/api/posts", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ streamId: stream.id }),
      });
      showToast(
        res.ok
          ? "Reposted to your feed"
          : res.status === 401
            ? "Sign in to repost."
            : "Couldn't repost — try again."
      );
    } catch {
      showToast("Couldn't repost — check your connection.");
    } finally {
      setReposting(false);
    }
  }
  const liveItems: PinAction[] = liveShare
    ? [
        { label: "Repost", onClick: () => void repostStream(liveShare) },
        { label: "Quote post", onClick: () => setQuoteStream(liveShare) },
        {
          label: "React",
          onClick: () =>
            setReactSource(
              makeReactionSource({
                id: liveShare.id,
                title: liveShare.title,
                thumbnailUrl: liveShare.backgroundUrl,
                postText: liveShare.backgroundUrl ? null : liveShare.title,
                author: {
                  username: liveShare.host.username,
                  avatarUrl: liveShare.host.avatarUrl,
                },
              })
            ),
        },
        {
          label: "Send via DM",
          onClick: () =>
            shareViaDM({
              title: liveShare.title,
              subtitle: `@${liveShare.host.username}${
                liveShare.token ? ` · $${liveShare.token.ticker}` : ""
              }`,
              avatarUrl:
                liveShare.token?.imageUrl ??
                liveShare.host.avatarUrl ??
                undefined,
              emoji: "🔴",
              message: `${livePin?.label ?? liveShare.title}\n${
                typeof window !== "undefined" ? window.location.origin : ""
              }/streams/${liveShare.id}`,
            }),
        },
      ]
    : [];

  // The token pin's launch — resolved once per linked mint. A fixture mint
  // (or one the route marks `fixture`, or a 404) resolves nothing, and the
  // pin then offers none of the share actions: a token Q-card of a fixture
  // reaches other people's timelines as an empty shell (POST /api/posts
  // refuses it anyway).
  const tokenMint = tokenPin?.mint ?? null;
  const [tokenLaunch, setTokenLaunch] = useState<FakeSigmaLaunch | null>(null);
  useEffect(() => {
    setTokenLaunch(null);
    if (!tokenMint || isFixtureMint(tokenMint)) return;
    let alive = true;
    void (async () => {
      try {
        const res = await fetch(
          `/api/launchpad/${encodeURIComponent(tokenMint)}`,
          { cache: "no-store" }
        );
        if (!res.ok) return;
        const data = (await res.json()) as {
          launch?: FakeSigmaLaunch;
          fixture?: boolean;
        };
        if (alive && data.launch && data.fixture !== true) {
          setTokenLaunch(data.launch);
        }
      } catch {
        /* unresolved → no share actions, never a failing click */
      }
    })();
    return () => {
      alive = false;
    };
  }, [tokenMint]);
  const tokenItems: PinAction[] =
    tokenLaunch && tokenLaunch.mint === tokenMint
      ? [
          { label: "Repost", onClick: () => void tokenQuote.repost(tokenLaunch) },
          { label: "Quote post", onClick: () => tokenQuote.openQuote(tokenLaunch) },
          { label: "React", onClick: () => tokenQuote.openReact(tokenLaunch) },
          {
            label: "Send via DM",
            onClick: () =>
              shareViaDM({
                title: `$${tokenLaunch.ticker} · ${tokenLaunch.name}`,
                subtitle: tokenPin?.sub,
                avatarUrl:
                  tokenPin?.imageUrl ?? tokenLaunch.imageUrl ?? undefined,
                emoji: tokenLaunch.emoji,
                message: `$${tokenLaunch.ticker} on Sigma\n${
                  typeof window !== "undefined" ? window.location.origin : ""
                }/launchpad?tab=dex&v2=${encodeURIComponent(tokenLaunch.mint)}`,
              }),
          },
        ]
      : [];

  /** The pinned message's share actions. No Repost: there is no Post to
   *  repost and no column to reference a room message. Only a server row
   *  (a real message, never a seeded one) gets any. */
  const pinnedMessageItems = (m: ChatMessageVM): PinAction[] => {
    if (m.system || serverBacked !== true || !isServerMessageId(m.id)) return [];
    const url = roomUrl();
    const body = m.text.trim() || (m.imageUrl ? "📷 Image" : "");
    const items: PinAction[] = [
      {
        label: "Send via DM",
        onClick: () =>
          shareViaDM(
            contentMayLeave
              ? {
                  title: `Pinned in ${roomName}`,
                  subtitle: `@${m.handle}`,
                  avatarUrl: m.avatarUrl ?? undefined,
                  emoji: "📌",
                  message: `📌 Pinned in ${roomName} — @${m.handle}: “${clipText(body, 280)}”${url ? `\n${url}` : ""}`,
                }
              : {
                  // Gated / members-only room: the link alone. The
                  // recipient meets the room's own gate on the other side.
                  title: `Pinned in ${roomName}`,
                  emoji: "📌",
                  message: `📌 There's a pinned message in ${roomName}${url ? `\n${url}` : ""}`,
                }
          ),
      },
    ];
    // A text quote (CueCardMenu's initialBody pattern — no Q-card exists for
    // a room message) publishes the content, so open rooms only.
    if (contentMayLeave && m.text.trim() !== "") {
      const lead = `@${m.handle} in ${roomName}: “`;
      const tail = `”${url ? `\n${url}` : ""}`;
      // POST /api/posts caps the body at 500.
      const budget = Math.max(40, 500 - lead.length - tail.length);
      items.push({
        label: "Quote post",
        onClick: () => setTextQuote(`${lead}${clipText(m.text, budget)}${tail}`),
      });
    }
    return items;
  };

  const locked = joinGate != null && !joinGate.joined;
  /* Gated viewers are un-joinABLE, not merely un-joined: they must buy
     first. `locked` already blocks typing; this blocks the Join button too
     and turns on the blur. */
  const gateBlocked = gateLock != null && !joinGate?.joined;
  const handleJoin = async () => {
    if (!joinGate || joinGate.busy) return;
    const ok = await joinGate.onJoin();
    if (!ok) return;
    // Rosebot-style welcome: announce the join in the room.
    post_system(`@${viewer ?? "you"} just joined the chat`);
  };
  const post_system = (text: string) => {
    const msg: ChatMessageVM = {
      id: `local-sys-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      handle: "system",
      displayName: "System",
      avatarUrl: null,
      text,
      // The server's clock, like a send (post()): a notice sorts among the
      // server's rows. The offset is 0 until a page measured it.
      ts: Date.now() + clockRef.current.offsetMs,
      mine: false,
      system: true,
    };
    // Rule 7: stored only in a room settled local. Before the room answers it
    // waits in memory (a local settle stores it then); a real room's never is.
    if (settledRef.current !== "local") {
      setNoticeList([...noticesRef.current, msg]);
      return;
    }
    appendRoomMessage(roomKey, msg);
    setLocalRows((prev) => [...(prev ?? []), msg]);
  };
  // Hand the host its announcement line (every render — post_system
  // closes over fresh state; the cleanup nulls it on unmount).
  useEffect(() => {
    if (!announceRef) return;
    announceRef.current = post_system;
    return () => {
      announceRef.current = null;
    };
  });

  const pickFile = (accept: string) => {
    const input = fileRef.current;
    if (!input) return;
    input.accept = accept;
    setAttachOpen(false);
    input.click();
  };

  const currentEntry =
    pinStack.length > 0
      ? pinStack[Math.min(pinnedIdx, pinStack.length - 1)]
      : null;

  // ── CHAT OFF: no feed, no composer ──
  // After every hook (an early return above any of them would change the
  // hook order between renders). Plain and final: the room is not loading and
  // not empty — its creator chose not to have one.
  if (chatOff) {
    return (
      <div
        className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2 px-6 py-10 text-center"
        data-testid="chat-room-off"
      >
        <span className="grid h-10 w-10 place-items-center rounded-xl bg-white/[0.04] text-ink-300 ring-1 ring-inset ring-white/10">
          <MessageCircleOff size={18} />
        </span>
        <p className="text-[13.5px] font-bold text-white">Chat is off</p>
        <p className="max-w-xs text-[12px] leading-snug text-ink-400">
          The creator launched {roomName} without a community chat.
        </p>
      </div>
    );
  }

  // ── BANNED / REMOVED: final, like chat off ──
  // The server refused this viewer the room (403 BANNED; or 403 MEMBERS_ONLY
  // in a room this mount could read). No feed, no composer and nothing of
  // the local layer: a banned viewer typing into a room nobody else can see
  // would be the silent failure the send model was built to end. A banned
  // room leaves this state only when its slow re-ask is served a real page
  // (askWhileBanned in the sync effect).
  if (settled === "banned" || settled === "removed") {
    const banned = settled === "banned";
    return (
      <div
        className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2 px-6 py-10 text-center"
        data-testid={banned ? "chat-room-banned" : "chat-room-removed"}
      >
        <span className="grid h-10 w-10 place-items-center rounded-xl bg-rose-500/10 text-rose-300 ring-1 ring-inset ring-rose-400/20">
          {banned ? <Ban size={18} /> : <UserX size={18} />}
        </span>
        <p className="text-[13.5px] font-bold text-white">
          {banned ? "You've been banned from this chat" : "You were removed from this chat"}
        </p>
        <p className="max-w-xs text-[12px] leading-snug text-ink-400">
          {banned
            ? `The owner of ${roomName} banned you, so you can't read or post here.`
            : `You're no longer on ${roomName}'s roster, so its chat is closed to you.`}
        </p>
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* ── Strip: pinned bubble (narrower) + its ⋮ + Chat/Chart/Leaderboard
            tab buttons (founder 2026-08-18). ── */}
      {(currentEntry || panelTabs || canReviewBans) && (
        <div className="flex items-center gap-2 px-3 pt-2">
          {/* Founder 2026-08-18: the live entry IS a normal pin — same
              charcoal bubble, notch stack, ⋮ menu; Join chip at its right.
              It competes on recency, so ONE pin shows at a time. */}
          {currentEntry?.kind === "live" && livePin && (
            <div className="relative flex min-w-0 max-w-[560px] flex-1 items-center rounded-xl border border-ink-700/70 bg-ink-900/80 backdrop-blur-sm">
              <button
                type="button"
                onClick={jumpToPinned}
                aria-label={
                  pinStack.length > 1
                    ? `Creator is live — pin ${Math.min(pinnedIdx, pinStack.length - 1) + 1} of ${pinStack.length}, show next`
                    : "Creator is live — join the live room"
                }
                className="flex min-w-0 flex-1 items-center gap-2.5 px-3.5 py-2 text-left transition-colors hover:bg-white/[0.03]"
              >
                <span className="flex shrink-0 flex-col gap-[2px]" aria-hidden>
                  {(pinStack.length > 3 ? [0, 1, 2] : pinStack.map((_, i) => i)).map(
                    (i) => (
                      <span
                        key={i}
                        className={cn(
                          "w-[3px] rounded-full",
                          pinStack.length > 3 ? "h-2" : "h-3",
                          i === Math.min(pinnedIdx, pinStack.length - 1) % 3
                            ? "bg-green-400"
                            : "bg-green-400/30"
                        )}
                      />
                    )
                  )}
                </span>
                <span className="relative flex h-2 w-2 shrink-0">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-green-400 opacity-60" />
                  <span className="relative inline-flex h-2 w-2 rounded-full bg-green-400" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[10.5px] font-bold uppercase tracking-[0.12em] text-green-300">
                    Creator is Live
                  </span>
                  <span className="block truncate text-[12.5px] font-semibold text-green-300">
                    {livePin.label}
                  </span>
                </span>
                {typeof livePin.listeners === "number" && (
                  <span className="ml-1 inline-flex shrink-0 items-center gap-1 text-[11px] font-bold tabular-nums text-ink-300">
                    <Headphones size={11} />
                    {livePin.listeners >= 1000
                      ? `${(livePin.listeners / 1000).toFixed(1)}K`
                      : livePin.listeners}
                    <span className="hidden font-semibold text-ink-500 sm:inline">
                      listening
                    </span>
                  </span>
                )}
              </button>
              <button
                type="button"
                onClick={livePin.onJoin}
                className="mr-1 inline-flex h-7 shrink-0 items-center gap-1.5 rounded-lg bg-green-500 px-3 text-[11.5px] font-bold text-black transition hover:bg-green-400"
              >
                <Radio size={12} /> Join
              </button>
              {/* ⋮ — the real stream's share actions (liveItems: none on a
                  demo space) + the admin's Unpin. No items, no ⋮. */}
              <PinActionsMenu
                label="Live pin actions"
                open={pinMenuOpen}
                setOpen={setPinMenuOpen}
                items={[
                  ...liveItems,
                  ...(isAdmin
                    ? [
                        {
                          label: "Unpin",
                          icon: <PinOff size={14} />,
                          danger: true,
                          onClick: () => {
                            setRoomLivePinHidden(roomKey, true);
                            setLivePinMeta((m) =>
                              m ? { ...m, hidden: true } : m
                            );
                          },
                        },
                      ]
                    : []),
                ]}
              />
            </div>
          )}
          {currentEntry?.kind === "token" && tokenPin && (
            <div className="relative flex min-w-0 max-w-[560px] flex-1 items-center rounded-xl border border-ink-700/70 bg-ink-900/80 backdrop-blur-sm">
              <button
                type="button"
                onClick={jumpToPinned}
                aria-label={
                  pinStack.length > 1
                    ? `Linked token — pin ${Math.min(pinnedIdx, pinStack.length - 1) + 1} of ${pinStack.length}, show next`
                    : "Linked token — open the chart"
                }
                className="flex min-w-0 flex-1 items-center gap-2.5 px-3.5 py-2 text-left transition-colors hover:bg-white/[0.03]"
              >
                <span className="flex shrink-0 flex-col gap-[2px]" aria-hidden>
                  {(pinStack.length > 3 ? [0, 1, 2] : pinStack.map((_, i) => i)).map(
                    (i) => (
                      <span
                        key={i}
                        className={cn(
                          "w-[3px] rounded-full",
                          pinStack.length > 3 ? "h-2" : "h-3",
                          i === Math.min(pinnedIdx, pinStack.length - 1) % 3
                            ? "bg-green-400"
                            : "bg-green-400/30"
                        )}
                      />
                    )
                  )}
                </span>
                <span className="grid h-7 w-7 shrink-0 place-items-center overflow-hidden rounded-[5px] bg-ink-800 text-[15px] ring-1 ring-inset ring-ink-700">
                  {tokenPin.imageUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={tokenPin.imageUrl}
                      alt=""
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    (tokenPin.glyph ?? "◆")
                  )}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[10.5px] font-bold uppercase tracking-[0.12em] text-green-300">
                    Linked Token
                  </span>
                  <span className="block truncate text-[12.5px] font-semibold text-white">
                    {tokenPin.label}
                    {tokenPin.sub && (
                      <span className="ml-1.5 font-semibold text-ink-400">
                        {tokenPin.sub}
                      </span>
                    )}
                  </span>
                </span>
              </button>
              <button
                type="button"
                onClick={tokenPin.onOpen}
                className="mr-1 inline-flex h-7 shrink-0 items-center gap-1.5 rounded-lg bg-green-500 px-3 text-[11.5px] font-bold text-black transition hover:bg-green-400"
              >
                <LineChart size={12} /> Chart
              </button>
              {/* ⋮ — the real launch's share actions (tokenItems: none for a
                  fixture or unresolved mint) + the admin's Unpin. */}
              <PinActionsMenu
                label="Token pin actions"
                open={pinMenuOpen}
                setOpen={setPinMenuOpen}
                items={[
                  ...tokenItems,
                  ...(isAdmin
                    ? [
                        {
                          label: "Unpin",
                          icon: <PinOff size={14} />,
                          danger: true,
                          onClick: () => {
                            setRoomTokenPinHidden(roomKey, true);
                            setTokenPinMeta((m) =>
                              m ? { ...m, hidden: true } : m
                            );
                          },
                        },
                      ]
                    : []),
                ]}
              />
            </div>
          )}
          {currentEntry?.kind === "msg" && (
            <div className="relative flex min-w-0 max-w-[560px] flex-1 items-center rounded-xl border border-ink-700/70 bg-ink-900/80 backdrop-blur-sm">
              <button
                type="button"
                onClick={jumpToPinned}
                aria-label={`Pinned message ${Math.min(pinnedIdx, pinStack.length - 1) + 1} of ${pinStack.length} — jump to it`}
                className="flex min-w-0 flex-1 items-center gap-2.5 px-3.5 py-2 text-left transition-colors hover:bg-white/[0.03]"
              >
                <span className="flex shrink-0 flex-col gap-[2px]" aria-hidden>
                  {(pinStack.length > 3 ? [0, 1, 2] : pinStack.map((_, i) => i)).map(
                    (i) => (
                      <span
                        key={i}
                        className={cn(
                          "w-[3px] rounded-full",
                          pinStack.length > 3 ? "h-2" : "h-3",
                          i === Math.min(pinnedIdx, pinStack.length - 1) % 3
                            ? "bg-green-400"
                            : "bg-green-400/30"
                        )}
                      />
                    )
                  )}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[10.5px] font-bold uppercase tracking-[0.12em] text-green-300/90">
                    Pinned{pinStack.length > 1 ? ` ${Math.min(pinnedIdx, pinStack.length - 1) + 1}/${pinStack.length}` : ""}
                    <span className="ml-1.5 normal-case tracking-normal text-ink-500">
                      {currentEntry.m.displayName}
                    </span>
                  </span>
                  <span className="block truncate text-[12.5px] text-ink-200">
                    {currentEntry.m.imageUrl && !currentEntry.m.text
                      ? "📷 Image"
                      : currentEntry.m.text}
                  </span>
                </span>
              </button>
              {/* Heart the pinned message from the bar itself (founder
                  2026-08-18) — same one-per-message rule as the feed. */}
              <button
                type="button"
                onClick={(e) => heartMessage(currentEntry.m, e.currentTarget)}
                aria-pressed={(heartDeltas[currentEntry.m.id] ?? 0) >= 1}
                aria-label={
                  (heartDeltas[currentEntry.m.id] ?? 0) >= 1
                    ? "Hearted"
                    : "Heart this pinned message"
                }
                className={cn(
                  "mr-0.5 flex h-7 min-w-7 shrink-0 items-center justify-center gap-0.5 rounded-lg px-1 text-rose-300/80 transition hover:bg-white/10 hover:text-rose-200",
                  (heartDeltas[currentEntry.m.id] ?? 0) >= 1 && "text-rose-200"
                )}
              >
                <Heart
                  size={12}
                  fill={
                    (heartDeltas[currentEntry.m.id] ?? 0) >= 1
                      ? "currentColor"
                      : "none"
                  }
                  strokeWidth={2}
                />
                {seededHeartsFor(currentEntry.m.id) +
                  Math.min(1, heartDeltas[currentEntry.m.id] ?? 0) >
                  0 && (
                  <span className="text-[10px] font-extrabold tabular-nums">
                    {seededHeartsFor(currentEntry.m.id) +
                      Math.min(1, heartDeltas[currentEntry.m.id] ?? 0)}
                  </span>
                )}
              </button>
              {/* ⋮ inside the pinned area — the message's real share actions
                  (pinnedMessageItems: Send via DM, and a text quote in open
                  rooms) + Unpin for whoever may manage this row. */}
              <PinActionsMenu
                label="Pinned message actions"
                open={pinMenuOpen}
                setOpen={setPinMenuOpen}
                items={[
                  ...pinnedMessageItems(currentEntry.m),
                  ...(canManageRow(currentEntry.m)
                    ? [
                        {
                          label: "Unpin",
                          icon: <PinOff size={14} />,
                          danger: true,
                          onClick: () => void togglePin(currentEntry.m),
                        },
                      ]
                    : []),
                ]}
              />
            </div>
          )}
          {(panelTabs || canReviewBans) && (
            <div className="relative ml-auto flex shrink-0 items-center gap-1.5">
              {headerLead}
              {(profilePin || onLinkToken || onViewProfile || canReviewBans) && (
              <span className="relative">
              <button
                type="button"
                onClick={() => setPlusMenuOpen((v) => !v)}
                aria-expanded={plusMenuOpen}
                aria-label="Room actions"
                className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-ink-700 bg-ink-900/70 text-ink-400 transition hover:border-ink-600 hover:text-white"
              >
                <Plus size={14} />
              </button>
              {plusMenuOpen && (
                <>
                  <button
                    type="button"
                    aria-label="Close menu"
                    onClick={() => setPlusMenuOpen(false)}
                    className="fixed inset-0 z-20 cursor-default"
                    tabIndex={-1}
                  />
                  <div
                    role="menu"
                    aria-label="Room actions"
                    // right-0 on the button's OWN wrapper: the menu grows
                    // LEFTWARD into the room, so it survives being the
                    // only control in the strip (frats pre-link) where
                    // left-0 ran ~106px past the room edge.
                    className={cn("absolute right-0 top-[calc(100%+4px)]", MENU_PANEL_CLASS)}
                  >
                    {profilePin && (
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setPlusMenuOpen(false);
                          profilePin.onToggle();
                        }}
                        className={MENU_ITEM_CLASS}
                      >
                        {profilePin.pinned ? (
                          <>
                            <PinOff size={14} className="text-green-300" /> Unpin
                          </>
                        ) : (
                          <>
                            <Pin size={14} className="text-green-300" /> Pin to
                            Profile
                          </>
                        )}
                      </button>
                    )}
                    {onLinkToken && (
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setPlusMenuOpen(false);
                          onLinkToken();
                        }}
                        className={MENU_ITEM_CLASS}
                      >
                        <Link2 size={14} className="text-green-300" /> Link
                        Token
                      </button>
                    )}
                    {onViewProfile && (
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setPlusMenuOpen(false);
                          onViewProfile();
                        }}
                        className={MENU_ITEM_CLASS}
                      >
                        <User size={14} className="text-green-300" /> View
                        Profile
                      </button>
                    )}
                    {canReviewBans && (
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setPlusMenuOpen(false);
                          setBansOpen(true);
                        }}
                        className={MENU_ITEM_CLASS}
                      >
                        <Ban size={14} className="text-rose-300" /> Banned
                        users
                      </button>
                    )}
                  </div>
                </>
              )}
              </span>
              )}
              {panelTabs?.options.map((mode) => {
                const active = panelTabs.active === mode;
                const label =
                  mode === "chat" ? "Chat" : mode === "chart" ? "Chart" : "Leaderboard";
                return (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => panelTabs.onSelect(mode)}
                    aria-pressed={active}
                    className={cn(
                      "h-8 rounded-lg px-3 text-[11.5px] font-bold transition",
                      active
                        ? "bg-green-500 text-black hover:bg-green-400"
                        : "border border-ink-700 bg-ink-900/70 text-ink-400 hover:border-ink-600 hover:text-white"
                    )}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ── Feed — full-bleed space wallpaper, narrow content column.
             Wrapped so the un-joined blackout can sit OVER it: the feed
             itself scrolls, so an overlay inside would scroll away with the
             messages. ── */}
      <div className="relative flex min-h-0 flex-1 flex-col">
      <div
        ref={scrollRef}
        data-chat-scroll
        className={cn(
          "flex-1 overflow-y-auto bg-ink-900 px-4 py-4",
          // Blur rides the CONTENT, not the wrapper, so the gray-out layer
          // and the disclaimer above it stay crisp and readable.
          // select-none because blurred-but-selectable text is copyable, and
          // a reader who copies it has defeated the whole treatment.
          gateBlocked && "select-none blur-[5px]"
        )}
        style={{ backgroundImage: SPACE_TILE_URI, backgroundSize: "260px 260px" }}
      >
        {messages === null ? (
          <div className="flex justify-center pt-10">
            <Loader2 size={18} className="animate-spin text-ink-400" />
          </div>
        ) : messages.length === 0 ? (
          <div className="pt-10 text-center text-sm text-ink-500">
            {/* A room this session may not read shows none of its messages
                — never "none yet". */}
            {settled === "no-access"
              ? "You can't read this chat right now."
              : "No messages yet — say gm."}
          </div>
        ) : (
          <div className="flex w-full flex-col">
            {messages.map((m, i) => {
              const prev = messages[i - 1];
              const next = messages[i + 1];
              const newGroup =
                !prev || prev.handle !== m.handle || m.ts - prev.ts > 5 * 60_000;
              const groupEnd =
                !next || next.handle !== m.handle || next.ts - m.ts > 5 * 60_000;
              const serverMod = canModerateServerRow(m);
              return (
                <MessageRow
                  key={m.id}
                  m={m}
                  newGroup={newGroup}
                  groupEnd={groupEnd}
                  highlighted={highlightId === m.id}
                  canManage={canManageRow(m)}
                  menuOpen={openMenu?.id === m.id ? openMenu.kind : null}
                  onMenu={(kind) =>
                    setOpenMenu(kind ? { id: m.id, kind } : null)
                  }
                  onTogglePin={(x) => {
                    setOpenMenu(null);
                    void togglePin(x);
                  }}
                  onDelete={(x) => void deleteMessage(x)}
                  onWarn={walkthroughModeration ? warnUser : serverMod ? warnOnServer : undefined}
                  onKick={walkthroughModeration ? kickUser : serverMod && kickApplies ? kickOnServer : undefined}
                  onBan={walkthroughModeration ? banUser : serverMod ? banOnServer : undefined}
                  moderationBusy={serverMod && moderating}
                  onReply={startReply}
                  onShareDm={canDmAuthor(m) ? dmAuthor : undefined}
                  failNote={
                    m.status !== "failed"
                      ? undefined
                      : settled === "no-access"
                        ? "You can't post here yet"
                        : refusals[m.id]
                  }
                  onRetry={
                    (m.status === "failed" || m.status === "unknown") &&
                    serverBacked === true &&
                    !composerDisabled &&
                    !locked
                      ? retrySend
                      : undefined
                  }
                  onDiscard={
                    m.status === "failed" || m.status === "unknown"
                      ? discardSend
                      : undefined
                  }
                  hearts={seededHeartsFor(m.id) + Math.min(1, heartDeltas[m.id] ?? 0)}
                  hearted={(heartDeltas[m.id] ?? 0) >= 1}
                  floating={floats.filter((f) => f.msgId === m.id).length}
                  onHeart={heartMessage}
                  reactions={reactions[m.id] ?? {}}
                  onReact={addReaction}
                  onImageLoad={onImageLoad}
                />
              );
            })}
          </div>
        )}
      </div>

      {toast && (
        <div className="pointer-events-none flex justify-center pb-1">
          <span className="animate-sigma-pop-in rounded-xl border border-ink-600 bg-ink-800 px-4 py-2 text-[12.5px] font-semibold text-white shadow-2xl">
            {toast}
          </span>
        </div>
      )}

      {/* The share flows' own surfaces — each portals itself to <body>
          (or is portaled here) and mounts nothing until first used. */}
      {dmModal}
      {tokenQuote.composer}
      {canReviewBans && (
        <BannedUsersSheet
          roomKey={roomKey}
          roomName={roomName}
          open={bansOpen}
          onClose={() => setBansOpen(false)}
          onUnbanned={unbannedInSheet}
        />
      )}
      {quoteStream && (
        <QuoteStreamModal
          stream={quoteStream}
          onClose={() => setQuoteStream(null)}
        />
      )}
      <ReactStudioLauncher
        source={reactSource}
        onClose={() => setReactSource(null)}
      />
      {textQuote !== null &&
        createPortal(
          <div className="fixed inset-0 z-[220]">
            <Suspense fallback={null}>
              <CreatePostModal
                open
                initialBody={textQuote}
                onClose={() => setTextQuote(null)}
              />
            </Suspense>
          </div>,
          document.body
        )}

      {/* ⚠️ THE UN-JOINED BLACKOUT (founder 2026-10-16): "the chat sits
          semi-gradient blacked out until they join — they can see it, but
          can't type."

          pointer-events-none IS THE WHOLE CONTRACT. The viewer must still be
          able to scroll and read the room before deciding to join; this only
          dims. Typing was already blocked by `locked` on the composer — the
          long-standing join gate — so this layer adds the VISIBLE half of a
          rule the composer was already enforcing invisibly.

          Denser at the bottom: the gradient deepens toward the composer, so
          the Join button sits at the darkest point and reads as the way
          through rather than as one more disabled control. */}
      {locked && (
        <span
          aria-hidden
          className="pointer-events-none absolute inset-0 z-[5] bg-gradient-to-b from-black/30 via-black/55 to-black/80"
        />
      )}
      </div>

      {/* ── Composer — compact centered rectangle + paperclip attach menu. ── */}
      <style>{`
        @keyframes sigma-chat-heart-float {
          from { transform: translateY(0); opacity: 0.95; }
          to   { transform: translateY(-26px); opacity: 0; }
        }
      `}</style>
      <div className="border-t border-ink-700/70 bg-ink-900/85 p-2.5 backdrop-blur-md">
        {replyTarget && (
          <div className={cn("mb-1.5 flex items-center gap-2 rounded-lg border-l-2 border-green-400/70 bg-white/[0.04] px-2.5 py-1.5", COMPOSER_COLUMN)}>
            <span className="min-w-0 flex-1 truncate text-[11.5px] text-ink-300">
              Replying to{" "}
              <span className="font-bold text-green-300">
                {replyTarget.displayName}
              </span>{" "}
              — {replyTarget.text || "📷 Image"}
            </span>
            <button
              type="button"
              onClick={() => setReplyTarget(null)}
              aria-label="Cancel reply"
              className="grid h-5 w-5 shrink-0 place-items-center rounded-md text-ink-500 transition hover:bg-white/10 hover:text-white"
            >
              <X size={11} />
            </button>
          </div>
        )}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (draft.trim() === "") return;
            post(
              draft,
              undefined,
              replyTarget
                ? {
                    handle: replyTarget.handle,
                    displayName: replyTarget.displayName,
                    text: replyTarget.text || "📷 Image",
                  }
                : undefined,
              replyTarget?.id ?? null
            );
            setDraft("");
            setReplyTarget(null);
          }}
          className={cn("flex flex-col gap-1.5", COMPOSER_COLUMN)}
        >
          {error && (
            <p role="alert" className="text-[12.5px] text-red-400">
              {error}
            </p>
          )}
          {composerHint}
          {/* The membership is gone (a community kick: the room may still
              read; or a gate that refuses a non-member). Says so until the
              viewer joins again (the host's join gate is back through
              onMembershipLost) — "removed" only when this mount saw the
              owner's kick / ban notice about the viewer. */}
          {removedNote !== null && (settled === "server" || settled === "no-access") && (
            <div
              role="status"
              className={cn("flex items-start gap-2 rounded-xl border border-rose-400/25 bg-rose-400/[0.07] px-2.5 py-1.5", COMPOSER_COLUMN)}
            >
              <UserX size={12} className="mt-[3px] shrink-0 text-rose-300" />
              <p className="text-[11.5px] leading-snug text-rose-200/90">
                {removedNote === "removed"
                  ? "You were removed from this chat"
                  : "You're not a member of this chat"}
                {/* "Join" only where the host brings its Join back. */}
                {joinGate && onMembershipLost
                  ? removedNote === "removed"
                    ? " — join again to post."
                    : " — join to post."
                  : "."}
              </p>
            </div>
          )}
          {/* ⚠️ THE DISCLAIMER THAT MAKES THE LOCK HONEST (founder
              2026-10-16). A disabled Join button with a blurred feed above
              it is a dead end unless it says WHY and what unlocks it. Sits
              in the composer band — the same place the viewer's eye already
              is when they discover they cannot type. */}
          {gateBlocked && (
            <div className={cn("flex items-start gap-2 rounded-xl border border-amber-400/25 bg-amber-400/[0.07] px-2.5 py-1.5", COMPOSER_COLUMN)}>
              <Lock size={12} className="mt-[3px] shrink-0 text-amber-300" />
              <p className="text-[11.5px] leading-snug text-amber-200/90">
                This chat is token-gated. Hold{" "}
                <span className="font-bold">${gateLock?.ticker}</span> to join
                and read it — you can buy from the trading panel without
                leaving this page.
              </p>
            </div>
          )}
          <div className="relative flex items-center gap-1.5">
            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void attachMeme(f);
                e.currentTarget.value = "";
              }}
            />
            {/* Attach menu — paperclip, opens Photo / GIF options. */}
            {attachOpen && (
              <>
                <button
                  type="button"
                  aria-label="Close attachment menu"
                  onClick={() => setAttachOpen(false)}
                  className="fixed inset-0 z-10 cursor-default"
                  tabIndex={-1}
                />
                <div
                  role="menu"
                  aria-label="Attachment options"
                  className="absolute bottom-11 left-0 z-20 w-[150px] overflow-hidden rounded-xl border border-ink-600 bg-ink-800 py-1 shadow-[0_18px_50px_-20px_rgba(0,0,0,0.9)]"
                >
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => pickFile("image/*")}
                    className="flex w-full items-center gap-2.5 px-3 py-2 text-left text-[13px] font-semibold text-white transition hover:bg-white/[0.06]"
                  >
                    <ImagePlus size={15} className="text-green-300" /> Photo
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => pickFile("image/gif")}
                    className="flex w-full items-center gap-2.5 px-3 py-2 text-left text-[13px] font-semibold text-white transition hover:bg-white/[0.06]"
                  >
                    <Clapperboard size={15} className="text-green-300" /> GIF
                  </button>
                </div>
              </>
            )}
            <button
              type="button"
              onClick={() => setAttachOpen((v) => !v)}
              disabled={composerDisabled || locked || uploading}
              aria-expanded={attachOpen}
              aria-label="Add an attachment"
              title="Attach"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-ink-300 transition hover:bg-white/10 hover:text-white disabled:cursor-not-allowed disabled:opacity-50"
            >
              {uploading ? (
                <Loader2 size={16} className="animate-spin" />
              ) : (
                <Paperclip size={16} />
              )}
            </button>
            <input
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder={
                locked
                  ? `Join to chat in ${roomName}`
                  : composerDisabled
                    ? "Read-only"
                    : `Message ${roomName}…`
              }
              aria-label={`Message ${roomName}`}
              disabled={composerDisabled || locked}
              className="h-9 min-w-0 flex-1 rounded-xl border border-ink-700 bg-ink-900 px-3.5 text-[13.5px] text-white placeholder:text-ink-500 transition-colors focus:border-green-400/55 focus:outline-none disabled:opacity-60"
            />
            {locked ? (
              <button
                type="button"
                onClick={() => void handleJoin()}
                /* Gated → NOT joinable. The server already refuses
                   (/api/communities/[mint]/join answers "you no longer hold
                   enough $TICKER"), so this is the honest face of a rule
                   that was being enforced only after the click. */
                disabled={joinGate?.busy || gateBlocked}
                aria-label={
                  gateBlocked
                    ? `Hold $${gateLock?.ticker} to join ${roomName}`
                    : `Join ${roomName}`
                }
                title={
                  gateBlocked
                    ? `Buy $${gateLock?.ticker} to unlock this chat`
                    : undefined
                }
                className={cn(
                  "flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-xl px-8 text-[13px] font-bold transition active:scale-[0.98] disabled:opacity-60",
                  gateBlocked
                    ? "cursor-not-allowed bg-ink-700 text-ink-400"
                    : "bg-green-500 text-black hover:bg-green-400"
                )}
              >
                {joinGate?.busy ? (
                  <Loader2 size={14} className="animate-spin" />
                ) : gateBlocked ? (
                  <>
                    <Lock size={13} strokeWidth={2.5} />
                    Join
                  </>
                ) : (
                  "Join"
                )}
              </button>
            ) : (
              <button
                type="submit"
                disabled={composerDisabled || draft.trim() === ""}
                aria-label="Send message"
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-green-500 text-black transition hover:bg-green-400 disabled:cursor-not-allowed disabled:bg-ink-700 disabled:text-ink-500"
              >
                <Send size={15} />
              </button>
            )}
          </div>
        </form>
      </div>
    </div>
  );
}

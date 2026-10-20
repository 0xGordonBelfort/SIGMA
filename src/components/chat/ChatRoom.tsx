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
// Data is two layers. lib/chat/store supplies seeded deterministic history
// (the viewer's demo switch, plus plain `next dev`) plus the viewer's own
// messages and pin overrides in localStorage; for rooms the backend knows,
// THIS component also fetches and polls /api/rooms/[roomKey]/messages and
// merges those server rows UNDER the store's layer (see the "Server sync"
// block below). The room API EXTENDED the store — it did not replace it, and
// it did not replace this component either.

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
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { Avatar } from "@/components/ui/Avatar";
import {
  UNMEASURED_CLOCK,
  appendRoomMessage,
  applyEarlierLoadPlan,
  banRoomUser,
  clearPendingRoomMessages,
  dropRoomMessage,
  ensureRoomLivePin,
  ensureRoomTokenPin,
  findClaimableRow,
  foldAlias,
  loadRoomState,
  loadSendIndex,
  markRoomMessagePosted,
  markUnreachableRows,
  planEarlierLoadRows,
  pruneServerRowOverlays,
  recordRoomDiamonds,
  recordRoomHeart,
  recordRoomReaction,
  relinkReplies,
  removeRoomMessage,
  replaceRoomMessageId,
  resolveLocalId,
  seededHeartsFor,
  seedRoomHistory,
  setRoomLivePinHidden,
  setRoomMessageStatus,
  setRoomPin,
  setRoomTokenPinHidden,
  settleDelivered,
  storedSendFate,
  type ChatAuthorVM,
  type ChatMessageVM,
  type ServerClock,
} from "@/lib/chat/store";
import {
  ROOM_CHAT_DISABLED,
  ROOM_FETCH_RETRY,
  ROOM_NO_ACCESS,
  ROOM_PAGE_SIZE,
  fetchRoomMessagesDetailed,
  isServerMessageId,
  moderateRoomMessage,
  sendRoomMessage,
  vmFromServerMessage,
  type RoomFetchResult,
  type ServerRoomMessage,
} from "@/lib/chat/serverSync";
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

/** Room panel tabs (Chat / Chart / Leaderboard) — owned by the host room,
 *  rendered beside the pinned bubble. */
export type RoomPanelMode = "chat" | "chart" | "leaderboard";

const MENU_PANEL_CLASS =
  "z-30 w-[150px] overflow-hidden rounded-xl border border-ink-600 bg-ink-800 py-1 shadow-[0_18px_50px_-20px_rgba(0,0,0,0.9)]";
const MENU_ITEM_CLASS =
  "flex w-full items-center gap-2.5 px-3 py-2 text-left text-[13px] font-semibold text-white transition hover:bg-white/[0.06]";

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
  onReply,
  onShareDm,
  onRetry,
  onDiscard,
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
  /** Warn / Kick / Ban — passed ONLY for the demo walkthrough (a room with no
   *  server backend, viewer's demo switch on). None of them has a server
   *  action behind it, so a real room never shows them: absent = no item, no
   *  avatar menu. */
  onWarn?: (m: ChatMessageVM) => void;
  onKick?: (m: ChatMessageVM) => void;
  onBan?: (m: ChatMessageVM) => void;
  onReply: (m: ChatMessageVM) => void;
  /** "Send DM" to the author — passed only for a real server row by someone
   *  else (see dmAuthor); absent = no item, never a toast. */
  onShareDm?: (m: ChatMessageVM) => void;
  /** The viewer's own send that is not a server row yet (m.status): Retry
   *  sends it again (only where a send can go), Discard drops it. Absent =
   *  no button. */
  onRetry?: (m: ChatMessageVM) => void;
  onDiscard?: (m: ChatMessageVM) => void;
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
    return (
      <div data-msgid={m.id} className="my-3 flex justify-center">
        <span className="rounded-full bg-green-500/10 px-3 py-1 text-[11px] font-bold text-green-300 ring-1 ring-inset ring-green-400/25">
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
                    <button type="button" role="menuitem" onClick={() => onKick(m)} className={MENU_ITEM_CLASS}>
                      Kick @{m.handle.slice(0, 10)}
                    </button>
                  )}
                  {onBan && (
                    <button type="button" role="menuitem" onClick={() => onBan(m)} className={cn(MENU_ITEM_CLASS, "text-rose-300")}>
                      Ban @{m.handle.slice(0, 10)}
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
                <button type="button" role="menuitem" onClick={() => onWarn(m)} className={MENU_ITEM_CLASS}>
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
        // An earlier page load's send this mount cannot settle: nothing is
        // sending it, and it may have landed — say neither.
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

/* ── Sends in flight in THIS tab ─────────────────────────────────────── */
// Every ChatRoom's queued or on-the-wire sends, by local id. Two instances
// can hold the same stored row (the dock's c-<mint> chat beside /c/<mint>):
// the one that did not make a send never judges it — to that instance the
// row is simply pending, and the sender's own answer settles it (send
// pipeline rule 8). A send leaves the set when its POST answers or its
// queue is dropped.
const liveSendIds = new Set<string>();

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
   *  "joined OR gate-pass" and answers 403 otherwise, and the store treats a
   *  403 exactly like "no backend" — so a locked viewer never receives a
   *  real message at all. What blurs here is the client-side SEEDED history,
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
}) {
  const [messages, setMessages] = useState<ChatMessageVM[] | null>(null);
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
  // restarting the poll — a restart nulls serverOkRef for a moment, and a
  // message sent in that window would skip the server.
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
  useEffect(() => {
    if (!viewer) return;
    const me = viewer.toLowerCase();
    // Server rows merged before the handle was known read as someone else's.
    setMessages((prev) => {
      if (!prev) return prev;
      let changed = false;
      const next = prev.map((m) => {
        if (m.mine || m.system || !m.userId || m.handle.toLowerCase() !== me) {
          return m;
        }
        changed = true;
        return { ...m, mine: true };
      });
      return changed ? next : prev;
    });
  }, [viewer]);

  // Hydrate AFTER mount: seeded history derives timestamps from `now` and
  // local messages come from localStorage — both diverge SSR vs client.
  useEffect(() => {
    const now = Date.now();
    const seeded = seedRoomHistory(roomKey, roomName, cast, now, demo);
    const local = loadRoomState(roomKey);
    // The overlays (delete / ban / pin) are the LOCAL layer's moderation. A
    // stored row with a server id is the viewer's own send that landed, and
    // the server's flags decide it (the first fetch re-applies them).
    const merged = [...seeded, ...local.messages]
      .filter(
        (m) =>
          isServerMessageId(m.id) ||
          (!local.removed[m.id] &&
            (m.system === true || !local.banned.includes(m.handle)))
      )
      .map((m) =>
        local.pins[m.id] !== undefined && !isServerMessageId(m.id)
          ? { ...m, pinned: local.pins[m.id] }
          : m
      )
      .sort((a, b) => a.ts - b.ts);
    setMessages(merged);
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
  // comments) fetch + poll /api/rooms/[roomKey]/messages and merge under
  // the seeded/local layer; rooms it doesn't (demo cohort, benches) get
  // one 4xx and stay purely local. Server rows are just more
  // ChatMessageVMs — the room's visual grammar never changes.
  const serverOkRef = useRef<boolean | null>(null);
  // The same answer as render state: which actions the room offers depends
  // on it (a server-backed room never shows the demo walkthrough's Warn /
  // Kick / Ban), and a ref change does not re-render.
  const [serverBacked, setServerBacked] = useState<boolean | null>(null);
  const settleServer = useCallback((ok: boolean | null) => {
    serverOkRef.current = ok;
    setServerBacked(ok);
  }, []);
  /** The SERVER's admin verdict for this viewer (GET's `admin`) — the only
   *  authority for moderating server rows. The host's isAdmin is a visual
   *  grant (beta frats grant it to every viewer), and the PATCH answers 403
   *  NOT_ADMIN to anyone the server does not agree is admin. */
  const [serverAdmin, setServerAdmin] = useState(false);
  const lastServerIdRef = useRef<string | null>(null);
  const seenServerIdsRef = useRef<Set<string>>(new Set());
  /** The server says this room's creator launched without a chat (409
   *  CHAT_DISABLED). Renders the "chat is off" state in place of the feed and
   *  the composer — never the local demo layer, which would invent a
   *  conversation and accept messages nobody can read. */
  const [chatOff, setChatOff] = useState(false);

  // ══ THE SEND PIPELINE — ONE RECONCILIATION, ELEVEN RULES ══
  // A send is the viewer's local row until the server proves it. Every path
  // that settles one — the POST's own answer, a poll's copy, what another
  // ChatRoom on this room wrote to storage, a mount judging an earlier page
  // load's row — keeps to these. The pure halves live in lib/chat/store.
  //  1. CLAIM. A server row takes over a local row only if it is the
  //     viewer's own (the viewer known at merge time), carries the same
  //     message, and the local send actually WENT OUT: its POST fired
  //     (postedAt — a queued, unsent row never qualifies) or it is a plain
  //     row from before send states existed. Its createdAt must sit in that
  //     send's window — never before the POST beyond the clock reading's
  //     error, never later than a commit can take (serverCopyWindow, on the
  //     server clock serverSync measures). A stored alias (exact) beats it.
  //  2. WRITE-THROUGH. Every rename, delivered or claimed, reaches storage
  //     (replaceRoomMessageId: id, ts, replies, alias). Storage never
  //     contradicts the screen, so no reload resurrects a "Not sent".
  //  3. ONE ROW. A POST's success always ends with exactly one row for its
  //     server id — renamed, deduped or inserted (settleDelivered).
  //  4. ONLY "NO BACKEND" ABSORBS. A queued send becomes a plain row only in
  //     a room confirmed to have none (null: 400/404). No access (401/403)
  //     or chat off fails THIS mount's queued sends and never rewrites an
  //     earlier load's rows in storage.
  //  5. PURE UPDATERS. No setMessages updater writes a ref or storage
  //     (StrictMode runs them twice): what they read is snapshotted before
  //     the call; writes happen outside, or in an effect over the committed
  //     rows (claims, earlier-load judgments).
  //  6. PROVABLY NOT SENT. A row this mount did not send reads "Not sent"
  //     only when that is provable (planEarlierLoadRows); otherwise it waits
  //     or reads "Not confirmed" — never "Sending…" with nothing sending.
  //  7. RETRY ONLY WHERE IT CAN SEND — never in a room settled off the server.
  //  8. NOT MY SEND, NOT MY CALL. A send another ChatRoom in this tab is
  //     making (liveSendIds) is never judged here; what another instance
  //     settles (alias, discard, failure) is read back from storage.
  //  9. IN ORDER. Sends go out one at a time in typing order (one chain per
  //     room); a send that waited in the queue takes the server's time.
  // 10. THREADS SURVIVE THE SWAP. A reply's parent id is resolved when its
  //     POST goes out (resolveLocalId), so a reply to the viewer's own
  //     still-local row threads to that row's server copy.
  // 11. LEGACY PLAIN ROWS (stored before send states): in a server-backed
  //     room, "Not sent" when their window was read and nothing claimed
  //     them; left exactly as they are otherwise.
  type RoomSendInput = {
    body: string;
    imageUrl: string | null;
    /** As the viewer chose it — possibly a `local-` id (rule 10). */
    replyToId: string | null;
  };
  type QueuedSend = { row: ChatMessageVM; input: RoomSendInput };
  /** Sends typed while the room had not settled — POSTed, in order, the
   *  moment it settles server-backed (never claimable before that: rule 1). */
  const queuedSendsRef = useRef<QueuedSend[]>([]);
  /** Every send this mount is answering for (queued or POSTed). A pending
   *  row NOT in here is an earlier page load's, or another instance's. */
  const ownSendsRef = useRef<Set<string>>(new Set());
  /** When each of this mount's POSTs fired (rule 1's anchor). */
  const postedAtRef = useRef<Map<string, number>>(new Map());
  /** This mount's sends that waited in the queue (rule 9). */
  const flushedRef = useRef<Set<string>>(new Set());
  /** local id -> server id, for every send this mount saw land (rule 10). */
  const serverIdOfRef = useRef<Map<string, string>>(new Map());
  /** The room's send chain (rule 9) — a fresh one per room. */
  const sendChainRef = useRef<Promise<void>>(Promise.resolve());
  const roomKeyRef = useRef(roomKey);
  roomKeyRef.current = roomKey;
  /** Server clock vs this device's, as last read (rule 1). */
  const clockRef = useRef<ServerClock>(UNMEASURED_CLOCK);
  /** Server time from which this mount has read every row (rule 6). */
  const coveredFromRef = useRef<number | null>(null);
  /** When the latest complete read was issued, device time (rule 6). */
  const readThroughRef = useRef<number | null>(null);
  /** The viewer the settling merge ran with — null: no row could be
   *  claimed, so no earlier-load row can be proven unsent (rule 6). */
  const mergedViewerRef = useRef<string | null>(null);

  const mergeServerBatch = useCallback(
    (batch: ServerRoomMessage[], viewer: string | null) => {
      if (batch.length === 0) return;
      // ── THE SERVER'S FLAGS ARE THE ONLY AUTHORITY FOR A SERVER ROW ──
      // This merge used to run every server row through this device's local
      // overlays: local.removed dropped it, local.banned hid its author,
      // local.pins overrode its pin. Those overlays were written by the old
      // fake moderation — Delete / Ban / Pin that wrote localStorage whatever
      // the PATCH answered (a 403 NOT_ADMIN to every beta frat visitor the
      // host handed admin chrome) — so on those devices real messages stayed
      // hidden, a real user stayed invisible, and a stale pin could never be
      // dismissed (the server-row Unpin is the server admin's alone). A real
      // admin's delete already arrives as `raw.deleted` and a pin as
      // `pinnedAt`, so nothing legitimate needs the overlay here. The
      // overlays still govern the local layer's own rows (hydrate, above).
      const local = loadRoomState(roomKey);
      // A stored copy of the viewer's own send that the server reports
      // deleted leaves storage too (outside the state updater: a side effect).
      for (const raw of batch) {
        if (raw.deleted && local.messages.some((m) => m.id === raw.id)) {
          dropRoomMessage(roomKey, raw.id);
        }
      }
      const newest = batch[batch.length - 1];
      if (newest) lastServerIdRef.current = newest.id;
      // ── EVERYTHING THE UPDATER READS IS SNAPSHOTTED HERE (rule 5) ──
      // It used to add each id to seenServerIdsRef from INSIDE the updater.
      // React 19's dev StrictMode runs a non-eager updater twice and keeps the
      // second result, and the settling fetch's updater is never eager
      // (settleServer has just queued a state change): the discarded first
      // run marked the whole page seen, the kept run read every row as a
      // dupe and returned the feed unchanged — no history, no claims, and the
      // earlier-load sends that DID land were then failed.
      const seenBefore = new Set(seenServerIdsRef.current);
      for (const raw of batch) seenServerIdsRef.current.add(raw.id);
      const own = new Set(ownSendsRef.current);
      const posted = new Map(postedAtRef.current);
      const flushed = new Set(flushedRef.current);
      const storedPosted = new Map<string, number>();
      for (const m of local.messages) {
        if (m.postedAt !== undefined) storedPosted.set(m.id, m.postedAt);
      }
      const localOfServer = new Map<string, string>();
      for (const [l, srv] of Object.entries(local.aliases)) {
        localOfServer.set(srv, l);
      }
      const clock = clockRef.current;
      const room = roomKey;
      // This mount's own sends answer from its refs — a queued one has no
      // POST time, so it can never be claimed (rule 1). Anyone else's from
      // what storage says (another instance stamps postedAt as it sends).
      const postedAtOf = (m: ChatMessageVM) =>
        own.has(m.id) ? posted.get(m.id) : m.postedAt ?? storedPosted.get(m.id);
      setMessages((prev) => {
        const cur = prev ?? [];
        const held = new Map(cur.map((m) => [m.id, m] as const));
        const byId = new Map(held);
        const fresh: ChatMessageVM[] = [];
        /** Server rows this room ALREADY holds (the viewer's stored copy of
         *  their own landed send, or a re-delivered page) whose server flags
         *  disagree with what is shown: serverId -> the server's row. */
        const corrections = new Map<string, ServerRoomMessage>();
        // ── RECONCILE THE VIEWER'S OWN OPTIMISTIC ROW, DO NOT APPEND BESIDE IT ──
        // The only dedupe below is on the SERVER id, which the client learns
        // only when its POST resolves. A poll landing between the row
        // committing and that response arriving appended the server copy
        // next to the still-`local-…` row — the message rendered twice, then
        // two rows shared one id once the POST renamed its row. Matching on
        // (mine, message, window) is a client-only stopgap; the proper fix is
        // a client nonce echoed back on ServerRoomMessage, which needs a
        // RoomMessage column — deferred (no schema change here).
        /** local id -> the server row it becomes. */
        const reconciled = new Map<string, ChatMessageVM>();
        // ⚠️ `claimed` IS LOAD-BEARING: `cur` is never mutated in the loop, so
        // with two identical sends ("gm" twice) both server copies would find
        // the SAME local row. Each takes the next unclaimed one instead.
        const claimed = new Set<string>();

        for (const raw of batch) {
          const dupe = seenBefore.has(raw.id) || byId.has(raw.id);
          if (dupe) {
            const shown = held.get(raw.id);
            if (
              shown &&
              (raw.deleted || (raw.pinnedAt != null) !== (shown.pinned === true))
            ) {
              corrections.set(raw.id, raw);
            }
            continue;
          }
          if (raw.deleted) continue;
          const vm = vmFromServerMessage(raw, viewer);
          if (vm.mine) {
            const aliased = localOfServer.get(vm.id);
            const viaAlias =
              aliased !== undefined && !claimed.has(aliased)
                ? held.get(aliased)
                : undefined;
            const target =
              viaAlias ??
              findClaimableRow(cur, vm, Date.parse(raw.createdAt), {
                postedAt: postedAtOf,
                clock,
                claimed,
              });
            if (target) {
              // Take over the row's identity in place instead of adding one.
              // A send that waited in a queue, or an earlier load's, takes the
              // server's time; a live send keeps its place (no visible jump).
              claimed.add(target.id);
              const adoptTs = !own.has(target.id) || flushed.has(target.id);
              reconciled.set(target.id, {
                ...target,
                id: vm.id,
                status: undefined,
                postedAt: undefined,
                ts: adoptTs ? vm.ts : target.ts,
                claim: { room, from: target.id },
              });
              byId.set(vm.id, vm);
              continue;
            }
          }
          fresh.push(vm);
          byId.set(vm.id, vm);
        }
        if (fresh.length === 0 && reconciled.size === 0 && corrections.size === 0) {
          return cur;
        }
        // Corrections apply the server's deleted / pinned flags; a reconciled
        // row IS a server row now (its `claim` is written through by the
        // effect below — rule 2), and replies to it follow its new id.
        const base = relinkReplies(
          cur.flatMap((m) => {
            const row = reconciled.get(m.id);
            if (row) return [row];
            const fix = corrections.get(m.id);
            if (!fix) return [m];
            if (fix.deleted) return [];
            return [{ ...m, pinned: fix.pinnedAt != null }];
          }),
          new Map([...reconciled].map(([from, row]) => [from, row.id] as const))
        );
        // Resolve reply quotes now that the map holds both halves.
        const resolved = fresh.map((vm) => {
          const raw = batch.find((r) => r.id === vm.id);
          const target = raw?.replyToId ? byId.get(raw.replyToId) : null;
          return target
            ? {
                ...vm,
                replyTo: {
                  handle: target.handle,
                  displayName: target.displayName,
                  text: target.text,
                },
              }
            : vm;
        });
        // `base`, NOT `cur` — cur still holds the un-reconciled local ids.
        return [...base, ...resolved].sort((a, b) => a.ts - b.ts);
      });
      // Server pins join the recency stack with their server timestamps.
      setPinTimes((prev) => {
        const out = { ...prev };
        for (const raw of batch) {
          if (raw.pinnedAt) {
            out[raw.id] = Date.parse(raw.pinnedAt) || Date.now();
          }
        }
        return out;
      });
    },
    // Setters are stable; local state is re-read per batch; the viewer is
    // the caller's (the settling merge waits for it — see the server effect).
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [roomKey]
  );

  // Rule 2 for claims: once a merge that claimed a row has COMMITTED, its
  // rename reaches the storage of the room it happened in (the claim carries
  // it — an unkeyed host may have switched rooms since).
  const persistedClaimsRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (!messages) return;
    for (const m of messages) {
      const c = m.claim;
      if (!c || persistedClaimsRef.current.has(c.from)) continue;
      persistedClaimsRef.current.add(c.from);
      serverIdOfRef.current.set(c.from, m.id);
      replaceRoomMessageId(c.room, c.from, m.id, { ts: m.ts, row: m });
    }
  }, [messages]);

  // ── A SEND IS PENDING UNTIL THE SERVER HAS IT ──
  // The optimistic row used to render exactly like a delivered message and
  // persist to localStorage whatever happened next: a send while the room had
  // not yet settled (a throttled first fetch leaves serverOkRef null for a
  // poll or more) skipped the POST outright and was never re-sent, and a
  // POST that answered without a message (the 20/min send limiter, a 5xx, a
  // 403 JOIN_REQUIRED, a dropped connection) was ignored. Nobody else ever
  // saw either, and nothing said so — on the room's primary action.
  //
  // Now the viewer's row reads "Sending…" until the POST answers, "Not sent"
  // (with Tap to retry / Discard) when it does not land, and a plain row only
  // once it IS a server row. A send made before the room settles is queued
  // and flushed the moment it settles server-backed; if it settles onto the
  // local layer (no backend for this room) the local row is the message.
  const markSend = useCallback(
    (msgId: string, status: "failed" | null) => {
      setRoomMessageStatus(roomKey, msgId, status);
      setMessages((prev) =>
        prev
          ? prev.map((x) =>
              x.id === msgId ? { ...x, status: status ?? undefined } : x
            )
          : prev
      );
    },
    [roomKey]
  );
  /** POST one send — after every send this room has already started (rule
   *  9), so the server's order is the typing order and a reply to the
   *  viewer's own still-local row goes out once that row has its server id
   *  (rule 10). `flushed`: the send waited in the unsettled room's queue. */
  const deliver = useCallback(
    (row: ChatMessageVM, input: RoomSendInput, flushed: boolean) => {
      const room = roomKey;
      const here = () => roomKeyRef.current === room;
      const id = row.id;
      const step = async () => {
        // Another instance let this row go (Discard / Retry), or settled it,
        // while it waited: it is not sent from here (rule 8).
        const fate = storedSendFate(room, id);
        if (fate.dropped || fate.alias) {
          liveSendIds.delete(id);
          const alias = fate.alias;
          if (here()) {
            setMessages((prev) =>
              prev
                ? alias
                  ? foldAlias(prev, id, alias)
                  : prev.filter((x) => x.id !== id)
                : prev
            );
          }
          return;
        }
        const replyToId = resolveLocalId(
          room,
          input.replyToId,
          isServerMessageId,
          serverIdOfRef.current
        );
        const at = Date.now();
        postedAtRef.current.set(id, at);
        if (flushed) flushedRef.current.add(id);
        markRoomMessagePosted(room, id, at);
        const sent = await sendRoomMessage(room, {
          body: input.body,
          imageUrl: input.imageUrl,
          replyToId,
        });
        liveSendIds.delete(id);
        if (!sent) {
          // Storage first — a no-op when a poll already claimed the row for
          // its server copy (it landed). On screen only while it is still a
          // send here; a claimed row has another id now.
          setRoomMessageStatus(room, id, "failed");
          if (here()) {
            setMessages((prev) =>
              prev
                ? prev.map((x) =>
                    x.id === id && x.status !== undefined
                      ? { ...x, status: "failed" as const }
                      : x
                  )
                : prev
            );
          }
          return;
        }
        const ts = flushed ? Date.parse(sent.createdAt) || row.ts : row.ts;
        const serverRow: ChatMessageVM = {
          ...row,
          id: sent.id,
          ts,
          status: undefined,
          postedAt: undefined,
          claim: undefined,
          replyToId: replyToId ?? row.replyToId ?? null,
        };
        serverIdOfRef.current.set(id, sent.id);
        // Rules 2 + 3: storage and screen both end with one row for sent.id.
        replaceRoomMessageId(room, id, sent.id, { ts, row: serverRow });
        if (!here()) return;
        seenServerIdsRef.current.add(sent.id);
        setMessages((prev) => settleDelivered(prev ?? [], id, serverRow, flushed));
      };
      const run = sendChainRef.current.then(step);
      sendChainRef.current = run.catch(() => {});
      return run;
    },
    [roomKey]
  );

  // ── EARLIER-LOAD SENDS: JUDGED ONLY WHERE PROVABLE (rules 6, 8, 11) ──
  // Run in an effect over the COMMITTED rows (after the settling merge has
  // claimed what it could), so the judgment and its write-through never sit
  // inside an updater. Re-runs when the plan asks (a send still too young, a
  // send another instance is making, reads not yet caught up).
  const [assessNonce, setAssessNonce] = useState(0);
  const assessTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const requestAssessment = useCallback(() => setAssessNonce((n) => n + 1), []);
  useEffect(() => {
    if (assessNonce === 0 || serverOkRef.current !== true || !messages) return;
    const plan = planEarlierLoadRows(messages, {
      own: ownSendsRef.current,
      live: liveSendIds,
      stored: loadSendIndex(roomKey),
      coveredFrom: coveredFromRef.current,
      readThrough: readThroughRef.current,
      clock: clockRef.current,
      now: Date.now(),
      viewerKnown: mergedViewerRef.current !== null,
    });
    for (const id of plan.fail) setRoomMessageStatus(roomKey, id, "failed");
    setMessages((prev) => (prev ? applyEarlierLoadPlan(prev, plan) : prev));
    if (assessTimerRef.current) clearTimeout(assessTimerRef.current);
    assessTimerRef.current =
      plan.recheckAt === null
        ? null
        : setTimeout(requestAssessment, Math.max(250, plan.recheckAt - Date.now()));
    // Only a request runs it; it reads the rows that request committed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [assessNonce]);
  useEffect(
    () => () => {
      if (assessTimerRef.current) clearTimeout(assessTimerRef.current);
    },
    []
  );

  /** The room settled server-backed: POST what was queued, in order, and
   *  judge the rows this mount did not send. */
  const flushQueuedSends = useCallback(() => {
    const queued = queuedSendsRef.current;
    queuedSendsRef.current = [];
    for (const q of queued) void deliver(q.row, q.input, true);
    requestAssessment();
  }, [deliver, requestAssessment]);
  /** The queue of a room this mount is leaving. Its rows stay "pending" in
   *  that room's storage with no POST time — provably never sent, which is
   *  what the room's next mount reads them as. */
  const dropQueuedSends = useCallback(() => {
    for (const q of queuedSendsRef.current) {
      liveSendIds.delete(q.row.id);
      ownSendsRef.current.delete(q.row.id);
    }
    queuedSendsRef.current = [];
  }, []);
  /** The room settled OFF the server (rule 4). "local": no backend — this
   *  room is the local layer and a pending row is the whole message.
   *  "no-access" / "chat-off": the room exists and nothing typed here can
   *  reach it — this mount's queued sends failed; an earlier load's rows
   *  are left in storage for a mount that can read the room. */
  const releaseQueuedSends = useCallback(
    (why: "local" | "no-access" | "chat-off") => {
      const queued = queuedSendsRef.current;
      queuedSendsRef.current = [];
      for (const q of queued) liveSendIds.delete(q.row.id);
      if (why === "local") {
        clearPendingRoomMessages(roomKey);
        setMessages((prev) => {
          if (!prev || !prev.some((m) => m.status === "pending")) return prev;
          return prev.map((m) =>
            m.status === "pending" ? { ...m, status: undefined } : m
          );
        });
        return;
      }
      for (const q of queued) markSend(q.row.id, "failed");
      if (why === "no-access") {
        const own = new Set(ownSendsRef.current);
        const live = new Set(liveSendIds);
        setMessages((prev) => (prev ? markUnreachableRows(prev, own, live) : prev));
      }
    },
    [roomKey, markSend]
  );

  useEffect(() => {
    settleServer(null);
    setServerAdmin(false);
    lastServerIdRef.current = null;
    seenServerIdsRef.current = new Set();
    coveredFromRef.current = null;
    readThroughRef.current = null;
    mergedViewerRef.current = null;
    sendChainRef.current = Promise.resolve();
    // A queue belongs to the room it was typed in (see dropQueuedSends).
    dropQueuedSends();
    setChatOff(false);
    let stop = false;
    /** A settle is waiting on the viewer — the poll must not start another. */
    let settling = false;
    let timer: ReturnType<typeof setInterval> | null = null;
    /** A read answered: note the server clock, and how far the reads reach
     *  (a full incremental page may have more behind it — not caught up). */
    const noteRead = (page: RoomFetchResult, askedAt: number, full: boolean) => {
      if (page.serverClockOffsetMs !== undefined) {
        clockRef.current = { offsetMs: page.serverClockOffsetMs, measured: true };
      }
      if (full || page.messages.length < ROOM_PAGE_SIZE) {
        readThroughRef.current = askedAt;
      }
    };
    /** The room's first real page: it IS server-backed. The claim and the
     *  earlier-load judgment never run with an unknown viewer — a host that
     *  passed no handle waits for the shared /api/me read first. */
    const settleOn = async (page: RoomFetchResult, askedAt: number) => {
      settling = true;
      const viewer =
        viewerHandleRef.current !== undefined
          ? viewerRef.current
          : await Promise.race([
              loadViewerHandle(),
              // A hung /api/me must not hold the room unsettled forever; an
              // unknown viewer only makes the settle claim nothing and judge
              // no earlier-load row unsent (rule 6) — never the reverse.
              new Promise<null>((r) => setTimeout(() => r(null), 5_000)),
            ]);
      settling = false;
      if (stop) return false;
      settleServer(true);
      setServerAdmin(page.admin);
      noteRead(page, askedAt, true);
      coveredFromRef.current =
        page.messages.length < ROOM_PAGE_SIZE
          ? -Infinity
          : Date.parse(page.messages[0].createdAt);
      mergedViewerRef.current = viewer;
      mergeServerBatch(page.messages, viewer);
      pruneServerRowOverlays(roomKey, isServerMessageId);
      flushQueuedSends();
      return true;
    };
    (async () => {
      // ── A THROTTLED MOUNT IS NOT AN UNBACKED ROOM ──
      // `serverOkRef === false` is not just "no sync": post() keeps every
      // later message on this device, reaching nobody. One 429 from the
      // 40/min read limiter (4 open rooms polling at 6s already sit at the
      // cap) used to buy exactly that, for the whole mount, with nothing on
      // screen saying so.
      //
      // ROOM_FETCH_RETRY leaves the flag UNRESOLVED and starts the poll
      // instead: lastServerIdRef is still null, so the next tick issues the
      // identical full fetch the mount would have. Only a real `null` (no
      // backend) or ROOM_NO_ACCESS settles the room off the server.
      const askedAt = Date.now();
      const first = await fetchRoomMessagesDetailed(roomKey);
      if (stop) return;
      if (first === ROOM_CHAT_DISABLED) {
        // Settled like a null (nothing syncs, nothing is sent), but shown as
        // what it is. No poll: the answer is permanent for this room.
        settleServer(false);
        setChatOff(true);
        releaseQueuedSends("chat-off");
        return;
      }
      if (first === null || first === ROOM_NO_ACCESS) {
        settleServer(false);
        releaseQueuedSends(first === null ? "local" : "no-access");
        return;
      }
      if (first !== ROOM_FETCH_RETRY && !(await settleOn(first, askedAt))) {
        return;
      }
      timer = setInterval(async () => {
        // Hidden tabs skip the poll — nothing to paint, nothing to fetch.
        if (document.visibilityState !== "visible" || settling) return;
        const askedAt = Date.now();
        const inc = await fetchRoomMessagesDetailed(
          roomKey,
          lastServerIdRef.current
        );
        if (stop || settling || inc === ROOM_FETCH_RETRY) return;
        if (inc === ROOM_CHAT_DISABLED) {
          // A throttled first fetch finally answering (nothing can turn a
          // chat off after creation today, but a later setter would land
          // here too): stop syncing and say so, whatever was shown before.
          settleServer(false);
          setChatOff(true);
          releaseQueuedSends("chat-off");
          if (timer) clearInterval(timer);
          return;
        }
        if (inc === null || inc === ROOM_NO_ACCESS) {
          // After a confirmed sync this is a blip on a live room (a lapsed
          // session shows on the next send instead, as "Not sent") —
          // ignored. While the flag is still unresolved it is the throttled
          // mount finally answering: settle it and stop polling.
          if (serverOkRef.current === null) {
            settleServer(false);
            releaseQueuedSends(inc === null ? "local" : "no-access");
            if (timer) clearInterval(timer);
          }
          return;
        }
        // The throttled mount's first real answer: what was typed while the
        // room was unsettled goes out now.
        if (serverOkRef.current === null) {
          await settleOn(inc, askedAt);
          return;
        }
        setServerAdmin(inc.admin);
        noteRead(inc, askedAt, false);
        mergeServerBatch(inc.messages, viewerRef.current);
      }, 6000);
    })();
    return () => {
      stop = true;
      if (timer) clearInterval(timer);
      if (assessTimerRef.current) clearTimeout(assessTimerRef.current);
      assessTimerRef.current = null;
      dropQueuedSends();
    };
  }, [
    roomKey,
    mergeServerBatch,
    settleServer,
    flushQueuedSends,
    dropQueuedSends,
    releaseQueuedSends,
  ]);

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
      // Only a room settled OFF the server takes the row as a local-layer
      // message. Server-backed — or not settled yet — it is pending until
      // the POST answers (see "A SEND IS PENDING" above).
      const toServer = serverOkRef.current !== false;
      const msg: ChatMessageVM = {
        id: `local-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        handle: "you",
        displayName: "You",
        avatarUrl: null,
        text: body,
        imageUrl: imageUrl ?? null,
        ts: Date.now(),
        mine: true,
        replyTo: replyTo ?? null,
        replyToId: replyToId ?? null,
        ...(toServer ? { status: "pending" as const } : {}),
      };
      appendRoomMessage(roomKey, msg);
      setMessages((prev) => [...(prev ?? []), msg]);
      if (!toServer) return;
      ownSendsRef.current.add(msg.id);
      liveSendIds.add(msg.id);
      // blob: object URLs are page-lifetime (signed-out fallback) — the
      // server copy would 404 for everyone; send text-only in that case.
      const shippableImage =
        imageUrl && !imageUrl.startsWith("blob:") ? imageUrl : null;
      const input: RoomSendInput = {
        body,
        imageUrl: shippableImage,
        // As chosen — a reply to the viewer's own still-local row resolves
        // to its server id when this POST goes out (rule 10).
        replyToId: replyToId ?? null,
      };
      if (serverOkRef.current) void deliver(msg, input, false);
      else queuedSendsRef.current.push({ row: msg, input });
    },
    [roomKey, deliver]
  );

  /** "Not sent · Tap to retry": the failed row goes, and the same message
   *  is sent again as a fresh row at the bottom (pending until it lands).
   *  Only where a retry CAN send (rule 7): in a room settled off the server
   *  post() would take it as a plain local row — a "Not sent" turned into
   *  a delivered-looking message by a button that sent nothing. */
  const retrySend = useCallback(
    (m: ChatMessageVM) => {
      if (m.status !== "failed" || serverOkRef.current === false) return;
      dropRoomMessage(roomKey, m.id);
      setMessages((prev) => (prev ?? []).filter((x) => x.id !== m.id));
      post(m.text, m.imageUrl ?? undefined, m.replyTo, m.replyToId ?? null);
    },
    [roomKey, post]
  );
  const discardSend = useCallback(
    (m: ChatMessageVM) => {
      if (m.status !== "failed" && m.status !== "unknown") return;
      dropRoomMessage(roomKey, m.id);
      setMessages((prev) => (prev ?? []).filter((x) => x.id !== m.id));
    },
    [roomKey]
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
  const togglePin = useCallback(
    async (m: ChatMessageVM) => {
      const next = !m.pinned;
      const serverRow = serverOkRef.current === true && isServerMessageId(m.id);
      if (serverRow) {
        const ok = await moderateRoomMessage(
          roomKey,
          m.id,
          next ? "pin" : "unpin"
        );
        if (!ok) {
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
      setMessages((prev) =>
        (prev ?? []).map((x) => (x.id === m.id ? { ...x, pinned: next } : x))
      );
      // A fresh pin becomes the bar's default (index 0 after the sort).
      if (next) setPinnedIdx(0);
    },
    [roomKey, showToast]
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

  const deleteMessage = async (m: ChatMessageVM) => {
    setOpenMenu(null);
    const serverRow = serverOkRef.current === true && isServerMessageId(m.id);
    if (serverRow) {
      const ok = await moderateRoomMessage(roomKey, m.id, "delete");
      if (!ok) {
        showToast("Couldn't delete that message.");
        return;
      }
    }
    // A server row's delete is the server's tombstone; only a stored copy
    // (the admin's own landed send) leaves storage. The local layer's rows
    // keep the `removed` overlay (it is what hides a seeded row).
    if (serverRow) dropRoomMessage(roomKey, m.id);
    else removeRoomMessage(roomKey, m.id);
    setMessages((prev) => (prev ?? []).filter((x) => x.id !== m.id));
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
    setMessages((prev) =>
      (prev ?? []).filter((x) => x.system || x.handle !== m.handle)
    );
    setOpenMenu(null);
    post_system(`@${m.handle} was banned from the chat`);
  };
  // ── WARN / KICK / BAN ARE THE DEMO WALKTHROUGH'S, NEVER A REAL ROOM'S ──
  // None of the three has a server action: Warn and Kick only wrote a local
  // system line ("@x was kicked from the chat") nobody else ever saw, and Ban
  // hid the user on the admin's own device while the server kept serving and
  // accepting them. On a server-backed room that is success shown for
  // nothing, so they are offered only where the whole room is the local demo
  // layer — no backend for this room, and the viewer's demo switch on (or a
  // plain `next dev`). Real moderation needs a server ban (a schema change,
  // the founder's call).
  const walkthroughModeration =
    isAdmin && serverBacked === false && (demo || DEV_SEEDS);
  /** Pin / Unpin / Delete for one row: the server's verdict on a server row,
   *  the host's grant on the demo layer's rows. */
  const canManageRow = (m: ChatMessageVM) =>
    // A pending / failed send is not on the server and not a demo row: there
    // is nothing to pin or delete but the row itself (Discard does that).
    m.status === undefined &&
    // A server row (the viewer's stored copy of a landed send) in a room not
    // confirmed server-backed: no PATCH would run, so a pin / delete would
    // happen on this device alone.
    (serverBacked === true || !isServerMessageId(m.id)) &&
    (serverBacked === true && isServerMessageId(m.id) ? serverAdmin : isAdmin);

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
    !m.mine &&
    !m.system &&
    !!m.userId &&
    isServerMessageId(m.id) &&
    m.handle.toLowerCase() !== viewerLc;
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
      id: `local-sys-${Date.now().toString(36)}`,
      handle: "system",
      displayName: "System",
      avatarUrl: null,
      text,
      ts: Date.now(),
      mine: false,
      system: true,
    };
    appendRoomMessage(roomKey, msg);
    setMessages((prev) => [...(prev ?? []), msg]);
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

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* ── Strip: pinned bubble (narrower) + its ⋮ + Chat/Chart/Leaderboard
            tab buttons (founder 2026-08-18). ── */}
      {(currentEntry || panelTabs) && (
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
          {panelTabs && (
            <div className="relative ml-auto flex shrink-0 items-center gap-1.5">
              {headerLead}
              {(profilePin || onLinkToken || onViewProfile) && (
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
                  </div>
                </>
              )}
              </span>
              )}
              {panelTabs.options.map((mode) => {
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
            No messages yet — say gm.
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
                  onWarn={walkthroughModeration ? warnUser : undefined}
                  onKick={walkthroughModeration ? kickUser : undefined}
                  onBan={walkthroughModeration ? banUser : undefined}
                  onReply={startReply}
                  onShareDm={canDmAuthor(m) ? dmAuthor : undefined}
                  onRetry={
                    m.status === "failed" &&
                    !composerDisabled &&
                    !locked &&
                    serverBacked !== false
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

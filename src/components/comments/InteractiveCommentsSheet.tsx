"use client";

// Interactive comments drawer body. Used inside the desktop
// ClipViewerModal AND the inline /clips ClipsFeed — same UX in
// both places so the engagement model reads as one feature
// regardless of where you opened the drawer from.
//
// What's interactive:
//   • Per-comment LIKE — heart icon that fills red on tap and
//     bumps a local count. Tap again to unlike.
//   • Per-comment REPLY — tapping prefills the composer with
//     `@handle ` and focuses it. The composer also shows a small
//     "Replying to @handle · ✕" chip so the user can see the
//     reply context (or clear it).
//   • COMPOSER — Enter submits, prepends a "You" comment to the
//     mock list (so submissions feel real without a backend).
//
// Mock data lives here so the same fixture surfaces wherever the
// sheet is dropped — but ONLY for a demo-reel FIXTURE clip with the
// viewer's demo switch on (the caller's `fixtures`, narrowed again by
// the switch here). A REAL clip always gets the honest empty state +
// a disabled composer, demo switch or not: fixture comments under a
// real creator's clip, or a typed comment that shows as posted and
// then silently vanishes, would be a fake success on a real item.
// Production wiring swaps SAMPLE_COMMENTS for a real /api/comments
// query keyed by `clipId`.

import { useRef, useState } from "react";
import { Heart, Send, X } from "lucide-react";
import { type ReactionEmoji } from "@/components/post/ReactionButton";
import { EmojiReactionPopover } from "@/components/post/EmojiReactionPopover";
import { useDemoMode } from "@/components/beta/DemoModeContext";
import { cn } from "@/lib/utils";

interface MockComment {
  id: string;
  author: string;
  handle: string;
  body: string;
  postedRel: string;
  likes: number;
  /** Whether the local viewer has liked this comment. Mock-only;
   *  in production this would come from the API alongside `likes`. */
  liked: boolean;
  /** Stack of emojis the viewer has picked from the long-press
   *  picker. The Heart icon stays as the primary visual; each
   *  picked emoji renders as a small chip appended to the right
   *  of the count, TikTok-style. */
  userReactions: string[];
}

const SAMPLE_COMMENTS: MockComment[] = [
  {
    id: "c1",
    author: "Maya Patel",
    handle: "mayapatel",
    body: "this hits hard 🔥",
    postedRel: "2m",
    likes: 14,
    liked: false,
    userReactions: [],
  },
  {
    id: "c2",
    author: "Juno Costa",
    handle: "junoco",
    body: "sending this to the team rn",
    postedRel: "8m",
    likes: 6,
    liked: false,
    userReactions: [],
  },
  {
    id: "c3",
    author: "Aria Vance",
    handle: "aria.vance",
    body: "the timing on the cut is unreal",
    postedRel: "21m",
    likes: 22,
    liked: false,
    userReactions: [],
  },
  {
    id: "c4",
    author: "Sam Reed",
    handle: "samreed",
    body: "Sigma>>>",
    postedRel: "34m",
    likes: 3,
    liked: false,
    userReactions: [],
  },
  {
    id: "c5",
    author: "Kira Lee",
    handle: "kira",
    body: "stitching this tomorrow",
    postedRel: "52m",
    likes: 8,
    liked: false,
    userReactions: [],
  },
];

interface Props {
  clipId: string;
  /** True only for a demo-reel fixture clip (ClipViewerModal's
   *  `localDemo`): the sample comments and the local-only composer are
   *  offered there and nowhere else. REQUIRED, so a caller cannot forget
   *  it and hand a real clip the fixtures. */
  fixtures: boolean;
  onClose: () => void;
}

export function InteractiveCommentsSheet({ clipId, fixtures, onClose }: Props) {
  // The caller's per-item verdict, narrowed by the viewer's switch — it
  // can only ever take fixtures away, never add them.
  const demoOn = useDemoMode();
  const showFixtures = fixtures && demoOn;
  // Local mock state. Each open of the sheet starts from a fresh
  // copy of SAMPLE_COMMENTS so engagement state doesn't leak
  // between clips. Fixtures belong to demo fixture clips only — a
  // real clip's list starts (and stays) honestly empty until real
  // clip-comment persistence exists.
  const [comments, setComments] = useState<MockComment[]>(() =>
    showFixtures ? SAMPLE_COMMENTS.map((c) => ({ ...c })) : []
  );
  const [draft, setDraft] = useState("");
  // Which comment the user is replying to. `null` means the
  // composer is a top-level comment; otherwise the composer shows
  // a small replying-to chip and the submitted body is prefixed
  // with `@handle `.
  const [replyTo, setReplyTo] = useState<MockComment | null>(null);
  const composerRef = useRef<HTMLInputElement>(null);

  function toggleLike(commentId: string) {
    setComments((prev) =>
      prev.map((c) =>
        c.id === commentId
          ? {
              ...c,
              liked: !c.liked,
              likes: c.liked ? c.likes - 1 : c.likes + 1,
            }
          : c
      )
    );
  }

  /** Toggle an emoji in the comment's reaction stack. Adds it if
   *  not present, removes it if it's already there. Same handler
   *  powers both the picker and tapping a chip in the stack. */
  function togglePickedEmoji(commentId: string, emoji: ReactionEmoji) {
    setComments((prev) =>
      prev.map((c) =>
        c.id === commentId
          ? {
              ...c,
              userReactions: c.userReactions.includes(emoji)
                ? c.userReactions.filter((e) => e !== emoji)
                : [...c.userReactions, emoji],
            }
          : c
      )
    );
  }

  function startReply(comment: MockComment) {
    setReplyTo(comment);
    // Prefill the composer with `@handle ` so the reply visibly
    // attributes to the parent author. We only prefill if the
    // current draft is empty (or already starts with the same
    // mention) — don't clobber a half-typed comment.
    const mention = `@${comment.handle} `;
    setDraft((prev) => {
      const trimmed = prev.trimStart();
      if (
        trimmed.length === 0 ||
        trimmed.startsWith("@")
      ) {
        return mention;
      }
      return prev;
    });
    // Focus on the next tick so React has applied the value.
    requestAnimationFrame(() => composerRef.current?.focus());
  }

  function cancelReply() {
    setReplyTo(null);
    // If the draft is still just the @mention, clear it so the
    // user doesn't have to delete it manually.
    setDraft((prev) =>
      prev.trim() === `@${replyTo?.handle ?? ""}` ? "" : prev
    );
  }

  function handleSubmit() {
    // Off a demo fixture the composer is disabled — there is no
    // backend yet, and a local-only comment would silently vanish on
    // the next remount (typed-content data loss).
    if (!showFixtures) return;
    const trimmed = draft.trim();
    if (!trimmed) return;
    setComments((prev) => [
      {
        id: `local-${clipId}-${Date.now()}`,
        author: "You",
        handle: "you",
        body: trimmed,
        postedRel: "now",
        likes: 0,
        liked: false,
        userReactions: [] as string[],
      },
      ...prev,
    ]);
    setDraft("");
    setReplyTo(null);
  }

  // NOTE: We deliberately DO NOT auto-focus the composer on mount.
  // This component stays mounted inside the drawer (which slides
  // closed via `translateY(100%)`) so it's still in the DOM when
  // the drawer is closed. Calling `.focus()` on an off-screen
  // input makes the browser run scrollIntoView on the nearest
  // scrolling ancestor — which is the snap container in
  // ClipViewerModal — and that scroll pulls the closed drawer up
  // onto the visible video, making it look "stuck open."
  // Focus only happens when the user explicitly taps Reply (see
  // `startReply` above, which calls `composerRef.current?.focus()`
  // after prefilling the @mention).

  return (
    <div className="h-full flex flex-col">
      {/* Drag-handle pill + header */}
      <div className="flex items-center justify-between px-4 pt-3 pb-2 relative">
        <div className="absolute left-1/2 -translate-x-1/2 top-1.5 h-1 w-10 rounded-full bg-ink-600" />
        <div className="text-[12px] font-extrabold uppercase tracking-widest text-ink-300">
          {comments.length} comments
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close comments"
          className="h-7 w-7 rounded-full hover:bg-ink-800 inline-flex items-center justify-center text-ink-200 transition"
        >
          <X size={14} />
        </button>
      </div>

      {/* Scrollable list of comments */}
      <ul className="flex-1 overflow-y-auto px-4 divide-y divide-ink-800">
        {comments.length === 0 ? (
          // Honest empty state (every real clip, and fixtures off
          // demo) — the ClipsReelModal "No clips yet" recipe.
          <li className="h-full flex items-center justify-center py-10">
            <div className="px-8 text-center">
              <p className="text-sm font-semibold text-ink-200 mb-1">
                No comments yet
              </p>
              <p className="text-xs text-ink-400 max-w-[18rem] mx-auto">
                Clip comments aren't live yet — commenting arrives with
                server-side clip engagement.
              </p>
            </div>
          </li>
        ) : (
          comments.map((c) => (
            <CommentItem
              key={c.id}
              comment={c}
              onToggleLike={() => toggleLike(c.id)}
              onTogglePickedEmoji={(emoji) => togglePickedEmoji(c.id, emoji)}
              onReply={() => startReply(c)}
            />
          ))
        )}
      </ul>

      {/* Composer — pinned to the bottom. The reply chip surfaces
          when the user is mid-reply so it's clear which thread the
          submitted comment will attach to. Tapping the X clears
          the reply context. */}
      <div className="px-3 py-2 border-t border-ink-800 bg-ink-950">
        {replyTo && (
          <div className="flex items-center gap-2 mb-1.5 text-[11px] text-ink-300">
            <span>
              Replying to{" "}
              <span className="text-white font-bold">
                @{replyTo.handle}
              </span>
            </span>
            <button
              type="button"
              onClick={cancelReply}
              aria-label="Cancel reply"
              className="ml-auto h-5 w-5 inline-flex items-center justify-center rounded-full hover:bg-ink-800 transition"
            >
              <X size={12} />
            </button>
          </div>
        )}
        <div className="flex items-center gap-2">
          <input
            ref={composerRef}
            type="text"
            value={draft}
            // Nothing persists a comment yet — off a demo fixture,
            // disable honestly (the DiamondMarketTabs "Coming soon"
            // idiom) instead of accepting text that would be discarded.
            disabled={!showFixtures}
            title={!showFixtures ? "Coming soon" : undefined}
            onChange={(e) => setDraft(e.target.value.slice(0, 240))}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                handleSubmit();
              } else if (e.key === "Escape" && replyTo) {
                cancelReply();
              }
            }}
            placeholder={
              !showFixtures
                ? "Comments are coming soon"
                : replyTo
                  ? `Reply to @${replyTo.handle}…`
                  : "Add a comment…"
            }
            className="flex-1 h-10 rounded-full bg-ink-900 border border-ink-700 px-4 text-[13px] text-white placeholder:text-ink-500 outline-none focus:border-ink-400 transition disabled:opacity-60 disabled:cursor-not-allowed"
            aria-label={
              replyTo ? `Reply to @${replyTo.handle}` : "Add a comment"
            }
          />
          <button
            type="button"
            onClick={handleSubmit}
            disabled={!showFixtures || draft.trim().length === 0}
            title={!showFixtures ? "Coming soon" : undefined}
            aria-label={replyTo ? "Send reply" : "Send comment"}
            className="h-10 w-10 rounded-full bg-white text-black inline-flex items-center justify-center disabled:opacity-40 disabled:cursor-not-allowed hover:bg-ink-200 transition"
          >
            <Send size={14} />
          </button>
        </div>
      </div>
    </div>
  );
}

/* ─────────────────────────────────────────────────────────────────
 * CommentItem — single row with a long-press-capable heart + Reply
 *
 * Each item owns its own long-press timer + picker-open state so a
 * picker on one comment doesn't fight a timer on another. The
 * heart's interaction model mirrors the timeline's
 * <ReactionButton>: quick tap toggles ❤️ (or clears if already
 * reacted); touch-and-hold for ~450ms pops the 9-emoji picker
 * above the heart. Mouse on desktop keeps single-click = toggle so
 * the existing one-tap-to-like flow doesn't regress.
 * ──────────────────────────────────────────────────────────────── */

const COMMENT_LONG_PRESS_MS = 450;

function CommentItem({
  comment,
  onToggleLike,
  onTogglePickedEmoji,
  onReply,
}: {
  comment: MockComment;
  onToggleLike: () => void;
  onTogglePickedEmoji: (emoji: ReactionEmoji) => void;
  onReply: () => void;
}) {
  const [pickerOpen, setPickerOpen] = useState(false);
  const longPressTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fireLongPress = useRef(false);
  // Anchor the popover to the heart button itself. Outside-tap +
  // Esc dismissal are owned by <EmojiReactionPopover>, which also
  // takes care of viewport clamping so the picker never escapes
  // the modal frame visually.
  const heartButtonRef = useRef<HTMLButtonElement>(null);

  // Long-press start — wired to BOTH touch and mouse so desktop
  // mouse-down + hold opens the picker, mirroring the main clip
  // heart in <ClipReactionButton>. Without the mouse handlers
  // desktop users would have no way to surface the picker.
  function startLongPress() {
    fireLongPress.current = false;
    if (longPressTimer.current) clearTimeout(longPressTimer.current);
    longPressTimer.current = setTimeout(() => {
      fireLongPress.current = true;
      setPickerOpen(true);
    }, COMMENT_LONG_PRESS_MS);
  }
  function clearLongPress() {
    if (longPressTimer.current) {
      clearTimeout(longPressTimer.current);
      longPressTimer.current = null;
    }
  }

  function handleHeartClick(e: React.MouseEvent) {
    // Suppress the synthetic click that follows a long-press
    // touchend on mobile — without this, the picker opens and
    // immediately races a click that toggles the heart.
    if (fireLongPress.current) {
      fireLongPress.current = false;
      e.preventDefault();
      return;
    }
    onToggleLike();
  }

  return (
    <li className="py-2.5 flex items-start gap-2.5">
      <div className="h-8 w-8 rounded-full bg-ink-700 shrink-0 inline-flex items-center justify-center text-[12px] font-extrabold text-white">
        {comment.author.slice(0, 1).toUpperCase()}
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-1.5 min-w-0">
          <span className="text-[12px] font-extrabold text-white truncate">
            {comment.author}
          </span>
          <span className="text-[11px] text-ink-400 truncate">
            @{comment.handle}
          </span>
          <span className="text-[10px] text-ink-500 ml-auto shrink-0">
            {comment.postedRel}
          </span>
        </div>
        <p className="text-[13px] text-ink-100 leading-snug mt-0.5 whitespace-pre-wrap break-words">
          {comment.body}
        </p>
        <div className="mt-1 flex items-center gap-3 text-[10px] font-semibold tabular-nums">
          <button
            ref={heartButtonRef}
            type="button"
            onClick={handleHeartClick}
            // Desktop: mouse-down arms the timer; release,
            // drag-out, or system pointer cancel clears it.
            onMouseDown={startLongPress}
            onMouseUp={clearLongPress}
            onMouseLeave={clearLongPress}
            // Mobile: touch-and-hold arms the same timer.
            onTouchStart={startLongPress}
            onTouchEnd={clearLongPress}
            onTouchCancel={clearLongPress}
            onContextMenu={(e) => e.preventDefault()}
            aria-pressed={comment.liked}
            aria-label={
              comment.liked ? "Unlike comment" : "Like comment"
            }
            className={cn(
              "inline-flex items-center gap-1 transition select-none",
              comment.liked
                ? "text-red-500"
                : "text-ink-400 hover:text-red-400"
            )}
          >
            <Heart
              size={12}
              fill={comment.liked ? "currentColor" : "none"}
            />
            {comment.likes > 0 && (
              <span className="tabular-nums">{comment.likes}</span>
            )}
          </button>

          {/* Picked emoji chips — appended after the heart count.
              Tapping a chip removes that reaction from the stack
              (same toggle handler the picker uses, so the
              picker's selected highlights stay in sync). */}
          {comment.userReactions.length > 0 && (
            <div
              className="flex items-center gap-1"
              aria-label="Your reactions"
            >
              {comment.userReactions.map((emoji) => (
                <button
                  key={emoji}
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onTogglePickedEmoji(emoji as ReactionEmoji);
                  }}
                  aria-label={`Remove ${emoji} reaction`}
                  className="h-5 px-1 rounded-full bg-ink-800 hover:bg-ink-700 inline-flex items-center justify-center text-[11px] leading-none transition active:scale-95"
                >
                  {emoji}
                </button>
              ))}
            </div>
          )}

          {/* Popover portals to <body> as a vertical emoji column
              anchored to the RIGHT of the heart. Bypasses the
              modal's `overflow-hidden` clipping. Flips left if
              there's no room right; clamps vertically. Stays
              open until outside-tap or Esc so the user can pick
              multiple emojis in one session. */}
          {pickerOpen && (
            <EmojiReactionPopover
              anchorRef={heartButtonRef}
              selectedEmojis={comment.userReactions}
              side="right"
              onPick={(e) => onTogglePickedEmoji(e)}
              onClose={() => setPickerOpen(false)}
            />
          )}

          <button
            type="button"
            onClick={onReply}
            className="text-ink-400 hover:text-white transition"
          >
            Reply
          </button>
        </div>
      </div>
    </li>
  );
}

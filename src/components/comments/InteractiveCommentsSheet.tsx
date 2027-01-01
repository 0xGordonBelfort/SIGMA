"use client";

// Interactive comments drawer body. Used inside the desktop
// ClipViewerModal AND the inline /clips ClipsFeed — same UX in
// both places so the engagement model reads as one feature
// regardless of where you opened the drawer from.
//
// ── THREE THINGS THIS SHEET CAN BE (nothing in it says it worked unless
// it did) ──
//   • A REAL THREAD — a real clip with a backing Post (`postId`). The
//     Post's replies ARE the clip's comments: the list loads from
//     GET /api/posts/[id]/comments when the drawer first opens (loading /
//     error + retry / empty states, cursor pages behind "Load more"), and
//     the composer posts through POST /api/posts/[id]/comments — the same
//     route the post page's CommentThread uses, so its auth (401), rate
//     limit (429), protected-account rule (404), two-way Block (403) and
//     reply-audience gates (403) all apply as-is. A comment shows as sent
//     only after that route answers ok — no optimistic row; a refusal says
//     so inline and KEEPS the typed text. Per-comment hearts go through
//     the comment's own Post like route (POST/DELETE /api/posts/[id]/like,
//     via setPostLike) — a comment IS a Post — optimistic, rolled back on
//     a refusal, and settled to the server's count. Never a local toggle.
//   • THE DEMO WALKTHROUGH — a demo-reel FIXTURE clip with the viewer's
//     demo switch on (the caller's `fixtures`, narrowed again by the switch
//     here): SAMPLE_COMMENTS, local likes / emoji stacks / replies, and a
//     composer that prepends a local "You" row. Unchanged, and nowhere else.
//   • READ-ONLY — a real clip with NO backing Post (pre-rollout / seeded
//     rows): the honest empty state and a disabled composer, demo switch or
//     not. Fixture comments under a real creator's clip, or a typed comment
//     that shows as posted and then silently vanishes, would be a fake
//     success on a real item.
//
// Reply (every mode) prefills the composer with `@handle ` and shows a
// "Replying to @handle · ✕" chip. On a real thread the reply posts into
// the clip's thread with that mention (the route's mention fan-out rings
// them), so the chip never claims a reply the server has no record of.

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Heart, Loader2, Send, X } from "lucide-react";
import { type ReactionEmoji } from "@/components/post/ReactionButton";
import { EmojiReactionPopover } from "@/components/post/EmojiReactionPopover";
import { useDemoMode } from "@/components/beta/DemoModeContext";
import { cn, formatRelative } from "@/lib/utils";
import { setPostLike } from "@/lib/postLikeClient";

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
  /** Real thread rows only: the reply was redacted for this viewer
   *  (subscriber-only) — the body renders as a lock line, not text. */
  gated?: boolean;
  /** Real thread rows only: the server's createdAt (ISO) — the thread's
   *  order (oldest first, the comments route's own keyset). */
  createdAt?: string;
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

/* ─────────────────────────────────────────────────────────────────
 * The real thread — a clip's comments are its backing Post's replies.
 * ──────────────────────────────────────────────────────────────── */

/** The comments route caps a reply at 500 characters (its PostSchema);
 *  the demo walkthrough keeps its own 240. */
const THREAD_MAX_CHARS = 500;
const FIXTURE_MAX_CHARS = 240;

/** One reply as GET / POST /api/posts/[id]/comments serve it (a Post row
 *  with its author; GET redacts a subscriber-only body to null + gated). */
interface ThreadCommentWire {
  id?: unknown;
  body?: unknown;
  createdAt?: unknown;
  gated?: unknown;
  author?: {
    username?: unknown;
    displayName?: unknown;
  } | null;
  /** The reply's like total and the viewer's own reaction row (if any). */
  _count?: { likes?: unknown } | null;
  likes?: unknown;
}

/** Wire row → sheet row; null for anything not shaped like a reply. */
function toThreadComment(raw: unknown): MockComment | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as ThreadCommentWire;
  const username = r.author?.username;
  if (
    typeof r.id !== "string" ||
    typeof r.createdAt !== "string" ||
    typeof username !== "string"
  ) {
    return null;
  }
  const displayName = r.author?.displayName;
  const gated = r.gated === true || typeof r.body !== "string";
  const rawLikeCount = r._count?.likes;
  const likeCount = typeof rawLikeCount === "number" ? rawLikeCount : 0;
  return {
    id: r.id,
    author:
      typeof displayName === "string" && displayName ? displayName : username,
    handle: username,
    body: !gated && typeof r.body === "string" ? r.body : "",
    postedRel: formatRelative(r.createdAt),
    likes: likeCount,
    liked: Array.isArray(r.likes) && r.likes.length > 0,
    userReactions: [],
    gated,
    createdAt: r.createdAt,
  };
}

/** Union by id, oldest first — the route's (createdAt, id) keyset, so a
 *  page fetched after a comment was posted slots in around it instead of
 *  showing it twice. */
function mergeThread(prev: MockComment[], incoming: MockComment[]): MockComment[] {
  const byId = new Map(prev.map((c) => [c.id, c]));
  for (const c of incoming) byId.set(c.id, c);
  return [...byId.values()].sort((a, b) => {
    const at = a.createdAt ?? "";
    const bt = b.createdAt ?? "";
    if (at !== bt) return at < bt ? -1 : 1;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
}

/** One page of the thread (the route's cursor pagination). Throws on any
 *  non-ok answer or an unexpected shape — the caller shows the error. */
async function fetchThreadPage(
  postId: string,
  cursor: string | null
): Promise<{ rows: MockComment[]; nextCursor: string | null }> {
  const qs = cursor ? `?cursor=${encodeURIComponent(cursor)}` : "";
  const res = await fetch(`/api/posts/${postId}/comments${qs}`);
  if (!res.ok) throw Object.assign(new Error(`comments ${res.status}`), { status: res.status });
  const data = (await res.json()) as {
    comments?: unknown;
    nextCursor?: unknown;
  } | null;
  if (!data || !Array.isArray(data.comments)) {
    throw new Error("comments: unexpected response");
  }
  return {
    rows: data.comments
      .map((c) => toThreadComment(c))
      .filter((c): c is MockComment => c !== null),
    nextCursor: typeof data.nextCursor === "string" ? data.nextCursor : null,
  };
}

/** What a refused POST /api/posts/[id]/comments means, in the composer's
 *  words. Every line says the comment was NOT posted. */
function sendFailureCopy(status: number, code: unknown): string {
  if (status === 401) return "Not posted — sign in to comment.";
  if (status === 429)
    return "Not posted — you're commenting too fast. Try again in a moment.";
  if (code === "BLOCKED") return "Not posted — you can't comment on this clip.";
  if (code === "REPLIES_RESTRICTED_TO_FOLLOWS")
    return "Not posted — only people the creator follows can comment.";
  if (code === "REPLIES_RESTRICTED_TO_MENTIONED")
    return "Not posted — only people the creator mentioned can comment.";
  if (status === 404) return "Not posted — this clip is no longer available.";
  if (code === "INVALID_BODY")
    return `Not posted — comments are 1 to ${THREAD_MAX_CHARS} characters.`;
  return "Not posted — something went wrong. Try again.";
}

/** The comments route's mention parser (MENTION_RE in
 *  src/lib/notifications.ts — server-only, so mirrored here): a handle
 *  counts as mentioned only where its fan-out would ring it. */
const MENTION_PARSE = /@([a-z0-9_]{1,20})(?![a-z0-9_])/gi;

/** A reply on a real thread carries its @mention (the route's fan-out is
 *  what makes it a reply), so the "Replying to" chip can never claim one
 *  the server has no record of. Already mentioned → sent as typed. */
function withReplyMention(text: string, replyTo: MockComment | null): string {
  if (!text || !replyTo) return text;
  const handle = replyTo.handle.toLowerCase();
  const named = [...text.matchAll(MENTION_PARSE)].some(
    (m) => m[1].toLowerCase() === handle
  );
  return named ? text : `@${replyTo.handle} ${text}`;
}

type ThreadLoad = "idle" | "loading" | "ready" | "error";

/** The rail's own read-only wording (ClipViewerModal's readOnlyReason). */
const READ_ONLY_REASON = "Not available on this clip yet";

interface Props {
  clipId: string;
  /** True only for a demo-reel fixture clip (ClipViewerModal's
   *  `localDemo`): the sample comments and the local-only composer are
   *  offered there and nowhere else. REQUIRED, so a caller cannot forget
   *  it and hand a real clip the fixtures. */
  fixtures: boolean;
  /** The clip's backing timeline Post (MockClip.postId) — the thread this
   *  sheet lists and posts into. null for a clip with no backing Post: the
   *  read-only state. REQUIRED for the same reason as `fixtures`. */
  postId: string | null;
  /** Whether the drawer is showing. The sheet stays mounted while closed
   *  (the slide transition), so the thread loads on the first open — not
   *  once per clip in the reel. */
  open: boolean;
  /** Fired once per comment the server ACCEPTED — the rail's count moves
   *  only on that answer. */
  onCommentPosted?: () => void;
  /** The backing Post's STORED comment total (the rail's number). The thread
   *  is block-filtered and visibility-filtered, so an empty thread with
   *  comments stored means none can be shown to this viewer, never that
   *  nobody commented. Only a known 0 says "No comments yet"; absent
   *  (unknown), the empty thread makes no claim either way. */
  totalCount?: number;
  onClose: () => void;
}

export function InteractiveCommentsSheet({
  clipId,
  fixtures,
  postId,
  open,
  onCommentPosted,
  totalCount,
  onClose,
}: Props) {
  // The caller's per-item verdict, narrowed by the viewer's switch — it
  // can only ever take fixtures away, never add them.
  const demoOn = useDemoMode();
  const showFixtures = fixtures && demoOn;
  // The real thread, when there is one: a clip with a backing Post,
  // outside the demo walkthrough (a fixture has no Post, so the two never
  // both apply — the walkthrough wins if a caller ever passed both).
  const threadPostId = showFixtures ? null : postId;
  // Neither: a real clip with no backing Post — nothing to list or post
  // into, so the composer is disabled.
  const readOnly = !showFixtures && !threadPostId;
  // Local mock state. Each open of the sheet starts from a fresh
  // copy of SAMPLE_COMMENTS so engagement state doesn't leak
  // between clips. Fixtures belong to demo fixture clips only — a
  // real clip lists its thread below instead (or, with no backing
  // Post, stays honestly empty).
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
  const listRef = useRef<HTMLUListElement>(null);

  // ── Real-thread state (unused in the walkthrough / read-only) ──
  // `thread` holds only rows the server served or accepted.
  const [thread, setThread] = useState<MockComment[]>([]);
  const [load, setLoad] = useState<ThreadLoad>("idle");
  // Mirrors `load` for the open effect, which must not re-run on every
  // load change (an error would otherwise retry in a loop while open).
  const loadRef = useRef<ThreadLoad>("idle");
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [more, setMore] = useState<"idle" | "loading" | "error">("idle");
  const moreBusyRef = useRef(false);
  const [sending, setSending] = useState(false);
  const sendingRef = useRef(false);
  useLayoutEffect(() => {
    if (!sending) sendingRef.current = false;
  }, [sending]);
  const [sendError, setSendError] = useState<string | null>(null);
  const aliveRef = useRef(true);
  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  const loadFirstPage = useCallback(async () => {
    if (!threadPostId || loadRef.current === "loading") return;
    loadRef.current = "loading";
    setLoad("loading");
    try {
      const page = await fetchThreadPage(threadPostId, null);
      if (!aliveRef.current) return;
      setThread((prev) => mergeThread(prev, page.rows));
      setNextCursor(page.nextCursor);
      loadRef.current = "ready";
      setLoad("ready");
    } catch {
      if (!aliveRef.current) return;
      loadRef.current = "error";
      setLoad("error");
    }
  }, [threadPostId]);

  // Load when the drawer opens — first open, or the next open after a
  // failed load. A loaded thread is kept for the life of this item.
  useEffect(() => {
    if (!open || !threadPostId) return;
    if (loadRef.current === "idle" || loadRef.current === "error") {
      void loadFirstPage();
    }
  }, [open, threadPostId, loadFirstPage]);

  async function loadMore() {
    if (!threadPostId || !nextCursor || moreBusyRef.current) return;
    moreBusyRef.current = true;
    setMore("loading");
    try {
      let page: Awaited<ReturnType<typeof fetchThreadPage>>;
      try {
        page = await fetchThreadPage(threadPostId, nextCursor);
      } catch (e) {
        // 400 INVALID_CURSOR: the reply the cursor names was deleted. Re-read
        // from the first page (mergeThread drops what is already shown) and
        // continue from there, instead of retrying a dead cursor forever.
        if ((e as { status?: number }).status !== 400) throw e;
        page = await fetchThreadPage(threadPostId, null);
      }
      if (!aliveRef.current) return;
      setThread((prev) => mergeThread(prev, page.rows));
      setNextCursor(page.nextCursor);
      setMore("idle");
    } catch {
      if (aliveRef.current) setMore("error");
    } finally {
      moreBusyRef.current = false;
    }
  }

  /** Post to the real thread. Nothing changes on screen until the route
   *  answers: ok → the server's row joins the list, the draft clears and
   *  the rail's count moves; anything else → an inline "Not posted" line
   *  and the typed text stays in the composer. */
  async function submitToThread() {
    if (!threadPostId || sendingRef.current) return;
    const text = withReplyMention(draft.trim(), replyTo);
    if (!text) return;
    if (text.length > THREAD_MAX_CHARS) {
      // The @mention is added on send, so the body can exceed what the box
      // allowed; the route would refuse it with no way to see why.
      setSendError(
        `Not posted — with the @${replyTo?.handle ?? ""} mention this reply is ${text.length} characters; the limit is ${THREAD_MAX_CHARS}.`
      );
      return;
    }
    sendingRef.current = true;
    setSending(true);
    setSendError(null);
    try {
      let res: Response;
      try {
        res = await fetch(`/api/posts/${threadPostId}/comments`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ body: text }),
        });
      } catch {
        if (aliveRef.current) {
          setSendError("Not posted — couldn't reach Sigma. Try again.");
        }
        return;
      }
      const data = (await res.json().catch(() => null)) as {
        comment?: unknown;
        error?: unknown;
      } | null;
      if (!aliveRef.current) return;
      if (!res.ok) {
        setSendError(sendFailureCopy(res.status, data?.error));
        return;
      }
      // The server has it. Only now does anything read as sent.
      setDraft("");
      setReplyTo(null);
      onCommentPosted?.();
      const row = toThreadComment(data?.comment);
      if (row) {
        setThread((prev) => mergeThread(prev, [row]));
        // Newest is last — bring it into view inside the list itself
        // (never scrollIntoView: see the auto-focus NOTE below).
        requestAnimationFrame(() => {
          const ul = listRef.current;
          if (ul) ul.scrollTop = ul.scrollHeight;
        });
      } else {
        // Accepted but the answer was unreadable: re-read the thread
        // rather than invent the row.
        void loadFirstPage();
      }
    } finally {
      // sendingRef is released by the layout effect below, once `sending`
      // false has committed — so an Enter that lands before the cleared
      // draft renders can't resend the same text from a stale closure.
      if (aliveRef.current) setSending(false);
      else sendingRef.current = false;
    }
  }

  /** A real thread row's heart: optimistic flip, the like route, then the
   *  server's count — or a rollback if the route refused (signed out,
   *  blocked, gone, rate-limited). */
  const likeBusyRef = useRef(new Set<string>());
  async function toggleServerLike(commentId: string) {
    if (likeBusyRef.current.has(commentId)) return;
    const row = thread.find((c) => c.id === commentId);
    if (!row) return;
    const next = !row.liked;
    likeBusyRef.current.add(commentId);
    const patch = (liked: boolean, likes: number) =>
      setThread((prev) =>
        prev.map((c) => (c.id === commentId ? { ...c, liked, likes } : c))
      );
    patch(next, Math.max(0, row.likes + (next ? 1 : -1)));
    try {
      const res = await setPostLike(commentId, next);
      if (aliveRef.current && res.count >= 0) patch(res.liked, res.count);
    } catch {
      if (aliveRef.current) patch(row.liked, row.likes);
    } finally {
      likeBusyRef.current.delete(commentId);
    }
  }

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
    // The draft is held while a send is in flight: a refusal must give back
    // exactly what was typed, and a success must not clear a new reply.
    if (sendingRef.current) return;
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
    if (sendingRef.current) return;
    setReplyTo(null);
    // If the draft is still just the @mention, clear it so the
    // user doesn't have to delete it manually.
    setDraft((prev) =>
      prev.trim() === `@${replyTo?.handle ?? ""}` ? "" : prev
    );
  }

  function handleSubmit() {
    // A real thread posts through the comments route (submitToThread).
    if (threadPostId) {
      void submitToThread();
      return;
    }
    // Read-only (a real clip with no backing Post): the composer is
    // disabled — there is nothing to post into, and a local-only comment
    // would silently vanish on the next remount (typed-content data loss).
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

  // The header names what is listed: the walkthrough's rows, or the real
  // thread's loaded rows ("+" while older pages remain) once it answered —
  // never "0 comments" for an empty list unless the stored total is 0 too
  // (the list is filtered; see totalCount).
  const threadKnownEmpty = totalCount === 0;
  const headerLabel = threadPostId
    ? load === "ready" && (thread.length > 0 || nextCursor || threadKnownEmpty)
      ? `${thread.length}${nextCursor ? "+" : ""} ${
          thread.length === 1 && !nextCursor ? "comment" : "comments"
        }`
      : "Comments"
    : `${comments.length} comments`;

  return (
    <div className="h-full flex flex-col">
      {/* Drag-handle pill + header */}
      <div className="flex items-center justify-between px-4 pt-3 pb-2 relative">
        <div className="absolute left-1/2 -translate-x-1/2 top-1.5 h-1 w-10 rounded-full bg-ink-600" />
        <div className="text-[12px] font-extrabold uppercase tracking-widest text-ink-300">
          {headerLabel}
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
      <ul
        ref={listRef}
        className="flex-1 overflow-y-auto px-4 divide-y divide-ink-800"
      >
        {threadPostId ? (
          // The real thread — only rows the comments route served or
          // accepted. No LOCAL heart here (likeEnabled={false}); the heart
          // is the server-backed one (onServerLike → the like route).
          <>
            {load === "error" && (
              <li
                className={cn(
                  thread.length === 0
                    ? "h-full flex items-center justify-center py-10"
                    : "py-3"
                )}
              >
                <div className="px-8 text-center">
                  <p className="text-sm font-semibold text-ink-200 mb-1">
                    Couldn't load comments
                  </p>
                  <button
                    type="button"
                    onClick={() => void loadFirstPage()}
                    className="text-xs font-bold text-white hover:underline"
                  >
                    Try again
                  </button>
                </div>
              </li>
            )}
            {(load === "idle" || load === "loading") && thread.length === 0 && (
              <li
                className="h-full flex items-center justify-center gap-2 py-10 text-xs text-ink-400"
                aria-busy="true"
              >
                <Loader2 size={14} className="animate-spin" aria-hidden />
                Loading comments…
              </li>
            )}
            {load === "ready" && thread.length === 0 && (
              <li className="h-full flex items-center justify-center py-10">
                <div className="px-8 text-center">
                  {threadKnownEmpty ? (
                    <>
                      <p className="text-sm font-semibold text-ink-200 mb-1">
                        No comments yet
                      </p>
                      <p className="text-xs text-ink-400 max-w-[18rem] mx-auto">
                        Be the first to comment.
                      </p>
                    </>
                  ) : (
                    <p className="text-sm font-semibold text-ink-200">
                      No comments to show
                    </p>
                  )}
                </div>
              </li>
            )}
            {thread.map((c) => (
              <CommentItem
                key={c.id}
                comment={c}
                likeEnabled={false}
                onReply={() => startReply(c)}
                onServerLike={
                  c.gated ? undefined : () => void toggleServerLike(c.id)
                }
              />
            ))}
            {load === "ready" && nextCursor && (
              <li className="py-3 text-center">
                <button
                  type="button"
                  onClick={() => void loadMore()}
                  disabled={more === "loading"}
                  className="inline-flex items-center gap-1.5 text-xs font-bold text-ink-200 hover:text-white disabled:opacity-60 transition"
                >
                  {more === "loading" && (
                    <Loader2 size={12} className="animate-spin" aria-hidden />
                  )}
                  {more === "error"
                    ? "Couldn't load more — try again"
                    : "Load more comments"}
                </button>
              </li>
            )}
          </>
        ) : comments.length === 0 ? (
          // Honest empty state (a real clip with no backing Post, and
          // fixtures off demo) — the ClipsReelModal "No clips yet" recipe.
          <li className="h-full flex items-center justify-center py-10">
            <div className="px-8 text-center">
              <p className="text-sm font-semibold text-ink-200 mb-1">
                No comments yet
              </p>
              <p className="text-xs text-ink-400 max-w-[18rem] mx-auto">
                Comments aren't available on this clip yet.
              </p>
            </div>
          </li>
        ) : (
          comments.map((c) => (
            <CommentItem
              key={c.id}
              comment={c}
              likeEnabled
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
        {threadPostId && sendError && (
          // A refused post says so and keeps the typed text below.
          <p role="alert" className="mb-1.5 text-[11px] text-red-400">
            {sendError}
          </p>
        )}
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
            // Read-only (a real clip with no backing Post): nothing can
            // persist a comment there — disable honestly (the
            // DiamondMarketTabs "Coming soon" idiom) instead of accepting
            // text that would be discarded. While a post is in flight the
            // text is held (readOnly) so what clears on success is
            // exactly what was sent.
            disabled={readOnly}
            readOnly={sending}
            aria-busy={sending || undefined}
            title={readOnly ? READ_ONLY_REASON : undefined}
            onChange={(e) => {
              setDraft(
                e.target.value.slice(
                  0,
                  threadPostId ? THREAD_MAX_CHARS : FIXTURE_MAX_CHARS
                )
              );
              if (sendError) setSendError(null);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                handleSubmit();
              } else if (e.key === "Escape" && replyTo) {
                cancelReply();
              }
            }}
            placeholder={
              readOnly
                ? "Comments aren't available on this clip"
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
            disabled={readOnly || sending || draft.trim().length === 0}
            title={readOnly ? READ_ONLY_REASON : undefined}
            aria-label={
              sending
                ? "Posting comment"
                : replyTo
                  ? "Send reply"
                  : "Send comment"
            }
            className="h-10 w-10 rounded-full bg-white text-black inline-flex items-center justify-center disabled:opacity-40 disabled:cursor-not-allowed hover:bg-ink-200 transition"
          >
            {sending ? (
              <Loader2 size={14} className="animate-spin" aria-hidden />
            ) : (
              <Send size={14} />
            )}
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
 *
 * `likeEnabled` is false on a REAL thread row: no local toggle that
 * would look saved. A real row's heart is `onServerLike` instead — the
 * comment's own Post like route; a row without it (a redacted reply)
 * renders the heart disabled.
 * ──────────────────────────────────────────────────────────────── */

const COMMENT_LONG_PRESS_MS = 450;

function CommentItem({
  comment,
  likeEnabled,
  onToggleLike,
  onTogglePickedEmoji,
  onReply,
  onServerLike,
}: {
  comment: MockComment;
  /** Local like / emoji toggles — the demo walkthrough only. REQUIRED, so
   *  a real row can't inherit them by omission. */
  likeEnabled: boolean;
  onToggleLike?: () => void;
  onTogglePickedEmoji?: (emoji: ReactionEmoji) => void;
  onReply: () => void;
  /** Real thread rows: the server-backed heart (the like route). */
  onServerLike?: () => void;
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
    if (likeEnabled) onToggleLike?.();
  }

  return (
    <li className="py-2.5 flex items-start gap-2.5">
      <div className="h-8 w-8 rounded-full max-lg:rounded-[5px] bg-ink-700 shrink-0 inline-flex items-center justify-center text-[12px] font-extrabold text-white">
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
        {comment.gated ? (
          // Redacted by the comments route for this viewer.
          <p className="text-[13px] text-ink-400 italic leading-snug mt-0.5">
            Subscriber-only reply
          </p>
        ) : (
          <p className="text-[13px] text-ink-100 leading-snug mt-0.5 whitespace-pre-wrap break-words">
            {comment.body}
          </p>
        )}
        <div className="mt-1 flex items-center gap-3 text-[10px] font-semibold tabular-nums">
          {likeEnabled ? (
            <>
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
                        onTogglePickedEmoji?.(emoji as ReactionEmoji);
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
                  onPick={(e) => onTogglePickedEmoji?.(e)}
                  onClose={() => setPickerOpen(false)}
                />
              )}
            </>
          ) : onServerLike ? (
            // A real row: the comment's own Post like route.
            <button
              type="button"
              onClick={onServerLike}
              aria-pressed={comment.liked}
              aria-label={comment.liked ? "Unlike comment" : "Like comment"}
              className={cn(
                "inline-flex items-center gap-1 transition select-none",
                comment.liked
                  ? "text-red-500"
                  : "text-ink-400 hover:text-red-400"
              )}
            >
              <Heart size={12} fill={comment.liked ? "currentColor" : "none"} />
              {comment.likes > 0 && (
                <span className="tabular-nums">{comment.likes}</span>
              )}
            </button>
          ) : (
            // A redacted reply: nothing to react to.
            <button
              type="button"
              disabled
              aria-label="Like comment: unavailable"
              className="inline-flex items-center gap-1 text-ink-600 cursor-not-allowed select-none"
            >
              <Heart size={12} fill="none" />
            </button>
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

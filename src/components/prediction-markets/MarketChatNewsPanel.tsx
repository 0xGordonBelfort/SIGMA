"use client";

// MarketChatNewsPanel — the chat/news dual-mode surface used in
// BOTH the right-rail section 2 (when a market is pinned) AND the
// expanded market modal. Hoisting it out of PredictionPageRightRail
// gives one source of truth for chat features (PFPs, @-mentions,
// likes, reposts, threaded replies) so any future enhancement only
// touches one file.
//
// Per-market correlation:
//   - chat seed is keyed by market.id (deterministic per-market
//     comment pool) so toggling between pinned markets shows a
//     fresh feed instead of the same global stream.
//   - news mode passes the market down so PredictionNewsFeed can
//     bias toward headlines matching the question keywords.
//
// Social features are client-side for this slice — likes/reposts
// flip a local boolean, replies append to the parent message's
// `replies` array. Wires to Supabase realtime in a follow-up.

import { useEffect, useMemo, useRef, useState } from "react";
import { Heart, MessageCircle, Repeat2, SendHorizontal } from "lucide-react";
import { cn } from "@/lib/utils";
import { useDemoMode } from "@/components/beta/DemoModeContext";
import { useRoomThread } from "@/lib/chat/useRoomThread";
import type { ServerRoomMessage } from "@/lib/chat/serverSync";
import { flashItemToast } from "@/components/launchpad/standardItemActions";
import {
  type LivePredictionCardData,
} from "./LivePredictionCard";
import { MarketEngagementRow } from "./MarketEngagementRow";
import { PredictionNewsFeed } from "./PredictionNewsFeed";

/* ── Types & seed pools ──────────────────────────────────────── */

export interface ChatMessage {
  id: string;
  username: string;
  avatarUrl: string | null;
  text: string;
  kind: "comment" | "bet" | "you";
  tone?: "yes" | "no" | "neutral";
  /** ms-since-epoch — drives relative-time rendering. */
  createdAt: number;
  /** Engagement counts — client-only mock for this slice. */
  likes: number;
  reposts: number;
  liked: boolean;
  reposted: boolean;
  /** One nesting level of replies. */
  replies: ChatMessage[];
}

const CHAT_USERNAMES = [
  "nightshade",
  "stormrider",
  "calypsa",
  "voltage",
  "junipr",
  "rookwave",
  "marina_q",
  "ToastGato",
  "Reflecting-Gravity",
];

// Max top-level messages kept in the simulated backlog — same cap
// grammar as KickStyleChat, so a long-lived rail doesn't grow the
// DOM without bound.
const BACKLOG_CAP = 80;

const CHAT_SEED_COMMENTS_BY_CATEGORY: Record<string, string[]> = {
  POLITICS: [
    "polls just shifted hard",
    "ground game looking decisive",
    "this is closer than the markets think",
    "watch what @stormrider said about the field game",
  ],
  CRYPTO: [
    "loading up at this level",
    "TA is screaming bullish",
    "whales accumulating on chain",
    "@voltage you still think this rejects at resistance?",
  ],
  SPORTS: [
    "starting lineup just dropped",
    "sharps are all over the under",
    "line moved 2 points already",
    "@junipr called the spread move yesterday",
  ],
  ENTERTAINMENT: [
    "leaked numbers point higher",
    "buzz is real this week",
    "@calypsa heard the studio rumor too?",
  ],
  TECH: [
    "ship date keeps slipping",
    "internal demo confirms it",
    "@rookwave you called this last quarter",
  ],
  FINANCE: [
    "rates path is gonna be the tell",
    "credit spreads quietly tightening",
    "@marina_q what's your read on the print?",
  ],
  CULTURE: ["narrative is shifting fast"],
  GENERAL: ["alpha hiding in plain sight", "this market is mispriced"],
};

/* ── Public component ────────────────────────────────────────── */

export interface MarketChatNewsPanelProps {
  market: LivePredictionCardData;
  /** Optional: override the panel height behavior. When `embed`
   *  is true the panel renders without its own border — the
   *  parent owns the framing. Used by the right rail where the
   *  outer plate already supplies the border. */
  embed?: boolean;
}

export function MarketChatNewsPanel({ market }: MarketChatNewsPanelProps) {
  const [mode, setMode] = useState<"chat" | "news">("chat");
  // The pulsing "Live" marker belongs to the demo simulator below: with the
  // viewer's demo switch off nothing streams into this chat, so no marker.
  const demo = useDemoMode();

  return (
    <>
      {/* Header — mode toggle on the left, live-pulse indicator
          on the right when in chat mode. Mirrors the SOL/BTC
          toggle visual idiom from CryptoMicroPanel. */}
      <div className="shrink-0 flex items-center justify-between gap-2 px-3 py-2 border-b border-ink-700/60">
        <div
          role="tablist"
          aria-label="Chat or news"
          className="inline-flex p-0.5 rounded-lg bg-ink-950 border border-ink-700"
        >
          {(["chat", "news"] as const).map((m) => {
            const selected = mode === m;
            return (
              <button
                key={m}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => setMode(m)}
                className={cn(
                  // Fixed equal width + centered label so the active
                  // tab never changes the tablist geometry — switching
                  // "Live chat" ↔ "News" must not nudge the panel width.
                  "w-[84px] py-1 inline-flex items-center justify-center rounded-md text-[10px] uppercase font-extrabold tracking-wider transition",
                  selected
                    ? "bg-white text-black"
                    : "text-ink-300 hover:text-white"
                )}
              >
                {m === "chat" ? "Live chat" : "News"}
              </button>
            );
          })}
        </div>
        {mode === "chat" && demo && (
          <span className="inline-flex items-center gap-1 text-[9px] uppercase font-extrabold tracking-wider text-ink-300">
            <span className="relative flex h-1.5 w-1.5">
              <span className="absolute inline-flex h-full w-full rounded-full bg-rose-400 opacity-75 animate-ping" />
              <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-rose-400" />
            </span>
            Live
          </span>
        )}
      </div>

      {mode === "chat" ? (
        // The market's comments room — the one the dock ticket's market chat
        // (MarketChatAccess) reads and writes, so the two are one thread.
        <LiveChatBody market={market} roomKey={`m-${market.id}`} />
      ) : (
        <div className="flex-1 min-h-0 overflow-y-auto p-3">
          <PredictionNewsFeed category={market.category} />
        </div>
      )}
    </>
  );
}

/* ── Live chat body ─────────────────────────────────────────── */

/** Server rows → the body's thread shape: replies nest one level under the
 *  top-level row they answer (a reply to a reply joins its parent's thread,
 *  as the local model did); like / repost flags carry over by id. */
function threadFromRoom(
  rows: ServerRoomMessage[],
  viewer: string | null,
  prev: ChatMessage[]
): ChatMessage[] {
  const flags = new Map<string, ChatMessage>();
  const walk = (list: ChatMessage[]) =>
    list.forEach((m) => {
      flags.set(m.id, m);
      walk(m.replies);
    });
  walk(prev);
  const toMsg = (r: ServerRoomMessage): ChatMessage => {
    const old = flags.get(r.id);
    return {
      id: r.id,
      username: r.sender.handle,
      avatarUrl: r.sender.avatarUrl,
      text: r.body,
      kind: viewer && r.sender.handle.toLowerCase() === viewer ? "you" : "comment",
      tone: "neutral",
      createdAt: Date.parse(r.createdAt) || Date.now(),
      likes: old?.likes ?? 0,
      reposts: old?.reposts ?? 0,
      liked: old?.liked ?? false,
      reposted: old?.reposted ?? false,
      replies: [],
    };
  };
  const byId = new Map(rows.map((r) => [r.id, r]));
  const topOf = (r: ServerRoomMessage): string => {
    let cur = r;
    for (let i = 0; i < 8 && cur.replyToId && byId.has(cur.replyToId); i++) {
      cur = byId.get(cur.replyToId)!;
    }
    return cur.id;
  };
  const top: ChatMessage[] = [];
  const index = new Map<string, ChatMessage>();
  for (const r of rows) {
    const root = topOf(r);
    if (root === r.id) {
      const m = toMsg(r);
      index.set(r.id, m);
      top.push(m);
    } else {
      index.get(root)?.replies.push(toMsg(r));
    }
  }
  return top;
}

export function LiveChatBody({
  market,
  hideEngagement = false,
  renderItemMenu,
  roomKey = null,
}: {
  market: LivePredictionCardData;
  /** The REAL room this chat reads and writes (D10, founder 2026-12-11:
   *  "wire everything now"): `m-<marketId>` for a prediction market, the
   *  token's room for a token surface. The composer used to append to local
   *  state only — a message nobody else saw, gone on reload
   *  (sweep-dead-clicks-06). With a room and the viewer's demo switch off,
   *  the thread is the server's and a send is a real post (refusals in a
   *  toast); the demo switch keeps its seeded simulator. */
  roomKey?: string | null;
  /** Suppress the bottom-anchored engagement row. Used by surfaces
   *  (e.g. TokenChatHoldersPanel) that render their own engagement
   *  footer at the wrapper level so it stays visible across every
   *  tab — not only the chat tab. Default false preserves the
   *  existing predictions behavior. */
  hideEngagement?: boolean;
  /** Optional per-message ⋯ menu (e.g. Pin / Send via DM), rendered on
   *  the right of every message AND reply. The launchpad Live Chat
   *  supplies this; prediction-markets chat leaves it undefined so the
   *  menu only appears where it's wired. */
  renderItemMenu?: (msg: ChatMessage) => React.ReactNode;
}) {
  const demo = useDemoMode();
  // Seed the chat from a deterministic per-market sample so the
  // initial state is stable across remounts. Real bet activity
  // from the bundled recentActivity gets interleaved so the chat
  // reflects what's actually happening on this market.
  const initial = useMemo<ChatMessage[]>(() => {
    let seed = 0;
    for (let i = 0; i < market.id.length; i++) {
      seed = (seed * 31 + market.id.charCodeAt(i)) >>> 0;
    }
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 0x100000000;
    };
    const now = Date.now();
    const out: ChatMessage[] = [];
    // Seeded "traders" saying seeded things about a REAL market, under
    // invented handles, refreshed on an interval — indistinguishable from
    // genuine discussion of a market people have money on. The viewer's
    // demo switch only.
    const comments = !demo
      ? []
      : CHAT_SEED_COMMENTS_BY_CATEGORY[market.category] ??
        CHAT_SEED_COMMENTS_BY_CATEGORY.GENERAL ??
        [];
    comments.forEach((c, i) => {
      const username =
        CHAT_USERNAMES[Math.floor(rand() * CHAT_USERNAMES.length)];
      out.push({
        id: `seed-${market.id}-${i}`,
        username,
        avatarUrl: null,
        text: c,
        kind: "comment",
        tone: "neutral",
        createdAt: now - (comments.length - i) * 90_000,
        likes: Math.floor(rand() * 14),
        reposts: Math.floor(rand() * 4),
        liked: false,
        reposted: false,
        replies: [],
      });
    });
    (market.recentActivity ?? []).slice(0, 3).forEach((a, i) => {
      out.push({
        id: `seed-bet-${market.id}-${i}`,
        username: a.username,
        avatarUrl: a.avatarUrl,
        text: `bought ${formatUsdc(a.stakeUsdc)} ${a.side}`,
        kind: "bet",
        tone: a.side === "YES" ? "yes" : "no",
        createdAt: new Date(a.createdAt).getTime(),
        // A REAL bet row: invented engagement only with the demo switch on.
        likes: demo ? Math.floor(rand() * 8) : 0,
        reposts: demo ? Math.floor(rand() * 3) : 0,
        liked: false,
        reposted: false,
        replies: [],
      });
    });
    return out.sort((a, b) => a.createdAt - b.createdAt);
  }, [market.id, market.category, market.recentActivity, demo]);

  const [messages, setMessages] = useState<ChatMessage[]>(initial);
  useEffect(() => {
    setMessages(initial);
  }, [initial]);

  // ── The real room ─────────────────────────────────────────────────
  const serverMode = !!roomKey && !demo;
  const thread = useRoomThread(serverMode ? roomKey : null);
  useEffect(() => {
    if (!serverMode) return;
    // The room's messages, interleaved with the market's REAL bet rows
    // (recentActivity — real with the switch off, see the seed above).
    setMessages((prev) =>
      [
        ...initial.filter((m) => m.kind === "bet"),
        ...threadFromRoom(thread.rows, thread.viewer, prev),
      ].sort((a, b) => a.createdAt - b.createdAt)
    );
  }, [serverMode, thread.rows, thread.viewer, initial]);

  const [draft, setDraft] = useState("");
  const [replyTarget, setReplyTarget] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  // Whether the user is at (or near) the bottom of the chat — tracked
  // on scroll so the auto-scroll below never yanks someone reading
  // history back down when the simulator (or another user) appends.
  const stickToBottomRef = useRef(true);

  // Auto-scroll to bottom on new messages — but ONLY while the user
  // is already pinned near the bottom (typical chat UX: latest stays
  // visible unless you've scrolled up to read history).
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    if (!stickToBottomRef.current) return;
    el.scrollTop = el.scrollHeight;
  }, [messages]);

  // Soft simulator — drops a fresh comment every ~9s so the chat
  // visibly moves during design review. Real socket lands later.
  // Backlog capped (same grammar as KickStyleChat's BACKLOG_CAP) so
  // the DOM doesn't grow unbounded over long-lived sessions.
  useEffect(() => {
    const comments =
      // The viewer's demo switch only — see the seed above. With no
      // comments the interval below never starts, so a real market's chat
      // stays genuine.
      !demo
        ? []
        : CHAT_SEED_COMMENTS_BY_CATEGORY[market.category] ??
          CHAT_SEED_COMMENTS_BY_CATEGORY.GENERAL ??
          [];
    if (comments.length === 0) return;
    let i = 0;
    const id = setInterval(() => {
      setMessages((prev) => {
        // Cap the backlog so the DOM doesn't grow unbounded over
        // long sessions — drop the oldest off the top.
        const trimmed =
          prev.length >= BACKLOG_CAP ? prev.slice(-BACKLOG_CAP + 1) : prev;
        return [
          ...trimmed,
          {
            id: `sim-${market.id}-${Date.now()}-${i}`,
            username: CHAT_USERNAMES[i % CHAT_USERNAMES.length],
            avatarUrl: null,
            text: comments[i % comments.length],
            kind: "comment",
            tone: "neutral",
            createdAt: Date.now(),
            likes: 0,
            reposts: 0,
            liked: false,
            reposted: false,
            replies: [],
          },
        ];
      });
      i++;
    }, 9_000);
    return () => clearInterval(id);
  }, [market.id, market.category, demo]);

  function send() {
    const t = draft.trim();
    if (!t) return;
    if (serverMode) {
      if (thread.sending) return;
      // A room this viewer cannot post in says why; nothing is shown as sent.
      if (thread.status === "blocked" && thread.blocked) {
        flashItemToast(thread.blocked);
        return;
      }
      const replyTo = replyTarget;
      void thread.send(t, replyTo).then((r) => {
        if (!r.ok) {
          flashItemToast(r.message);
          return;
        }
        stickToBottomRef.current = true;
        setDraft("");
        setReplyTarget(null);
      });
      return;
    }
    const newMsg: ChatMessage = {
      id: `you-${Date.now()}`,
      username: "you",
      avatarUrl: null,
      text: t,
      kind: "you",
      tone: "neutral",
      createdAt: Date.now(),
      likes: 0,
      reposts: 0,
      liked: false,
      reposted: false,
      replies: [],
    };
    if (replyTarget) {
      // Append under the targeted thread. The target may be a NESTED
      // reply's id (ChatRow passes its own id from reply rows too) —
      // resolve it to its TOP-LEVEL parent so the message attaches to
      // that thread instead of silently matching nothing.
      setMessages((prev) => {
        const resolved = resolveReplyTarget(prev, replyTarget);
        if (!resolved) return [...prev, newMsg]; // target gone — post top-level
        return prev.map((m) =>
          m.id === resolved.parent.id
            ? { ...m, replies: [...m.replies, newMsg] }
            : m
        );
      });
      setReplyTarget(null);
    } else {
      // Sending your own top-level message re-pins the view to the
      // bottom so it's visible even if you'd scrolled up.
      stickToBottomRef.current = true;
      setMessages((prev) => [...prev, newMsg]);
    }
    setDraft("");
  }

  function toggleLike(id: string) {
    setMessages((prev) =>
      prev.map((m) => walkAndToggle(m, id, "liked", "likes"))
    );
  }
  function toggleRepost(id: string) {
    setMessages((prev) =>
      prev.map((m) => walkAndToggle(m, id, "reposted", "reposts"))
    );
  }

  // Same nested-aware walk as send() so the "Replying to @…" banner
  // resolves reply-row targets too, not just top-level messages.
  const replyingTo = replyTarget
    ? resolveReplyTarget(messages, replyTarget)?.target.username ?? null
    : null;

  return (
    <>
      <div
        ref={scrollRef}
        onScroll={() => {
          const el = scrollRef.current;
          if (!el) return;
          stickToBottomRef.current =
            el.scrollHeight - el.scrollTop - el.clientHeight < 80;
        }}
        // Bumped from `space-y-3` (12px) to `space-y-5` (20px) so
        // each chat thread gets ~10px more breathing room above it.
        // Matches the looser cadence the main For You timeline uses
        // — chat messages no longer feel crammed against the row
        // above when the column is dense.
        className="flex-1 min-h-0 overflow-y-auto px-3 py-2 space-y-5"
      >
        {messages.length === 0 && (
          <p className="py-6 text-center text-[11px] text-ink-500">No messages yet.</p>
        )}
        {messages.map((m) => (
          <ChatThread
            key={m.id}
            message={m}
            onLike={toggleLike}
            onRepost={toggleRepost}
            onReply={(id) => setReplyTarget(id)}
            activeReplyId={replyTarget}
            renderItemMenu={renderItemMenu}
          />
        ))}
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          send();
        }}
        className="shrink-0 border-t border-ink-700/60 bg-ink-950/60"
      >
        {/* Reply-context strip — only when composing a reply. Click
            X to bail out and post as a top-level message instead. */}
        {replyingTo && (
          <div className="flex items-center justify-between gap-2 px-3 py-1.5 text-[10px] text-ink-300 border-b border-ink-800">
            <span>
              Replying to <span className="text-blue-300 font-bold">@{replyingTo}</span>
            </span>
            <button
              type="button"
              onClick={() => setReplyTarget(null)}
              className="text-ink-400 hover:text-white transition"
            >
              Cancel
            </button>
          </div>
        )}
        <div className="flex items-center gap-2 px-2 py-2">
          <input
            type="text"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder={replyingTo ? "Reply..." : "Send a message..."}
            className="flex-1 bg-ink-950 border border-ink-700 rounded-full px-4 py-2 text-[12px] text-white placeholder:text-ink-500 focus:outline-none focus:border-blue-400/55 transition-colors"
            aria-label="Compose a chat message"
          />
          <button
            type="submit"
            aria-label="Send message"
            disabled={!draft.trim() || (serverMode && thread.sending)}
            className={cn(
              "h-9 w-9 rounded-full inline-flex items-center justify-center transition border",
              draft.trim()
                ? "bg-blue-500/20 hover:bg-blue-500/30 border-blue-400/55 text-blue-200"
                : "bg-ink-900 border-ink-700 text-ink-500 cursor-not-allowed"
            )}
          >
            {/* SendHorizontal — lucide's clearest paper-airplane
                glyph (flat horizontal silhouette, more obviously
                a folded paper plane than the generic Send icon). */}
            <SendHorizontal size={14} className="-ml-0.5" />
          </button>
        </div>
      </form>
      {/* Engagement row — bottom-anchored inside the chat panel
          so the surface still reads as one unified bubble.
          Padded `px-4 py-3` (vs the prior tight `px-3 pt-2 pb-1.5`)
          so the 6-button strip breathes on both the right rail
          and the expanded modal. The redundant #identifier +
          heart-count footer below this used to sit here and
          duplicated the engagement row's own heart count — it
          was removed to give the chat above ~28px more room.
          Suppressed when the consumer wants to render its own
          engagement row at the wrapper level (so it stays visible
          across every tab, not just chat). */}
      {!hideEngagement && (
        <div className="shrink-0 border-t border-ink-800 bg-ink-950/80 px-4 py-3">
          <MarketEngagementRow market={market} />
        </div>
      )}
    </>
  );
}

/* ── Thread + row ───────────────────────────────────────────── */

function ChatThread({
  message,
  onLike,
  onRepost,
  onReply,
  activeReplyId,
  renderItemMenu,
}: {
  message: ChatMessage;
  onLike: (id: string) => void;
  onRepost: (id: string) => void;
  onReply: (id: string) => void;
  activeReplyId: string | null;
  renderItemMenu?: (msg: ChatMessage) => React.ReactNode;
}) {
  return (
    <div className="space-y-1.5">
      <ChatRow
        message={message}
        onLike={onLike}
        onRepost={onRepost}
        onReply={onReply}
        isReplyTarget={activeReplyId === message.id}
        renderItemMenu={renderItemMenu}
      />
      {message.replies.length > 0 && (
        <div className="ml-6 pl-2 border-l border-ink-700/60 space-y-1.5">
          {message.replies.map((r) => (
            <ChatRow
              key={r.id}
              message={r}
              onLike={onLike}
              onRepost={onRepost}
              onReply={onReply}
              isReplyTarget={false}
              isNested
              renderItemMenu={renderItemMenu}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function ChatRow({
  message,
  onLike,
  onRepost,
  onReply,
  isReplyTarget,
  isNested = false,
  renderItemMenu,
}: {
  message: ChatMessage;
  onLike: (id: string) => void;
  onRepost: (id: string) => void;
  onReply: (id: string) => void;
  isReplyTarget: boolean;
  isNested?: boolean;
  renderItemMenu?: (msg: ChatMessage) => React.ReactNode;
}) {
  const isYou = message.kind === "you";
  return (
    <article
      className={cn(
        "flex items-start gap-2 rounded-lg px-1.5 py-1",
        isReplyTarget && "bg-blue-500/8 ring-1 ring-blue-400/30"
      )}
    >
      {/* Avatars sized +50% over the original treatment (22 → 33,
          18 → 27) so the PFP carries weight in the row layout. */}
      <Avatar
        username={message.username}
        avatarUrl={message.avatarUrl}
        size={isNested ? 27 : 33}
      />
      <div className="flex-1 min-w-0 space-y-0.5">
        <div className="flex items-baseline gap-1.5 text-[11px]">
          <span className={cn("font-bold", isYou ? "text-blue-200" : "text-white")}>
            @{message.username}
          </span>
          <span className="text-ink-500 tabular-nums text-[10px]">
            {formatChatTime(message.createdAt)}
          </span>
        </div>
        {message.kind === "bet" ? (
          <p
            className={cn(
              "text-[11px] tabular-nums font-bold leading-snug",
              message.tone === "yes" ? "text-blue-300" : "text-orange-300"
            )}
          >
            {message.text}
          </p>
        ) : (
          <p className="text-[11px] text-white/90 leading-snug break-words">
            {renderWithMentions(message.text)}
          </p>
        )}
        {/* Engagement row — like / repost / reply, twitter-style.
            Counts hidden when zero so quiet messages don't get a
            wall of "0 0 0". Icon sizes bumped (11 → 13) and the
            base color lifted from ink-500 to ink-300 so the row
            reads as a clear engagement affordance without
            competing with the message body itself. */}
        <div className="flex items-center gap-3.5 pt-1">
          <EngagementButton
            icon={<Heart size={13} className={message.liked ? "fill-rose-400 text-rose-400" : ""} />}
            count={message.likes}
            active={message.liked}
            activeClass="text-rose-300"
            label={message.liked ? "Unlike" : "Like"}
            onClick={() => onLike(message.id)}
          />
          <EngagementButton
            icon={<Repeat2 size={14} className={message.reposted ? "text-emerald-300" : ""} />}
            count={message.reposts}
            active={message.reposted}
            activeClass="text-emerald-300"
            label={message.reposted ? "Undo repost" : "Repost"}
            onClick={() => onRepost(message.id)}
          />
          <EngagementButton
            icon={<MessageCircle size={13} />}
            count={message.replies.length}
            active={isReplyTarget}
            activeClass="text-blue-300"
            label="Reply"
            onClick={() => onReply(message.id)}
          />
        </div>
      </div>
      {/* Per-message ⋯ menu (Pin / Send via DM), supplied by the
          launchpad Live Chat. Renders on every message AND reply. */}
      {renderItemMenu?.(message)}
    </article>
  );
}

function EngagementButton({
  icon,
  count,
  active,
  activeClass,
  label,
  onClick,
}: {
  icon: React.ReactNode;
  count: number;
  active: boolean;
  activeClass: string;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={label}
      className={cn(
        "inline-flex items-center gap-1 text-[11px] tabular-nums transition hover:text-white",
        // Base color ink-300 (was ink-500) so the row reads as
        // a tappable engagement strip instead of muted afterthought.
        active ? activeClass : "text-ink-300"
      )}
    >
      {icon}
      {count > 0 && <span className="font-bold">{count}</span>}
    </button>
  );
}

/* ── Helpers ────────────────────────────────────────────────── */

function Avatar({
  username,
  avatarUrl,
  size,
}: {
  username: string;
  avatarUrl: string | null;
  size: number;
}) {
  // Square-rounded PFP. When the participant has no real avatar we
  // fall back to a deterministic stock face (seeded by @handle) so
  // chat participants read as real people instead of colored blocks —
  // with the viewer's demo switch on only. Off, a real person never
  // wears a stranger's photo: the letter tile (ui/Avatar's grammar).
  // No accent ring — the photo carries the identity on its own.
  const demo = useDemoMode();
  const src = avatarUrl ?? (demo ? pravatarFor(username, size * 2) : null);
  if (!src) {
    return (
      <span
        aria-hidden
        className="shrink-0 inline-flex items-center justify-center rounded-md bg-ink-700 font-bold text-white"
        style={{ width: size, height: size, fontSize: size * 0.4 }}
      >
        {username.slice(0, 1).toUpperCase()}
      </span>
    );
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt=""
      aria-hidden
      loading="lazy"
      decoding="async"
      className="shrink-0 rounded-md object-cover bg-ink-900"
      style={{ width: size, height: size }}
    />
  );
}

/** Deterministic stock-face URL (i.pravatar.cc photos 1–70) keyed
 *  off a seed string, so the same user always renders the same face
 *  across reloads AND between server render + client hydration. Used
 *  as the realistic fallback for mock chat / holder participants who
 *  have no uploaded avatar. */
export function pravatarFor(seed: string, size: number): string {
  let h = 0;
  for (let i = 0; i < seed.length; i++) {
    h = (h * 31 + seed.charCodeAt(i)) | 0;
  }
  const n = (Math.abs(h) % 70) + 1;
  return `https://i.pravatar.cc/${Math.round(size)}?img=${n}`;
}

/** Splits message text on @mentions and renders the mentions in
 *  the Sigma blue accent so they read as taggable handles. Pure
 *  visual highlight for this slice — clicking doesn't open a
 *  profile yet. */
function renderWithMentions(text: string): React.ReactNode[] {
  const out: React.ReactNode[] = [];
  const regex = /(@\w+)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let key = 0;
  while ((match = regex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      out.push(text.slice(lastIndex, match.index));
    }
    out.push(
      <span
        key={`m-${key++}`}
        className="text-blue-300 font-bold hover:underline cursor-pointer"
      >
        {match[1]}
      </span>
    );
    lastIndex = regex.lastIndex;
  }
  if (lastIndex < text.length) {
    out.push(text.slice(lastIndex));
  }
  return out;
}

/** Resolve a reply target that may be a NESTED reply's id (replies
 *  nest exactly one level): returns the top-level parent to attach a
 *  new reply under, plus the targeted message itself (drives the
 *  "Replying to @…" banner). Null when the id matches nothing. */
function resolveReplyTarget(
  messages: ChatMessage[],
  id: string
): { parent: ChatMessage; target: ChatMessage } | null {
  for (const m of messages) {
    if (m.id === id) return { parent: m, target: m };
    const nested = m.replies.find((r) => r.id === id);
    if (nested) return { parent: m, target: nested };
  }
  return null;
}

function walkAndToggle(
  m: ChatMessage,
  id: string,
  flagKey: "liked" | "reposted",
  countKey: "likes" | "reposts"
): ChatMessage {
  if (m.id === id) {
    const nextFlag = !m[flagKey];
    return {
      ...m,
      [flagKey]: nextFlag,
      [countKey]: nextFlag ? m[countKey] + 1 : Math.max(0, m[countKey] - 1),
    };
  }
  if (m.replies.length === 0) return m;
  return {
    ...m,
    replies: m.replies.map((r) => walkAndToggle(r, id, flagKey, countKey)),
  };
}

function formatChatTime(ts: number): string {
  const diff = Date.now() - ts;
  if (diff < 60_000) return "now";
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}h`;
  return `${Math.floor(diff / 86_400_000)}d`;
}

function formatUsdc(value: string): string {
  const n = Number(value);
  if (!Number.isFinite(n)) return "$0";
  if (n >= 1_000_000) return `$${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `$${(n / 1_000).toFixed(1)}K`;
  return `$${n.toFixed(0)}`;
}

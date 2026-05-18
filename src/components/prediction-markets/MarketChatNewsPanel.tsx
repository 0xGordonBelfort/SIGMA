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
import { Heart, MessageCircle, Repeat2, Send } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  resolveDisplayNumber,
  resolveHeartCount,
  type LivePredictionCardData,
} from "./LivePredictionCard";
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
                  "px-3 py-1 rounded-md text-[10px] uppercase font-extrabold tracking-wider transition",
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
        {mode === "chat" && (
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
        <LiveChatBody market={market} />
      ) : (
        <div className="flex-1 min-h-0 overflow-y-auto p-3">
          <PredictionNewsFeed category={market.category} />
        </div>
      )}
    </>
  );
}

/* ── Live chat body ─────────────────────────────────────────── */

function LiveChatBody({ market }: { market: LivePredictionCardData }) {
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
    const comments =
      CHAT_SEED_COMMENTS_BY_CATEGORY[market.category] ??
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
        likes: Math.floor(rand() * 8),
        reposts: Math.floor(rand() * 3),
        liked: false,
        reposted: false,
        replies: [],
      });
    });
    return out.sort((a, b) => a.createdAt - b.createdAt);
  }, [market.id, market.category, market.recentActivity]);

  const [messages, setMessages] = useState<ChatMessage[]>(initial);
  useEffect(() => {
    setMessages(initial);
  }, [initial]);

  const [draft, setDraft] = useState("");
  const [replyTarget, setReplyTarget] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  // Auto-scroll to bottom on new messages (matches the typical
  // chat UX — the latest message is always visible).
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [messages.length]);

  // Soft simulator — drops a fresh comment every ~9s so the chat
  // visibly moves during design review. Real socket lands later.
  useEffect(() => {
    const comments =
      CHAT_SEED_COMMENTS_BY_CATEGORY[market.category] ??
      CHAT_SEED_COMMENTS_BY_CATEGORY.GENERAL ??
      [];
    if (comments.length === 0) return;
    let i = 0;
    const id = setInterval(() => {
      setMessages((prev) => [
        ...prev,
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
      ]);
      i++;
    }, 9_000);
    return () => clearInterval(id);
  }, [market.id, market.category]);

  function send() {
    const t = draft.trim();
    if (!t) return;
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
      // Append as a nested reply under the targeted parent.
      setMessages((prev) =>
        prev.map((m) =>
          m.id === replyTarget
            ? { ...m, replies: [...m.replies, newMsg] }
            : m
        )
      );
      setReplyTarget(null);
    } else {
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

  const replyingTo = replyTarget
    ? messages.find((m) => m.id === replyTarget)?.username ?? null
    : null;

  return (
    <>
      <div
        ref={scrollRef}
        className="flex-1 min-h-0 overflow-y-auto px-3 py-2 space-y-3"
      >
        {messages.map((m) => (
          <ChatThread
            key={m.id}
            message={m}
            onLike={toggleLike}
            onRepost={toggleRepost}
            onReply={(id) => setReplyTarget(id)}
            activeReplyId={replyTarget}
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
            className="flex-1 bg-ink-950 border border-ink-700 rounded-lg px-3 py-2 text-[12px] text-white placeholder:text-ink-500 focus:outline-none focus:border-blue-400/55 transition-colors"
            aria-label="Compose a chat message"
          />
          <button
            type="submit"
            aria-label="Send message"
            disabled={!draft.trim()}
            className={cn(
              "h-9 w-9 rounded-lg inline-flex items-center justify-center transition border",
              draft.trim()
                ? "bg-blue-500/20 hover:bg-blue-500/30 border-blue-400/55 text-blue-200"
                : "bg-ink-900 border-ink-700 text-ink-500 cursor-not-allowed"
            )}
          >
            {/* Telegram-style paper-plane send arrow. The original
                Mail envelope read as "compose new email" — Send is
                the standard chat-input icon and reads as "submit
                this message." */}
            <Send size={14} className="-ml-0.5" />
          </button>
        </div>
      </form>
      {/* Footer chips — market identifier (left) + heart counter
          (right). Moved here from the pinned-card header in slice
          "decluttered top + bottom-grouped engagement" so the chat
          panel reads as one unit: the messages are FOR this
          market (#identifier) and this many people have hearted
          it. Visually anchors the chat to its market context. */}
      <div className="shrink-0 flex items-center justify-between gap-2 px-3 py-1.5 border-t border-ink-800 bg-ink-950/80">
        <span
          className="inline-flex items-center px-1.5 h-5 rounded bg-white/5 border border-white/10 text-[9px] font-mono tabular-nums text-ink-300"
          title="Market identifier"
        >
          #{resolveDisplayNumber(market.id, market.displayNumber)}
        </span>
        <span
          className="inline-flex items-center gap-1 px-1.5 h-5 rounded-full bg-rose-500/10 border border-rose-400/40 text-rose-300 tabular-nums"
          title={`${resolveHeartCount(market.id, market.heartCount).toLocaleString()} hearts on this market`}
          aria-label={`${resolveHeartCount(market.id, market.heartCount)} hearts`}
          style={{ textShadow: "0 0 4px rgba(244, 114, 182, 0.35)" }}
        >
          <Heart
            size={9}
            className="text-rose-400 shrink-0"
            fill="currentColor"
            strokeWidth={0}
          />
          <span className="text-[10px] font-extrabold leading-none">
            {formatChatHeartCount(
              resolveHeartCount(market.id, market.heartCount)
            )}
          </span>
        </span>
      </div>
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
}: {
  message: ChatMessage;
  onLike: (id: string) => void;
  onRepost: (id: string) => void;
  onReply: (id: string) => void;
  activeReplyId: string | null;
}) {
  return (
    <div className="space-y-1.5">
      <ChatRow
        message={message}
        onLike={onLike}
        onRepost={onRepost}
        onReply={onReply}
        isReplyTarget={activeReplyId === message.id}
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
}: {
  message: ChatMessage;
  onLike: (id: string) => void;
  onRepost: (id: string) => void;
  onReply: (id: string) => void;
  isReplyTarget: boolean;
  isNested?: boolean;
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
  // Square with rounded corners + crisp blue ring matching the
  // Polymarket-style chart palette (#60a5fa, the primary line
  // color). Ring is a box-shadow under the hood so it doesn't
  // affect layout dimensions; the avatar stays exactly `size`
  // × `size`.
  if (avatarUrl) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={avatarUrl}
        alt=""
        aria-hidden
        className="shrink-0 rounded-md object-cover bg-ink-900 ring-1 ring-blue-400/70"
        style={{ width: size, height: size }}
      />
    );
  }
  const initial = (username[0] ?? "?").toUpperCase();
  return (
    <span
      className="shrink-0 rounded-md bg-ink-700 inline-flex items-center justify-center font-bold text-ink-200 ring-1 ring-blue-400/70"
      style={{ width: size, height: size, fontSize: Math.max(8, size * 0.45) }}
    >
      {initial}
    </span>
  );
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

/** Compact heart-count formatter for the chat-panel footer chip.
 *  Same pattern as the engagement row's formatEngagementCount —
 *  keeps the chip narrow at high engagement levels. */
function formatChatHeartCount(n: number): string {
  if (!Number.isFinite(n)) return "0";
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 10_000) return `${Math.round(n / 1_000)}K`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(n);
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

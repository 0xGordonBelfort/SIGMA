"use client";

// Kick-style fast chat — extracted verbatim from ModalRightColumn so the
// live room and the per-token "Live Chat" tab render the IDENTICAL component
// (small square PFPs, colored @handles, fast-moving messages). Seeded per
// launch mint, so every token gets its own dedicated, deterministic room.
// The seeded room, its simulator and the stock faces are demo content: they
// follow the viewer's demo switch (useDemoMode); with it off the room starts
// empty and only lines sent here appear.
import { useDemoMode } from "@/components/beta/DemoModeContext";
import { tokenChatRoomKey, useRoomThread } from "@/lib/chat/useRoomThread";
import { flashItemToast } from "./standardItemActions";
import {
  lazy,
  memo,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { MessageCircle, PictureInPicture2, Quote, Repeat2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { pravatarFor } from "@/components/prediction-markets/MarketChatNewsPanel";
import { ItemActionsMenu } from "./ItemActionsMenu";
import { useShareDM } from "./useShareDM";
import { ReactStudioLauncher } from "@/components/post/ReactStudioLauncher";
import type { ReactionSourceClip } from "@/lib/clip-studio";
import { makeReactionSource } from "@/lib/reaction-sources";

// Lazy so the post composer isn't pulled into the chat's initial bundle — it
// only loads when a user picks "Quote post" on a message.
const CreatePostModal = lazy(() =>
  import("@/components/post/CreatePostModal").then((m) => ({
    default: m.CreatePostModal,
  }))
);

/** What the per-message ⋯ menu can do. */
type ChatMsgAction = "dm" | "repost" | "quote" | "react";

/* ── Kick-style fast chat ─────────────────────────────────────── */

/** Kick-style handle palette:
 *    • REGULAR users get a deterministic per-handle pick from a
 *      MUTED multi-color set — same idea Kick / Twitch use to
 *      let viewers tell speakers apart at a glance without any
 *      single handle dominating the eye. All colors live in the
 *      same lightness band (~70%) and the same low-saturation
 *      band so the stream stays calm; no neon, no hot.
 *    • SPECIAL users (host + team / co-hosts / verified) bypass
 *      the palette and render in Sigma green so the eye snaps
 *      to them in a fast scroll.
 *  The user's own messages ("you") render in pure white. */
const KICK_HANDLE_REGULAR_PALETTE = [
  "#a3b0c8", // cool gray-blue
  "#b8a99a", // warm sand
  "#9fb89e", // sage
  "#c5a3b3", // dusty rose
  "#a8b1d2", // muted lavender
  "#c8b495", // muted gold
  "#9eb3b8", // muted teal
  "#b59f8a", // warm taupe
] as const;
const KICK_HANDLE_SPECIAL = "#86efac"; // Sigma green
const KICK_HANDLE_YOU = "#ffffff"; // pure white

/** Usernames marked as "special" regardless of host. Includes the
 *  co-hosts + speakers from the voice roster so the Fast Chat
 *  highlights the same people the speaker grid highlights — one
 *  consistent visual signal across the modal. */
const KICK_SPECIAL_USERNAMES = new Set<string>([
  "alphavega",   // co-host
  "degenpriest", // co-host
  "chartwitch",  // speaker
  "mevmoth",     // speaker
  "lurkerlord",  // speaker
]);

const KICK_USERNAMES = [
  "nightshade",
  "stormrider",
  "calypsa",
  "voltage",
  "junipr",
  "rookwave",
  "marina_q",
  "ToastGato",
  "Reflecting-Gravity",
  "candleeater",
  "wagmiwizard",
  "alphagator",
  "scamspotter",
  "memeworm",
  "lurkerlord",
];

const KICK_MESSAGES = [
  "LFG",
  "send it",
  "this is the one",
  "buying the dip",
  "MC pumping",
  "+10% in 5 minutes wtf",
  "host is so right",
  "delete this",
  "scam",
  "early early early",
  "$500 in",
  "wen moon",
  "fud is loud, smart money quiet",
  "bonding curve almost full",
  "diamond hands only",
  "this server is cooking",
  "imagine selling",
  "love the alpha",
  "chart looks bullish af",
  "1m mc next",
  "🚀🚀🚀",
  "GM",
  "best room of the day",
  "let's gooo",
  "tipping the host",
  "calls are landing",
];

interface KickMessage {
  id: string;
  username: string;
  text: string;
  /** Pre-computed @handle color and PFP URL so the row renderer
   *  doesn't recompute (or allocate fresh URL strings) on every
   *  re-render. Set once at seed / simulator time. */
  color: string;
  /** null → the row draws its monogram tile (no stock face stands in for
   *  a person outside demo). */
  avatarUrl: string | null;
}

function hashUsername(u: string): number {
  let h = 0;
  for (let i = 0; i < u.length; i++) h = (h * 31 + u.charCodeAt(i)) | 0;
  return Math.abs(h);
}

/** Pick the @handle color for a Fast Chat message — Kick-style rule:
 *    • "you" → pure white
 *    • host OR member of `KICK_SPECIAL_USERNAMES` → Sigma green
 *    • everyone else → deterministic per-handle pick from the
 *      MUTED multi-color regular palette. Same hash maps the same
 *      handle to the same color every render, so a viewer can
 *      track a specific person across the stream — same UX
 *      affordance Kick / Twitch chat give. */
function colorForUsername(
  username: string,
  hostUsername: string
): string {
  if (username === "you") return KICK_HANDLE_YOU;
  if (
    username === hostUsername ||
    KICK_SPECIAL_USERNAMES.has(username)
  ) {
    return KICK_HANDLE_SPECIAL;
  }
  return KICK_HANDLE_REGULAR_PALETTE[
    hashUsername(username) % KICK_HANDLE_REGULAR_PALETTE.length
  ];
}

/** Resolve the small square PFP source for a Fast Chat row.
 *  Host gets their real face; with the viewer's demo switch on everyone
 *  else (including "you") gets a deterministic pravatar so the avatar is
 *  stable per handle across renders. Otherwise null → the monogram tile. */
function avatarForFastChat(
  username: string,
  hostUsername: string,
  hostAvatarUrl: string | null,
  demo: boolean
): string | null {
  if (username === hostUsername && hostAvatarUrl) return hostAvatarUrl;
  return demo ? pravatarFor(username, 28) : null;
}

/** Memo'd single Fast Chat row. The KickStyleChatBody's simulator
 *  re-renders the body every ~2.2s, and React reconciles by key —
 *  but without memo, every row still walks JSX assembly for no DOM
 *  change. Memoizing by `message` reference (which is stable for
 *  unchanged rows) keeps the per-tick render bound to just the new
 *  row + (if backlog is at the cap) the one being trimmed off the
 *  top. */
const KickStyleRow = memo(function KickStyleRow({
  message,
  onAction,
}: {
  message: KickMessage;
  /** Stable dispatcher for the per-message ⋯ menu — kept stable by the
   *  parent (via a ref) so memo'd rows don't re-render every simulator tick. */
  onAction: (type: ChatMsgAction, m: KickMessage) => void;
}) {
  return (
    <div className="group flex items-start gap-1.5 text-[12px] leading-tight break-words">
      {/* Rumble-style mini PFP — 14px rounded-square right before
          the @handle. Small enough to keep the chat fast and
          dense, large enough to give the line a visual anchor.
          `loading="lazy"` + explicit width/height keep the
          browser from blocking on all pravatar.cc fetches at once
          and pin layout before image load. */}
      {message.avatarUrl ? (
        /* eslint-disable-next-line @next/next/no-img-element */
        <img
          src={message.avatarUrl}
          alt=""
          aria-hidden
          loading="lazy"
          decoding="async"
          width={14}
          height={14}
          className="h-3.5 w-3.5 rounded-sm shrink-0 bg-ink-800 object-cover mt-px"
        />
      ) : (
        <span
          aria-hidden
          className="h-3.5 w-3.5 rounded-sm shrink-0 bg-ink-800 mt-px grid place-items-center text-[8px] font-extrabold uppercase text-ink-300"
        >
          {message.username.charAt(0)}
        </span>
      )}
      <span className="min-w-0 flex-1">
        <span
          className="font-extrabold"
          style={{ color: message.color }}
        >
          @{message.username}
        </span>
        <span className="text-ink-200">: {message.text}</span>
      </span>
      {/* Per-message ⋯ menu — horizontal dots at the row's end. DM the
          sender, repost the message to the timeline, or quote-post it to
          the For You feed. Subtle by default, brightens on row hover. */}
      <ItemActionsMenu
        label={`@${message.username}`}
        actions={[
          {
            label: `Direct message @${message.username}`,
            icon: MessageCircle,
            onClick: () => onAction("dm", message),
          },
          {
            label: "Repost to timeline",
            icon: Repeat2,
            onClick: () => onAction("repost", message),
          },
          {
            label: "Quote post to For You",
            icon: Quote,
            onClick: () => onAction("quote", message),
          },
          {
            label: "React",
            icon: PictureInPicture2,
            onClick: () => onAction("react", message),
          },
        ]}
      />
    </div>
  );
});

export function KickStyleChatBody({
  launchMint,
  hostUsername,
  hostAvatarUrl,
}: {
  launchMint: string;
  /** The room's host — their @handle renders in Sigma green so
   *  the eye picks them out of the fast stream. */
  hostUsername: string;
  /** The host's real avatar — surfaces in the small Rumble-style
   *  PFP next to their @handle when they speak. Falls back to
   *  the launch image when mockHost has no avatar. */
  hostAvatarUrl: string | null;
}) {
  // Tightened tunables vs. the original recipe:
  //   • Initial seed 40 → 20 — half the rows on first paint, so
  //     voice mode mounts faster.
  //   • Simulator 1.4s → 2.2s — still feels alive, but throttles
  //     re-renders + new DOM rows.
  //   • Backlog cap 120 → 80 — tighter ceiling so the DOM never
  //     balloons over a long session.
  // Per-message `color` + `avatarUrl` are pre-computed at seed /
  // simulator time so the row render is pure JSX assembly with no
  // string allocation or hash work.
  const SEED_COUNT = 20;
  const SIMULATOR_MS = 2200;
  const BACKLOG_CAP = 80;
  const demo = useDemoMode();

  // Deterministic seed for the initial backlog so the chat doesn't
  // start empty when the user flips into Fast Chat — gives an
  // illusion of "I just walked into a busy room."
  const initial = useMemo<KickMessage[]>(() => {
    let seed = 0;
    for (let i = 0; i < launchMint.length; i++) {
      seed = (seed * 31 + launchMint.charCodeAt(i)) >>> 0;
    }
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 0x100000000;
    };
    // Pool includes the room host so they appear in the Fast Chat
    // stream alongside everyone else — picked up by the green
    // treatment via colorForUsername.
    // The seeded stream puts words in the REAL creator's mouth (the pool
    // literally includes hostUsername, and KICK_MESSAGES contains "scam",
    // "+10% in 5 minutes wtf"). That is a demo-only affordance: with the
    // viewer's demo switch off the room starts empty and only real messages
    // appear.
    if (!demo) return [];
    const pool = [hostUsername, ...KICK_USERNAMES];
    const out: KickMessage[] = [];
    for (let i = 0; i < SEED_COUNT; i++) {
      const username = pool[Math.floor(rand() * pool.length)];
      out.push({
        id: `seed-${launchMint}-${i}`,
        username,
        text: KICK_MESSAGES[Math.floor(rand() * KICK_MESSAGES.length)],
        color: colorForUsername(username, hostUsername),
        avatarUrl: avatarForFastChat(username, hostUsername, hostAvatarUrl, demo),
      });
    }
    return out;
  }, [launchMint, hostUsername, hostAvatarUrl, demo]);
  const [messages, setMessages] = useState<KickMessage[]>(initial);
  useEffect(() => {
    setMessages(initial);
  }, [initial]);

  // Throttled simulator — appends a new row every ~2.2s. Includes
  // the host in the rotation so the room's voice surfaces
  // periodically. Per-message color + avatar are pre-computed so
  // the row render stays a pure JSX assembly.
  useEffect(() => {
    // Same reason as the seed above: this interval invents messages under
    // real usernames (the host included). The viewer's demo switch only.
    if (!demo) return;
    const pool = [hostUsername, ...KICK_USERNAMES];
    const mintHash = hashUsername(launchMint);
    let i = 0;
    const id = window.setInterval(() => {
      setMessages((prev) => {
        const username = pool[(i + mintHash) % pool.length];
        const next: KickMessage = {
          id: `sim-${launchMint}-${Date.now()}-${i}`,
          username,
          text: KICK_MESSAGES[(i * 7) % KICK_MESSAGES.length],
          color: colorForUsername(username, hostUsername),
          avatarUrl: avatarForFastChat(username, hostUsername, hostAvatarUrl, demo),
        };
        i++;
        // Cap the backlog so the DOM doesn't grow unbounded over
        // long sessions — drop the oldest off the top.
        const trimmed =
          prev.length >= BACKLOG_CAP ? prev.slice(-BACKLOG_CAP + 1) : prev;
        return [...trimmed, next];
      });
    }, SIMULATOR_MS);
    return () => window.clearInterval(id);
  }, [launchMint, hostUsername, hostAvatarUrl, demo]);

  // ── The real room (D10, founder 2026-12-11) ─────────────────────────
  // The composer appended "you" to local state and nothing else
  // (sweep-dead-clicks-06). With the viewer's demo switch off this is now
  // the token's REAL chat — the same room the dock ticket and /c/[mint] use
  // (tokenChatRoomKey), shared with this modal's Live Chat view — and a send
  // is a real post; a refusal (join first, gated, chat off) says so.
  const serverMode = !demo;
  const thread = useRoomThread(serverMode ? tokenChatRoomKey(launchMint) : null);
  useEffect(() => {
    if (!serverMode) return;
    setMessages(
      thread.rows.slice(-BACKLOG_CAP).map((r) => ({
        id: r.id,
        username: r.sender.handle,
        text: r.body,
        color: colorForUsername(r.sender.handle, hostUsername),
        avatarUrl:
          r.sender.avatarUrl ??
          avatarForFastChat(r.sender.handle, hostUsername, hostAvatarUrl, demo),
      }))
    );
  }, [serverMode, thread.rows, hostUsername, hostAvatarUrl, demo, BACKLOG_CAP]);

  const scrollRef = useRef<HTMLDivElement | null>(null);
  // Auto-scroll to bottom on every new message (Kick / Twitch UX —
  // always pinned to the latest unless the user has scrolled up).
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [messages.length]);

  // ── Draft input ──
  // Self-managed draft + send so the Fast Chat surface is a real
  // chat (not a one-way readout). Sent messages append to the
  // local backlog under the "you" handle so the user sees their
  // own line appear instantly. Wire to the real socket when the
  // chat backend lands.
  const [draft, setDraft] = useState("");
  // Pre-compute "you"'s avatar + color once — used on every send.
  const youAvatar = useMemo(
    () => avatarForFastChat("you", hostUsername, hostAvatarUrl, demo),
    [hostUsername, hostAvatarUrl, demo]
  );
  const youColor = useMemo(
    () => colorForUsername("you", hostUsername),
    [hostUsername]
  );
  function send() {
    const t = draft.trim();
    if (!t) return;
    if (serverMode) {
      if (thread.sending) return;
      if (thread.status === "blocked" && thread.blocked) {
        flashItemToast(thread.blocked);
        return;
      }
      void thread.send(t).then((r) => {
        if (r.ok) setDraft("");
        else flashItemToast(r.message);
      });
      return;
    }
    setMessages((prev) => [
      ...prev,
      {
        id: `you-${Date.now()}`,
        username: "you",
        text: t,
        color: youColor,
        avatarUrl: youAvatar,
      },
    ]);
    setDraft("");
  }

  // ── Per-message ⋯ menu actions ──
  // DM the sender (pre-targeted), repost the message to the timeline,
  // quote-post it to the For You feed, or react to it in the Clip Studio —
  // reusing the same DM share modal + post composer + reaction launcher the
  // rest of the launchpad uses.
  const { shareViaDM, dmModal } = useShareDM();
  const [quoteMsg, setQuoteMsg] = useState<KickMessage | null>(null);
  const [reactSource, setReactSource] = useState<ReactionSourceClip | null>(
    null
  );

  // Hold the live handlers in a ref so the dispatcher handed to the (memo'd)
  // rows stays referentially stable — rows then never re-render on a
  // simulator tick just because a handler closure changed identity.
  const runActionRef = useRef<(type: ChatMsgAction, m: KickMessage) => void>(
    () => {}
  );
  runActionRef.current = (type, m) => {
    if (type === "dm") {
      shareViaDM({
        recipient: {
          id: m.username,
          username: m.username,
          displayName: null,
          avatarUrl: m.avatarUrl,
        },
        title: `@${m.username}`,
        subtitle: "from Live Chat",
        avatarUrl: m.avatarUrl ?? undefined,
        message: `Saw your message in chat: "${m.text}"`,
      });
    } else if (type === "repost") {
      // Best-effort repost — rebroadcast the message to the user's timeline.
      fetch("/api/posts", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ body: `@${m.username}: ${m.text}`, media: [] }),
      }).catch(() => {
        /* best-effort — surfaces on the timeline on next load */
      });
    } else if (type === "react") {
      // Chat message → reaction source: the line renders as a quote card
      // under the camera (no media on a fast-chat message).
      setReactSource(
        makeReactionSource({
          id: `chat-react-${m.id}`,
          title: `@${m.username} in Live Chat`,
          postText: m.text,
          author: { username: m.username, avatarUrl: m.avatarUrl },
        })
      );
    } else {
      setQuoteMsg(m);
    }
  };
  const onAction = useCallback(
    (type: ChatMsgAction, m: KickMessage) => runActionRef.current(type, m),
    []
  );

  return (
    // Two-row layout: scrollable message list (flex-1) on top,
    // pinned composer (shrink-0) at the bottom. Matches the shape
    // of LiveChatBody so the engagement footer at the column wrapper
    // sits flush below either chat style.
    <div className="flex-1 min-h-0 flex flex-col">
      <div
        ref={scrollRef}
        className="flex-1 min-h-0 overflow-y-auto px-3 py-2 space-y-1 font-sans"
        style={{ scrollbarWidth: "thin" }}
      >
        {messages.length === 0 && (
          <p className="py-6 text-center text-[12px] text-ink-500">
            No messages yet.
          </p>
        )}
        {messages.map((m) => (
          <KickStyleRow key={m.id} message={m} onAction={onAction} />
        ))}
      </div>

      {/* Composer — sticky to the bottom of the chat body. Same
          input recipe LiveChatBody uses (rounded pill input +
          green-pill Send button) so the two chat styles share a
          composer language. Enter sends; the button is also a
          plain click target. */}
      <div className="shrink-0 px-3 pb-2 pt-2 border-t border-ink-800/60">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            send();
          }}
          // Cap the composer width so it doesn't stretch the full width of a
          // wide panel (the token-view Live Chat tab / expand modal). In the
          // narrow live-room rail this max-w never binds, so it's unchanged.
          className="flex w-full max-w-[520px] items-center gap-2"
        >
          <input
            type="text"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="Send a message…"
            aria-label="Send a fast-chat message"
            className="flex-1 min-w-0 h-8 px-3 rounded-full bg-ink-950 border border-ink-700 text-[12px] text-white placeholder:text-ink-400 focus:outline-none focus:border-green-400/70 transition"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
          />
          <button
            type="submit"
            disabled={!draft.trim()}
            aria-label="Send"
            className={cn(
              "shrink-0 h-8 px-3 rounded-full text-[11px] font-extrabold uppercase tracking-wider transition",
              draft.trim()
                ? "bg-green-500 text-black hover:bg-green-400"
                : "bg-ink-800 text-ink-500 cursor-not-allowed"
            )}
            style={
              draft.trim()
                ? { boxShadow: "0 8px 22px -10px rgba(74,222,128,0.65)" }
                : undefined
            }
          >
            Send
          </button>
        </form>
      </div>

      {/* "Direct message" share modal (pre-targeted to the sender). */}
      {dmModal}

      {/* "Quote post" composer — opens the post composer prefilled with the
          quoted message so the user can add their take + post to For You. */}
      {quoteMsg &&
        createPortal(
          <div className="fixed inset-0 z-[220]">
            <Suspense fallback={null}>
              <CreatePostModal
                open
                initialDraft={{
                  id: `chat-quote-${quoteMsg.id}`,
                  body: `@${quoteMsg.username}: "${quoteMsg.text}"\n\n`,
                }}
                onClose={() => setQuoteMsg(null)}
              />
            </Suspense>
          </div>,
          document.body
        )}

      {/* Clip Studio in reaction mode — camera over the quoted chat line.
          Portals itself to <body>, lazy until the first open. */}
      <ReactStudioLauncher
        source={reactSource}
        onClose={() => setReactSource(null)}
      />
    </div>
  );
}

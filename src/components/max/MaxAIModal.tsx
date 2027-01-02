"use client";

// Max AI — the conversation surface, and the modal that hosts it.
//
// ── Item 14: complete redesign of the window and the experience ───
//
// WHAT WAS HERE BEFORE (and why it's gone):
//
//   • The green particle "face" AS A LAYOUT. A 220px <MaxOrb /> sat
//     absolutely positioned at 38% of the modal height and the whole
//     layout was arranged AROUND it. That arrangement is gone, and so
//     is the orb from <MaxAvatar />, <MaxCoHostTile /> and
//     <MaxCoPilotDrawer />.
//
//     FOUNDER REVISION (post-approval): the empty state's hero is the
//     designed <MaxOrb /> again — the SAME orb <MaxShellOrb /> floats
//     in the shell (AppShell), the one that toggles the Docking
//     Station. What was rejected was the face-as-centrepiece, not the
//     orb itself, and reusing the shell's mark keeps Max reading as
//     one identity whether he is an orb in the corner or a window in
//     the dock. It renders at the hero's existing 60px slot, so
//     nothing around it moved.
//
//   • The 5.5-second "awakening" cinematic. A three-state machine
//     ('idle' → 'powering' → 'done') gated EVERY open: the orb ramped
//     for 3s, a synthesized power-up sound played, a greeting line
//     faded in at 3s, the chrome faded in at 4.3s, and an ElevenLabs
//     utterance spoke "Hey, I'm Max. Your co-pilot." at 4.5s. The
//     composer was not focusable until the whole thing finished — so
//     every single open cost the user five and a half seconds and an
//     unsolicited noise before they could type. A companion you open
//     twenty times a day cannot have a title sequence. Removed.
//
//   • ~20 console.log statements (a module-load banner, per-effect
//     traces, timer-id dumps) left over from debugging that sequence.
//     All removed — see the DEFECT note below for what they were
//     actually reporting.
//
// THE REPORTED DEFECT — diagnosed, and it was the log lying:
//
//   The console repeatedly showed:
//     '[Max awakening] EXITING — phase is "idle", not "powering". No
//      greeting will be scheduled. … likely a state-init or
//      wasOpenRef issue.'
//
//   Verified on :3050: the greeting scheduled and spoke correctly on
//   a fresh open ('effect run {phase:"powering", awakeningKey:1}' →
//   'scheduling 4500ms timeout' → 'TIMEOUT FIRED' → 'onStart fired'
//   → 'onEnd fired'). The EXITING line was the awakening effect's
//   NORMAL re-run on a dependency change — it fired (a) on every
//   mount while the modal was closed, since LeftSidebar mounts this
//   component permanently with open=false, (b) 5.5s after each open
//   when phase flipped to 'done', and (c) on close. Three benign
//   paths, all printing a message that asserted a bug and named a
//   cause. Nothing was broken; the diagnostic was.
//
//   One real latent bug did exist in that machine: `wasOpenRef` was
//   seeded `useRef(open)` instead of `false`, so a call site that
//   MOUNTED this component already-open (MobileNavDrawer's pattern
//   would hit this if it ever switched to conditional mounting)
//   never bumped `awakeningKey` and the orb wouldn't re-key. Moot
//   now — the phase machine, the ref and the key are all deleted.
//   `open` is now a plain boolean that shows or hides a panel.
//
// HONESTY:
//   Max talks to a real LLM (POST /api/max/chat → Anthropic, with
//   admin-curated lore). It is NOT wired into live market data. The
//   empty state says so in as many words instead of advertising
//   "what's live right now" / "which presales are heating up", which
//   is what the old suggestion cards promised. No canned market
//   commentary is generated anywhere in this file.
//
// STRUCTURE:
//   <MaxConsole />  — the whole conversation surface (header, thread,
//                     composer). Host-agnostic; fills its parent.
//   <MaxAIModal />  — centered overlay at the platform dock width
//                     (520px) that hosts a MaxConsole. Used wherever
//                     there is no Docking Station column to populate.
//   MaxDockView.tsx — the dock takeover, hosts the same MaxConsole.

import { PRESALES_SURFACED } from "@/lib/launchpad/presaleSurface";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Check,
  Compass,
  Copy,
  Radio,
  Rocket,
  Send,
  Trophy,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { MaxAvatar } from "./MaxAvatar";
import { MaxOrb } from "./MaxOrb";
import { MAX_HEADER_SUBTITLE } from "./personality";
import { cancelSpeech, isVoiceAvailable, speakText } from "./maxVoice";
import { useDemoMode } from "@/components/beta/DemoModeContext";
import { demoMaxThread } from "@/lib/max/demoThread";

interface ChatMessage {
  id: string;
  /** "max" — Max AI replies (left, with avatar).
   *  "user" — viewer messages (right, no avatar). */
  role: "max" | "user";
  body: string;
  /** Unix ms — when the message was sent/received. Used for
   *  hover-revealed timestamps in the bubble UI. */
  ts: number;
}

/** Starter prompts for the empty state.
 *
 *  Deliberately scoped to things Max CAN answer: how the platform
 *  works. The previous set ("Show me which spaces are live and worth
 *  dropping into", "Which presales are heating up right now?", "Show
 *  me my points standing") advertised live platform data Max has no
 *  feed for — every one of those taps produced either a hedge or a
 *  guess. Offering them next to a chat box is the same failure mode
 *  as canned market commentary next to a Buy button: the UI makes a
 *  promise the backend can't keep.
 *
 *  Declared here rather than in personality.ts because MAX_SUGGESTIONS
 *  there is shared with other surfaces this change doesn't own. */
const STARTERS: ReadonlyArray<{
  icon: typeof Radio;
  label: string;
  prompt: string;
}> = [
  {
    icon: Radio,
    label: "Super Chats",
    prompt: "How do Super Chats work in a live space?",
  },
  ...(PRESALES_SURFACED
    ? [
        {
          icon: Rocket,
          label: "Presales",
          prompt: "What is a presale on Sigma, and how is it different from a fair launch?",
        },
      ]
    : []),
  {
    icon: Trophy,
    label: "Points",
    prompt: "How do points work, and what is the airdrop snapshot?",
  },
  {
    icon: Compass,
    label: "The basics",
    prompt: "Give me the quick tour — what are the main surfaces in Sigma?",
  },
];

/* ═══ The conversation surface ══════════════════════════════════════
 * Everything Max-as-chat: header, thread, composer. Fills its parent
 * (`h-full`), so the modal and the dock column host the identical
 * component at the identical 520px width and nothing has to be
 * re-laid-out per host.
 *
 * State lives here, which means each host owns its own thread. That
 * is deliberate for now: the dock view and the modal are never both
 * on screen (the nav picks one), and hoisting the thread to a shared
 * store is a bigger change than this item asked for. */
export function MaxConsole({
  onClose,
  closeLabel = "Close",
  /** Rendered in the header's tracker line under the wordmark. */
  subtitle = MAX_HEADER_SUBTITLE,
  /** Autofocus the composer on mount. On in the modal (the user
   *  deliberately opened a conversation); off in the dock, where
   *  stealing focus would yank the page's scroll position. */
  autoFocus = false,
}: {
  onClose?: () => void;
  closeLabel?: string;
  subtitle?: string;
  autoFocus?: boolean;
}) {
  // The viewer's demo switch seeds a short, REAL exchange (see
  // lib/max/demoThread.ts — every reply in it is the router's own output for
  // that question, built from the canonical leaderboard cohort and the
  // Terminal's board, so no figure here can drift from the surface it came
  // from). Lazy initializer: the offsets are computed once per mount, not on
  // every render.
  //
  // demoMaxThread(false) returns [], so with the switch OFF the console
  // starts at [] and shows the empty state exactly as it does today. "New
  // chat" clears to [] either way, which is how a demo gets back to the
  // starter cards.
  const demo = useDemoMode();
  const [messages, setMessages] = useState<ChatMessage[]>(() => demoMaxThread(demo));
  const [draft, setDraft] = useState("");
  const [thinking, setThinking] = useState(false);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  // Voice mode — when on, every new Max reply is spoken and the
  // header avatar pulses while the synthesizer talks. Off by default.
  const [voiceMode, setVoiceMode] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [lastSpokenId, setLastSpokenId] = useState<string | null>(null);
  // Whether speech synthesis is available at all. Read on mount; the
  // toggle is hidden rather than shown-and-dead when it isn't.
  const [voiceSupported, setVoiceSupported] = useState(false);
  useEffect(() => {
    setVoiceSupported(isVoiceAvailable());
  }, []);

  useEffect(() => {
    if (!autoFocus) return;
    const r = requestAnimationFrame(() => textareaRef.current?.focus());
    return () => cancelAnimationFrame(r);
  }, [autoFocus]);

  // Auto-scroll to the bottom on new messages. useLayoutEffect so the
  // scroll lands before paint and the new bubble never flashes above
  // the fold.
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [messages, thinking]);

  // Speak each new Max reply while voice mode is on.
  useEffect(() => {
    if (!voiceMode) return;
    let newest: ChatMessage | null = null;
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i].role === "max") {
        newest = messages[i];
        break;
      }
    }
    if (!newest) return;
    if (newest.id === lastSpokenId) return;
    setLastSpokenId(newest.id);
    speakText(newest.body, {
      onStart: () => setSpeaking(true),
      onEnd: () => setSpeaking(false),
      onError: () => setSpeaking(false),
    });
  }, [voiceMode, messages, lastSpokenId]);

  // Never let an utterance outlive the surface.
  useEffect(
    () => () => {
      cancelSpeech();
    },
    []
  );

  async function sendMessage(text: string) {
    const trimmed = text.trim();
    if (!trimmed || thinking) return;
    const userMsg: ChatMessage = {
      id: `u-${Date.now()}`,
      role: "user",
      body: trimmed,
      ts: Date.now(),
    };
    // Snapshot the history BEFORE appending — the API expects history
    // to exclude the message it's responding to.
    const history = messages.map((m) => ({ role: m.role, body: m.body }));
    setMessages((prev) => [...prev, userMsg]);
    setDraft("");
    setThinking(true);
    if (textareaRef.current) textareaRef.current.style.height = "auto";

    try {
      const res = await fetch("/api/max/chat", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ message: trimmed, history }),
      });
      if (!res.ok) {
        // The API returns `{ error, message? }` on 4xx/5xx. Prefer the
        // in-voice `message` (the 429 carries a real breather line);
        // never surface the raw `error` CODE to a chat bubble.
        let humanMessage: string | null = null;
        try {
          const j = (await res.json()) as { error?: string; message?: string };
          if (typeof j?.message === "string" && j.message.trim()) {
            humanMessage = j.message;
          }
        } catch {
          /* swallow — handled by the fallback below */
        }
        const fallback =
          res.status === 429
            ? "I need a breather — try again in a moment."
            : "Something tripped on my end. Give it another try in a sec.";
        setMessages((prev) => [
          ...prev,
          {
            id: `m-err-${Date.now()}`,
            role: "max",
            body: humanMessage ?? fallback,
            ts: Date.now(),
          },
        ]);
        return;
      }
      const data = (await res.json()) as { reply?: string };
      // No invented content on a malformed success body — say plainly
      // that nothing came back rather than filling the bubble with a
      // canned line the user would read as Max's answer.
      const reply =
        typeof data?.reply === "string" && data.reply.trim()
          ? data.reply
          : "I didn't get anything back that time. Try asking again.";
      setMessages((prev) => [
        ...prev,
        { id: `m-${Date.now()}`, role: "max", body: reply, ts: Date.now() },
      ]);
    } catch {
      setMessages((prev) => [
        ...prev,
        {
          id: `m-net-${Date.now()}`,
          role: "max",
          body: "Couldn't reach my brain just now — looks like the network blinked. Try again in a moment.",
          ts: Date.now(),
        },
      ]);
    } finally {
      setThinking(false);
    }
  }

  /** Clear the thread. Replaces the old "Reboot Max" control, which
   *  cleared the chat AND re-fired the 5.5s cinematic. */
  function newChat() {
    cancelSpeech();
    setSpeaking(false);
    setLastSpokenId(null);
    setMessages([]);
    setDraft("");
    setThinking(false);
    requestAnimationFrame(() => textareaRef.current?.focus());
  }

  function toggleVoiceMode() {
    if (voiceMode) {
      cancelSpeech();
      setSpeaking(false);
      setVoiceMode(false);
      return;
    }
    // Prime with the newest existing reply so switching voice on
    // doesn't retroactively read the backscroll aloud.
    let newestId: string | null = null;
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i].role === "max") {
        newestId = messages[i].id;
        break;
      }
    }
    setLastSpokenId(newestId);
    setVoiceMode(true);
  }

  const empty = messages.length === 0 && !thinking;

  return (
    <div className="flex h-full min-h-0 flex-col bg-ink-950">
      {/* ── HEADER ──────────────────────────────────────────────── */}
      <div className="flex shrink-0 items-center gap-2.5 border-b border-white/10 px-3 py-2.5">
        <MaxAvatar size={34} glow live talking={speaking} />
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline gap-1.5 text-[14px] font-extrabold tracking-tight text-white">
            <span>Maxx</span>
            <span
              className="text-green-400"
              style={{ textShadow: "0 0 6px rgba(74, 222, 128, 0.55)" }}
            >
              AI
            </span>
          </div>
          <div className="truncate font-mono text-[9.5px] font-bold uppercase tracking-[0.18em] text-ink-400">
            {subtitle}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {voiceSupported && (
            <HeaderButton
              onClick={toggleVoiceMode}
              label={voiceMode ? "Mute voice" : "Read replies aloud"}
              pressed={voiceMode}
            >
              {voiceMode ? <Volume2 size={13} /> : <VolumeX size={13} />}
            </HeaderButton>
          )}
          {!empty && (
            <HeaderButton onClick={newChat} label="New chat">
              <span className="text-[11px] font-bold leading-none">New</span>
            </HeaderButton>
          )}
          {onClose && (
            <HeaderButton onClick={onClose} label={closeLabel}>
              <X size={13} />
            </HeaderButton>
          )}
        </div>
      </div>

      {/* ── THREAD ──────────────────────────────────────────────── */}
      <div
        ref={scrollRef}
        className="min-h-0 flex-1 overflow-y-auto px-3"
        style={{ scrollBehavior: "smooth" }}
      >
        {empty ? (
          <EmptyState onPick={sendMessage} demo={demo} />
        ) : (
          <div className="space-y-3 py-3">
            {messages.map((msg) =>
              msg.role === "max" ? (
                <MaxBubble key={msg.id} body={msg.body} ts={msg.ts} />
              ) : (
                <UserBubble key={msg.id} body={msg.body} ts={msg.ts} />
              )
            )}
            {thinking && <MaxThinking />}
          </div>
        )}
      </div>

      {/* ── COMPOSER ────────────────────────────────────────────── */}
      <Composer
        ref={textareaRef}
        value={draft}
        onChange={setDraft}
        onSend={sendMessage}
        disabled={thinking}
      />
    </div>
  );
}

/* ═══ The modal host ════════════════════════════════════════════════
 * Where there is no Docking Station column to populate — narrow
 * viewports, non-dock routes, the mobile nav drawer — clicking Max
 * still opens a window. Centered, at the platform's 520px dock width
 * so the modal and the dock view are the SAME surface at the SAME
 * measure rather than two designs that drift. */
export function MaxAIModal({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  // Esc to close + body scroll lock while open.
  useEffect(() => {
    if (!open) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [open, onClose]);

  if (!open) return null;
  if (typeof document === "undefined") return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[200] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Maxx AI"
    >
      <button
        type="button"
        aria-label="Close Maxx AI"
        onClick={onClose}
        className="absolute inset-0 cursor-default bg-black/55"
      />
      <div
        className="relative flex w-full flex-col overflow-hidden rounded-2xl border border-ink-700 bg-ink-950 animate-max-message-in"
        style={{
          maxWidth: 520,
          height: "min(820px, 88vh)",
          boxShadow:
            "0 24px 60px rgba(0, 0, 0, 0.7), 0 0 0 1px rgba(74, 222, 128, 0.16)",
        }}
      >
        <MaxConsole onClose={onClose} autoFocus />
      </div>
    </div>,
    document.body
  );
}

/* ─── Header icon button ─────────────────────────────────────────── */
function HeaderButton({
  onClick,
  label,
  pressed,
  children,
}: {
  onClick: () => void;
  label: string;
  pressed?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      aria-pressed={pressed}
      title={label}
      className={
        "inline-flex h-7 min-w-[28px] shrink-0 items-center justify-center rounded-lg border px-1.5 transition active:scale-95 " +
        (pressed
          ? "border-green-400/70 bg-green-500/15 text-green-300 hover:bg-green-500/25"
          : "border-white/10 bg-ink-900 text-ink-300 hover:border-white/20 hover:text-white")
      }
    >
      {children}
    </button>
  );
}

/* ─── Empty state ─────────────────────────────────────────────────
 * The honest one. Max is a real LLM with the platform's curated lore
 * in its system prompt — it can explain how anything here works. It
 * has no market feed, no live-space roster and no read of the
 * viewer's own balances, so the panel says that out loud instead of
 * letting a chat cursor imply otherwise. Starter prompts stay inside
 * the same boundary. */
function EmptyState({
  onPick,
  demo,
}: {
  onPick: (prompt: string) => void;
  /** The viewer's demo switch — the same value the router's fallback
   *  follows on /api/max/chat. */
  demo: boolean;
}) {
  return (
    <div className="flex min-h-full flex-col justify-center py-6">
      {/* The shell orb, at the hero's existing 60px slot. Same component
          <MaxShellOrb /> floats top-right in AppShell, so the mark that
          toggles the dock and the mark that greets you inside it are
          literally the same thing. `breathing` matches the shell's
          steady state; `glow` is the hero treatment the 60px slot had. */}
      <MaxOrb size={60} glow breathing className="mx-auto" />

      <h2 className="mt-4 text-center text-[19px] font-extrabold leading-tight tracking-tight text-white">
        Ask me how Sigma works.
      </h2>
      <p className="mx-auto mt-1.5 max-w-[300px] text-center text-[12.5px] leading-snug text-ink-400">
        Mechanics, surfaces, rules — anything about the platform itself.
      </p>

      {/* The boundary, stated plainly.
          Two versions, and the difference is a real difference in what Max
          can do — not decoration. The router's live/trending/leaderboard
          matchers read lib/max/platform-data, which under the viewer's demo
          switch falls back to the SAME fixtures the Live rail and the
          Terminal render (see lib/max/demoPlatformData). So with the switch
          on Max genuinely can list rooms, tickers and standings, and claiming
          otherwise would contradict the thread he just answered. With it OFF
          this renders the original copy, word for word. What neither version
          claims: reading your balances, or moving money. */}
      <div className="mx-auto mt-4 w-full max-w-[380px] rounded-xl border border-white/10 bg-ink-900 px-3 py-2.5">
        <div className="font-mono text-[9px] font-bold uppercase tracking-[0.18em] text-ink-500">
          What I don&apos;t have
        </div>
        {demo ? (
          <p className="mt-1 text-[11.5px] leading-snug text-ink-300">
            I can read the boards — who&apos;s live, what&apos;s trending,
            where the points stand. I can&apos;t read your wallet or your
            positions, and I can&apos;t place a trade for you — so I
            won&apos;t pretend to. Those live in the Terminal and your
            Portfolio.
          </p>
        ) : (
          <p className="mt-1 text-[11.5px] leading-snug text-ink-300">
            I&apos;m not wired into live data yet. I can&apos;t quote a price or
            a market cap, tell you who&apos;s live right now, or read your
            balances — so I won&apos;t pretend to. Those live in the Terminal
            and your Portfolio.
          </p>
        )}
      </div>

      <div className="mx-auto mt-4 grid w-full max-w-[380px] grid-cols-2 gap-2">
        {STARTERS.map((s, i) => {
          const Icon = s.icon;
          return (
            <button
              key={s.label}
              type="button"
              onClick={() => onPick(s.prompt)}
              className="group animate-max-card-in rounded-xl border border-white/10 bg-ink-900 px-2.5 py-2.5 text-left transition hover:border-green-400/50 hover:bg-ink-900/60"
              style={{ animationDelay: `${60 + i * 60}ms` }}
            >
              <span
                className="inline-flex h-6 w-6 items-center justify-center rounded-md border border-green-400/45 bg-green-500/10 text-green-300 transition group-hover:bg-green-500/20"
                aria-hidden
              >
                <Icon size={12} />
              </span>
              <span className="mt-1.5 block text-[12px] font-extrabold tracking-tight text-white">
                {s.label}
              </span>
              <span className="mt-0.5 block text-[11px] leading-snug text-ink-400">
                {s.prompt}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

/* ─── Max's reply bubble ─────────────────────────────────────────── */
function MaxBubble({ body, ts }: { body: string; ts: number }) {
  const [copied, setCopied] = useState(false);
  function copy() {
    navigator.clipboard?.writeText(body).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1400);
    });
  }
  return (
    <div className="group flex animate-max-message-in items-start gap-2.5">
      <div className="pt-0.5">
        <MaxAvatar size={28} />
      </div>
      <div className="min-w-0 flex-1">
        <div className="whitespace-pre-wrap rounded-2xl rounded-tl-md border border-green-500/35 bg-green-500/[0.07] px-3.5 py-2.5 text-[13.5px] leading-relaxed text-green-50">
          <Markdown text={body} />
        </div>
        <div className="mt-1 flex items-center gap-2 text-[10px] text-ink-500">
          <span>{formatTime(ts)}</span>
          <button
            type="button"
            onClick={copy}
            aria-label="Copy reply"
            className="inline-flex items-center gap-1 opacity-0 transition hover:text-ink-200 group-hover:opacity-100"
          >
            {copied ? (
              <>
                <Check size={10} /> Copied
              </>
            ) : (
              <>
                <Copy size={10} /> Copy
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}

/* ─── User message bubble ────────────────────────────────────────── */
function UserBubble({ body, ts }: { body: string; ts: number }) {
  return (
    <div className="flex animate-max-message-in flex-col items-end gap-1">
      <div className="max-w-[80%] whitespace-pre-wrap rounded-2xl rounded-tr-md border border-white/10 bg-ink-900 px-3.5 py-2.5 text-[13.5px] leading-relaxed text-white">
        {body}
      </div>
      <div className="text-[10px] text-ink-500">{formatTime(ts)}</div>
    </div>
  );
}

/* ─── Three-dot thinking indicator ───────────────────────────────── */
function MaxThinking() {
  return (
    <div
      className="flex animate-max-message-in items-start gap-2.5"
      aria-label="Maxx is thinking"
    >
      <div className="pt-0.5">
        <MaxAvatar size={28} breathing />
      </div>
      <div className="inline-flex items-center gap-1.5 rounded-2xl rounded-tl-md border border-green-500/35 bg-green-500/[0.07] px-3.5 py-3">
        <Dot delay={0} />
        <Dot delay={150} />
        <Dot delay={300} />
      </div>
    </div>
  );
}

function Dot({ delay }: { delay: number }) {
  return (
    <span
      className="block h-1.5 w-1.5 animate-max-think rounded-full bg-green-300"
      style={{
        animationDelay: `${delay}ms`,
        boxShadow: "0 0 5px rgba(74, 222, 128, 0.7)",
      }}
    />
  );
}

/* ─── Composer ─────────────────────────────────────────────────────
 * Auto-growing textarea (1 row → 5 rows max), Enter to send,
 * Shift+Enter for newline. Send button is dim until there's text. */
const Composer = (() => {
  const C = function Composer({
    value,
    onChange,
    onSend,
    disabled,
    forwardedRef,
  }: {
    value: string;
    onChange: (next: string) => void;
    onSend: (text: string) => void;
    disabled: boolean;
    forwardedRef: React.RefObject<HTMLTextAreaElement | null>;
  }) {
    function handleChange(e: React.ChangeEvent<HTMLTextAreaElement>) {
      onChange(e.target.value);
      const el = e.currentTarget;
      el.style.height = "auto";
      const max = 5 * 20; // ~5 rows at line-height 20px
      el.style.height = Math.min(el.scrollHeight, max) + "px";
    }
    function handleKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        onSend(value);
      }
    }
    const armed = value.trim().length > 0 && !disabled;
    return (
      <form
        onSubmit={(e) => {
          e.preventDefault();
          onSend(value);
        }}
        className="shrink-0 border-t border-white/10 px-3 py-3"
      >
        <div
          className={
            "flex items-end gap-2 rounded-2xl border bg-ink-900 px-3 py-2 transition " +
            (armed
              ? "border-green-500/55"
              : "border-white/10 focus-within:border-white/25")
          }
          style={
            armed
              ? {
                  boxShadow:
                    "0 0 0 3px rgba(74, 222, 128, 0.08), inset 0 0 8px rgba(74, 222, 128, 0.04)",
                }
              : undefined
          }
        >
          <textarea
            ref={forwardedRef}
            value={value}
            onChange={handleChange}
            onKeyDown={handleKeyDown}
            placeholder="Ask Maxx anything…"
            rows={1}
            className="flex-1 resize-none border-0 bg-transparent px-1 py-1.5 text-[13.5px] leading-[20px] text-white placeholder:text-ink-500 focus:outline-none"
            aria-label="Message Maxx"
            style={{ maxHeight: 120 }}
          />
          <button
            type="submit"
            disabled={!armed}
            aria-label="Send"
            className={
              "inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition active:scale-95 " +
              (armed
                ? "bg-green-400 text-black hover:bg-green-300"
                : "cursor-not-allowed bg-ink-800 text-ink-500")
            }
            style={
              armed
                ? {
                    boxShadow:
                      "0 0 10px rgba(74, 222, 128, 0.55), 0 0 22px rgba(74, 222, 128, 0.25)",
                  }
                : undefined
            }
          >
            <Send size={14} strokeWidth={2.5} />
          </button>
        </div>
        <div className="mt-1.5 flex items-center justify-between text-[10px] text-ink-500">
          <span>Enter to send · Shift + Enter for newline</span>
        </div>
      </form>
    );
  };
  // Wrap in a forwarding shim while keeping the internal name for
  // stack traces.
  const Wrapped = (
    props: Omit<Parameters<typeof C>[0], "forwardedRef"> & {
      ref?: React.RefObject<HTMLTextAreaElement | null>;
    }
  ) => {
    const { ref, ...rest } = props;
    return <C {...rest} forwardedRef={ref ?? { current: null }} />;
  };
  Wrapped.displayName = "MaxComposer";
  return Wrapped;
})();

/* ─── Inline markdown — bold, italic, code, links ──────────────────
 * Tiny no-dependency renderer. The bubble already constrains the text
 * width, so we only need the inline formats Max actually uses
 * ($TICKER bold, `address` code, *italic*, raw URLs). */
function Markdown({ text }: { text: string }) {
  return <>{renderInline(text)}</>;
}

function renderInline(text: string): React.ReactNode[] {
  const out: React.ReactNode[] = [];
  // Order matters: code → bold → italic → urls.
  let segments: (string | React.ReactNode)[] = [text];

  // `code`
  segments = flatMap(segments, (seg, i) => {
    if (typeof seg !== "string") return [seg];
    const parts = seg.split(/(`[^`]+`)/g);
    return parts.map((p, j) =>
      p.startsWith("`") && p.endsWith("`") && p.length > 2 ? (
        <code
          key={`c-${i}-${j}`}
          className="rounded border border-green-500/30 bg-black/60 px-1 py-0.5 font-mono text-[12px] text-green-200"
        >
          {p.slice(1, -1)}
        </code>
      ) : (
        p
      )
    );
  });

  // **bold**
  segments = flatMap(segments, (seg, i) => {
    if (typeof seg !== "string") return [seg];
    const parts = seg.split(/(\*\*[^*]+\*\*)/g);
    return parts.map((p, j) =>
      p.startsWith("**") && p.endsWith("**") && p.length > 4 ? (
        <strong key={`b-${i}-${j}`} className="font-extrabold text-white">
          {p.slice(2, -2)}
        </strong>
      ) : (
        p
      )
    );
  });

  // *italic*
  segments = flatMap(segments, (seg, i) => {
    if (typeof seg !== "string") return [seg];
    const parts = seg.split(/(\*[^*]+\*)/g);
    return parts.map((p, j) =>
      p.startsWith("*") && p.endsWith("*") && !p.startsWith("**") && p.length > 2 ? (
        <em key={`i-${i}-${j}`} className="italic">
          {p.slice(1, -1)}
        </em>
      ) : (
        p
      )
    );
  });

  // Bare http(s) URLs → anchors.
  segments = flatMap(segments, (seg, i) => {
    if (typeof seg !== "string") return [seg];
    const parts = seg.split(/(https?:\/\/[^\s)]+)/g);
    return parts.map((p, j) =>
      /^https?:\/\//.test(p) ? (
        <a
          key={`u-${i}-${j}`}
          href={p}
          target="_blank"
          rel="noopener noreferrer"
          className="text-green-300 underline decoration-green-500/40 underline-offset-2 transition hover:decoration-green-300"
        >
          {p}
        </a>
      ) : (
        p
      )
    );
  });

  segments.forEach((s, i) => {
    if (typeof s === "string") {
      if (s) out.push(s);
    } else {
      out.push(<span key={i}>{s}</span>);
    }
  });
  return out;
}

/** Wrapper around `Array.prototype.flatMap` that preserves our
 *  `(item, index)` callback shape. Typing both sides as the same T at
 *  the call sites stops TS narrowing U across the callback's two
 *  return branches. */
function flatMap<T>(arr: T[], fn: (item: T, index: number) => T[]): T[] {
  return arr.flatMap(fn);
}

function formatTime(ts: number): string {
  const d = new Date(ts);
  const h = d.getHours();
  const m = d.getMinutes();
  const ampm = h >= 12 ? "PM" : "AM";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m).padStart(2, "0")} ${ampm}`;
}

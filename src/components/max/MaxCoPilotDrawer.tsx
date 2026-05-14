"use client";

// In-room Max AI drawer — slides up from the bottom of the live
// room (matching ChatDrawer + PresalePanel chrome) when a viewer
// taps the MaxCoHostTile in the speaker grid.
//
// Visual structure (top → bottom inside the drawer):
//
//   ┌─────────────────────────────────┐  ← drawer top edge
//   │  •  (drag handle)               │
//   │  [orb] MAX AI         [X close] │  ← header
//   │ ─────────────────────────────── │
//   │                                 │
//   │       [orb fires up here]       │  ← sticky awakening
//   │      (fades to chat below)      │
//   │ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ │     parallax fade
//   │                                 │
//   │  Max: Hey, I'm here…            │  ← scrollable chat
//   │  You: What's the topic?         │     (scrolls UNDER the
//   │  Max: Looks like…               │      orb area via the
//   │                                 │      fade gradient)
//   │ ─────────────────────────────── │
//   │ [text input]            [send]  │  ← composer
//   └─────────────────────────────────┘
//
// Why a drawer instead of the full MaxAIModal:
//   The MaxAIModal is a fullscreen overlay — designed for the
//   sidebar's "Max AI" entry where the user is having a dedicated
//   1:1 conversation. INSIDE a live room, fullscreen takes the
//   user out of the room context entirely. The drawer keeps the
//   audience grid + chat + Max's own LiveKit presence visible at
//   the top of the screen while the conversation surface slides
//   up underneath. Matches the room's other "tool drawers"
//   (chat, ticker, presale) so the navigation feels uniform.
//
// What this DOESN'T do yet (parity-with-MaxAIModal follow-ups):
//   • Voice mode (the mic toggle that auto-speaks Max's replies).
//     Speakable replies already fire on the client through
//     `speakText()` — voice mode is the on/off toggle UI for that
//     behavior, which we can layer in later.
//   • Suggestion chips ("How does Sigma work?" / "Pin a ticker"
//     / etc.) above the empty composer. Quick to add once we
//     decide which suggestions belong in-room.
//   • Voice ripples around the orb while Max is speaking. The orb
//     supports `talking` — we'd flip it on around speakText
//     callbacks. ~10 minutes to wire.
//
// Conversation logic mirrors MaxAIModal — fetch /api/max/chat
// with { message, history, spaceContext }, render reply, optionally
// speak it. Kept inline here (not extracted to a shared hook) for
// now so the drawer ships cleanly; refactoring into a shared hook
// is the right move once we decide whether the modal + drawer
// should literally render identical conversation panels.

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Check,
  Copy,
  MoreHorizontal,
  Pin,
  Send,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { MaxOrb } from "@/components/max/MaxOrb";
import { MaxIdentityName } from "@/components/max/MaxIdentityName";
import { speakText, cancelSpeech } from "@/components/max/maxVoice";
import { usePortalRoot } from "@/components/nav/PortalRootContext";
import { Avatar } from "@/components/ui/Avatar";
import { SigmaMark } from "@/components/ui/SigmaMark";
import { VerifiedCheck } from "@/components/verification/VerifiedCheck";
import { cn } from "@/lib/utils";

/** Chat-reveal fade duration. The drawer fades the whole chat
 *  surface in over this many ms when it opens. Previously there
 *  was a 6s "orb powering up" intro overlay followed by a 6s
 *  crossfade — that whole sequence is gone now. The drawer
 *  fades straight into chat on open, no orb intro. */
const CHAT_FADE_IN_MS = 3000;

/** Greeting line rendered as Max's first message when the
 *  awakening completes. We DO NOT auto-speak it — voice is off
 *  by default (see `voiceOn`), so the orb wakes up silently and
 *  the user reads the greeting. Tone is intentionally neutral so
 *  this drawer works both for retail users asking quick questions
 *  in chat AND in the live-room cohost-tile tap path. */
const GREETING_LINE =
  "Hey — I'm Max, Sigma's AI guide. Ask me anything about the room, the platform, or how things work.";

/** Quick-tap suggestion chips shown above the composer until the
 *  user types their own first message. Kept short (3 chips) so
 *  the area doesn't feel cluttered. Tap a chip and it's sent
 *  immediately as if typed. Easy to swap / A-B test later. */
const SUGGESTIONS = [
  "What is Sigma?",
  "How do super chats work?",
  "What's a presale?",
];

/** localStorage key for remembering the voice preference across
 *  drawer opens. Default off — toggle persists once flipped. */
const VOICE_PREF_KEY = "max-copilot-voice-on";

interface ChatMessage {
  id: string;
  /** "max" — Max replies. "user" — viewer messages. */
  role: "max" | "user";
  body: string;
}

interface MaxCoPilotDrawerProps {
  open: boolean;
  onClose: () => void;
  /** Free-form context blurb the host seeded for Max at create
   *  time. Threaded into every /api/max/chat request so replies
   *  stay room-scoped. Optional. */
  spaceContext?: string | null;
  /** The viewer's identity — used to render the user's PFP next
   *  to their chat bubbles. Optional: when omitted, user bubbles
   *  render with the first-initial fallback that `<Avatar>` falls
   *  back to. `displayName` (or `username`) seeds the alt + the
   *  initial. */
  currentUserAvatarUrl?: string | null;
  currentUserDisplayName?: string | null;
  currentUserUsername?: string | null;
  /** Optional handler — when provided, Max's chat bubbles get a
   *  "Pin response" entry in their 3-dot menu. Parents that own
   *  the live-room's pinnedState (StreamRoom / AudioSpaceLayout
   *  bridge) wire this to push the response into the room's
   *  pinned tickers / cards bar. When undefined the Pin entry is
   *  still shown but tapping it shows a "Pinning is coming soon"
   *  placeholder — keeps the affordance visible without requiring
   *  every caller to wire pinning end-to-end at the same time.
   *  `question` is the viewer's preceding user-role chat message,
   *  or null when the pinned response was Max's standalone
   *  greeting / opener (which has no question). The pinned-state
   *  layer stores both so the expand modal can render the full
   *  Q&A thread. */
  onPinMaxResponse?: (message: {
    id: string;
    body: string;
    question: string | null;
  }) => void;
}

export function MaxCoPilotDrawer({
  open,
  onClose,
  spaceContext,
  currentUserAvatarUrl,
  currentUserDisplayName,
  currentUserUsername,
  onPinMaxResponse,
}: MaxCoPilotDrawerProps) {
  // ── Conversation state ──────────────────────────────────────
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [thinking, setThinking] = useState(false);

  // ── Per-message action menu ─────────────────────────────────
  // `openMenuId` holds the id of the Max message whose 3-dot
  // dropdown is currently open (or null when none are open).
  // `recentlyCopiedId` flips on for ~1.5 s after a Copy action so
  // we can swap the Copy icon for a ✓ Check icon as ephemeral
  // confirmation that the clipboard write landed.
  // `pinFeedbackId` is the same idea for the Pin action when the
  // parent didn't wire `onPinMaxResponse` — we briefly show a
  // "Coming soon" inline note so the tap feels acknowledged.
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const [recentlyCopiedId, setRecentlyCopiedId] = useState<string | null>(null);
  const [pinFeedbackId, setPinFeedbackId] = useState<string | null>(null);

  // Close the menu when the user clicks anywhere outside it.
  // Listens on the capture phase so it fires before nested
  // handlers — the toggle button itself stops propagation so
  // tapping the dots doesn't immediately close the menu it just
  // opened.
  useEffect(() => {
    if (!openMenuId) return;
    const close = () => setOpenMenuId(null);
    window.addEventListener("click", close);
    return () => window.removeEventListener("click", close);
  }, [openMenuId]);

  const handleCopyMessage = useCallback(
    async (msg: ChatMessage) => {
      try {
        if (
          typeof navigator !== "undefined" &&
          navigator.clipboard?.writeText
        ) {
          await navigator.clipboard.writeText(msg.body);
          setRecentlyCopiedId(msg.id);
          setTimeout(() => {
            setRecentlyCopiedId((prev) => (prev === msg.id ? null : prev));
          }, 1500);
        }
      } catch (err) {
        // Clipboard may be blocked (insecure context, permission).
        // Silent fail — keeps the menu close gesture clean.
        console.warn("[MaxCoPilotDrawer] clipboard copy failed:", err);
      } finally {
        setOpenMenuId(null);
      }
    },
    []
  );

  const handlePinMessage = useCallback(
    (msg: ChatMessage) => {
      // Walk back through the conversation to find the user
      // message that immediately preceded this Max reply. The
      // greeting (which is the first message and has no preceding
      // user turn) ends up with `question: null` — the pinned
      // bar's expand modal renders that case as "Max AI" alone.
      const idx = messages.findIndex((m) => m.id === msg.id);
      let question: string | null = null;
      if (idx > 0) {
        for (let i = idx - 1; i >= 0; i--) {
          if (messages[i].role === "user") {
            question = messages[i].body;
            break;
          }
        }
      }
      if (onPinMaxResponse) {
        onPinMaxResponse({ id: msg.id, body: msg.body, question });
        // Acknowledge with the same toast we use in the "not
        // wired" path so the user always sees a confirmation
        // regardless of whether the parent surfaced its own UI.
        setPinFeedbackId(msg.id);
        setTimeout(() => {
          setPinFeedbackId((prev) => (prev === msg.id ? null : prev));
        }, 1500);
      } else {
        // Parent didn't wire pinning yet — show inline feedback
        // so the tap doesn't feel dead. Clears after 1.8 s.
        setPinFeedbackId(msg.id);
        setTimeout(() => {
          setPinFeedbackId((prev) => (prev === msg.id ? null : prev));
        }, 1800);
      }
      setOpenMenuId(null);
    },
    [messages, onPinMaxResponse]
  );

  // ── Voice mode (default OFF) ────────────────────────────────
  // When ON, Max's chat replies are spoken through the shared
  // ElevenLabs path. When OFF (the default), the entire flow —
  // including the awakening greeting — is silent. Preference is
  // persisted in localStorage so once a user turns voice on it
  // stays on across drawer re-opens / sessions. We keep a ref in
  // sync so async callbacks (`handleSend`) see the latest value
  // without us having to put `voiceOn` on every closure.
  const [voiceOn, setVoiceOn] = useState(false);
  const voiceOnRef = useRef(false);
  useEffect(() => {
    voiceOnRef.current = voiceOn;
  }, [voiceOn]);
  useEffect(() => {
    try {
      if (
        typeof window !== "undefined" &&
        window.localStorage.getItem(VOICE_PREF_KEY) === "true"
      ) {
        setVoiceOn(true);
      }
    } catch {
      /* localStorage may be blocked — fall back to default off */
    }
  }, []);
  const toggleVoice = () => {
    setVoiceOn((prev) => {
      const next = !prev;
      try {
        if (typeof window !== "undefined") {
          window.localStorage.setItem(
            VOICE_PREF_KEY,
            next ? "true" : "false"
          );
        }
      } catch {
        /* ignore — toggle still works for the session */
      }
      // If the user just turned voice OFF mid-speech, cut the
      // current playback immediately so they're not stuck
      // listening to Max finish a sentence.
      if (!next) cancelSpeech();
      return next;
    });
  };

  // ── Chat-reveal lifecycle ───────────────────────────────────
  // Previously this drawer had a 12-second "orb awakening" intro
  // (6s of orb build-up + 6s crossfade into chat). That's gone.
  // Now the drawer fades straight into chat on open: greeting is
  // seeded immediately, the whole chat surface starts at opacity 0,
  // and a `requestAnimationFrame` tick flips `revealed` true on the
  // next paint so the CSS `transition-opacity` kicks in and fades
  // the surface to opacity 100 over `CHAT_FADE_IN_MS`.
  //
  // `revealed` does double duty: it gates the opacity transition
  // AND it gates the composer (input disabled until revealed) so
  // the user can't fire a message during the 1-frame pre-fade
  // gap before the transition starts. Once true, it stays true
  // until the drawer closes.
  const [revealed, setRevealed] = useState(false);
  const wasOpenRef = useRef(open);

  useEffect(() => {
    if (open && !wasOpenRef.current) {
      // close → open. Seed the greeting immediately so the user
      // sees Max's opener as the chat fades in (no separate
      // "powering" placeholder anymore). `setMessages` replaces
      // the array so any leftover from a previous open is wiped.
      wasOpenRef.current = true;
      setRevealed(false);
      setMessages([
        {
          id: `max-greeting-${Date.now()}`,
          role: "max" as const,
          body: GREETING_LINE,
        },
      ]);
      setDraft("");
      setThinking(false);
      // ── Prewarm the Max chat path ──────────────────────────
      // Fire a fire-and-forget GET to /api/max/prewarm the instant
      // the drawer opens. The endpoint warms the route handler in
      // memory AND populates the in-process lore cache (see
      // src/lib/max/lore.ts), so by the time the user types their
      // first message and hits send, the lore lookup is in-memory
      // and the route is hot — no cold-start round-trip latency.
      // Failure is silent — the real chat call will succeed on its
      // own; this is purely an optimization.
      void fetch("/api/max/prewarm", { method: "GET" }).catch(() => {
        /* ignore — chat will warm itself on first real call */
      });
      // Flip `revealed` on the next frame so the CSS opacity
      // transition has a 0→1 edge to animate against. Without the
      // rAF gap React would batch the initial mount (opacity 0)
      // and the state flip (opacity 100) into the same commit and
      // the transition would never fire — the chat would just
      // appear instantly. Two rAF ticks is the belt-and-braces
      // version for browsers that occasionally batch a single rAF.
      const r1 = requestAnimationFrame(() => {
        requestAnimationFrame(() => setRevealed(true));
      });
      return () => cancelAnimationFrame(r1);
    }
    if (!open && wasOpenRef.current) {
      // open → close. Cancel any speech, reset reveal so the next
      // open replays the fade-in from opacity 0.
      wasOpenRef.current = false;
      cancelSpeech();
      setRevealed(false);
    }
  }, [open]);

  // Lock body scroll while the drawer is open (matches every
  // other live-room overlay's behavior).
  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, [open]);

  // ── Send handler ────────────────────────────────────────────
  // Accepts an optional `overrideText` so the suggestion chips
  // can fire a message without going through the input state
  // (which won't have synchronously updated when the chip's
  // onClick runs).
  const handleSend = async (overrideText?: string) => {
    const body = (overrideText ?? draft).trim();
    if (!body || thinking || !revealed) return;
    const userMsg: ChatMessage = {
      id: `u-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      role: "user",
      body,
    };
    setMessages((prev) => [...prev, userMsg]);
    setDraft("");
    setThinking(true);
    try {
      // History to send — exclude the message we just appended;
      // the API expects the latest message in `message` and the
      // prior turns in `history`.
      //
      // CRITICAL: We also strip Max's seeded greeting (a leading
      // max-role message with no prior user turn). Anthropic's
      // Messages API requires conversations to BEGIN with a user
      // turn — sending [assistant, user, ...] returns 400 and the
      // route silently falls back to the keyword router, which
      // matches a "Hey..." prefix in the user's question and
      // returns generic filler ("Hey.", "What's up?") instead of
      // a real LLM reply using the lore. The server-side
      // `toAnthropicMessages` strips this too as a safety net, but
      // doing it here keeps the wire payload clean and the route
      // logs more useful.
      const history = messages
        .filter((m, i) => {
          // Drop the seed greeting: the FIRST message AND it's
          // from Max AND there's no user message before it.
          if (i === 0 && m.role === "max") return false;
          return true;
        })
        .map((m) => ({
          role: m.role,
          body: m.body,
        }));
      const res = await fetch("/api/max/chat", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          message: body,
          history,
          ...(spaceContext ? { spaceContext } : {}),
        }),
      });
      const data = (await res.json()) as { reply?: string };
      const replyBody =
        data.reply?.trim() ||
        "Hmm, something tripped on my end. Try that again.";
      const maxMsg: ChatMessage = {
        id: `m-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        role: "max",
        body: replyBody,
      };
      setMessages((prev) => [...prev, maxMsg]);
      // Only speak the reply if the user has explicitly turned on
      // voice mode. Default is OFF — silent text-only experience.
      // We read from the ref so this picks up the latest value
      // even though the handler's closure was captured earlier.
      if (voiceOnRef.current) {
        void speakText(replyBody).catch(() => {
          /* ignore — text bubble still rendered */
        });
      }
    } catch (err) {
      console.error("[MaxCoPilotDrawer] /api/max/chat failed:", err);
      const errMsg: ChatMessage = {
        id: `m-err-${Date.now()}`,
        role: "max",
        body: "Bear with me — something tripped on my end. Try that again in a sec.",
      };
      setMessages((prev) => [...prev, errMsg]);
    } finally {
      setThinking(false);
    }
  };

  // ── Auto-scroll to bottom on new message ────────────────────
  const scrollRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
  }, [messages.length, thinking]);

  // ── Portal mount ────────────────────────────────────────────
  // Same trick ChatDrawer + PresalePanel use: prefer the
  // PortalRootContext if the host page (LiveStreamShell /
  // DesktopLiveRoomModal) provided one, so the drawer mounts
  // INSIDE the phone-frame modal on desktop instead of escaping
  // to document.body.
  const portalRoot = usePortalRoot();
  const [portalReady, setPortalReady] = useState(false);
  useEffect(() => setPortalReady(true), []);
  if (!portalReady) return null;
  const portalTarget = portalRoot ?? document.body;

  return createPortal(
    <>
      {/* Scrim — only renders when open. Mounting/unmounting
          guarantees no stuck pointer-events when closed. */}
      {open && (
        <div
          className="fixed inset-0 z-[28] bg-black/55"
          onClick={onClose}
          aria-hidden
        />
      )}

      {/* Drawer panel. Top 40% / bottom 60% split matches
          PresalePanel's `top: 50%` ballpark but leaves a little
          more room above for the audience grid context.
          Background: `bg-black/55 backdrop-blur-md` matches
          ChatDrawer's translucency so the live room remains
          visible behind the drawer while the user is talking to
          Max. During the awakening the orb is opaque + its halo
          covers the whole body anyway, so the translucent
          background doesn't break the entrance animation. */}
      <div
        className={cn(
          "fixed inset-x-0 bottom-0 z-30 flex flex-col bg-black/55 backdrop-blur-md overscroll-contain rounded-t-2xl overflow-hidden border-t border-green-500/30 shadow-[0_-12px_40px_rgba(0,0,0,0.55)] transition-transform duration-300",
          open ? "translate-y-0" : "translate-y-full pointer-events-none"
        )}
        style={{ top: "40%" }}
        role="dialog"
        aria-modal="true"
        aria-label="Max AI Co-Pilot"
      >
        {/* Drag-handle pill — visual cue that this is a draggable
            bottom-sheet (no actual drag-to-dismiss wiring yet —
            matches PresalePanel's current state). */}
        <div className="shrink-0 flex justify-center pt-2 pb-1">
          <span
            className="h-1 w-9 rounded-full bg-white/25"
            aria-hidden
          />
        </div>

        {/* Header — small Max orb + "MAX AI" label on the left,
            voice toggle + close X on the right.
            The orb is rendered at 40px (was 28 — too small to look
            crisp at that scale: the trail+ring were only ~12px
            wide and read as a soft blob against the haze). At 40px
            the canvas gets 60 actual pixels of resolution and the
            ring radius works out to ~18px on canvas, ~12px
            displayed — clearly visible AS a ring rather than a
            fuzzy ball.
            No `overflow-hidden`, no background, no border — the
            orb is naturally circular (Haze layer + ParticleLayer
            ring) and we let its halo bleed freely. Brightness /
            saturate filter is preserved so the orb pops with the
            same vividness as the chat row + cohost tile.
            The header stays mounted during awakening (so the close
            X is always available) but its orb + name fade in only
            once the chat layer takes over — during the intro the
            big orb in the body is the visual centerpiece and a
            small one up here would just compete with it. */}
        <div className="shrink-0 flex items-center justify-between px-4 pb-2">
          <div
            className={cn(
              // 3000ms linear fade-in on open. `revealed` flips
              // from false → true on the first rAF tick after the
              // drawer opens, so the chat surface fades from 0 →
              // 100% over the fade window. Linear easing keeps
              // the fade visually steady.
              "flex items-center gap-2.5 min-w-0 transition-opacity ease-linear",
              revealed ? "opacity-100" : "opacity-0"
            )}
            style={{ transitionDuration: `${CHAT_FADE_IN_MS}ms` }}
          >
            <span
              className="inline-flex items-center justify-center shrink-0"
              aria-hidden
              style={{
                // Filter tuning: the orb's trail leaves dim
                // partial-alpha pixels behind the bright particle
                // head; an aggressive brightness boost amplifies
                // those dim grays disproportionately and the orb
                // reads as washed-out. Solution: pull brightness
                // back (1.6 → 1.25) and push saturation hard
                // (1.5 → 2.4) so any remaining grayish trail
                // pixels get pulled toward the green hue. Contrast
                // bump (1.1 → 1.25) deepens the dark space
                // between trails so the bright head still pops.
                filter:
                  "brightness(1.25) saturate(2.4) contrast(1.25)",
              }}
            >
              <MaxOrb size={40} glow breathing />
            </span>
            <MaxIdentityName className="text-[14px] font-extrabold text-white leading-tight" />
          </div>
          <div className="flex items-center gap-1 shrink-0">
            {/* Voice toggle — Volume2 when on, VolumeX when off.
                Default is OFF (silent text-only). Toggling it
                persists to localStorage so the user's preference
                survives drawer re-opens. Hidden during awakening
                to keep the intro uncluttered; appears with the
                rest of the chat chrome after powering completes. */}
            <button
              type="button"
              onClick={toggleVoice}
              aria-label={voiceOn ? "Mute Max's voice" : "Enable Max's voice"}
              aria-pressed={voiceOn}
              title={voiceOn ? "Voice on" : "Voice off"}
              className={cn(
                "h-8 w-8 rounded-full inline-flex items-center justify-center transition",
                "bg-white/5 hover:bg-white/10",
                voiceOn
                  ? "text-green-300 hover:text-green-200"
                  : "text-white/60 hover:text-white",
                // 3000ms linear fade-in in lockstep with the rest
                // of the chat chrome.
                "transition-opacity ease-linear",
                revealed ? "opacity-100" : "opacity-0 pointer-events-none"
              )}
              style={{ transitionDuration: `${CHAT_FADE_IN_MS}ms` }}
            >
              {voiceOn ? <Volume2 size={14} /> : <VolumeX size={14} />}
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Max"
              className="h-8 w-8 rounded-full bg-white/5 hover:bg-white/10 inline-flex items-center justify-center text-white/80 hover:text-white transition"
            >
              <X size={14} />
            </button>
          </div>
        </div>

        {/* ── Body ──────────────────────────────────────────────
            `relative` so the awakening overlay can absolutely fill
            it; `flex-1 min-h-0 flex flex-col` so the chat scroll +
            composer share the remaining space normally during the
            "done" phase. Both layers (chat layout + awakening
            overlay) are rendered simultaneously during the
            crossfade; opacity transitions handle the handoff so
            the big orb's canvas never remounts mid-flow. */}
        <div className="relative flex-1 min-h-0 flex flex-col">
          {/* ── Scrollable chat area ─────────────────────────────
              Faded out during awakening so the big orb owns the
              full body. `delay-200` on the fade-IN means the chat
              waits ~200ms after the phase flip before it starts
              appearing — gives the awakening orb a moment to begin
              its own fade-out so the two surfaces overlap rather
              than collide. */}
          <div
            ref={scrollRef}
            className={cn(
              // 3000ms LINEAR fade-in on open. The whole chat
              // surface starts at opacity 0 and fades to 100% in
              // lockstep with the rest of the chrome.
              "flex-1 min-h-0 overflow-y-auto px-3 py-2 space-y-2 transition-opacity ease-linear",
              revealed ? "opacity-100" : "opacity-0 pointer-events-none"
            )}
            style={{ transitionDuration: `${CHAT_FADE_IN_MS}ms` }}
          >
            {messages.length === 0 && revealed && (
              <div className="text-center text-ink-300 text-[12px] py-4 px-2">
                Setting up…
              </div>
            )}
            {messages.map((m) => {
              const isMax = m.role === "max";
              return (
                // Bubble-less chat-row layout — same pattern the
                // live-room FakeChatList uses (PFP on left, name
                // + body to the right, no bubble fill / border /
                // padding around the message). Drawer's
                // bg-black/55 backdrop keeps the live room
                // visible through the empty area between rows;
                // the rows themselves are just text + PFP, so
                // there's nothing translucent to wash out the
                // body copy.
                <div
                  key={m.id}
                  // animate-max-message-in fades each row up
                  // (opacity 0→1 + 8px translateY + 0.96→1 scale)
                  // over 260ms when it mounts. Greeting on
                  // awakening-complete, every Max reply, every
                  // user message — each rises into the conversation
                  // smoothly instead of popping in.
                  className="group relative flex items-start gap-2 pr-8 animate-max-message-in"
                >
                  {/* PFP wrapper. Cloned from the pinned MAX-AI
                      card's pattern verbatim — same filter combo,
                      no explicit width/height on the wrapper
                      span (lets the MaxOrb's natural dimensions
                      and halo bleed flow without getting clipped
                      at a hard-coded box boundary, which was
                      reading as a "cutoff line" around the orb).
                      brightness(1.25) is gentler than the
                      brightness(1.55) cohost-tile filter — too
                      much brightness amplifies the halo's outer
                      alpha falloff and creates a visible edge
                      where the brightened pixels meet the
                      unbrightened background. saturate(2.4) +
                      contrast(1.25) do most of the "make the
                      green pop" work without the artifact. */}
                  {isMax ? (
                    <span
                      className="shrink-0 inline-flex items-center justify-center"
                      aria-hidden
                      style={{
                        filter:
                          "brightness(1.25) saturate(2.4) contrast(1.25)",
                      }}
                    >
                      <MaxOrb size={32} glow breathing />
                    </span>
                  ) : (
                    <Avatar
                      src={currentUserAvatarUrl ?? undefined}
                      alt={
                        currentUserDisplayName ??
                        currentUserUsername ??
                        "You"
                      }
                      size={32}
                      className="shrink-0"
                    />
                  )}
                  {/* Body column — name row above the message
                      body, mirroring the live-chat row. `min-w-0`
                      keeps long URLs / words from blowing out the
                      flex parent. */}
                  <div className="flex-1 min-w-0">
                    {/* Name row — Max AI gets the full identity
                        treatment used everywhere else (two-tone
                        name, gold VerifiedCheck, Σ Delta chip).
                        Same trio that renders on the live-chat
                        row + the cohost tile, so Max reads as the
                        same official entity across every surface.
                        Human-side just shows @username. */}
                    <div className="flex items-center gap-1.5 text-[11px] font-bold leading-tight">
                      {isMax ? (
                        <>
                          <MaxIdentityName className="text-[11px] font-extrabold leading-tight" />
                          {/* Platform-standard badge size — 16px
                              for both VerifiedCheck and Σ chip
                              across drawer + live-chat row +
                              cohost tile + participant list. Big
                              enough to read as a distinct badge
                              against text, small enough to fit
                              tight rows without overlap. */}
                          <VerifiedCheck
                            size={16}
                            title="Sigma — verified Co-Pilot"
                          />
                          {/* Σ "Delta" badge at the platform-
                              standard 16px. Inner glyph 12, ring
                              + halo proportional. */}
                          <span
                            aria-label="Sigma Co-Pilot"
                            title="Sigma — Co-Pilot"
                            className="shrink-0 inline-flex items-center justify-center bg-black ring-1 ring-green-400 text-green-300 leading-none"
                            style={{
                              width: 16,
                              height: 16,
                              borderRadius: 3,
                              boxShadow:
                                "0 0 5px rgba(74, 222, 128, 0.5), inset 0 0 3px rgba(74, 222, 128, 0.2)",
                            }}
                          >
                            <SigmaMark
                              size={12}
                              fill="transparent"
                              stroke="transparent"
                              glyphFill="currentColor"
                              title="Sigma"
                            />
                          </span>
                          {/* @maxai handle — subtle reference
                              info after the badges. Same font
                              size as the main "Max AI" name
                              (11px) but normal weight + lower
                              opacity (55%) so it reads as
                              metadata, not as a competing name.
                              `ml-1.5` (6px) plus the parent
                              `gap-1.5` gives the handle real
                              breathing room from the Σ chip
                              (was bunched against it at ml-0.5).
                              Cues the user they can @-mention
                              Max in regular chat to summon him. */}
                          <span className="text-[11px] font-normal text-white/55 ml-1.5">
                            @maxai
                          </span>
                        </>
                      ) : (
                        <span className="truncate text-white">
                          @{currentUserUsername ?? "you"}
                        </span>
                      )}
                    </div>
                    {/* Body text — `text-[14px]` on BOTH sides so
                        Max's and the user's messages render at
                        identical scale. `text-ink-100` for both
                        keeps the typographic weight consistent;
                        the PFP is what tells the two apart. */}
                    <div className="text-[14px] text-ink-100 leading-snug whitespace-pre-wrap break-words">
                      {m.body}
                    </div>
                  </div>
                  {/* Per-row actions menu (Max only). Tucked to
                      the right of the row, low opacity by default
                      and pops on row-hover. Same affordance
                      pattern the live-chat row uses for its Reply
                      icon — kept minimal so a row of dots can't
                      compete with the message body for attention. */}
                  {isMax && (
                    <>
                      <button
                        type="button"
                        aria-label="Message actions"
                        aria-haspopup="menu"
                        aria-expanded={openMenuId === m.id}
                        onClick={(e) => {
                          e.stopPropagation();
                          setOpenMenuId((prev) =>
                            prev === m.id ? null : m.id
                          );
                        }}
                        // Always visible at ~70% opacity (was
                        // hover-only on desktop, which made the
                        // Pin / Copy affordance invisible until
                        // discovered). Pin functionality is a
                        // core feature of the drawer — keep the
                        // trigger findable. Pops to full on hover.
                        className={cn(
                          "absolute top-0 right-0 h-7 w-7 rounded-full inline-flex items-center justify-center transition",
                          "text-green-300/80 hover:text-green-200 hover:bg-green-500/15",
                          openMenuId === m.id
                            ? "opacity-100 bg-green-500/15"
                            : "opacity-70 hover:opacity-100"
                        )}
                      >
                        <MoreHorizontal size={14} />
                      </button>
                      {openMenuId === m.id && (
                        <div
                          role="menu"
                          onClick={(e) => e.stopPropagation()}
                          className="absolute z-20 right-0 top-7 mt-1 min-w-[150px] rounded-lg border border-green-500/30 bg-black/95 backdrop-blur-md shadow-[0_8px_24px_rgba(0,0,0,0.55)] py-1"
                        >
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => handlePinMessage(m)}
                            className="w-full px-3 py-1.5 text-left text-[12px] text-white hover:bg-green-500/15 hover:text-green-100 inline-flex items-center gap-2 transition"
                          >
                            <Pin
                              size={12}
                              className="shrink-0 text-green-300"
                            />
                            Pin response
                          </button>
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => void handleCopyMessage(m)}
                            className="w-full px-3 py-1.5 text-left text-[12px] text-white hover:bg-green-500/15 hover:text-green-100 inline-flex items-center gap-2 transition"
                          >
                            {recentlyCopiedId === m.id ? (
                              <>
                                <Check
                                  size={12}
                                  className="shrink-0 text-green-300"
                                />
                                Copied
                              </>
                            ) : (
                              <>
                                <Copy
                                  size={12}
                                  className="shrink-0 text-green-300"
                                />
                                Copy text
                              </>
                            )}
                          </button>
                        </div>
                      )}
                      {pinFeedbackId === m.id && (
                        <div className="absolute -top-5 right-0 text-[10px] text-green-200/90 bg-black/85 border border-green-500/40 rounded-md px-2 py-0.5 pointer-events-none whitespace-nowrap">
                          {onPinMaxResponse
                            ? "Pinned"
                            : "Pinning coming soon"}
                        </div>
                      )}
                    </>
                  )}
                </div>
              );
            })}
            {thinking && (
              // Branded thinking indicator — same row layout as a
              // Max message (PFP + name on the left), but the
              // body is three staggered pulsing dots instead of
              // text. Each dot uses the `max-think` keyframe
              // (opacity ramp + 1px translateY) with a green
              // drop-shadow so the indicator reads as a row of
              // soft glowing lights pulsing in sequence. Renders
              // immediately on send so the user feels Max is
              // actively processing instead of just "loading".
              <div className="flex items-start gap-2" aria-live="polite">
                <span
                  className="shrink-0 inline-flex items-center justify-center"
                  aria-hidden
                  style={{
                    // Match the pinned-card orb pattern (no
                    // explicit width/height + gentler filter) so
                    // the thinking row's PFP renders identically
                    // to the message PFPs above.
                    filter:
                      "brightness(1.25) saturate(2.4) contrast(1.25)",
                  }}
                >
                  <MaxOrb size={32} glow breathing />
                </span>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-1 text-[11px] font-bold leading-tight">
                    <MaxIdentityName className="text-[11px] font-extrabold leading-tight" />
                  </div>
                  <div
                    className="flex items-center gap-1.5 mt-1.5 h-4"
                    aria-label="Max is thinking"
                  >
                    {[0, 180, 360].map((delay) => (
                      <span
                        key={delay}
                        className="block rounded-full bg-green-400 animate-max-think"
                        style={{
                          width: 7,
                          height: 7,
                          animationDelay: `${delay}ms`,
                          filter:
                            "drop-shadow(0 0 4px rgba(74, 222, 128, 0.7)) drop-shadow(0 0 8px rgba(74, 222, 128, 0.35))",
                        }}
                      />
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* ── Cue cards / quick prompts ────────────────────────
              Three tappable suggestion chips that fire common
              questions as if typed. Visible only at the START of a
              fresh conversation (greeting message present, no user
              replies yet, no draft being typed). They dismiss
              themselves the moment the user types or sends
              anything so they don't clutter the surface.
              Fades in alongside the rest of the chat chrome with
              the same 200ms delay so it arrives as one piece. */}
          {revealed &&
            messages.length === 1 &&
            messages[0]?.role === "max" &&
            !thinking &&
            draft.trim().length === 0 && (
              <div
                className={cn(
                  // Same fade-up animation as message rows so the
                  // suggestions arrive in the same beat as the
                  // greeting bubble.
                  "shrink-0 px-3 pb-2 flex flex-wrap gap-1.5 animate-max-message-in"
                )}
              >
                {SUGGESTIONS.map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => void handleSend(s)}
                    // Shape: `rounded-lg` (square-rounded) to
                    // match the Sigma brand aesthetic for
                    // pinnable / pin-related surfaces. Cue cards
                    // are the seed of the pin flow (tapping one
                    // triggers a Max response the user can then
                    // pin), so they share the same rounded-
                    // rectangle language as the pinned bar.
                    className="px-3 py-1.5 rounded-lg bg-white/5 border border-green-500/30 text-green-100 text-[11px] hover:bg-white/10 hover:border-green-400/50 transition active:scale-95"
                  >
                    {s}
                  </button>
                ))}
              </div>
            )}

          {/* ── Composer ─────────────────────────────────────────
              Text input + Send button. Disabled until awakening
              completes so users can't fire a message before Max is
              ready. Fades in alongside the chat scroll, same
              200ms delay so the entire chat surface arrives as one
              piece after the orb has retreated. */}
          <form
            className={cn(
              // 3000ms linear fade-in in lockstep with the chat
              // scroll above. Composer is disabled until revealed.
              "shrink-0 flex items-center gap-2 px-2 py-2 border-t border-white/10 transition-opacity ease-linear",
              revealed ? "opacity-100" : "opacity-0 pointer-events-none"
            )}
            style={{ transitionDuration: `${CHAT_FADE_IN_MS}ms` }}
            onSubmit={(e) => {
              e.preventDefault();
              void handleSend();
            }}
          >
            <input
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  void handleSend();
                }
              }}
              placeholder="Ask Max…"
              disabled={!revealed}
              aria-label="Message to Max"
              className="flex-1 h-9 rounded-full bg-white/10 border border-white/15 px-3 text-[13px] text-white placeholder-white/40 focus:outline-none focus:border-green-400/60 focus:bg-white/15 disabled:opacity-50 transition"
            />
            <button
              type="submit"
              disabled={!draft.trim() || thinking || !revealed}
              aria-label="Send"
              className="shrink-0 h-9 w-9 rounded-full bg-green-500 text-black inline-flex items-center justify-center hover:bg-green-400 disabled:opacity-40 disabled:cursor-not-allowed transition active:scale-95"
            >
              <Send size={14} />
            </button>
          </form>

          {/* (Awakening overlay removed — the drawer now fades
              straight into chat on open via the `revealed` opacity
              gate above, no 12s orb intro.) */}
        </div>
      </div>
    </>,
    portalTarget
  );
}

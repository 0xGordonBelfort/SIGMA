"use client";

// Max AI — Sigma's flagship AI companion modal.
//
// Goal: make this feel premium and on-brand, not a generic chatbot.
// Reference bar is "best-in-class AI companion in the industry"
// (think Ash from friend.com level of polish), adapted to Sigma's
// matrix-green identity.
//
// Frame matches DesktopLiveRoomModal exactly so Max sits in the
// same modal-size family as every other Sigma overlay.
//
// Inside the frame:
//   • Header — breathing avatar with online status, "Max" wordmark,
//     rotating witty subtitle, optional menu (clear chat).
//   • Welcome state — large breathing avatar, intro line in Max's
//     voice, four suggestion CARDS (icon + title + prompt) with a
//     staggered fade-in.
//   • Chat — modern bubbles (Max left, user right), each with a
//     fade-up message-in animation, basic inline markdown, hover
//     reveal of "copy" action.
//   • Composer — auto-growing textarea (1-5 rows), Enter to send,
//     Shift+Enter for newline, prominent green send button.
//
// Personality + canned copy live in `./personality.ts` so the
// future LLM system prompt and the current shell mode share one
// voice reference.

import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import {
  Send,
  Compass,
  Radio,
  Rocket,
  Trophy,
  Copy,
  Check,
  RefreshCw,
  Mic,
  MicOff,
  Headphones,
  TrendingUp,
} from "lucide-react";
import { MaxOrb } from "./MaxOrb";
import { playAwakeningSound } from "./maxSound";
import { MAX_FALLBACK_REPLY, MAX_SUGGESTIONS } from "./personality";
import {
  cancelSpeech,
  isVoiceAvailable,
  prewarmSpeech,
  speakText,
} from "./maxVoice";

/** The greeting Max speaks during the awakening sequence.
 *  Declared as a module-level constant so the prewarm call and
 *  the speakText call use the IDENTICAL string — the audio
 *  cache in `maxVoice.ts` keys on the cleaned text, so a
 *  whitespace or punctuation mismatch would miss the cache and
 *  re-fetch from ElevenLabs. */
const MAX_GREETING_LINE = "Hey, I'm Max. Your co-pilot.";

// Module-load marker — fires once when MaxAIModal.tsx is first
// imported by the browser. If you don't see this in the console
// after a fresh reload, you're running stale code (hard reload +
// dev-server restart). The build ID matches the maxVoice build
// so we can cross-check that both files are on the same version.
if (typeof window !== "undefined") {
  // eslint-disable-next-line no-console
  console.log(
    "%c[MaxAIModal] MODULE LOADED — build: maxaimodal-v2",
    "color: #f59e0b; font-weight: bold;"
  );
}

// (The awakening sequence used to be gated behind a sessionStorage
// key so it only played once per tab. That behavior has been
// removed by request — the awakening now plays on EVERY open of
// the modal, with the orb remounting fresh each time via a
// `awakeningKey` bump in the open-transition layout effect below.)

interface MaxAIModalProps {
  open: boolean;
  onClose: () => void;
}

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

const ICON_MAP = {
  liveCoPilot: Headphones,
  predictions: TrendingUp,
  live: Radio,
  rocket: Rocket,
  trophy: Trophy,
  compass: Compass,
} as const;

/** Three phases gate the awakening flow:
 *
 *    'idle'      — modal is closed (or the very first paint
 *                  before useLayoutEffect commits). When the
 *                  modal opens, the lazy useState initializer
 *                  already sets phase to "powering" so the user
 *                  never actually sees this state.
 *    'powering'  — the awakening is playing. A small glowing
 *                  green particle orbits an imaginary sphere at
 *                  the modal center, ramping from a slow intro
 *                  into peak multi-plane chaos over ~3s. At 3s
 *                  the greeting fades in (synced to the orb's
 *                  energy peak); at 4.3s the rest of the modal
 *                  chrome (suggestion chips, chat area, composer,
 *                  action buttons) fades in so it feels powered
 *                  by the orb. All chrome reveals are driven by
 *                  built-in CSS animation-delays — no React
 *                  state changes between them. Lasts
 *                  AWAKENING_TOTAL_MS total.
 *    'done'      — normal modal state. Orb breathing softly at
 *                  the center of the modal; everything else fully
 *                  visible.
 *
 * The orb is the permanent centerpiece — it stays at the same
 * absolute position throughout (and across reboots). Only its
 * appearance changes between phases. */
type AwakeningPhase = "idle" | "powering" | "done";

/** Total wall-clock length of the awakening. Composed of:
 *    3000ms  — orb energy ramp (slow orbit → peak chaos; see
 *              ParticleLayer in MaxOrb.tsx). After 3s the orb
 *              stays at peak chaos forever; the canvas remains
 *              mounted as the steady visual.
 *    1100ms  — greeting fade-in (starts at 3000ms via CSS delay,
 *              synced to the orb's energy peak)
 *    1000ms  — chrome fade-in (starts at 4300ms via CSS delay,
 *              200ms after greeting lands)
 * Total = 5500ms. After this we flip to 'done'. The orb keeps
 * flying around in chaotic steady state indefinitely. */
const AWAKENING_TOTAL_MS = 5500;

export function MaxAIModal({ open, onClose }: MaxAIModalProps) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [thinking, setThinking] = useState(false);
  // Lazy initializer so the FIRST render already has phase set
  // correctly when the modal opens from a fresh mount — without
  // this, MaxOrb mounts with awakening=false on the first commit
  // and ParticleLayer's `useRef(awakening)` captures false, which
  // makes the canvas skip the awakening intro even when the layout
  // effect below subsequently flips phase to "powering".
  const [phase, setPhase] = useState<AwakeningPhase>(() =>
    open ? "powering" : "idle"
  );
  // Bumped each time the awakening should (re)play — on reboot,
  // and on every false→true transition of `open`. Used as the
  // React key on MaxOrb so the orb (and the canvas inside it)
  // unmounts and remounts with a fresh awakening sequence.
  const [awakeningKey, setAwakeningKey] = useState(0);
  // Tracks the previous `open` value so the layout effect can
  // distinguish "first mount with open=true" (no remount needed)
  // from "reopen after close" (bump the key).
  const wasOpenRef = useRef(open);
  // Voice mode — when on, every new Max reply is piped through the
  // Web Speech API and the header orb pulses + ripples while the
  // synthesizer is talking (ChatGPT voice-mode style). Off by
  // default — toggled via the mic button in the header.
  const [voiceMode, setVoiceMode] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  // Tracks which message has been (or is being) spoken so the
  // speak effect doesn't fire twice for the same reply. When voice
  // mode toggles ON, this is primed with the newest existing reply
  // ID so chat backscroll isn't retroactively read aloud.
  const [lastSpokenId, setLastSpokenId] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  // Whether the browser supports the Web Speech API at all. Read
  // once on mount; the mic toggle hides entirely when false rather
  // than showing a button that wouldn't work.
  const [voiceSupported, setVoiceSupported] = useState(false);
  useEffect(() => {
    setVoiceSupported(isVoiceAvailable());
  }, []);

  // Esc to close + body scroll lock.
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

  // Play the awakening sequence on EVERY open of the modal.
  // useLayoutEffect so the phase is committed before the first
  // paint — without this, a single frame of hidden chrome would
  // be visible on reopen before phase resolves.
  //
  // On a false→true transition of `open`, bump awakeningKey so
  // MaxOrb fully remounts. This is required because `ParticleLayer`
  // captures its initial awakening value into a ref at mount and
  // does NOT react to subsequent prop changes — only a remount
  // re-captures it. The remount is skipped on the very first
  // mount with open=true (handled by the lazy useState initializer
  // above), so we don't waste a render cycle there.
  useLayoutEffect(() => {
    if (!open) {
      setPhase("idle");
      wasOpenRef.current = false;
      return;
    }
    setPhase("powering");
    if (!wasOpenRef.current) {
      setAwakeningKey((k) => k + 1);
    }
    wasOpenRef.current = true;
  }, [open]);

  // Mirrors `phase` into a ref so the awakening effect's cleanup
  // can read the LATEST phase value (refs aren't subject to React
  // closure capture). Used below to decide whether to cut the
  // audio short on cleanup — when phase becomes 'done' naturally
  // we let the audio's graceful tail play through; on 'idle'
  // (modal close) or another 'powering' (reboot mid-tail) we
  // stop it immediately.
  const phaseRef = useRef(phase);
  phaseRef.current = phase;

  // Persistent handle to the currently-playing awakening audio.
  // Survives across the awakening effect's re-runs so that the
  // modal-close effect below can stop a still-playing tail even
  // after the awakening effect itself has torn down.
  const stopAwakeningAudioRef = useRef<(() => void) | null>(null);

  // Drive the 'powering' → 'done' transition + sound playback.
  // Runs whenever the awakening (re)starts: on first modal open
  // (lazy useState init sets phase to 'powering'), on each
  // subsequent open (layout effect bumps the awakening key), and
  // on reboot. The awakening key in the deps ensures the timer
  // restarts cleanly even when `phase` was already 'powering'.
  useEffect(() => {
    // eslint-disable-next-line no-console
    console.log(
      "%c[Max awakening] effect run",
      "color: #f59e0b; font-weight: bold;",
      {
        phase,
        awakeningKey,
        voiceSupported,
        isVoiceAvailable:
          typeof window !== "undefined" ? isVoiceAvailable() : false,
      }
    );
    if (phase !== "powering") {
      // eslint-disable-next-line no-console
      console.log(
        `[Max awakening] EXITING — phase is "${phase}", not "powering". ` +
          "No greeting will be scheduled. If you're seeing this on a " +
          "fresh modal open, the layout effect isn't setting phase " +
          "correctly — likely a state-init or wasOpenRef issue."
      );
      return;
    }
    // eslint-disable-next-line no-console
    console.log(
      "%c[Max awakening] past phase gate — proceeding to schedule timers",
      "color: #f59e0b;"
    );

    // If a previous awakening's audio is still in its tail when
    // we (re)start — e.g. user clicked reboot during the 3 s of
    // post-awakening sustain — cut it cleanly before scheduling
    // the new sound so we don't stack two contexts.
    stopAwakeningAudioRef.current?.();
    stopAwakeningAudioRef.current = null;

    // Pre-warm the spoken greeting RIGHT NOW so the ElevenLabs
    // fetch + MP3 decode complete in parallel with the canvas
    // pre-roll. By the time we trigger playback at 4500 ms, the
    // AudioBuffer is already cached in memory and `speakText`
    // just connects and starts the source — zero network /
    // decode latency at the playback cue. Idempotent across
    // re-runs of this effect (the cache + in-flight dedupe
    // inside maxVoice handles the second call as a no-op).
    prewarmSpeech(MAX_GREETING_LINE);

    // Defer the AudioContext setup by one rAF tick so it doesn't
    // run on the same frame as the modal's heavy initial mount.
    // The visual / audio sync is still tight (~16 ms gap) but the
    // first paint isn't competing for the main thread with the
    // Web Audio API's first-time init. The synthesized sound's
    // own envelope holds silence for the first 0.9 s so it lines
    // up with the canvas pre-roll in <ParticleLayer />.
    let cancelled = false;
    const audioRaf = window.requestAnimationFrame(() => {
      if (cancelled) return;
      try {
        stopAwakeningAudioRef.current = playAwakeningSound();
      } catch {
        /* audio blocked / unavailable — visuals carry on without */
      }
    });

    // Spoken greeting. The on-screen line fades in via CSS at
    // 3000–4100ms; we wait until 4500ms to speak it so:
    //   • The text has fully landed and been read for a beat.
    //   • The music's swell is past its 3.9s peak impact and into
    //     its sustained hold — the voice arrives as the next
    //     clear "beat" in the sequence, not on top of the climax.
    //   • The utterance (~2.5 s spoken) finishes around 7 s, by
    //     which time the music is well into its tail fade so the
    //     voice carries the resolution cleanly.
    //
    // No gate: `speakText` internally tries ElevenLabs first and
    // falls back to browser TTS, so we attempt speech regardless
    // of whether `window.speechSynthesis` is supported. If both
    // paths fail (no network AND no browser TTS), it's a silent
    // no-op — the visual still plays.
    // eslint-disable-next-line no-console
    console.log(
      "%c[Max greeting] ⏰ scheduling 4500ms timeout",
      "color: #f59e0b; font-weight: bold;"
    );
    const greetingTimeout = window.setTimeout(() => {
      // eslint-disable-next-line no-console
      console.log(
        "%c[Max greeting] ⏰ TIMEOUT FIRED",
        "color: white; background: #d97706; font-weight: bold; padding: 2px 6px;",
        { cancelled, phaseRef: phaseRef.current }
      );
      if (cancelled) {
        // eslint-disable-next-line no-console
        console.log(
          "[Max greeting] SKIPPING — effect was cancelled before timeout fired"
        );
        return;
      }
      // eslint-disable-next-line no-console
      console.log(
        "%c[Max greeting] ▶ INVOKING speakText",
        "color: white; background: #d97706; font-weight: bold; padding: 2px 6px;",
        { line: MAX_GREETING_LINE }
      );
      void speakText(MAX_GREETING_LINE, {
        onStart: () => {
          // eslint-disable-next-line no-console
          console.log("[Max greeting] onStart fired");
          setSpeaking(true);
        },
        onEnd: () => {
          // eslint-disable-next-line no-console
          console.log("[Max greeting] onEnd fired");
          setSpeaking(false);
        },
        onError: () => {
          // eslint-disable-next-line no-console
          console.log("[Max greeting] onError fired");
          setSpeaking(false);
        },
      });
    }, 4500);
    // eslint-disable-next-line no-console
    console.log("[Max greeting] timeout id", { greetingTimeout });

    const t = window.setTimeout(() => {
      setPhase("done");
    }, AWAKENING_TOTAL_MS);

    return () => {
      // eslint-disable-next-line no-console
      console.log("[Max awakening] cleanup", {
        phaseRef: phaseRef.current,
        willCancelAudioAndSpeech: phaseRef.current !== "done",
      });
      cancelled = true;
      window.cancelAnimationFrame(audioRaf);
      window.clearTimeout(t);
      window.clearTimeout(greetingTimeout);
      // Natural transition into 'done' → let the audio's tail AND
      // the spoken greeting finish on their own clocks. Any other
      // exit (modal close, reboot, unmount) → stop them now.
      if (phaseRef.current !== "done") {
        stopAwakeningAudioRef.current?.();
        stopAwakeningAudioRef.current = null;
        cancelSpeech();
        setSpeaking(false);
      }
    };
  }, [phase, awakeningKey]);

  // Stop any in-flight awakening audio AND spoken greeting when
  // the modal closes — including the case where the user closes
  // during the audio's post-'done' tail or during the greeting
  // utterance (the awakening effect has already torn down by
  // then, so it can't catch these transitions itself).
  useEffect(() => {
    if (open) return;
    stopAwakeningAudioRef.current?.();
    stopAwakeningAudioRef.current = null;
    cancelSpeech();
    setSpeaking(false);
  }, [open]);

  // Unmount safety net — make sure neither the AudioContext nor
  // an in-flight utterance outlive the component (e.g. user
  // navigates away mid-tail).
  useEffect(
    () => () => {
      stopAwakeningAudioRef.current?.();
      stopAwakeningAudioRef.current = null;
      cancelSpeech();
    },
    []
  );

  // Auto-focus the composer on every open. raf so the textarea is
  // mounted before we focus. Only fire once chrome is fully visible
  // (phase === 'done') so the input doesn't steal focus mid-
  // cinematic.
  useEffect(() => {
    if (!open) return;
    if (phase !== "done") return;
    const r = requestAnimationFrame(() => textareaRef.current?.focus());
    return () => cancelAnimationFrame(r);
  }, [open, phase]);

  // Auto-scroll to the bottom whenever messages or thinking state
  // changes. useLayoutEffect so the scroll happens before paint —
  // the new bubble doesn't visibly land above the fold.
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [messages, thinking]);

  // ── Voice mode — speak each new Max reply ──
  // Fires whenever the message list changes while voice mode is
  // on. We pick the newest "max" message; if its ID differs from
  // the last one we spoke, we hand it off to the Web Speech API
  // and drive the `speaking` flag from the utterance lifecycle so
  // the header orb pulses + ripples in sync.
  useEffect(() => {
    if (!voiceMode) return;
    // Find the most recent Max reply.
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

  // ── Cancel speech on modal close ──
  // The open-state effect above already locks body scroll + handles
  // Esc; this one specifically tears down any in-flight utterance
  // so closing the modal mid-reply doesn't leave Max talking to an
  // empty room.
  useEffect(() => {
    if (open) return;
    cancelSpeech();
    setSpeaking(false);
  }, [open]);

  if (!open) return null;
  if (typeof document === "undefined") return null;

  async function sendMessage(text: string) {
    const trimmed = text.trim();
    if (!trimmed || thinking) return;
    const userMsg: ChatMessage = {
      id: `u-${Date.now()}`,
      role: "user",
      body: trimmed,
      ts: Date.now(),
    };
    // Snapshot the history that will travel with the request BEFORE
    // we append the user's new message — the API expects history to
    // exclude the message it's responding to.
    const history = messages.map((m) => ({ role: m.role, body: m.body }));
    setMessages((prev) => [...prev, userMsg]);
    setDraft("");
    setThinking(true);
    // Reset textarea height after send.
    if (textareaRef.current) textareaRef.current.style.height = "auto";

    try {
      const res = await fetch("/api/max/chat", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          message: trimmed,
          history,
        }),
      });
      if (!res.ok) {
        // Try to extract a friendly, human-readable line from the
        // body — the API returns `{ error, message? }` on 4xx/5xx.
        // Prefer the in-voice `message` (e.g. the 429 rate-limit
        // response carries "Slow down — Max can't keep up…") and
        // never surface the raw `error` CODE ("RATE_LIMITED") to
        // the chat bubble. If the body has no `message` we fall
        // back per-status: a friendly breather line for 429, a
        // generic tripped-up line otherwise.
        let humanMessage: string | null = null;
        try {
          const j = (await res.json()) as {
            error?: string;
            message?: string;
          };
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
      const reply = data?.reply ?? MAX_FALLBACK_REPLY;
      setMessages((prev) => [
        ...prev,
        {
          id: `m-${Date.now()}`,
          role: "max",
          body: reply,
          ts: Date.now(),
        },
      ]);
    } catch (err) {
      // Network failure — keep the user's message in the thread so
      // they can see what they sent, but show a Max reply explaining
      // the network problem so the chat doesn't just hang.
      console.error("[MaxAIModal] /api/max/chat failed:", err);
      setMessages((prev) => [
        ...prev,
        {
          id: `m-net-${Date.now()}`,
          role: "max",
          body:
            "Couldn't reach my brain just now — looks like the network blinked. Try again in a moment.",
          ts: Date.now(),
        },
      ]);
    } finally {
      setThinking(false);
    }
  }

  // Reboot Max — clears the chat AND re-runs the full awakening
  // sequence. Triggered from the header reboot icon. Bumps the
  // awakening key so the orb element and chrome wrappers remount,
  // forcing the CSS one-shot animations to re-fire and the canvas
  // to capture a fresh `awakening=true` at mount. Stops any
  // in-flight speech and snaps phase to 'powering' in the same
  // tick.
  function rebootMax() {
    // Stop any in-flight speech so it doesn't bleed into the
    // awakening's sound design.
    cancelSpeech();
    setSpeaking(false);
    setLastSpokenId(null);
    setMessages([]);
    setDraft("");
    setThinking(false);
    setAwakeningKey((k) => k + 1);
    setPhase("powering");
  }

  // Toggle voice mode — turning ON primes `lastSpokenId` with the
  // newest existing Max reply so we don't retroactively read out
  // the chat backscroll. Turning OFF cancels any in-flight speech
  // immediately so the orb stops pulsing right away.
  function toggleVoiceMode() {
    if (voiceMode) {
      cancelSpeech();
      setSpeaking(false);
      setVoiceMode(false);
      return;
    }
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

  const showWelcome = messages.length === 0 && !thinking;

  // Chrome reveal class. The "chrome" here is everything OTHER
  // than the orb — action buttons, suggestion chips, chat history,
  // composer. During 'powering' it gets `animate-max-awaken-chrome-in`
  // (1s fade-in with built-in 9s delay, so it auto-fires at the
  // right moment). During 'idle' (~1 frame) hard-hidden so we don't
  // flash. During 'done', no class (default opacity 1).
  const chromeClass =
    phase === "powering"
      ? "animate-max-awaken-chrome-in"
      : phase === "idle"
        ? "opacity-0 pointer-events-none"
        : "";

  // Greeting visibility. It auto-reveals at the end of the awakening
  // (via the 8s built-in animation-delay), stays visible while the
  // user is in the welcome state, then fades out once the user
  // starts a conversation (the chat list takes its visual slot).
  const greetingClass =
    phase === "powering"
      ? "animate-max-awaken-greeting-in"
      : phase === "done" && showWelcome
        ? ""
        : "opacity-0 pointer-events-none";

  // Whether the orb should be running its awakening materialize
  // animation. True only during 'powering'; once we're 'done' the
  // orb runs its idle breathing/talking loops normally.
  const orbAwakening = phase === "powering";

  const modal = (
    <div
      className="fixed inset-0 z-[200] flex items-end justify-end p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Max AI"
    >
      {/* Backdrop — a light click-catcher (no blur, no heavy dim) so the modal
          reads as a bottom-right popover rather than a full-screen takeover. */}
      <button
        type="button"
        aria-label="Close Max AI"
        onClick={onClose}
        className="absolute inset-0 bg-black/25 cursor-default"
      />

      {/* Modal frame. Layout is fully absolute-positioned around the
          orb: the orb is fixed at the modal's vertical center (38%
          from top, the visual sweet spot for an orb-centric layout
          like ChatGPT voice mode) and stays put regardless of chat
          state. Action buttons sit top-right, greeting + chat /
          chips + composer flow below the orb. */}
      <div
        className="relative w-full max-w-[380px] rounded-3xl border border-ink-600 bg-ink-800 overflow-hidden"
        style={{
          maxWidth: 380,
          height: "min(480px, 54vh)",
          boxShadow:
            "0 24px 60px rgba(0, 0, 0, 0.7), 0 0 0 1px rgba(74, 222, 128, 0.22), 0 0 60px rgba(74, 222, 128, 0.08)",
        }}
      >
        {/* ── ACTION BUTTONS (top-right) ────────────────────────────
            Voice toggle, reboot, close. Fade in with the rest of
            the chrome at the end of the awakening. The backdrop +
            Esc still close the modal during the awakening, so
            hiding the X briefly doesn't trap the user. */}
        <div
          key={`actions-${awakeningKey}`}
          className={`absolute top-3 right-3 z-30 flex items-center gap-2 ${chromeClass}`}
        >
          {voiceSupported && (
            <button
              type="button"
              onClick={toggleVoiceMode}
              aria-label={voiceMode ? "Mute voice" : "Enable voice"}
              aria-pressed={voiceMode}
              title={voiceMode ? "Mute voice" : "Enable voice"}
              className={`h-9 w-9 rounded-full inline-flex items-center justify-center border transition shrink-0 ${
                voiceMode
                  ? "bg-green-500/15 border-green-400/70 text-green-300 hover:bg-green-500/25"
                  : "bg-ink-800 border-ink-700 hover:bg-ink-800 hover:border-green-500/55 text-ink-300 hover:text-green-300"
              }`}
              style={
                voiceMode
                  ? {
                      boxShadow:
                        "0 0 10px rgba(74, 222, 128, 0.45), inset 0 0 6px rgba(74, 222, 128, 0.18)",
                    }
                  : undefined
              }
            >
              {voiceMode ? <Mic size={14} /> : <MicOff size={14} />}
            </button>
          )}
          <button
            type="button"
            onClick={rebootMax}
            aria-label="Reboot Max"
            title="Reboot Max"
            className="h-9 w-9 rounded-full inline-flex items-center justify-center bg-ink-800 border border-ink-700 hover:bg-ink-800 hover:border-green-500/55 text-ink-300 hover:text-green-300 transition shrink-0"
          >
            <RefreshCw size={14} />
          </button>
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            className="h-9 w-9 rounded-full inline-flex items-center justify-center bg-ink-800 border border-ink-700 hover:bg-ink-800 text-white transition shrink-0"
          >
            <span className="text-[16px] leading-none font-bold">×</span>
          </button>
        </div>

        {/* ── THE ORB ─────────────────────────────────────────────
            Permanently centered at 38% from top, horizontally
            centered. Always visible from frame 1; the awakening
            prop drives its materialize animation during 'powering'.
            Keyed on `awakeningKey` so a reboot remounts the orb
            and restarts the CSS materialize from scale(0). */}
        <div
          className="absolute left-1/2 z-20 pointer-events-none"
          style={{ top: "38%", transform: "translate(-50%, -50%)" }}
        >
          <MaxOrb
            key={`orb-${awakeningKey}`}
            size={220}
            glow
            breathing={!speaking && !orbAwakening}
            talking={speaking}
            awakening={orbAwakening}
          />
        </div>

        {/* ── GREETING (below the orb) ────────────────────────────
            "Hey, I'm Max. Your co-pilot." — fades in cleanly below
            the orb right as the orb's energy peaks (3000ms CSS
            animation-delay on `animate-max-awaken-greeting-in`),
            so the line lands in sync with the orb hitting peak
            chaos rather than after a long buildup.
            Stays visible during the welcome state, fades out
            cleanly when the user starts a chat.

            Two wrappers by design:
              • OUTER handles absolute positioning + horizontal
                centering (via `transform: translateX(-50%)`).
              • INNER handles the fade-in animation (which animates
                its own translateY without touching the outer's
                translateX).
            Without the split, the keyframe's `transform: translateY()`
            would override the outer's `translateX(-50%)` mid-animation,
            causing the line to slide in from the left and snap
            once the animation ended. */}
        <div
          className="absolute left-1/2 z-20 px-5"
          style={{
            top: "calc(38% + 145px)",
            transform: "translateX(-50%)",
            width: "100%",
            maxWidth: 460,
          }}
        >
          <div
            key={`greeting-${awakeningKey}`}
            className={`text-center transition-opacity duration-500 ${greetingClass}`}
          >
            <div className="text-[26px] font-extrabold text-white tracking-tight leading-tight">
              Hey, I&apos;m Max.{" "}
              <span
                className="text-green-300"
                style={{
                  textShadow:
                    "0 0 8px rgba(74, 222, 128, 0.7), 0 0 18px rgba(74, 222, 128, 0.40)",
                }}
              >
                Your co-pilot.
              </span>
            </div>
          </div>
        </div>

        {/* ── BODY — suggestion chips OR chat history ─────────────
            Sits below the orb + greeting, above the composer.
            Fixed vertical bounds so the orb's position never
            shifts as chat fills. Scrollable when chat overflows. */}
        <div
          key={`body-${awakeningKey}`}
          ref={scrollRef}
          className={`absolute left-0 right-0 z-10 overflow-y-auto px-4 ${chromeClass}`}
          style={{
            // Sits right below the greeting line. Shifted up from
            // calc(38% + 240px) → calc(38% + 195px) so the now-six
            // suggestion chips don't crowd the composer (and so
            // the empty space above the chips is reclaimed).
            top: "calc(38% + 195px)",
            bottom: 88,
            scrollBehavior: "smooth",
          }}
        >
          {showWelcome ? (
            <SuggestionChips onSelect={sendMessage} />
          ) : (
            <div className="py-3 space-y-3">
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

        {/* ── COMPOSER (bottom) ───────────────────────────────────── */}
        <div
          key={`cmp-${awakeningKey}`}
          className={`absolute left-0 right-0 bottom-0 z-10 ${chromeClass}`}
        >
          <Composer
            ref={textareaRef}
            value={draft}
            onChange={setDraft}
            onSend={sendMessage}
            disabled={thinking}
          />
        </div>
      </div>
    </div>
  );

  return createPortal(modal, document.body);
}

/* ─── Suggestion chips ────────────────────────────────────────────
 * Shown in the body area when the chat is empty. The greeting line
 * lives separately above (it's part of the modal-level layout so
 * it can persist while these chips show or hide). Four cards in a
 * grid, each fades in on a staggered delay. */
function SuggestionChips({
  onSelect,
}: {
  onSelect: (prompt: string) => void;
}) {
  return (
    <div className="pt-2 pb-5 grid grid-cols-1 sm:grid-cols-2 gap-2.5">
      {MAX_SUGGESTIONS.map((s, i) => {
        const Icon = ICON_MAP[s.icon];
        return (
          <button
            key={s.title}
            type="button"
            onClick={() => onSelect(s.prompt)}
            className="group text-left rounded-2xl border border-ink-700 bg-ink-900/40 hover:bg-ink-800/60 hover:border-green-500/55 transition px-3 py-3 animate-max-card-in"
            style={{
              animationDelay: `${80 + i * 70}ms`,
            }}
          >
            <div className="flex items-center gap-2 mb-1">
              <span
                className="inline-flex items-center justify-center h-6 w-6 rounded-full border border-green-400/55 bg-green-500/10 text-green-300 group-hover:bg-green-500/20 transition"
                aria-hidden
              >
                <Icon size={12} />
              </span>
              <span className="text-[12px] font-extrabold text-white tracking-tight">
                {s.title}
              </span>
            </div>
            <div className="text-[11.5px] text-ink-400 leading-snug">
              {s.prompt}
            </div>
          </button>
        );
      })}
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
    <div className="group flex items-start gap-2.5 animate-max-message-in">
      <div className="pt-0.5">
        {/* frozen: static steady-state snapshot — every bubble
            mounting its own live rAF canvas loop degrades the whole
            app as the chat grows. Only the center orb stays live. */}
        <MaxOrb size={30} live={false} frozen />
      </div>
      <div className="flex-1 min-w-0">
        <div
          className="rounded-2xl rounded-tl-md border border-green-500/40 bg-green-500/[0.07] px-3.5 py-2.5 text-[13.5px] text-green-50 leading-relaxed whitespace-pre-wrap"
          style={{
            boxShadow: "inset 0 0 14px rgba(74, 222, 128, 0.05)",
          }}
        >
          <Markdown text={body} />
        </div>
        <div className="mt-1 flex items-center gap-2 text-[10px] text-ink-500">
          <span>{formatTime(ts)}</span>
          <button
            type="button"
            onClick={copy}
            aria-label="Copy reply"
            className="opacity-0 group-hover:opacity-100 inline-flex items-center gap-1 hover:text-ink-200 transition"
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
    <div className="flex flex-col items-end gap-1 animate-max-message-in">
      <div className="max-w-[80%] rounded-2xl rounded-tr-md border border-ink-700 bg-ink-800 px-3.5 py-2.5 text-[13.5px] text-white leading-relaxed whitespace-pre-wrap">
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
      className="flex items-start gap-2.5 animate-max-message-in"
      aria-label="Max is thinking"
    >
      <div className="pt-0.5">
        {/* frozen canvas snapshot + CSS breathe on the wrapper —
            the "thinking" pulse survives without a per-bubble rAF
            loop. */}
        <MaxOrb size={30} breathing live={false} frozen />
      </div>
      <div
        className="rounded-2xl rounded-tl-md border border-green-500/40 bg-green-500/[0.07] px-3.5 py-3 inline-flex items-center gap-1.5"
        style={{
          boxShadow: "inset 0 0 14px rgba(74, 222, 128, 0.05)",
        }}
      >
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
      className="block h-1.5 w-1.5 rounded-full bg-green-300"
      style={{
        animation: "max-think 1.1s ease-in-out infinite",
        animationDelay: `${delay}ms`,
        boxShadow: "0 0 5px rgba(74, 222, 128, 0.7)",
      }}
    />
  );
}

/* ─── Composer ─────────────────────────────────────────────────────
 * Auto-growing textarea (1 row → 5 rows max), Enter to send,
 * Shift+Enter for newline. Send button is dim until there's text;
 * brightens green when armed. */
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
      // Auto-grow: reset to natural height, then clamp to ~5 rows.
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
        className="shrink-0 border-t border-ink-700/60 px-3 py-3"
      >
        <div
          className={
            "flex items-end gap-2 rounded-2xl border bg-ink-900/60 px-3 py-2 transition " +
            (armed
              ? "border-green-500/55"
              : "border-ink-700 focus-within:border-ink-500")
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
            placeholder="Ask Max anything…"
            rows={1}
            className="flex-1 bg-transparent resize-none border-0 px-1 py-1.5 text-[13.5px] text-white placeholder:text-ink-500 focus:outline-none leading-[20px]"
            aria-label="Message Max"
            style={{ maxHeight: 120 }}
          />
          <button
            type="submit"
            disabled={!armed}
            aria-label="Send"
            className={
              "shrink-0 h-9 w-9 rounded-full inline-flex items-center justify-center transition active:scale-95 " +
              (armed
                ? "bg-green-400 text-black hover:bg-green-300"
                : "bg-ink-800 text-ink-500 cursor-not-allowed")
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
  // Wrap in forwardRef while keeping the internal name for stack
  // traces. Use a wrapper so the parent can pass `ref` directly
  // even though we're using a custom field name internally.
  const Wrapped = (
    props: Omit<Parameters<typeof C>[0], "forwardedRef"> & {
      ref?: React.RefObject<HTMLTextAreaElement | null>;
    }
  ) => {
    const { ref, ...rest } = props;
    return (
      <C
        {...rest}
        forwardedRef={ref ?? { current: null }}
      />
    );
  };
  Wrapped.displayName = "MaxComposer";
  return Wrapped;
})();

/* ─── Inline markdown — bold, italic, code, links ──────────────────
 * Tiny no-dependency renderer. Sigma's bubble already constrains
 * the text width, so we only need the inline formats Max actually
 * uses in his voice ($TICKER bold, `address` code, *italic*, and
 * raw URLs). Anything else renders as plain text. */
function Markdown({ text }: { text: string }) {
  const parts = renderInline(text);
  return <>{parts}</>;
}

function renderInline(text: string): React.ReactNode[] {
  const out: React.ReactNode[] = [];
  // Order matters: code → bold → italic → urls. Each pass is a
  // simple regex split that wraps matches in the right element.
  let segments: (string | React.ReactNode)[] = [text];

  // `code`
  segments = flatMap(segments, (seg, i) => {
    if (typeof seg !== "string") return [seg];
    const parts = seg.split(/(`[^`]+`)/g);
    return parts.map((p, j) =>
      p.startsWith("`") && p.endsWith("`") && p.length > 2 ? (
        <code
          key={`c-${i}-${j}`}
          className="px-1 py-0.5 rounded bg-black/60 border border-green-500/30 text-[12px] font-mono text-green-200"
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
      p.startsWith("*") &&
      p.endsWith("*") &&
      !p.startsWith("**") &&
      p.length > 2 ? (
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
          className="text-green-300 underline decoration-green-500/40 underline-offset-2 hover:decoration-green-300 transition"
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

/** Wrapper around the built-in `Array.prototype.flatMap` that
 *  preserves our original `(item, index)` callback shape. The
 *  generic signature is wider than the hand-rolled version below
 *  used to be — by typing both T and U as `React.ReactNode` at the
 *  call sites, TS stops trying to narrow U based on the union of
 *  the callback's two return branches (which previously surfaced
 *  as a "string|Element vs ReactNode" assignability error). */
function flatMap<T>(
  arr: T[],
  fn: (item: T, index: number) => T[]
): T[] {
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

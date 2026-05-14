// Tiny client-side sound effects for live-room interactions. We
// synthesize the chimes on the fly with the Web Audio API instead of
// shipping audio files — keeps the bundle slim, lets us tune the
// notes / envelope without round-tripping through an audio editor,
// and works in any modern browser. Every function in here is safe to
// call from event handlers; if Web Audio isn't available (SSR, very
// old browser, blocked by autoplay policy before the first user
// gesture) the call is a no-op.

let cachedAudioCtx: AudioContext | null = null;
function getAudioContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  if (cachedAudioCtx) return cachedAudioCtx;
  // Some browsers expose an `webkitAudioContext` prefix instead.
  const Ctor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext })
      .webkitAudioContext;
  if (!Ctor) return null;
  try {
    cachedAudioCtx = new Ctor();
    return cachedAudioCtx;
  } catch {
    return null;
  }
}

/* ── Speech synthesis (Web Speech API) ──────────────────────────────
 *
 * Used by the live-room "Read Super Chats aloud" feature. We don't
 * ship a TTS engine; we lean on the browser's built-in
 * SpeechSynthesis API which is universally available on iOS Safari,
 * Android Chrome, and every desktop browser. The only browser-side
 * gotcha is that getVoices() can return an empty array on the first
 * call (the voice list loads asynchronously); we expose
 * `whenVoicesReady()` to wait for it.
 *
 * We deliberately PREFER a British male voice. The exact voice names
 * vary by platform — "Daniel" / "Daniel (Enhanced)" on Apple,
 * "Google UK English Male" on Chrome, "Microsoft George" on
 * Windows — so we score every available voice against a small set
 * of name fragments and language tags and pick the best match.
 *
 * `speakSuperChat()` returns a controller with a `cancel()` method
 * so the caller can stop the readout when the host taps Σ replay or
 * navigates away.
 */

function getSynth(): SpeechSynthesis | null {
  if (typeof window === "undefined") return null;
  if (!("speechSynthesis" in window)) return null;
  return window.speechSynthesis;
}

/** Resolves to the voices array once voices are populated. Some
 *  browsers fire `voiceschanged` after the first paint. */
export function whenVoicesReady(): Promise<SpeechSynthesisVoice[]> {
  const synth = getSynth();
  if (!synth) return Promise.resolve([]);
  const initial = synth.getVoices();
  if (initial.length > 0) return Promise.resolve(initial);
  return new Promise((resolve) => {
    const onChange = () => {
      synth.removeEventListener("voiceschanged", onChange);
      resolve(synth.getVoices());
    };
    synth.addEventListener("voiceschanged", onChange);
    // Bail-out timer — some browsers never fire the event if the
    // initial list is genuinely empty.
    setTimeout(() => {
      synth.removeEventListener("voiceschanged", onChange);
      resolve(synth.getVoices());
    }, 1500);
  });
}

/** Score a voice against our British-male preference. Higher = better. */
function scoreBritishMaleVoice(v: SpeechSynthesisVoice): number {
  const name = v.name.toLowerCase();
  const lang = v.lang.toLowerCase();
  let score = 0;
  // Language tag — en-GB is the biggest signal.
  if (lang.startsWith("en-gb")) score += 50;
  else if (lang.startsWith("en")) score += 5;
  // Apple's "Daniel" is the canonical British male voice.
  if (name.includes("daniel")) score += 40;
  // Chrome's Google UK voices.
  if (name.includes("google uk english male")) score += 38;
  if (name.includes("uk english male")) score += 30;
  // Microsoft's George / Ryan are British males.
  if (name.includes("george")) score += 25;
  if (name.includes("ryan")) score += 22;
  // Generic male British names that some platforms ship.
  if (name.includes("oliver")) score += 20;
  if (name.includes("arthur")) score += 18;
  // Penalty for explicit female voices.
  if (
    name.includes("female") ||
    name.includes("kate") ||
    name.includes("serena") ||
    name.includes("samantha") ||
    name.includes("susan") ||
    name.includes("hazel") ||
    name.includes("victoria")
  ) {
    score -= 20;
  }
  // Slight bonus for "enhanced" (higher-quality Apple voices).
  if (name.includes("enhanced") || name.includes("premium")) score += 4;
  return score;
}

/** Pick the best British-male voice from the available list. Falls
 *  back to any en-GB voice, then any English voice, then null. */
export function pickBritishMaleVoice(
  voices: SpeechSynthesisVoice[]
): SpeechSynthesisVoice | null {
  if (voices.length === 0) return null;
  let bestScore = -Infinity;
  let best: SpeechSynthesisVoice | null = null;
  for (const v of voices) {
    const s = scoreBritishMaleVoice(v);
    if (s > bestScore) {
      bestScore = s;
      best = v;
    }
  }
  return best;
}

export interface SuperChatSpeechController {
  /** Cancels the in-flight utterance. Safe to call multiple times. */
  cancel: () => void;
  /** Resolves when the speech ENDS (whether finished or cancelled). */
  done: Promise<void>;
}

/**
 * Read a Super Chat aloud. Composes a friendly intro phrase
 * ("$25 super chat from @max — <message>") so the reader has clear
 * context before the message itself, and prefers a British male
 * voice when available.
 */
export function speakSuperChat(args: {
  amountUsd: number;
  username: string;
  message: string;
  /** When provided, called once the utterance starts. */
  onStart?: () => void;
  /** Called when the utterance ends (naturally or via cancel). */
  onEnd?: () => void;
}): SuperChatSpeechController {
  const synth = getSynth();
  if (!synth) {
    // No speech synthesis in this environment — fire onEnd
    // immediately so callers' fallback timers behave consistently.
    args.onEnd?.();
    return {
      cancel: () => {},
      done: Promise.resolve(),
    };
  }
  // Cancel any in-flight super chat reading first — we always read
  // the latest one, never queue them up. Stale readouts feel laggy.
  synth.cancel();

  const dollars = `$${args.amountUsd.toFixed(args.amountUsd % 1 === 0 ? 0 : 2)}`;
  const intro = `${dollars} super chat from ${args.username}`;
  const text = `${intro}. ${args.message}`;

  const utter = new SpeechSynthesisUtterance(text);
  // Slightly slower than default (1.0) — the natural pace lands
  // better in a live room and gives the host more space to react.
  utter.rate = 0.96;
  utter.pitch = 1.0;
  utter.volume = 1.0;

  let resolveDone: () => void = () => {};
  const done = new Promise<void>((r) => (resolveDone = r));

  utter.onstart = () => args.onStart?.();
  utter.onend = () => {
    args.onEnd?.();
    resolveDone();
  };
  utter.onerror = () => {
    args.onEnd?.();
    resolveDone();
  };

  // Voice pick — `getVoices()` may be empty on the first call after
  // page load, in which case the platform default voice (still
  // usually English) speaks instead. We try once synchronously, then
  // again after voices populate (but only if the utterance hasn't
  // already started).
  const trySetVoice = () => {
    const voices = synth.getVoices();
    const picked = pickBritishMaleVoice(voices);
    if (picked) {
      utter.voice = picked;
      // Force the lang tag to match the chosen voice — Safari
      // sometimes uses the lang field over the voice when both are
      // set, which can override our British pick with US English.
      utter.lang = picked.lang;
    }
  };
  trySetVoice();
  if (!utter.voice) {
    void whenVoicesReady().then(() => {
      // If the utterance is already speaking, don't yank the voice
      // mid-sentence — the platform default will finish.
      if (synth.speaking) return;
      trySetVoice();
    });
  }

  synth.speak(utter);

  return {
    cancel: () => {
      try {
        synth.cancel();
      } catch {
        /* ignore */
      }
    },
    done,
  };
}

/** Stop any in-flight speech immediately. Useful on unmount. */
export function cancelAllSpeech(): void {
  const synth = getSynth();
  if (!synth) return;
  try {
    synth.cancel();
  } catch {
    /* ignore */
  }
}

/**
 * Soft two-note ascending chime — meant for "speaker joined the
 * stage" / "request accepted" moments. Same vibe as X Spaces' join
 * sound: short, pleasant, not loud or attention-grabbing. Total
 * duration ~280ms.
 */
export function playSpeakerJoinedChime(): void {
  const ctx = getAudioContext();
  if (!ctx) return;
  // Resume if the AudioContext was suspended by autoplay policy
  // (happens when no user gesture has interacted with the page yet).
  if (ctx.state === "suspended") {
    void ctx.resume().catch(() => {});
  }

  const now = ctx.currentTime;
  // Two notes — perfect-fifth interval (E5 → B5, 659.25 → 987.77 Hz)
  // with the second note overlapping the first for a chord-like
  // ring. Sine waves keep it warm; the envelope below keeps it
  // short and unobtrusive.
  const notes = [
    { freq: 659.25, start: 0, dur: 0.18 },
    { freq: 987.77, start: 0.07, dur: 0.22 },
  ];

  for (const note of notes) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(note.freq, now + note.start);
    // Gentle ADSR — quick attack, slightly slower release, peak at
    // ~0.12 (subtle) so the chime doesn't compete with room audio.
    const t0 = now + note.start;
    const t1 = t0 + note.dur;
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.exponentialRampToValueAtTime(0.12, t0 + 0.025);
    gain.gain.exponentialRampToValueAtTime(0.0001, t1);
    osc.connect(gain).connect(ctx.destination);
    osc.start(t0);
    osc.stop(t1 + 0.02);
  }
}

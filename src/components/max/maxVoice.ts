// Max AI — speech synthesis helper.
//
// PRIMARY PATH — ElevenLabs (via the server-side proxy at
// `/api/max/speak`) for premium AI-companion-quality TTS. The
// ElevenLabs API key lives ONLY on the server (read from
// `process.env.ELEVENLABS_API_KEY` inside the route handler);
// no key material ever ships down to the browser. The proxy
// returns the synthesized MP3 audio, which this module decodes
// via the Web Audio API and plays through an
// `AudioBufferSourceNode`.
//
// FALLBACK PATH — `window.speechSynthesis` (browser TTS). If
// the ElevenLabs request fails for any reason (no API key set,
// upstream error, network failure, user offline, etc.) we
// silently fall back to the browser's own TTS so the awakening
// sequence always has a voice. The fallback uses a
// calm-British-male voice preference and the same 0.92 rate.
//
// The exported API is the same regardless of which path is in
// use:
//
//   - `speakText(text, events)` — speak `text`; ElevenLabs first,
//      browser TTS on failure. `events.onStart` / `onEnd` /
//      `onError` fire the same way for both paths so callers
//      (like the orb's `speaking` state) don't need to know.
//   - `cancelSpeech()` — cancel any in-flight utterance from
//      either path. Idempotent.
//   - `prewarmSpeech(text)` — kick off the ElevenLabs fetch +
//      decode immediately so a later `speakText` call for the
//      same text plays with zero network / decode latency. Used
//      by the awakening sequence to fetch the greeting line at
//      modal-open time so it's ready by the 4500ms playback
//      cue.
//   - `isVoiceAvailable()` — true iff the browser exposes the
//      Web Speech API. Kept for backward compatibility with the
//      existing modal mic-toggle gate.
//   - `setVoiceGate({ muted, privateMode })` — push the authoritative
//      silence state IN. See "THE SILENCE GATE" below: `speakText`
//      and `prewarmSpeech` consult it, so no caller can make Max
//      talk while he is muted or in private mode.
//   - `isVoiceSilenced()` / `getVoiceGate()` — read it back.
//
// NOTE ON LOGGING. This module used to print a build banner on
// import plus ~15 lines per utterance, including the FULL TEXT
// being spoken. That was debugging scaffolding for the ElevenLabs
// bring-up; it shipped. It is gone — errors now degrade silently
// to the browser-TTS fallback, which is what the fallback is for.

import { sayable } from "@/lib/max/identity";

/** Lifecycle callbacks supplied by the caller. All optional. */
export interface VoiceEvents {
  /** Fires when audible playback actually starts. Flips the orb
   *  into "talking" state in the modal. */
  onStart?: () => void;
  /** Fires when the utterance finishes naturally OR when it's
   *  cancelled via `cancelSpeech()`. Exactly once per
   *  successful `speakText` call. */
  onEnd?: () => void;
  /** Word-boundary hook. Currently only the browser-TTS path
   *  can emit these (the ElevenLabs path plays an opaque audio
   *  buffer). The modal doesn't use this — left as a hook. */
  onBoundary?: (charIndex: number) => void;
  /** Synthesis / playback failed. Treat as "no speech happened"
   *  and reset the orb. */
  onError?: () => void;
}

/** True if the browser has the Web Speech API. The modal uses
 *  this to gate the chat-reply mic toggle; the awakening
 *  greeting tries ElevenLabs first regardless. */
export function isVoiceAvailable(): boolean {
  return (
    typeof window !== "undefined" &&
    "speechSynthesis" in window &&
    "SpeechSynthesisUtterance" in window
  );
}

const ELEVENLABS_ENDPOINT = "/api/max/speak";

// ─── THE SILENCE GATE ───────────────────────────────────────
// WHY THIS LIVES HERE. Until now this module was a pure imperative
// speaker: hand it text and it talks, with no idea whether Max is
// muted or in private mode. Every call site was therefore trusted
// to check first — and one of them (the Super Chat read-aloud
// path) did not, so Max read super chats out loud while muted.
//
// A shared capability whose RULE lives in its callers only holds
// until someone adds a caller. Same class of bug as a reward bus
// that trusts each card to check a cooldown. So the gate is HERE:
// `speakText` consults it, and nothing that goes through this
// module can bypass it — including code written later.
//
// The UI does not ASK this module whether to speak; it TELLS this
// module the current state via `setVoiceGate`, and then speaks
// freely. That is the difference between "wiring the authoritative
// state in once" and "patching every caller with an if".

export interface VoiceGateState {
  /** Max's voice is muted — the room mute, or voice mode off. */
  muted: boolean;
  /** Private mode: the message is stage-only, so Max stays silent
   *  (he also must not REPLY to it, which the chat layer enforces —
   *  this is the belt to that braces). */
  privateMode: boolean;
}

const voiceGate: VoiceGateState = { muted: false, privateMode: false };

/** True when Max must stay silent right now. */
export function isVoiceSilenced(): boolean {
  return voiceGate.muted || voiceGate.privateMode;
}

/** Read the current gate (for a UI that wants to reflect it). */
export function getVoiceGate(): Readonly<VoiceGateState> {
  return { ...voiceGate };
}

/** Push the authoritative mute / private state into the voice layer.
 *
 *  Partial so a caller can own ONE axis without knowing the other:
 *  the room's mute button sets `muted`, the stage-chat visibility
 *  control sets `privateMode`, and neither has to know about the
 *  other's state.
 *
 *  ⚠️ TRANSITIONING INTO SILENCE CANCELS IN-FLIGHT SPEECH. Muting
 *  mid-sentence has to cut Max off, not let him finish the line —
 *  a mute that only prevents the NEXT utterance is not a mute. */
export function setVoiceGate(patch: Partial<VoiceGateState>): void {
  const wasSilenced = isVoiceSilenced();
  if (typeof patch.muted === "boolean") voiceGate.muted = patch.muted;
  if (typeof patch.privateMode === "boolean") {
    voiceGate.privateMode = patch.privateMode;
  }
  if (!wasSilenced && isVoiceSilenced()) cancelSpeech();
}

/** Playback gain applied to the decoded ElevenLabs audio. 1.0 =
 *  the buffer's natural level. 2.5 (~+8 dB) is the sweet spot
 *  for "louder than default but clean" — comfortably above the
 *  awakening swell, well below any clipping ceiling (ElevenLabs
 *  MP3 peaks sit around -3 to -6 dBFS, so 2.5× still leaves
 *  headroom). No EQ, no saturator, no limiter. */
const VOICE_GAIN = 2.5;

/** Duration (seconds) of the gain ramp at playback start. 30 ms
 *  is long enough that the volume eases in (avoids the "slammed
 *  to full gain" feel that was causing perceived rasp on the
 *  leading consonant) but short enough that no syllable is
 *  obviously faded. */
const VOICE_RAMP_SEC = 0.03;

// ─── Shared AudioContext ────────────────────────────────────
// One AudioContext, lazily created, reused for every ElevenLabs
// playback. Browsers cap the number of AudioContexts; sharing
// one keeps us well under that limit and avoids repeated
// allocation cost on each speak.

let sharedAudioContext: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  if (sharedAudioContext) return sharedAudioContext;
  const Ctor: typeof AudioContext | undefined =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext })
      .webkitAudioContext;
  if (!Ctor) return null;
  try {
    sharedAudioContext = new Ctor();
    return sharedAudioContext;
  } catch {
    return null;
  }
}

/** Inside a touch: a phone plays nothing until a touch has started a sound, and a
 *  microphone that was open in between can put it to sleep again. */
export function unlockVoice(): void {
  const ctx = getAudioContext();
  if (!ctx || ctx.state === "running") return;
  void ctx.resume().catch(() => {
    // Not inside a touch after all: the next one tries again.
  });
  const nothing = ctx.createBufferSource();
  nothing.buffer = ctx.createBuffer(1, 1, 22050);
  nothing.connect(ctx.destination);
  nothing.start(0);
}

// ─── Decoded-audio cache + in-flight dedupe ─────────────────
// Once we've fetched + decoded a line, hold the `AudioBuffer`
// in memory so subsequent plays (e.g. reboot, reopen) replay
// instantly with no network round-trip. Concurrent prewarm +
// speak calls for the same text share one in-flight fetch.

const decodedCache = new Map<string, AudioBuffer>();
const inflightFetches = new Map<string, Promise<AudioBuffer | null>>();

/** Cap on decoded lines held at once. Decoded PCM is BIG — roughly
 *  hundreds of KB per ten seconds of speech — and a voice-mode session
 *  is mostly unique replies, so an uncapped map grows for the life of
 *  the tab. This keeps the instant-replay win for the lines that
 *  actually repeat (the awakening greeting, canned responses) while
 *  bounding the heap. LRU, not FIFO: a hit re-inserts the key so a
 *  frequently replayed line is never the eviction victim. */
const MAX_DECODED_LINES = 24;

async function fetchAndDecode(
  cleaned: string
): Promise<AudioBuffer | null> {
  const cached = decodedCache.get(cleaned);
  if (cached) {
    // Re-inserting moves the key to the end of the Map's insertion
    // order — that ordering IS the recency list the eviction reads.
    decodedCache.delete(cleaned);
    decodedCache.set(cleaned, cached);
    return cached;
  }
  const inflight = inflightFetches.get(cleaned);
  if (inflight) return inflight;
  const ctx = getAudioContext();
  // No Web Audio in this environment → the caller falls back to browser TTS.
  if (!ctx) return null;

  const promise = (async (): Promise<AudioBuffer | null> => {
    try {
      const res = await fetch(ELEVENLABS_ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: cleaned }),
      });
      // Any non-OK (503 no key, 502 upstream, 400/413 bad input, 404 route
      // missing) resolves to null so the caller falls back to browser TTS.
      if (!res.ok) return null;
      const data = await res.arrayBuffer();
      const buffer = await ctx.decodeAudioData(data);
      decodedCache.set(cleaned, buffer);
      while (decodedCache.size > MAX_DECODED_LINES) {
        const lru = decodedCache.keys().next().value;
        if (lru === undefined) break;
        decodedCache.delete(lru);
      }
      return buffer;
    } catch {
      // Network / decode failure — fall back rather than go mute.
      return null;
    } finally {
      inflightFetches.delete(cleaned);
    }
  })();
  inflightFetches.set(cleaned, promise);
  return promise;
}

// ─── Currently-playing source tracking ──────────────────────
// `cancelSpeech` needs handles to stop active playback and tear
// down each node in the chain. We keep the source, the gain,
// AND the synthetic onEnd dispatcher stashed so cancel fires
// onEnd synchronously without double-firing if the natural
// `onended` event happens to land at the same moment, and so
// every node is disconnected cleanly (no GC leak).

let currentSource: AudioBufferSourceNode | null = null;
let currentGain: GainNode | null = null;
let currentDispatchEnd: (() => void) | null = null;

// ─── Public API ─────────────────────────────────────────────

/** Pre-warm: fire the fetch + decode for `text` immediately so
 *  a later `speakText(text)` plays with zero latency. Idempotent
 *  — calls for the same text share one in-flight fetch and the
 *  result is cached. Safe to call from non-gesture contexts;
 *  errors are swallowed (we just won't have a pre-warmed buffer
 *  and `speakText` will fetch on demand or fall back). */
export function prewarmSpeech(text: string): void {
  if (typeof window === "undefined") return;
  // Gated too, for two reasons. The weak one: there is no point paying for a
  // synthesis that cannot play. The REAL one: prewarming POSTs the text to the
  // ElevenLabs proxy, and a private note is stage-only by definition — it must
  // not leave the app to be synthesized by a third party just because someone
  // might unmute later.
  if (isVoiceSilenced()) return;
  const cleaned = cleanForSpeech(text);
  if (cleaned.length === 0) return;
  // Fire-and-forget. fetchAndDecode handles all errors internally.
  void fetchAndDecode(cleaned);
}

/** Speaks the given text. Tries ElevenLabs first via the server
 *  proxy; falls back to browser TTS on any error. Cancels any
 *  in-flight playback first so calls don't queue up. */
export async function speakText(
  text: string,
  events: VoiceEvents = {}
): Promise<void> {
  // ⚠️ THE GATE — first thing, before any work. Muted or private →
  // Max stays silent. `onEnd` still fires so a caller that flips an
  // orb into "talking" on start and back on end does not get stuck
  // in the talking state; from the caller's point of view the
  // utterance simply completed instantly.
  if (isVoiceSilenced()) {
    events.onEnd?.();
    return;
  }

  const cleaned = cleanForSpeech(text);
  if (cleaned.length === 0) {
    events.onEnd?.();
    return;
  }

  // Cancel anything already playing so a rapid sequence of
  // speaks gracefully replaces rather than queues.
  cancelSpeech();

  // Primary path: ElevenLabs via Web Audio.
  const buffer = await fetchAndDecode(cleaned);

  // ⚠️ RE-CHECK AFTER THE AWAIT. The fetch + decode is a network
  // round-trip, so the host can hit mute WHILE it is in flight. The
  // gate at the top was true-when-asked but stale by now, and
  // `cancelSpeech()` from setVoiceGate cannot stop playback that has
  // not started yet — so without this, muting during the fetch still
  // produces a sentence a moment later.
  if (isVoiceSilenced()) {
    events.onEnd?.();
    return;
  }

  if (buffer) {
    const ctx = getAudioContext();
    if (ctx) {
      try {
        if (ctx.state === "suspended") await ctx.resume();
      } catch {
        /* best-effort; we'll still attempt playback */
      }

      // Build the playback graph:  source → gain → destination.
      // Clean and unprocessed — no EQ, no saturator, no limiter.
      // The voice carries its own character from ElevenLabs;
      // everything we add after is just loudness, not tone.
      // A short linear ramp on the gain at start (VOICE_RAMP_SEC)
      // eases the volume in instead of snapping straight to
      // full gain — the snap was being perceived as "raspy" on
      // the leading consonant.
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      const startAt = ctx.currentTime;

      const gainNode = ctx.createGain();
      gainNode.gain.setValueAtTime(0, startAt);
      gainNode.gain.linearRampToValueAtTime(
        VOICE_GAIN,
        startAt + VOICE_RAMP_SEC
      );

      source.connect(gainNode);
      gainNode.connect(ctx.destination);

      // Single-fire onEnd guard — protects against the rare
      // case where both `onended` and `cancelSpeech` fire.
      let ended = false;
      const dispatchEnd = (): void => {
        if (ended) return;
        ended = true;
        try {
          gainNode.disconnect();
        } catch {
          /* already disconnected */
        }
        if (currentSource === source) {
          currentSource = null;
          currentGain = null;
          currentDispatchEnd = null;
        }
        events.onEnd?.();
      };
      source.onended = dispatchEnd;
      currentSource = source;
      currentGain = gainNode;
      currentDispatchEnd = dispatchEnd;

      // `onStart` fires synchronously here — Web Audio playback
      // is essentially immediate (sample-accurate), so there's
      // no warm-up gap to wait through like with browser TTS.
      events.onStart?.();
      try {
        source.start(0);
      } catch {
        ended = true;
        if (currentSource === source) {
          currentSource = null;
          currentGain = null;
          currentDispatchEnd = null;
        }
        events.onError?.();
      }
      return;
    }
  }

  // Fallback: browser TTS (ElevenLabs unreachable — no key, upstream
  // error, offline, or no Web Audio in this environment).
  await speakViaBrowserTTS(cleaned, events);
}

/** Cancels any in-flight utterance, ElevenLabs OR browser TTS.
 *  Synthetic `onEnd` fires on the cancelled utterance so the
 *  orb's "speaking" state resets cleanly. Safe to call when
 *  nothing is speaking — no-op. */
export function cancelSpeech(): void {
  // Stop browser TTS.
  if (typeof window !== "undefined" && "speechSynthesis" in window) {
    try {
      window.speechSynthesis.cancel();
    } catch {
      /* ignore */
    }
  }
  // Stop ElevenLabs playback.
  if (currentSource) {
    const source = currentSource;
    const gainNode = currentGain;
    const dispatchEnd = currentDispatchEnd;
    currentSource = null;
    currentGain = null;
    currentDispatchEnd = null;
    try {
      // Clear onended first so stop() doesn't trigger the
      // natural event in addition to our manual dispatch below.
      source.onended = null;
      source.stop(0);
      source.disconnect();
    } catch {
      /* already stopped / disconnected — fine */
    }
    try {
      gainNode?.disconnect();
    } catch {
      /* already disconnected */
    }
    // Fire onEnd manually since we cleared the native handler.
    dispatchEnd?.();
  }
}

// ─── Browser TTS fallback ───────────────────────────────────
// Used only when ElevenLabs is unreachable. Same calm British
// male preference + 0.92 rate as the previous standalone
// implementation so the fallback still sounds appropriate.

let cachedVoices: SpeechSynthesisVoice[] | null = null;

function loadVoices(): Promise<SpeechSynthesisVoice[]> {
  return new Promise((resolve) => {
    if (!isVoiceAvailable()) {
      resolve([]);
      return;
    }
    const synth = window.speechSynthesis;
    const initial = synth.getVoices();
    if (initial.length > 0) {
      cachedVoices = initial;
      resolve(initial);
      return;
    }
    let resolved = false;
    function handler(): void {
      if (resolved) return;
      resolved = true;
      const v = synth.getVoices();
      cachedVoices = v;
      synth.removeEventListener("voiceschanged", handler);
      resolve(v);
    }
    synth.addEventListener("voiceschanged", handler);
    window.setTimeout(() => {
      if (resolved) return;
      resolved = true;
      synth.removeEventListener("voiceschanged", handler);
      cachedVoices = synth.getVoices();
      resolve(cachedVoices);
    }, 600);
  });
}

function pickVoice(
  voices: SpeechSynthesisVoice[]
): SpeechSynthesisVoice | null {
  if (voices.length === 0) return null;

  const lower = (s: string): string => s.toLowerCase();
  const premiumRe = /premium|enhanced|neural|natural|online/i;
  const BRITISH_MALE_HINTS = [
    "daniel",
    "oliver",
    "james",
    "george",
    "arthur",
    "reed",
    "tom",
    "uk english male",
    "british english male",
  ];
  const US_MALE_HINTS = [
    "alex",
    "aaron",
    "fred",
    "david",
    "mark",
    "guy",
    "evan",
    "matthew",
    "michael",
    "us english male",
    "american english male",
  ];
  const FEMALE_HINTS = [
    "samantha",
    "karen",
    "victoria",
    "allison",
    "susan",
    "princess",
    "vicki",
    "veena",
    "tessa",
    "moira",
    "fiona",
    "serena",
    "ava",
    "zoe",
    "ella",
    "emily",
    "kate",
    "kathy",
    "female",
  ];
  const looksFemale = (v: SpeechSynthesisVoice): boolean =>
    FEMALE_HINTS.some((h) => lower(v.name).includes(h));
  const matchesHint = (
    v: SpeechSynthesisVoice,
    hints: ReadonlyArray<string>
  ): boolean => hints.some((h) => lower(v.name).includes(h));

  const enGB = voices.filter((v) => /^en[-_]GB/i.test(v.lang));
  const enUS = voices.filter((v) => /^en[-_]US/i.test(v.lang));
  const enAU = voices.filter((v) => /^en[-_]AU/i.test(v.lang));
  const en = voices.filter((v) => /^en/i.test(v.lang));

  const pickHintedMale = (
    pool: ReadonlyArray<SpeechSynthesisVoice>,
    hints: ReadonlyArray<string>
  ): SpeechSynthesisVoice | null => {
    const candidates = pool.filter(
      (v) => matchesHint(v, hints) && !looksFemale(v)
    );
    if (candidates.length === 0) return null;
    return (
      candidates.find((v) => premiumRe.test(v.name)) ?? candidates[0]
    );
  };
  const pickAnyMale = (
    pool: ReadonlyArray<SpeechSynthesisVoice>
  ): SpeechSynthesisVoice | null => {
    const candidates = pool.filter((v) => !looksFemale(v));
    if (candidates.length === 0) return null;
    return (
      candidates.find((v) => premiumRe.test(v.name)) ?? candidates[0]
    );
  };

  return (
    pickHintedMale(enGB, BRITISH_MALE_HINTS) ??
    pickAnyMale(enGB) ??
    pickHintedMale(enUS, US_MALE_HINTS) ??
    pickAnyMale(enUS) ??
    pickAnyMale(enAU) ??
    pickAnyMale(en) ??
    en[0] ??
    voices[0]
  );
}

function cleanForSpeech(text: string): string {
  return sayable(text)
    .replace(/```[\s\S]*?```/g, (m) => m.replace(/`/g, ""))
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/\*([^*]+)\*/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

async function speakViaBrowserTTS(
  cleaned: string,
  events: VoiceEvents
): Promise<void> {
  if (!isVoiceAvailable()) {
    events.onError?.();
    return;
  }
  const synth = window.speechSynthesis;

  synth.cancel();
  try {
    synth.resume();
  } catch {
    /* not all UAs support resume() */
  }
  await new Promise<void>((r) => setTimeout(r, 50));

  const voices = cachedVoices ?? (await loadVoices());

  // ⚠️ LAST GATE CHECK. Getting here costs a 50ms settle plus, on a cold
  // browser, up to 600ms inside loadVoices() waiting for `voiceschanged`.
  // That is a wide window for the host to hit mute, and unlike the
  // ElevenLabs path there is no started node for cancelSpeech() to stop —
  // the utterance does not exist yet. So check immediately before speaking.
  if (isVoiceSilenced()) {
    events.onEnd?.();
    return;
  }

  const voice = pickVoice(voices);

  const utterance = new SpeechSynthesisUtterance(cleaned);
  if (voice) utterance.voice = voice;
  utterance.rate = 0.92;
  utterance.pitch = 1.0;
  utterance.volume = 1.0;

  utterance.onstart = () => events.onStart?.();
  utterance.onend = () => events.onEnd?.();
  utterance.onerror = () => events.onError?.();
  utterance.onboundary = (e) => {
    if (e.name === "word") events.onBoundary?.(e.charIndex);
  };

  try {
    synth.resume();
  } catch {
    /* ignore */
  }
  synth.speak(utterance);
}

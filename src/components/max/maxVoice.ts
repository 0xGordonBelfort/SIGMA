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

// Module-load marker. Fires ONCE when this file is first imported
// by the browser. If you don't see this in the console after a
// fresh reload, you're running stale code — hard-reload the page
// (Cmd+Shift+R / Ctrl+Shift+F5) and/or restart the dev server.
const MAXVOICE_BUILD_ID = "elevenlabs-v7-clean-quiet";
// eslint-disable-next-line no-console
if (typeof window !== "undefined") {
  console.log(
    `%c[maxVoice] MODULE LOADED — build: ${MAXVOICE_BUILD_ID}`,
    "color: #10b981; font-weight: bold;"
  );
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

// ─── Decoded-audio cache + in-flight dedupe ─────────────────
// Once we've fetched + decoded a line, hold the `AudioBuffer`
// in memory so subsequent plays (e.g. reboot, reopen) replay
// instantly with no network round-trip. Concurrent prewarm +
// speak calls for the same text share one in-flight fetch.

const decodedCache = new Map<string, AudioBuffer>();
const inflightFetches = new Map<string, Promise<AudioBuffer | null>>();

async function fetchAndDecode(
  cleaned: string
): Promise<AudioBuffer | null> {
  // eslint-disable-next-line no-console
  console.log("[maxVoice] fetchAndDecode entered", {
    chars: cleaned.length,
    origin: typeof window !== "undefined" ? window.location.origin : "(no window)",
    endpoint: ELEVENLABS_ENDPOINT,
    resolvedUrl:
      typeof window !== "undefined"
        ? new URL(ELEVENLABS_ENDPOINT, window.location.origin).toString()
        : "(no window)",
  });
  const cached = decodedCache.get(cleaned);
  if (cached) {
    // eslint-disable-next-line no-console
    console.log("[maxVoice] cache hit", { chars: cleaned.length });
    return cached;
  }
  const inflight = inflightFetches.get(cleaned);
  if (inflight) {
    // eslint-disable-next-line no-console
    console.log("[maxVoice] joining inflight fetch", {
      chars: cleaned.length,
    });
    return inflight;
  }
  const ctx = getAudioContext();
  if (!ctx) {
    // eslint-disable-next-line no-console
    console.log(
      "[maxVoice] fetchAndDecode aborting — no AudioContext available. " +
        "This happens before the fetch goes out, so the server won't see a request."
    );
    return null;
  }

  const promise = (async (): Promise<AudioBuffer | null> => {
    try {
      // eslint-disable-next-line no-console
      console.log("[maxVoice] fetching from ElevenLabs proxy", {
        url: ELEVENLABS_ENDPOINT,
        chars: cleaned.length,
      });
      const res = await fetch(ELEVENLABS_ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: cleaned }),
      });
      if (!res.ok) {
        // Try to extract a useful error body from the proxy so
        // we can see whether the failure was: missing env var
        // (503), upstream ElevenLabs error (502, with detail),
        // bad input (400), text too long (413), or a route-not-
        // found (404 — would mean the API route didn't compile
        // or the dev server didn't pick it up).
        let bodyText = "";
        try {
          bodyText = await res.text();
        } catch {
          /* ignore — best-effort error context */
        }
        // eslint-disable-next-line no-console
        console.log("[maxVoice] proxy non-OK — falling back", {
          status: res.status,
          statusText: res.statusText,
          contentType: res.headers.get("content-type"),
          body: bodyText.slice(0, 500),
        });
        return null;
      }
      const data = await res.arrayBuffer();
      // eslint-disable-next-line no-console
      console.log("[maxVoice] decoding proxy response", {
        bytes: data.byteLength,
        contentType: res.headers.get("content-type"),
        cacheStatus: res.headers.get("x-voice-cache"),
      });
      const buffer = await ctx.decodeAudioData(data);
      decodedCache.set(cleaned, buffer);
      // eslint-disable-next-line no-console
      console.log("[maxVoice] decoded + cached", {
        duration: buffer.duration,
        sampleRate: buffer.sampleRate,
        channels: buffer.numberOfChannels,
      });
      return buffer;
    } catch (e) {
      // eslint-disable-next-line no-console
      console.log("[maxVoice] fetch/decode threw — falling back", {
        error: e instanceof Error ? e.message : String(e),
        name: e instanceof Error ? e.name : undefined,
      });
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
  // BRIGHT, IMPOSSIBLE-TO-MISS log at the first line of speakText.
  // If you don't see this when the modal speaks, the function
  // isn't being called at all — bug is upstream in MaxAIModal.
  // eslint-disable-next-line no-console
  console.log(
    `%c[maxVoice] ▶ speakText ENTERED  (build: ${MAXVOICE_BUILD_ID})`,
    "color: white; background: #059669; font-weight: bold; padding: 2px 6px; border-radius: 3px;",
    { text }
  );
  const cleaned = cleanForSpeech(text);
  // eslint-disable-next-line no-console
  console.log("[maxVoice] cleaned text", {
    raw: text,
    cleaned,
    cleanedLength: cleaned.length,
  });
  if (cleaned.length === 0) {
    // eslint-disable-next-line no-console
    console.log("[maxVoice] EXITING EARLY — cleaned text is empty");
    events.onEnd?.();
    return;
  }

  // Cancel anything already playing so a rapid sequence of
  // speaks gracefully replaces rather than queues.
  cancelSpeech();
  // eslint-disable-next-line no-console
  console.log(
    "[maxVoice] about to call fetchAndDecode → expecting next log to be " +
      "'[maxVoice] fetchAndDecode entered'. If you don't see it, this " +
      "module's fetchAndDecode reference is somehow broken."
  );

  // Primary path: ElevenLabs via Web Audio.
  const buffer = await fetchAndDecode(cleaned);
  // eslint-disable-next-line no-console
  console.log("[maxVoice] fetchAndDecode returned", {
    bufferReceived: buffer !== null,
    bufferDuration: buffer?.duration,
  });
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

      // eslint-disable-next-line no-console
      console.log("[maxVoice] playback graph built", {
        VOICE_GAIN,
        chain: "source → gain → destination",
        ctxState: ctx.state,
        ctxSampleRate: ctx.sampleRate,
        bufferDurationSec: buffer.duration,
        bufferNumChannels: buffer.numberOfChannels,
      });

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

      // eslint-disable-next-line no-console
      console.log("[maxVoice] starting ElevenLabs playback", {
        duration: buffer.duration,
        gainValueRightBeforeStart: gainNode.gain.value,
      });
      // `onStart` fires synchronously here — Web Audio playback
      // is essentially immediate (sample-accurate), so there's
      // no warm-up gap to wait through like with browser TTS.
      events.onStart?.();
      try {
        source.start(0);
        // Read gain again 50ms after starting — by then the
        // 8ms ramp should be complete and gain should equal
        // VOICE_GAIN. If it doesn't, automation didn't apply.
        window.setTimeout(() => {
          // eslint-disable-next-line no-console
          console.log("[maxVoice] gain value 50ms after start", {
            value: gainNode.gain.value,
            expected: VOICE_GAIN,
          });
        }, 50);
      } catch (e) {
        // eslint-disable-next-line no-console
        console.log("[maxVoice] source.start threw", e);
        ended = true;
        if (currentSource === source) {
          currentSource = null;
          currentDispatchEnd = null;
        }
        events.onError?.();
      }
      return;
    }
  }

  // Fallback: browser TTS.
  // eslint-disable-next-line no-console
  console.log(
    "[maxVoice] falling back to browser TTS — ElevenLabs path " +
      "returned no buffer. Look ABOVE this log in the console for " +
      "the actual reason: 'proxy non-OK' (server returned an error), " +
      "'fetch/decode threw' (network or decode error), 'no AudioContext " +
      "available' (env can't host Web Audio), or absence of " +
      "'fetchAndDecode entered' entirely (speakText never called us)."
  );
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
  return text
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

"use client";

// The three ways a held button listens: a recording for the server, the phone's own ear where the
// server can't make one out, and a practice run's, which hears nothing. Each is open while the
// button is held and not a moment longer.

import { loudness, recordType } from "./talkRules";

export type Heard = { audio: Blob } | { words: string };

export interface Ear {
  /** Closed. What was heard, where it is kept and there was anything. */
  stop(keep: boolean): Promise<Heard | null>;
}

export interface Hearing {
  /** How loud it is, 0 to 1, as often as the screen is drawn. */
  level: (level: number) => void;
  /** The words so far, where the phone makes them out itself. */
  words: (words: string) => void;
  /** It broke off: the browser's name for why (talkRules.micWords). */
  broke: (name: string) => void;
}

/** What is thrown has the browser's own name for it. */
const named = (name: string) => Object.assign(new Error(name), { name });
const nap = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

async function microphone(): Promise<MediaStream> {
  if (!navigator.mediaDevices?.getUserMedia) throw named("SecurityError");
  return navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
}
const close = (stream: MediaStream) => stream.getTracks().forEach((t) => t.stop());

/** How loud the microphone hears, until it is told to stop. */
function meter(stream: MediaStream, level: (level: number) => void): () => void {
  const Context = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Context) return () => {};
  let frame = 0;
  let sound: AudioContext | null = null;
  try {
    sound = new Context();
    // It can begin asleep: the phone's question took the touch it would have begun with.
    void sound.resume().catch(() => {
      // Not now: the ring stays still, and it is recorded all the same.
    });
    const ear = sound.createAnalyser();
    ear.fftSize = 512;
    sound.createMediaStreamSource(stream).connect(ear);
    const samples = new Uint8Array(ear.fftSize);
    const read = () => {
      ear.getByteTimeDomainData(samples);
      level(loudness(samples));
      frame = requestAnimationFrame(read);
    };
    read();
  } catch {
    // No sound to measure with: it is recorded all the same, and the ring only breathes.
  }
  return () => {
    cancelAnimationFrame(frame);
    level(0);
    void sound?.close().catch(() => {
      // It was closed already.
    });
  };
}

export async function recorder(on: Hearing): Promise<Ear> {
  const stream = await microphone();
  try {
    const type = recordType(/^apple/i.test(navigator.vendor), (t) => MediaRecorder.isTypeSupported(t));
    // Speech: more than this is only slower to send.
    const tape = new MediaRecorder(stream, { ...(type ? { mimeType: type } : {}), audioBitsPerSecond: 64_000 });
    const parts: Blob[] = [];
    tape.ondataavailable = (e) => {
      if (e.data.size > 0) parts.push(e.data);
    };
    const ended = new Promise<void>((r) => {
      tape.onstop = () => r();
      tape.onerror = () => r();
    });
    tape.start();
    const quiet = meter(stream, on.level);
    return {
      async stop(keep) {
        quiet();
        if (tape.state !== "inactive") tape.stop();
        // The last piece comes with the end of it. The microphone is closed whatever comes.
        await Promise.race([ended, nap(1_000)]);
        close(stream);
        const audio = new Blob(parts, { type: tape.mimeType || type || "audio/mp4" });
        return keep && audio.size > 0 ? { audio } : null;
      },
    };
  } catch (e) {
    close(stream);
    throw e;
  }
}

/** The browser's own recogniser, as far as it is used here. */
interface Results {
  results: ArrayLike<ArrayLike<{ transcript: string }>>;
}
interface Recogniser {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onstart: (() => void) | null;
  onresult: ((e: Results) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}
type Recognisers = { SpeechRecognition?: new () => Recogniser; webkitSpeechRecognition?: new () => Recogniser };
/** All of it so far: each answer has every word since the start. */
const said = (e: Results) =>
  Array.from(e.results, (r) => r[0].transcript.trim())
    .join(" ")
    .trim();

/** The phone asks about the microphone by itself only once: some browsers' recognisers don't ask, and
 *  say no (lib/max/useStageVoice has that in full). */
let allowed = false;

export async function ownEar(on: Hearing): Promise<Ear> {
  const { SpeechRecognition, webkitSpeechRecognition } = window as unknown as Recognisers;
  const Own = SpeechRecognition ?? webkitSpeechRecognition;
  if (!Own) throw named("NotSupportedError");
  if (!allowed) {
    close(await microphone());
    allowed = true;
  }
  const ear = new Own();
  ear.continuous = true;
  ear.interimResults = true;
  ear.lang = "en-US";
  let words = "";
  let open = false;
  let over = () => {};
  const ended = new Promise<void>((r) => (over = r));
  // It doesn't say how loud it is. What shows that it hears is every word, as it comes.
  let calm: ReturnType<typeof setTimeout> | undefined;
  const beat = (level: number) => {
    clearTimeout(calm);
    on.level(level);
    if (level > 0.2) calm = setTimeout(() => on.level(0.2), 240);
  };
  ear.onresult = (e) => {
    words = said(e);
    beat(0.75);
    on.words(words);
  };
  await new Promise<void>((started, no) => {
    ear.onstart = () => {
      open = true;
      started();
    };
    ear.onerror = ({ error }) => {
      // Nobody spoke: that is told by there being no words.
      if (error === "no-speech" || error === "aborted") return;
      if (open) on.broke(error);
      else no(named(error));
    };
    ear.onend = () => {
      over();
      no(named("aborted"));
    };
    ear.start();
  });
  beat(0.2);
  return {
    async stop(keep) {
      // Nothing that still comes in moves anything on the screen.
      ear.onresult = (e) => void (words = said(e));
      beat(0);
      if (!keep) {
        ear.abort();
        return null;
      }
      ear.stop();
      // The last words are made out after the end of them.
      await Promise.race([ended, nap(2_500)]);
      return words ? { words } : null;
    },
  };
}

/** A practice run's: it opens as a microphone would, and moves as a voice does. */
export async function noEar(on: Hearing): Promise<Ear> {
  await nap(120);
  const began = performance.now();
  const beat = setInterval(() => {
    const t = (performance.now() - began) / 1000;
    on.level(0.45 + 0.25 * Math.sin(t * 9) + 0.2 * Math.sin(t * 23));
  }, 50);
  return {
    async stop(keep) {
      clearInterval(beat);
      on.level(0);
      return keep ? { audio: new Blob([]) } : null;
    },
  };
}

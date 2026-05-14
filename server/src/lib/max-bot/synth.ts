// Max-bot voice synthesis pipeline.
//
// Input: a text string the orchestrator wants Max to say.
// Output: 48 kHz mono int16 PCM frames, ready to push into a
// LiveKit AudioSource.
//
// Pipeline:
//
//   text  ──►  ElevenLabs streaming TTS (MP3, chunked)
//           ──►  ffmpeg subprocess (MP3 decode + resample to 48kHz
//                mono s16le)
//           ──►  20ms / 960-sample int16 AudioChunks
//           ──►  yielded to MaxBot.playUtterance, which feeds them
//                into the LiveKit AudioSource one at a time
//
// Why this shape:
//
//   • Streaming end-to-end. We don't accumulate the full MP3 then
//     decode; we pipe ElevenLabs's response chunked into ffmpeg's
//     stdin, read PCM from ffmpeg's stdout chunked, and yield
//     frames as soon as 1920 bytes (one frame's worth) are
//     available. First audio arrives at LiveKit in ~ElevenLabs
//     TTFB + ~50ms of decode latency, not (TTFB + full decode).
//
//   • Real-time paced. After each yield we await 20ms so the
//     generator emits at the audio's own playback rate. Without
//     that pace the entire utterance would queue up in LiveKit's
//     send buffer in one burst, and an abort signal mid-utterance
//     would arrive too late to interrupt — audio that's already
//     been handed off to LiveKit is already in flight to remote
//     participants. With pacing, abort interrupts within ~20ms.
//
//   • Per-utterance ffmpeg process. Each speak() call spawns its
//     own ffmpeg. Resource-cheap (the process exits when stdin
//     closes), and avoids the state management complexity of
//     keeping a long-running ffmpeg piped per bot.
//
//   • Graceful degradation. If `ELEVENLABS_API_KEY` is empty, we
//     yield silence frames instead of throwing. This lets the
//     audio scaffold be tested end-to-end (track publish, queue,
//     abort, drain) without an ElevenLabs roundtrip — useful for
//     CI and for sanity checks on the LiveKit side after deploy.
//
// Environment:
//
//   ELEVENLABS_API_KEY   required for real synth (silence fallback otherwise)
//   MAX_BOT_VOICE_ID     optional — defaults to George (JBFqnCBsd6RMkjVDRZzb)
//   MAX_BOT_VOICE_GAIN   optional — linear multiplier on int16 samples (defaults to 1.0)

import { Buffer } from "node:buffer";
import { spawn } from "node:child_process";
import { Readable } from "node:stream";
import ffmpegPath from "ffmpeg-static";

/** Sample rate every chunk MUST be in. LiveKit's Opus encoder
 *  prefers 48kHz; ffmpeg handles the resample from ElevenLabs's
 *  native rate. */
export const SAMPLE_RATE_HZ = 48_000;

/** Mono. Stereo would double bandwidth for no benefit on a
 *  single-speaker voice. */
export const CHANNELS = 1;

/** Frame length in samples. 20ms at 48kHz = 960 samples. Matches
 *  LiveKit's preferred Opus frame duration so the encoder doesn't
 *  have to repacket. */
export const SAMPLES_PER_FRAME = 960;

/** Bytes per frame: int16 mono = 2 bytes/sample × 960 samples. */
const FRAME_BYTES = SAMPLES_PER_FRAME * 2;

/** ElevenLabs default voice — "George" stock voice. Same value used
 *  by the Next.js /api/max/speak proxy for the in-modal Max preview,
 *  so the in-browser-test and the in-room voice match. */
const DEFAULT_VOICE_ID = "JBFqnCBsd6RMkjVDRZzb";

/** Multilingual model — same as /api/max/speak. */
const ELEVENLABS_MODEL = "eleven_multilingual_v2";

/** One frame of audio handed to LiveKit. `data` is little-endian
 *  int16 PCM — i.e. `data.length === SAMPLES_PER_FRAME * 2` bytes
 *  for mono. */
export interface AudioChunk {
  data: Buffer;
  sampleRate: number;
  channels: number;
  samples: number;
}

export interface SynthesizeOpts {
  /** Cancellation handle — the orchestrator can abort mid-speak
   *  (e.g. when a host hits "mute Max" or a follow-up mention
   *  supersedes the in-flight reply). When fired, the generator
   *  closes ElevenLabs's fetch, kills the ffmpeg process, and
   *  exits cleanly. */
  signal?: AbortSignal;
}

// ── env readers (re-read per call so a live config edit takes effect
//    without restarting the worker) ───────────────────────────────

function getApiKey(): string | null {
  const v = process.env.ELEVENLABS_API_KEY?.trim();
  return v && v.length > 0 ? v : null;
}

function getVoiceId(): string {
  const v = process.env.MAX_BOT_VOICE_ID?.trim();
  return v && v.length > 0 ? v : DEFAULT_VOICE_ID;
}

function getGain(): number {
  const raw = process.env.MAX_BOT_VOICE_GAIN?.trim();
  if (!raw) return 1.0;
  const n = parseFloat(raw);
  if (!Number.isFinite(n) || n <= 0) return 1.0;
  return n;
}

// ── helpers ──────────────────────────────────────────────────────

/** In-place int16 amplitude scaling with saturation clipping. Used
 *  when MAX_BOT_VOICE_GAIN is set to something other than 1.0. */
function applyGain(frame: Buffer, gain: number): void {
  if (gain === 1.0) return;
  for (let i = 0; i < frame.length; i += 2) {
    const sample = frame.readInt16LE(i);
    let scaled = Math.round(sample * gain);
    if (scaled > 32767) scaled = 32767;
    else if (scaled < -32768) scaled = -32768;
    frame.writeInt16LE(scaled, i);
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Build the consumer-facing chunk wrapper from a 1920-byte PCM
 *  buffer. The buffer MUST be a standalone copy (not a view into a
 *  larger buffer) because the consumer constructs an Int16Array
 *  view over it AND keeps the reference across iteration ticks. */
function makeChunk(data: Buffer): AudioChunk {
  return {
    data,
    sampleRate: SAMPLE_RATE_HZ,
    channels: CHANNELS,
    samples: SAMPLES_PER_FRAME,
  };
}

/** Silence fallback generator — emits N ms of silence frames. Used
 *  when ELEVENLABS_API_KEY is missing so the audio scaffold is
 *  testable end-to-end without an upstream synth dependency. */
async function* silenceFrames(
  ms: number,
  opts: SynthesizeOpts
): AsyncGenerator<AudioChunk, void, void> {
  const silence = Buffer.alloc(FRAME_BYTES);
  const total = Math.ceil((ms / 1000) * (SAMPLE_RATE_HZ / SAMPLES_PER_FRAME));
  for (let i = 0; i < total; i++) {
    if (opts.signal?.aborted) return;
    // Yield a FRESH copy each time — the consumer holds buffer refs
    // across yields, and reusing the same Buffer would alias every
    // frame to the same underlying memory.
    yield makeChunk(Buffer.from(silence));
    await sleep(20);
  }
}

// ── main generator ───────────────────────────────────────────────

export async function* synthesizeFrames(
  text: string,
  opts: SynthesizeOpts = {}
): AsyncGenerator<AudioChunk, void, void> {
  const apiKey = getApiKey();
  if (!apiKey) {
    console.warn(
      "[max-bot/synth] ELEVENLABS_API_KEY not set — emitting silence (set the key to enable real synth)"
    );
    yield* silenceFrames(1500, opts);
    return;
  }

  const voiceId = getVoiceId();
  const gain = getGain();

  console.info(
    `[max-bot/synth] start chars=${text.length} voice=${voiceId} gain=${gain}`
  );

  // ── 1. ElevenLabs streaming TTS request ───────────────────────
  const elevenStart = Date.now();
  let res: Response;
  try {
    res = await fetch(
      `https://api.elevenlabs.io/v1/text-to-speech/${voiceId}/stream`,
      {
        method: "POST",
        headers: {
          "xi-api-key": apiKey,
          "content-type": "application/json",
          accept: "audio/mpeg",
        },
        body: JSON.stringify({
          text,
          model_id: ELEVENLABS_MODEL,
          // Conservative defaults — stable voice, moderate
          // similarity boost. Same shape as the in-modal Max
          // preview path so the two surfaces sound consistent.
          voice_settings: {
            stability: 0.5,
            similarity_boost: 0.75,
          },
        }),
        // Abort propagation — if the orchestrator cancels mid-flight,
        // the in-flight HTTP request gets aborted cleanly.
        signal: opts.signal,
      }
    );
  } catch (err) {
    if (opts.signal?.aborted) return;
    console.error("[max-bot/synth] ElevenLabs fetch failed:", err);
    throw err instanceof Error ? err : new Error(String(err));
  }
  if (!res.ok || !res.body) {
    const errBody = await res.text().catch(() => "");
    throw new Error(
      `ElevenLabs ${res.status}: ${errBody.slice(0, 200)}`
    );
  }
  console.info(
    `[max-bot/synth] eleven connected ttfb=${Date.now() - elevenStart}ms`
  );

  // ── 2. Spawn ffmpeg: MP3 stdin → s16le 48kHz mono stdout ──────
  if (!ffmpegPath) {
    throw new Error(
      "ffmpeg-static did not provide a binary path for this platform"
    );
  }
  const ffmpeg = spawn(
    ffmpegPath,
    [
      "-loglevel", "error",     // stderr stays quiet unless something's actually wrong
      "-i", "pipe:0",           // MP3 in via stdin
      "-f", "s16le",            // raw little-endian int16 out
      "-ar", String(SAMPLE_RATE_HZ),
      "-ac", String(CHANNELS),
      "pipe:1",                 // PCM out via stdout
    ],
    { stdio: ["pipe", "pipe", "pipe"] }
  );

  // Surface ffmpeg's stderr at warn level — useful for diagnosing
  // weird MP3s, codec issues, etc. without polluting normal logs
  // (loglevel=error keeps the volume low).
  ffmpeg.stderr.on("data", (chunk: Buffer) => {
    const msg = chunk.toString().trim();
    if (msg) console.warn(`[max-bot/synth] ffmpeg: ${msg}`);
  });
  ffmpeg.on("error", (err) => {
    console.error("[max-bot/synth] ffmpeg process error:", err);
  });

  /** Kill ffmpeg if it's still running. Idempotent. Called from
   *  the abort path AND from the finally block so a generator
   *  exception can't leak a process. */
  const killFfmpeg = (): void => {
    if (!ffmpeg.killed) {
      try {
        ffmpeg.kill("SIGKILL");
      } catch {
        /* swallow — process may already be dead */
      }
    }
  };

  // ── 3. Pipe ElevenLabs MP3 → ffmpeg stdin ─────────────────────
  // `Readable.fromWeb` adapts fetch's Web ReadableStream to a Node
  // Readable so we can `.pipe()` it. Available in Node 18+.
  // Cast through `any` because the Node types lag the runtime
  // here (Node has had this since 18, types caught up partially).
  const mp3Stream = Readable.fromWeb(
    res.body as unknown as Parameters<typeof Readable.fromWeb>[0]
  );
  mp3Stream.on("error", (err: unknown) => {
    console.error("[max-bot/synth] mp3 stream error:", err);
    killFfmpeg();
  });
  mp3Stream.pipe(ffmpeg.stdin);

  // ── 4. Read PCM from ffmpeg stdout, chunk into 960-sample
  //       frames, yield real-time-paced ──────────────────────────
  // Typed as plain `Buffer` (not the stricter Buffer<ArrayBuffer> the
  // inference would otherwise pick) so we can freely accept incoming
  // chunks from ffmpeg.stdout, which the Node types emit as
  // Buffer<ArrayBufferLike>. Without the explicit annotation the
  // assignment below errors out under @types/node's newer strict
  // Buffer generic.
  let leftover: Buffer = Buffer.alloc(0);
  let frameCount = 0;
  const pipelineStart = Date.now();

  try {
    for await (const stdoutChunk of ffmpeg.stdout as AsyncIterable<Buffer>) {
      if (opts.signal?.aborted) {
        killFfmpeg();
        return;
      }
      leftover =
        leftover.length === 0
          ? stdoutChunk
          : Buffer.concat([leftover, stdoutChunk]);

      // Drain whole frames out of the accumulator.
      while (leftover.length >= FRAME_BYTES) {
        if (opts.signal?.aborted) {
          killFfmpeg();
          return;
        }
        // COPY out the frame — the consumer constructs an
        // Int16Array view that aliases this Buffer's underlying
        // memory, and we can't have subsequent stdout chunks
        // mutate the bytes a previously-yielded frame is looking
        // at. `Buffer.from(view)` allocates a fresh ArrayBuffer
        // with byteOffset=0, which is what the Int16Array view
        // expects (alignment-clean).
        const frame = Buffer.from(leftover.subarray(0, FRAME_BYTES));
        leftover = leftover.subarray(FRAME_BYTES);

        if (gain !== 1.0) applyGain(frame, gain);

        yield makeChunk(frame);
        frameCount++;

        // Real-time pacing — see header comment. The 20ms sleep
        // is what makes abort responsive AND keeps LiveKit's send
        // buffer from gulping the whole utterance in one bite.
        await sleep(20);
      }
    }

    // ── 5. Tail handling — any final partial frame ─────────────
    if (leftover.length > 0 && !opts.signal?.aborted) {
      const padded = Buffer.alloc(FRAME_BYTES);
      leftover.copy(padded);
      if (gain !== 1.0) applyGain(padded, gain);
      yield makeChunk(padded);
      frameCount++;
    }
  } finally {
    killFfmpeg();
  }

  const totalMs = Date.now() - pipelineStart;
  console.info(
    `[max-bot/synth] done frames=${frameCount} totalMs=${totalMs} (= ${(frameCount * 20).toFixed(0)}ms of audio)`
  );
}

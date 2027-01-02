// MaxBot — Max AI's server-side LiveKit participant.
//
// One instance per active stream. Lifecycle:
//
//   start()  — Mint a Max-identity LiveKit token (canPublish=audio
//              only), connect to the room, create an AudioSource
//              + LocalAudioTrack, publish the track. After this
//              resolves the bot is "in" the room and ready to
//              receive speak() calls.
//
//   speak(text)
//            — Synthesize `text` to PCM frames via synth.ts and
//              push each frame into the audio source. Frames are
//              consumed in real time so other participants hear
//              Max speaking. Honors a per-bot speak queue: if a
//              second speak() call lands while one is in flight,
//              the new utterance waits (FIFO) — Max has one mouth.
//
//   stop()   — Disconnect from the room, tear down the audio
//              track + source, abort any in-flight speak. Safe
//              to call multiple times; only the first does work.
//
// What this module deliberately does NOT do:
//
//   • Discover when to spawn. That's the caller's job — either
//     the Next.js orchestrator (when a stream goes LIVE) or the
//     /max-bot/spawn HTTP route. The bot itself is dumb about
//     when it should exist.
//
//   • Decide when to speak. The chat-mention orchestrator
//     (src/lib/max/respond.ts) calls /max-bot/speak with the
//     already-generated reply text. The bot just plays whatever
//     text it's handed.
//
//   • Encode Opus. LiveKit's @livekit/rtc-node owns the Opus
//     encoder; we hand it raw PCM frames at 48kHz mono.

import {
  AudioFrame,
  AudioSource,
  AudioStream,
  LocalAudioTrack,
  ParticipantKind,
  type RemoteParticipant,
  type RemoteTrack,
  type RemoteTrackPublication,
  Room,
  RoomEvent,
  TrackKind,
  TrackPublishOptions,
  TrackSource,
} from "@livekit/rtc-node";
import { AccessToken } from "livekit-server-sdk";
import {
  CHANNELS,
  SAMPLE_RATE_HZ,
  SAMPLES_PER_FRAME,
  synthesizeFrames,
  type SynthesizeOpts,
} from "./synth.js";

/** Constants — see the L2 plan in the technical breakdown for
 *  why these values. Centralized here so a single env-var pull
 *  (or future config table) flips them everywhere. */
const MAX_IDENTITY = "max-ai";
const MAX_DISPLAY_NAME = "Maxx AI";
const TOKEN_TTL = "30m"; // long enough for any single stream

export interface MaxBotOpts {
  /** Server-issued Stream.id for the room this bot is joining.
   *  Used as the registry key and threaded into log lines. */
  streamId: string;
  /** The LiveKit room name (Stream.roomName in the DB). The
   *  identity slot uses MAX_IDENTITY; the room is the room. */
  roomName: string;
  /** Optional free-form blurb passed through to participant
   *  metadata so the audience-grid renderer can see Max's
   *  declared role. Mirrors the metadata shape humans use:
   *  `{ userId, displayName, isCreator, isSystemAI }`. */
  metadata?: Record<string, unknown>;
}

/** How long Max stays in a room with no human participant before leaving.
 *  Max is a participant, so while he sits in an abandoned room LiveKit never
 *  emits room_finished — the only automatic end path (the LiveKit webhook) —
 *  and the space stayed LIVE (and its HLS egress billing) forever. Leaving an
 *  empty room lets it close; the webhook then ends the stream. */
const ALONE_EXIT_MS = 5 * 60_000;
const ALONE_CHECK_MS = 30_000;

/** Lifecycle states. */
type State = "idle" | "starting" | "ready" | "stopping" | "stopped";

export class MaxBot {
  readonly streamId: string;
  readonly roomName: string;
  private readonly metadata: Record<string, unknown>;

  private state: State = "idle";
  private room: Room | null = null;
  private audioSource: AudioSource | null = null;
  private audioTrack: LocalAudioTrack | null = null;

  // Speak queue — single-consumer FIFO. Each entry owns its own
  // AbortController so stop() can cancel the in-flight utterance
  // AND every queued one in one call.
  private speakQueue: Array<{
    text: string;
    abort: AbortController;
    resolve: () => void;
    reject: (err: unknown) => void;
  }> = [];
  private speaking = false;
  private aloneTimer: ReturnType<typeof setInterval> | null = null;
  private aloneSince: number | null = null;

  /** Read-only lifecycle state. The registry uses it to treat a bot that
   *  stopped on its own (LiveKit Disconnected → stop()) as gone, so a
   *  re-spawn can bring Max back and /speak can refuse honestly. */
  get lifecycle(): State {
    return this.state;
  }

  constructor(opts: MaxBotOpts) {
    this.streamId = opts.streamId;
    this.roomName = opts.roomName;
    this.metadata = {
      // Same shape humans use in `metadata` (avatarUrl, displayName,
      // userId, isCreator). isSystemAI flags this participant as
      // the Max bot to any client that inspects the metadata.
      userId: MAX_IDENTITY,
      displayName: MAX_DISPLAY_NAME,
      isCreator: false,
      isSystemAI: true,
      ...opts.metadata,
    };
  }

  /** Mint a token, connect to the room, publish an audio track. */
  async start(): Promise<void> {
    if (this.state !== "idle") {
      throw new Error(
        `[MaxBot ${this.streamId}] start() called in state=${this.state}`
      );
    }
    this.state = "starting";

    const apiKey = process.env.LIVEKIT_API_KEY;
    const apiSecret = process.env.LIVEKIT_API_SECRET;
    const url = process.env.LIVEKIT_URL;
    if (!apiKey || !apiSecret || !url) {
      this.state = "idle";
      throw new Error(
        "[MaxBot] LIVEKIT_API_KEY / LIVEKIT_API_SECRET / LIVEKIT_URL must be set"
      );
    }

    // Mint Max's own token. L3.1: `canSubscribe` is now TRUE so the
    // bot can receive every other participant's audio tracks — the
    // foundation for hearing the room and running STT on it.
    // `canPublish` stays true for Max's own voice. Until STT is
    // wired (L3.2+), we only LOG the inbound audio (frame count,
    // byte size) to confirm the plumbing is alive.
    const at = new AccessToken(apiKey, apiSecret, {
      identity: MAX_IDENTITY,
      name: MAX_DISPLAY_NAME,
      ttl: TOKEN_TTL,
      metadata: JSON.stringify(this.metadata),
    });
    at.addGrant({
      room: this.roomName,
      roomJoin: true,
      canPublish: true,
      canSubscribe: true,
      canPublishData: true,
    });
    const token = await at.toJwt();

    // Connect. `Room` is the @livekit/rtc-node analog of the
    // browser SDK's Room — same event model (RoomEvent.*).
    const room = new Room();
    room.on(RoomEvent.Disconnected, () => {
      console.info(
        `[MaxBot ${this.streamId}] room disconnected — cleaning up`
      );
      // Auto-clean if LiveKit drops us. Don't await — we're inside
      // an event handler.
      void this.stop();
    });

    // L3.1: TrackSubscribed listener — diagnostic only. Fires once
    // per remote track. We filter for audio kind, open an
    // AudioStream, and log the first sample-rate metadata + a
    // throttled per-second frame/byte rate so we can confirm
    // inbound audio is actually flowing before stacking STT on top.
    // Registered BEFORE room.connect so events fired during the
    // join handshake aren't missed. Wrapper dispatches to a class
    // method (handleTrackSubscribed) so the listener body stays
    // small and the cleanup path can reference the same method
    // for TrackUnsubscribed later.
    room.on(
      RoomEvent.TrackSubscribed,
      (
        track: RemoteTrack,
        publication: RemoteTrackPublication,
        participant: RemoteParticipant
      ) => {
        void this.handleTrackSubscribed(track, publication, participant);
      }
    );
    // Sibling cleanup — log when a track goes away so we can spot
    // disconnects in the diagnostic stream.
    room.on(
      RoomEvent.TrackUnsubscribed,
      (
        _track: RemoteTrack,
        publication: RemoteTrackPublication,
        participant: RemoteParticipant
      ) => {
        console.info(
          `[MaxBot ${this.streamId}] track-unsubscribed identity=${participant.identity} sid=${publication.sid}`
        );
      }
    );

    try {
      await room.connect(url, token, {
        // L3.1: autoSubscribe ON so every remote audio track that
        // already exists when we join (and every one that gets
        // published afterward) flows into our TrackSubscribed
        // handler. Was false back when the bot was publish-only.
        autoSubscribe: true,
        // Required by @livekit/rtc-node's RoomOptions type — we
        // don't need dynamic simulcast layer selection (server-
        // side bot, no UI to adapt for), so leave it off.
        dynacast: false,
      });
    } catch (err) {
      this.state = "idle";
      throw new Error(
        `[MaxBot ${this.streamId}] room.connect failed: ${
          err instanceof Error ? err.message : String(err)
        }`
      );
    }

    // Create the AudioSource that synth frames will be pushed into.
    // @livekit/rtc-node's AudioSource takes (sampleRate, channels)
    // and produces a track via createAudioTrack(name, source).
    const source = new AudioSource(SAMPLE_RATE_HZ, CHANNELS);
    const track = LocalAudioTrack.createAudioTrack("max-ai-voice", source);
    const publishOpts = new TrackPublishOptions();
    publishOpts.source = TrackSource.SOURCE_MICROPHONE;

    try {
      // localParticipant is set by `room.connect()` resolving; the
      // SDK types it as possibly-undefined until connection
      // completes, so we narrow here before publishing. If it's
      // genuinely missing, we treat that as a connect failure.
      if (!room.localParticipant) {
        throw new Error(
          "room.localParticipant is undefined after connect"
        );
      }
      await room.localParticipant.publishTrack(track, publishOpts);
    } catch (err) {
      this.state = "idle";
      try {
        await room.disconnect();
      } catch {
        /* swallow */
      }
      throw new Error(
        `[MaxBot ${this.streamId}] publishTrack failed: ${
          err instanceof Error ? err.message : String(err)
        }`
      );
    }

    this.room = room;
    this.audioSource = source;
    this.audioTrack = track;
    this.state = "ready";

    console.info(
      `[MaxBot ${this.streamId}] connected room=${this.roomName} identity=${MAX_IDENTITY}`
    );
    this.startAloneWatchdog();
  }

  /** True when a real person (not Max, not egress/ingress/agents) is in
   *  the room. SIP counts — a dialled-in caller is a person. */
  private hasHumanParticipant(): boolean {
    const room = this.room;
    if (!room) return false;
    for (const p of room.remoteParticipants.values()) {
      if (p.identity === MAX_IDENTITY) continue;
      const kind = p.kind;
      if (
        kind === undefined ||
        kind === ParticipantKind.STANDARD ||
        kind === ParticipantKind.SIP
      ) {
        return true;
      }
    }
    return false;
  }

  private startAloneWatchdog(): void {
    if (this.aloneTimer) return;
    this.aloneSince = null;
    this.aloneTimer = setInterval(() => {
      if (this.state !== "ready") return;
      if (this.hasHumanParticipant()) {
        this.aloneSince = null;
        return;
      }
      const now = Date.now();
      if (this.aloneSince === null) {
        this.aloneSince = now;
        return;
      }
      if (now - this.aloneSince >= ALONE_EXIT_MS) {
        console.info(
          `[MaxBot ${this.streamId}] no humans for ${Math.round(
            (now - this.aloneSince) / 1000
          )}s — leaving so the abandoned room can close`
        );
        // Stream.coPilotEnabled stays true on purpose (the host's choice
        // survives a long drop). Recovery is the app's speak path: an
        // @max mention that gets 404 BOT_NOT_RUNNING re-spawns Max into a
        // LIVE room (src/lib/max/respond.ts maybeSpeakViaMaxBot), and
        // toggling Co-Pilot off/on spawns him too.
        void this.stop();
      }
    }, ALONE_CHECK_MS);
    // Never keep the process alive just for this check.
    this.aloneTimer.unref?.();
  }

  /** Queue an utterance. Resolves when this specific utterance
   *  finishes playing (or is aborted). Safe to call repeatedly —
   *  utterances are FIFO. */
  async speak(text: string): Promise<void> {
    if (this.state !== "ready") {
      throw new Error(
        `[MaxBot ${this.streamId}] speak() called in state=${this.state}`
      );
    }
    return new Promise<void>((resolve, reject) => {
      this.speakQueue.push({
        text,
        abort: new AbortController(),
        resolve,
        reject,
      });
      // Kick the drain loop if it isn't already running.
      void this.drainQueue();
    });
  }

  /** Disconnect, tear down, abort everything. */
  async stop(): Promise<void> {
    if (this.state === "stopped" || this.state === "stopping") return;
    this.state = "stopping";
    if (this.aloneTimer) {
      clearInterval(this.aloneTimer);
      this.aloneTimer = null;
    }

    // Cancel every queued + in-flight utterance.
    for (const entry of this.speakQueue) {
      try {
        entry.abort.abort();
      } catch {
        /* swallow */
      }
    }
    this.speakQueue = [];

    if (this.audioTrack) {
      try {
        this.audioTrack.close?.();
      } catch (err) {
        console.warn(
          `[MaxBot ${this.streamId}] audioTrack.close threw:`,
          err
        );
      }
      this.audioTrack = null;
    }
    if (this.audioSource) {
      try {
        this.audioSource.close?.();
      } catch (err) {
        console.warn(
          `[MaxBot ${this.streamId}] audioSource.close threw:`,
          err
        );
      }
      this.audioSource = null;
    }
    if (this.room) {
      try {
        await this.room.disconnect();
      } catch (err) {
        console.warn(
          `[MaxBot ${this.streamId}] room.disconnect threw:`,
          err
        );
      }
      this.room = null;
    }

    this.state = "stopped";
    console.info(`[MaxBot ${this.streamId}] stopped`);
  }

  /** Drain the speak queue, one utterance at a time. Re-entrant
   *  safe: the `speaking` flag guards against concurrent drains.
   *  Errors in a single utterance fall through to the next one —
   *  one bad TTS pipe doesn't poison the whole queue. */
  private async drainQueue(): Promise<void> {
    if (this.speaking) return;
    this.speaking = true;
    try {
      while (this.speakQueue.length > 0 && this.state === "ready") {
        const next = this.speakQueue.shift()!;
        try {
          await this.playUtterance(next.text, { signal: next.abort.signal });
          next.resolve();
        } catch (err) {
          console.error(
            `[MaxBot ${this.streamId}] utterance failed:`,
            err
          );
          next.reject(err);
        }
      }
    } finally {
      this.speaking = false;
    }
  }

  /** Single-utterance player. Pulls frames from synth.ts and
   *  pushes them to the audio source until the generator
   *  completes or the abort signal fires. */
  private async playUtterance(
    text: string,
    opts: SynthesizeOpts
  ): Promise<void> {
    const src = this.audioSource;
    if (!src) {
      throw new Error("audio source not initialized");
    }
    for await (const chunk of synthesizeFrames(text, opts)) {
      if (opts.signal?.aborted) return;
      // Convert the synth's Buffer payload into the Int16Array the
      // AudioFrame ctor wants. The Buffer is little-endian int16
      // (see synth.ts contract) so the view is direct.
      const samples = new Int16Array(
        chunk.data.buffer,
        chunk.data.byteOffset,
        chunk.data.byteLength / 2
      );
      const frame = new AudioFrame(
        samples,
        chunk.sampleRate,
        chunk.channels,
        chunk.samples
      );
      await src.captureFrame(frame);
    }
  }

  /** L3.1 — diagnostic listener for incoming audio. Filters for
   *  audio kind, opens an AudioStream over the remote track, and
   *  logs throttled stats so we can confirm frames are actually
   *  flowing when a human speaks. No STT yet — that's the next
   *  layer. */
  private async handleTrackSubscribed(
    track: RemoteTrack,
    publication: RemoteTrackPublication,
    participant: RemoteParticipant
  ): Promise<void> {
    // Filter — only audio. Video tracks will start arriving too
    // (canSubscribe=true subscribes to everything), but we don't
    // need them for STT and reading them would burn bandwidth.
    if (track.kind !== TrackKind.KIND_AUDIO) {
      console.info(
        `[MaxBot ${this.streamId}] track-subscribed (skipped non-audio) identity=${participant.identity} sid=${publication.sid} kind=${track.kind}`
      );
      return;
    }

    // Don't subscribe to our own published track (we're the bot,
    // we publish the audio we're synthesizing — subscribing to it
    // would create a feedback loop AND fill the logs with our own
    // TTS output bouncing back). The local participant's identity
    // is `max-ai` (MAX_IDENTITY); any remote audio track from THAT
    // identity is a duplicate of our own output.
    if (participant.identity === "max-ai") {
      console.info(
        `[MaxBot ${this.streamId}] ignoring self-audio identity=${participant.identity}`
      );
      return;
    }

    console.info(
      `[MaxBot ${this.streamId}] track-subscribed identity=${participant.identity} sid=${publication.sid} kind=audio`
    );

    // Open the audio stream. `AudioStream` extends Web
    // ReadableStream<AudioFrame> — each frame carries `.data`
    // (Int16Array, little-endian PCM), `.sampleRate`, `.channels`,
    // `.samplesPerChannel`. We read via `getReader()` rather than
    // for-await so TypeScript stays happy and the cleanup contract
    // (`releaseLock`) is explicit.
    let stream: AudioStream;
    try {
      stream = new AudioStream(track);
    } catch (err) {
      console.error(
        `[MaxBot ${this.streamId}] AudioStream() threw identity=${participant.identity}:`,
        err
      );
      return;
    }

    const reader = stream.getReader();
    let frameCount = 0;
    let byteTotal = 0;
    let lastLogTime = Date.now();
    let firstLogged = false;

    try {
      while (true) {
        const { done, value: frame } = await reader.read();
        if (done) break;
        if (!frame) continue;

        // Int16Array byteLength = samples * 2.
        const bytes = frame.data?.byteLength ?? 0;
        frameCount++;
        byteTotal += bytes;

        if (!firstLogged) {
          // First frame — capture the SDK-reported metadata so we
          // can verify the format we'll feed to STT later.
          firstLogged = true;
          console.info(
            `[MaxBot ${this.streamId}] first audio frame identity=${participant.identity} ` +
              `sampleRate=${frame.sampleRate} channels=${frame.channels} ` +
              `samplesPerChannel=${frame.samplesPerChannel} bytes=${bytes}`
          );
        }

        // Throttle stats — emit one summary line per second so
        // long talks don't flood the worker log. AudioStream frame
        // cadence varies by codec (Opus is typically 20ms = 50 fps).
        const now = Date.now();
        if (now - lastLogTime >= 1000) {
          console.info(
            `[MaxBot ${this.streamId}] audio inbound identity=${participant.identity} ` +
              `frames=${frameCount} totalBytes=${byteTotal}`
          );
          lastLogTime = now;
        }

        // Stop if the bot is shutting down. The reader.read() will
        // resolve `done: true` naturally when the track closes, but
        // checking here lets a manual stop() cancel promptly
        // instead of waiting for the next frame.
        if (this.state === "stopping" || this.state === "stopped") {
          break;
        }
      }
    } catch (err) {
      console.error(
        `[MaxBot ${this.streamId}] AudioStream read failed identity=${participant.identity}:`,
        err
      );
    } finally {
      try {
        reader.releaseLock();
      } catch {
        /* swallow */
      }
    }

    console.info(
      `[MaxBot ${this.streamId}] track ended identity=${participant.identity} ` +
        `totalFrames=${frameCount} totalBytes=${byteTotal}`
    );
  }
}

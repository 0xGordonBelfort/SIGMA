// Watermarks the host's camera feed BEFORE it's published to LiveKit.
//
// Why client-side, not server-side?
//   When LiveKit egress composites the room into an outgoing RTMP
//   feed for X / TikTok / Instagram, or when LiveKit recording
//   captures the room to S3, what gets recorded/streamed is THE
//   PUBLISHED TRACKS. If the watermark only exists in the viewer's
//   browser DOM (a CSS overlay), it never reaches the recorded
//   bytes — it's invisible the moment the clip leaves the page.
//
//   Baking the watermark into the published track means every
//   downstream consumer (other viewers, recordings, egress
//   pipelines, multistream destinations) receives the watermark
//   as PART OF THE VIDEO. There's no decode path that can strip it
//   short of re-encoding with a manual crop, which is exactly the
//   brand-protection bar we want.
//
// How:
//   1. Acquire raw camera with `getUserMedia` ourselves (instead of
//      letting LiveKit's `setCameraEnabled` do it internally — that
//      method publishes the raw track immediately, leaving us no
//      compositing seam).
//   2. Pipe the camera into a hidden <video>.
//   3. On every animation frame, draw the video onto a hidden
//      <canvas>, then paint the Σ + "SIGMA" watermark in the
//      bottom-right at ~35% opacity.
//   4. `canvas.captureStream(30)` produces a MediaStream whose
//      video track is the WATERMARKED frames.
//   5. Wrap that in a LiveKit `LocalVideoTrack` and publish it as
//      the participant's Camera source. Viewers, recordings,
//      multistream — all get the watermark for free.
//
// Per spec the watermark only renders for video-mode rooms; this
// helper is only invoked from the toggleCam path, which only runs
// when the host is publishing camera, so the gate is implicit.

import { LocalVideoTrack, Track } from "livekit-client";

export interface WatermarkedCameraHandle {
  /** The LiveKit track to publish via `localParticipant.publishTrack`.
   *  Its underlying MediaStreamTrack is sourced from the canvas
   *  capture stream — every frame it emits has the watermark
   *  already painted in. */
  track: LocalVideoTrack;
  /** Tear down the rAF loop, stop the raw camera, and dispose the
   *  watermarked track. Called from `toggleCam` when the host
   *  turns the camera off. */
  stop: () => void;
}

/** Default capture resolution. 1280×720 @ 30fps is the bandwidth
 *  sweet-spot LiveKit recommends for talking-head streams; the
 *  canvas matches the actual camera resolution at runtime so we
 *  don't over- or under-sample. */
const DEFAULT_WIDTH = 1280;
const DEFAULT_HEIGHT = 720;
const DEFAULT_FPS = 30;

/** Watermark opacity. Matches the value baked into the design spec
 *  (UI mockups, the editor preview's permanent watermark, etc.) so
 *  every Sigma surface reads the same. */
const WATERMARK_OPACITY = 0.35;

/**
 * Acquire a camera, build a canvas compositor, and return a
 * LocalVideoTrack carrying the watermarked output. Caller is
 * responsible for invoking `handle.stop()` when the camera should
 * shut off — that disposes the rAF loop, the raw camera, and the
 * canvas track in one go.
 */
export async function acquireWatermarkedCameraTrack(
  options: {
    width?: number;
    height?: number;
    frameRate?: number;
    deviceId?: string;
  } = {}
): Promise<WatermarkedCameraHandle> {
  const w = options.width ?? DEFAULT_WIDTH;
  const h = options.height ?? DEFAULT_HEIGHT;
  const fps = options.frameRate ?? DEFAULT_FPS;

  // 1) Raw camera. Using getUserMedia directly (rather than going
  // through LiveKit's wrapper) is the whole point — we need the
  // MediaStream BEFORE LiveKit publishes it.
  const cameraStream = await navigator.mediaDevices.getUserMedia({
    video: {
      width: { ideal: w },
      height: { ideal: h },
      frameRate: { ideal: fps },
      ...(options.deviceId ? { deviceId: { exact: options.deviceId } } : {}),
    },
    audio: false,
  });

  // 2) Hidden <video> that plays the camera stream — the canvas
  // compositor reads frames from this each tick.
  const video = document.createElement("video");
  video.srcObject = cameraStream;
  video.muted = true;
  video.playsInline = true;
  // Kick playback BEFORE awaiting readiness. For a MediaStream on a DETACHED,
  // non-autoplay <video>, Chrome may not fire 'loadedmetadata' until playback is
  // actually requested — awaiting it first can hang forever, which would deadlock
  // acquire() (and so the whole camera toggle: the await never settles, publish
  // never runs, the catch/fallback never fires). So start play() first, then wait
  // on metadata/playing/data OR a short timeout so this can never hang; the
  // videoWidth/Height fallback below makes a timeout-resolve safe.
  video.autoplay = true;
  void video.play().catch(() => {
    /* autoplay blocked is unlikely for a user-gesture-triggered getUserMedia
       video, but ignore so the compositor still attempts to paint frames */
  });
  await new Promise<void>((resolve) => {
    if (video.readyState >= 1) return resolve();
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      resolve();
    };
    video.addEventListener("loadedmetadata", finish, { once: true });
    video.addEventListener("playing", finish, { once: true });
    video.addEventListener("loadeddata", finish, { once: true });
    setTimeout(finish, 1500);
  });

  const actualW = video.videoWidth || w;
  const actualH = video.videoHeight || h;

  // 3) Canvas matched to the camera's actual resolution. The
  // compositor paints into this every frame.
  const canvas = document.createElement("canvas");
  canvas.width = actualW;
  canvas.height = actualH;
  const ctx = canvas.getContext("2d", { alpha: false });
  if (!ctx) {
    cameraStream.getTracks().forEach((t) => t.stop());
    throw new Error("Canvas 2D context unavailable — cannot bake watermark");
  }

  let rafHandle = 0;
  let alive = true;

  function paintFrame() {
    if (!alive) return;

    // Draw the current camera frame.
    ctx!.drawImage(video, 0, 0, canvas.width, canvas.height);

    // Watermark recipe — same as the design spec:
    // bottom-right inset, 35% opacity, white Σ + "SIGMA" wordmark
    // with a soft black drop-shadow for legibility on bright
    // photographic frames.
    const inset = Math.max(20, canvas.width * 0.018);
    const sigmaSize = Math.max(28, canvas.height * 0.045);
    const wordSize = sigmaSize * 0.42;

    ctx!.save();
    ctx!.globalAlpha = WATERMARK_OPACITY;
    ctx!.shadowColor = "rgba(0, 0, 0, 0.7)";
    ctx!.shadowBlur = 4;
    ctx!.shadowOffsetY = 1;
    ctx!.fillStyle = "#FFFFFF";
    ctx!.textAlign = "right";
    ctx!.textBaseline = "alphabetic";

    // "SIGMA" wordmark — measure first so we know where the Σ
    // glyph slots in to the left of it.
    ctx!.font = `900 ${wordSize}px "Inter", "Helvetica Neue", Arial, sans-serif`;
    ctx!.fillText("SIGMA", canvas.width - inset, canvas.height - inset);
    const wordmarkWidth = ctx!.measureText("SIGMA").width;

    // Σ glyph to the left of the wordmark.
    ctx!.font = `900 ${sigmaSize}px "Inter", "Helvetica Neue", Arial, sans-serif`;
    ctx!.fillText(
      "Σ",
      canvas.width - inset - wordmarkWidth - inset * 0.4,
      canvas.height - inset
    );

    ctx!.restore();

    rafHandle = requestAnimationFrame(paintFrame);
  }
  paintFrame();

  // 4) Capture the canvas as a MediaStream. Every video track
  // delivered to LiveKit downstream is now the watermarked
  // canvas-rendered stream, not the raw camera.
  // `captureStream(fps)` ensures frames are emitted at our target
  // rate even if no rAF tick has fired since the last frame.
  const canvasMaybe = canvas as HTMLCanvasElement & {
    captureStream?: (frameRate?: number) => MediaStream;
  };
  if (typeof canvasMaybe.captureStream !== "function") {
    alive = false;
    cameraStream.getTracks().forEach((t) => t.stop());
    throw new Error(
      "canvas.captureStream is not supported in this browser — watermark baking unavailable"
    );
  }
  const canvasStream = canvasMaybe.captureStream(fps);
  const watermarkedMediaTrack = canvasStream.getVideoTracks()[0];
  if (!watermarkedMediaTrack) {
    alive = false;
    cameraStream.getTracks().forEach((t) => t.stop());
    throw new Error("Canvas captureStream produced no video track");
  }

  // 5) LiveKit `LocalVideoTrack` wrapping the watermarked frames.
  // Passing `userProvidedTrack: true` (third arg) tells LiveKit
  // not to try to manage the underlying MediaStreamTrack's
  // lifecycle — we're handing it a track we already own. Source
  // is tagged Camera so `participant.isCameraEnabled` works the
  // same way it would for a normal `setCameraEnabled(true)` flow.
  const localTrack = new LocalVideoTrack(
    watermarkedMediaTrack,
    undefined,
    /* userProvidedTrack */ true
  );
  // Tag the source so LiveKit reports it as a Camera publication.
  // `track.source` is read-only via the type, but the runtime
  // class allows writing it directly; if a future SDK rejects
  // that, set the source via publishTrack options instead.
  (localTrack as unknown as { source: Track.Source }).source =
    Track.Source.Camera;

  return {
    track: localTrack,
    stop: () => {
      alive = false;
      cancelAnimationFrame(rafHandle);
      // Stop the raw camera so the indicator light goes off.
      cameraStream.getTracks().forEach((t) => t.stop());
      // Dispose the canvas track too so LiveKit cleans up.
      watermarkedMediaTrack.stop();
      try {
        localTrack.stop();
      } catch {
        /* already stopped */
      }
      // Detach the hidden <video> so it can be GC'd.
      video.srcObject = null;
    },
  };
}

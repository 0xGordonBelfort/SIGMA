// Browser-side HLS playback helper. The live per-card preview's Stream.hlsUrl is
// an HLS playlist (.m3u8) produced by LiveKit egress — but a bare <video src>
// only plays HLS natively on Safari/iOS. Everywhere else (Chrome, Firefox) we
// need hls.js to feed segments through Media Source Extensions.
//
// attachHlsSource() picks the right path and returns a detach() handle:
//   - non-HLS (.mp4 etc.)                 → set video.src directly
//   - HLS + native support (Safari/iOS)   → set video.src directly
//   - HLS without native support (Chrome) → lazy-import hls.js + attach via MSE
//
// hls.js (~) is loaded with a dynamic import ONLY when a client actually hits an
// HLS source that needs it, so it never ships to the .mp4-only paths (clips, the
// diamonds tier clips, native-HLS browsers).

export interface HlsAttachment {
  /** Tear down any hls.js instance and clear the element's source. */
  detach: () => void;
}

const NOOP: HlsAttachment = { detach: () => {} };

/** True for an HLS playlist URL (.m3u8, optionally with a query/hash). */
export function isHlsSource(src: string | null | undefined): boolean {
  return !!src && /\.m3u8(\?|#|$)/i.test(src);
}

/** Clear a <video>'s source and reset its load state. */
function clearVideo(video: HTMLVideoElement): void {
  video.removeAttribute("src");
  // load() flushes the now-absent source so the element returns to its poster.
  video.load();
}

/**
 * Attach `src` to `video`, transparently handling HLS. Returns a handle whose
 * detach() must be called on unmount / before re-attaching a new source so any
 * hls.js instance is destroyed (otherwise it keeps the live edge buffering).
 */
export async function attachHlsSource(
  video: HTMLVideoElement,
  src: string | null | undefined
): Promise<HlsAttachment> {
  if (!src) return NOOP;

  // Non-HLS (.mp4 etc.): plain declarative source — works on every browser.
  if (!isHlsSource(src)) {
    video.src = src;
    return { detach: () => clearVideo(video) };
  }

  // HLS source. Prefer hls.js (MSE) on every browser that SUPPORTS it — that's
  // Chrome/Firefox/Edge, which have NO native HLS demuxer. We must NOT pick the
  // native <video>.src path off canPlayType() first: it's only a non-authoritative
  // hint, and Chrome returns a truthy "maybe" for the Apple HLS MIME WITHOUT
  // actually being able to demux an .m3u8 — which silently left the player on its
  // poster. Native HLS is the Safari/iOS fallback only (they have a real decoder).
  try {
    const { default: Hls } = await import("hls.js");
    if (Hls.isSupported()) {
      // enableWorker keeps demuxing off the main thread so card hovers stay
      // smooth. lowLatencyMode is a no-op on the standard (non-LL) playlists
      // LiveKit egress writes, but harmless.
      const hls = new Hls({ enableWorker: true, lowLatencyMode: true });

      // Egress warm-up: right after a host goes live, live.m3u8 can momentarily
      // 404 or carry no segments yet. Rather than freeze on the poster until a
      // manual page refresh, re-init against the source with linear backoff so
      // the player self-heals the instant egress starts writing segments. Bounded
      // so a genuinely-dead stream eventually gives up instead of hammering S3.
      const MAX_RECOVERIES = 8;
      let recoveries = 0;
      let retryTimer: ReturnType<typeof setTimeout> | null = null;
      const clearRetry = () => {
        if (retryTimer) {
          clearTimeout(retryTimer);
          retryTimer = null;
        }
      };

      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        // A successful (re)parse means we recovered — reset the budget and kick
        // playback (the DOM autoPlay attribute alone doesn't start an MSE feed).
        recoveries = 0;
        void video.play().catch(() => {});
      });

      hls.on(Hls.Events.ERROR, (_event, data) => {
        if (!data.fatal) return;
        // Log every fatal error so a real failure (e.g. a CORS-blocked fetch)
        // stays visible instead of silently freezing on the poster.
        console.warn(
          "[hlsVideo] fatal hls.js error:",
          data.type,
          data.details,
          data.response?.code ?? ""
        );
        if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
          hls.recoverMediaError();
          return;
        }
        // NETWORK_ERROR (warming-up manifest/segment 404) or OTHER_ERROR: re-init
        // with backoff. loadSource() re-fetches the manifest even when it never
        // parsed — startLoad() alone can't recover a manifest that 404'd first.
        if (recoveries >= MAX_RECOVERIES) {
          console.warn(
            `[hlsVideo] giving up after ${recoveries} recovery attempts`
          );
          hls.destroy();
          return;
        }
        recoveries++;
        const delay = Math.min(1000 * recoveries, 5000);
        clearRetry();
        retryTimer = setTimeout(() => {
          hls.loadSource(src);
          hls.startLoad();
        }, delay);
      });

      hls.loadSource(src);
      hls.attachMedia(video);
      return {
        detach: () => {
          clearRetry();
          hls.destroy();
          clearVideo(video);
        },
      };
    }
  } catch (err) {
    console.warn("[hlsVideo] hls.js import/init failed:", err);
  }

  // hls.js unsupported (or failed) → native HLS (Safari/iOS play it with a real
  // built-in decoder). On a non-HLS-capable browser this just stays on the poster.
  video.src = src;
  return { detach: () => clearVideo(video) };
}

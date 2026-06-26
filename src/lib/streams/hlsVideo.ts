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

  // Native path: plain media, or a browser with built-in HLS (Safari/iOS).
  // canPlayType returns "" (falsy) when the browser can't play HLS natively.
  if (!isHlsSource(src) || video.canPlayType("application/vnd.apple.mpegurl")) {
    video.src = src;
    return { detach: () => clearVideo(video) };
  }

  // HLS via hls.js (Chrome/Firefox/etc.). Lazy-import so the library only ships
  // to clients that actually encounter a live HLS card.
  try {
    const { default: Hls } = await import("hls.js");
    if (Hls.isSupported()) {
      // lowLatencyMode trims the live-edge delay for the preview; enableWorker
      // keeps demuxing off the main thread so card hovers stay smooth.
      const hls = new Hls({ enableWorker: true, lowLatencyMode: true });
      hls.loadSource(src);
      hls.attachMedia(video);
      return {
        detach: () => {
          hls.destroy();
          clearVideo(video);
        },
      };
    }
  } catch {
    // hls.js failed to load — fall through to the native attempt below. Worst
    // case the element stays on its poster (graceful, no crash).
  }
  video.src = src;
  return { detach: () => clearVideo(video) };
}

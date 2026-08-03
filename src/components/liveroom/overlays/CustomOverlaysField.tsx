"use client";

// CustomOverlaysField — the "Advanced → Custom Overlays" section of the
// create-a-space form. Hosts preload branded overlay images here; each saved
// overlay becomes a selectable "Preset" in the live room's ⋯ → Overlays menu.
// Both surfaces read the SAME localStorage store (useCustomOverlays), so an
// overlay saved here shows up in the room with no backend round-trip.
//
// VECTOR FIRST. SVG is the headline format: it has no pixel grid, so the same
// file is sharp on the 486 × 288 panel and again when fullscreen scales it
// ~3.4×. Raster (PNG / JPG / WebP) is still accepted so overlays saved before
// this keep working — the 2× export advice exists for those, and only those.
//
// Upload posts to /api/upload/overlay (multipart "file" → { publicUrl, key,
// size }), so we persist only a small URL — never image bytes.

import { useRef, useState } from "react";
import { ImagePlus, Info, Trash2, Loader2 } from "lucide-react";
import {
  useCustomOverlays,
  isVectorOverlayUrl,
  overlayObjectFit,
  MAX_OVERLAYS,
  OVERLAY_BASE_ASPECT,
  OVERLAY_RECOMMENDED,
} from "@/lib/liveroom/useCustomOverlays";

export function CustomOverlaysField() {
  const { overlays, add, remove, rename, isFull } = useCustomOverlays();
  const inputRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    // Reset so the same file can be re-picked after a remove.
    e.target.value = "";
    if (!file) return;
    if (isFull) {
      setError(`You can save up to ${MAX_OVERLAYS} overlays.`);
      return;
    }
    setError(null);
    setUploading(true);
    try {
      const form = new FormData();
      form.append("file", file);
      const res = await fetch("/api/upload/overlay", {
        method: "POST",
        body: form,
      });
      if (!res.ok) {
        // The endpoint answers { error, message } on failure; `message` is the
        // human-readable one, `error` the code.
        const data = await res.json().catch(() => ({}));
        throw new Error(
          data.message ?? data.error ?? `Upload failed (HTTP ${res.status})`
        );
      }
      const { publicUrl } = await res.json();
      if (typeof publicUrl !== "string")
        throw new Error("Upload returned no URL.");
      add(publicUrl);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setUploading(false);
    }
  }

  return (
    <div className="rounded-2xl border border-ink-600 bg-ink-800/50 p-3.5">
      <div className="mb-1 flex items-center gap-1.5">
        <span className="text-sm font-semibold text-ink-100">
          Custom Overlays
        </span>
        {/* Recommended canvas + format — native tooltip on hover/focus. */}
        <span
          className="cursor-help text-ink-400 hover:text-ink-200"
          title={OVERLAY_RECOMMENDED.hint}
          aria-label={OVERLAY_RECOMMENDED.hint}
          tabIndex={0}
        >
          <Info size={14} />
        </span>
      </div>
      <p className="mb-3 text-xs leading-snug text-ink-400">
        Preload branded frames or lower-thirds. Saved overlays appear as Presets
        in the live room&apos;s ⋯ → Overlays menu (up to {MAX_OVERLAYS}), so you
        can activate any of them during the stream.
      </p>

      {overlays.length > 0 && (
        <ul className="mb-3 space-y-2">
          {overlays.map((ov, i) => (
            <li
              key={ov.id}
              className="flex items-center gap-2.5 rounded-xl border border-ink-700 bg-ink-900/40 p-2"
            >
              <OverlayThumb url={ov.url} />
              <div className="min-w-0 flex-1">
                <div className="mb-0.5 flex items-center gap-1.5 text-[11px] font-semibold text-ink-400">
                  <span>Preset {i + 1}</span>
                  {/* Vector presets are the ones that stay sharp in
                      fullscreen — worth saying, since the file name isn't
                      shown anywhere. */}
                  {isVectorOverlayUrl(ov.url) && (
                    <span
                      className="rounded bg-green-400/10 px-1 py-px text-[9px] font-bold tracking-wide text-green-300"
                      title="Vector — stays sharp at every size, including fullscreen"
                    >
                      SVG
                    </span>
                  )}
                </div>
                <input
                  value={ov.name}
                  onChange={(e) => rename(ov.id, e.target.value)}
                  placeholder={`Preset ${i + 1}`}
                  aria-label={`Preset ${i + 1} name`}
                  className="w-full truncate bg-transparent text-sm text-white placeholder:text-ink-500 focus:outline-none"
                />
              </div>
              <button
                type="button"
                onClick={() => remove(ov.id)}
                aria-label={`Remove Preset ${i + 1}`}
                className="shrink-0 rounded-lg p-1.5 text-ink-400 transition hover:bg-ink-700 hover:text-red-300"
              >
                <Trash2 size={15} />
              </button>
            </li>
          ))}
        </ul>
      )}

      <input
        ref={inputRef}
        type="file"
        accept={OVERLAY_RECOMMENDED.accept}
        onChange={handleFile}
        className="hidden"
      />
      <button
        type="button"
        onClick={() => inputRef.current?.click()}
        disabled={uploading || isFull}
        className="flex w-full items-center justify-center gap-2 rounded-xl border border-dashed border-ink-600 px-3 py-2.5 text-sm font-semibold text-ink-200 transition hover:border-green-400/60 hover:text-white disabled:cursor-not-allowed disabled:opacity-50"
      >
        {uploading ? (
          <>
            <Loader2 size={15} className="animate-spin" /> Uploading…
          </>
        ) : isFull ? (
          <>All {MAX_OVERLAYS} preset slots filled</>
        ) : (
          <>
            <ImagePlus size={15} /> Upload overlay — SVG or image
          </>
        )}
      </button>

      <p className="mt-2 text-[11px] leading-snug text-ink-500">
        {OVERLAY_RECOMMENDED.hint}
      </p>
      {error && <p className="mt-2 text-[11px] text-red-400">{error}</p>}
    </div>
  );
}

/* Preset thumbnail — a SCALE MODEL of the room's video panel, not a decorative
   crop. The box is 81 × 48, exactly the 27:16 base reference at 1/6 scale, and
   it runs the SAME fit rule the renderer does. So it stays honest by
   construction: a 27:16 overlay fills it edge-to-edge here exactly as it will
   in the room, and an odd-shaped one letterboxes here exactly where the room
   would letterbox it. (It was `object-contain` in a 64 × 40 box — a 1.6 shape
   pretending to preview a 1.6875 one.) */
function OverlayThumb({ url }: { url: string }) {
  // Same fallback as the renderer: assume the documented authoring grid until
  // the file reports its own size.
  const [aspect, setAspect] = useState(OVERLAY_BASE_ASPECT);
  const fit = overlayObjectFit(aspect, OVERLAY_BASE_ASPECT);
  return (
    <span className="h-12 w-[81px] shrink-0 overflow-hidden rounded-lg bg-ink-800 ring-1 ring-white/10">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={url}
        alt=""
        onLoad={(e) => {
          const { naturalWidth: w, naturalHeight: h } = e.currentTarget;
          if (w > 0 && h > 0) setAspect(w / h);
        }}
        className="h-full w-full"
        style={{ objectFit: fit }}
      />
    </span>
  );
}

"use client";

// CustomOverlaysField — the "Advanced → Custom Overlays" section of the
// create-a-space form. Hosts preload branded overlay images here; each saved
// overlay becomes a selectable "Preset" in the live room's ⋯ → Overlays menu.
// Both surfaces read the SAME localStorage store (useCustomOverlays), so an
// overlay saved here shows up in the room with no backend round-trip.
//
// Upload reuses the existing /api/upload/stream-bg image endpoint (returns a
// hosted publicUrl), so we persist only a small URL — never image bytes.

import { useRef, useState } from "react";
import { ImagePlus, Info, Trash2, Loader2 } from "lucide-react";
import {
  useCustomOverlays,
  MAX_OVERLAYS,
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
      const res = await fetch("/api/upload/stream-bg", {
        method: "POST",
        body: form,
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error ?? `Upload failed (HTTP ${res.status})`);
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
        {/* Recommended dimensions — native tooltip on hover/focus. */}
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
              {/* The thumbnail must FIT like the room does, not crop. It used
                  `object-cover`, so a host previewing their overlay here saw a
                  cropped version and could not tell how it would actually be
                  framed on the video screen. */}
              <span className="h-10 w-16 shrink-0 overflow-hidden rounded-lg bg-ink-800 ring-1 ring-white/10">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={ov.url}
                  alt=""
                  className="h-full w-full object-contain"
                />
              </span>
              <div className="min-w-0 flex-1">
                <div className="mb-0.5 text-[11px] font-semibold text-ink-400">
                  Preset {i + 1}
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
        accept="image/png,image/jpeg,image/webp"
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
            <ImagePlus size={15} /> Upload overlay image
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

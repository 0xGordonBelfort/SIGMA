"use client";

// LiveAdsField — the "Advanced → Advertisements" section of the create-a-space
// form. Hosts upload advertisements (video or image) here; each saved ad is
// available in the live room (⋯ → Advertisements), and while enabled it shows
// the green "Play Advertisement" dot in the top bar. Both surfaces read the SAME
// localStorage store (useLiveAds), so an ad saved here is available in the room
// with no backend round-trip.
//
// Upload posts to /api/upload/live-ad (image OR video → hosted publicUrl), so we
// persist only a small URL + kind — never the media bytes.

import { useRef, useState } from "react";
import { Film, ImagePlus, Info, Trash2, Loader2 } from "lucide-react";
import { useLiveAds, MAX_ADS } from "@/lib/liveroom/useLiveAds";

const ACCEPT =
  "image/png,image/jpeg,image/webp,video/mp4,video/webm,video/quicktime";
const HINT =
  "Upload a short video or image (MP4/WebM up to 64 MB, or PNG/JPG). It plays full-screen on the video board when you tap the green dot, then returns to the live feed.";

export function LiveAdsField() {
  const { ads, add, remove, setEnabled, rename, isFull } = useLiveAds();
  const inputRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    // Reset so the same file can be re-picked after a remove.
    e.target.value = "";
    if (!file) return;
    if (isFull) {
      setError(`You can save up to ${MAX_ADS} advertisements.`);
      return;
    }
    setError(null);
    setUploading(true);
    try {
      const form = new FormData();
      form.append("file", file);
      const res = await fetch("/api/upload/live-ad", {
        method: "POST",
        body: form,
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(
          data.message ?? data.error ?? `Upload failed (HTTP ${res.status})`
        );
      }
      const { publicUrl, kind } = await res.json();
      if (typeof publicUrl !== "string")
        throw new Error("Upload returned no URL.");
      add(publicUrl, kind === "video" ? "video" : "image");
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
          Advertisements
        </span>
        <span
          className="cursor-help text-ink-400 hover:text-ink-200"
          title={HINT}
          aria-label={HINT}
          tabIndex={0}
        >
          <Info size={14} />
        </span>
      </div>
      <p className="mb-3 text-xs leading-snug text-ink-400">
        Upload video or image ads. Enabled ads show a green{" "}
        <span className="text-green-300">Play Advertisement</span> dot in the
        room&apos;s top bar; tapping it plays the ad on the video board (up to{" "}
        {MAX_ADS}).
      </p>

      {ads.length > 0 && (
        <ul className="mb-3 space-y-2">
          {ads.map((ad, i) => (
            <li
              key={ad.id}
              className="flex items-center gap-2.5 rounded-xl border border-ink-700 bg-ink-900/40 p-2"
            >
              <span className="relative h-10 w-16 shrink-0 overflow-hidden rounded-lg bg-ink-800 ring-1 ring-white/10">
                {ad.kind === "image" ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={ad.url}
                    alt=""
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <span className="flex h-full w-full items-center justify-center text-ink-300">
                    <Film size={16} />
                  </span>
                )}
              </span>
              <div className="min-w-0 flex-1">
                <div className="mb-0.5 flex items-center gap-1.5 text-[11px] font-semibold text-ink-400">
                  Ad {i + 1}
                  <span className="rounded bg-ink-700 px-1 py-px text-[9px] font-bold uppercase tracking-wider text-ink-300">
                    {ad.kind}
                  </span>
                </div>
                <input
                  value={ad.name}
                  onChange={(e) => rename(ad.id, e.target.value)}
                  placeholder={`Advertisement ${i + 1}`}
                  aria-label={`Advertisement ${i + 1} name`}
                  className="w-full truncate bg-transparent text-sm text-white placeholder:text-ink-500 focus:outline-none"
                />
              </div>
              {/* Enable / disable — only enabled ads show the green dot. */}
              <button
                type="button"
                role="switch"
                aria-checked={ad.enabled}
                onClick={() => setEnabled(ad.id, !ad.enabled)}
                aria-label={ad.enabled ? "Disable ad" : "Enable ad"}
                className={
                  "shrink-0 rounded-full px-2.5 py-1 text-[10px] font-extrabold uppercase tracking-wider transition " +
                  (ad.enabled
                    ? "border border-green-500/40 bg-green-500/20 text-green-300"
                    : "border border-ink-700 bg-ink-800 text-ink-400 hover:text-ink-200")
                }
              >
                {ad.enabled ? "On" : "Off"}
              </button>
              <button
                type="button"
                onClick={() => remove(ad.id)}
                aria-label={`Remove Advertisement ${i + 1}`}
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
        accept={ACCEPT}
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
          <>All {MAX_ADS} ad slots filled</>
        ) : (
          <>
            <ImagePlus size={15} /> Upload advertisement
          </>
        )}
      </button>

      <p className="mt-2 text-[11px] leading-snug text-ink-500">{HINT}</p>
      {error && <p className="mt-2 text-[11px] text-red-400">{error}</p>}
    </div>
  );
}

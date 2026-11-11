"use client";

// CoverDropzone — the NFT creation flow's COVER graphic field: the
// unrevealed art (static image, GIF or video) shown on the brand page's
// carousel and wherever a piece is shown before reveal (revealed = minted
// out). ImageDropzone's interaction and look, widened to accept video;
// uploads on select to /api/upload/collection-cover so the URL is ready
// for the create call.

import { useRef, useState } from "react";
import { Clapperboard, Loader2, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { CoverMedia } from "./CoverMedia";

const IMAGE_MAX = 8 * 1024 * 1024;
const VIDEO_MAX = 32 * 1024 * 1024;

export function CoverDropzone({
  value,
  onChange,
  className,
}: {
  value: string | null;
  onChange: (url: string | null) => void;
  className?: string;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function upload(file: File) {
    const isVideo = file.type.startsWith("video/");
    const isImage = file.type.startsWith("image/");
    if (!isVideo && !isImage) {
      setError("An image, GIF or video.");
      return;
    }
    if (file.size > (isVideo ? VIDEO_MAX : IMAGE_MAX)) {
      setError(isVideo ? "Video must be under 32MB." : "Image must be under 8MB.");
      return;
    }
    setError(null);
    setBusy(true);
    try {
      const form = new FormData();
      form.append("file", file);
      const res = await fetch("/api/upload/collection-cover", { method: "POST", body: form });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.message ?? data.error ?? "Upload failed.");
      onChange(data.publicUrl);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Upload failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={className} data-testid="cover-dropzone">
      <button
        type="button"
        onClick={() => inputRef.current?.click()}
        onDragOver={(e) => {
          e.preventDefault();
          if (!dragging) setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          const f = e.dataTransfer.files?.[0];
          if (f) void upload(f);
        }}
        className={cn(
          "group relative flex aspect-square w-full max-w-[208px] items-center justify-center overflow-hidden rounded-xl border-2 border-dashed transition",
          dragging
            ? "border-green-400/60 bg-green-400/5"
            : value
              ? "border-solid border-ink-700"
              : "border-ink-700/80 bg-ink-900/40 hover:border-ink-600 hover:bg-ink-900/70"
        )}
      >
        {value ? (
          <>
            <CoverMedia url={value} className="absolute inset-0" />
            <span className="absolute inset-0 flex items-center justify-center gap-1.5 bg-black/40 text-[13px] font-bold text-white opacity-0 transition group-hover:opacity-100">
              <Clapperboard size={15} /> Change
            </span>
            <span
              role="button"
              tabIndex={0}
              onClick={(e) => {
                e.stopPropagation();
                onChange(null);
              }}
              aria-label="Remove cover"
              className="absolute right-2 top-2 grid h-7 w-7 place-items-center rounded-full border border-white/20 bg-black/70 text-white transition hover:bg-black/90"
            >
              <X size={13} />
            </span>
          </>
        ) : busy ? (
          <span className="inline-flex items-center gap-2 text-[13px] font-semibold text-ink-300">
            <Loader2 size={16} className="animate-spin" /> Uploading…
          </span>
        ) : (
          <div className="flex flex-col items-center gap-2 px-4 py-4 text-center">
            <span className="grid h-11 w-11 place-items-center rounded-2xl border border-ink-700/80 bg-ink-800/80 text-ink-300 transition group-hover:text-white">
              <Clapperboard size={20} />
            </span>
            <span className="text-[13px] font-bold text-white">Add a cover</span>
            <span className="text-[11px] leading-snug text-ink-400">
              Image, GIF or video — shown until reveal
            </span>
          </div>
        )}
        <input
          ref={inputRef}
          type="file"
          accept="image/*,video/*"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void upload(f);
            e.currentTarget.value = "";
          }}
        />
      </button>
      {error ? <p className="mt-1.5 text-[12px] font-semibold text-rose-300">{error}</p> : null}
    </div>
  );
}

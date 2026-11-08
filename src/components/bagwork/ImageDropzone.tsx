"use client";

// Bag Work — cue-card graphic dropzone. Uploads immediately on select (so the
// URL is ready for the create call), mirroring the launchpad media pattern.

import { useRef, useState } from "react";
import { ImagePlus, X, Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";

export function ImageDropzone({
  value,
  onChange,
  className,
  compact = false,
  endpoint = "/api/upload/bounty-graphic",
  label = "Add a cue-card graphic",
}: {
  value: string | null;
  onChange: (url: string | null) => void;
  className?: string;
  /** Icon-only empty state for a small square slot (the create console's
   *  profile graphic on its banner); the label becomes the tooltip. */
  compact?: boolean;
  /** Upload route (defaults to the Bag Work bounty graphic endpoint —
   *  other features pass their own, e.g. /api/upload/syndicate-graphic). */
  endpoint?: string;
  /** Empty-state headline (defaults to the Bag Work copy). */
  label?: string;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function upload(file: File) {
    if (!file.type.startsWith("image/")) {
      setError("Images only (.jpg, .png, .gif).");
      return;
    }
    if (file.size > 8 * 1024 * 1024) {
      setError("Image must be under 8MB.");
      return;
    }
    setError(null);
    setBusy(true);
    try {
      const form = new FormData();
      form.append("file", file);
      const res = await fetch(endpoint, { method: "POST", body: form });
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
    <div className={className}>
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
          if (f) upload(f);
        }}
        className={cn(
          "group relative flex w-full items-center justify-center overflow-hidden rounded-xl border-2 border-dashed transition",
          compact ? "h-full min-h-0" : "min-h-[132px]",
          dragging
            ? "border-green-400/60 bg-green-400/5"
            : value
              ? "border-solid border-ink-700"
              : "border-ink-700/80 bg-ink-900/40 hover:border-ink-600 hover:bg-ink-900/70"
        )}
      >
        {value ? (
          <>
            <img src={value} alt="" aria-hidden className="absolute inset-0 h-full w-full object-cover" />
            <span className="absolute inset-0 flex items-center justify-center gap-1.5 bg-black/40 text-[13px] font-bold text-white opacity-0 transition group-hover:opacity-100">
              <ImagePlus size={15} /> Change
            </span>
            <span
              role="button"
              tabIndex={0}
              onClick={(e) => {
                e.stopPropagation();
                onChange(null);
              }}
              aria-label="Remove image"
              className="absolute right-2 top-2 grid h-7 w-7 place-items-center rounded-full border border-white/20 bg-black/70 text-white backdrop-blur transition hover:bg-black/90"
            >
              <X size={13} />
            </span>
          </>
        ) : busy ? (
          <span className="inline-flex items-center gap-2 text-[13px] font-semibold text-ink-300">
            <Loader2 size={16} className="animate-spin" /> Uploading…
          </span>
        ) : compact ? (
          <span title={label} aria-label={label} className="grid h-9 w-9 place-items-center rounded-xl border border-ink-700/80 bg-ink-800/80 text-ink-300 transition group-hover:text-white">
            <ImagePlus size={16} />
          </span>
        ) : (
          <div className="flex flex-col items-center gap-2 px-6 py-6 text-center">
            <span className="grid h-11 w-11 place-items-center rounded-2xl border border-ink-700/80 bg-ink-800/80 text-ink-300 transition group-hover:text-white">
              <ImagePlus size={20} />
            </span>
            <span className="text-[13px] font-bold text-white">{label}</span>
            <span className="text-[11.5px] text-ink-400">Drag &amp; drop or click — images only, 8MB</span>
          </div>
        )}
        <input
          ref={inputRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) upload(f);
            e.currentTarget.value = "";
          }}
        />
      </button>
      {error ? <p className="mt-1.5 text-[12px] font-semibold text-rose-300">{error}</p> : null}
    </div>
  );
}

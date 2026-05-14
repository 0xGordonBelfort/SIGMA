"use client";

import { useState } from "react";
import { Avatar } from "@/components/ui/Avatar";

export function AvatarUpload({
  initialUrl,
  alt,
  onUploaded,
}: {
  initialUrl?: string | null;
  alt: string;
  onUploaded?: (publicUrl: string) => void;
}) {
  const [url, setUrl] = useState(initialUrl ?? null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setLoading(true);
    try {
      const form = new FormData();
      form.append("file", file);
      const res = await fetch("/api/upload/avatar", {
        method: "POST",
        body: form,
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error ?? `Avatar upload failed (${res.status})`);
      }
      const { publicUrl } = await res.json();
      setUrl(publicUrl);
      onUploaded?.(publicUrl);
    } catch (err) {
      console.error("[avatar upload]", err);
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div>
      <div className="flex items-center gap-4">
        <Avatar src={url} alt={alt} size={96} />
        <label className="cursor-pointer">
          <input
            type="file"
            accept="image/*"
            className="hidden"
            onChange={handleFile}
            disabled={loading}
          />
          <span className="inline-flex items-center justify-center font-semibold transition bg-ink-700 text-white hover:bg-ink-600 border border-ink-600 h-10 px-5 text-sm rounded-full">
            {loading ? "Uploading..." : "Change profile picture"}
          </span>
        </label>
      </div>
      {error && <p className="mt-2 text-sm text-red-400">{error}</p>}
    </div>
  );
}

// Founder Badge section on /settings.
//
// Shows a brief description of what the founder badge is + an upload
// affordance for the founder. For non-founder accounts, the section
// is suppressed entirely (page.tsx wraps the render in an isFounder
// check, but this component also has a defensive check so it's safe
// to drop in anywhere).
//
// The actual upload + persistence logic mirrors the original block
// inside SettingsForm — POST /api/upload/founder-badge to get a
// public URL, then PATCH /api/me to persist `founderBadgeUrl` on the
// user row. The current value renders inline as a square preview so
// the founder can see what readers see.

"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { Camera, Loader2 } from "lucide-react";
import { VerifiedCheck } from "@/components/verification/VerifiedCheck";

export function FounderBadgeCard({
  initialBadgeUrl,
  isFounder,
}: {
  /** Current `founderBadgeUrl` from the User row, or null. */
  initialBadgeUrl: string | null;
  /** FOUNDER_EMAIL only — the one identity badges.ts ever renders a
   *  founder badge for. Admins used to get an upload whose result never
   *  appeared anywhere. */
  isFounder: boolean;
}) {
  const [badgeUrl, setBadgeUrl] = useState<string | null>(initialBadgeUrl);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  async function handleFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setUploading(true);
    try {
      const form = new FormData();
      form.append("file", file);
      const res = await fetch("/api/upload/founder-badge", {
        method: "POST",
        body: form,
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error ?? `Upload failed (${res.status})`);
      }
      const { publicUrl } = await res.json();
      // Persist immediately — no save button on this section. The preview
      // only flips once the PATCH lands: it used to show the new image
      // before (and regardless of) the save, so a failed write looked
      // successful until the next reload.
      const saveRes = await fetch("/api/me", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ founderBadgeUrl: publicUrl }),
      });
      if (!saveRes.ok) {
        const data = await saveRes.json().catch(() => ({}));
        throw new Error(
          typeof data.error === "string" && /\s/.test(data.error)
            ? data.error
            : `Couldn't save your badge (${saveRes.status}). Try again.`
        );
      }
      setBadgeUrl(publicUrl);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setUploading(false);
    }
  }

  // Non-founder view — explainer only, no upload.
  if (!isFounder) {
    return (
      <p className="text-[13px] text-ink-300 leading-relaxed">
        The founder badge is reserved for Sigma&apos;s founder. Active
        organization owners get a badge through their organization —{" "}
        <Link href="/orgs" className="text-white underline">
          set one up
        </Link>{" "}
        and its badge appears next to your name.
      </p>
    );
  }

  return (
    <div className="space-y-3">
      <p className="text-[13px] text-ink-300 leading-relaxed">
        Upload a square graphic that replaces the default gold check on
        your byline. Founder-only.
      </p>

      <div className="flex items-center gap-4">
        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          disabled={uploading}
          className="relative w-20 h-20 rounded-2xl bg-ink-800 border border-ink-600 hover:border-white transition flex items-center justify-center overflow-hidden shrink-0"
        >
          {badgeUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={badgeUrl}
              alt="founder badge"
              className="w-full h-full object-cover"
            />
          ) : uploading ? (
            <Loader2 size={20} className="animate-spin text-ink-400" />
          ) : (
            <Camera size={20} className="text-ink-400" />
          )}
        </button>
        <div className="flex items-center gap-1.5 text-sm text-ink-300">
          <VerifiedCheck size={16} />
          <span>How your badge will appear in feeds</span>
        </div>
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          hidden
          onChange={handleFile}
        />
      </div>

      {error && (
        <p className="text-[12px] text-red-400" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

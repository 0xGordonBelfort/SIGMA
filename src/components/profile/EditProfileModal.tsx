"use client";

// Edit Profile modal — the working editor the profile header's
// "Edit profile" button opens (it previously dead-ended at /settings,
// which has no profile editor). Follows the house small-modal recipe
// (portal → z-[300] → overlay-in backdrop + pop-in panel, Esc + body
// scroll lock) and the standard input/CTA styles.
//
// Persistence contract:
//   - Banner/avatar files upload immediately on select via
//     POST /api/upload/banner|avatar (multipart "file" → { publicUrl })
//     and are STAGED locally — nothing is saved until the green Save.
//   - Save sends only the changed fields to PATCH /api/me. Empty string
//     on websiteUrl/avatarUrl/bannerUrl is the API's explicit "clear"
//     sentinel (coerced to null server-side). displayName has no null
//     coercion on the API, so a blank name is rejected client-side
//     instead of saving as "".

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Image from "next/image";
import { Avatar } from "@/components/ui/Avatar";
import { Camera, Loader2, Trash2, X } from "lucide-react";

export interface EditableProfile {
  displayName: string | null;
  bio: string | null;
  websiteUrl: string | null;
  avatarUrl: string | null;
  bannerUrl: string | null;
}

const MAX_IMAGE_BYTES = 8 * 1024 * 1024; // mirrors the upload routes' cap

export function EditProfileModal({
  username,
  initial,
  onClose,
  onSaved,
}: {
  username: string;
  initial: EditableProfile;
  onClose: () => void;
  onSaved: (next: EditableProfile) => void;
}) {
  const [mounted, setMounted] = useState(false);
  const [displayName, setDisplayName] = useState(initial.displayName ?? "");
  const [bio, setBio] = useState(initial.bio ?? "");
  const [website, setWebsite] = useState(initial.websiteUrl ?? "");
  // Staged image URLs — "" means "cleared", per the PATCH /api/me sentinel.
  const [avatarUrl, setAvatarUrl] = useState(initial.avatarUrl ?? "");
  const [bannerUrl, setBannerUrl] = useState(initial.bannerUrl ?? "");
  const [uploading, setUploading] = useState<"avatar" | "banner" | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const avatarInputRef = useRef<HTMLInputElement>(null);
  const bannerInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => setMounted(true), []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [onClose]);

  const normalizedSite = (() => {
    const s = website.trim();
    if (!s) return "";
    return /^https?:\/\//i.test(s) ? s : `https://${s}`;
  })();

  const hasChanges =
    displayName.trim() !== (initial.displayName ?? "") ||
    bio.trim() !== (initial.bio ?? "") ||
    normalizedSite !== (initial.websiteUrl ?? "") ||
    avatarUrl !== (initial.avatarUrl ?? "") ||
    bannerUrl !== (initial.bannerUrl ?? "");

  async function handleFile(kind: "avatar" | "banner", file: File | null) {
    if (!file) return;
    setError(null);
    if (!file.type.startsWith("image/")) {
      setError("Only image files are supported.");
      return;
    }
    if (file.size > MAX_IMAGE_BYTES) {
      setError("Images must be under 8MB.");
      return;
    }
    setUploading(kind);
    try {
      const form = new FormData();
      form.append("file", file);
      const res = await fetch(`/api/upload/${kind}`, {
        method: "POST",
        body: form,
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(
          typeof data.error === "string" && data.error !== "UNAUTHORIZED"
            ? data.error
            : `Upload failed (${res.status})`
        );
      }
      const { publicUrl } = await res.json();
      if (kind === "avatar") setAvatarUrl(publicUrl);
      else setBannerUrl(publicUrl);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Upload failed — try again.");
    } finally {
      setUploading(null);
    }
  }

  async function handleSave() {
    if (saving || uploading) return;
    setError(null);
    const name = displayName.trim();
    // Only reject a blank name when the user actually CLEARED an existing
    // one — new accounts start with displayName = null (auth.ts sets none),
    // so an untouched empty field must not block avatar/bio/banner saves
    // (an unchanged name is never sent in the payload anyway).
    if (!name && (initial.displayName ?? "") !== "") {
      setError("Display name can’t be blank.");
      return;
    }

    const payload: Record<string, string> = {};
    if (name !== (initial.displayName ?? "")) payload.displayName = name;
    if (bio.trim() !== (initial.bio ?? "")) payload.bio = bio.trim();
    if (normalizedSite !== (initial.websiteUrl ?? ""))
      payload.websiteUrl = normalizedSite;
    if (avatarUrl !== (initial.avatarUrl ?? "")) payload.avatarUrl = avatarUrl;
    if (bannerUrl !== (initial.bannerUrl ?? "")) payload.bannerUrl = bannerUrl;
    if (Object.keys(payload).length === 0) {
      onClose();
      return;
    }

    setSaving(true);
    try {
      const res = await fetch("/api/me", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        // Handle-validation style errors arrive as human-readable strings;
        // codes (INVALID_BODY / UNAUTHORIZED) get a friendly fallback.
        const msg =
          typeof data.error === "string" && /[a-z] /i.test(data.error)
            ? data.error
            : "Couldn’t save changes — try again.";
        throw new Error(msg);
      }
      const u = data.user ?? {};
      onSaved({
        displayName: u.displayName ?? name,
        bio: u.bio ?? bio.trim(),
        websiteUrl: u.websiteUrl ?? (normalizedSite || null),
        avatarUrl: u.avatarUrl ?? (avatarUrl || null),
        bannerUrl: u.bannerUrl ?? (bannerUrl || null),
      });
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "Couldn’t save changes — try again."
      );
      setSaving(false);
    }
  }

  if (!mounted) return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[300] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Edit profile"
    >
      <button
        type="button"
        aria-label="Close"
        onClick={onClose}
        className="animate-sigma-overlay-in absolute inset-0 cursor-default bg-black/75 backdrop-blur-sm"
      />
      <div className="animate-sigma-pop-in relative flex w-full max-w-lg flex-col overflow-hidden rounded-3xl border border-ink-700 bg-ink-900 shadow-[0_24px_80px_-12px_rgba(0,0,0,0.85)] max-h-[min(720px,calc(100dvh-2rem))]">
        {/* Header — close / title / Save, X-style. */}
        <div className="flex shrink-0 items-center justify-between border-b border-ink-800 px-4 py-3">
          <div className="flex items-center gap-3">
            <button
              type="button"
              aria-label="Close"
              onClick={onClose}
              className="grid h-8 w-8 place-items-center rounded-full text-ink-400 transition hover:bg-white/5 hover:text-white"
            >
              <X size={18} />
            </button>
            <h2 className="text-sm font-bold text-white">Edit profile</h2>
          </div>
          <button
            type="button"
            onClick={handleSave}
            disabled={saving || uploading !== null || !hasChanges}
            className="inline-flex h-8 items-center gap-2 rounded-full bg-green-500 px-4 text-sm font-bold text-green-950 transition hover:bg-green-400 active:scale-[0.98] disabled:opacity-60"
          >
            {saving && <Loader2 size={14} className="animate-spin" />}
            Save
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto">
          {/* Banner — full-bleed preview with upload/remove overlay,
              same aspect-[3/1] geometry as the live ProfileBanner. */}
          <div className="relative aspect-[3/1] w-full overflow-hidden bg-ink-800">
            {bannerUrl ? (
              <Image
                src={bannerUrl}
                alt="Banner preview"
                fill
                sizes="512px"
                className="object-cover"
              />
            ) : (
              <div className="h-full w-full bg-gradient-to-br from-ink-700 to-ink-900" />
            )}
            <div className="absolute inset-0 flex items-center justify-center gap-3 bg-black/30">
              <button
                type="button"
                aria-label="Change banner"
                onClick={() => bannerInputRef.current?.click()}
                disabled={uploading !== null}
                className="grid h-10 w-10 place-items-center rounded-full bg-black/60 text-white backdrop-blur-md transition hover:bg-black/80 active:scale-[0.98] disabled:opacity-60"
              >
                {uploading === "banner" ? (
                  <Loader2 size={17} className="animate-spin" />
                ) : (
                  <Camera size={17} />
                )}
              </button>
              {bannerUrl && (
                <button
                  type="button"
                  aria-label="Remove banner"
                  onClick={() => setBannerUrl("")}
                  disabled={uploading !== null}
                  className="grid h-10 w-10 place-items-center rounded-full bg-black/60 text-white backdrop-blur-md transition hover:bg-black/80 active:scale-[0.98] disabled:opacity-60"
                >
                  <Trash2 size={16} />
                </button>
              )}
            </div>
          </div>

          {/* Avatar — overlaps the banner like the live profile. */}
          <div className="relative -mt-10 px-4">
            <div className="relative inline-block">
              <div className="rounded-2xl ring-4 ring-ink-900">
                <Avatar
                  src={avatarUrl || null}
                  alt={username}
                  size={80}
                  className="!rounded-2xl"
                />
              </div>
              <button
                type="button"
                aria-label="Change profile picture"
                onClick={() => avatarInputRef.current?.click()}
                disabled={uploading !== null}
                className="absolute inset-0 grid place-items-center rounded-2xl bg-black/40 text-white opacity-0 transition hover:opacity-100 focus-visible:opacity-100 disabled:opacity-60"
              >
                {uploading === "avatar" ? (
                  <Loader2 size={16} className="animate-spin" />
                ) : (
                  <Camera size={16} />
                )}
              </button>
            </div>
          </div>

          {error && (
            <p className="px-4 pt-3 text-[12px] text-red-400" role="alert">
              {error}
            </p>
          )}

          <div className="space-y-4 px-4 py-4">
            <label className="block">
              <span className="mb-1.5 flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-ink-400">
                Display name
                <span className="tabular-nums normal-case tracking-normal text-ink-500">
                  {displayName.length}/80
                </span>
              </span>
              <input
                type="text"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                maxLength={80}
                placeholder="Your name"
                className="w-full rounded-xl border border-ink-700 bg-ink-800 px-3 py-2 text-sm text-white placeholder:text-ink-400 focus:border-white focus:outline-none"
              />
            </label>

            <label className="block">
              <span className="mb-1.5 flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-ink-400">
                Bio
                <span className="tabular-nums normal-case tracking-normal text-ink-500">
                  {bio.length}/280
                </span>
              </span>
              <textarea
                value={bio}
                onChange={(e) => setBio(e.target.value)}
                maxLength={280}
                rows={3}
                placeholder="Tell people about yourself"
                className="w-full resize-none rounded-xl border border-ink-700 bg-ink-800 px-3 py-2 text-sm text-white placeholder:text-ink-400 focus:border-white focus:outline-none"
              />
            </label>

            <label className="block">
              <span className="mb-1.5 block text-[11px] font-semibold uppercase tracking-wider text-ink-400">
                Website
              </span>
              <input
                type="url"
                value={website}
                onChange={(e) => setWebsite(e.target.value)}
                maxLength={200}
                placeholder="https://yoursite.com"
                className="w-full rounded-xl border border-ink-700 bg-ink-800 px-3 py-2 text-sm text-white placeholder:text-ink-400 focus:border-white focus:outline-none"
              />
            </label>
          </div>
        </div>

        <input
          ref={avatarInputRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(e) => {
            handleFile("avatar", e.target.files?.[0] ?? null);
            e.target.value = "";
          }}
        />
        <input
          ref={bannerInputRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(e) => {
            handleFile("banner", e.target.files?.[0] ?? null);
            e.target.value = "";
          }}
        />
      </div>
    </div>,
    document.body
  );
}

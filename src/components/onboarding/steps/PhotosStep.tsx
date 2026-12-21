"use client";

// Step 4 · "Pick a picture and banner" (canvas boards ProfilePhotos and
// Web-ProfilePhotos). Founder, 2026-12-20/21: no swatches, no extra buttons,
// no "Use my X picture". The card's two placeholder tiles, the banner and the
// picture, are each one upload button with a small camera on it: the gray
// placeholder and the gradient banner until the person uploads their own,
// from the camera roll or their files.
//
// Uploads go through POST /api/upload/{avatar,banner} as the profile form
// sends them (image only, 8 MB). Continue saves both as absolute URLs
// (PATCH /api/me); × skips the step, and the server gives a skipped picture
// or banner its preset.
import { useRef, useState } from "react";
import {
  avatarUrlFor,
  bannerUrlFor,
  type AvatarChoice,
  type BannerChoice,
} from "./presets";
import { checkImageFile, patchMe, uploadImage } from "./api";
import { ProfileCard } from "./ProfileCard";
import { ContinueButton, StepError, StepHeading, StepShell, type StepNav } from "./StepShell";

export function PhotosStep({
  nav,
  preview,
  name,
  handle,
  banner,
  onBanner,
  avatar,
  onAvatar,
  finishing,
  finishMessage,
  onSaved,
}: {
  nav: StepNav;
  preview: boolean;
  name: string;
  handle: string;
  banner: BannerChoice;
  onBanner: (c: BannerChoice) => void;
  avatar: AvatarChoice;
  onAvatar: (c: AvatarChoice) => void;
  finishing: boolean;
  finishMessage: { tone: "error" | "note"; text: string } | null;
  onSaved: () => void;
}) {
  const [uploading, setUploading] = useState<"avatar" | "banner" | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const bannerInput = useRef<HTMLInputElement>(null);
  const avatarInput = useRef<HTMLInputElement>(null);
  const busy = uploading !== null || saving || finishing;

  async function onFile(kind: "avatar" | "banner", file: File | null) {
    if (!file) return;
    setError(null);
    setUploading(kind);
    try {
      let url: string;
      if (preview) {
        checkImageFile(file);
        url = URL.createObjectURL(file);
      } else {
        url = await uploadImage(kind, file);
      }
      if (kind === "avatar") onAvatar({ kind: "custom", url });
      else onBanner({ kind: "custom", url });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Upload failed — try again.");
    } finally {
      setUploading(null);
    }
  }

  async function onContinue() {
    if (busy) return;
    setError(null);
    if (preview) {
      onSaved();
      return;
    }
    setSaving(true);
    try {
      await patchMe({ avatarUrl: avatarUrlFor(avatar), bannerUrl: bannerUrlFor(banner) });
      onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't save your profile — please try again.");
      setSaving(false);
    }
  }

  const pickBanner = () => {
    if (!busy) bannerInput.current?.click();
  };
  const pickAvatar = () => {
    if (!busy) avatarInput.current?.click();
  };

  return (
    <StepShell
      {...nav}
      navDisabled={nav.navDisabled || busy}
      footer={<ContinueButton onClick={onContinue} busy={saving || finishing} disabled={uploading !== null} />}
    >
      <div className="pt-[26px] md:pt-[30px]">
        <StepHeading size={28} title="Pick a picture and banner" />
      </div>

      <div className="flex flex-col gap-5 pt-5 md:pt-[26px]">
        <ProfileCard
          variant="photos"
          banner={banner}
          avatar={avatar}
          name={name}
          handle={handle}
          onUploadBanner={pickBanner}
          onUploadAvatar={pickAvatar}
          uploading={uploading}
          disabled={busy}
        />

        {error ? <StepError>{error}</StepError> : null}
        {finishMessage?.tone === "error" ? <StepError>{finishMessage.text}</StepError> : null}
        {finishMessage?.tone === "note" ? (
          <p role="status" className="text-[14px] font-normal leading-[20px] text-[#a1a1aa]">
            {finishMessage.text}
          </p>
        ) : null}
      </div>

      <input
        ref={bannerInput}
        type="file"
        accept="image/*"
        aria-label="Upload a banner"
        tabIndex={-1}
        className="hidden"
        onChange={(e) => {
          void onFile("banner", e.target.files?.[0] ?? null);
          // Reset, so picking the same file again after a failure still fires.
          e.target.value = "";
        }}
      />
      <input
        ref={avatarInput}
        type="file"
        accept="image/*"
        aria-label="Upload a picture"
        tabIndex={-1}
        className="hidden"
        onChange={(e) => {
          void onFile("avatar", e.target.files?.[0] ?? null);
          e.target.value = "";
        }}
      />
    </StepShell>
  );
}

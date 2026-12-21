"use client";

// Step 4 · "Pick a picture and banner" (canvas boards ProfilePhotos and
// Web-ProfilePhotos). The card previews the choice live. Founder, 2026-12-20:
// no colour swatches. The picture stays the gray placeholder or a photo the
// person uploads; the banner stays the gradient default or their upload. So
// below the card there are two buttons, Upload banner and Upload photo
// (Change … once used), the card's camera buttons do the same, and an account
// signed in with X also gets "Use my X picture", a toggle. Once a photo or
// banner is uploaded, the × beside it goes back to the default: the two
// choices stay the default or an upload.
//
// Uploads go through POST /api/upload/{avatar,banner} as the profile form
// sends them (image only, 8 MB).
// Continue saves both as absolute URLs (PATCH /api/me); × skips the step, and
// the server gives a skipped picture or banner its preset.
import { useRef, useState, type Dispatch, type Ref, type SetStateAction } from "react";
import { cn } from "@/lib/utils";
import {
  DEFAULT_AVATAR,
  DEFAULT_BANNER,
  avatarUrlFor,
  bannerUrlFor,
  type AvatarChoice,
  type BannerChoice,
} from "./presets";
import { checkImageFile, copyXPicture, patchMe, uploadImage } from "./api";
import { CameraIcon, CloseIcon, Spinner, XGlyph } from "./icons";
import { ProfileCard } from "./ProfileCard";
import { ContinueButton, StepError, StepHeading, StepShell, type StepNav } from "./StepShell";

/** What has been uploaded (or copied from X) this visit. Kept by
 *  ProfileSteps, so coming back to this step keeps the choice. */
export interface PhotoUploads {
  banner: string | null;
  avatar: string | null;
  x: string | null;
}

// The step's secondary button (SURF fill, LINE border). While something is in
// flight the buttons are aria-disabled, not disabled, so the one that started
// an upload keeps keyboard focus; clicks are ignored.
const SECONDARY =
  "flex h-12 min-w-0 items-center justify-center gap-2 rounded-[14px] border border-[#2c2c31] bg-[#1c1c1f] px-3 text-[15px] font-semibold text-white transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-black aria-disabled:cursor-not-allowed aria-disabled:opacity-60 md:hover:bg-[#232327]";

export function PhotosStep({
  nav,
  preview,
  name,
  handle,
  banner,
  onBanner,
  avatar,
  onAvatar,
  uploads,
  onUploads,
  xPictureUrl,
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
  uploads: PhotoUploads;
  onUploads: Dispatch<SetStateAction<PhotoUploads>>;
  /** The account's X picture (signed in with X), or null: no X tile. */
  xPictureUrl: string | null;
  finishing: boolean;
  finishMessage: { tone: "error" | "note"; text: string } | null;
  onSaved: () => void;
}) {
  const [uploading, setUploading] = useState<"avatar" | "banner" | "x" | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const bannerInput = useRef<HTMLInputElement>(null);
  const avatarInput = useRef<HTMLInputElement>(null);
  // The × goes away once pressed: focus moves to the row's upload button.
  const bannerButton = useRef<HTMLButtonElement>(null);
  const avatarButton = useRef<HTMLButtonElement>(null);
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
      if (kind === "avatar") {
        onUploads((u) => ({ ...u, avatar: url }));
        onAvatar({ kind: "custom", url });
      } else {
        onUploads((u) => ({ ...u, banner: url }));
        onBanner({ kind: "custom", url });
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Upload failed — try again.");
    } finally {
      setUploading(null);
    }
  }

  async function pickXPicture() {
    if (!xPictureUrl || busy) return;
    setError(null);
    if (uploads.x) {
      onAvatar({ kind: "x", url: uploads.x });
      return;
    }
    setUploading("x");
    try {
      const url = preview ? xPictureUrl : await copyXPicture(xPictureUrl);
      onUploads((u) => ({ ...u, x: url }));
      onAvatar({ kind: "x", url });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't copy your X picture. Upload it instead.");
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
  const resetBanner = () => {
    if (busy) return;
    onBanner({ kind: "preset", id: DEFAULT_BANNER });
    requestAnimationFrame(() => bannerButton.current?.focus());
  };
  const resetAvatar = () => {
    if (busy) return;
    onAvatar({ kind: "preset", id: DEFAULT_AVATAR });
    requestAnimationFrame(() => avatarButton.current?.focus());
  };
  // Pressed again, the X picture gives way to what was there before it: this
  // visit's upload, or the gray placeholder.
  const toggleXPicture = () => {
    if (busy) return;
    if (avatar.kind === "x") {
      onAvatar(uploads.avatar ? { kind: "custom", url: uploads.avatar } : { kind: "preset", id: DEFAULT_AVATAR });
      return;
    }
    void pickXPicture();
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
          uploading={uploading === "x" ? null : uploading}
          disabled={busy}
        />

        {/* One full-width row each, so no label is ever cut on a narrow phone. */}
        <div className="flex flex-col gap-2.5">
          <UploadRow
            buttonRef={bannerButton}
            label={banner.kind === "custom" ? "Change banner" : "Upload banner"}
            loading={uploading === "banner"}
            disabled={busy}
            onUpload={pickBanner}
            onReset={banner.kind === "custom" ? resetBanner : null}
            resetLabel="Use the default banner"
          />
          <UploadRow
            buttonRef={avatarButton}
            label={avatar.kind === "custom" ? "Change photo" : "Upload photo"}
            loading={uploading === "avatar"}
            disabled={busy}
            onUpload={pickAvatar}
            onReset={avatar.kind === "custom" ? resetAvatar : null}
            resetLabel="Use the gray placeholder"
          />
          {xPictureUrl ? (
            <button
              type="button"
              aria-pressed={avatar.kind === "x"}
              onClick={toggleXPicture}
              aria-disabled={busy || undefined}
              className={cn(SECONDARY, avatar.kind === "x" && "border-[#4ade80]")}
            >
              {uploading === "x" ? <Spinner size={16} className="text-white" /> : <XGlyph />}
              <span>Use my X picture</span>
            </button>
          ) : null}
        </div>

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

/** Upload (or Change) a banner or a photo, and, once one is uploaded, the ×
 *  that goes back to the default. */
function UploadRow({
  buttonRef,
  label,
  loading,
  disabled,
  onUpload,
  onReset,
  resetLabel,
}: {
  buttonRef: Ref<HTMLButtonElement>;
  label: string;
  loading: boolean;
  disabled: boolean;
  onUpload: () => void;
  onReset: (() => void) | null;
  resetLabel: string;
}) {
  return (
    <div className="flex gap-2">
      <button
        ref={buttonRef}
        type="button"
        onClick={onUpload}
        aria-disabled={disabled || undefined}
        className={cn(SECONDARY, "flex-1")}
      >
        {loading ? <Spinner size={16} className="text-white" /> : <CameraIcon />}
        <span className="truncate">{label}</span>
      </button>
      {onReset ? (
        <button
          type="button"
          aria-label={resetLabel}
          title={resetLabel}
          onClick={onReset}
          aria-disabled={disabled || undefined}
          className={cn(SECONDARY, "w-12 flex-none px-0")}
        >
          <CloseIcon />
        </button>
      ) : null}
    </div>
  );
}

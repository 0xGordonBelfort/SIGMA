"use client";

// Step 4 · "Pick a picture and banner" (canvas boards ProfilePhotos and
// Web-ProfilePhotos). The card previews the choice live; below it, four banner
// presets and an upload tile, then three picture presets, an upload tile and,
// when the account has an X picture, "Use my X picture". One of each preset is
// preselected (Ripple, Graphite), the canvas's 2px green ring marks the choice.
//
// Uploads go through POST /api/upload/{avatar,banner} as the profile form
// sends them (image only, 8 MB). Once a tile holds an upload it becomes a
// swatch for it, and the camera buttons on the card upload a new one.
// Continue saves both as absolute URLs (PATCH /api/me); × skips the step, and
// the server gives a skipped picture or banner its preset.
/* eslint-disable @next/next/no-img-element -- previews of uploads and the copied X picture. */
import { useRef, useState, type Dispatch, type SetStateAction } from "react";
import { cn } from "@/lib/utils";
import { LABEL_CLASS } from "@/components/signin/tokens";
import {
  AVATAR_PRESETS,
  BANNER_PRESETS,
  avatarUrlFor,
  bannerUrlFor,
  type AvatarChoice,
  type BannerChoice,
} from "./presets";
import { checkImageFile, copyXPicture, patchMe, uploadImage } from "./api";
import { CameraIcon, PersonGlyph, Spinner, XGlyph } from "./icons";
import { ProfileCard } from "./ProfileCard";
import { ContinueButton, StepError, StepHeading, StepShell, type StepNav } from "./StepShell";

/** The canvas sets no line-height on labels: "normal", not the app's 1.5. */
const LABEL = `${LABEL_CLASS} leading-[normal]`;

/** What has been uploaded (or copied from X) this visit, so a tile keeps its
 *  upload after the person tries a preset. Kept by ProfileSteps. */
export interface PhotoUploads {
  banner: string | null;
  avatar: string | null;
  x: string | null;
}

// While something is in flight the tiles are aria-disabled, not disabled, so
// the tile that started an upload keeps keyboard focus; clicks are ignored.
const SWATCH_RING =
  "outline outline-2 outline-offset-2 focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-4 focus-visible:ring-offset-black aria-disabled:cursor-not-allowed";
const ring = (on: boolean) => (on ? "outline-[#4ade80]" : "outline-transparent");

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
  const chooseBanner = (c: BannerChoice) => {
    if (!busy) onBanner(c);
  };
  const chooseAvatar = (c: AvatarChoice) => {
    if (!busy) onAvatar(c);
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

        <div className="flex flex-col gap-2.5">
          <div id="onboarding-banner-label" className={LABEL}>
            Banner
          </div>
          <div role="group" aria-labelledby="onboarding-banner-label" className="flex gap-2.5">
            {BANNER_PRESETS.map((p) => {
              const on = banner.kind === "preset" && banner.id === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  aria-label={`${p.label} banner`}
                  aria-pressed={on}
                  onClick={() => chooseBanner({ kind: "preset", id: p.id })}
                  aria-disabled={busy || undefined}
                  style={p.style}
                  className={cn("h-11 min-w-0 max-w-[56px] flex-1 rounded-[10px]", SWATCH_RING, ring(on))}
                />
              );
            })}
            <UploadTile
              shape="banner"
              label={uploads.banner ? "Your uploaded banner" : "Upload a banner"}
              image={uploads.banner}
              selected={banner.kind === "custom"}
              loading={uploading === "banner"}
              disabled={busy}
              onClick={() => (uploads.banner ? chooseBanner({ kind: "custom", url: uploads.banner }) : pickBanner())}
            />
          </div>
        </div>

        <div className="flex flex-col gap-2.5">
          <div id="onboarding-picture-label" className={LABEL}>
            Picture
          </div>
          <div role="group" aria-labelledby="onboarding-picture-label" className="flex items-center gap-3">
            {AVATAR_PRESETS.map((p) => {
              const on = avatar.kind === "preset" && avatar.id === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  aria-label={`${p.label} picture`}
                  aria-pressed={on}
                  onClick={() => chooseAvatar({ kind: "preset", id: p.id })}
                  aria-disabled={busy || undefined}
                  style={{ backgroundColor: p.fill }}
                  className={cn(
                    "flex aspect-square min-w-0 max-w-[48px] flex-1 items-center justify-center rounded-[6px]",
                    SWATCH_RING,
                    ring(on)
                  )}
                >
                  <PersonGlyph size="54%" />
                </button>
              );
            })}
            <UploadTile
              shape="square"
              label={uploads.avatar ? "Your uploaded picture" : "Upload a picture"}
              image={uploads.avatar}
              selected={avatar.kind === "custom"}
              loading={uploading === "avatar"}
              disabled={busy}
              onClick={() => (uploads.avatar ? chooseAvatar({ kind: "custom", url: uploads.avatar }) : pickAvatar())}
            />
            {xPictureUrl ? (
              <button
                type="button"
                aria-label="Use my X picture"
                aria-pressed={avatar.kind === "x"}
                onClick={pickXPicture}
                aria-disabled={busy || undefined}
                className={cn(
                  "flex aspect-square min-w-0 max-w-[48px] flex-1 items-center justify-center rounded-[6px] border border-[#2c2c31] bg-[#1c1c1f]",
                  SWATCH_RING,
                  ring(avatar.kind === "x")
                )}
              >
                {uploading === "x" ? <Spinner size={16} className="text-white" /> : <XGlyph />}
              </button>
            ) : null}
          </div>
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

/** The dashed camera tile, or, once it holds an upload, a swatch of it. */
function UploadTile({
  shape,
  label,
  image,
  selected,
  loading,
  disabled,
  onClick,
}: {
  shape: "banner" | "square";
  label: string;
  image: string | null;
  selected: boolean;
  loading: boolean;
  disabled: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={image ? selected : undefined}
      onClick={onClick}
      aria-disabled={disabled || undefined}
      className={cn(
        "relative flex min-w-0 flex-1 items-center justify-center overflow-hidden bg-transparent",
        shape === "banner" ? "h-11 max-w-[56px] rounded-[10px]" : "aspect-square max-w-[48px] rounded-[6px]",
        image ? "border border-[#2c2c31]" : "border border-dashed border-[#52525b]",
        SWATCH_RING,
        ring(selected)
      )}
    >
      {image ? <img src={image} alt="" className="absolute inset-0 h-full w-full object-cover" /> : null}
      {loading ? (
        <span className="relative flex">
          <Spinner size={16} className="text-white" />
        </span>
      ) : image ? null : (
        <CameraIcon />
      )}
    </button>
  );
}

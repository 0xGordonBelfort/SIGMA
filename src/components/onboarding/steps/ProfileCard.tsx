"use client";

// The profile card from the canvas (gen.py name_card and photo_editor): the
// banner, the square picture overlapping it, the name and the @handle. The
// name step shows it as a live preview; the picture step adds the two camera
// buttons. Sizes follow the canvas's phone and web boards and move between
// them with the screen width (390px → 768px) instead of jumping:
//   name step   banner 110 → 124, picture 72 → 84
//   photo step  banner 120 → 130, picture 80 → 84
// The picture's corner, its overlap and the text's offset all derive from its
// size, as on the canvas (radius 0.12 of the side, half of it over the banner).
/* eslint-disable @next/next/no-img-element -- previews of S3 uploads and the
   copied X picture; next/image would need every host in remotePatterns. */
import type { CSSProperties } from "react";
import {
  AVATAR_PRESETS,
  BANNER_PRESETS,
  type AvatarChoice,
  type BannerChoice,
} from "./presets";
import { CameraIcon, PersonGlyph, Spinner } from "./icons";

const SIZES = {
  name: {
    banner: "clamp(110px, calc(110px + (100vw - 390px) * 0.037), 124px)",
    avatar: "clamp(72px, calc(72px + (100vw - 390px) * 0.0317), 84px)",
  },
  photos: {
    banner: "clamp(120px, calc(120px + (100vw - 390px) * 0.0265), 130px)",
    avatar: "clamp(80px, calc(80px + (100vw - 390px) * 0.0106), 84px)",
  },
} as const;

export function bannerFill(choice: BannerChoice): CSSProperties {
  if (choice.kind === "preset") {
    return BANNER_PRESETS.find((p) => p.id === choice.id)?.style ?? {};
  }
  return { backgroundColor: "#0a0a0b" };
}

export function avatarFill(choice: AvatarChoice): string {
  if (choice.kind === "preset") return AVATAR_PRESETS.find((p) => p.id === choice.id)?.fill ?? "#3f3f46";
  return "#3f3f46";
}

export function ProfileCard({
  variant,
  banner,
  avatar,
  name,
  handle,
  onUploadBanner,
  onUploadAvatar,
  uploading = null,
  disabled = false,
}: {
  variant: "name" | "photos";
  banner: BannerChoice;
  avatar: AvatarChoice;
  name: string;
  handle: string;
  /** Picture step only: the banner and the picture are each one upload
   *  button (the whole tile), with a small camera on it. */
  onUploadBanner?: () => void;
  onUploadAvatar?: () => void;
  uploading?: "avatar" | "banner" | null;
  disabled?: boolean;
}) {
  const size = SIZES[variant];
  const vars = { "--banner-h": size.banner, "--av": size.avatar } as CSSProperties;
  const cleanHandle = handle.trim();
  const nameShown = name.trim() || (cleanHandle ? `@${cleanHandle}` : "Your name");
  const handleShown = `@${cleanHandle || "yourhandle"}`;

  return (
    <div style={vars} className="overflow-hidden rounded-[22px] border border-[#2c2c31] bg-[#141416]">
      <div className="relative h-[var(--banner-h)]" style={bannerFill(banner)}>
        {banner.kind === "custom" ? (
          <img src={banner.url} alt="" aria-hidden="true" className="absolute inset-0 h-full w-full object-cover" />
        ) : null}
        {onUploadBanner ? (
          <button
            type="button"
            aria-label={banner.kind === "custom" ? "Change banner" : "Upload a banner"}
            onClick={disabled ? undefined : onUploadBanner}
            aria-disabled={disabled || undefined}
            className="absolute inset-0 flex items-start justify-end p-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-white aria-disabled:cursor-not-allowed"
          >
            <span
              aria-hidden="true"
              className="flex h-[34px] w-[34px] items-center justify-center rounded-full bg-[rgba(0,0,0,0.55)]"
            >
              {uploading === "banner" ? <Spinner size={16} className="text-white" /> : <CameraIcon />}
            </span>
          </button>
        ) : null}
      </div>

      <div className="relative px-[18px] pb-[18px] pt-[calc(var(--av)*0.5+10px)]">
        {onUploadAvatar ? (
          <button
            type="button"
            aria-label={avatar.kind === "preset" ? "Upload a picture" : "Change picture"}
            onClick={disabled ? undefined : onUploadAvatar}
            aria-disabled={disabled || undefined}
            className="absolute left-[18px] top-[calc(var(--av)*-0.5)] h-[var(--av)] w-[var(--av)] rounded-[max(5px,calc(var(--av)*0.12))] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-[#141416] aria-disabled:cursor-not-allowed"
          >
            <span
              className="flex h-full w-full items-center justify-center overflow-hidden rounded-[inherit] border-4 border-[#141416]"
              style={{ backgroundColor: avatarFill(avatar) }}
            >
              {avatar.kind === "preset" ? (
                <PersonGlyph size="calc(var(--av) * 0.55)" />
              ) : (
                <img src={avatar.url} alt="" className="h-full w-full object-cover" />
              )}
            </span>
            <span
              aria-hidden="true"
              className="absolute bottom-0 right-0 flex h-[30px] w-[30px] items-center justify-center rounded-full border-2 border-[#141416] bg-[#2a2a2f]"
            >
              {uploading === "avatar" ? <Spinner size={14} className="text-white" /> : <CameraIcon />}
            </span>
          </button>
        ) : (
          <div
            role="img"
            aria-label="Profile picture"
            className="absolute left-[18px] top-[calc(var(--av)*-0.5)] flex h-[var(--av)] w-[var(--av)] items-center justify-center overflow-hidden rounded-[max(5px,calc(var(--av)*0.12))] border-4 border-[#141416]"
            style={{ backgroundColor: avatarFill(avatar) }}
          >
            {avatar.kind === "preset" ? (
              <PersonGlyph size="calc(var(--av) * 0.55)" />
            ) : (
              <img src={avatar.url} alt="" className="h-full w-full object-cover" />
            )}
          </div>
        )}
        <div className="truncate text-[22px] font-bold leading-[normal] tracking-[-0.01em] text-white">{nameShown}</div>
        <div className="mt-0.5 truncate text-[15px] font-normal leading-[normal] text-[#a1a1aa]">{handleShown}</div>
      </div>
    </div>
  );
}

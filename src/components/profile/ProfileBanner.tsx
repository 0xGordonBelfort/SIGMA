// X-style banner: full-width banner image with the square rounded-corner avatar
// overlapping the bottom-left edge.
//
// Display-only. Both banner and profile picture are now edited from /settings.
import Image from "next/image";
import { Avatar } from "@/components/ui/Avatar";

interface ProfileBannerProps {
  bannerUrl: string | null;
  avatarUrl: string | null;
  username: string;
  /** Kept for back-compat with existing callers; no longer affects rendering. */
  editable?: boolean;
  onBannerChange?: (publicUrl: string) => void;
  onAvatarChange?: (publicUrl: string) => void;
}

export function ProfileBanner({
  bannerUrl,
  avatarUrl,
  username,
}: ProfileBannerProps) {
  return (
    <div className="relative">
      {/* Banner — read-only. Edit via /settings → Banner. */}
      <div className="relative w-full aspect-[3/1] bg-ink-800 overflow-hidden">
        {bannerUrl ? (
          <Image
            src={bannerUrl}
            alt={`${username}'s banner`}
            fill
            sizes="(max-width: 768px) 100vw, 768px"
            className="object-cover"
            priority
          />
        ) : (
          <div className="w-full h-full bg-gradient-to-br from-ink-700 to-ink-900" />
        )}
      </div>

      {/* Overlapping avatar — read-only. Edit via /settings → Profile picture. */}
      <div className="px-4 -mt-12 sm:-mt-16 relative">
        <div className="relative inline-block">
          <div className="ring-4 ring-black rounded-2xl">
            <Avatar
              src={avatarUrl}
              alt={username}
              size={96}
              className="!rounded-2xl"
            />
          </div>
        </div>
      </div>
    </div>
  );
}

"use client";

// WalletIdentityHeader — the "whose wallet is this" card that heads a wallet
// panel: banner, square-rounded avatar, name, @handle, Following · Followers.
//
// Lifted out of SigmaTopBar (where it was module-local) so BOTH wallet
// surfaces can render it: the top bar's dropdown and the left-nav footer's
// PortfolioPanel. Importing it from SigmaTopBar would have dragged the entire
// 950-line top-bar chrome module — watchlist, quick-buy, live-spaces badge —
// into the launchpad bundle just to draw a header.
//
// The measurements are the account hover bubble's grammar
// (Tv2ProfileHoverCard / ProfileCardHeader): 74px banner under a bottom-up
// scrim, a 64px avatar pulled 9 units up over it with a 2px page-coloured
// ring, then name / @handle / counts. Reproduced rather than imported because
// that component lives inside the 3k-line TradeViewV2 module and takes a
// Tv2Profile assembled from token-page state.

import { useEffect, useState } from "react";
import Link from "next/link";
import { Avatar } from "@/components/ui/Avatar";
import { formatCount } from "@/lib/streams/format";

/** The slice of GET /api/me a wallet panel renders. */
export interface WalletMe {
  username: string | null;
  displayName: string | null;
  avatarUrl: string | null;
  bannerUrl: string | null;
  greenDiamonds: number;
  followersCount: number | null;
  followingCount: number | null;
}

interface MeResponse {
  user?: {
    username?: string | null;
    displayName?: string | null;
    avatarUrl?: string | null;
    bannerUrl?: string | null;
    greenDiamonds?: number;
  };
  followersCount?: number;
  followingCount?: number;
}

/**
 * ONE lazy `/api/me` read, owned by a component that STAYS MOUNTED.
 *
 * That last part is the whole point. `/api/me` costs a Supabase auth
 * round-trip, a Prisma user lookup and two follow counts — roughly four
 * backend operations. The top bar's dropdown could afford a naive
 * `me === null` guard because it only hides its panel; the left-nav panel is
 * unmounted on close AND opens on hover, so the same guard would refire the
 * request on every incidental mouse pass over the wallet pill.
 *
 * So callers hold this hook at a level that outlives the panel and pass the
 * result down. `enabled` gates the first fetch (don't spend it until a panel
 * actually opens); once loaded the value is kept.
 */
export function useWalletMe(enabled: boolean): WalletMe | null {
  const [me, setMe] = useState<WalletMe | null>(null);
  useEffect(() => {
    if (!enabled || me !== null) return;
    let cancelled = false;
    fetch("/api/me")
      .then((r) => (r.ok ? r.json() : null))
      .then((data: MeResponse | null) => {
        if (!cancelled && data?.user) {
          setMe({
            username: data.user.username ?? null,
            displayName: data.user.displayName ?? null,
            avatarUrl: data.user.avatarUrl ?? null,
            bannerUrl: data.user.bannerUrl ?? null,
            greenDiamonds: data.user.greenDiamonds ?? 0,
            followersCount: data.followersCount ?? null,
            followingCount: data.followingCount ?? null,
          });
        }
      })
      // 401 (signed out) is a normal answer here, not an error: `me` stays
      // null and the header simply does not render.
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [enabled, me]);
  return me;
}

export function WalletIdentityHeader({
  me,
  /** Page colour behind the panel — the avatar ring and the banner scrim
   *  blend into it. Defaults to the top bar's charcoal; the left-nav panel
   *  passes its own ink surface. */
  surface = "#151815",
  bannerBg = "#1e221e",
  handleClassName = "text-[#4d9fff]",
  mutedClassName = "text-[#8b938b]",
}: {
  me: WalletMe;
  surface?: string;
  bannerBg?: string;
  handleClassName?: string;
  mutedClassName?: string;
}) {
  const handle = me.username;
  const name = me.displayName || handle || "Your account";
  return (
    <div className="-mx-4 -mt-4 mb-3">
      <div
        className="relative h-[74px] w-full overflow-hidden"
        style={{ background: bannerBg }}
      >
        {me.bannerUrl && (
          // eslint-disable-next-line @next/next/no-img-element -- banners are
          // user-uploaded to arbitrary S3 hosts; next/image would need every
          // one whitelisted in next.config remotePatterns.
          //
          // object-top IS THE CROP FIX — do not drop it back to the default.
          //
          // This 318×74 frame is ~4.3:1. Profile banners are authored against
          // /profile's `aspect-[3/1]` frame, so `object-cover` always has
          // vertical overflow here and something gets cut. With the default
          // `object-position: 50% 50%` the overflow is split evenly: measured
          // with a 1200×400 banner, cover scale 0.265 → the image renders
          // 106px tall in a 74px frame → 16px cropped off the TOP and 16px off
          // the bottom (≈60 image px each way, 15% of the artwork's height).
          //
          // Banners are top-weighted — logos, wordmarks and faces sit in the
          // upper band — so the even split ate the part people actually
          // composed. Pinning to the top gives the whole 32px of overflow to
          // the bottom, where banners carry background. The horizontal axis
          // stays centred (object-top computes to `50% 0%`), which is what an
          // ultra-wide banner needs when the crop lands on the other axis.
          //
          // NOTE: panel padding CANNOT fix this. The crop is a property of the
          // frame/image ratio, not of where the frame sits — see
          // AccountSwitcherFooter's portfolio dropdown.
          <img
            src={me.bannerUrl}
            alt=""
            className="h-full w-full object-cover object-top"
          />
        )}
        <div
          className="absolute inset-0"
          style={{
            backgroundImage: `linear-gradient(to top, ${surface}, ${surface}40 45%, transparent)`,
          }}
        />
      </div>
      <div className="relative px-4">
        {/* z-10: the banner above is position:relative and would otherwise
            paint over a static sibling, hiding the avatar. */}
        <span
          className="relative z-10 -mt-9 block h-16 w-16 overflow-hidden rounded-xl ring-2"
          style={{ ["--tw-ring-color" as string]: surface }}
        >
          <Avatar
            src={me.avatarUrl}
            alt={name}
            size={64}
            className="!rounded-xl h-16 w-16"
          />
        </span>
        <div className="mt-2 truncate text-[15px] font-bold text-white">
          {name}
        </div>
        {handle && (
          <Link
            href={`/profile/${handle}`}
            className={`text-[13px] font-semibold transition hover:underline ${handleClassName}`}
          >
            @{handle}
          </Link>
        )}
        <div className="mt-2 flex items-center gap-4 text-[12.5px]">
          <span>
            <span className="font-bold tabular-nums text-white">
              {me.followingCount != null ? formatCount(me.followingCount) : "—"}
            </span>{" "}
            <span className={mutedClassName}>Following</span>
          </span>
          <span>
            <span className="font-bold tabular-nums text-white">
              {me.followersCount != null ? formatCount(me.followersCount) : "—"}
            </span>{" "}
            <span className={mutedClassName}>Followers</span>
          </span>
        </div>
      </div>
    </div>
  );
}

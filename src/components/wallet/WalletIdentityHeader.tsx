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
// (Tv2ProfileHoverCard / ProfileCardHeader): a banner under a bottom-up
// scrim, a 64px avatar pulled 9 units up over it with a 2px page-coloured
// ring, then name / @handle / counts. Reproduced rather than imported because
// that component lives inside the 3k-line TradeViewV2 module and takes a
// Tv2Profile assembled from token-page state.
//
// The one deliberate divergence from that bubble is the banner FRAME: it is
// `aspect-[3/1]` (318×106 in the 320px panels), matching ProfileBanner, so a
// correctly-sized upload is shown whole instead of cropped. See the block
// comment on the frame below for the measurements.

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
      .catch(() => {
        // Unreachable: `me` stays null and the header does not render,
        // as it does for a signed-out viewer.
      });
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
      {/* THE FRAME IS THE CROP. `aspect-[3/1]` is not decoration — it is the
          fix, and it is the SAME ratio ProfileBanner / EditProfileModal author
          banners against, so this window is now congruent with the one the
          user composed in. At the panel's fixed 320px width (318px inside the
          border) it resolves to 318×106.

          Measured with a real 1200×400 banner:
            • old 318×74 frame → cover scale 0.265, image renders 106px tall,
              32px of vertical overflow. `50% 50%` split it 16/16; the previous
              pass's `object-top` (= `50% 0%`) threw all 32px off the BOTTOM,
              which is what dropped the artwork's centre line to 72% down the
              frame and cut its lower half.
            • new 318×106 frame → same 0.265 scale, 106px image in a 106px
              window: overflow 0. croppedTop 0.00 / croppedBottom 0.00. Image
              rows 0–400 all survive, and centring is free rather than a
              trade against the top.
          A non-3:1 upload still crops, but now EVENLY about the centre
          (16:9 → ~36px each way) instead of losing everything below the fold.

          NOTE: panel padding CANNOT do this. The crop is a property of the
          frame-vs-image ratio, not of where the frame sits — see the reverted
          20px experiment documented in AccountSwitcherFooter. */}
      <div
        className="relative aspect-[3/1] w-full overflow-hidden"
        style={{ background: bannerBg }}
      >
        {me.bannerUrl && (
          // eslint-disable-next-line @next/next/no-img-element -- banners are
          // user-uploaded to arbitrary S3 hosts; next/image would need every
          // one whitelisted in next.config remotePatterns.
          //
          // object-center is `50% 50%` — the image sits centred on BOTH axes,
          // which is what an ultra-wide upload needs when the overflow lands
          // on the horizontal axis instead. Do not re-pin this to an edge;
          // the frame above is where a crop problem gets solved.
          <img
            src={me.bannerUrl}
            alt=""
            className="h-full w-full object-cover object-center"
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

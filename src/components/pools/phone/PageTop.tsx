"use client";

// What stands over the three tabs of Swap and pools, and of the marketplace: the front
// page's header and its carousel, both its own.
//
// Founder, 2026-12-26: "the proper header [there] with your account total and [MAXX AI]
// orb". And of the carousel: "Swap and vault both get no [carousel]", while on the lists
// beside them it "can [come] back into view". So the header stays where it is, and the
// carousel folds away under it and opens again.

import { useEffect, useState, type ReactNode } from "react";
import { HomeBalanceHeader } from "@/components/feed/home/HomeBalanceHeader";
import { TrendingBanners } from "@/components/feed/home/TrendingBanners";
import { inter } from "@/lib/fonts/inter";
import { cn } from "@/lib/utils";
import p from "./pools.module.css";

export function PageTop({
  banners,
  maxUnlocked,
  carousel = <TrendingBanners />,
}: {
  /** The open tab has the carousel over it. */
  banners: boolean;
  /** The server's answer for the orb (getMaxAiAccess), as on the front page. */
  maxUnlocked: boolean;
  /** What the carousel shows instead of the coins that trend. */
  carousel?: ReactNode;
}) {
  // It starts on the phone, whose list the server does not have, and not before a tab
  // with it has been open. Its place is kept until that list is here, so the tabs under
  // it stay where they are.
  const [up, setUp] = useState(false);
  useEffect(() => {
    if (banners) setUp(true);
  }, [banners]);
  return (
    // The typeface comes with it: the front page loads it, a page opened by its own
    // address did not, and the two headers read differently.
    <div className={cn(inter.variable, p.top)}>
      <HomeBalanceHeader maxUnlocked={maxUnlocked} />
      <div className={cn(p.banners, !banners && p.bannersAway)} inert={!banners}>
        <div>
          <div className={p.bannerSpot}>{up ? carousel : null}</div>
        </div>
      </div>
    </div>
  );
}

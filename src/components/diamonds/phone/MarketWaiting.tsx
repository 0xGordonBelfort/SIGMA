"use client";

// The marketplace while the server works. On a phone that is its own page with the rows
// still to come. A desktop has the skeleton it always had, and so do the pages of one
// diamond and of one auction, which wait behind the same file (app/(app)/diamonds/
// loading.tsx).

import { useEffect, type ReactNode } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { usePhoneLayout } from "@/components/feed/home/usePhoneLayout";
import { WaitingRows } from "@/components/token/phone/TabParts";
import { tabOf } from "./desk";
import { MarketPhoneFrame, fetchMarketPhone } from "./MarketPhone";

const nothing = () => {};

export function MarketWaiting({ children }: { children: ReactNode }) {
  const here = usePathname() === "/diamonds";
  const asked = useSearchParams().get("tab");
  const onPhone = usePhoneLayout();
  const phoneHere = here && onPhone === true;
  useEffect(() => {
    if (phoneHere) fetchMarketPhone();
  }, [phoneHere]);
  if (!here || onPhone === false) return children;
  if (onPhone === null) return <div className="contents max-lg:hidden">{children}</div>;
  return (
    <div inert>
      <MarketPhoneFrame tab={tabOf(asked)} onTab={nothing} maxUnlocked={false}>
        <WaitingRows rows={7} />
      </MarketPhoneFrame>
    </div>
  );
}

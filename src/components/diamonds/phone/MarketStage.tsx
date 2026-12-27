"use client";

// The page with a bottom bar and a Deposit drawer of its own, for the preview
// (app/market-preview): the (app) layout has both.

import { BottomMobileNav } from "@/components/nav/BottomMobileNav";
import p from "@/components/pools/phone/pools.module.css";
import { FundingSheetHost } from "@/components/wallet/FundingSheetHost";
import { MarketHome } from "./MarketHome";

const nothing = () => {};

export function MarketStage() {
  return (
    <div className={p.stage}>
      <MarketHome maxUnlocked />
      <BottomMobileNav username="max" onCompose={nothing} />
      <FundingSheetHost />
    </div>
  );
}

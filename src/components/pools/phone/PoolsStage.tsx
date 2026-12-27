"use client";

// The page with its samples, a bottom bar and a Deposit drawer of its own, for the
// preview (app/pools-preview): the (app) layout has both.

import { BottomMobileNav } from "@/components/nav/BottomMobileNav";
import { FundingSheetHost } from "@/components/wallet/FundingSheetHost";
import { PoolsHome } from "./PoolsHome";
import p from "./pools.module.css";

const nothing = () => {};

export function PoolsStage() {
  return (
    <div className={p.stage}>
      <PoolsHome samples maxUnlocked />
      <BottomMobileNav username="max" onCompose={nothing} />
      <FundingSheetHost />
    </div>
  );
}

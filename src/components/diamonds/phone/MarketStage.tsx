"use client";

// The page with a bottom bar of its own, for the preview (app/market-preview).

import { BottomMobileNav } from "@/components/nav/BottomMobileNav";
import p from "@/components/pools/phone/pools.module.css";
import { MarketHome } from "./MarketHome";

const nothing = () => {};

export function MarketStage() {
  return (
    <div className={p.stage}>
      <MarketHome />
      <BottomMobileNav username="max" onCompose={nothing} />
    </div>
  );
}

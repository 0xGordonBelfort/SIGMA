"use client";

// The page with a bottom bar and a Deposit drawer of its own, for the preview
// (app/market-preview): the (app) layout has both.

import { BottomMobileNav } from "@/components/nav/BottomMobileNav";
import p from "@/components/pools/phone/pools.module.css";
import { FundingSheetHost } from "@/components/wallet/FundingSheetHost";
import { CollectionBanners } from "./CollectionBanners";
import { FloorPage } from "./FloorPage";
import { floorOf } from "./floorSamples";
import { MarketHome, type Trading } from "./MarketHome";

const nothing = () => {};
/** Drawn here first: the collections that trade. */
const TRADING: Trading = { floorOf, Page: FloorPage, Banners: CollectionBanners };

export function MarketStage() {
  return (
    <div className={p.stage}>
      <MarketHome maxUnlocked trading={TRADING} />
      <BottomMobileNav username="max" onCompose={nothing} />
      <FundingSheetHost />
    </div>
  );
}

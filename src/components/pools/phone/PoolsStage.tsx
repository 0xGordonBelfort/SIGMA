"use client";

// The page with its samples and a bottom bar of its own, for the preview
// (app/pools-preview).

import { BottomMobileNav } from "@/components/nav/BottomMobileNav";
import { PoolsHome } from "./PoolsHome";
import p from "./pools.module.css";

const nothing = () => {};

export function PoolsStage() {
  return (
    <div className={p.stage}>
      <PoolsHome samples />
      <BottomMobileNav username="max" onCompose={nothing} />
    </div>
  );
}

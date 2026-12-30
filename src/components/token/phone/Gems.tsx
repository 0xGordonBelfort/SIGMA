"use client";

// A post's ◆ in its row of actions, and how many it has earned: one for every
// heart on it, and what its thesis earned besides. The figure gives a little
// jump when it goes up ("every time someone hearts a post ... the diamond
// counter should go up on that post", founder, 2026-12-30). `data-gems` is where
// the heart's own diamond flies to (rewards/phone/HeartBurst).

import { useState, type Ref } from "react";
import { DiamondGlyph } from "@/components/ui/DiamondGlyph";
import { cn } from "@/lib/utils";
import { countShort } from "./tabMath";
import x from "./tokenTabs.module.css";

export function Gems({ count, at }: { count: number; at?: Ref<HTMLSpanElement> }) {
  const [was, setWas] = useState(count);
  const [rises, setRises] = useState(0);
  if (count !== was) {
    setWas(count);
    if (count > was) setRises(rises + 1);
  }
  return (
    <span ref={at} className={x.gems} data-gems="" aria-label={`${count} diamonds`}>
      <DiamondGlyph size={13} />
      {count > 0 ? (
        // A new one for every rise: that is what starts the jump again.
        <span key={rises} className={cn("tabular-nums", rises > 0 && "sigma-count-pop")}>
          {countShort(count)}
        </span>
      ) : null}
    </span>
  );
}

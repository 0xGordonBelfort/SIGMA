"use client";

import { useEffect, useState } from "react";
import type { MadeLists } from "./coinSamples";
import type { CoinOf } from "./rules";

/** What is posted about a coin the server has no launch of, and what its dev has called: made up,
 *  and fetched only for one (coinSamples). Null until it is here, and for a real coin. */
export function useMadeLists(coin: CoinOf): MadeLists | null {
  const [made, setMade] = useState<MadeLists | null>(null);
  useEffect(() => {
    if (!coin.made) return;
    let live = true;
    void import("./coinSamples").then((m) => live && setMade(m.madeLists(coin, Date.now())));
    return () => void (live = false);
  }, [coin]);
  return made;
}

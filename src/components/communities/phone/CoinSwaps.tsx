"use client";

import { useState } from "react";
import { useNow } from "@/components/diamonds/phone/parts";
import { ActivityTab } from "@/components/token/phone/ActivityTab";
import { WaitingRows } from "@/components/token/phone/TabParts";
import type { Asked } from "./useCoinHolders";

/** Its buys and sells: the token page's own list of them. */
export function CoinSwaps({ token, demo, capUsd, priceUsd, capAtOpen }: Asked) {
  const now = useNow();
  const [opened] = useState(() => Date.now());
  // The server's clock is not this one.
  if (now === 0) return <WaitingRows />;
  return <ActivityTab token={token} priceUsd={priceUsd} capUsd={capUsd} capAtOpen={capAtOpen} demo={demo} opened={opened} now={now} filter="all" />;
}

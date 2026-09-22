"use client";

// Client wrapper: the picker needs state, the page is a server component.
// Availability is derived in lib, not here — see pairAvailability.ts.

import * as React from "react";
import { PairPicker } from "@/components/launchpad/PairPicker";
import { availabilityForPair } from "@/lib/launchpad/pairAvailability";

export function PairPickerSection() {
  const [pair, setPair] = React.useState("solana:sol");
  return (
    <>
      <PairPicker value={pair} onChange={setPair} availabilityFor={availabilityForPair} />
      <p className="mt-2 font-mono text-xs text-ink-500">selected quote: {pair}</p>
    </>
  );
}

"use client";

// Spot orders: dollars for an order, and dollars again of what it leaves, on the page
// that its owner has open. The work is dollars.ts's; this hands it the app's swaps, the
// route and the clock, and says when there may be something to see to. Nothing of it is
// shown to anybody.
//
// The swaps are given to the hooks (`useSpotOrders(asset, { dollars })`), or by the
// app's shell (`useBringBack`): what a stop has sold while its owner was away goes back
// into dollars whatever page they open. Where nobody gives any, nothing is asked. And
// whatever else in the app takes of a chain's own coin out of the wallet does it in
// `byHand`.

import { useEffect } from "react";
import { askBack } from "./client";
import { createSwapDesk, type DollarSwaps } from "./dollars";
import { createErrand, useErrand, usePageVisible, type Followed } from "./errand";

let given: DollarSwaps | null = null;

const desk = createSwapDesk({
  swaps: () => given,
  askBack: (came, onlyLooks) => askBack(came, { onlyLooks }),
  now: () => Date.now(),
  sleep: (ms) => new Promise((goOn) => setTimeout(goOn, ms)),
});
const errand = createErrand(() => desk.look());

export const { place: placeInDollars, byHand } = desk;

/** For the app's shell, on whatever page. */
export function useBringBack(dollars: DollarSwaps | undefined): void {
  useDollars(dollars, { visible: usePageVisible(), follows: null, live: null });
}

export function useDollars(dollars: DollarSwaps | undefined, screen: Followed): void {
  useEffect(() => {
    if (dollars) given = dollars;
  }, [dollars]);
  useErrand(errand, dollars !== undefined, screen);
}

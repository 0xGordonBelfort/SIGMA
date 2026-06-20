// Server-side data assembler for the Diamond Exchange (/diamonds) — mirrors the
// streams getLivePageData pattern (thin server shell awaits this, hands the VM to
// the client view).
//
// There is no real listings source yet: the P2P listings model + supply control
// (reward caps / milestones) + SOL settlement are deliberate follow-ups. So in
// DEMO_MODE this returns the design-surface sample market; in prod it returns an
// empty market (no fabricated listings) until that layer lands. The viewer's
// real diamond balance wiring is a follow-up too.
import "server-only";

import { DEMO_MODE } from "@/lib/demoMode";
import { demoDiamondMarket } from "./demo";
import type { DiamondMarketData } from "./types";

const EMPTY: DiamondMarketData = {
  balance: 0,
  solBalance: 0,
  stats: { floorSol: 0, volume24hSol: 0, listings: 0 },
  bundles: [],
};

export async function getDiamondMarketData(): Promise<DiamondMarketData> {
  return DEMO_MODE ? demoDiamondMarket() : EMPTY;
}

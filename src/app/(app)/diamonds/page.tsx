// Diamond Exchange (/diamonds) — the secondary marketplace for earned reward
// diamonds (the green PTS glyph). P2P fixed-price listings.
//
// Thin server shell: assembles the market view model server-side (DEMO sample /
// empty in prod, via getDiamondMarketData) and hands it to the client
// DiamondsView (header + balance + Market | Sell | Auctions tabs + hero + grid).
// Mounts inside the (app) AppShell, same as /streams.
import { getDiamondMarketData } from "@/lib/diamonds/diamondMarketData";
import { DiamondsView } from "@/components/diamonds/DiamondsView";

export const dynamic = "force-dynamic";

export default async function DiamondsPage() {
  const data = await getDiamondMarketData();
  return <DiamondsView data={data} />;
}

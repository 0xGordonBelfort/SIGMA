// Diamonds route layout — seeds the shared DiamondAccountProvider (SOL balance +
// owned set) so the grid (/diamonds) and a listing detail (/diamonds/[id]) settle
// purchases against ONE account. App Router preserves this layout (and the provider's
// client state) across navigation between those routes, so a buy on either surface is
// reflected on the other. Mounts inside the (app) AppShell, same as the pages.
import type { ReactNode } from "react";
import { getDiamondMarketData } from "@/lib/diamonds/diamondMarketData";
import { DiamondAccountProvider } from "@/components/diamonds/DiamondAccountProvider";

export default async function DiamondsLayout({ children }: { children: ReactNode }) {
  const data = await getDiamondMarketData();
  return (
    // `onchainLive` = the grid is the REAL on-chain market, so settle purchases in the
    // connected wallet's real SOL; otherwise the demo play-money balance applies.
    <DiamondAccountProvider initialSolBalance={data.solBalance} onchainLive={data.live === true}>
      {children}
    </DiamondAccountProvider>
  );
}

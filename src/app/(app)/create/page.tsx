// /create — the merged creation console (founder 2026-10-13).
//
// One center-page surface for Coins, NFTs and Hybrids (404), replacing two
// separate entries that lived in different places and looked nothing alike:
// "Create Coin" took over /launchpad full-width, "Create Collection" opened a
// phone-width three-step modal on /diamonds.
//
// Thin shell on purpose. Everything the console needs is either typed by the
// creator or read client-side (GET /api/mint/chains for per-chain deploy
// readiness), so there is nothing to fetch here and no reason to make this
// dynamic beyond the auth the (app) layout already applies.
import { CreateConsole } from "@/components/create/CreateConsole";

export const metadata = {
  title: "Create · Sigma",
};

// ?tab= opens the console on that tab: the left nav's Create Collection is
// /create?tab=nfts, its Create Token the bare /create (Coins). An unknown or
// unsurfaced value falls back to Coins inside the console.
export default async function CreatePage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string | string[] }>;
}) {
  const { tab } = await searchParams;
  return <CreateConsole tab={typeof tab === "string" ? tab : null} />;
}

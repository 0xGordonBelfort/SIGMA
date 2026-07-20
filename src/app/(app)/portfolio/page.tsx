// Portfolio (/portfolio) — the user's wallet command centre: net worth, token
// holdings, LP positions, diamond points + collectibles, and a unified activity
// log. Separate from the creator Dashboard (/dashboard, token/liquidity/Big Red
// management) and the Founder Dashboard (/admin, admin-gated) by design.
//
// Thin server shell (same shape as /diamonds): assemble the view model, hand it to
// the client PortfolioView. The Green Diamond balance is the viewer's real persisted
// count; the SOL / USDC balances + address come live from the wallet on the client.
// The holdings / LP / activity sections are the demo fallback until their read layers
// land (see lib/portfolio/demo). No funds move and no credentials are entered here —
// those actions stay in the user's real wallet, per the app's safety rules.
import { getCurrentUser } from "@/lib/auth";
import { getPortfolioDemo } from "@/lib/portfolio/demo";
import { PortfolioView } from "@/components/portfolio/PortfolioView";

export const dynamic = "force-dynamic";

export default async function PortfolioPage() {
  const user = await getCurrentUser();
  if (!user) return null;

  // Real persisted Green Diamond balance; everything else is the demo fallback for
  // now (the client overlays the live SOL / USDC balances from useSigmaWallet).
  // Number()-wrapped: BigInt post-migration; RSC props can't carry BigInt.
  const data = { ...getPortfolioDemo(), greenDiamonds: Number(user.greenDiamonds) };

  // Round 30 (user): the auto banner-in-hero is removed — PortfolioView
  // renders its flat header again (the profile banner elsewhere untouched).
  return <PortfolioView data={data} />;
}

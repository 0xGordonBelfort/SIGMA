import { getCurrentUser } from "@/lib/auth";

export const dynamic = "force-dynamic";

// Portfolio — placeholder page for the new "Portfolio" left-nav item.
// Wallet balances, positions, and transaction history will land here.
// For now this is a stub so the route resolves; the live balance UI
// still lives in the PortfolioPanel popover (footer wallet + Sigma
// Terminal top-right). Per the app's safety rules, no funds move and
// no credentials are entered here — those actions stay in the user's
// real wallet.
export default async function PortfolioPage() {
  const user = await getCurrentUser();
  if (!user) return null;

  return (
    <div>
      <h1 className="text-2xl font-bold mb-4">Portfolio</h1>
      <div className="px-6 py-16 text-center text-ink-400">
        Your portfolio is coming soon. Balances, positions, and activity
        will appear here.
      </div>
    </div>
  );
}

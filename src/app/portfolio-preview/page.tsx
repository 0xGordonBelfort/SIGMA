// Portfolio preview — DEV-ONLY no-auth route (OUTSIDE the (app) group),
// following the /dashboard-preview + /referrals-preview convention. /portfolio
// itself is auth-gated and 307s to /login, so this is the only way to render the
// REAL PortfolioView and check that the DEMO_MODE fixture actually reaches the
// screen (net-worth hero, five KPI tiles, and all six tabs).
//
// It mounts the same component the real page mounts, on the same
// getPortfolioDemo() view model, with the same greenDiamonds override the server
// shell applies. Demo mode never mutates; nothing here moves funds. Hard-404s
// outside `next dev`.
import { notFound } from "next/navigation";
import { getPortfolioDemo } from "@/lib/portfolio/demo";
import { PortfolioView } from "@/components/portfolio/PortfolioView";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Portfolio — Preview",
};

export default function PortfolioPreviewPage() {
  if (process.env.NODE_ENV !== "development") notFound();
  // Stands in for the viewer's real persisted User.greenDiamonds.
  const data = { ...getPortfolioDemo(), greenDiamonds: 12_480 };
  return (
    <div className="min-h-screen bg-ink-900 px-6 py-8 font-sans text-white antialiased">
      <PortfolioView data={data} />
    </div>
  );
}

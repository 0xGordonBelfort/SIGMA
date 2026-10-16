// Creator Dashboard (/dashboard) — the creator's personal management hub for the
// tokens they launched, their liquidity, Big Red Button settings, earnings, and
// other creator tools. Separate from the Founder Dashboard (/admin, admin-gated)
// and the Creator Studio (/studio, content/earnings).
//
// ⚠️ THIS ROUTE HAS NO ENTRY POINT IN THE NAV (founder, 2026-10-09). The
// left-nav row labelled "Dashboard" points at /portfolio, which now renders
// this same hub under its Creator mode, and the Σ wallet bubble's competing
// Dashboard button was removed. /dashboard is kept working as a DIRECT URL by
// explicit instruction — old links, bookmarks and deep links must not break —
// so this page stays, and it stays thin.
//
// The read it needs lives in lib/dashboard/loadCreatorHub so /portfolio can
// mount the identical hub from the identical data. It used to be ~96 lines of
// unexported helpers in this file, which is precisely why no second page could
// have it. Do not inline it back.
import { getCurrentUser } from "@/lib/auth";
import { isAdminUser } from "@/lib/admin";
import { loadCreatorHub } from "@/lib/dashboard/loadCreatorHub";
import { DashboardView } from "@/components/dashboard/DashboardView";
import { FounderToolsSection } from "./FounderToolsSection";
import { CreatorRevenueSections } from "./CreatorRevenueSections";

export const dynamic = "force-dynamic";

export default async function DashboardPage() {
  const user = await getCurrentUser();
  if (!user) return null;

  const data = await loadCreatorHub(user.id);

  // Founder-only tools, appended below the creator hub: reserved handles,
  // organization badges, platform Δ badges and account freeze/delete.
  // Same gate the Founder Dashboard uses (`isAdminUser` — DB isAdmin flag OR
  // FOUNDER_EMAIL, which has no hardcoded fallback by design, so on a
  // deployment that never set it nobody is founder and this simply never
  // renders). Evaluated on the SERVER: a non-founder is never sent the
  // markup at all. The real boundary is still `requireAdmin()` inside
  // /api/admin/blacklist — hiding a section client-side would not be a gate.
  const founder = isAdminUser(user);

  return (
    <>
      <DashboardView data={data} />
      {/* Earnings-over-time, referral performance, subscribers and payouts.
          DEMO_MODE-only by construction (getCreatorRevenueDemo returns null with
          the flag off and the component renders nothing), because none of the
          four has a read layer — see CreatorRevenueSections. */}
      {/* The whitelist block needs the creator's own launches — this is the
          only mount site that has them. COLLECTIONS ARE MISSING: they are not
          in CreatorLaunchVM at all, so the block's NFTs tab is empty until the
          loader also reads the creator's Collection rows. Widen the loader
          rather than guessing a kind from the shape. */}
      <CreatorRevenueSections
        launches={data.launches
          // Only a PRE-SALE has whitelist spots to manage — a fair launch has
          // none. Filtered on `kind` rather than `phase` because kind is fixed
          // at creation and phase moves as the launch progresses.
          .filter((l) => l.kind === "PUMP_MAX")
          .map((l) => ({
            mint: l.mint,
            name: l.name,
            symbol: l.ticker,
            kind: "presale" as const,
          }))}
      />
      {founder ? <FounderToolsSection /> : null}
    </>
  );
}

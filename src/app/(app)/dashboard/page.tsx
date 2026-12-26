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
import { getDemoMode } from "@/lib/demoModeServer";
import { loadCreatorHub } from "@/lib/dashboard/loadCreatorHub";
import { loadReferralsScreen } from "@/lib/referrals/loadReferralsScreen";
import { likelyPhone } from "@/lib/likelyPhone";
import { DashboardView } from "@/components/dashboard/DashboardView";
import { ManagedListsSection } from "@/components/dashboard/ManagedListsSection";
import { PhoneDashboard } from "@/components/rewards/phone/PhoneDashboard";
import { TwoLayouts } from "@/components/rewards/phone/TwoLayouts";
import { FounderToolsSection } from "./FounderToolsSection";
import { CreatorRevenueSections } from "./CreatorRevenueSections";

export const dynamic = "force-dynamic";

export default async function DashboardPage() {
  const user = await getCurrentUser();
  if (!user) return null;

  // The viewer's demo switch, read once per request and passed down.
  const demo = await getDemoMode();
  const data = await loadCreatorHub(user.id, demo);

  // Founder-only tools, appended below the creator hub: reserved handles,
  // organization badges, platform Δ badges and account freeze/delete.
  // Same gate the Founder Dashboard uses (`isAdminUser` — DB isAdmin flag OR
  // FOUNDER_EMAIL, which has no hardcoded fallback by design, so on a
  // deployment that never set it nobody is founder and this simply never
  // renders). Evaluated on the SERVER: a non-founder is never sent the
  // markup at all. The real boundary is still `requireAdmin()` inside
  // /api/admin/blacklist — hiding a section client-side would not be a gate.
  const founder = isAdminUser(user);

  const desktop = (
    <>
      <DashboardView data={data} />
      {/* Managed lists — Pre-launch · NFTs · Pre-sales (founder 2026-10-17).
          REAL, so it sits outside the DEMO band below: the Pre-launch tab
          reads its routes and the founder signs the chain writes. It takes
          the hub's launches whole and derives its own rows. */}
      <ManagedListsSection launches={data.launches} demo={data.demo} />
      {/* Earnings-over-time, referral performance, subscribers and payouts.
          Demo-only by construction (getCreatorRevenueDemo returns null with
          the viewer's switch off and the component renders nothing), because
          none of the four has a read layer — see CreatorRevenueSections. */}
      <CreatorRevenueSections />
      {founder ? <FounderToolsSection /> : null}
    </>
  );
  // A phone gets the pages /portfolio gives it (founder, 2026-12-25). One read
  // after another, for the reason that page gives.
  const { badgeRows } = await loadReferralsScreen(user);
  const phone = <PhoneDashboard handle={user.username} creator={data} plans={badgeRows} founderTools={founder ? <FounderToolsSection /> : null} />;
  return <TwoLayouts desktop={desktop} phone={phone} likelyPhone={await likelyPhone()} />;
}

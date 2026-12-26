// /referrals — the dedicated Referrals screen (the wallet bubble's
// Referrals button navigates here; it used to be a bare redirect alias
// to /profile/{username}/referrals, which stays up for profile viewing).
//
// Server component: resolves the session, assembles the BADGE-side data
// (per-purchase attribution via Subscription/Organization.referrerId
// through the raw-SQL bridge, signup Affiliate rows as the legacy
// fallback — pre-migration the bridge returns nothing and attribution
// is exactly the old signup-based behavior), plus the viewer's pending/
// paid AffiliatePayout totals. The TOKEN-side (DEX referral program) is
// fetched client-side from the existing /api/wallet/referrals-summary.
import { redirect } from "next/navigation";
import { isAdminUser } from "@/lib/admin";
import { getCurrentUser } from "@/lib/auth";
import { loadCreatorHub } from "@/lib/dashboard/loadCreatorHub";
import { getDemoMode } from "@/lib/demoModeServer";
import { likelyPhone } from "@/lib/likelyPhone";
import { loadReferralsScreen } from "@/lib/referrals/loadReferralsScreen";
import { ReferralsScreen } from "@/components/referrals/ReferralsScreen";
import { PhoneDashboard } from "@/components/rewards/phone/PhoneDashboard";
import { TwoLayouts } from "@/components/rewards/phone/TwoLayouts";
import { FounderToolsSection } from "../dashboard/FounderToolsSection";

export const dynamic = "force-dynamic";

export default async function ReferralsPage() {
  const me = await getCurrentUser();
  if (!me) redirect("/");

  // The assembly moved to lib/referrals/loadReferralsScreen so the Rewards
  // tab on /portfolio renders the same figures from the same code rather than
  // a second copy of the attribution rules.
  const data = await loadReferralsScreen(me);

  // A phone gets the Rewards page, where referral money has its own bar, tile
  // and history (founder, 2026-12-25), with the dashboard's pages behind it.
  const creator = await loadCreatorHub(me.id, await getDemoMode());
  const phone = <PhoneDashboard handle={me.username} creator={creator} plans={data.badgeRows} founderTools={isAdminUser(me) ? <FounderToolsSection /> : null} />;
  return <TwoLayouts desktop={<ReferralsScreen {...data} />} phone={phone} likelyPhone={await likelyPhone()} />;
}

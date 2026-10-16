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
import { getCurrentUser } from "@/lib/auth";
import { loadReferralsScreen } from "@/lib/referrals/loadReferralsScreen";
import { ReferralsScreen } from "@/components/referrals/ReferralsScreen";

export const dynamic = "force-dynamic";

export default async function ReferralsPage() {
  const me = await getCurrentUser();
  if (!me) redirect("/");

  // The assembly moved to lib/referrals/loadReferralsScreen so the Rewards
  // tab on /portfolio renders the same figures from the same code rather than
  // a second copy of the attribution rules.
  const data = await loadReferralsScreen(me);

  return <ReferralsScreen {...data} />;
}

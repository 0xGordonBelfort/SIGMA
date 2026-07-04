// /referrals — username-free alias for the signed-in user's referrals
// page. Exists so shared surfaces (the PortfolioPanel wallet popover,
// mounted by BOTH the nav footer and the Sigma Terminal) can link to a
// stable target without threading the current username through props:
// we resolve the session server-side and bounce to the canonical
// /profile/{username}/referrals. Signed-out visitors go home.

import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";

export const dynamic = "force-dynamic";

export default async function ReferralsRedirectPage() {
  const me = await getCurrentUser();
  if (!me) redirect("/");
  redirect(`/profile/${encodeURIComponent(me.username)}/referrals`);
}

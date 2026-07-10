// /bag-work — Bag Work bounty marketplace. Server shell: resolves the viewer,
// loads the board + Top Earners + posting eligibility, and hands off to the
// client BagWorkPageLayout (which owns the 3-column UX + right rail). Auth is
// handled by (app)/layout.tsx. force-dynamic — the board changes on every
// claim/redeem, so it must never be statically cached.

import { getCurrentUser } from "@/lib/auth";
import { getBounties } from "@/lib/bagwork/getBounties";
import { getTopBountyEarners, getHighestOpenBounties, getRecentPayouts } from "@/lib/bagwork/leaderboard";
import { canPostBounty } from "@/lib/bagwork/entitlement";
import { BagWorkPageLayout } from "@/components/bagwork/BagWorkPageLayout";
import type { BagWorkEligibility } from "@/lib/bagwork/types";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Bag Work · Sigma",
};

export default async function BagWorkPage() {
  const user = await getCurrentUser();

  const [{ available, mine }, earners, highestOpen, recentPayouts, eligibility] = await Promise.all([
    getBounties(user?.id ?? null),
    getTopBountyEarners(8),
    getHighestOpenBounties(3),
    getRecentPayouts(5),
    user
      ? canPostBounty(user.id)
      : Promise.resolve<BagWorkEligibility>({ ok: false, reason: "UNAUTHENTICATED" }),
  ]);

  return (
    <BagWorkPageLayout
      initialAvailable={available}
      initialMine={mine}
      earners={earners}
      highestOpen={highestOpen}
      recentPayouts={recentPayouts}
      eligibility={eligibility}
    />
  );
}

// The desktop's marketplace, with everything it is drawn from.
import { DiamondsView } from "@/components/diamonds/DiamondsView";
import { canPostBounty } from "@/lib/bagwork/entitlement";
// ── Bag Work moved in here as a tab (founder 2026-10-11) ──
// These three loaders are `import "server-only"`, and getHighestOpenBounties /
// getRecentPayouts have no API route at all — so the Bag Work board's data
// CANNOT be fetched from the client panel, even as a fallback. It is loaded
// here, in the marketplace's own shell, and handed down as props.
import { getBounties } from "@/lib/bagwork/getBounties";
import {
  getTopBountyEarners,
  getHighestOpenBounties,
  getRecentPayouts,
} from "@/lib/bagwork/leaderboard";
import type { BagWorkEligibility } from "@/lib/bagwork/types";
import { isAdminUser } from "@/lib/admin";
import type { getCurrentUser } from "@/lib/auth";
import type { VaultCharge } from "@/lib/diamonds/server/vaultCost";
import type { DiamondMarketData } from "@/lib/diamonds/types";

export async function DesktopMarket({
  data,
  user,
  demo,
  vaultCharge,
}: {
  data: DiamondMarketData;
  user: Awaited<ReturnType<typeof getCurrentUser>>;
  /** The viewer's demo switch, for the fixture-backed loaders below. */
  demo: boolean;
  vaultCharge: VaultCharge;
}) {
  // The Bag Work board, in parallel. Loaded unconditionally alongside the
  // market data rather than behind `tab === "bagwork"`: this is a server
  // component and has no idea which tab the client will show, and the ?tab=
  // param is a client-side concern here.
  const [bagBoard, earners, highestOpen, recentPayouts] = await Promise.all([
    getBounties(user?.id ?? null, demo),
    getTopBountyEarners(demo, 8),
    getHighestOpenBounties(demo, 3),
    getRecentPayouts(demo, 5),
  ]);
  // Green Diamonds ("Diamond Reward points") are now a real persisted balance. Show the
  // authenticated viewer's real balance; fall back to the demo/empty value otherwise (the
  // Vault scan endpoint is auth-gated anyway, so an unauthed viewer can't spend).
  // Number()-wrapped: greenDiamonds becomes BigInt post-migration and
  // RSC props / JSON can't serialize BigInt (safe — values ≪ 2^53).
  const balance = user ? Number(user.greenDiamonds) : data.balance;
  // Auctions creation shares the bounty-posting gate: active subscription
  // (Matrix / Gold org / team Δ) or founder bypass.
  // Keep the WHOLE gate object, not just `.ok` — the Bag Work tab needs the
  // reason to explain itself, and canPostBounty is already being called here,
  // so this costs zero extra queries.
  const bountyGate: BagWorkEligibility = user
    ? await canPostBounty(user.id).catch(
        () => ({ ok: false, reason: "UNAUTHENTICATED" }) as BagWorkEligibility
      )
    : { ok: false, reason: "UNAUTHENTICATED" };
  const canCreateAuctions = bountyGate.ok;
  const canLootAuctions = isAdminUser(user);
  return (
    <DiamondsView
      data={{ ...data, balance }}
      canCreateAuctions={canCreateAuctions}
      canLootAuctions={canLootAuctions}
      viewerId={user?.id ?? null}
      vaultCost={vaultCharge.cost}
      vaultCostTier={vaultCharge.tier}
      bagwork={{
        available: bagBoard.available,
        mine: bagBoard.mine,
        earners,
        highestOpen,
        recentPayouts,
        eligibility: bountyGate,
      }}
    />
  );
}

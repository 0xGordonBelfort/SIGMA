// Diamond Exchange (/diamonds) — the secondary marketplace for earned reward
// diamonds (the green PTS glyph). P2P fixed-price listings.
//
// Thin server shell: assembles the market view model server-side (the demo
// sample with the viewer's demo switch on / empty otherwise, via
// getDiamondMarketData) and hands it to the client
// DiamondsView (header + balance + Market | Sell | Auctions tabs + hero + grid).
// Mounts inside the (app) AppShell, same as /streams.
import { getDiamondMarketData } from "@/lib/diamonds/diamondMarketData";
import { getCurrentUser } from "@/lib/auth";
import { getDemoMode } from "@/lib/demoModeServer";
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
import { resolveVaultCharge, VAULT_CHARGE_FREE } from "@/lib/diamonds/server/vaultCost";

export const dynamic = "force-dynamic";

export default async function DiamondsPage() {
  // The viewer's demo switch, read once for this request and passed to every
  // fixture-backed loader below (the market and the Bag Work board).
  const demo = await getDemoMode();
  const [data, user] = await Promise.all([getDiamondMarketData(demo), getCurrentUser()]);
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
  // The Vault's scan-in price is TIERED by the viewer's badge (500 gold check / 1,000
  // Δ-or-Matrix / 2,000 free). Resolve it on the SERVER, from the same badge source the scan
  // endpoint charges from, so the Vault quotes the price this viewer will actually be charged
  // rather than a hardcoded number. If the badge lookup fails we fall back to the FREE tier —
  // the most expensive one — because over-stating the price is safe and under-stating it is not.
  const vaultCharge = await resolveVaultCharge(user?.id).catch(() => VAULT_CHARGE_FREE);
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

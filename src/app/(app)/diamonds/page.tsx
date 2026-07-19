// Diamond Exchange (/diamonds) — the secondary marketplace for earned reward
// diamonds (the green PTS glyph). P2P fixed-price listings.
//
// Thin server shell: assembles the market view model server-side (DEMO sample /
// empty in prod, via getDiamondMarketData) and hands it to the client
// DiamondsView (header + balance + Market | Sell | Auctions tabs + hero + grid).
// Mounts inside the (app) AppShell, same as /streams.
import { getDiamondMarketData } from "@/lib/diamonds/diamondMarketData";
import { getCurrentUser } from "@/lib/auth";
import { DiamondsView } from "@/components/diamonds/DiamondsView";
import { canPostBounty } from "@/lib/bagwork/entitlement";
import { isAdminUser } from "@/lib/admin";

export const dynamic = "force-dynamic";

export default async function DiamondsPage() {
  const [data, user] = await Promise.all([getDiamondMarketData(), getCurrentUser()]);
  // Green Diamonds ("Diamond Reward points") are now a real persisted balance. Show the
  // authenticated viewer's real balance; fall back to the demo/empty value otherwise (the
  // Vault scan endpoint is auth-gated anyway, so an unauthed viewer can't spend).
  // Number()-wrapped: greenDiamonds becomes BigInt post-migration and
  // RSC props / JSON can't serialize BigInt (safe — values ≪ 2^53).
  const balance = user ? Number(user.greenDiamonds) : data.balance;
  // Auctions creation shares the bounty-posting gate: active subscription
  // (Matrix / Gold org / team Δ) or founder bypass.
  const canCreateAuctions = user ? (await canPostBounty(user.id).catch(() => ({ ok: false }))).ok : false;
  const canLootAuctions = isAdminUser(user);
  return (
    <DiamondsView
      data={{ ...data, balance }}
      canCreateAuctions={canCreateAuctions}
      canLootAuctions={canLootAuctions}
      viewerId={user?.id ?? null}
    />
  );
}

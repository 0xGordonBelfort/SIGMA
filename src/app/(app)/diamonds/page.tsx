// Diamond Exchange (/diamonds) — the secondary marketplace for earned reward
// diamonds (the green PTS glyph). P2P fixed-price listings.
//
// Thin server shell: assembles the market view model server-side (the demo
// sample with the viewer's demo switch on / empty otherwise, via
// getDiamondMarketData) and hands it to the client. A desktop gets
// DiamondsView (header + balance + Market | Sell | Auctions tabs + hero + grid;
// DesktopMarket.tsx reads the rest of what it needs), a phone its own page
// (components/diamonds/phone). Bag Work's board is the desktop's alone (founder
// 2026-12-27: "Leave Bagwork out on mobile"): a phone sent to it by an old link
// gets the marketplace.
// Mounts inside the (app) AppShell, same as /streams.
import { MarketPhone } from "@/components/diamonds/phone/MarketPhone";
import { TwoLayouts } from "@/components/rewards/phone/TwoLayouts";
import { getCurrentUser } from "@/lib/auth";
import { getMaxAiAccess } from "@/lib/connected-apps/access";
import { getDemoMode } from "@/lib/demoModeServer";
import { getDiamondMarketData } from "@/lib/diamonds/diamondMarketData";
import { phoneMarket } from "@/lib/diamonds/server/phoneMarket";
import { resolveVaultCharge, VAULT_CHARGE_FREE } from "@/lib/diamonds/server/vaultCost";
import { likelyPhone } from "@/lib/likelyPhone";
import { DesktopMarket } from "./DesktopMarket";

export const dynamic = "force-dynamic";

export default async function DiamondsPage() {
  const onPhone = await likelyPhone();
  // The viewer's demo switch, read once for this request and passed to every
  // fixture-backed loader (the market here, the Bag Work board in DesktopMarket).
  const demo = await getDemoMode();
  const [data, user] = await Promise.all([getDiamondMarketData(demo), getCurrentUser()]);
  // The Vault's scan-in price is TIERED by the viewer's plan (VAULT_COST_BY_TIER in
  // lib/diamonds/vault.ts). Resolve it on the SERVER, from the same source the scan
  // endpoint charges from, so the Vault quotes the price this viewer will actually be charged
  // rather than a hardcoded number. If the badge lookup fails we fall back to the FREE tier —
  // the most expensive one — because over-stating the price is safe and under-stating it is not.
  const vaultCharge = await resolveVaultCharge(user).catch(() => VAULT_CHARGE_FREE);
  const { unlocked } = await getMaxAiAccess(user);
  const phone = <MarketPhone maxUnlocked={unlocked} start={await phoneMarket(data, user, vaultCharge)} />;
  return (
    <TwoLayouts
      // A browser that calls itself a phone's has the phone's page at any width, and none
      // of the desktop's reads.
      desktop={onPhone ? phone : <DesktopMarket data={data} user={user} demo={demo} vaultCharge={vaultCharge} />}
      phone={phone}
      likelyPhone={onPhone}
    />
  );
}

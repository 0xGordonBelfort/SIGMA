// /swap: Swap, Pools and My pools on a phone (components/pools/phone). A desktop has
// all three on the DEX page, and is sent there.

import { PoolsHome } from "@/components/pools/phone/PoolsHome";
import { ToDesktop } from "@/components/pools/phone/ToDesktop";
import { TwoLayouts } from "@/components/rewards/phone/TwoLayouts";
import { getCurrentUser } from "@/lib/auth";
import { getMaxAiAccess } from "@/lib/connected-apps/access";
import { likelyPhone } from "@/lib/likelyPhone";

export const dynamic = "force-dynamic";

export const metadata = { title: "Swap · Sigma" };

export default async function SwapPage() {
  const { unlocked } = await getMaxAiAccess(await getCurrentUser());
  return <TwoLayouts desktop={<ToDesktop />} phone={<PoolsHome maxUnlocked={unlocked} />} likelyPhone={await likelyPhone()} />;
}

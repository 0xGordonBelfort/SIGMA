// The /streams/new route. The composer itself lives in
// components/streams/NewStreamComposer so it can ALSO be mounted inside the
// Docking Station (GoLiveDockView) — one implementation, two surfaces.
//
// It cannot live here: a Next route module may only export the keys Next
// knows (default, metadata, revalidate, …), and the extra named export this
// file used to carry made the generated route type fail typecheck —
// `.next/types/app/(app)/streams/new/page.ts: Property 'NewStreamPage' is
// incompatible with index signature`. Keeping the route module to a single
// default export is what makes that error structurally impossible.
//
// A phone has a page of its own (streams/phone/GoLivePage), which sends the
// same request (streams/goLive).
import { TwoLayouts } from "@/components/rewards/phone/TwoLayouts";
import { NewStreamPage } from "@/components/streams/NewStreamComposer";
import { GoLivePage } from "@/components/streams/phone/GoLivePage";
import { getCurrentUser } from "@/lib/auth";
import { likelyPhone } from "@/lib/likelyPhone";

export default async function GoLiveRoute() {
  const onPhone = await likelyPhone();
  // Who the room opens with as its host. The page works without them too: whoever sends the
  // request is the host, whatever this says.
  const me = await getCurrentUser().catch(() => null);
  const phone = (
    <GoLivePage
      host={
        me && {
          id: me.id,
          username: me.username,
          displayName: me.displayName,
          avatarUrl: me.avatarUrl,
          wallets: [me.walletAddress, me.embeddedWalletAddress].filter((w) => w !== null),
        }
      }
    />
  );
  return <TwoLayouts desktop={onPhone ? phone : <NewStreamPage />} phone={phone} likelyPhone={onPhone} />;
}

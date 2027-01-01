// Per-frat room (/sq/[id]) — thin shell. On a desktop the client FratRoom
// finds the frat itself: the server's (GET /api/frats/[id]), or one of the
// demo layer, which the server has never heard of. Who may read or write in
// it the rooms API decides (app/api/rooms/[roomKey]/messages), whatever a
// page shows.
//
// A phone has its own room here (components/frats/phone/Room), and is sent
// the frat with the page.
import { FratRoom } from "@/components/frats/FratRoom";
import { FratRoomPhone } from "@/components/frats/phone/FratPhone";
import { TwoLayouts } from "@/components/rewards/phone/TwoLayouts";
import { getCurrentUser } from "@/lib/auth";
import { withBadges } from "@/lib/frats/badges";
import { readFratWithRoster } from "@/lib/frats/read";
import { serializeFrat } from "@/lib/frats/serialize";
import { likelyPhone } from "@/lib/likelyPhone";

export const dynamic = "force-dynamic";

export default async function FratRoomPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const onPhone = await likelyPhone();
  const user = await getCurrentUser();
  const me = user && {
    id: user.id,
    username: user.username,
    displayName: user.displayName,
    avatarUrl: user.avatarUrl,
  };
  const frat = onPhone && id.length <= 128 ? await readFratWithRoster(id) : null;
  const start = frat && (await withBadges(serializeFrat(frat)));
  const phone = <FratRoomPhone key={id} id={id} start={start} me={me} />;
  return <TwoLayouts desktop={onPhone ? phone : <FratRoom id={id} />} phone={phone} likelyPhone={onPhone} />;
}

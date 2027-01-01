// What a frat's members wear beside their names. A read of its own, for the screens that show it:
// the room asks for its roster every few seconds and shows none of it.

import { getBadgesForUsers } from "@/lib/badges";
import type { SerializedFrat } from "./serialize";

/** The frat with its members' badges. A seat with no account behind it has none. */
export async function withBadges(frat: SerializedFrat): Promise<SerializedFrat> {
  const badges = await getBadgesForUsers(frat.members.flatMap((m) => (m.userId ? [m.userId] : []))).catch((e: unknown) => {
    // The roster is what was asked for: it is answered without them, and says nothing of them.
    console.warn("[frats] badges not read:", e instanceof Error ? e.message : e);
    return null;
  });
  if (!badges) return frat;
  return { ...frat, members: frat.members.map((m) => ({ ...m, badges: (m.userId && badges.get(m.userId)) || [] })) };
}

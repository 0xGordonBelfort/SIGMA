// Out of the room, and for its host the end of it. A real one ends on its server first
// (real/RealRoom).

import { toast } from "@/lib/ui/toast";
import { leaveRoom } from "./openRoom";
import { engine } from "./roomDesk";

export function leave(ends: boolean) {
  const real = engine();
  if (real) return real.leave(ends);
  leaveRoom();
  if (ends) toast("Live room ended");
}

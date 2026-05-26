"use server";

// Server action that hands the in-modal EmbeddedLiveExperience the
// exact same StreamRoom prop set the /streams/[id] page builds —
// via the shared loadStreamRoomData loader — so the embedded live
// room is 1:1 with the standalone route.

import { loadStreamRoomData } from "@/lib/stream/loadStreamRoomData";
import type { StreamRoomProps } from "./StreamRoom";

export async function getEmbeddedStreamRoomData(
  id: string,
  pinToken?: string,
  mode?: string
): Promise<StreamRoomProps | null> {
  return loadStreamRoomData(id, { pinToken, mode });
}

"use client";

// RoomContext — the single provider for server-loaded room data + viewer
// role. Everything under NewLiveRoom reads from here; nothing re-fetches
// what the server already loaded. SKELETON — provider wiring only.
//
// Deliberately NOT in this context: live connection state (useRoomConnection),
// stage tiles (useStage), chat (useRoomChat) — those are feature hooks that
// components mount where needed. This context is static-per-visit room data,
// so it never causes room-wide re-renders on live events.

import { createContext, useContext } from "react";
import type { RoomData } from "./types";

const Ctx = createContext<RoomData | null>(null);

export function RoomProvider({
  data,
  children,
}: {
  data: RoomData;
  children: React.ReactNode;
}) {
  return <Ctx.Provider value={data}>{children}</Ctx.Provider>;
}

/** Read the room payload anywhere under NewLiveRoom. Throws when mounted
 *  outside the provider — a v2 component rendered outside the room tree is
 *  a wiring bug we want loud, not a silent null render. */
export function useRoom(): RoomData {
  const v = useContext(Ctx);
  if (!v) throw new Error("useRoom() outside <RoomProvider>");
  return v;
}

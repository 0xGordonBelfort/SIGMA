"use client";

// Is THIS room allowed to show demo furniture? The one answer every surface
// inside the v2 room reads (chat drawer, decks drawer, content slot, Max).
//
// Two layers, and the room decides the second one:
//   · the viewer's demo switch (useDemoMode — the beta header toggle over the
//     DEMO_MODE build ceiling);
//   · whether the room is a REAL space. A real space never shows fixtures,
//     even with the switch ON — that is what kept a founder's real space from
//     reading as a room full of invented people.
// NewLiveRoomPreview computes `demoFurniture = demoOn && !moderationLive` and
// provides it here, so the drawers cannot disagree with the room about it.
//
// Outside a room (the cue-card review catalog, dock previews that mount a
// deck card on its own) there is no provider, and the viewer's switch decides
// exactly as it does for the rest of the app.

import { createContext, useContext, type ReactNode } from "react";
import { useDemoMode } from "@/components/beta/DemoModeContext";

const Ctx = createContext<boolean | null>(null);

export function RoomDemoProvider({
  value,
  children,
}: {
  value: boolean;
  children: ReactNode;
}) {
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useRoomDemoFurniture(): boolean {
  const v = useContext(Ctx);
  const app = useDemoMode();
  return v ?? app;
}

"use client";

// The live room and its host's drawer, each fetched before it is needed: the room as
// soon as somebody the reader follows is live, the drawer as its host's row is drawn.
// A front page without a live room carries nothing of either.

import { warmableLazy } from "@/components/dock/warmableLazy";

export const roomPage = warmableLazy(
  () => import("./PhoneRoom"),
  (m) => m.PhoneRoom
);

export const hostDrawer = warmableLazy(
  () => import("./RoomHost"),
  (m) => m.RoomHost
);

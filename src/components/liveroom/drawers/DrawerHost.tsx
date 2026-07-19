"use client";

// DrawerHost — the single-active-drawer manager and the room's ROLE TABLE.
// SKELETON. Owns which DrawerId is open, portals it over the shell, and
// gates availability by role in ONE place:
//
//   drawer      audience   cohost   host
//   chat           •          •       •
//   trade          •          •       •
//   superchat      •          •       •
//   profile        •          •       •
//   requests                          •      ← raise-hand queue
//
// Individual drawers assume they're allowed to render; if a drawer needs a
// role check inside itself, the table above is wrong — fix it here.

import type { DrawerId } from "../types";

export interface DrawerHostApi {
  open: (id: DrawerId) => void;
  close: () => void;
  active: DrawerId | null;
}

export function DrawerHost() {
  return null; // TODO(fill-in 3): manager + portal + per-id mount
}

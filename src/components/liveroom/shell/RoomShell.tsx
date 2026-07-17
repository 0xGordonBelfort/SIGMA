"use client";

// RoomShell — the room's frame and region slots. SKELETON.
//
// Owns: the 520px phone-frame container (the approved visual language from
// v1 — centered column on desktop, full-bleed on small screens), the region
// layout, and NOTHING behavioral. Every region is a named slot so the
// visual design session maps 1:1 onto props here:
//
//   ┌─ topBar ─────────────────┐
//   │ stage                    │   ← tiles / video
//   │ pinnedRail               │   ← horizontal pinned cards
//   │ chat (flex-1)            │   ← the room's default body
//   ├─ bottomBar ──────────────┤   ← transparent action bar
//   └──────────────────────────┘   + drawerHost portals above everything
//
// Design decisions that belong HERE when the vision lands: frame size,
// backdrop treatment, region order/visibility per RoomMode, transitions.

export interface RoomShellProps {
  topBar: React.ReactNode;
  stage: React.ReactNode;
  pinnedRail: React.ReactNode;
  chat: React.ReactNode;
  bottomBar: React.ReactNode;
  /** DrawerHost — portals over the frame, renders the active drawer. */
  drawerHost: React.ReactNode;
}

export function RoomShell(props: RoomShellProps) {
  // TODO(fill-in 1): 520px frame + slot layout per the design session.
  void props;
  return null;
}

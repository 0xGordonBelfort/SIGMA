"use client";

// BottomBar — the transparent bottom action bar (approved v1 visual):
// mic/cam toggles (role-gated), raise-hand (audience), drawer openers
// (chat / trade / super-chat), reactions. SKELETON.
// Pure dispatch: every tap either calls a hook action or opens a drawer.

import type { DrawerId } from "../types";

export interface BottomBarProps {
  onOpenDrawer: (id: DrawerId) => void;
}

export function BottomBar(props: BottomBarProps) {
  void props; // TODO(fill-in 1): per design session
  return null;
}

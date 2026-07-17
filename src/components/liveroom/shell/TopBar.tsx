"use client";

// TopBar — room header: title, host identity, LIVE pill, listener count,
// leave/menu. SKELETON — thin view over RoomContext + useStage counts.
// No behavior beyond callbacks handed down from NewLiveRoom.

export interface TopBarProps {
  onLeave: () => void;
  onOpenHostProfile: () => void;
}

export function TopBar(props: TopBarProps) {
  void props; // TODO(fill-in 1): per design session
  return null;
}

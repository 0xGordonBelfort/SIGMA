"use client";

// The theses the sample posts stand for on a phone (timelineSamples.ts), made once the tokens
// and the perps they are on have been read. For the timeline, and for one of them that is
// pinned in a live room (liveroom/phone/RoomReel). Draws nothing.

import { useEffect } from "react";
import { useWorkspaceTokens } from "@/components/feed/creators/useWorkspaceTokens";
import type { TimelineSamples } from "@/components/feed/timelineSamples";
import { usePerpUniverse } from "@/features/perps/hooks";

export function MakeTimelineSamples({ onMade }: { onMade: (made: TimelineSamples) => void }) {
  const { every: board } = useWorkspaceTokens();
  const { markets: perps, state } = usePerpUniverse();
  const ready = board.length > 0 && (perps.length > 0 || state === "error");
  useEffect(() => {
    if (!ready) return;
    let live = true;
    void import("@/components/feed/timelineSamples").then((m) => live && onMade(m.timelineSamples(board, perps)));
    return () => void (live = false);
  }, [ready, board, perps, onMade]);
  return null;
}

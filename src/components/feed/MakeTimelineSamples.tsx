"use client";

// The theses the sample posts stand for on a phone (timelineSamples.ts), made once the tokens
// and the perps they are on have been read. For one of them that is pinned in a live room
// (liveroom/phone/RoomReel); the timeline makes them with what else it shows (MakeSamples,
// feed/phone/homeSamples). Draws nothing.

import { useEffect } from "react";
import { useWorkspaceTokens, type BoardToken } from "@/components/feed/creators/useWorkspaceTokens";
import type { HomeSamples } from "@/components/feed/phone/homeSamples";
import type { TimelineSamples } from "@/components/feed/timelineSamples";
import type { UniverseMarket } from "@/features/perps/hl/universe";
import { usePerpUniverse } from "@/features/perps/hooks";

/** Samples on real tokens. `make` is a function of its module's, not of a render. */
export function MakeSamples<T>({ make, onMade }: { make: (board: readonly BoardToken[], perps: readonly UniverseMarket[]) => Promise<T>; onMade: (made: T) => void }) {
  const { every: board } = useWorkspaceTokens();
  const { markets: perps, state } = usePerpUniverse();
  const ready = board.length > 0 && (perps.length > 0 || state === "error");
  useEffect(() => {
    if (!ready) return;
    let live = true;
    void make(board, perps).then((made) => live && onMade(made));
    return () => void (live = false);
  }, [ready, board, perps, make, onMade]);
  return null;
}

const theses = (board: readonly BoardToken[], perps: readonly UniverseMarket[]): Promise<TimelineSamples> =>
  import("@/components/feed/timelineSamples").then((m) => m.timelineSamples(board, perps));

const home = (board: readonly BoardToken[], perps: readonly UniverseMarket[]): Promise<HomeSamples> =>
  import("@/components/feed/phone/homeSamples").then((m) => m.homeSamples(board, perps));

export const MakeTimelineSamples = ({ onMade }: { onMade: (made: TimelineSamples) => void }) => <MakeSamples make={theses} onMade={onMade} />;
export const MakeHomeSamples = ({ onMade }: { onMade: (made: HomeSamples) => void }) => <MakeSamples make={home} onMade={onMade} />;

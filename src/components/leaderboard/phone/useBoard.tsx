"use client";

// Where the leaderboard's rows come from. With the viewer's Demo switch on, Traders and
// Positions are the sample people with the figures of their own profiles (./samples), and the
// frats what those people made between them. With it off there is nothing to rank anybody by
// yet, and a board that has nothing says so.

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useWorkspaceTokens } from "@/components/feed/creators/useWorkspaceTokens";
import { usePerpUniverse } from "@/features/perps/hooks";
import { useRead } from "@/components/token/phone/useRead";
import type { BoardSamples, Reader } from "./samples";

export interface BoardRead<T> {
  /** Null while it is read. */
  data: T | null;
  failed: boolean;
  again: () => void;
}

const nothing = () => undefined;
export const have = <T,>(data: T | null): BoardRead<T> => ({ data, failed: false, again: nothing });

/** Nobody has been ranked by profit yet. */
export const NOTHING: BoardSamples = { traders: [], positions: [], frats: [] };

export function SampleBoards({ me, children }: { me: Reader | null; children: (made: BoardSamples | null) => ReactNode }) {
  const { every, loaded, failed } = useWorkspaceTokens();
  const { markets, state } = usePerpUniverse();
  const [made, setMade] = useState<{ whole: boolean; boards: BoardSamples } | null>(null);
  // Made once. Only where a first read failed and a later one didn't are they made again.
  const whole = every.length > 0 && markets.length > 0;
  const ready = made === null ? (loaded || failed) && (markets.length > 0 || state === "error") : whole && !made.whole;
  useEffect(() => {
    if (!ready) return;
    let live = true;
    void import("./samples").then((m) => live && setMade({ whole, boards: m.boardSamples(me, every, markets) }));
    return () => void (live = false);
  }, [ready, whole, me, every, markets]);
  return <>{children(made?.boards ?? null)}</>;
}

/** One board of a route: its answer, or that none came. A refusal has a body too, and is no
 *  answer. */
export function useBoardRead<T>(url: string | null): BoardRead<T> {
  const { data, status, failed, reload } = useRead<T>(url);
  return useMemo(() => {
    const good = status === 200 ? data : null;
    return { data: good, failed: good === null && (failed || (status !== null && status !== 200)), again: reload };
  }, [data, status, failed, reload]);
}

"use client";

// The time an action waits, running down along its card. The browser draws it by itself from where it
// stands now, also when the drawer was closed in between.

import { useEffect, useReducer, useState, type CSSProperties } from "react";
import type { ActionLine } from "./turn";

/** A phone that slept stood still, and the time did not: what ran is drawn anew when it comes back. */
function useWoken(): number {
  const [times, again] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    const on = () => {
      if (document.visibilityState === "visible") again();
    };
    document.addEventListener("visibilitychange", on);
    return () => document.removeEventListener("visibilitychange", on);
  }, []);
  return times;
}

/** Where it stands is asked once, as it is drawn. */
function Running({ line }: { line: ActionLine }) {
  const [style] = useState<CSSProperties>(() => ({ animationDuration: `${line.lasts}ms`, animationDelay: `-${Math.max(0, Date.now() - line.since)}ms` }));
  return <i style={style} />;
}

export function TimeLine({ line, className }: { line: ActionLine; className: string }) {
  const woken = useWoken();
  return (
    <div className={className} aria-hidden="true">
      <Running key={`${line.action.id}:${line.since}:${woken}`} line={line} />
    </div>
  );
}

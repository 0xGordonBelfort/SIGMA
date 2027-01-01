"use client";

// A coin launched before there were communities has no row of its own with the server, and its room
// can't be read without one. The desktop's page makes it as it is opened. The phone's makes it from
// here, once somebody looks at the room: a page that is only fetched ahead writes nothing.

import { useCallback, useEffect, useState } from "react";

export function useOpened({ mint, there, practice }: { mint: string; there: boolean; /** Null: not known yet. */ practice: boolean | null }): { state: "here" | "opening" | "lost"; again: () => void } {
  const [state, setState] = useState<"here" | "opening" | "lost">(there ? "here" : "opening");
  useEffect(() => {
    if (state !== "opening" || practice === null) return;
    if (practice) return setState("here");
    let live = true;
    void fetch(`/c/${encodeURIComponent(mint)}/open`, { method: "POST" }).then(
      (res) => live && setState(res.ok ? "here" : "lost"),
      () => live && setState("lost")
    );
    return () => {
      live = false;
    };
  }, [state, mint, practice]);
  return { state, again: useCallback(() => setState("opening"), []) };
}

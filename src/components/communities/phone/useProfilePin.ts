"use client";

// A community the reader is in, on their own profile or not. The server says whether it can be there
// at all (app/api/me/communities): until it has, and where it can't, nothing is offered.

import { useCallback, useEffect, useState } from "react";
import { pinSaid, type PinAnswer } from "./rules";

const AT = "/api/me/communities";

interface Listed {
  options?: readonly { mint: string }[];
  pinned?: readonly string[];
  provisioned?: boolean;
}

async function put(mint: string, on: boolean): Promise<PinAnswer> {
  try {
    const res = await fetch(AT, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(on ? { add: mint } : { remove: mint }) });
    const said = (await res.json().catch(() => null)) as Omit<PinAnswer, "status"> | null;
    return { ...said, pinned: Array.isArray(said?.pinned) ? said.pinned : undefined, status: res.status };
  } catch {
    // No answer at all: pinSaid says so.
    return { status: null };
  }
}

/** `mine`: they are in it, and the server knows of it. */
export function useProfilePin({ mint, ticker, mine, practice }: { mint: string; ticker: string; mine: boolean; practice: boolean }): { /** Null: it is not offered. */ on: boolean | null; turn: () => Promise<string> } {
  const [on, setOn] = useState<boolean | null>(null);
  useEffect(() => {
    setOn(mine && practice ? false : null);
    if (!mine || practice) return;
    let live = true;
    void (async () => {
      try {
        const res = await fetch(AT, { cache: "no-store" });
        const said = res.ok ? ((await res.json()) as Listed) : null;
        if (live && said?.provisioned !== false && said?.options?.some((o) => o.mint === mint)) setOn(said.pinned?.includes(mint) === true);
      } catch {
        /* Not known: then it is not offered. */
      }
    })();
    return () => {
      live = false;
    };
  }, [mint, mine, practice]);

  const turn = useCallback(async () => {
    const wanted = on !== true;
    const said = practice ? { status: 200, pinned: wanted ? [mint] : [] } : await put(mint, wanted);
    const { words, on: is } = pinSaid(said, mint, ticker, wanted);
    if (is !== undefined) setOn(is);
    return words;
  }, [on, practice, mint, ticker]);
  return { on, turn };
}

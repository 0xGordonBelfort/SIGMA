"use client";
// Client hook for the macro feed: reads /api/max-ai/macro on mount and every
// 60 s. It must never call the Fed or Hyperliquid directly (neither sends
// CORS headers, and the mainnet switch lives on the server) and never
// replace a good feed with nothing because one refresh failed.
import { useEffect, useState } from "react";
import type { MacroFeed } from "../core/analysisTypes";

const ROUTE = "/api/max-ai/macro";
const REFRESH_MS = 60_000;

export type MacroState = "loading" | "ready" | "error";

function isFeed(v: unknown): v is MacroFeed {
  if (typeof v !== "object" || v === null) return false;
  const f = v as Partial<MacroFeed>;
  return typeof f.asOf === "number" && Array.isArray(f.events) && Array.isArray(f.errors);
}

export function useMacro(): { feed: MacroFeed | null; state: MacroState } {
  const [feed, setFeed] = useState<MacroFeed | null>(null);
  const [state, setState] = useState<MacroState>("loading");

  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const res = await fetch(ROUTE, { cache: "no-store" });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const body: unknown = await res.json();
        if (!isFeed(body)) throw new Error("unexpected response");
        if (!alive) return;
        setFeed(body);
        setState("ready");
      } catch {
        // The last good feed stays; only the state says the refresh failed.
        if (alive) setState("error");
      }
    };
    void load();
    const id = setInterval(() => void load(), REFRESH_MS);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, []);

  return { feed, state };
}

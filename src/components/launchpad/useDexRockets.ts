"use client";

// useDexRockets — the DEX screener's 🚀 store (founder 2026-10-24: the
// rocket gets a real server write). One instance, owned by the table, for
// every row: it HYDRATES each real row's rocket count and the viewer's lit
// state from GET /api/dex-rockets, and RECORDS a tap with POST — optimistic
// first (the button lights and the count ticks the instant it is tapped),
// rolled back when the server refuses.
//
// Only a real market row (`chain:address`, src/lib/dexRockets.ts) touches
// the ledger. A demo fixture row's rocket stays session-local, exactly as
// it was: a fixture must never mint a real diamond.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { isLedgerSubject } from "@/lib/dexRockets";

/** What a tap came to. "recorded" = a new ledger row (the diamonds are
 *  real); "duplicate" = the SERVER already held this user's rocket (another
 *  tab or device) — the button stays lit, but this tap credited nothing;
 *  "already" = the client's own lit / in-flight guard (nothing sent);
 *  "local" = a fixture row, session-only; "refused" = rolled back. */
export type RocketOutcome = "recorded" | "duplicate" | "already" | "local" | "refused";

export type DexRocketsApi = {
  /** The row's rocket count — the ledger's once hydrated, else `fallback`. */
  countOf: (id: string, fallback: number) => number;
  /** The viewer has rocketed this row (the button stays lit). */
  lit: (id: string) => boolean;
  /** Fire a rocket. Resolves once the server has answered. */
  fire: (id: string, fallback: number) => Promise<RocketOutcome>;
};

// A GET's ids ride the query string — kept well under URL limits (~50 chars
// per id) and under the route's 120 cap.
const HYDRATE_BATCH = 60;

export function useDexRockets(ids: string[]): DexRocketsApi {
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [litIds, setLitIds] = useState<Set<string>>(() => new Set());
  // Ids with a tap in flight: a hydrate that lands mid-tap must not
  // overwrite the optimistic count with the pre-tap figure.
  const pending = useRef<Set<string>>(new Set());
  // When each id was last TAPPED (performance.now()). A hydrate batch whose
  // request was sent before a tap must not overwrite that tap, even when
  // its answer lands after the POST settled (review 2026-10-24).
  const tappedAt = useRef<Map<string, number>>(new Map());
  // The latest state for `fire`, which stays referentially stable.
  const countsRef = useRef(counts);
  countsRef.current = counts;
  const litRef = useRef(litIds);
  litRef.current = litIds;

  // Refetch only when the SET of ledger rows changes — the board re-polls
  // every 30s with the same rows, which must not re-hydrate each time.
  const key = useMemo(
    () => [...new Set(ids.filter(isLedgerSubject))].sort().join(","),
    [ids]
  );

  useEffect(() => {
    if (!key) return;
    const all = key.split(",");
    let cancelled = false;
    (async () => {
      for (let i = 0; i < all.length; i += HYDRATE_BATCH) {
        const batch = all.slice(i, i + HYDRATE_BATCH);
        const sentAt = performance.now();
        const stale = (id: string) =>
          pending.current.has(id) || (tappedAt.current.get(id) ?? -1) >= sentAt;
        try {
          const res = await fetch(
            `/api/dex-rockets?ids=${batch.map(encodeURIComponent).join(",")}`,
            { cache: "no-store" }
          );
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const data = (await res.json()) as {
            counts?: Record<string, number>;
            mine?: string[];
          };
          if (cancelled) return;
          const mine = new Set(data.mine ?? []);
          setCounts((prev) => {
            const next = { ...prev };
            for (const id of batch) {
              if (stale(id)) continue;
              next[id] = data.counts?.[id] ?? 0;
            }
            return next;
          });
          setLitIds((prev) => {
            const next = new Set(prev);
            for (const id of batch) {
              if (stale(id)) continue;
              if (mine.has(id)) next.add(id);
              else next.delete(id);
            }
            return next;
          });
        } catch (err) {
          // A failed hydrate is not a failed board: those rows keep their
          // row-level figure and the next id-set change retries.
          console.error("[dex rockets] hydrate failed:", err);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [key]);

  const countOf = useCallback(
    (id: string, fallback: number) => counts[id] ?? fallback,
    [counts]
  );
  const lit = useCallback((id: string) => litIds.has(id), [litIds]);

  const fire = useCallback(
    async (id: string, fallback: number): Promise<RocketOutcome> => {
      if (litRef.current.has(id) || pending.current.has(id)) return "already";
      const before = countsRef.current[id] ?? fallback;
      // Optimistic: lit + the count ticks now, on every row.
      setLitIds((prev) => new Set(prev).add(id));
      setCounts((prev) => ({ ...prev, [id]: before + 1 }));
      if (!isLedgerSubject(id)) return "local";
      pending.current.add(id);
      tappedAt.current.set(id, performance.now());
      const rollback = () => {
        setLitIds((prev) => {
          const next = new Set(prev);
          next.delete(id);
          return next;
        });
        setCounts((prev) => ({ ...prev, [id]: before }));
      };
      try {
        const res = await fetch("/api/dex-rockets", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ id }),
        });
        const data = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          count?: number;
          already?: boolean;
        };
        if (!res.ok || !data.ok) {
          rollback();
          return "refused";
        }
        if (typeof data.count === "number") {
          setCounts((prev) => ({ ...prev, [id]: data.count! }));
        }
        return data.already ? "duplicate" : "recorded";
      } catch {
        rollback();
        return "refused";
      } finally {
        pending.current.delete(id);
      }
    },
    []
  );

  return useMemo(() => ({ countOf, lit, fire }), [countOf, lit, fire]);
}

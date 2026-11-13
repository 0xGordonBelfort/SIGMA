"use client";

// DexNftList — the DEX board's NFTs tab (founder 2026-11-03).
//
// The token tabs list market pairs; this one lists NFT COLLECTIONS, from the
// same real feed the dock's Collections module reads (GET
// /api/marketplace/collections). A collection is not a pair — it has no
// price, cap, liquidity or windows — so it gets its own short list rather
// than the token table's columns.
//
// REAL DATA ONLY. An empty table is the board's own empty state, never the
// Collections module's sample rows: those stand in for the module's shape
// behind the viewer's demo switch and are not imported here. Floors arrive
// null unless the demo switch synthesizes a book (the route's rule), and
// print "—" when null; 24h change and volume do not exist and are not shown.

import { useEffect, useState } from "react";
import Link from "next/link";
import { Loader2, RotateCw } from "lucide-react";
import { cn } from "@/lib/utils";
import { useCollections, type CollectionCardish } from "@/lib/marketplace/client";
import { money } from "@/lib/marketplace/money";
import { collectionHref } from "@/lib/collections/href";

/** The route's ceiling for one page. */
const TAKE = 100;
/** The top-bar search is live; the collections query waits for a pause. */
const SEARCH_DEBOUNCE_MS = 250;

const STATUS_LABEL: Record<string, string> = {
  LIVE: "Live",
  UPCOMING: "Upcoming",
  SOLD_OUT: "Sold out",
};

/** The route's SOLD_OUT also covers a mint window that closed with supply
 *  left (effectiveCollectionStatus has no ENDED state). Printed beside the
 *  Minted column, "Sold out" at 0 / 500 contradicts itself, so that case
 *  reads "Ended". */
function statusLabel(r: CollectionRow): string {
  if (!r.status) return "—";
  if (r.status === "SOLD_OUT" && r.minted < r.items) return "Ended";
  return STATUS_LABEL[r.status] ?? r.status;
}

type CollectionRow = CollectionCardish & { status?: string };

const ROW_GRID = "grid grid-cols-[minmax(220px,1.6fr)_110px_120px_110px_100px] items-center gap-3";

function ArtTile({ row }: { row: CollectionRow }) {
  if (row.avatarUrl) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img src={row.avatarUrl} alt="" aria-hidden className="h-9 w-9 shrink-0 rounded-lg object-cover" />
    );
  }
  return (
    <svg viewBox="0 0 32 32" className="h-9 w-9 shrink-0 rounded-lg" shapeRendering="crispEdges" aria-hidden>
      <rect width="32" height="32" fill={row.art.ground} />
      <rect x="7" y="7" width="18" height="18" fill={row.art.disc} />
    </svg>
  );
}

export function DexNftList({ searchQuery = "" }: { searchQuery?: string }) {
  const typed = searchQuery.trim();
  const [q, setQ] = useState(typed);
  useEffect(() => {
    const t = window.setTimeout(() => setQ(typed), SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(t);
  }, [typed]);
  const res = useCollections({ take: TAKE, q: q || undefined });
  const body = res.data as ({ collections?: CollectionRow[]; error?: string } | null);
  // The route degrades a failed read inside a 200 with `error` beside empty
  // data, so a failure is either the fetch or that field. The resource keeps
  // the last payload when a new query fails, so a failed fetch is a failure
  // even with data in hand — that data answered a different query.
  const failed = res.failed || !!body?.error;
  const rows = body && !body.error ? (body.collections ?? []) : null;

  const box = "mt-6 rounded-xl border border-dashed border-white/10 py-12 text-center text-[13px] text-ink-400";

  if (!rows && !failed) {
    return (
      <div className={cn(box, "flex items-center justify-center gap-2")} data-testid="dex-nfts-loading">
        <Loader2 size={14} className="animate-spin" />
        Loading collections…
      </div>
    );
  }
  if (failed) {
    return (
      <div className={cn(box, "flex flex-col items-center gap-3")} data-testid="dex-nfts-failed">
        <span>Couldn&rsquo;t load the NFT collections.</span>
        <button
          type="button"
          onClick={res.reload}
          className="inline-flex items-center gap-1.5 rounded-lg border border-ink-700 bg-ink-800 px-3 py-1.5 text-[12px] font-bold text-white transition hover:border-green-400/55 focus:outline-none focus-visible:ring-2 focus-visible:ring-white"
        >
          <RotateCw size={12} />
          Retry
        </button>
      </div>
    );
  }
  if (!rows || rows.length === 0) {
    return (
      <div className={box} data-testid="dex-nfts-empty">
        {q ? `No collections match “${q}”.` : "No NFT collections yet."}
      </div>
    );
  }

  return (
    <div className="min-w-[700px] pb-4" data-testid="dex-nfts">
      <div
        className={cn(
          ROW_GRID,
          "sticky top-0 z-10 border border-transparent bg-ink-900/95 px-3 pb-2 pt-1 text-[9.5px] font-bold uppercase tracking-wider text-ink-400 backdrop-blur"
        )}
      >
        <span>Collection</span>
        <span>Chain</span>
        <span className="text-right">Minted</span>
        <span className="text-right">Floor</span>
        <span className="text-right">Status</span>
      </div>
      <div className="space-y-1.5">
        {rows.map((r) => (
          <Link
            key={r.id}
            href={collectionHref(r.slug)}
            className={cn(
              ROW_GRID,
              "rounded-xl border border-white/[0.06] bg-ink-800 px-3 py-2 transition-colors hover:border-white/15 hover:bg-ink-700/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
            )}
          >
            <span className="flex min-w-0 items-center gap-2.5">
              <ArtTile row={r} />
              <span className="min-w-0">
                <span className="block truncate text-[13px] font-bold text-white">
                  {r.name}
                  {r.verified && <span className="ml-1 text-sky-300" aria-label="Verified">✓</span>}
                </span>
                {r.symbol && <span className="block truncate text-[11px] font-semibold text-ink-400">{r.symbol}</span>}
              </span>
            </span>
            <span className="text-[12px] font-semibold text-ink-300">{r.chain ?? "—"}</span>
            <span className="text-right text-[12px] font-semibold tabular-nums text-ink-200">
              {r.minted.toLocaleString()} / {r.items.toLocaleString()}
            </span>
            <span className="text-right text-[12px] font-semibold tabular-nums text-ink-200">{money(r.floorUsd, "USD")}</span>
            <span className="text-right text-[12px] font-bold text-ink-200">
              {statusLabel(r)}
            </span>
          </Link>
        ))}
      </div>
    </div>
  );
}

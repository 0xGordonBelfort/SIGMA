"use client";

// The item grid for a collection — paginated from the first render.
//
// ── PAGINATION IS THE NORMAL PATH, NOT THE FALLBACK ──
// A 10,000-piece collection with every piece listed has to open as fast as a
// 40-piece one. So nothing here ever asks for "all items": the API is called
// with an explicit page window, the grid appends, and the total comes from a
// COUNT rather than from the length of a list nobody loaded.
//
// ── AND THE IMAGES LAZY-LOAD ──
// `loading="lazy"` plus explicit width/height on every tile. The dimensions
// matter as much as the lazy flag: without them the browser cannot reserve
// space, so it lays out at zero height, decides every tile is in the viewport,
// and fetches all of them — the exact thing lazy loading was added to avoid.
//
// ── ART MAY NOT EXIST YET ──
// Trait assignment takes milliseconds; compositing 10,000 PNGs is a batch job.
// A piece whose imageUrl is null renders its rarity rank on the collection's
// tone rather than a broken image, and the header says how far the render has
// got. Pretending the art is there is worse than saying it is coming.

import { useCallback, useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { thrownErrorCopy } from "@/lib/mint/viewerError";

/** 48 per page. Large enough that scrolling feels continuous, small enough
 *  that the first paint of a 10,000-piece collection is 48 rows and 48
 *  images — not 10,000 of either. */
const PAGE_SIZE = 48;

type Item = {
  index: number;
  traits: Record<string, string>;
  rarityRank: number;
  rarityScore: number;
  imageUrl: string | null;
};

type RenderProgress = {
  imagesRendered: boolean;
  total: number;
  rendered: number;
  percent: number;
  label: string;
};

export function CollectionItemGrid({
  collectionId,
  glyph = "◆",
  className,
}: {
  collectionId: string;
  glyph?: string;
  className?: string;
}) {
  const [items, setItems] = useState<Item[]>([]);
  const [total, setTotal] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState<RenderProgress | null>(null);
  /** Set when a page comes back with rows but none the grid did not already
   *  hold — see loadPage. Stops the observer re-requesting the same window. */
  const [exhausted, setExhausted] = useState(false);
  const sentinel = useRef<HTMLDivElement | null>(null);
  // Ref, not state: the observer callback closes over its creation-time
  // scope, and reading a stale `items.length` there would re-request page 0
  // forever.
  const loadedRef = useRef(0);
  const loadingRef = useRef(false);

  const loadPage = useCallback(async () => {
    if (loadingRef.current) return;
    if (exhausted) return;
    if (total !== null && loadedRef.current >= total) return;
    loadingRef.current = true;
    setLoading(true);
    try {
      const res = await fetch(
        `/api/collections/${collectionId}/generate?skip=${loadedRef.current}&take=${PAGE_SIZE}`,
        { cache: "no-store" }
      );
      // Old: `Items unavailable (${status}).` — a status number on screen.
      if (!res.ok) throw new Error(`items read ${res.status}`);
      const data = (await res.json()) as { total: number; items: Item[] };
      setTotal(data.total);
      let addedFresh = 0;
      setItems((prev) => {
        // Guard against a duplicated page (a double-fired observer, a retry):
        // append only indices not already held, so the grid can never show the
        // same piece twice.
        const seen = new Set(prev.map((i) => i.index));
        const fresh = data.items.filter((i) => !seen.has(i.index));
        addedFresh = fresh.length;
        loadedRef.current = prev.length + fresh.length;
        return [...prev, ...fresh];
      });
      // ── STOP IF A PAGE ADDS NOTHING ──
      //
      // The cursor advances by FRESH rows, so a page that is entirely
      // duplicates leaves it where it was — and the observer, still seeing the
      // sentinel, would request that same page again, forever. Rows returned
      // but none new means there is nothing further to reach, so the grid
      // treats it as the end rather than spinning.
      if (data.items.length > 0 && addedFresh === 0) {
        setExhausted(true);
      }
      setError(null);
    } catch (e) {
      setError(thrownErrorCopy(e, "Items unavailable — try again shortly."));
    } finally {
      loadingRef.current = false;
      setLoading(false);
    }
  }, [collectionId, total, exhausted]);

  useEffect(() => {
    void loadPage();
    // First page only; subsequent pages come from the observer.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [collectionId]);

  // Render progress, polled only while a render is actually in flight.
  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const poll = async () => {
      try {
        const res = await fetch(`/api/collections/${collectionId}/render`, { cache: "no-store" });
        if (!res.ok || !alive) return;
        const p = (await res.json()) as RenderProgress;
        if (!alive) return;
        setProgress(p);
        // Stop polling once every piece has art. A finished render that keeps
        // polling is a request every few seconds for a number that will not
        // change again.
        if (!p.imagesRendered && p.total > 0) timer = setTimeout(poll, 5000);
      } catch {
        /* progress is decoration; its absence must not break the grid */
      }
    };
    void poll();
    return () => {
      alive = false;
      if (timer) clearTimeout(timer);
    };
  }, [collectionId]);

  // Infinite scroll. rootMargin pre-fetches the next page just before the
  // sentinel is visible, so scrolling does not stall on the request.
  useEffect(() => {
    const node = sentinel.current;
    if (!node) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) void loadPage();
      },
      { rootMargin: "600px" }
    );
    io.observe(node);
    return () => io.disconnect();
  }, [loadPage]);

  if (total === 0) return null;

  const more = !exhausted && (total === null || items.length < total);

  return (
    <section aria-label="Collection items" className={cn("mt-8", className)}>
      <div className="mb-2.5 flex items-baseline gap-2 px-4 sm:px-6">
        <h2 className="text-[13px] font-bold uppercase tracking-wide text-white">Items</h2>
        {total !== null ? (
          <span className="text-[11px] tabular-nums text-ink-500">
            {items.length.toLocaleString()} of {total.toLocaleString()}
          </span>
        ) : null}
        {progress && !progress.imagesRendered && progress.total > 0 ? (
          <span className="ml-auto text-[11px] tabular-nums text-amber-300">{progress.label}</span>
        ) : null}
      </div>

      <div className="grid grid-cols-2 gap-2.5 px-4 sm:grid-cols-3 sm:px-6 md:grid-cols-4">
        {items.map((item) => (
          <article
            key={item.index}
            className="overflow-hidden rounded-2xl border border-ink-700 bg-ink-800"
          >
            <div className="relative aspect-square bg-ink-900">
              {item.imageUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={item.imageUrl}
                  alt=""
                  aria-hidden
                  loading="lazy"
                  decoding="async"
                  // Explicit dimensions so the browser reserves space before
                  // the bytes arrive — see the header on why this is what
                  // makes loading="lazy" work at all.
                  width={512}
                  height={512}
                  className="h-full w-full object-cover"
                />
              ) : (
                <div className="grid h-full w-full place-items-center text-[28px] text-ink-600">
                  {glyph}
                </div>
              )}
              <span className="absolute left-1.5 top-1.5 rounded-md bg-black/70 px-1.5 py-0.5 text-[10px] font-bold tabular-nums text-white">
                #{item.index + 1}
              </span>
            </div>
            <div className="px-2.5 py-2">
              <div className="text-[10px] font-bold uppercase tracking-[0.12em] text-ink-500">
                Rank {item.rarityRank.toLocaleString()}
              </div>
              <div className="mt-0.5 truncate text-[11.5px] text-ink-300">
                {Object.values(item.traits).join(" · ") || "No traits"}
              </div>
            </div>
          </article>
        ))}
      </div>

      {error ? (
        <div className="px-4 py-6 text-center sm:px-6">
          <p className="text-[12.5px] text-red-300">{error}</p>
          <button
            type="button"
            onClick={() => void loadPage()}
            className="mt-2 h-8 rounded-xl border border-ink-600 px-3 text-[12px] font-bold text-white"
          >
            Try again
          </button>
        </div>
      ) : null}

      {/* The sentinel carries the loading state so there is always something
          to observe, even mid-request. */}
      {more ? (
        <div ref={sentinel} className="py-6 text-center text-[12px] text-ink-500">
          {loading ? "Loading more…" : " "}
        </div>
      ) : null}
    </section>
  );
}

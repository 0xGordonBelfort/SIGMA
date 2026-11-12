"use client";

// The MINTED pieces of a collection — the body of the mint surface
// (/collections/[slug]/mint). Reads GET /api/collections/[id]/minted (Mint
// catalog, CONFIRMED rows, newest first), NOT the generated pool that
// CollectionItemGrid shows on the brand page. Same paging rules as that grid:
// an explicit window per request, a COUNT for the total, lazy images with
// explicit dimensions, and an IntersectionObserver sentinel.
//
// A tile that carries a generated piece (itemIndex set) opens that piece's
// semi-expanded NFT ticket — the dock when there is one, the modal below
// 1200px — the platform's "semi first, then expand" click rule.

import { useCallback, useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { useOpenNftSemi } from "@/components/dock/useOpenNftSemi";
import { thrownErrorCopy } from "@/lib/mint/viewerError";

const PAGE_SIZE = 48;

type MintedItem = {
  id: string;
  chain: string;
  itemIndex: number | null;
  assetId: string | null;
  ownerWallet: string;
  mintedAt: string;
  imageUrl: string | null;
  rarityRank: number | null;
};

function shortWallet(w: string): string {
  return w.length <= 10 ? w : `${w.slice(0, 4)}…${w.slice(-4)}`;
}

export function MintedItemGrid({
  collectionId,
  collectionKey,
  glyph = "◆",
  className,
}: {
  collectionId: string;
  /** Slug — what the NFT ticket resolves the collection by. */
  collectionKey: string;
  glyph?: string;
  className?: string;
}) {
  const [items, setItems] = useState<MintedItem[]>([]);
  const [total, setTotal] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [exhausted, setExhausted] = useState(false);
  const sentinel = useRef<HTMLDivElement | null>(null);
  // Refs, not state, for the same reason as CollectionItemGrid: the observer
  // callback closes over its creation-time scope.
  const loadedRef = useRef(0);
  const loadingRef = useRef(false);
  const { openNftSemi, portal } = useOpenNftSemi();

  const loadPage = useCallback(async () => {
    if (loadingRef.current || exhausted) return;
    if (total !== null && loadedRef.current >= total) return;
    loadingRef.current = true;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/collections/${encodeURIComponent(collectionId)}/minted?skip=${loadedRef.current}&take=${PAGE_SIZE}`,
        { cache: "no-store" }
      );
      // Old: `Minted pieces unavailable (${status}).` — a status number on screen.
      if (!res.ok) throw new Error(`minted read ${res.status}`);
      const data = (await res.json()) as { total: number; items: MintedItem[] };
      setTotal(data.total);
      setItems((prev) => {
        const seen = new Set(prev.map((i) => i.id));
        const fresh = data.items.filter((i) => !seen.has(i.id));
        if (fresh.length === 0) setExhausted(true);
        loadedRef.current = prev.length + fresh.length;
        return [...prev, ...fresh];
      });
    } catch (e) {
      setError(thrownErrorCopy(e, "Minted pieces unavailable — try again shortly."));
    } finally {
      loadingRef.current = false;
      setLoading(false);
    }
  }, [collectionId, exhausted, total]);

  useEffect(() => {
    void loadPage();
    // First page once per collection.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [collectionId]);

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

  const more = !exhausted && total !== null && items.length < total;

  return (
    <section aria-label="Minted pieces" data-testid="minted-item-grid" className={cn("mt-8", className)}>
      <div className="mb-2.5 flex items-baseline gap-2 px-4 sm:px-6">
        <h2 className="text-[13px] font-bold uppercase tracking-wide text-white">Minted</h2>
        {total !== null ? (
          <span className="text-[11px] tabular-nums text-ink-500">
            {items.length.toLocaleString()} of {total.toLocaleString()}
          </span>
        ) : null}
      </div>

      {total === 0 ? (
        <p data-testid="minted-empty" className="px-4 py-6 text-[13px] text-ink-400 sm:px-6">
          Nothing minted yet. The first piece minted shows up here.
        </p>
      ) : (
        <div className="grid grid-cols-2 gap-2.5 px-4 sm:grid-cols-3 sm:px-6 md:grid-cols-4">
          {items.map((item) => {
            const openable = item.itemIndex != null;
            const body = (
              <>
                <div className="relative aspect-square bg-ink-900">
                  {item.imageUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={item.imageUrl}
                      alt=""
                      aria-hidden
                      loading="lazy"
                      decoding="async"
                      width={512}
                      height={512}
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <div className="grid h-full w-full place-items-center text-[28px] text-ink-600">
                      {glyph}
                    </div>
                  )}
                  {item.itemIndex != null ? (
                    <span className="absolute left-1.5 top-1.5 rounded-md bg-black/70 px-1.5 py-0.5 text-[10px] font-bold tabular-nums text-white">
                      #{item.itemIndex + 1}
                    </span>
                  ) : null}
                </div>
                <div className="px-2.5 py-2 text-left">
                  <div className="text-[10px] font-bold uppercase tracking-[0.12em] text-ink-500">
                    {item.rarityRank != null ? `Rank ${item.rarityRank.toLocaleString()}` : "Minted"}
                  </div>
                  <div className="mt-0.5 truncate text-[11.5px] text-ink-300" title={item.ownerWallet}>
                    Owner {shortWallet(item.ownerWallet)}
                  </div>
                </div>
              </>
            );
            return openable ? (
              <button
                key={item.id}
                type="button"
                onClick={() =>
                  openNftSemi({ collectionKey, itemIndex: item.itemIndex as number })
                }
                aria-label={`Open #${(item.itemIndex as number) + 1}`}
                className="overflow-hidden rounded-2xl border border-ink-700 bg-ink-800 transition-colors hover:border-ink-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
              >
                {body}
              </button>
            ) : (
              <article
                key={item.id}
                className="overflow-hidden rounded-2xl border border-ink-700 bg-ink-800"
              >
                {body}
              </article>
            );
          })}
        </div>
      )}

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

      {more ? (
        <div ref={sentinel} className="py-6 text-center text-[12px] text-ink-500">
          {loading ? "Loading more…" : " "}
        </div>
      ) : null}
      {portal}
    </section>
  );
}

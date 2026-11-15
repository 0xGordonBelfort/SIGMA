"use client";

// The marketplace's client data layer — every tab, drawer and control's
// read and write path, in one module.
//
// ─────────────────────────────────────────────────────────────────────────────
// WHY HAND-ROLLED, AND WHY ONE MODULE
// ─────────────────────────────────────────────────────────────────────────────
// There is no SWR and no react-query in this codebase, deliberately
// (src/lib/launchpad/useTokenChart.ts records the choice), and adding one here
// would be the single most out-of-place change this wiring could make. But the
// house idiom — useEffect + bare fetch, per component — has already been
// re-implemented eight times, each with its own loading/failed bookkeeping.
// The marketplace needs eleven reads and four writes, so it gets ONE resource
// hook and typed wrappers over it rather than becoming the ninth copy.
//
// ─────────────────────────────────────────────────────────────────────────────
// FOUR STATES, NOT TWO BOOLEANS
// ─────────────────────────────────────────────────────────────────────────────
//   loading  a request is in flight
//   failed   the LAST attempt failed — the data may still be good
//   loaded   a response has landed at least once, which is what separates
//            "empty" from "not asked yet"
//   data     null until the first success; [] means genuinely empty
//
// ⚠️ A FAILED REFETCH MUST NEVER BLANK POPULATED DATA. useDexRows.ts states it
// as a rule — "a failed POLL must never blank a populated screener" — and it
// is the reason `failed` is separate from `data`. On a transient failure this
// hook sets the flag and returns, keeping whatever is on screen.
//
// ─────────────────────────────────────────────────────────────────────────────
// THE FIXTURE FALLBACK, AND THE ONE RULE IT FOLLOWS
// ─────────────────────────────────────────────────────────────────────────────
// The live database has 17 collections and 30,811 generated items — but ZERO
// mints and ZERO token launches. So ownership, the cap table, the activity
// feed, the analytics series and the 404 peg are all REAL CODE PATHS OVER
// EMPTY TABLES, and a collection page wired straight through would render five
// blank tabs on a design surface the founder reviews visually.
//
// The rule, which matches getCollections' demo discipline exactly: a fixture
// may stand in for a block the server reports as genuinely `empty`, and NEVER
// for one that `failed`. A DB failure shows an error, not sample data — "fake
// drops that read as a live marketplace" is the thing that rule exists to
// prevent, and it matters more here because these rows carry prices. The
// substitution is always reported through `isFixture` so the surface can mark
// itself.

import { useCallback, useEffect, useRef, useState } from "react";
import { useSolUsd, useNativeUsd } from "@/lib/launchpad/useSolUsd";
import { setDisplayNative, nativeSymbolForChain, type NativeSymbol } from "./money";
import type {
  MarketActivity,
  MarketActivityEvent,
  MarketAnalytics,
  MarketChain,
  MarketCollection,
  MarketExplore,
  MarketGap,
  MarketHoldings,
  MarketHolders,
  MarketItem,
  MarketItemSort,
  MarketItemsPage,
  MarketOffers,
  MarketPeggedToken,
  MarketTraits,
} from "./types";

/* ════════════════════════════════════════════════════════════════════
   THE RESOURCE HOOK
   ════════════════════════════════════════════════════════════════════ */

export interface Resource<T> {
  data: T | null;
  loading: boolean;
  /** The LAST attempt failed. `data` may still be good — render it. */
  failed: boolean;
  /** A response has landed at least once. Distinguishes empty from unasked. */
  loaded: boolean;
  error: string | null;
  reload: () => void;
}

/** Shared payload cache, so two mounts of the same tab share one fetch.
 *  Keyed by the full URL, which already encodes every query parameter. */
interface CacheEntry {
  at: number;
  payload: unknown;
}
const cache = new Map<string, CacheEntry>();
const inflight = new Map<string, Promise<unknown>>();
/** Bounded, for the same reason the holders route bounds its own: the key is
 *  caller-shaped, so an unbounded Map grows without limit under paging. */
const MAX_CACHE = 300;
const TTL_MS = 20_000;

function putCache(url: string, payload: unknown) {
  if (cache.size >= MAX_CACHE) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(url, { at: Date.now(), payload });
}

async function fetchJson(url: string, force: boolean): Promise<unknown> {
  if (!force) {
    const hit = cache.get(url);
    if (hit && Date.now() - hit.at < TTL_MS) return hit.payload;
  }
  const pending = inflight.get(url);
  if (pending) return pending;

  const p = (async () => {
    const res = await fetch(url, { headers: { accept: "application/json" } });
    if (!res.ok) {
      // The body usually carries the house { error, message } shape; surface
      // the CODE, which is a client contract, not the status number.
      let code = `HTTP_${res.status}`;
      try {
        const body = (await res.json()) as { error?: string };
        if (body?.error) code = body.error;
      } catch {
        /* non-JSON error body */
      }
      throw new Error(code);
    }
    const json = (await res.json()) as unknown;
    putCache(url, json);
    return json;
  })().finally(() => inflight.delete(url));

  inflight.set(url, p);
  return p;
}

/**
 * One read. Pass `null` to disable (a tab that is not open must not fetch).
 *
 * Cancellation is a closure flag rather than an AbortController, matching the
 * 78 files that do it that way here: AbortController is reserved for hooks
 * whose request key changes on user keystrokes.
 */
export function useMarketResource<T>(
  url: string | null,
  opts: { refreshMs?: number } = {}
): Resource<T> {
  const { refreshMs = 0 } = opts;
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);
  // Keeps the latest url for the interval callback without re-arming it.
  const urlRef = useRef(url);
  urlRef.current = url;

  useEffect(() => {
    if (!url) {
      setData(null);
      setLoaded(false);
      setLoading(false);
      return;
    }
    let alive = true;
    setLoading(true);
    void fetchJson(url, nonce > 0)
      .then((json) => {
        if (!alive) return;
        setData(json as T);
        setLoaded(true);
        setFailed(false);
        setError(null);
      })
      .catch((e: unknown) => {
        if (!alive) return;
        // Set the flag ONLY. Never clear `data` — see this file's header.
        setFailed(true);
        setError(e instanceof Error ? e.message : "FETCH_FAILED");
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [url, nonce]);

  useEffect(() => {
    if (!refreshMs || !url) return;
    const id = setInterval(() => {
      const u = urlRef.current;
      if (!u) return;
      void fetchJson(u, true)
        .then((json) => {
          setData(json as T);
          setLoaded(true);
          setFailed(false);
          setError(null);
        })
        .catch(() => {
          // A failed poll keeps the screen. Flag only.
          setFailed(true);
        });
    }, refreshMs);
    return () => clearInterval(id);
  }, [refreshMs, url]);

  const reload = useCallback(() => {
    cache.delete(urlRef.current ?? "");
    setNonce((n) => n + 1);
  }, []);

  return { data, loading, failed, loaded, error, reload };
}

/* ════════════════════════════════════════════════════════════════════
   URLS — spelled once
   ════════════════════════════════════════════════════════════════════ */

/** The marketplace's own namespace.
 *
 *  WHY NOT /api/collections/[id]/… , which is the house prefix for this table:
 *  that prefix already hosts the CREATOR-ONLY traits route, which returns
 *  every trait image and every rarity weight because public access "would let
 *  anyone pre-compute the rarity table (and lift the art) before mint". A
 *  public trait BOARD living one segment away from it, under the same prefix,
 *  is an invitation to confuse the two — and the confusion is a leak, not a
 *  mess. A separate namespace makes the public surface obvious at a glance,
 *  and it is what types.ts and gaps.ts already promise for the blockers
 *  report. */
const BASE = "/api/marketplace";

function qs(params: Record<string, string | number | boolean | null | undefined>): string {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === null || v === undefined || v === "") continue;
    sp.set(k, String(v));
  }
  const s = sp.toString();
  return s ? `?${s}` : "";
}

export const marketUrl = {
  collection: (key: string) => `${BASE}/collections/${encodeURIComponent(key)}`,
  collections: (p: {
    category?: string;
    chain?: string;
    q?: string;
    skip?: number;
    take?: number;
  }) => `${BASE}/collections${qs(p)}`,
  items: (
    key: string,
    p: {
      skip?: number;
      take?: number;
      sort?: MarketItemSort;
      traits?: string;
      status?: string;
      minPrice?: number;
      maxPrice?: number;
      q?: string;
    }
  ) => `${BASE}/collections/${encodeURIComponent(key)}/items${qs(p)}`,
  item: (key: string, index: number) =>
    `${BASE}/collections/${encodeURIComponent(key)}/items/${index}`,
  explore: (key: string, perRail?: number) =>
    `${BASE}/collections/${encodeURIComponent(key)}/explore${qs({ perRail })}`,
  traits: (key: string) => `${BASE}/collections/${encodeURIComponent(key)}/traits`,
  holders: (key: string, take?: number) =>
    `${BASE}/collections/${encodeURIComponent(key)}/holders${qs({ take })}`,
  activity: (key: string, p: { take?: number; events?: string } = {}) =>
    `${BASE}/collections/${encodeURIComponent(key)}/activity${qs(p)}`,
  analytics: (key: string, rangeDays?: number) =>
    `${BASE}/collections/${encodeURIComponent(key)}/analytics${qs({ rangeDays })}`,
  offers: (key: string) => `${BASE}/collections/${encodeURIComponent(key)}/offers`,
  token: (key: string) => `${BASE}/collections/${encodeURIComponent(key)}/token`,
  buy: (key: string) => `${BASE}/collections/${encodeURIComponent(key)}/buy`,
  holdings: (handle: string) => `${BASE}/holdings/${encodeURIComponent(handle)}`,
  blockers: () => `${BASE}/blockers`,
};

/* ════════════════════════════════════════════════════════════════════
   TYPED READS
   ════════════════════════════════════════════════════════════════════

   ⚠️ EVERY PAYLOAD BODY IS NULLABLE, AND THAT IS THE CONTRACT, NOT SLOPPINESS.
   The routes follow the house "degrade inside a 200" rule: on a DB or chain
   read failure they return HTTP 200 carrying `{ <key>: null, error: "CODE" }`
   rather than a 5xx, so a caller can distinguish "the read failed" from "there
   is nothing here" — the difference between an error state and an empty state.
   A non-nullable type here would hand consumers a null at runtime that the
   compiler promised could not happen, which is the worse of the two failures.

   So a consumer has three cases to render, not two:
     data == null                     → not asked yet / first load  → skeleton
     data.<key> == null + data.error  → the read failed             → inline retry
     data.<key> != null               → render it, honouring `source` + `gaps`  */

export function useCollection(key: string | null) {
  return useMarketResource<{ collection: MarketCollection | null; error?: string }>(
    key ? marketUrl.collection(key) : null
  );
}

export interface ItemsQuery {
  skip?: number;
  take?: number;
  sort?: MarketItemSort;
  /** `<category>:<value>` tokens. */
  traits?: string[];
  status?: "listed" | "unlisted";
  minPriceUsd?: number;
  maxPriceUsd?: number;
  q?: string;
}

/**
 * The Items grid.
 *
 * ⚠️ FILTERING AND SORTING ARE SERVER-SIDE, AND THAT IS LOAD-BEARING. The
 * design filtered a 60-item fixture in a client useMemo, which works only
 * while the whole collection is in memory. A real collection pages at 48 with
 * a 200 ceiling, so a client-side filter would describe the loaded page while
 * the header counted something else — the header, the grid, the table and the
 * sweep would each state a different total. One server query, one `total`.
 */
export function useItems(key: string | null, query: ItemsQuery = {}) {
  const url = key
    ? marketUrl.items(key, {
        skip: query.skip,
        take: query.take,
        sort: query.sort,
        traits: query.traits?.length ? query.traits.join(",") : undefined,
        status: query.status,
        minPrice: query.minPriceUsd,
        maxPrice: query.maxPriceUsd,
        q: query.q,
      })
    : null;
  return useMarketResource<MarketItemsPage>(url);
}

export function useItem(key: string | null, index: number | null) {
  return useMarketResource<{ item: MarketItem | null; error?: string }>(
    key && index != null && index >= 0 ? marketUrl.item(key, index) : null
  );
}

export function useExplore(key: string | null, perRail?: number) {
  return useMarketResource<{ explore: MarketExplore | null; error?: string }>(
    key ? marketUrl.explore(key, perRail) : null
  );
}

export function useTraits(key: string | null) {
  return useMarketResource<{ traits: MarketTraits | null; error?: string }>(key ? marketUrl.traits(key) : null);
}

export function useHolders(key: string | null, take?: number) {
  return useMarketResource<{ holders: MarketHolders | null; error?: string }>(
    key ? marketUrl.holders(key, take) : null
  );
}

export function useActivity(
  key: string | null,
  p: { take?: number; events?: MarketActivityEvent[]; refreshMs?: number } = {}
) {
  const url = key
    ? marketUrl.activity(key, {
        take: p.take,
        events: p.events?.length ? p.events.join(",") : undefined,
      })
    : null;
  return useMarketResource<{ activity: MarketActivity | null; error?: string }>(url, { refreshMs: p.refreshMs });
}

export function useAnalytics(key: string | null, rangeDays?: number) {
  return useMarketResource<{ analytics: MarketAnalytics | null; error?: string }>(
    key ? marketUrl.analytics(key, rangeDays) : null
  );
}

export function useOffers(key: string | null) {
  return useMarketResource<{ offers: MarketOffers | null; error?: string }>(key ? marketUrl.offers(key) : null);
}

export function usePeggedToken(key: string | null) {
  return useMarketResource<{
    token: MarketPeggedToken | null;
    how: "column" | "symbol-heuristic" | "none";
    error?: string;
  }>(key ? marketUrl.token(key) : null);
}

export function useHoldings(handle: string | null) {
  return useMarketResource<{ holdings: MarketHoldings | null; error?: string }>(
    handle ? marketUrl.holdings(handle) : null
  );
}

export interface CollectionCardish {
  id: string;
  slug: string;
  name: string;
  /** Collection.symbol — the ticker. REAL and nullable: the route has always
   *  selected and returned it (api/marketplace/collections/route.ts), this
   *  type just never declared it, so every consumer was blind to a field that
   *  was already on the wire. Declared here because the Trenches NFTs row now
   *  prints it as the identity sub-line (founder 2026-10-11: "name with
   *  ticker below it"). Null for collections created without one. */
  symbol: string | null;
  verified: boolean;
  avatarUrl: string | null;
  bannerUrl: string | null;
  glyph: string;
  tier: "gold" | "blue" | "green" | null;
  items: number;
  minted: number;
  chain: MarketChain | null;
  category: string;
  floorUsd: number | null;
  change24hPct: number | null;
  vol24hUsd: number | null;
  art: { ground: string; wash: [string, string]; disc: string };
}

export function useCollections(p: {
  category?: string;
  chain?: string;
  q?: string;
  skip?: number;
  take?: number;
  enabled?: boolean;
}) {
  const { enabled = true, ...rest } = p;
  return useMarketResource<{
    collections: CollectionCardish[];
    total: number;
    nextSkip: number | null;
  }>(enabled ? marketUrl.collections(rest) : null);
}

export function useBlockers() {
  return useMarketResource<{ blockers: MarketGap[]; count: number }>(marketUrl.blockers());
}

/* ════════════════════════════════════════════════════════════════════
   THE LIVE DISPLAY RATE
   ════════════════════════════════════════════════════════════════════ */

/**
 * Owns the oracle subscription for the marketplace and pushes the live rate
 * into ./money, which every figure on the page formats through.
 *
 * Mount ONCE per marketplace surface, as high as the currency toggle lives.
 *
 * ⚠️ PASS THE COLLECTION'S OWN CHAIN. Quoting a Robinhood collection at the
 * SOL rate is a fabricated number, not an approximation — useNativeUsd takes a
 * chain precisely so it "cannot be defaulted away on a surface that renders
 * both". A null chain (a DB-only collection, which is most of them) has no
 * native coin of its own; SOL is the platform default and is what the toggle
 * will show.
 */
export function useMarketMoney(chain: MarketChain | null | undefined): {
  rate: number | null;
  symbol: NativeSymbol;
} {
  const symbol = nativeSymbolForChain(chain);
  // Both hooks are called unconditionally — hook order cannot depend on the
  // chain. They share one module-level cache per asset, so the unused one
  // costs a subscription and no extra fetch beyond its own 60s refresh.
  const sol = useSolUsd();
  const native = useNativeUsd(symbol === "ETH" ? "robinhood" : "solana");
  const rate = symbol === "ETH" ? native.price : sol.price;

  useEffect(() => {
    setDisplayNative(rate, symbol);
  }, [rate, symbol]);

  return { rate, symbol };
}

/* ════════════════════════════════════════════════════════════════════
   WRITES
   ════════════════════════════════════════════════════════════════════ */

export interface WriteResult<T = unknown> {
  ok: boolean;
  /** The house error CODE, which the caller may switch on. */
  error: string | null;
  message: string | null;
  data: T | null;
}

async function post<T>(url: string, body: unknown, method = "POST"): Promise<WriteResult<T>> {
  try {
    const res = await fetch(url, {
      method,
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body ?? {}),
    });
    const json = (await res.json().catch(() => null)) as
      | (Record<string, unknown> & { error?: string; message?: string })
      | null;
    if (!res.ok) {
      return {
        ok: false,
        error: json?.error ?? `HTTP_${res.status}`,
        message: json?.message ?? null,
        data: null,
      };
    }
    return { ok: true, error: null, message: null, data: json as T };
  } catch (e) {
    // A network throw is NOT a server refusal. Callers keep optimistic state
    // on this branch and roll back only on an explicit refusal — the rule
    // useCollectionHeart follows ("self-heals next load").
    return {
      ok: false,
      error: "NETWORK",
      message: e instanceof Error ? e.message : "Request failed.",
      data: null,
    };
  }
}

export interface CreateOfferBody {
  scope: "collection" | "trait" | "item";
  traitKey?: string | null;
  itemIndex?: number | null;
  priceUsd: number;
  quantity?: number;
  durationDays: number;
}

/** Place an offer. USD only — there is no settlement asset to choose. */
export function createOffer(key: string, body: CreateOfferBody) {
  return post<{ ok: true; offerId: string }>(marketUrl.offers(key), body);
}

export function cancelOffer(key: string, offerId: string) {
  return post<{ ok: true }>(marketUrl.offers(key), { offerId }, "DELETE");
}

/** Price one or many items. The sweep quotes up to fifty in ONE call. */
export function quoteBuy(key: string, itemIndexes: number[]) {
  return post<{ quotes: import("./types").MarketBuyQuote[] }>(marketUrl.buy(key), {
    // The route resolves the action from `?action=` or a body `mode` field —
    // never `action` — so this must be `mode`, or every quote is BAD_ACTION.
    mode: "quote",
    itemIndexes,
  });
}

/** Attempt a purchase.
 *
 *  ⚠️ THIS CANNOT SUCCEED TODAY AND IS EXPECTED TO REFUSE. There is no path
 *  that moves an NFT from a seller to a buyer for money: no Listing model, so
 *  nothing to fill; synthesized prices, so nothing honest to charge; and the
 *  mint adapters refuse on all three chains. The caller's job is to render the
 *  refusal out loud rather than to hide it behind a spinner — a green button
 *  that silently does nothing is the thing this wiring exists to eliminate. */
export function executeBuy(key: string, quoteId: string) {
  return post<import("./types").MarketBuyResult>(marketUrl.buy(key), {
    mode: "execute",
    quoteId,
  });
}

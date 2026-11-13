// GET /api/marketplace/collections/[key]/items — the Items grid, PAGED.
//
// Query: ?skip=&take=&sort=&traits=a:b,c:d&status=listed|unlisted
//        &minPrice=&maxPrice=&q=
//
// ⚠️ AN UNAVAILABLE SORT IS A 400, NOT A SILENT FALLBACK.
// The design's sort menu offers twelve orderings. Eight exist as MarketItemSort
// keys and two of those — "recent-sale" and "recent-transfer" — cannot be
// served at all: there is no secondary-sale table and no transfer index, so
// neither key has a column to order by. Falling back to another ordering would
// leave the control looking like it worked while the grid did something else,
// which is strictly worse than refusing: the client reads SORT_UNAVAILABLE and
// disables the option with a reason. items.ts's SUPPORTED_SORTS is the single
// table both sides read, so the menu and the server cannot drift.
//
// Filtering and sorting live HERE rather than in the client for a reason the
// design could not have hit: the fixture held 60 items so a client useMemo
// could filter all of them, but a real collection pages at 48 against a supply
// ceiling of 100,000. A client-side filter would describe the loaded page while
// the header counted something else — four surfaces, four different totals.

import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { getDemoMode } from "@/lib/demoModeServer";
import { resolveCollectionKey } from "@/lib/marketplace/collection";
import {
  getMarketItems,
  ItemsSortRefusedError,
  ITEMS_MAX_TAKE,
  ITEMS_PAGE_SIZE,
  SUPPORTED_SORTS,
} from "@/lib/marketplace/items";
import { ROUTE_MESSAGES } from "@/lib/marketplace/copy";
import type { MarketItemSort } from "@/lib/marketplace/types";

export const dynamic = "force-dynamic";

function num(v: string | null): number | undefined {
  if (v == null || v === "") return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
}

export async function GET(req: Request, ctx: { params: Promise<{ key: string }> }) {
  const { key } = await ctx.params;
  if (!key) {
    return NextResponse.json(
      { error: "BAD_KEY", message: "A collection id or slug is required." },
      { status: 400 }
    );
  }

  // Spend nothing on a collection we do not have. The holders route sets this
  // precedent for exactly the same reason: a loop of plausible keys should not
  // be able to make Postgres do arbitrary work.
  const resolved = await resolveCollectionKey(key);
  if (!resolved) {
    return NextResponse.json(
      { error: "NOT_FOUND", message: "No such collection." },
      { status: 404 }
    );
  }

  const { searchParams } = new URL(req.url);
  const sortParam = searchParams.get("sort");
  let sort: MarketItemSort = "rank-asc";
  if (sortParam) {
    const known = (SUPPORTED_SORTS as Record<string, string | undefined>)[sortParam];
    if (!known) {
      return NextResponse.json(
        {
          error: "BAD_SORT",
          message: `Unknown sort "${sortParam}".`,
          supported: Object.keys(SUPPORTED_SORTS),
        },
        { status: 400 }
      );
    }
    if (known === "unavailable") {
      return NextResponse.json(
        {
          error: "SORT_UNAVAILABLE",
          sort: sortParam,
          // Dev: last-sale sort needs a secondary-sale table, and transfer sort
          // needs a transfer index; neither exists yet (GAP_SECONDARY_SALES,
          // GAP_TRANSFERS).
          message:
            sortParam === "recent-sale"
              ? ROUTE_MESSAGES.sortLastSaleUnavailable
              : ROUTE_MESSAGES.sortTransferredUnavailable,
        },
        { status: 400 }
      );
    }
    sort = sortParam as MarketItemSort;
  }

  const skip = Math.max(0, Math.floor(num(searchParams.get("skip")) ?? 0));
  const take = Math.min(
    ITEMS_MAX_TAKE,
    Math.max(1, Math.floor(num(searchParams.get("take")) ?? ITEMS_PAGE_SIZE))
  );
  const statusParam = searchParams.get("status");
  const status =
    statusParam === "listed" || statusParam === "unlisted" ? statusParam : undefined;

  const traits = (searchParams.get("traits") ?? "")
    .split(",")
    .map((t) => t.trim())
    .filter(Boolean)
    // Cap it: the filter is applied in Node (traits is a JSON blob with no
    // index to match on), and an unbounded list is free work for a caller.
    .slice(0, 24);

  // The viewer's demo switch, per request: whether items carry the
  // synthesized listing (so the price sorts / listed filter have anything to
  // act on) or nothing is listed.
  const demo = await getDemoMode();
  // The creator sees their whole generated pool; everyone else only the
  // revealed (minted) pieces — audit F073, see src/lib/marketplace/reveal.ts.
  const viewer = await getCurrentUser().catch(() => null);

  try {
    const page = await getMarketItems(resolved.slug, {
      skip,
      take,
      sort,
      filter: {
        traits,
        status,
        minPriceUsd: num(searchParams.get("minPrice")),
        maxPriceUsd: num(searchParams.get("maxPrice")),
        q: searchParams.get("q") ?? undefined,
      },
      demo,
      viewerId: viewer?.id ?? null,
      // The viewer CHOSE this sort, so one this collection cannot serve is
      // refused below rather than quietly served in another order.
      refuseUnservableSort: sortParam != null && sortParam !== "",
    });
    if (!page) {
      return NextResponse.json(
        { error: "NOT_FOUND", message: "No such collection." },
        { status: 404 }
      );
    }
    // Returned flat, not wrapped: MarketItemsPage already carries items, total,
    // skip, take, nextSkip, source and gaps, and re-wrapping it in a named key
    // would make `total` read as a property of the envelope rather than of the
    // query it describes.
    return NextResponse.json(page);
  } catch (err) {
    if (err instanceof ItemsSortRefusedError) {
      // Dev: a rank sort on a collection minted with no generated pool — it
      // has no rarity ranks (GAP_RARITY rides on its items page, so the
      // client disables these controls before it gets here).
      return NextResponse.json(
        {
          error: "SORT_UNAVAILABLE",
          sort: err.sort,
          message: ROUTE_MESSAGES.sortRarityUnavailable,
        },
        { status: 400 }
      );
    }
    console.error("[marketplace/items] load failed:", err);
    return NextResponse.json({
      items: [],
      total: 0,
      skip,
      take,
      nextSkip: null,
      source: "empty",
      gaps: [],
      error: "READ_FAILED",
      message: "Could not read this collection's items.",
    });
  }
}

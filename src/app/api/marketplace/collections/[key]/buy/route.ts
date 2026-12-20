// POST /api/marketplace/collections/[key]/buy — the buy sheet's two calls:
// price it (`?action=quote`) and fill it (`?action=execute`).
//
// ═════════════════════════════════════════════════════════════════════════════
// ⚠️ READ THIS BEFORE YOU WIRE A BUTTON TO `?action=execute`
// ═════════════════════════════════════════════════════════════════════════════
// EXECUTE CANNOT SUCCEED TODAY. Not intermittently, not for some collections —
// there is no code path in this product that returns `ok: true` from this
// endpoint, and `executeBuy`'s last line is a refusal. Four independent
// absences, any one of which is fatal on its own:
//
//   1. NO LISTING MODEL. Nothing in the schema records that an owner offered a
//      piece at a price, so there is no order to fill. Every price this route
//      serves is SYNTHESIZED by `listings.ts` from the item's own identity and
//      stamped `source: "mock"`.
//   2. NO SELLER. A synthesized listing carries no lister, so a two-sided
//      trade is missing one side.
//   3. NO MINT↔ITEM LINK. `Mint` has neither `itemIndex` nor
//      `generatedItemId`, so we cannot establish that item #N was minted, let
//      alone who holds it now (`Mint.ownerWallet` is the mint RECIPIENT and is
//      stale after any transfer).
//   4. NO SETTLEMENT INSTRUCTION. There is no marketplace fill instruction on
//      either chain; the mint adapters refuse on all three; `Auction` settles
//      at phase-1 proof-of-wallet only.
//
// So this route is honest about it rather than hiding it behind a spinner: a
// quote comes back with renderable figures AND a `refusal` string, and execute
// answers with a machine code plus one human sentence naming the ONE missing
// thing. ⚠️ A client must disable its Buy / Sweep confirm whenever
// `quote.refusal !== null` — which is EVERY quote today — and show
// `quote.refusal` as-is: it is the user-facing sentence itself (no `CODE:`
// prefix; branch on the machine code, not on this text). Shipping an enabled button that posts `execute` would
// show a user a failure after they committed, which is strictly worse than a
// disabled button that explains itself beforehand.
//
// If you are here to "make the buy button work": the work is in the four gaps
// above (GAP_LISTINGS, GAP_ITEM_MINT_LINK, GAP_ROYALTY, GAP_NFT_SETTLEMENT,
// plus the missing NFT fee tier in `src/lib/launchpad/fees.ts`), none of which
// live in this file or in `purchase.ts`. GET /api/marketplace/blockers
// enumerates them in one place.
//
// ─────────────────────────────────────────────────────────────────────────────
// WHY BOTH VERBS ARE POST, AND WHY THE QUOTE IS NOT A GET
// ─────────────────────────────────────────────────────────────────────────────
// A quote is semantically a read, and every other marketplace read on this
// path is a GET. This one is a POST for two concrete reasons:
//
//   • The sweep sends up to FIFTY item indexes. In a query string that is a URL
//     a proxy may truncate and a log will certainly mangle; in a body it is one
//     typed array that zod validates per element.
//   • A quote MINTS AND STORES A QUOTE ID — a short-lived capability naming a
//     price the caller may act on. That is a side effect, and side effects do
//     not belong behind a GET that a browser, a prefetch or a CDN may replay.
//
// Which is also why NEITHER verb is cached here, unlike the traits / explore /
// analytics routes on this same path. Every response is per-viewer and carries
// a freshly minted `quoteId` bound to that viewer with a 60-second TTL; serving
// two callers one cached quote id would hand them one price lock and let the
// second execute against the first's record. There is nothing to cache.
//
// ─────────────────────────────────────────────────────────────────────────────
// AUTH, AND WHY IT IS DIFFERENT PER VERB
// ─────────────────────────────────────────────────────────────────────────────
//   quote   — OPTIONAL auth (`getCurrentUser`, pass `user?.id ?? null` down).
//             Pricing is a browse action and a browse surface never 401s: a
//             signed-out visitor must be able to see what a piece costs. The
//             loader handles the consequence — an anonymous quote is NOT
//             stored, because there is no account to bind a held price to, so
//             its `quoteId` refuses UNAUTHORIZED at execute. That is the right
//             shape: the sheet renders, the button cannot fire.
//   execute — REQUIRED auth (`requireUser` → 401). It is the money verb, and
//             the quote it names is bound to one account.
//
// ─────────────────────────────────────────────────────────────────────────────
// STATUS CODES: WHY MOST REFUSALS ARE A 200
// ─────────────────────────────────────────────────────────────────────────────
// A refusal is a PROCESSED answer, not a failed request. Most HTTP clients
// treat `!res.ok` as "the request broke, show the generic error", which would
// throw away the one thing this endpoint produces — a sentence saying exactly
// what is missing. So a market-condition refusal is a 200 carrying
// `{ ok: false, error, message }`, and a non-200 is reserved for the cases
// where the REQUEST (not the market) was the problem, or where a retry of the
// identical body is the correct client behaviour. See STATUS_BY_REFUSAL.
//
// ⚠️ Clients branch on `error`, never on the status. The status is a coarse
// summary for proxies and dashboards; the code is the contract.

import { NextResponse } from "next/server";
import { z } from "zod";

import { getCurrentUser, requireUser } from "@/lib/auth";
import { getDemoMode } from "@/lib/demoModeServer";
import { rateLimit, rateLimited } from "@/lib/rateLimit";
import { resolveCollectionKey } from "@/lib/marketplace/collection";
import {
  quoteBuy,
  executeBuy,
  MAX_SWEEP_ITEMS,
  type BuyRefusalCode,
} from "@/lib/marketplace/purchase";
import { ROUTE_MESSAGES } from "@/lib/marketplace/copy";
import type { MarketBuyQuote } from "@/lib/marketplace/types";

export const dynamic = "force-dynamic";

/* ════════════════════════════════════════════════════════════════════
   LIMITS
   ════════════════════════════════════════════════════════════════════ */

/** Longest path key we will spend a DB read on. A Collection id is a cuid
 *  (~25 chars) and a slug is capped well below this, so anything longer is not
 *  a key anyone could have followed a link to — it is a loop. Rejected before
 *  the query, same as the sibling routes on this path. */
const MAX_KEY_LEN = 128;

/** `GeneratedItem.index` is a Postgres Int. Handing Prisma a number above the
 *  signed-32-bit ceiling is not a "no rows" answer, it is a driver error — i.e.
 *  a 500 on a grid hover. Bounded here so it is a named 400 instead. */
const MAX_ITEM_INDEX = 2_147_483_647;

/** Longest quote id we will look up. `purchase.ts` mints
 *  `bq-<seq36>-<24 hex>` — comfortably under 64 even after a few million
 *  quotes on one instance. Anything longer is not an id we issued. */
const MAX_QUOTE_ID_LEN = 128;

/* ════════════════════════════════════════════════════════════════════
   BODY SCHEMAS
   ════════════════════════════════════════════════════════════════════ */

const QuoteSchema = z.object({
  /** Redundant with `?action=quote`, accepted so a caller can send one shape
   *  to one URL. The query param wins when both are present — see
   *  `resolveAction`. */
  mode: z.literal("quote").optional(),
  /** 0-based `GeneratedItem.index` values, one per item being priced. ONE is
   *  the minimum (an empty sweep is a client bug, not a zero-row answer), and
   *  FIFTY is the documented sweep ceiling. A longer array is a 400 with its
   *  own code — never a silent slice, because a caller who asked for 80 items
   *  and got 50 quotes back would render a subtotal for the wrong basket.
   *  Duplicates are allowed here and collapsed by the loader, so
   *  `quotes.length` may be SHORTER than this array: match by `itemIndex`,
   *  never by array position. */
  itemIndexes: z
    .array(z.number().int().min(0).max(MAX_ITEM_INDEX))
    .min(1)
    .max(MAX_SWEEP_ITEMS),
});

const ExecuteSchema = z.object({
  /** Redundant with `?action=execute`; the query param wins. */
  mode: z.literal("execute").optional(),
  /** The id returned by a quote. It is a capability — it names a price held
   *  for one account — so it is echoed back verbatim and the loader binds it
   *  to the caller. Nothing about the basket is re-sent: re-deriving the price
   *  from a client-supplied figure is the exact hole quote-then-execute
   *  closes. */
  quoteId: z.string().trim().min(1).max(MAX_QUOTE_ID_LEN),
});

/* ════════════════════════════════════════════════════════════════════
   ERROR CODES — ONE PER DISTINCT CAUSE
   ════════════════════════════════════════════════════════════════════ */

/** Translate a zod failure into a code the client can act on differently.
 *
 *  A single INVALID_BODY for all of these would be cheaper and much worse: the
 *  sweep's "you asked for too many" is a UI clamp, a non-integer index is a
 *  caller bug, and a missing quote id is a lost-state retry. Those are three
 *  different things for the client to do, so they are three codes. */
function codeForIssue(err: z.ZodError): {
  code: string;
  message: string;
} {
  const issue = err.issues[0];
  const path = issue?.path.join(".") ?? "";

  if (path.startsWith("itemIndexes")) {
    // The field is absent or not an array at all — a different client bug from
    // "the array is empty", and a different one again from "an element is
    // wrong", so it gets its own code rather than inheriting a message about
    // whole numbers that names nothing the caller actually did.
    if (issue?.code === "invalid_type" && issue.path.length === 1) {
      return {
        code: "MISSING_ITEMS",
        // Dev: send an `itemIndexes` array of the items to price. The message
        // is viewer copy, so it names no request field.
        message: "The items to price were missing from the request.",
      };
    }
    if (issue?.code === "too_big" && issue.path.length === 1) {
      return {
        code: "TOO_MANY_ITEMS",
        message: `A sweep is capped at ${MAX_SWEEP_ITEMS} items. Nothing was priced — send ${MAX_SWEEP_ITEMS} or fewer.`,
      };
    }
    if (issue?.code === "too_small") {
      return {
        code: "NO_ITEMS",
        message: "No items were sent to price.",
      };
    }
    return {
      code: "BAD_ITEM_INDEX",
      message: "Item indexes must be whole numbers, zero or greater.",
    };
  }
  if (path.startsWith("quoteId")) {
    return {
      code: "BAD_QUOTE_ID",
      message: "A quote id is required to execute a purchase.",
    };
  }
  return { code: "INVALID_BODY", message: "The request body was not valid." };
}

/** HTTP status per refusal code.
 *
 *  A `Record` rather than a switch with a default, so adding a member to
 *  BUY_REFUSAL_CODES is a TYPE ERROR here until someone decides what it means
 *  over the wire. The default-free shape is the point: a new refusal silently
 *  inheriting 200 is how a transient outage ends up looking like a market fact
 *  to every dashboard watching this endpoint.
 *
 *  200 is the common answer because a refusal is a processed result (see the
 *  header). The exceptions, and why each one earns a status:
 *
 *    403 UNAUTHORIZED — the caller IS signed in; the quote belongs to someone
 *        else. That is an authorization fact about the request, not a market
 *        condition, and it must not be renderable as "this item can't be
 *        bought". (401 would be wrong: there is a valid session.)
 *    404 COLLECTION_NOT_FOUND / ITEM_NOT_FOUND — addressing errors. The thing
 *        named does not exist; a retry of the same body cannot fix it.
 *    409 QUOTE_EXPIRED / PRICE_MOVED — the request was well-formed and the
 *        state moved under it. These two are the only refusals where the
 *        correct client action is "re-quote and ask again", and a 409 is how a
 *        caller that is not reading codes still avoids a retry loop on the
 *        same stale id.
 *    503 LISTINGS_UNAVAILABLE / GAS_UNAVAILABLE — READ FAILURES, and the only
 *        refusals that clear on their own. ⚠️ LISTINGS_UNAVAILABLE must never
 *        be rendered as "not for sale": "we could not reach the book" and "the
 *        piece is not listed" look identical to a user and are opposite facts.
 *        503 (plus the code) is what keeps a retry button on the screen.
 */
const STATUS_BY_REFUSAL: Record<BuyRefusalCode, number> = {
  COLLECTION_NOT_FOUND: 404,
  ITEM_NOT_FOUND: 404,
  LISTINGS_UNAVAILABLE: 503,
  NOT_LISTED: 200,
  MOCK_LISTING: 200,
  SELLER_UNKNOWN: 200,
  NO_FEE_MODEL: 200,
  NO_ROYALTY_SOURCE: 200,
  GAS_UNAVAILABLE: 503,
  PRICE_MOVED: 409,
  QUOTE_EXPIRED: 409,
  UNAUTHORIZED: 403,
  NO_SETTLEMENT_PATH: 200,
};

/** `executeBuy`'s `error` is typed `string | null` on the shared result shape,
 *  so it is narrowed here rather than indexed blindly. An unmapped code
 *  (impossible today — the Record above is exhaustive over the union) falls
 *  back to 200, which is the conservative choice: the body still carries
 *  `ok: false` and the prose, so the worst outcome is a refusal a dashboard
 *  does not count as an error. */
function statusForRefusal(code: string | null): number {
  if (!code) return 200;
  return STATUS_BY_REFUSAL[code as BuyRefusalCode] ?? 200;
}

/* ════════════════════════════════════════════════════════════════════
   ACTION RESOLUTION
   ════════════════════════════════════════════════════════════════════ */

type Action = "quote" | "execute";

/** `?action=` wins over a `mode` field, and neither is defaulted.
 *
 *  ⚠️ NO DEFAULT, DELIBERATELY. The obvious convenience — "no action means
 *  quote, it's the harmless one" — is a trap in the other direction: the day
 *  settlement ships, a client that forgot its `mode` field would silently keep
 *  getting quotes and its Buy button would never fill, which is a bug nobody
 *  can see. An unnamed verb is a 400 with its own code instead. */
function resolveAction(url: URL, raw: unknown): Action | null {
  const fromQuery = url.searchParams.get("action");
  const fromBody =
    raw && typeof raw === "object" && "mode" in raw
      ? (raw as { mode?: unknown }).mode
      : undefined;
  const chosen = fromQuery ?? fromBody;
  return chosen === "quote" || chosen === "execute" ? chosen : null;
}

/* ════════════════════════════════════════════════════════════════════
   RESPONSES
   ════════════════════════════════════════════════════════════════════ */

interface QuotePayload {
  /** One quote per DISTINCT requested index, in request order. Named key, not
   *  a bare array, per the house rule. */
  quotes: MarketBuyQuote[];
  /** How many indexes the body carried. Present so a client can tell "your
   *  duplicates collapsed" from "we dropped rows": `quotes.length < requested`
   *  is normal and means the first, because the >50 case is a 400 above and
   *  nothing else is ever dropped. */
  requested: number;
  /** Set ONLY when the read did not come back whole. Its presence is how a
   *  client tells a failed read from a genuinely empty answer — the two are
   *  otherwise the same empty array, and conflating them on a BUY surface
   *  would teach a user their item is unavailable because Postgres blinked. */
  error?: string;
  message?: string;
  fetchedAt: string;
}

function badRequest(code: string, message: string, extra?: Record<string, unknown>) {
  return NextResponse.json({ error: code, message, ...extra }, { status: 400 });
}

/* ════════════════════════════════════════════════════════════════════
   HANDLER
   ════════════════════════════════════════════════════════════════════ */

export async function POST(
  req: Request,
  ctx: { params: Promise<{ key: string }> }
) {
  // Path params are a Promise in this Next version.
  const { key } = await ctx.params;

  if (!key || key.length > MAX_KEY_LEN) {
    return badRequest(
      "BAD_KEY",
      "Path param must be a collection id or slug."
    );
  }

  // Parsed ONCE into a raw value, because which schema applies depends on the
  // verb and `req.json()` cannot be read twice. A malformed body gets its own
  // code: "we could not parse this" and "this parsed but is wrong" are
  // different client bugs, and a single INVALID_BODY for both sends the author
  // of a trailing-comma typo hunting through their field names.
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return badRequest("INVALID_JSON", "Request body must be JSON.");
  }

  const action = resolveAction(new URL(req.url), raw);
  if (!action) {
    return badRequest(
      "BAD_ACTION",
      'Specify ?action=quote or ?action=execute (or a "mode" field).'
    );
  }

  return action === "quote"
    ? handleQuote(req, key, raw)
    : handleExecute(key, raw);
}

/* ────────────────────────────────────────────────────────────────────
   QUOTE
   ──────────────────────────────────────────────────────────────────── */

async function handleQuote(req: Request, key: string, raw: unknown) {
  const parsed = QuoteSchema.safeParse(raw);
  if (!parsed.success) {
    const { code, message } = codeForIssue(parsed.error);
    // The ceiling is echoed as context so a client can clamp its slider to the
    // server's number instead of hard-coding its own copy of 50 and drifting.
    return badRequest(code, message, { max: MAX_SWEEP_ITEMS });
  }
  const { itemIndexes } = parsed.data;

  // ── RATE LIMIT, ABOVE THE READS RATHER THAN IMMEDIATELY ABOVE THE WRITE ──
  //
  // The house rule puts the gate immediately before the first write, and the
  // only "write" on this path is a Map insert in process memory. The costly
  // and abusable work is UPSTREAM of it: a collection read, a 50-row
  // `generatedItem.findMany`, a listing read, and a GAS ORACLE call that
  // leaves this process. So the gate sits above all of that, exactly where
  // /api/mint/quote puts its own (`mint:quote:${ip}`, 240/60s) for the same
  // reason — a quote is read-only but it touches an oracle and an RPC.
  //
  // Keyed on IP, not on the viewer: resolving the viewer is itself a Supabase
  // round-trip, so gating after it would leave the one call a loop can cheaply
  // repeat unprotected. ⚠️ `x-forwarded-for` is client-supplied and spoofable,
  // so this bounds ACCIDENTS — a grid that pre-quotes on every hover, a retry
  // loop — not an attacker. ⚠️ And `rateLimit`'s Map is PER-INSTANCE on
  // Vercel: with N instances the real ceiling is N× this, so it reduces the
  // ceiling rather than enforcing a global one.
  const ip =
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  const gate = await rateLimit(`marketplace:buyquote:${ip}`, {
    max: 240,
    windowMs: 60_000,
  });
  if (!gate.ok) return rateLimited(gate.retryAfterMs);

  // ── 404 BEFORE ANY EXPENSIVE WORK ──
  // One indexed findFirst over (id | slug), per the house rule: spend a read
  // only on an entity you already know about. Without it, a loop of random
  // slugs would each pay for the item read, the listing read and the gas
  // oracle call before learning there was no collection.
  //
  // ⚠️ KNOWN SHARP EDGE, not mine to fix here: `resolveCollectionKey` catches
  // a DB error to null, so a Postgres blip answers 404 ("no such collection")
  // rather than degrading. Wrong rather than incomplete, and the fix belongs
  // in collection.ts — its null would have to become a tri-state
  // (missing | unknown) for every caller at once.
  const resolved = await resolveCollectionKey(key);
  if (!resolved) {
    return NextResponse.json(
      { error: "NOT_FOUND", message: "No collection for that id or slug." },
      { status: 404 }
    );
  }

  // Optional auth. A browse surface never 401s, and `viewerId: null` is a
  // supported input: the loader returns renderable figures and simply does not
  // STORE the quote, so the id it hands back refuses UNAUTHORIZED at execute.
  // The sheet renders for a signed-out visitor; the button cannot fire.
  const user = await getCurrentUser().catch(() => null);
  // The viewer's demo switch decides only what the QUOTE finds — the
  // synthesized book (refused MOCK_LISTING) or nothing listed (refused
  // NOT_LISTED). It never reaches execute, and no refusal depends on it.
  const demo = await getDemoMode();

  let quotes: MarketBuyQuote[] | null;
  try {
    // The canonical id, not the raw param: the loader resolves by id-or-slug
    // again internally, and handing it the id means the page (slug) and the
    // modal (id) cannot land on two different cache or store identities.
    quotes = await quoteBuy({
      collectionKey: resolved.id,
      itemIndexes,
      viewerId: user?.id ?? null,
      demo,
    });
  } catch (err) {
    // DEGRADE, NEVER 500. `quoteBuy` catches its own reads, so this is the
    // belt to that braces — a throw here would take down the buy sheet inside
    // a modal that is already open over the grid.
    return failedQuote(resolved.id, itemIndexes.length, err);
  }

  // A null from the loader means "collection did not resolve" — but we
  // resolved it ourselves one read ago, so the honest readings are a delete
  // landing mid-request or a DB failure inside the loader. The loader's
  // signature cannot tell us which (documented in purchase.ts), and answering
  // 404 would assert the collection is gone when the likelier truth is that a
  // read failed. So it degrades like any other failed read: a 200 with an
  // empty array AND an `error`, which is the shape the house rule prescribes
  // precisely so a client can tell "failed" from "zero".
  if (!quotes) {
    return failedQuote(
      resolved.id,
      itemIndexes.length,
      "quoteBuy returned null after a successful resolve"
    );
  }

  const payload: QuotePayload = {
    quotes,
    requested: itemIndexes.length,
    fetchedAt: new Date().toISOString(),
  };
  // No cache header and no process cache: every element carries a freshly
  // minted, viewer-bound `quoteId` with a 60s TTL. A cached quote is a shared
  // price lock, which is a correctness bug wearing a performance hat.
  return NextResponse.json(payload, {
    status: 200,
    headers: { "cache-control": "no-store" },
  });
}

/** The shell for a quote read that did not come back whole.
 *
 *  `quotes: []` with `error` set — never a fabricated quote, and never a 404
 *  dressed as an answer. The cause goes to the server log and NEVER into the
 *  response: a Prisma error string names columns, constraints and sometimes
 *  row values, and this endpoint is reachable by anyone browsing. */
function failedQuote(collectionId: string, requested: number, cause: unknown) {
  console.error("[marketplace/buy] quote failed", collectionId, cause);
  const payload: QuotePayload = {
    quotes: [],
    requested,
    error: "QUOTE_UNAVAILABLE",
    // Dev: a read failure, not a statement that the items are unavailable.
    message: ROUTE_MESSAGES.quoteFailed,
    fetchedAt: new Date().toISOString(),
  };
  // 200, per degrade-never-500: the client needs to tell this apart from "no
  // quotes", and `error` is how. ⚠️ Never render `quotes: []` as "not for
  // sale" while `error` is set.
  return NextResponse.json(payload, {
    status: 200,
    headers: { "cache-control": "no-store" },
  });
}

/* ────────────────────────────────────────────────────────────────────
   EXECUTE — the verb that cannot succeed
   ──────────────────────────────────────────────────────────────────── */

async function handleExecute(key: string, raw: unknown) {
  // REQUIRED auth. `requireUser` THROWS; it never returns a Response.
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json(
      {
        ok: false,
        txHash: null,
        error: "UNAUTHORIZED",
        message: "Sign in to buy.",
      },
      { status: 401 }
    );
  }

  const parsed = ExecuteSchema.safeParse(raw);
  if (!parsed.success) {
    const { code, message } = codeForIssue(parsed.error);
    return badRequest(code, message);
  }
  const { quoteId } = parsed.data;

  // Addressing guard, kept symmetric with the quote verb: an unknown
  // collection in the path is a 404 before anything else happens.
  //
  // ⚠️ AND THAT IS THE ONLY THING THE PATH KEY IS USED FOR HERE. It is NOT
  // cross-checked against the stored quote's collection, even though
  // `peekQuote` would make that a one-liner. Checking it would mean answering
  // a DIFFERENT code for "that quote belongs to another collection" than for
  // "no such quote" — which turns this endpoint into an oracle for which quote
  // ids exist, the exact property `executeBuy` gives up a diagnostic to avoid
  // (it reports a missing id and an expired one identically on purpose). The
  // quote's own `viewerId` binding is the authority on who may execute it, and
  // a quote id is unguessable, so a mismatched path adds no attack the binding
  // does not already close.
  const resolved = await resolveCollectionKey(key);
  if (!resolved) {
    return NextResponse.json(
      { error: "NOT_FOUND", message: "No collection for that id or slug." },
      { status: 404 }
    );
  }

  // ── RATE LIMIT, IMMEDIATELY BEFORE THE ATTEMPT ──
  // This is the money verb, so the gate goes exactly where the house rule puts
  // it: after validation and every cheap guard, directly above the call that
  // would move something. Tight on purpose — 20 in ten minutes is far more
  // than a human buying NFTs by hand, and a client retry-looping against a
  // refusal should not be free.
  //
  // Keyed on the USER, not the IP: this path is authenticated, so there is a
  // real subject to bill the attempt to, and one shared office IP must not
  // throttle everyone in it. ⚠️ `rateLimit`'s Map is PER-INSTANCE on Vercel —
  // with N instances the effective ceiling is N× this, so it reduces the
  // ceiling rather than enforcing a global one. That is acceptable here only
  // because execute cannot succeed; when a real fill lands, the idempotency
  // and the spend ceiling must be enforced by the settlement path itself, not
  // by this Map.
  const gate = await rateLimit(`marketplace:buy:${user.id}`, {
    max: 20,
    windowMs: 10 * 60 * 1000,
  });
  if (!gate.ok) return rateLimited(gate.retryAfterMs);

  let result;
  try {
    result = await executeBuy({ quoteId, viewerId: user.id });
  } catch (err) {
    // `executeBuy` catches its own reads and is documented not to throw. If it
    // ever does, that is NOT a refusal and must not be reported as one: a
    // refusal says "we looked and the answer is no", and a thrown error says
    // "we do not know what happened". Conflating them on a buy path is how an
    // unknown outcome gets rendered as a clean decline.
    console.error("[marketplace/buy] execute threw", resolved.id, err);
    return NextResponse.json(
      {
        ok: false,
        txHash: null,
        error: "BUY_FAILED",
        message:
          "Something went wrong attempting this purchase. Nothing was charged.",
      },
      { status: 503, headers: { "cache-control": "no-store" } }
    );
  }

  // `MarketBuyResult` passed through verbatim — `ok`, `txHash`, `error`,
  // `message` — so the client reads one shape whether the refusal came from
  // the quote's stored reason or from a live re-read. `ok` is ALWAYS false
  // today; see the header.
  //
  // ⚠️ IF YOU ARE READING THIS BECAUSE ok:true FINALLY HAPPENS: a successful
  // fill needs a receipt the client can poll and a server-side record of what
  // was charged. There is none here — `executeBuy` writes nothing — so the
  // first real settlement must add both before this line can ship a success.
  return NextResponse.json(result, {
    status: statusForRefusal(result.error),
    headers: { "cache-control": "no-store" },
  });
}

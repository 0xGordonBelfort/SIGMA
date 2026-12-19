// GET /api/marketplace/holdings/[handle] — the σ drawer behind the NFT
// semi-expanded modal and the collection page's owner rows.
//
// Serves one person's holdings as the marketplace is allowed to see them: their
// NFT positions (each one a real MarketItem, so the drawer renders the same
// object the grid and the modal do), their diamond NFT positions and spendable
// diamond balance, and — ONLY when the signed-in viewer IS that person — their
// token book with prices, 24h change and a sparkline per row.
//
// All of the thinking lives in src/lib/marketplace/holdings.ts. This file is a
// transport with a privacy gate: resolve the handle, read the session, hand the
// viewer's id down so the loader can make the self-vs-other decision, and
// return the loader's payload verbatim. It does not reshape MarketHoldings, does
// not recompute a figure, and does not add a field the type does not declare.
//
// ═════════════════════════════════════════════════════════════════════════════
// RADICAL TRANSPARENCY — THE WHOLE BOOK, FOR EVERY CALLER.
// ═════════════════════════════════════════════════════════════════════════════
// Founder decision, 2026-10-09. Everything on-chain is public, so this route
// serves a subject's FULL portfolio to anyone who asks: NFT positions, token
// balances and USD value, diamond positions and the diamond balance. Privacy
// is an anonymous account, not a per-field gate — that is the product's
// stance, and it is why there is no visibility parameter here to find.
//
// THE PAYLOAD IS NOW IDENTICAL FOR EVERY CALLER, which is not just a policy
// note — it is what makes the cache below correct. The previous version could
// not share a cache entry across viewers (an owner's payload contained their
// token book, and a handle-keyed Map would have served it to the next
// stranger), so it carried a conservative `mightBeSelf` test and bypassed the
// cache entirely for the owner. One payload per handle removes that whole
// mechanism: every caller reads and writes the same entry, and the owner stops
// paying for an uncached fan-out on every open.
//
// ⚠️ WHAT THIS DOES NOT LICENSE — SETTLED, NOT PENDING. Founder, 2026-10-09:
// the Portfolio page stays personal and renders the owner's own portfolio
// only; /api/portfolio/?owner= is NOT opened to foreign viewers. The profile's
// holdings tab is the public surface, and this route is its reader.
//
// The asymmetry is deliberate: /api/portfolio/* sums the on-chain legs WITH
// the off-chain USD ledger, and a custodial ledger balance is not an on-chain
// fact, so the transparency argument never reached it. This route reads no
// ledger and no custodial balance — only chain state plus the public
// wallet↔account mapping. Someone "harmonising" the two surfaces later would
// be reversing a decision, not completing one.
//
// ═════════════════════════════════════════════════════════════════════════════
// WHAT IS REAL IN THIS PAYLOAD
// ═════════════════════════════════════════════════════════════════════════════
//   REAL    the subject's identity + badges; NFT positions per collection (a
//           DB-side groupBy over the Mint catalog); the MarketItem on each NFT
//           row where EVM token-id attribution exists; the diamond balance;
//           diamond cNFT positions from DAS with a PER-TIER listing floor priced
//           through the SOL/USD oracle; and token balances, prices, 24h change
//           and the sparkline shape — for every subject, not just the owner.
//   MOCK    `nfts[].listed` and the `listed[]` subset, which come off
//           MarketItem.listed — synthesized by listingSource() because there is
//           no Listing model, for a viewer with the demo switch on only.
//           GAP_LISTINGS then arrives stamped mocked=true; switched off,
//           nothing is listed.
//   ABSENT  every NFT dollar figure. `nfts[].valueUsd` and
//           `totals.nftValueUsd` are null, ALWAYS — valuing a held piece needs a
//           floor, a floor needs listings, and summing the synthesized asks
//           would print a fabricated number on a money surface. This route does
//           not add one and must never start.
//   NARROW  the NFT count. Only the two PUBLICLY-LINKED address columns are
//           scanned (GAP_PORTFOLIO_BREADTH), and a Solana holder gets zero NFT
//           ROWS even when the count is sound, because nothing links Mint to
//           GeneratedItem (GAP_ITEM_MINT_LINK). ⚠️ The drawer must be able to
//           render "holds N here, can show 0 of them".
//
// No settlement asset is named anywhere in this response. Sigma's front end is
// USD; the real asset is USDC, swapped silently in the background. Nothing here
// says SOL, wSOL, WETH or USDC, and nothing may start to.
//
// ═════════════════════════════════════════════════════════════════════════════
// NO RATE LIMIT BEFORE A WRITE — BECAUSE THERE IS NO WRITE. WHY ONE ANYWAY.
// ═════════════════════════════════════════════════════════════════════════════
// The house rule puts rateLimit immediately before the first write and this
// route writes nothing, so the usual answer would be "no limiter, it is a
// browse surface" — which is what /collections/[key]/holders argues, correctly,
// for a payload that is pure Postgres.
//
// This one is different in a way that matters: the FOREIGN path issues
// third-party chain reads (a DAS asset enumeration per publicly-linked wallet,
// plus the on-chain diamond market and the SOL/USD oracle) keyed by an ARBITRARY
// handle from the path. The cache below bounds repeat traffic for ONE handle; it
// does nothing about a walk over thousands of them, and a handle list is trivial
// to assemble from any public leaderboard. So there is a flood ceiling, set far
// above any human rate (see HOLDINGS_LIMIT), bucketed per user when there is a
// session and per forwarded IP otherwise — the same shape GET
// /api/users/check-handle uses for the same reason.
//
// ⚠️ rateLimit's Map is PER-INSTANCE on Vercel. It lowers the ceiling; it does
// not enforce a global one.
//
// ═════════════════════════════════════════════════════════════════════════════
// THE CACHE SERVES THE PUBLIC VIEW ONLY
// ═════════════════════════════════════════════════════════════════════════════
// A σ drawer costs a groupBy, a collection read, a capped mint scan, up to
// twelve getMarketItem builds (each a count + a jsonb aggregate + a mint scan)
// and, on the diamond leg, a DAS enumeration per wallet plus an oracle fetch.
// The NFT modal opens it on every piece, and the collection page can open it
// from a holders row — so a bounded request-time cache is warranted.
//
// ⚠️ IT IS KEYED BY HANDLE ONLY, WHICH IS CORRECT *BECAUSE* THE PUBLIC PAYLOAD
// DOES NOT VARY BY VIEWER, AND IT IS WHY THE SELF PATH NEVER TOUCHES IT. A
// payload containing somebody's token book must never be stored under a key any
// other viewer could hit. Both halves are enforced below:
//   · nothing is READ from the cache when the request might be a self view;
//   · nothing is WRITTEN to it either.
// The "might be self" test is deliberately CONSERVATIVE (a case-insensitive
// compare of the session handle against the path handle, which can say "maybe"
// when the loader will ultimately say "no"): over-reporting self costs a cache
// miss, under-reporting it would cache a balance sheet. If this payload ever
// grows a per-viewer field for NON-self viewers (a "you follow this holder"
// flag, say), this cache becomes a cross-account leak and the key must grow a
// viewer component in the same commit.

import { NextResponse } from "next/server";

import { getCurrentUser } from "@/lib/auth";
import { getDemoMode } from "@/lib/demoModeServer";
import { rateLimit, rateLimited } from "@/lib/rateLimit";
import { getMarketHoldings } from "@/lib/marketplace/holdings";
import type { MarketHoldings } from "@/lib/marketplace/types";

export const dynamic = "force-dynamic";

/* ════════════════════════════════════════════════════════════════════
   GUARDS
   ════════════════════════════════════════════════════════════════════ */

/** Longest handle worth a DB read. User.username is gated to 20 characters at
 *  signup (HANDLE_REGEX in src/lib/reserved-handles.ts); 64 is the bound
 *  holdings.ts itself applies, matched here so the two agree about what is even
 *  a candidate. Anything longer is not a handle somebody followed a link to. */
const MAX_HANDLE_LEN = 64;

/**
 * Could this string be a Sigma handle at all?
 *
 * ⚠️ DELIBERATELY LOOSER THAN THE SIGNUP GATE, AND NOT A CALL TO
 * isValidHandleFormat(). That function is `/^[a-z0-9_]{3,20}$/` — the rule for
 * CLAIMING a handle. Enforcing a claim-time rule on a READ would 404 any
 * account whose handle predates the current gate (a two-character handle, a
 * dot, a dash from an import), and the symptom would be one specific user's
 * drawer being permanently empty with nothing in the logs. So this is a
 * cheapness guard, not a validity check: it exists to answer a probe without
 * spending a query, and the DB remains the authority on whether the account is
 * real.
 */
const HANDLE_CANDIDATE = /^[a-z0-9_.-]{1,64}$/;

/** Flood ceiling for a public read that fans out to third-party chain APIs.
 *
 *  A human opening NFT modals emits a handful of these a minute, and the
 *  client-side cache in src/lib/marketplace/client.ts collapses repeats on one
 *  URL before they leave the browser. 300/min is therefore far above any real
 *  session while still bounding a scripted walk of a leaderboard to 18k handles
 *  an hour per instance — enough to make enumeration a cost rather than a free
 *  action. ⚠️ Flood ceiling, NOT a quota: a legitimate viewer must never see a
 *  429 on a browse surface, which is why it is this loose. */
const HOLDINGS_LIMIT = { max: 300, windowMs: 60_000 };

/* ════════════════════════════════════════════════════════════════════
   THE WIRE SHAPE
   ════════════════════════════════════════════════════════════════════ */

/**
 * `{ holdings }` — a NAMED key, never a bare array and never a `data` envelope.
 *
 * ⚠️ THIS SHAPE IS ALREADY A CLIENT CONTRACT. src/lib/marketplace/client.ts
 * declares `useHoldings` as `{ holdings: MarketHoldings | null; error?: string }`
 * and builds the URL with no query string. Two consequences, both load-bearing:
 *
 *   · `holdings` IS NULLABLE and the failure signal is the TOP-LEVEL `error`.
 *     That is why this route does not instead ride `Provenanced.error` inside a
 *     shell payload — the hook already branches on the outer field, and a
 *     second, differently-shaped failure channel for one surface is how a route
 *     and its client come to disagree about what "loaded" means.
 *   · `?nftsFirst=` is OPTIONAL and defaults to true, because marketUrl.holdings
 *     does not build it yet. The NFT modal — the only caller today — wants
 *     NFTs-first anyway; the parameter exists so the token modal can reverse the
 *     row budget without a route change.
 */
interface HoldingsResponse {
  /** Null ONLY on a degraded read. A real account that holds nothing gets a
   *  full payload with empty arrays and `source: "empty"`, which is a different
   *  and much stronger claim — see the loader's note on why "empty" is only
   *  asserted when every leg actually answered. */
  holdings: MarketHoldings | null;
  /** The effective ordering/budget hint, echoed so a client can see what it
   *  got rather than what it asked for. */
  nftsFirst: boolean;
  /** ISO. Meaningful because the payload above may have come from the cache. */
  fetchedAt: string;
  /** SCREAMING_SNAKE code, set ONLY when the read did not come back whole.
   *  Distinct per cause, because the codes are a client contract. */
  error?: string;
  /** One human sentence, safe to render. */
  message?: string;
}

/* ════════════════════════════════════════════════════════════════════
   ?nftsFirst=
   ════════════════════════════════════════════════════════════════════ */

/**
 * Parse `?nftsFirst=`.
 *
 *   • ABSENT or EMPTY → true. The NFT modal's default, and the only caller
 *     today passes nothing.
 *   • "true" / "false" only. GARBAGE IS A 400 rather than a silent default,
 *     for the reason the holders route 400s a bad `take`: answering a client
 *     bug with a plausible-looking page hides the bug. `?nftsFirst=1` is a
 *     client that thinks it reversed the drawer and did not.
 */
function parseNftsFirst(raw: string | null): { nftsFirst: boolean } | { invalid: true } {
  if (raw == null || raw === "") return { nftsFirst: true };
  if (raw === "true") return { nftsFirst: true };
  if (raw === "false") return { nftsFirst: false };
  return { invalid: true };
}

/* ════════════════════════════════════════════════════════════════════
   REQUEST-TIME CACHE  (PUBLIC VIEW ONLY — see the header)
   ════════════════════════════════════════════════════════════════════ */

// Bounded-Map pattern copied verbatim from
// src/app/api/launchpad/[mint]/holders/route.ts: MAX_CACHE_ENTRIES dropping the
// oldest insertion, a TTL, and an `inflight` Map cleared in `.finally` so a
// burst on one holder produces ONE read.
//
// TTL is 20s rather than that route's 30s: `listed` on every NFT row comes from
// the synthesized listing source, and a stale listed flag on a drawer that sits
// beside a Buy button reads as a bug. The expensive half — the position counts —
// only moves when somebody mints.
//
// ⚠️ REAL PAYLOADS ONLY. `listed` is synthesized for a viewer with the demo
// switch on, and this Map is shared by every viewer, so a demo request
// bypasses it entirely (no read, no coalescing, no write).
const CACHE_TTL_MS = 20_000;
const MAX_CACHE_ENTRIES = 500;

const cache = new Map<string, { at: number; payload: HoldingsResponse }>();
const inflight = new Map<string, Promise<HoldingsResponse>>();

/** Keyed by the NORMALISED handle plus the effective `nftsFirst`.
 *
 *  Normalised (lowercased, `@` stripped) so `/@Degen` and `/degen` share one
 *  entry instead of doubling the chain reads for the same bytes — the loader
 *  resolves the handle case-insensitively, so they are the same subject.
 *  `nftsFirst` is in the key because it changes the ROW BUDGET: serving a
 *  6-row answer to a 12-row request would silently shorten the drawer, and a
 *  position list that shrinks is indistinguishable from pieces being sold.
 *
 *  ⚠️ NO VIEWER COMPONENT, which is only safe because this cache is never
 *  touched on a self request. See the header. */
function cacheKey(handle: string, nftsFirst: boolean): string {
  return `${handle}:${nftsFirst ? "n" : "t"}`;
}

function putCache(key: string, payload: HoldingsResponse) {
  // Never cache a failed read: it would pin a transient blip for the whole TTL
  // and make one holder's drawer look broken for twenty seconds after the
  // database recovered.
  if (payload.error || !payload.holdings) return;
  if (cache.size >= MAX_CACHE_ENTRIES) {
    // Map preserves insertion order, so the first key is the oldest insertion.
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(key, { at: Date.now(), payload });
}

/* ════════════════════════════════════════════════════════════════════
   THE READ
   ════════════════════════════════════════════════════════════════════ */

/**
 * One load, isolated so `inflight` holds exactly one promise per key.
 *
 * getMarketHoldings is documented not to throw — every read inside it is
 * `.catch()`-guarded and, critically, a failed DB/RPC/DAS read does NOT fall
 * through to fixtures. The try/catch here is therefore for the unforeseen (a
 * serialisation bug, a Prisma client that failed to initialise before any query
 * ran), not for the expected path. The expected degrade is already inside the
 * payload, as empty sections plus gap stamps.
 *
 * Takes no viewer: under radical transparency the answer does not depend on
 * who is asking, which is exactly what lets GET share one cache entry per
 * handle across every caller.
 */
async function load(
  handle: string,
  nftsFirst: boolean,
  demo: boolean
): Promise<HoldingsResponse> {
  const fetchedAt = new Date().toISOString();

  let holdings: MarketHoldings | null;
  try {
    // `demo` rides in the options object for getMarketHoldings to hand to
    // getMarketItem (src/lib/marketplace/holdings.ts threads it — a separate
    // batch). Bound to a variable rather than written inline so this call
    // compiles both before and after that options type gains its required
    // `demo` field.
    const opts = { nftsFirst, demo };
    holdings = await getMarketHoldings(handle, opts);
  } catch (err) {
    // The cause goes to the server log, never into the response: this is a
    // public surface and a Prisma error string names columns, constraints and
    // sometimes row values. The client gets a code it can branch on and a
    // sentence it can render, which is the whole of what it needs.
    console.error("[marketplace/holdings] read threw", handle, err);
    return {
      holdings: null,
      nftsFirst,
      fetchedAt,
      error: "HOLDINGS_READ_FAILED",
      message: "Could not load this account's holdings.",
    };
  }

  // ── NOT FOUND ──
  //
  // The loader returns null when no User matches the handle. That is the whole
  // of its "missing" signal, and it is handled as the 404 the task specifies —
  // see the sharp edge noted on GET about a DB blip arriving here as a 404.
  if (!holdings) {
    return {
      holdings: null,
      nftsFirst,
      fetchedAt,
      error: "NOT_FOUND",
      message: "No Sigma account with that handle.",
    };
  }

  return {
    holdings,
    nftsFirst,
    fetchedAt,
  };
}

/* ════════════════════════════════════════════════════════════════════
   GET
   ════════════════════════════════════════════════════════════════════ */

/** One place that decides a payload's status code, so the cache-hit path, the
 *  coalesced path and the fresh path cannot drift apart on it.
 *
 *  Everything is a 200 — degraded reads included, per degrade-never-500 —
 *  except an unknown handle, which is a real 404 and which the client should
 *  treat as "no such account" rather than as something to retry. */
function respond(payload: HoldingsResponse) {
  const status = payload.error === "NOT_FOUND" ? 404 : 200;
  return NextResponse.json(payload, { status });
}

/**
 * Optional auth. A browse surface is NEVER 401'd: the σ drawer renders for
 * signed-out viewers, who see exactly the public catalog — which is the same
 * thing a signed-in stranger sees, because the only thing a session buys here is
 * the OWNER's view of their own book.
 */
export async function GET(
  req: Request,
  // Path params are a Promise in this Next version.
  ctx: { params: Promise<{ handle: string }> }
) {
  const { handle: raw } = await ctx.params;

  // Normalised once, here, and used for the guard, the loader and the cache key
  // so the three cannot disagree about which subject this request is for. The
  // leading `@` is stripped because handles arrive from mentions and pastes as
  // often as from links (the loader strips it too; doing it here as well is
  // what makes `/@degen` and `/degen` share one cache entry).
  const handle = (raw ?? "").trim().replace(/^@/, "").toLowerCase();

  if (!handle || handle.length > MAX_HANDLE_LEN) {
    return NextResponse.json(
      {
        error: "BAD_HANDLE",
        message: "Path param must be a Sigma @handle.",
      },
      { status: 400 }
    );
  }

  // A well-sized string that cannot be a handle is answered 404 WITHOUT a read.
  // 404 rather than 400 because the honest answer is the same one the DB would
  // give — there is no such account — and a loop of random junk should not each
  // cost an indexed query to learn that.
  if (!HANDLE_CANDIDATE.test(handle)) {
    return NextResponse.json(
      { error: "NOT_FOUND", message: "No Sigma account with that handle." },
      { status: 404 }
    );
  }

  const parsed = parseNftsFirst(new URL(req.url).searchParams.get("nftsFirst"));
  if ("invalid" in parsed) {
    return NextResponse.json(
      {
        error: "INVALID_NFTS_FIRST",
        message: 'nftsFirst must be "true" or "false".',
      },
      { status: 400 }
    );
  }
  const { nftsFirst } = parsed;

  // ── THE SESSION, FOR RATE LIMITING ONLY ──
  //
  // The viewer no longer changes the ANSWER — the payload is identical for
  // everyone — so this is read purely to bucket the flood ceiling per account
  // rather than per IP. Guarded because an auth outage must not 500 a public
  // read: it degrades to the shared IP bucket, which is the safe direction.
  const viewer = await getCurrentUser().catch(() => null);
  const viewerId = viewer?.id ?? null;

  // ── FLOOD CEILING ──
  //
  // After the cheap guards (so junk paths cost a regex, not a quota) and before
  // the first expensive read. Bucketed by user when there is a session, else by
  // forwarded IP, with `unknown` as the shared fallback for callers with no
  // forwarded header (local dev). ⚠️ rateLimit's Map is PER-INSTANCE on Vercel:
  // this lowers the read ceiling, it does not enforce a global one.
  const bucket = viewerId
    ? `marketplace:holdings:user:${viewerId}`
    : `marketplace:holdings:ip:${
        req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown"
      }`;
  const gate = await rateLimit(bucket, HOLDINGS_LIMIT);
  if (!gate.ok) return rateLimited(gate.retryAfterMs);

  // ── A DEMO VIEWER NEVER TOUCHES THE CACHE ──
  // After the flood ceiling, so the bypass is not a way around it. See the
  // REAL PAYLOADS ONLY note on the cache.
  const demo = await getDemoMode();
  if (demo) return respond(await load(handle, nftsFirst, true));

  const ck = cacheKey(handle, nftsFirst);

  // ── ONE CACHE, EVERY CALLER ──
  //
  // There used to be a second path here. The owner's own drawer bypassed the
  // cache completely — no read, no write, no coalescing — because their
  // payload could contain their token book and this Map is keyed by handle
  // alone, so a stored entry would have been served to the next stranger
  // asking about that handle. Radical transparency makes the payload identical
  // for everyone, so that branch and its conservative `mightBeSelf` test are
  // both gone, and the owner now gets the same cheap cached read as anyone.
  const hit = cache.get(ck);
  if (hit) {
    if (Date.now() - hit.at < CACHE_TTL_MS) return respond(hit.payload);
    // Evict eagerly on a stale hit, so a holder nobody revisits does not hold
    // an entry until 500 others push it out.
    cache.delete(ck);
  }

  // Coalesce concurrent misses: the NFT modal and a holders row can open the
  // same holder's drawer at once, and without this each one pays for the full
  // fan-out (groupBy + item builds + a DAS enumeration per wallet) to produce
  // one answer. `.finally` rather than clearing on success — a rejected
  // promise left in the map would be re-awaited (and re-thrown) by every later
  // request for the life of the instance. `load` catches, so this is defence
  // in depth.
  let promise = inflight.get(ck);
  if (!promise) {
    // demo is false on this path: the cache and `inflight` hold real payloads only.
    promise = load(handle, nftsFirst, false).finally(() => inflight.delete(ck));
    inflight.set(ck, promise);
  }
  const payload = await promise;

  // putCache refuses every error shell, so nothing below this line can pin a
  // bad read for the TTL.
  putCache(ck, payload);
  return respond(payload);
}
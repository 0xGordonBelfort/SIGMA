// Shared parser for the live-room layout snapshot persisted on
// `Stream.pinnedState`. Both the SSR page (server component) and
// AudioSpaceLayout (client) call `parsePinnedState()` so they
// produce identical hydration shapes — no chance of one side
// reading `null` as `[]` while the other reads it as `null`.
//
// The column is `Json?` in Prisma, which means `unknown` at the
// type level. Everything below is defensive: missing keys default
// to empty / null, malformed entries are dropped, and the parser
// never throws (returns the empty snapshot on any unexpected shape).
//
// See the matching API at /api/streams/[id]/pinned-state/route.ts —
// that endpoint validates strictly with Zod on writes so this
// reader can stay permissive on reads.

import type { FakePumpFunToken } from "@/lib/fake-pumpfun-tokens";
import type { MagicEdenCollection } from "@/lib/magiceden";

/** A Max AI response the host pinned to the room's pinned bar.
 *  Stored alongside the original viewer question (when one
 *  preceded it — the awakening greeting has no question) so the
 *  expand-modal can render the full Q&A thread. `id` is a local
 *  pin id (not the chat message id) so a viewer can repin the
 *  same answer without collision. */
export interface PinnedMaxResponse {
  /** Locally-generated pin id (uuid-like). */
  id: string;
  /** The viewer's preceding question. `null` when the pinned
   *  response was Max's standalone greeting / opener. */
  question: string | null;
  /** Max's full response body. */
  response: string;
  /** ms-since-epoch when the pin was created. Used to sort
   *  newest-first in the carousel. */
  timestamp: number;
}

export interface PinnedStateSnapshot {
  pinnedTickers: FakePumpFunToken[];
  pinnedTickerAddresses: string[];
  overlayTicker: FakePumpFunToken | null;
  tradeToken: FakePumpFunToken | null;
  /** Host-pinned NFT collections (Magic Eden). Same role as
   *  `pinnedTickers` but for collections — empty array means
   *  nothing pinned. There is no separate "addresses-pinned" set
   *  like tickers have because the collection bar doesn't have a
   *  pin / unpin-but-retained two-state model: collections are
   *  binary (in or out of the bar). */
  pinnedCollections: MagicEdenCollection[];
  /** Currently overlaid NFT collection on the video pane.
   *  Mutually exclusive with `overlayTicker` in the live-room UI
   *  (whichever was set last wins) — but here both slots are
   *  serialized independently because the column is a passive
   *  snapshot and shouldn't enforce that policy. */
  overlayCollection: MagicEdenCollection | null;
  /** Host-pinned Presale / Prediction cards. The PresalePanel
   *  drawer (Pump.Max Presales + Prediction Markets tabs) doesn't
   *  have shipped card types yet, so this is intentionally typed
   *  loose — a placeholder that lets the data layer (column +
   *  broadcasts + state seeding) ship before the UI does.
   *
   *  When the real card type lands, swap `any[]` for the proper
   *  type and tighten the matching parser guard below. Consumers
   *  that read this slot should treat it as opaque until that swap.
   *
   *  Note: `unknown[]` would be safer than `any[]` for an unknown-
   *  schema slot — it forces narrowing before use — but `any[]` is
   *  what the spec asks for to keep the migration path obvious
   *  (drop in the real type, no narrowing churn). */
  pinnedPresales: any[];
  /** Currently overlaid Presale / Prediction card on the video
   *  pane. Same `any | null` placeholder rationale as
   *  `pinnedPresales`. The live-room UI's mutual-exclusion policy
   *  with overlayTicker / overlayCollection is the consumer's
   *  responsibility — the column stores all overlay slots
   *  independently. */
  overlayPresale: any | null;
  /** Max AI responses the host (or any speaker) has pinned to the
   *  room's pinned bar from inside the Max Co-Pilot drawer. Newest
   *  first. Empty array means nothing pinned. */
  pinnedMaxResponses: PinnedMaxResponse[];
  /** Currently overlaid Max AI response on the video pane — a
   *  floating bubble showing the pinned Q&A thread on top of the
   *  livestream. Same mutual-exclusion rationale as the other
   *  overlay slots: the live-room UI's responsibility to pick a
   *  policy (typically: last overlay action wins). */
  overlayMaxResponse: PinnedMaxResponse | null;
}

/** Empty snapshot — used when the column is null, malformed, or
 *  missing keys. Returned as a fresh object every call so callers
 *  can mutate without poisoning the default. */
export function emptyPinnedState(): PinnedStateSnapshot {
  return {
    pinnedTickers: [],
    pinnedTickerAddresses: [],
    overlayTicker: null,
    tradeToken: null,
    pinnedCollections: [],
    overlayCollection: null,
    pinnedPresales: [],
    overlayPresale: null,
    pinnedMaxResponses: [],
    overlayMaxResponse: null,
  };
}

/** Type guard: does `v` look like a FakePumpFunToken? Checks the
 *  fields the consuming UI actually reads — additional fields are
 *  preserved through but not required. */
function isToken(v: unknown): v is FakePumpFunToken {
  if (!v || typeof v !== "object") return false;
  const o = v as Record<string, unknown>;
  return (
    typeof o.ticker === "string" &&
    typeof o.name === "string" &&
    typeof o.address === "string" &&
    typeof o.priceUsd === "number" &&
    typeof o.change24h === "number" &&
    typeof o.marketCapUsd === "number" &&
    // athUsd is nullable — REAL Sigma launches persist `null` (no
    // ATH indexer yet; consumers hide the readout). Rejecting null
    // here would silently DROP every pinned real token on rehydrate.
    (typeof o.athUsd === "number" || o.athUsd === null)
  );
}

/** Type guard: does `v` look like a MagicEdenCollection?
 *  `image` can legitimately be null per the source-of-truth
 *  interface, so the check is `string | null` (i.e. accept anything
 *  that isn't `undefined` or another object). */
function isCollection(v: unknown): v is MagicEdenCollection {
  if (!v || typeof v !== "object") return false;
  const o = v as Record<string, unknown>;
  return (
    typeof o.symbol === "string" &&
    typeof o.name === "string" &&
    (o.image === null || typeof o.image === "string") &&
    typeof o.floorPriceSol === "number" &&
    typeof o.volumeAllSol === "number" &&
    typeof o.listedCount === "number"
  );
}

/** Loose "is this an object?" guard for the presale slots, which
 *  don't have a card type yet. Catches the obvious garbage cases
 *  (numbers / strings / arrays / null) without locking in a schema —
 *  the consumer is responsible for narrowing further once the real
 *  card shape ships. Tighten this to a real type guard when the UI
 *  arrives. */
function isPlainObject(v: unknown): v is Record<string, unknown> {
  return Boolean(v) && typeof v === "object" && !Array.isArray(v);
}

/** Type guard: does `v` look like a PinnedMaxResponse? Required
 *  fields are id (string), response (string), timestamp (number);
 *  question can be string or null. */
function isPinnedMaxResponse(v: unknown): v is PinnedMaxResponse {
  if (!v || typeof v !== "object") return false;
  const o = v as Record<string, unknown>;
  return (
    typeof o.id === "string" &&
    typeof o.response === "string" &&
    typeof o.timestamp === "number" &&
    (o.question === null || typeof o.question === "string")
  );
}

/** Decode the persisted layout snapshot into the strict client
 *  shape. Always returns a fully-populated object (no partial
 *  shapes), so consumers can `useState(parsePinnedState(raw))`
 *  without further ceremony. */
export function parsePinnedState(raw: unknown): PinnedStateSnapshot {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return emptyPinnedState();
  }
  const o = raw as Record<string, unknown>;

  const pinnedTickers = Array.isArray(o.pinnedTickers)
    ? (o.pinnedTickers.filter(isToken) as FakePumpFunToken[])
    : [];

  const pinnedTickerAddresses = Array.isArray(o.pinnedTickerAddresses)
    ? (o.pinnedTickerAddresses.filter(
        (s) => typeof s === "string"
      ) as string[])
    : [];

  const overlayTicker = isToken(o.overlayTicker) ? o.overlayTicker : null;
  const tradeToken = isToken(o.tradeToken) ? o.tradeToken : null;

  const pinnedCollections = Array.isArray(o.pinnedCollections)
    ? (o.pinnedCollections.filter(isCollection) as MagicEdenCollection[])
    : [];

  const overlayCollection = isCollection(o.overlayCollection)
    ? o.overlayCollection
    : null;

  // Presales — loose object-shape filter only; we don't have a card
  // type yet. Anything that's a plain object survives the filter.
  // The cast back to `any[]` matches the snapshot shape; once the
  // real card type lands, replace `isPlainObject` with a proper
  // type guard and drop the cast.
  const pinnedPresales = Array.isArray(o.pinnedPresales)
    ? (o.pinnedPresales.filter(isPlainObject) as any[])
    : [];

  const overlayPresale = isPlainObject(o.overlayPresale)
    ? (o.overlayPresale as any)
    : null;

  const pinnedMaxResponses = Array.isArray(o.pinnedMaxResponses)
    ? (o.pinnedMaxResponses.filter(isPinnedMaxResponse) as PinnedMaxResponse[])
    : [];

  const overlayMaxResponse = isPinnedMaxResponse(o.overlayMaxResponse)
    ? o.overlayMaxResponse
    : null;

  return {
    pinnedTickers,
    pinnedTickerAddresses,
    overlayTicker,
    tradeToken,
    pinnedCollections,
    overlayCollection,
    pinnedPresales,
    overlayPresale,
    pinnedMaxResponses,
    overlayMaxResponse,
  };
}

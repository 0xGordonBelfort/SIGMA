// PURCHASE — the buy quote behind quick buy, Buy Now and the sweep, and the
// execute call that REFUSES to fill it.
//
// ─────────────────────────────────────────────────────────────────────────────
// READ THIS BEFORE YOU TOUCH `executeBuy`
// ─────────────────────────────────────────────────────────────────────────────
// There is no path in this product that moves an NFT from a seller to a buyer
// for money. Not a broken one — none. Four independent absences, any one of
// which is fatal on its own:
//
//   1. NO LISTING MODEL. Nothing records that an owner offered a piece for
//      sale at a price, so there is no order to fill. Every price that comes
//      out of `listings.ts` is SYNTHESIZED from the item's own identity and
//      stamped `source: "mock"`.
//   2. NO SELLER. A synthesized listing carries `sellerWallet: null` on
//      purpose — inventing a counterparty would put a real person's profile
//      link on a trade they never agreed to. You cannot settle a two-sided
//      trade with one side missing.
//   3. NO MINT↔ITEM LINK. `Mint` has no `itemIndex` and no `generatedItemId`,
//      so we cannot even establish that item #N has been minted, let alone who
//      holds it today (`Mint.ownerWallet` is the mint RECIPIENT and is stale
//      after any transfer). See GAP_ITEM_MINT_LINK.
//   4. NO SETTLEMENT INSTRUCTION. The mint adapters refuse on all three
//      chains (Solana: no creator-drop Bubblegum tree is provisioned; EVM:
//      deploying needs a funded key this process does not hold, and the BUYER
//      signs their own mint in the browser). `Auction` settles at phase-1
//      proof-of-wallet only — the escrow program is phase 2. See
//      GAP_NFT_SETTLEMENT.
//
// So this module quotes, and declines to fill. A cheerful success here would
// charge a real card against a made-up figure for an asset nobody listed, held
// by a wallet we cannot name, over a rail that does not exist. It is the worst
// bug this product could ship, and the refusal below is the code that stops
// it. ⚠️ If you are here to "make the buy button work", the work is in the
// four gaps above, not in this file.
//
// ─────────────────────────────────────────────────────────────────────────────
// WHY QUOTE-THEN-EXECUTE, AND NOT ONE SHOT
// ─────────────────────────────────────────────────────────────────────────────
// Same shape as `/api/mint/quote` and `/api/intents/quote`: the figure the user
// APPROVES is the figure that FIRES. A one-shot buy re-reads the price at fill
// time, which means the number on the button and the number charged are two
// different reads of a moving book — and the user authorises the first while
// paying the second. Here the quote is stored (process memory, bounded, short
// TTL), `executeBuy` echoes the id back, and a price that moved in between is
// a REFUSAL rather than a silent fill.
//
// The store is process memory for the same three reasons `offers.ts` documents
// about its own: it dies on restart, Next's dev HMR resets it on edit, and two
// serverless instances disagree. All three are survivable for a 60-second
// price lock in a way they would not be for an offer book, because the failure
// mode of a lost quote is "quote again", not "lost money".
//
// ─────────────────────────────────────────────────────────────────────────────
// ONE CALL FOR FIFTY ITEMS
// ─────────────────────────────────────────────────────────────────────────────
// `quoteBuy` takes an ARRAY of item indexes and returns one quote per item.
// The sweep's ceiling is fifty, and fifty sequential quote calls would be
// fifty collection reads, fifty listing reads and fifty gas reads for one
// slider drag. Batched: one collection read, one `generatedItem.findMany`,
// one `forItems`, one gas read for the whole set — the chain is a property of
// the collection, not of the item.
//
// ─────────────────────────────────────────────────────────────────────────────
// WHAT IS NULL HERE, AND WHY NULL IS THE ANSWER
// ─────────────────────────────────────────────────────────────────────────────
// `feeUsd`   — THE TOKEN FEE MODEL DOES NOT APPLY TO AN NFT FILL. See the
//              FEES block below. Null, not a borrowed rate.
// `royaltyUsd` — `Collection` has no royalty column (GAP_ROYALTY). Null means
//              UNKNOWN, not zero: a creator may well have a royalty that this
//              schema simply does not record, and a total computed as if it
//              were zero would understate what the buyer owes.
// `gasUsd`   — informational, read from a LIVE source or nulled. Never a
//              constant. See the GAS block below.
// `totalUsd` — the ALL-IN figure, so it exists only when every component of
//              it is known. It is null today on every quote, and the
//              `refusal` string says which component is missing. `priceUsd`
//              is deliberately a separate field so the grid, the modal and
//              the sweep can still render the listing price while the all-in
//              is withheld.

import "server-only";

import { randomBytes } from "node:crypto";

import { prisma } from "@/lib/prisma";
import { gasModeFor, type GasMode } from "@/lib/gas/policy";
import { quoteGasMicroUsd } from "@/lib/gas/usdQuote";
import { toSigmaChain, type MintChain } from "@/lib/mint/chains";

import { listingSource, type Listing, type ListingSource } from "./listings";
import {
  GAP_ITEM_MINT_LINK,
  GAP_LISTINGS,
  GAP_NFT_SETTLEMENT,
  GAP_ROYALTY,
  mergeGaps,
} from "./gaps";
import type { MarketBuyQuote, MarketBuyResult, MarketGap } from "./types";

/* ════════════════════════════════════════════════════════════════════
   POLICY
   ════════════════════════════════════════════════════════════════════ */

/** The sweep's ceiling, and therefore this call's. Fifty is the largest
 *  multi-item action the UI offers (it matches MAX_OFFER_QUANTITY in
 *  offers.ts and the sweep slider's own cap), and it bounds a client-supplied
 *  `in` list — the house rule about capping those applies here with money on
 *  the screen. Indexes past the cap are DROPPED rather than silently folded
 *  into a shorter sweep, so the caller can see it lost rows. */
export const MAX_SWEEP_ITEMS = 50;

/** How long a quote is good for.
 *
 *  60s, and the reasoning is the inverse of `/api/intents/quote`'s 90s. That
 *  window had to outlast a human step — Privy's signing modal, which does not
 *  resolve until the user dismisses it. This one does not: a buy quote covers
 *  read → review → tap, with no wallet modal in between, because nothing is
 *  signed here. Shorter is therefore strictly safer: it is the maximum time a
 *  price the user is looking at may be stale, and the only cost of it
 *  expiring is one more quote call. */
export const QUOTE_TTL_MS = 60_000;

/** Ceiling on the store. A bounded Map, because an unbounded one in a
 *  long-lived process is a leak with a quote-shaped name: every grid hover
 *  that pre-quotes writes an entry, and nothing but this cap deletes the ones
 *  nobody executed. 2,000 is ~40 full fifty-item sweeps in flight at once,
 *  which is far past any real concurrency on one instance. */
const MAX_STORED_QUOTES = 2_000;

/** Tolerance when re-checking the price at execute time. ZERO.
 *
 *  Not a judgement call about slippage — slippage is a property of an AMM
 *  swap, and an NFT fill against a named order has none. The order either
 *  still stands at the price quoted or it does not, and filling one cent above
 *  what the user approved is still charging them something they did not agree
 *  to. A tolerance here would be a licence to drift. */
const PRICE_TOLERANCE_USD = 0;

/* ════════════════════════════════════════════════════════════════════
   REFUSAL CODES
   ════════════════════════════════════════════════════════════════════ */

/** Every way a buy can be declined, as a machine code.
 *
 *  `MarketBuyResult.error` documents six of these inline (NOT_LISTED,
 *  PRICE_MOVED, QUOTE_EXPIRED, INSUFFICIENT_FUNDS, NO_SETTLEMENT_PATH,
 *  UNAUTHORIZED). Four more are added here because collapsing them into the
 *  existing six would hide the distinctions that matter most:
 *
 *   • MOCK_LISTING   is NOT the same failure as NO_SETTLEMENT_PATH. One says
 *     "the rail does not exist"; the other says "the PRICE does not exist".
 *     Reported as NO_SETTLEMENT_PATH, it would look fixed the day settlement
 *     ships — while still being a placeholder figure.
 *   • SELLER_UNKNOWN is the counterparty half of the same problem and clears
 *     on a different piece of work (a Listing row with a seller, vs. a fill
 *     instruction).
 *   • ITEM_NOT_FOUND / COLLECTION_NOT_FOUND are addressing errors, not market
 *     conditions, and a client must not render them as "this item can't be
 *     bought right now".
 *   • LISTINGS_UNAVAILABLE is a READ FAILURE, and it must never be reported
 *     as NOT_LISTED. "We could not reach the book" and "the piece is not for
 *     sale" look identical to a user and are opposite facts; conflating them
 *     is how a transient outage teaches someone their NFT is unlisted. */
export const BUY_REFUSAL_CODES = [
  "COLLECTION_NOT_FOUND",
  "ITEM_NOT_FOUND",
  "LISTINGS_UNAVAILABLE",
  "NOT_LISTED",
  "MOCK_LISTING",
  "SELLER_UNKNOWN",
  "NO_FEE_MODEL",
  "NO_ROYALTY_SOURCE",
  "GAS_UNAVAILABLE",
  "PRICE_MOVED",
  "QUOTE_EXPIRED",
  "UNAUTHORIZED",
  "NO_SETTLEMENT_PATH",
] as const;

export type BuyRefusalCode = (typeof BUY_REFUSAL_CODES)[number];

/** Human prose per code. These strings reach a Buy sheet, so each one names
 *  the ONE missing thing — the same discipline `mint/adapter.ts` applies to
 *  its refusal reasons, for the same reason: "not available" has never helped
 *  anyone decide what to do next. */
const REFUSAL_PROSE: Record<BuyRefusalCode, string> = {
  COLLECTION_NOT_FOUND: "That collection does not exist.",
  ITEM_NOT_FOUND:
    "That item has not been generated for this collection, so there is nothing to price.",
  LISTINGS_UNAVAILABLE:
    "The listing book could not be read, so we do not know whether this is for sale. " +
    "This is a read failure, not a statement that the item is unlisted — try again.",
  NOT_LISTED: "This item is not listed for sale.",
  MOCK_LISTING:
    "This price is a placeholder. Sigma has no Listing model yet, so the figure shown is " +
    "synthesized from the item's own identity rather than read from an order someone placed. " +
    "Buying against it would charge a real card for a made-up number.",
  SELLER_UNKNOWN:
    "There is no seller on this listing. A synthesized listing has no lister, and nothing " +
    "links a mint to the item it minted, so we cannot name who holds this piece — there is " +
    "no counterparty to buy it from.",
  NO_FEE_MODEL:
    "Sigma has not defined a marketplace fee for NFT sales, so the all-in total cannot be " +
    "stated. The launchpad's tiered fee schedule prices token trades and does not apply here.",
  NO_ROYALTY_SOURCE:
    "This collection's creator royalty is not recorded anywhere, so the all-in total cannot " +
    "be stated. It is unknown, not zero.",
  GAS_UNAVAILABLE:
    "The network fee for this purchase could not be priced, so the all-in total cannot be " +
    "stated. The buyer pays it on this chain under the current coverage policy, so it is " +
    "part of what they owe — try again in a moment.",
  PRICE_MOVED:
    "The price changed after you were quoted. Nothing was charged — request a new quote.",
  QUOTE_EXPIRED:
    "That quote is no longer on file. Prices are held for 60 seconds; request a new one.",
  UNAUTHORIZED: "That quote belongs to a different account.",
  NO_SETTLEMENT_PATH:
    "There is no way to settle an NFT purchase yet. The mint adapters refuse on all three " +
    "chains, there is no marketplace fill instruction, and auctions settle at proof-of-wallet " +
    "only. Nothing was charged.",
};

/** The `refusal` field on a quote is PROSE (see MarketBuyQuote), but a client
 *  needs to branch — a placeholder price disables the button differently from
 *  an unlisted item. So the prose is prefixed with its code in a stable
 *  `CODE: sentence` shape and this reads it back. Keeping one string rather
 *  than adding a field means `types.ts` — the shared wire contract, owned by
 *  no single surface — does not have to grow a column for it. */
export function refusalCodeOf(refusal: string | null): BuyRefusalCode | null {
  if (!refusal) return null;
  const code = refusal.split(":", 1)[0]?.trim();
  return (BUY_REFUSAL_CODES as readonly string[]).includes(code ?? "")
    ? (code as BuyRefusalCode)
    : null;
}

function refusalText(code: BuyRefusalCode): string {
  return `${code}: ${REFUSAL_PROSE[code]}`;
}

/* ════════════════════════════════════════════════════════════════════
   FEES — WHY THE PLATFORM FEE IS NULL AND NOT A BORROWED RATE
   ════════════════════════════════════════════════════════════════════

   `src/lib/launchpad/fees.ts` calls itself "the ONE canonical definition of
   every trading fee Sigma charges", and it is — for TOKENS. Every tier in it
   is keyed on a token's lifecycle: `bonding` / `bonding_evm` (the curve),
   `dex_standard` / `dex_large` / `dex_evm` (post-graduation, banded by market
   cap at the cliff), `cross_chain` (a token bought on another chain) and
   `nonplatform_solana` / `nonplatform_evm` (a token that did not launch with
   us). `resolveFeeStage` takes a TOKEN row. There is no NFT tier and no
   marketplace stage.

   CLAUDE.md is right that the fee model is tiered on whether something
   launched with us — and `nonplatform_*` is exactly that tiering, FOR TOKENS.
   Reaching for its 0.70% / 0.50% here would be taking a rate designed to
   price routing a third-party token swap and asserting it as Sigma's NFT
   marketplace take. Two concrete tells that it does not transfer:

     • every tier's split has an `lp` leg, and an NFT fill has no pool to
       reward — there is no liquidity position on either side of it;
     • no tier has a ROYALTY leg, and a royalty is a term of every NFT fill
       (GAP_ROYALTY), so the four recipients do not even describe the parties.

   So `feeUsd` is null and the quote says NO_FEE_MODEL. When the marketplace
   rate is decided it belongs in `fees.ts` as a real tier — that file declares
   itself the single source of truth, and a rate invented here would be the
   exact kind of hard-coded percentage its header forbids.

   ⚠️ DO NOT "temporarily" put a number here to make the total render. A total
   that is 0.70% wrong is worse than no total: an em dash is read as missing, a
   wrong figure is read as authorised. */

/** Deliberately returns null. Kept as a named function rather than an inline
 *  `null` so the swap is one mechanical edit when the tier lands, and so a
 *  grep for the NFT fee finds the reasoning above instead of nothing. */
function nftPlatformFeeUsd(_priceUsd: number): number | null {
  return null;
}

/* ════════════════════════════════════════════════════════════════════
   GAS — NEVER A CONSTANT, NEVER A POLICY BAKED IN HERE
   ════════════════════════════════════════════════════════════════════

   CLAUDE.md is explicit: gas coverage is MARGIN-DRIVEN. We absorb it at some
   times and not at others, and that "is a business decision, not a protocol
   one — never hardcode gas policy into a contract." The same applies a layer
   up: a constant in this file is a repriced-never figure for exactly the
   reason an immutable constructor argument is.

   So two live reads, no constants of our own:

     `gasModeFor(chain)`     — the CURRENT coverage decision, read from
                               configuration (env-gated per chain). "sponsored"
                               means the platform absorbs it; "user-pays" means
                               the buyer does.
     `quoteGasMicroUsd(...)` — the CURRENT price of that gas, through the same
                               oracle `/api/mint/quote` uses, so two surfaces
                               quoting the same action cannot disagree.

   WHEN IT IS NULL, AND WHY THAT IS NOT LAZINESS:

     • sponsored → null. The field is documented as "the gas slice folded
       invisibly into the figure above", and when the platform absorbs it there
       is no slice in the buyer's figure to report. Null (an em dash), not
       0.00: a zero on a money line reads as a priced component that happened
       to be free, which is a claim about coverage we would be making on the
       platform's behalf for every future render of a cached quote.
     • EVM, user-pays → null. An EVM estimate needs a gas price in wei, which
       only the client can read from the chain, and `quoteBuy`'s input does not
       carry one. `quoteGasMicroUsd` fails NO_ESTIMATE rather than guessing a
       price, and so do we. Plug-in point: thread `gasPriceWei` through when
       the buy sheet reads it, the way `/api/mint/quote` already does.
     • any oracle failure → null, never cached, never substituted.

   It is INFORMATIONAL either way. Nothing downstream may treat it as the
   platform's standing policy. */

interface GasRead {
  mode: GasMode;
  /** Whole USD, or null. See the block above for every reason it is null. */
  usd: number | null;
}

async function readGas(chain: MintChain | null): Promise<GasRead> {
  // No chain means a DB-only collection: nothing to sign, so no gas leg at
  // all. Answered explicitly rather than defaulting to a chain, the same way
  // /api/mint/quote answers NO_CHAIN instead of picking one.
  if (!chain) return { mode: "user-pays", usd: null };

  const mode = gasModeFor(toSigmaChain(chain));
  if (mode === "sponsored") return { mode, usd: null };

  // "transfer" selects ERC721_TRANSFER_GAS_LIMIT on EVM and the base-fee path
  // on Solana. A marketplace fill moves an existing token; it is not a mint,
  // and quoting it at the mint limit would overstate it by ~2x.
  const quote = await quoteGasMicroUsd({
    chain,
    action: "transfer",
    // No ATA on a buy: the buyer is receiving an NFT, and whether their token
    // account exists is unknowable from here. Left false so the figure is not
    // inflated by rent that may not be charged — this is informational, and
    // the mint path (which DOES assume it) is the one that must not under-quote.
    createsAta: false,
    signatures: 1,
  }).catch(() => null);

  if (!quote || !quote.ok) return { mode, usd: null };
  return { mode, usd: Number(quote.gasMicroUsd) / 1_000_000 };
}

/* ════════════════════════════════════════════════════════════════════
   THE QUOTE STORE
   ════════════════════════════════════════════════════════════════════ */

export interface StoredQuote {
  quoteId: string;
  collectionId: string;
  itemIndex: number;
  /** Bound to the account that asked. A quote is a price held FOR SOMEONE. */
  viewerId: string;
  /** The exact figure the user was shown, to compare against at execute. */
  priceUsd: number | null;
  totalUsd: number | null;
  /** Whether the price came from a synthesized book. Carried on the stored
   *  record rather than re-derived, so the guard cannot be defeated by the
   *  listing source changing between the two calls. */
  mocked: boolean;
  sellerWallet: string | null;
  /** The quote-time refusal, if any. Execute re-reports it rather than
   *  inventing a different reason for the same condition. */
  refusalCode: BuyRefusalCode | null;
  createdAt: number;
  expiresAt: number;
  /** Diagnostics: how many times a fill was attempted against this quote. */
  attempts: number;
}

/** Module-level, and therefore per-process. See the header's note on why a
 *  60-second price lock survives that where an offer book would not. */
const quotes = new Map<string, StoredQuote>();

/** Monotonic counter, for the same reason `offers.ts` keeps one: two quotes
 *  minted in the same millisecond must not collide. The random suffix is the
 *  security half — a quote id is a capability (it names a price someone may
 *  act on), so it must not be guessable from a neighbouring one. The
 *  `viewerId` binding in `executeBuy` is the belt to this braces. */
let seq = 0;

function nextQuoteId(): string {
  seq += 1;
  return `bq-${seq.toString(36)}-${randomBytes(12).toString("hex")}`;
}

/** Drop expired entries, then the oldest, until the store is under its cap.
 *
 *  Run on INSERT rather than on a timer: there is no cron for a Map, and a
 *  `setInterval` in a serverless process is a handle that outlives the request
 *  that created it. Expiry-first ordering matters — evicting a live quote
 *  while a dead one sits in the Map would turn a cap into a correctness bug
 *  (the user's held price vanishes and someone else's stale one survives). */
function sweepStore(): void {
  const now = Date.now();
  for (const [id, q] of quotes) {
    if (q.expiresAt <= now) quotes.delete(id);
  }
  if (quotes.size <= MAX_STORED_QUOTES) return;
  const byAge = [...quotes.values()].sort((a, b) => a.createdAt - b.createdAt);
  for (const q of byAge) {
    if (quotes.size <= MAX_STORED_QUOTES) break;
    quotes.delete(q.quoteId);
  }
}

/* ════════════════════════════════════════════════════════════════════
   QUOTE
   ════════════════════════════════════════════════════════════════════ */

export interface QuoteBuyInput {
  /** Collection id OR slug — the page addresses by slug, the modal by id. */
  collectionKey: string;
  /** Up to MAX_SWEEP_ITEMS 0-based item indexes. */
  itemIndexes: number[];
  /** The signed-in user, or null. Quoting is a browse action and does not
   *  require auth — but an ANONYMOUS quote is not stored, because there is no
   *  account to bind it to and an unbound quote id is a price anyone holding
   *  the string could execute. A signed-out caller gets the figures and a
   *  quote id that will be refused at execute, which is the correct shape:
   *  the sheet can render, the button cannot fire. */
  viewerId: string | null;
}

/** One normalised, de-duplicated, capped list of indexes.
 *
 *  A client-supplied `in` list is capped per the house rule, and the inputs
 *  are integers because `index` is an Int column — a fractional or negative
 *  index is an addressing bug, and passing it to Prisma to find out is how a
 *  grid hover becomes a 500. */
function normaliseIndexes(raw: number[]): number[] {
  const seen = new Set<number>();
  const out: number[] = [];
  for (const n of raw) {
    if (!Number.isInteger(n) || n < 0) continue;
    if (seen.has(n)) continue;
    seen.add(n);
    out.push(n);
    if (out.length >= MAX_SWEEP_ITEMS) break;
  }
  return out;
}

/** The gaps every buy quote carries, whatever its outcome.
 *
 *  ⚠️ GAP_NFT_SETTLEMENT is doing double duty here: its `needs` names both the
 *  fill instruction AND "the fee split that Big Red's creator-fee routing
 *  already assumes", which is the closest existing home for the missing NFT
 *  fee tier. A dedicated GAP_NFT_FEE_MODEL belongs in `gaps.ts` — it clears on
 *  different work (a rate decision in `fees.ts`, not a program deployment) and
 *  should not look fixed when settlement ships. */
function buyGaps(listings: ListingSource): MarketGap[] {
  return mergeGaps(listings.gaps, [
    // Mocked exactly when the quote was priced off the synthesized book (a
    // viewer with the demo switch on); the empty book is not a sample.
    GAP_LISTINGS(listings.source === "mock"),
    GAP_NFT_SETTLEMENT(),
    GAP_ROYALTY(),
    GAP_ITEM_MINT_LINK(),
  ]);
}

/** A fully-formed quote for one item. `refusalCode` null means every
 *  component was known and `totalUsd` is real. */
function buildQuote(args: {
  collectionId: string;
  itemIndex: number;
  itemId: string;
  listing: Listing | undefined;
  gas: GasRead;
  listings: ListingSource;
  refusalOverride: BuyRefusalCode | null;
  now: number;
}): { quote: MarketBuyQuote; stored: Omit<StoredQuote, "viewerId" | "attempts"> } {
  const { collectionId, itemIndex, itemId, listing, gas, listings, now } = args;
  const quoteId = nextQuoteId();
  const expiresAt = now + QUOTE_TTL_MS;

  const priceUsd = listing?.priceUsd ?? null;
  const mocked = listings.source === "mock";

  // ── THE ALL-IN TOTAL, AND THE ONE RULE THAT GOVERNS IT ──
  // `totalUsd` is "what the buyer pays, all-in". It is therefore the sum of
  // EVERY component, and it exists only when every component is known. The
  // house rule — an unknown figure is null, never 0 — is not satisfied by
  // treating an unknown fee as zero and summing anyway: that fabricates the
  // most dangerous kind of number, one that looks authoritative and is low.
  // /api/mint/quote makes the same call ("if gas cannot be priced there is no
  // total") and for the same stated reason.
  //
  // Components, in the order they block:
  const fee = priceUsd == null ? null : nftPlatformFeeUsd(priceUsd);
  // Royalty is UNKNOWN, not absent. No royalty column exists, and a creator
  // may well be owed one — see GAP_ROYALTY.
  const royalty: number | null = null;
  // Gas folds in only when the buyer is the one paying it. When sponsored
  // there is no slice in their figure, which is a KNOWN zero contribution to
  // the total even though the field itself reports null (see the GAS block).
  const gasContribution = gas.mode === "sponsored" ? 0 : gas.usd;

  let refusalCode: BuyRefusalCode | null = args.refusalOverride;
  if (!refusalCode) {
    if (!listing) refusalCode = "NOT_LISTED";
    else if (mocked) refusalCode = "MOCK_LISTING";
    else if (!listing.sellerWallet && !listing.sellerUserId) {
      refusalCode = "SELLER_UNKNOWN";
    } else if (fee == null) refusalCode = "NO_FEE_MODEL";
    else if (royalty == null) refusalCode = "NO_ROYALTY_SOURCE";
    // Gas, when the BUYER is the one paying it, is part of what they owe — so
    // an unpriceable gas leg blocks the all-in total exactly as the mint quote
    // route's does ("if gas cannot be priced there is no total"). Its own code,
    // not NO_SETTLEMENT_PATH: this one is transient and clears on a retry,
    // while that one needs a program deployed.
    else if (gasContribution == null) refusalCode = "GAS_UNAVAILABLE";
  }

  const totalUsd =
    priceUsd != null && fee != null && royalty != null && gasContribution != null
      ? Math.round((priceUsd + fee + royalty + gasContribution) * 100) / 100
      : null;

  const quote: MarketBuyQuote = {
    itemId,
    collectionId,
    itemIndex,
    totalUsd,
    priceUsd,
    feeUsd: fee,
    royaltyUsd: royalty,
    gasUsd: gas.usd,
    settlement: {
      // ⚠️ THE ONLY PLACE IN THE MARKETPLACE THAT NAMES THE UNDERLYING.
      // Sigma's front end is denominated in USD and that display is a
      // deliberate fiction: the real asset is USDC on Solana, and whatever the
      // user holds is swapped and bridged in the background before the
      // instruction fires. This block exists so the CURRENCY TOGGLE can reveal
      // it when the viewer flips it themselves — and for nothing else. It must
      // never render as a settlement-asset PICKER. An earlier pass put
      // "wSOL / WETH" on the offer forms and leaked the settlement leg into
      // the one surface whose job is to hide it.
      asset: "USDC",
      chain: "Solana",
      // Structurally true, not a guess about this viewer's balances. The
      // funding leg is a USD-denominated ledger position; the settlement leg
      // is USDC on Solana; the platform runs the swap. It would be false only
      // for a buyer already holding USDC on Solana, and the LEDGER is the
      // authority on that, not this module. Plug-in point: resolve the
      // viewer's USDC-on-Solana available balance and set this false when it
      // covers `totalUsd`.
      swapRequired: true,
    },
    quoteId,
    expiresIso: new Date(expiresAt).toISOString(),
    refusal: refusalCode ? refusalText(refusalCode) : null,
    source: listings.source,
    gaps: buyGaps(listings),
  };

  return {
    quote,
    stored: {
      quoteId,
      collectionId,
      itemIndex,
      priceUsd,
      totalUsd,
      mocked,
      sellerWallet: listing?.sellerWallet ?? null,
      refusalCode,
      createdAt: now,
      expiresAt,
    },
  };
}

/**
 * Price one or many items for purchase.
 *
 * Returns null ONLY when the collection cannot be resolved — the same
 * null-for-unknown convention `getMarketCollection` and `getMarketItems` use,
 * so a route maps it to a 404 without inspecting anything.
 *
 * ⚠️ DEGRADE, NEVER 500, AND NEVER MISREPORT A READ FAILURE AS A FACT. Every
 * read here is caught. A failed LISTING read is the sharp case: returning "no
 * listing" for it would tell the user their item is not for sale when the
 * truth is that we could not look. So that path refuses the whole batch with
 * LISTINGS_UNAVAILABLE and the quotes are NOT STORED — an unstored quote
 * cannot be executed, which is the fail-closed outcome.
 *
 * `demo` is the viewer's demo switch (the route's getDemoMode(), REQUIRED). On,
 * the quote prices off the synthesized book and refuses MOCK_LISTING exactly as
 * before; off, nothing is listed, so a quote that reaches the listing check
 * refuses NOT_LISTED. Either way every refusal below stands — the switch only
 * decides what the quote finds, never whether anything fills.
 */
export async function quoteBuy(input: {
  collectionKey: string;
  itemIndexes: number[];
  viewerId: string | null;
  demo: boolean;
}): Promise<MarketBuyQuote[] | null> {
  const indexes = normaliseIndexes(input.itemIndexes);

  const col = await prisma.collection
    .findFirst({
      where: {
        OR: [{ id: input.collectionKey }, { slug: input.collectionKey.toLowerCase() }],
      },
      select: { id: true, slug: true, chain: true, supply: true },
    })
    .catch(() => null);
  // A DB outage is indistinguishable from a missing row through this
  // signature, and that is a deliberate trade: both answers are "no quote",
  // nothing is fabricated and nothing is cached. The route should still rate-
  // limit and log, because a 404 storm and an outage look the same from here.
  if (!col) return null;
  if (indexes.length === 0) return [];

  const listings = listingSource(async () => col.supply, input.demo);

  // Three batched reads, in parallel. None of them is per-item: the chain is
  // a property of the collection, so one gas read covers all fifty.
  const [rows, book, gas] = await Promise.all([
    prisma.generatedItem
      .findMany({
        where: { collectionId: col.id, index: { in: indexes } },
        select: { id: true, index: true },
      })
      .catch(() => null),
    listings.forItems(col.id, indexes).catch(() => null),
    readGas((col.chain as MintChain | null) ?? null),
  ]);

  const idByIndex = new Map((rows ?? []).map((r) => [r.index, r.id]));
  const now = Date.now();

  // A read failure on either batch becomes a refusal for the whole set, and
  // the codes are distinct because the fixes are: one is "the book is
  // unreachable", the other is "we could not confirm the items exist".
  const batchRefusal: BuyRefusalCode | null =
    book === null ? "LISTINGS_UNAVAILABLE" : rows === null ? "ITEM_NOT_FOUND" : null;

  const out: MarketBuyQuote[] = [];
  const toStore: Omit<StoredQuote, "viewerId" | "attempts">[] = [];

  for (const index of indexes) {
    // An index the generator never produced is an addressing error, not a
    // market condition — reported as ITEM_NOT_FOUND so a client does not tell
    // the user a real item is unbuyable.
    const refusalOverride: BuyRefusalCode | null =
      batchRefusal ?? (idByIndex.has(index) ? null : "ITEM_NOT_FOUND");

    const built = buildQuote({
      collectionId: col.id,
      itemIndex: index,
      // Matches items.ts: GeneratedItem.id when one exists, else the
      // `<collectionId>:<index>` composite, so one item is the same object id
      // in the grid, the modal and this quote.
      itemId: idByIndex.get(index) ?? `${col.id}:${index}`,
      listing: book?.get(index),
      gas,
      listings,
      refusalOverride,
      now,
    });
    out.push(built.quote);
    // Store only what could be executed against. Anonymous callers get no
    // stored record (no account to bind the price to), and a read failure
    // stores nothing at all.
    if (input.viewerId && batchRefusal === null) toStore.push(built.stored);
  }

  if (toStore.length) {
    sweepStore();
    for (const s of toStore) {
      quotes.set(s.quoteId, { ...s, viewerId: input.viewerId as string, attempts: 0 });
    }
  }

  return out;
}

/* ════════════════════════════════════════════════════════════════════
   EXECUTE — THE REFUSAL
   ════════════════════════════════════════════════════════════════════ */

/**
 * Attempt a purchase. ALWAYS FAILS TODAY, by design.
 *
 * ⚠️ THIS IS THE MOST IMPORTANT FUNCTION IN THE MARKETPLACE, and its value is
 * entirely in what it declines to do. Read the file header before changing the
 * shape of any refusal below.
 *
 * ORDER OF THE GUARDS, AND WHY IT IS NOT "CHEAPEST FIRST":
 *
 *   NO_SETTLEMENT_PATH is unconditional today — every call ends there. It
 *   would be tempting to check it first and return immediately, but then every
 *   guard above it is unreachable code that has never once run, and the day
 *   settlement ships, the authorization and price checks go live untested on a
 *   path that moves money. So the identity, expiry and price guards run FIRST
 *   and the existential refusals run LAST. That ordering is safe precisely
 *   because NO GUARD HERE HAS A SIDE EFFECT: nothing is debited, nothing is
 *   locked, nothing is written. If a step is ever added that does move money or
 *   take a lock, it must go AFTER the existential refusals, not before.
 */
export async function executeBuy(input: {
  quoteId: string;
  viewerId: string;
}): Promise<MarketBuyResult> {
  const fail = (code: BuyRefusalCode): MarketBuyResult => ({
    ok: false,
    txHash: null,
    error: code,
    message: REFUSAL_PROSE[code],
  });

  const stored = quotes.get(input.quoteId);

  // ── 1. The quote must exist ────────────────────────────────────────────
  // A missing id and an expired one are reported IDENTICALLY, on purpose.
  // Distinguishing them would make this endpoint an oracle for which quote
  // ids exist, and "no longer on file" is true of both. Dropped from the store
  // on the way out so a dead entry cannot linger to the next sweep.
  if (!stored) return fail("QUOTE_EXPIRED");

  // ── 2. The quote belongs to the caller ─────────────────────────────────
  // Checked BEFORE expiry so an attacker probing ids learns nothing about
  // their freshness, and before anything else touches the record.
  if (!input.viewerId || stored.viewerId !== input.viewerId) {
    return fail("UNAUTHORIZED");
  }

  stored.attempts += 1;

  if (stored.expiresAt <= Date.now()) {
    quotes.delete(stored.quoteId);
    return fail("QUOTE_EXPIRED");
  }

  // ── 3. Whatever the quote already refused, it still refuses ────────────
  // Re-reported rather than re-derived: the user approved a figure that came
  // with a reason attached, and answering with a different reason for the same
  // unchanged condition reads as a flaky backend.
  if (stored.refusalCode) return fail(stored.refusalCode);

  // ── 4. THE FIGURE APPROVED IS THE FIGURE THAT FIRES ────────────────────
  // Re-read the book and compare, with ZERO tolerance. This is the whole point
  // of quote-then-execute: a price that moved between the two calls is a
  // refusal, never a silent fill at the new number.
  const col = await prisma.collection
    .findUnique({ where: { id: stored.collectionId }, select: { supply: true } })
    .catch(() => null);
  if (!col) return fail("COLLECTION_NOT_FOUND");

  // Re-read the SAME book the quote was priced against, read off the stored
  // record and never off the live demo switch (the money verb does not consult
  // it): a quote priced off the synthesized book re-reads it, so the compare
  // below and the MOCK_LISTING guard fire exactly as they always have; any
  // other quote re-reads the real book, which has nothing listed today.
  const listings = listingSource(async () => col.supply, stored.mocked);
  const book = await listings
    .forItems(stored.collectionId, [stored.itemIndex])
    .catch(() => null);
  // Could not re-read — so we cannot confirm the price still stands. Refused
  // as a read failure, NOT as NOT_LISTED: filling on an unverifiable price is
  // the failure this whole function exists to prevent.
  if (!book) return fail("LISTINGS_UNAVAILABLE");

  const live = book.get(stored.itemIndex);
  if (!live) return fail("NOT_LISTED");
  if (
    stored.priceUsd == null ||
    Math.abs(live.priceUsd - stored.priceUsd) > PRICE_TOLERANCE_USD
  ) {
    return fail("PRICE_MOVED");
  }

  // ── 5. A PLACEHOLDER PRICE MAY NEVER REACH A CARD ──────────────────────
  // THE GUARD. `listings.ts` has no Listing model behind it, so this figure
  // was synthesized from the item's own identity — deterministic, plausible,
  // and completely invented. This check is the only thing standing between a
  // placeholder and a charged card, and it is read off the STORED record so it
  // cannot be defeated by the source changing between quote and execute.
  if (stored.mocked || listings.source === "mock") return fail("MOCK_LISTING");

  // ── 6. A trade needs two sides ─────────────────────────────────────────
  // A synthesized listing carries no lister, and nothing links a mint to the
  // item it minted, so the holder of this piece is not knowable. There is no
  // counterparty to pay.
  if (!stored.sellerWallet) return fail("SELLER_UNKNOWN");

  // ── 7. AND THERE IS STILL NO RAIL ──────────────────────────────────────
  // Even with a real listing, a real seller and a verified price, nothing can
  // move the asset. The mint adapters refuse on all three chains (no
  // creator-drop Bubblegum tree on Solana; EVM deploys need a funded key this
  // process does not hold, and on EVM the buyer signs their own mint in the
  // browser), there is no marketplace fill instruction on either chain, and
  // Auction settles at phase-1 proof-of-wallet only — its escrow program is
  // phase 2. See GAP_NFT_SETTLEMENT for exactly what has to be built.
  //
  // ⚠️ This is the last line of this function and it must stay a refusal until
  // that instruction exists and has been exercised end to end on devnet.
  // Returning ok:true from here without it would report a purchase that never
  // happened — against money that did move.
  return fail("NO_SETTLEMENT_PATH");
}

/* ════════════════════════════════════════════════════════════════════
   INSPECTION / TEST HELPERS
   ════════════════════════════════════════════════════════════════════ */

/** Read a stored quote without executing it. For the blockers report and for
 *  tests — never a request path that charges anything. */
export function peekQuote(quoteId: string): Readonly<StoredQuote> | null {
  return quotes.get(quoteId) ?? null;
}

/** Store size, for diagnostics. */
export function quoteStoreSize(): number {
  return quotes.size;
}

/** Test/dev helper — drop every held quote. Never called from a request path.
 *  Mirrors `__resetOfferBooks` in offers.ts. */
export function __resetQuoteStore(): void {
  quotes.clear();
  seq = 0;
}

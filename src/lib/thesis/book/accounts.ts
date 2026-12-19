// The thesis book on Solana: the prediction-escrow PDAs a placement names, and
// the position accounts place_order takes beyond its fixed ones.
//
// The IDL fixes place_order's own accounts (config, market, book, vault, the
// taker's position, owner, payer, owner_token, the token and system programs,
// the feed's registry entry). Beyond them, the program books each fill on its
// maker's ThesisPosition at once (R5) and gives an evicted order back to its
// owner's (R6), so it takes those positions as remaining accounts. thesis.rs's
// `book_parties` finds each by the owner the account records: in any order,
// skipping extras and an address named twice, one account per owner however
// many of its orders fill. The taker's own position is the fixed `position`
// account and is never taken from the list; an order the taker evicts from
// itself is booked there. If a fill, or another key's eviction, lands on no
// position, the instruction fails with MakerAccountMismatch: the book moved
// after the app read it, and the app quotes again.
//
// So the list is read from the placement's RESULT, as book_parties reads it:
// each fill's maker once, in fill order, then the evicted order's owner unless
// it is the taker or is already named (`partiesOf`, quote.ts). Built from the
// result, it is right whenever it is built, before or after anything else
// runs on the book. `quotePlaceOrder` previews and names the accounts in one
// step, on copies; `remainingAccountsFor` names them for a result in hand.
//
// The program address is the app's IDL copy's (src/lib/escrow/
// prediction_escrow.json); a caller on another deployment passes its own.
// scripts/verify-thesis-book.ts (§H) checks the four seed prefixes here
// against thesis.rs's constants, each PDA against the IDL's seeds for
// place_order's accounts and under another program id, and the list against
// a model of book_parties. Pure: no RPC; the only dependency is
// @solana/web3.js, for PublicKey and the PDA search.

import { PublicKey, type AccountMeta } from "@solana/web3.js";
import idl from "../../escrow/prediction_escrow.json";
import { partiesOf, quote, type Quote, type QuoteRequest } from "./quote";
import { assertU64, type Key, type Placed } from "./types";

/** The prediction-escrow program, at the address the app's IDL copy names. */
export const THESIS_PROGRAM_ID: PublicKey = new PublicKey(idl.address);

/** thesis.rs's seed prefixes. */
export const THESIS_MARKET_SEED = "thesis_market";
export const THESIS_BOOK_SEED = "thesis_book";
export const THESIS_POSITION_SEED = "thesis_position";
export const THESIS_FEED_SEED = "thesis_feed";

/** A Pyth feed id, the feed registry's key: 32 bytes. */
export const FEED_ID_BYTES = 32;

const utf8 = (s: string): Uint8Array => new TextEncoder().encode(s);

/** An owner that cannot name a position account: empty (a book slot or a
 *  result with no owner), or not a base58 address of 32 bytes. Thrown in
 *  place of @solana/web3.js's plain Error. */
export class ThesisAccountError extends RangeError {
  readonly code: "EmptyOwner" | "BadOwner";
  readonly owner: string;

  constructor(code: "EmptyOwner" | "BadOwner", owner: string) {
    super(code === "EmptyOwner" ? "an empty owner names no position account" : `owner ${JSON.stringify(owner)} is not a base58 address`);
    this.name = "ThesisAccountError";
    this.code = code;
    this.owner = owner;
  }
}

/** A book key as the address it is on chain, or a ThesisAccountError. */
export function ownerAddress(owner: Key): PublicKey {
  if (typeof owner !== "string" || owner === "") throw new ThesisAccountError("EmptyOwner", String(owner));
  try {
    return new PublicKey(owner);
  } catch {
    throw new ThesisAccountError("BadOwner", owner);
  }
}

/** A u64 seed as thesis.rs writes it (`to_le_bytes`): 8 bytes, little-endian. */
export function u64Le(n: bigint): Uint8Array {
  assertU64(n, "u64 seed");
  const out = new Uint8Array(8);
  new DataView(out.buffer).setBigUint64(0, n, true);
  return out;
}

/** ["thesis_market", id as a u64, little-endian]: the market numbered `id`
 *  (the config's market_count when it was created). */
export function thesisMarketPda(id: bigint, programId: PublicKey = THESIS_PROGRAM_ID): [PublicKey, number] {
  return PublicKey.findProgramAddressSync([utf8(THESIS_MARKET_SEED), u64Le(id)], programId);
}

/** ["thesis_book", market]: the market's order book account. */
export function thesisBookPda(market: PublicKey, programId: PublicKey = THESIS_PROGRAM_ID): [PublicKey, number] {
  return PublicKey.findProgramAddressSync([utf8(THESIS_BOOK_SEED), market.toBytes()], programId);
}

/** ["thesis_position", market, owner]: a key's position in one market. */
export function thesisPositionPda(market: PublicKey, owner: PublicKey, programId: PublicKey = THESIS_PROGRAM_ID): [PublicKey, number] {
  return PublicKey.findProgramAddressSync([utf8(THESIS_POSITION_SEED), market.toBytes(), owner.toBytes()], programId);
}

/** ["thesis_feed", feed id]: the feed registry's entry for one Pyth feed,
 *  whose switch is the feed halt. */
export function thesisFeedPda(feedId: Uint8Array, programId: PublicKey = THESIS_PROGRAM_ID): [PublicKey, number] {
  if (!(feedId instanceof Uint8Array) || feedId.length !== FEED_ID_BYTES) {
    throw new RangeError(`feed id: ${feedId instanceof Uint8Array ? feedId.length : typeof feedId} bytes, not ${FEED_ID_BYTES}`);
  }
  return PublicKey.findProgramAddressSync([utf8(THESIS_FEED_SEED), feedId], programId);
}

/**
 * place_order's remaining accounts for a placement's result: the position of
 * each fill's maker once, in fill order, then the evicted order's owner's
 * unless that is the taker or is already listed. Each is writable, as
 * book_parties requires, and signs nothing. `taker` is the placing key; every
 * key is a base58 address (ThesisAccountError otherwise).
 *
 * Its length follows the market's fill_cap: one position for each maker
 * filled and one for an evicted owner, so up to 33 at fill_cap's compiled
 * most of 32. Added to place_order's own accounts, that many keys overrun
 * the 1,232 bytes a legacy transaction may hold. So when a market's
 * fill_cap is over 8 (the config's default), the app sends place_order in a
 * versioned (v0) transaction that reads these positions from an address
 * lookup table.
 */
export function remainingAccountsFor(market: PublicKey, placed: Placed, taker: Key, programId: PublicKey = THESIS_PROGRAM_ID): AccountMeta[] {
  ownerAddress(taker);
  return partiesOf(placed, taker).map((owner) => ({
    pubkey: thesisPositionPda(market, ownerAddress(owner), programId)[0],
    isSigner: false,
    isWritable: true,
  }));
}

export interface PlaceOrderQuote extends Quote {
  /** place_order's remaining accounts for this very placement. */
  remainingAccounts: AccountMeta[];
}

/** Preview a placement on copies (`quote`) and name its remaining accounts
 *  from that same result: `market` is the ThesisMarket account's address. */
export function quotePlaceOrder(market: PublicKey, req: QuoteRequest, programId: PublicKey = THESIS_PROGRAM_ID): PlaceOrderQuote {
  const q = quote(req);
  return { ...q, remainingAccounts: remainingAccountsFor(market, q.placed, req.taker, programId) };
}

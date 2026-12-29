// Spot orders: the words the permission is written in. Pure.
//
// ── WHAT THE PERMISSION IS ──
// For an order to fill by itself, Sigma's trading key must be allowed to sign
// with its owner's wallet while they are away. What it may sign is a LIST kept
// at Privy, beside the wallet's key: this coin, this side, so much of it, until
// this date. The list belongs to the OWNER. Only their own browser can write
// it, and whatever is not on it is refused where the key is, whoever asks.
//
// One list to a wallet and network, always written whole, so that it holds what
// the owner's live orders need and nothing else.
//
// ── WHO WRITES WHAT ──
// The server works out what each order needs (`Grant`, grants.ts): figures and
// addresses, never a rule. The browser turns those into rules with rules.ts and
// signs them, and the server, which has the same file, sends on the very same
// ones. So what the two of them put on a list has the shapes of rules.ts, and it is
// for the figures that the server has worked out.

import type { OrderSide } from "../types";
import type { TrimmedIdl } from "./idl";

/** The version of rules.ts, which goes up with every change of what a rule says
 *  (rules.check.ts holds the two together). In the name of every rule, and written
 *  beside what was given: a list made by other rules than these is asked for again
 *  before anything is traded on it. (Kept here, so that a page can say which it has
 *  without loading them.) */
export const RULES_VERSION = 1;

export type PermitChain = "solana" | "robinhood";

/** Which wallet on which network. */
export interface PermitWallet {
  chain: PermitChain;
  /** The Solana cluster, or the Robinhood network's id as text. */
  network: string;
  /** As it is kept: base58, or an EVM address in lower case. */
  address: string;
}

/** What ONE order needs on ONE side. */
export interface Grant {
  /** The order it is for. A limit buy that carries a take profit or a stop has
   *  two: what it may buy, and the sale of what it bought. */
  order: string;
  token: string;
  side: OrderSide;
  /** In base units, as text. A buy: the most of the chain's coin it may spend.
   *  A sell: the most tokens it may sell, or null where nobody can say yet
   *  (what a buy will bring in, a share of whatever is held then). */
  most: string | null;
  /** A buy: the fewest tokens it may take for that. Null on a sell, whose price
   *  is in dollars and cannot be written in the chain's coin. */
  least: string | null;
  /** Until when, in seconds since 1970. */
  until: number;
  /** May it trade on the launch market? (Not once the coin has left it.) */
  curve: boolean;
  /** ... and in the coin's pool. Solana: `"dex"`, the one program that holds
   *  every pool. Robinhood: the pool's own address, or null while it has none. */
  pool: string | null;
  /** Solana: the token program of this coin, which its owner's account for it
   *  is worked out with. Null on Robinhood. */
  program: string | null;
}

/** Sigma's own launch market and pools on one network. The only places a rule
 *  may name, and each side reads them from its own build. */
export interface PermitPlaces {
  /** Solana: the launch program. Robinhood: the launch contract. */
  curve: string;
  /** Solana: the pool program. Null on Robinhood, where a pool is each coin's own. */
  dex: string | null;
}

type Compare = "eq" | "in" | "lt" | "lte" | "gte";

/** What a rule asks of a transaction, as Privy spell it. */
export type PermitCondition =
  | { field_source: "solana_program_instruction"; field: "programId"; operator: "eq"; value: string }
  | { field_source: "solana_instruction_data"; field: string; idl: TrimmedIdl; operator: Compare; value: string }
  | { field_source: "ethereum_transaction"; field: "to" | "value" | "chain_id"; operator: Compare; value: string }
  | { field_source: "ethereum_calldata"; field: string; abi: readonly unknown[]; operator: Compare; value: string | string[] }
  | { field_source: "system"; field: "current_unix_timestamp"; operator: "lt"; value: string };

// ─────────────────────────── between the server and the browser ───────────────────────────

/**
 * What the browser asks (POST /api/orders/permission).
 *   ask   what is there to sign now? `keys`: and are the keys still on the wallets?
 *         A page asks that as it is opened, and when it has put one on or taken one
 *         off itself, until the server could look
 *   on    their owner agrees that their orders fill by themselves
 *   off   ... or no longer does
 *   give  a list, signed
 * `rules`: the version of rules.ts that the page has. `askedAt`: when its owner said
 * that, by the server's clock: a yes that comes in late does not undo a no that was
 * said after it.
 */
export type PermitRequest =
  | { do: "ask"; rules: number; keys?: boolean }
  | { do: "on"; rules: number; askedAt?: number }
  | { do: "off"; askedAt?: number }
  | { do: "give"; askId: string; signature: string };

/**
 * What an account has said of orders that fill by themselves.
 *   none  it does not come up: not on this deployment, or not from any wallet
 *         that this account has
 *   new   it has never been asked
 *   on    it has agreed
 *   off   it has turned it off again
 */
export type PermitState = "none" | "new" | "on" | "off";

/** One wallet's list, for its owner's browser to sign. */
export interface PermitToSign {
  /** What it is answered by (`PermitGiven`). */
  askId: string;
  wallet: PermitWallet;
  /** Privy's names for the list, and for the key that it holds to it. */
  listId: string;
  signerId: string;
  grants: Grant[];
  /** Signed with it, in milliseconds: nobody takes it after that. */
  expiresAt: number;
  /** Is that key on the wallet, held to this very list? "add": it is to be put
   *  there first. "replace": after what is there of Sigma's has been taken off. */
  key: "there" | "add" | "replace";
}

export interface PermitAnswer {
  state: PermitState;
  /** The wallets that orders can fill by themselves from. */
  wallets: PermitWallet[];
  sign: PermitToSign[];
  /** Its owner has turned this off, and these still carry Sigma's key. */
  remove: PermitWallet[];
  /** Something could not be read: what is above may not be all there is to do. */
  later: boolean;
}

/**
 * What became of a list that was signed.
 *   done       it is there, and it has been seen
 *   ask-again  it was not wanted any more: there is a newer one, or its time is
 *              over
 *   later      Privy did not say, or the key is not on the wallet yet
 *   refused    Privy do not take that signature for it
 */
export type PermitGiven = "done" | "ask-again" | "later" | "refused";

export interface PermitRule {
  name: string;
  method: "signTransaction" | "eth_signTransaction" | "*";
  conditions: PermitCondition[];
  action: "ALLOW" | "DENY";
}

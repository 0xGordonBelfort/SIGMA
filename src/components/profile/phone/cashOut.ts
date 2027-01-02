// Cash going out: whether it can, and what is said when it does not, here and in
// the desktop's window (wallet/WithdrawModal).
//
// Pure; cashOut.check.ts runs it.

import { usdFull } from "@/components/token/phone/phoneTokenMath";
import { wrongAddress } from "@/lib/execution/cashOutAddress";
import type { SigmaChain } from "@/lib/wallets/chains";

/** The server's own floor for a withdrawal. */
export const OUT_MIN_USD = 1;

/** In whole cents, as the figures on the screen are. */
const cents = (usd: number) => Math.floor(usd * 100 + 1e-6);
const isMore = (usd: number, than: number) => Math.round(usd * 100) > cents(than);

/** What stands in the way of an amount, said where the slide's words are. Null: nothing. */
export function amountProblem(usd: number, availableUsd: number | null): string | null {
  if (usd <= 0) return "Enter an amount";
  if (usd < OUT_MIN_USD) return "$1 minimum";
  if (availableUsd === null) return "Reading your balance";
  return isMore(usd, availableUsd) ? "More than you have" : null;
}

/** What is said where less of it can go to an address than was typed (MoreCash, the note at its top).
 *  Null: all of it can, or that is not known yet. */
export function tooMuchThere(usd: number, thereUsd: number | null): string | null {
  if (thereUsd === null || !isMore(usd, thereUsd)) return null;
  return thereUsd < OUT_MIN_USD ? "Can't send to this address right now." : `At most ${usdFull(cents(thereUsd) / 100)} can go to this address now.`;
}

export interface Refusal {
  error: string;
  /** False: the server keeps the amount aside until it has seen that the
   *  network never took it. The page that sent it asks until then, and so does
   *  whatever this person buys or sends next. */
  balanceReleased?: boolean;
  /** The whole sentence, with what was sent and where, for the two in WHOLE_SENTENCE. */
  detail?: string;
}

const WORDS: Record<string, string> = {
  DESTINATION_IS_YOUR_OWN_WALLET: "That's your own Sigma wallet.",
  AMOUNT_TOO_SMALL: "$1 is the least that can leave.",
  INSUFFICIENT_BALANCE: "That's more than your cash balance.",
  INSUFFICIENT_CUSTODY_ON_CHAIN: "That's more than can go to this address right now.",
  LEDGER_UNHEALTHY: "Withdrawals are paused for a moment. Your cash is safe.",
  CHAIN_NOT_MONEY_ENABLED: "Can't send to this address right now.",
  CUSTODY_UNREADABLE: "Can't read your balance right now. Try again in a moment.",
  NO_WALLET_ON_CHAIN: "Your wallet is still being set up. Try again in a moment.",
  NO_SOLANA_WALLET: "Your wallet is still loading. Try again in a moment.",
  NO_EVM_WALLET: "Your wallet is still loading. Try again in a moment.",
  INSUFFICIENT_SOL_FOR_FEE: "This wallet can't make the payment right now. Nothing was charged.",
  CANT_PAY_NETWORK: "This wallet can't make the payment right now. Nothing was charged.",
  INVALID_DESTINATION: "That's not a wallet address.",
  DESTINATION_NOT_A_WALLET: "That's a token account, not a wallet.",
  DESTINATION_IS_A_COIN: "That's a coin's address, not a wallet.",
  DESTINATION_MISTYPED: "Check the address. A letter in it is wrong.",
  // These two say nothing of what became of it: nobody has been heard. The same
  // amount to the same place goes on with the one that was begun.
  OFFLINE: "You're offline. Try again later.",
  NO_ANSWER: "Can't finish this right now. Try again in a moment.",
  EARLIER_ONE_UNCLEAR: "Can't finish this right now. Try again in a moment.",
  UNAUTHENTICATED: "You're signed out. Reload and sign in.",
};

/** The same has just arrived, or is still on its way (cashOutAttempt.ts). */
const WHOLE_SENTENCE = ["SENT_ALREADY", "STILL_ON_ITS_WAY"];

export function refusalWords({ error, balanceReleased, detail }: Refusal, chain: SigmaChain): string {
  if (WHOLE_SENTENCE.includes(error) && detail) return detail;
  if (balanceReleased === false) return `That didn't go through. It's back in your balance in ${chain === "solana" ? "about a minute" : "15 minutes"}.`;
  return WORDS[error] ?? "That didn't go through. Try again.";
}

/** The networks an address can be on. Solana's says so itself; one that starts
 *  with 0x is the same on every other network. */
export function networksOf<N extends { chain: SigmaChain }>(text: string, networks: readonly N[], valid: (chain: SigmaChain, address: string) => boolean): N[] {
  const typed = text.trim();
  return typed ? networks.filter((n) => valid(n.chain, typed)) : [];
}

/** Which of those it goes to until the reader says another: Base, where wallets and exchanges
 *  take dollars and sending them costs cents. Never the one that their cash happens to be on: an
 *  exchange would not see it there. */
export const usualOf = <N extends { chain: SigmaChain }>(on: readonly N[]): N | null => on.find((n) => n.chain === "base") ?? on[0] ?? null;

/** The shortest a whole address gets: less is somebody still typing. */
const WHOLE = 32;

/** Why an address can't be sent to; null while it is still being typed, and for
 *  one that can. `on` is where it can be (networksOf). `onCurve` is Solana's: a
 *  token account looks like a wallet and nobody can sign for it. */
export function addressProblem(text: string, on: readonly { chain: SigmaChain }[], own: { solana: string | null; other: string | null }, onCurve: (address: string) => boolean): string | null {
  const typed = text.trim();
  if (on.length === 0) return typed.length < WHOLE ? null : "That's not a wallet address.";
  const wrong = wrongAddress(typed);
  if (wrong) return WORDS[wrong];
  if (typed === own.solana || typed.toLowerCase() === own.other?.toLowerCase()) return "That's your own Sigma wallet.";
  if (on[0].chain === "solana" && !onCurve(typed)) return "That's a token account, not a wallet.";
  return null;
}

// Cash going out: whether it can, and what is said when it does not, here and in
// the desktop's window (wallet/WithdrawModal).
//
// Pure; cashOut.check.ts runs it.

import { wrongAddress } from "@/lib/execution/cashOutAddress";
import type { SigmaChain } from "@/lib/wallets/chains";

/** The server's own floor for a withdrawal. */
export const OUT_MIN_USD = 1;

export type Verb = "withdraw" | "send";

/** What the slide says while it is off, or what it does. */
export function outLabel(verb: Verb, usd: number, availableUsd: number | null, busy: boolean): { label: string; ready: boolean } {
  if (busy) return { label: verb === "send" ? "Sending…" : "Withdrawing…", ready: true };
  if (usd <= 0) return { label: "Enter an amount", ready: false };
  if (usd < OUT_MIN_USD) return { label: "$1 minimum", ready: false };
  if (availableUsd === null) return { label: "Reading your balance", ready: false };
  // To the cent, as the figure on the screen is.
  if (Math.round(usd * 100) > Math.floor(availableUsd * 100 + 1e-6)) return { label: "More than you have", ready: false };
  return { label: verb === "send" ? "Slide to send" : "Slide to withdraw", ready: true };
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
  INSUFFICIENT_CUSTODY_ON_CHAIN: "That's more than you have on this network.",
  LEDGER_UNHEALTHY: "Withdrawals are paused for a moment. Your cash is safe.",
  CHAIN_NOT_MONEY_ENABLED: "Can't withdraw on this network right now.",
  CUSTODY_UNREADABLE: "Can't read your balance right now. Try again in a moment.",
  NO_WALLET_ON_CHAIN: "You have no wallet on this network yet.",
  NO_SOLANA_WALLET: "Your wallet is still loading. Try again in a moment.",
  NO_EVM_WALLET: "Your wallet is still loading. Try again in a moment.",
  INSUFFICIENT_SOL_FOR_FEE: "This wallet can't make the payment right now. Nothing was charged.",
  CANT_PAY_NETWORK: "This wallet can't make the payment right now. Nothing was charged.",
  INVALID_DESTINATION: "That's not a wallet address on this network.",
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
 *  with 0x is the same on every other network, so there only the person who
 *  owns it knows. */
export function networksOf<N extends { chain: SigmaChain }>(text: string, networks: readonly N[], valid: (chain: SigmaChain, address: string) => boolean): N[] {
  const typed = text.trim();
  return typed ? networks.filter((n) => valid(n.chain, typed)) : [];
}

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

// What the phone says when a launch, or a piece of one, did not go through.
//
// One plain sentence: what happened, then what to do. Never a code, a
// transaction or which network has what (founder, 2026-12-25: "I wouldn't want
// to display that either way"), and never a maybe: a launch that throws launched
// nothing, and what fails once it has landed is said as what is still to do.

import type { LaunchWords } from "@/components/create/CreateConsole";
import { decodeTradeError } from "@/lib/evm/evmTradeCore";

const NOT_READY = "Your wallet isn't ready yet. Slide again in a moment";
const NO_ANSWER = "The network didn't answer. Nothing was launched, slide again";
const REFUSED = "It didn't go through. Nothing was launched, slide again";
const SHORT = "Not enough in your balance to launch";
const PAUSED = "Launches are paused right now. Nothing was launched";
const OTHER_CONTRACT = "This contract can't launch right now. Pick another one";
const NO_BUY = "Your first buy can't go in with this launch right now. Take it off to launch";
const OTHER_PAIR = "Your token can't be paired with that one right now. Pick another one";

/** By the code it was refused with (useSigma, launchPipeline, useEvmLaunch, the
 *  collection route). */
export const BY_CODE: Record<string, string> = {
  NO_WALLET: NOT_READY,
  NO_EVM_WALLET: NOT_READY,
  EVM_WALLET_REQUIRED: NOT_READY,
  WALLET_NOT_READY: NOT_READY,
  V0_UNSUPPORTED_WALLET: "This wallet can't send a launch. Use your Sigma wallet",
  NETWORK: NO_ANSWER,
  NO_ANSWER,
  NOT_LANDED: NO_ANSWER,
  RPC_FAILED: NO_ANSWER,
  CURVE_UNREADABLE: NO_ANSWER,
  CONFIG_MISSING: NO_ANSWER,
  INSUFFICIENT_FUNDS: SHORT,
  UNAUTHORIZED: "Sign in to launch",
  RATE_LIMITED: "Too many tries. Wait a minute, then slide again",
  INVALID_BODY: "Something in the form isn't right. Check it, then slide again",
  CONFIG_NOT_FOUND: PAUSED,
  GOLD_NOT_DEPLOYED: PAUSED,
  LAUNCHPAD_NOT_DEPLOYED: PAUSED,
  CURVE_PAUSED: "Robinhood launches are paused right now. Nothing was launched",
  CHAIN_NOT_READY: "Collections can't launch on this chain right now. Pick another one",
  GOLD_FACTORY_UNSET: OTHER_CONTRACT,
  BIG_RED_FACTORY_UNSET: OTHER_CONTRACT,
  ZEROCAP_NOT_CONFIGURED: OTHER_CONTRACT,
  CONTRACT_UNAVAILABLE: OTHER_CONTRACT,
  ATOMIC_NEEDS_SHARED_ALT: NO_BUY,
  TX_TOO_LARGE: NO_BUY,
  FIRST_BUY_ON_PAIR_MARKET: NO_BUY,
  PAIR_NOT_SUPPORTED: OTHER_PAIR,
  QUOTE_UNSUPPORTED_ON_CURVE: OTHER_PAIR,
  FIRST_BUY_TOO_SMALL: "Your first buy is too small. Make it a little bigger",
  SPLIT_TEAM_WALLET_REQUIRED: "The team wallet can't be your own. Pick another one",
  HASHTAG_CHECK_FAILED: "Couldn't check your hashtag. Nothing was launched, slide again",
  MARKETING_NOT_READY: "Pre-launch can't be added right now. Take it off to launch",
  BIG_RED_NO_RATE: "Big Red's market cap needs a live price, and it didn't load. Slide again in a moment",
  PRICE_UNAVAILABLE: "The mint price needs a live price, and it didn't load. Slide again in a moment",
  PRICE_TOO_LOW: "That mint price is too small. Make it a little bigger",
  SLUG_COLLISION: "That name is taken. Try a different one",
};

/** Refusals already written for the creator, who can put them right in the form.
 *  Every other one is said by the list above, or as REFUSED. */
export const AS_WRITTEN: ReadonlySet<string> = new Set(["BAD_SOCIAL_URL", "HASHTAG_TAKEN", "TICKER_TAKEN", "INVALID_HASHTAG", "BIG_RED_NO_TARGET", "BIG_RED_TARGET_TOO_HIGH"]);

/** An empty wallet, which either chain tells in its own words under any code at
 *  all. On Solana they can stand in the logs alone, or be the bare 0x1. */
const EMPTY = /insufficient|exceeds balance|debit an account|gas required exceeds|custom program error: 0x1(?![0-9a-f])/i;

/** A connection that dropped, as Safari, Chrome, Firefox and viem word it. */
const DROPPED = /load failed|failed to fetch|fetch failed|networkerror|network error|request failed|timed? ?out/i;

/** No wallet to sign with yet, which useSigma throws without a code. */
const NO_SIGNER = /wallet not (connected|ready)/i;

/** Why nothing was launched, whatever threw it. */
export function launchFailure(e: unknown): string {
  const { code, message, logs } = (e ?? {}) as { code?: unknown; message?: unknown; logs?: unknown };
  const said = typeof message === "string" ? message.trim() : "";
  if (EMPTY.test([said, ...(Array.isArray(logs) ? logs : [])].join(" "))) return SHORT;
  if (NO_SIGNER.test(said)) return NOT_READY;
  if (typeof code === "string") {
    if (BY_CODE[code]) return BY_CODE[code];
    if (said && AS_WRITTEN.has(code)) return said.replace(/\.$/, "");
  }
  return BY_CODE[decodeTradeError(e).code] ?? (DROPPED.test(said) ? NO_ANSWER : REFUSED);
}

/** What the shared form says on a phone. */
export const PHONE_WORDS: LaunchWords = {
  failed: launchFailure,
  unsaved: (mint) => `Its name and picture didn't save. Don't launch it again: send support its address, ${mint}`,
  bigRedOff: () => "Big Red didn't turn on. Turn it on from your dashboard",
  listOff: () => "Your pre-launch list didn't start. Start it from your dashboard",
  unfinished: () => "It's saved, but it didn't launch. Finish it on its page",
};

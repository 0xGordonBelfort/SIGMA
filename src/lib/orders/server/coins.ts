// Spot orders: what a coin is right now, for the permission to trade it
// (permit/service.ts). Read from its chain by the same eyes as its price
// (pricesSolana.ts, pricesEvm.ts), all that were asked for in one go.
//
// A coin whose trades take more than a plain one is NOT OURS: a key that is held
// to a list cannot make them, and its owner slides. That is one paired with
// another coin, a raise that takes no trades yet, and a token with rules of its
// own that this app does not know. Of what could not be read nothing is said.

import "server-only";
import { PublicKey, SYSVAR_CLOCK_PUBKEY } from "@solana/web3.js";
import type { PublicClient } from "viem";
import { launchpadAddress } from "@/lib/evm/launchpadConfig";
import { isGoldHookProgram } from "@/lib/gold/hookAccounts";
import { mintTransferInfoFromAccount } from "@/lib/marketing/client/hookAccounts";
import type { CoinReader, CoinSaid } from "../permit/ports";
import type { PermitChain } from "../permit/types";
import { ROBINHOOD_LAUNCH_DECIMALS } from "../spot";
import type { PriceGap } from "../types";
import {
  chainReadingTime,
  clockSeconds,
  decideEvmLaunch,
  decideSolanaLaunch,
  errorKind,
  evmPoolOf,
  inChunks,
  settleWithin,
  type RateRead,
} from "./pricesDecide";
import { atBlock, ethRate, readFacts, robinhoodClient } from "./pricesEvm";
import { MINTS_PER_CALL, accountsFor, launchFacts, solRate, solanaHere } from "./pricesSolana";
import { solanaNode } from "./solanaNode";

type Address = `0x${string}`;

const WAIT_MS = 8_000;
const SOL_DECIMALS = 9;
const ETH_DECIMALS = 18;
/** The launch mode whose buyers each prove that they are on its list
 *  (state.rs LaunchMode: PresaleWhitelist). */
export const BY_A_LIST = 2;

const notOurs = (said: string): CoinSaid => ({ ok: false, why: "not-ours", said });
const unread = (said: string): CoinSaid => ({ ok: false, why: "unread", said });

/** What a gap in its price says of the coin itself. Null: nothing that a list
 *  would have to know. It is between its markets, or not open yet, and its order
 *  waits. */
export function ofGap(gap: PriceGap["gap"]): "not-ours" | "unread" | null {
  switch (gap) {
    case "between-venues":
    case "not-open-yet":
      return null;
    case "paired-market":
    case "presale":
    case "no-market":
    case "not-listed":
      return "not-ours";
    default:
      return "unread";
  }
}

/** The one token program that owns this mint, or null where its transfers follow
 *  rules that this app does not know. Throws where it is no mint at all. */
export function plainProgram(mint: PublicKey, account: Parameters<typeof mintTransferInfoFromAccount>[1]): { program: PublicKey; gold: boolean } | null {
  const info = mintTransferInfoFromAccount(mint, account);
  const gold = isGoldHookProgram(info.hookProgram);
  return info.hookProgram === null || gold ? { program: info.tokenProgram, gold } : null;
}

/** (What a list allows is worked out with the rate, and stands for months.) */
const ONE_ANSWER = "only one source has given the dollar rate, and only once";

async function onSolana(mints: readonly string[], rate: RateRead): Promise<CoinSaid[]> {
  const here = solanaHere();
  if (!here.launchpadReady) return mints.map(() => unread("the launchpad is not set up here"));
  if (!rate.ok) return mints.map(() => unread("the dollar rate could not be read"));
  if (rate.oneAnswer) return mints.map(() => unread(ONE_ANSWER));
  const five = mints.map(accountsFor);
  const keys = five.flatMap((its) => its ?? []);
  const askedAt = Date.now();
  const got = await settleWithin(async () => (await solanaNode()).getMultipleAccountsInfo([SYSVAR_CLOCK_PUBKEY, ...keys], "confirmed"), WAIT_MS);
  if (!got.ok) return mints.map(() => unread(`the Solana node: ${got.kind}`));
  const [clock, ...accounts] = got.value;
  const chainSeconds = clockSeconds(clock);
  if (!chainReadingTime(askedAt, chainSeconds).ok) return mints.map(() => unread("the Solana node is behind"));

  let at = 0;
  return mints.map((mint, i) => {
    if (five[i] === null) return notOurs("that is no token's address");
    const its = accounts.slice(at, (at += five[i].length));
    try {
      const facts = launchFacts(mint, its, here);
      const venue = decideSolanaLaunch(facts, here, { wallSeconds: askedAt / 1000, chainSeconds });
      const why = venue.ok ? null : ofGap(venue.gap);
      if (why !== null) return { ok: false, why, said: venue.ok ? "" : venue.gap };
      const token = its[3] && plainProgram(new PublicKey(mint), its[3]);
      if (!token) return notOurs("the token has a transfer hook that is not ours");
      // (There is one: without a market it would have been a gap.)
      const m = facts.market!.snapshot!;
      const curve = m.status !== "graduated" && !m.finalized && !m.migrated;
      return {
        ok: true,
        facts: {
          decimals: here.tokenDecimals,
          payDecimals: SOL_DECIMALS,
          payUsd: rate.usd,
          curve,
          buys: !(curve && m.launchMode === BY_A_LIST),
          pool: here.dexReady ? "dex" : null,
          program: token.program.toBase58(),
        },
      };
    } catch (e) {
      return unread(`the accounts did not read as a market (${errorKind(e)})`);
    }
  });
}

async function onRobinhood(node: PublicClient, tokens: readonly string[], rate: RateRead): Promise<CoinSaid[]> {
  const curve = launchpadAddress();
  if (!curve) return tokens.map(() => unread("the launchpad is not set up here"));
  if (!rate.ok) return tokens.map(() => unread("the dollar rate could not be read"));
  if (rate.oneAnswer) return tokens.map(() => unread(ONE_ANSWER));
  const askedAt = Date.now();
  const block = await settleWithin(() => node.getBlock({ blockTag: "latest" }), WAIT_MS);
  if (!block.ok) return tokens.map(() => unread(`the Robinhood node: ${block.kind}`));
  const chainSeconds = Number(block.value.timestamp);
  if (!chainReadingTime(askedAt, chainSeconds).ok) return tokens.map(() => unread("the Robinhood node is behind"));
  const then = atBlock(node, block.value.number);
  return Promise.all(
    tokens.map(async (token): Promise<CoinSaid> => {
      const got = await settleWithin(() => readFacts(then, curve, token as Address), WAIT_MS);
      if (!got.ok) return unread(`the Robinhood node: ${got.kind}`);
      const venue = decideEvmLaunch(got.value, { wallSeconds: askedAt / 1000, chainSeconds });
      const why = venue.ok ? null : ofGap(venue.gap);
      if (why !== null) return { ok: false, why, said: venue.ok ? "" : venue.gap };
      const m = got.value.market!;
      return {
        ok: true,
        facts: {
          decimals: ROBINHOOD_LAUNCH_DECIMALS,
          payDecimals: ETH_DECIMALS,
          payUsd: rate.usd,
          curve: !m.graduated && !m.finalized && !m.migrated && m.realTokenReserves > 0n,
          buys: true,
          pool: evmPoolOf(m),
          program: null,
        },
      };
    })
  );
}

/** `rates`: what a coin of each chain is worth in dollars. */
export function createCoinReader(rates: { sol: () => Promise<RateRead>; eth: () => Promise<RateRead> } = { sol: solRate, eth: ethRate }): CoinReader {
  return {
    async read(coins) {
      const out = new Map<string, CoinSaid>();
      const its = (chain: PermitChain) => [...new Set(coins.filter((c) => c.chain === chain).map((c) => c.address))];
      const keep = (chain: PermitChain, all: readonly string[], said: readonly CoinSaid[]) =>
        all.forEach((address, i) => out.set(`${chain}:${address}`, said[i]));
      const mints = its("solana");
      const tokens = its("robinhood");
      await Promise.all([
        mints.length > 0 &&
          (async () => {
            const rate = await rates.sol();
            for (const group of inChunks(mints, MINTS_PER_CALL)) keep("solana", group, await onSolana(group, rate));
          })(),
        tokens.length > 0 && (async () => keep("robinhood", tokens, await onRobinhood(robinhoodClient(), tokens, await rates.eth())))(),
      ]);
      return out;
    },
  };
}

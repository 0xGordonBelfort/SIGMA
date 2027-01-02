"use client";

// A Robinhood token launched from the phone's create page.
//
// The same launch as the desktop's (LaunchCreateInline.submitRobinhood): one
// transaction from the creator's own wallet makes the token with its split, its
// hour and Big Red in it, and then a record gives it its page.
//
// THE SAME TOKEN IS NEVER LAUNCHED TWICE. A launch whose answer was lost on the
// way is looked for on the chain before anything is said about it, and again
// before another is sent. Once it is live the record is all a slide can send,
// and it is sent again by itself before anybody is told.

import { useCallback, useRef, useState } from "react";
import { createPublicClient, http, parseAbiItem } from "viem";
import { launchFailure } from "@/components/launchpad/phone/launchWords";
import { evmBigRedTriggerRaw, evmQuoteUsdPrice, type EvmBigRedTrigger } from "@/lib/evm/bigRedTrigger";
import { decodeTradeError } from "@/lib/evm/evmTradeCore";
import { launchpadAddress } from "@/lib/evm/launchpadConfig";
import { EvmLaunchError, useEvmLaunch, type EvmLaunchResult } from "@/lib/evm/useEvmLaunch";
import { quoteAssetByKey } from "@/lib/launchpad/quoteAssets";
import { readFreshNativeUsdSync, useNativeUsd } from "@/lib/launchpad/useSolUsd";
import { usePrivySnapshot } from "@/lib/privy/PrivyAppProvider";
import { NotSent } from "@/lib/privy/quietSend";
import { findEmbeddedWallet } from "@/lib/privy/selectWallet";
import { NO_GOLD_HOUR } from "@/lib/solana/launchSplit";
import { robinhoodChain } from "@/lib/wallets/robinhoodChain";
import { socialUrl, taglineFrom, type CreateConsoleState } from "../CreateConsole";

/** What every Robinhood market is priced in today. */
const ETH = "robinhood:native";

const rest = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

/** The live price of ETH, waited for a moment. Big Red's market cap is set for
 *  good at it, so an old one will not do. */
async function ethNow(): Promise<number | null> {
  for (let i = 0; i < 12; i++) {
    const price = readFreshNativeUsdSync("robinhood");
    if (price !== null) return price;
    await rest(500);
  }
  return null;
}

/* ── a launch whose answer was lost ── */

/** One launch as the chain will show it. */
interface Sent {
  creator: `0x${string}`;
  /** The chain's last block before it: the token can only come after. */
  since: bigint;
  hours: number;
  /** What its page is made of, beside what the chain gives. */
  page: Record<string, unknown>;
}

const chainNow = () => createPublicClient({ chain: robinhoodChain, transport: http() });

const MADE = parseAbiItem("event MarketCreated(address indexed token, address indexed creator, uint256 virtualQuote, uint256 virtualToken, address bigRed)");

/** The token this wallet made since then, asked of the chain once a second.
 *  Null is the chain's own no. It throws where the chain cannot be reached. */
async function findToken(sent: Sent, turns: number): Promise<EvmLaunchResult | null> {
  const address = launchpadAddress();
  if (!address) return null;
  const client = chainNow();
  let silent = 0;
  for (let turn = 0; turn < turns; ) {
    if (turn + silent > 0) await rest(1_000);
    try {
      const head = await client.getBlockNumber({ cacheTime: 0 });
      const [found] =
        head > sent.since ? await client.getLogs({ address, event: MADE, args: { creator: sent.creator }, fromBlock: sent.since + 1n, toBlock: head, strict: true }) : [];
      if (found) {
        const { timestamp } = await client.getBlock({ blockNumber: found.blockNumber });
        return {
          token: found.args.token.toLowerCase() as `0x${string}`,
          creator: found.args.creator,
          txHash: found.transactionHash,
          tradingStartsAt: Number(timestamp) + sent.hours * 3_600,
        };
      }
      turn += 1;
    } catch (e) {
      silent += 1;
      if (silent >= 8) throw e;
    }
  }
  return null;
}

/** Turned away before or by the chain, so there is nothing to look for. */
function refused(e: unknown): boolean {
  if (e instanceof NotSent) return true;
  if (e instanceof EvmLaunchError) return e.code !== "NO_MARKET_EVENT";
  return ["USER_REJECTED", "WALLET_NOT_READY", "INSUFFICIENT_FUNDS"].includes(decodeTradeError(e).code);
}

/* ── its page ── */

/** How long before each try: the server's node can be a beat behind the one
 *  that took the launch. */
const TRIES = [0, 2_000, 4_000, 8_000] as const;

/** The body and the chain decide the rest, so those come back the same each
 *  time. A wallet that isn't on the account yet is put there a moment after
 *  the sign-in (EmbeddedWalletLinker). */
const PASSES = new Set(["CHAIN_UNREACHABLE", "NOT_A_SIGMA_MARKET", "CREATOR_NOT_YOUR_WALLET"]);

/** Give a live token its page. */
async function record(body: string): Promise<{ saved: boolean; again: boolean }> {
  for (const wait of TRIES) {
    if (wait > 0) await rest(wait);
    try {
      const res = await fetch("/api/launchpad/evm/record", {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "same-origin",
        body,
      });
      // Sent twice, it answers that it has it.
      if (res.ok) return { saved: true, again: false };
      const said = (await res.json().catch(() => null)) as { error?: string } | null;
      if (res.status < 500 && res.status !== 401 && res.status !== 429 && !PASSES.has(said?.error ?? "")) return { saved: false, again: false };
    } catch {
      // No connection: the same record can still be sent.
    }
  }
  return { saved: false, again: true };
}

/** A token that is live and has no page. */
export interface Unsaved {
  token: string;
  body: string;
  /** Sending the record again can still work. */
  again: boolean;
}

export function useRobinhoodLaunch(form: CreateConsoleState) {
  const { createSplitLaunch } = useEvmLaunch();
  const { linkedWallets } = usePrivySnapshot();
  // Keeps the price of ETH coming in, for ethNow.
  useNativeUsd("robinhood");
  const [step, setStep] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [unsaved, setUnsaved] = useState<Unsaved | null>(null);
  const going = useRef(false);
  const sent = useRef<Sent | null>(null);

  const save = async (token: string, body: string) => {
    setStep("Saving its page…");
    const { saved, again } = await record(body);
    if (saved) {
      setUnsaved(null);
      form.finishCreate(`/c/${token}`, "", []);
      return;
    }
    setUnsaved({ token, body, again });
    const ticker = `$${form.symbol.trim().toUpperCase()}`;
    setError(again ? `${ticker} is live. Its page didn't save, slide once more` : `${ticker} is live, but its page couldn't be saved. Keep its address`);
  };

  /** It is live: the server reads its terms back off the chain. */
  const landed = async (made: EvmLaunchResult, { page }: Sent) => {
    sent.current = null;
    await save(
      made.token,
      JSON.stringify({ ...page, contractAddress: made.token, creatorAddress: made.creator, txHash: made.txHash, tradingStartsAt: made.tradingStartsAt })
    );
  };

  /** What became of one whose answer was lost: live and on its way to its page,
   *  not there, or not known while there is no connection. */
  const settle = async (was: Sent, turns: number): Promise<"live" | "not there" | "not known"> => {
    setStep("Checking…");
    let made: EvmLaunchResult | null;
    try {
      made = await findToken(was, turns);
    } catch {
      setError("No connection. Slide again once you're back online");
      return "not known";
    }
    if (!made) return "not there";
    await landed(made, was);
    return "live";
  };

  const make = async () => {
    const { contract, split, bigRed, launchHours } = form;
    if (form.chain !== "ROBINHOOD" || (contract !== "gold" && contract !== "bigred")) return;
    if (contract === "gold" && split.holders === 0) {
      setError("Gold Standard needs a share for the holders");
      return;
    }
    const creator = findEmbeddedWallet(linkedWallets, "ethereum")?.address as `0x${string}` | undefined;
    if (!creator) {
      setError(launchFailure({ code: "NO_EVM_WALLET" }));
      return;
    }
    // Another is sent only once the last is known not to be there.
    if (sent.current && (await settle(sent.current, 1)) !== "not there") return;

    const red = contract === "bigred";
    const teamWallet = split.team > 0 ? form.teamWallet.trim() : null;
    const hour = split.holders > 0 ? form.goldHourUtc : null;

    let cap: number | null = null;
    let trigger: EvmBigRedTrigger | null = null;
    if (red && bigRed.mode === "TARGET_MCAP") {
      setStep("Reading the price…");
      const quote = quoteAssetByKey(ETH);
      cap = Math.round(Number(bigRed.targetMcap));
      const set = quote ? evmBigRedTriggerRaw({ quote, targetMcapUsd: cap, quoteUsd: evmQuoteUsdPrice(quote, await ethNow()) }) : null;
      if (!set?.ok) {
        setError(launchFailure({ code: "BIG_RED_NO_RATE" }));
        return;
      }
      trigger = set.trigger;
    }

    setStep("Launching…");
    const since = await chainNow()
      .getBlockNumber({ cacheTime: 0 })
      .catch(() => null);
    if (since === null) {
      setError(launchFailure({ code: "NO_ANSWER" }));
      return;
    }
    const name = form.name.trim();
    const symbol = form.symbol.trim().toUpperCase();
    const mine: Sent = {
      creator,
      since,
      hours: launchHours,
      page: {
        chain: "robinhood",
        name,
        ticker: symbol,
        tagline: taglineFrom(form.description, form.name),
        description: form.description.trim(),
        imageUrl: form.artUrl,
        bannerUrl: form.bannerUrl,
        launchTimerHours: launchHours,
        marketingAllocationBps: 0,
        chatEnabled: true,
        gated: false,
        twitterUrl: socialUrl("x", form.socials.x),
        websiteUrl: socialUrl("web", form.socials.website),
        teamBps: split.team,
        devBps: split.dev,
        holdersBps: split.holders,
        goldHourUtc: hour ?? undefined,
        bigRedButton: red,
        bigRedMode: red ? bigRed.mode : undefined,
        bigRedTargetMcapUsd: cap ?? undefined,
        bigRedBuybackBps: red ? bigRed.buybackBps : undefined,
        tokenizedAgent: false,
        quoteAssetKey: form.quoteAssetKey,
        referralWallet: teamWallet ?? undefined,
      },
    };
    sent.current = mine;
    let made: EvmLaunchResult;
    try {
      made = await createSplitLaunch({
        name,
        symbol,
        delaySeconds: launchHours * 3_600,
        hourUtc: hour ?? NO_GOLD_HOUR,
        teamWallet: teamWallet as `0x${string}` | null,
        teamBps: split.team,
        devBps: split.dev,
        holdersBps: split.holders,
        bigRed: { buybackBps: red ? bigRed.buybackBps : 0, autoTrigger: trigger },
        quoteKey: form.quoteAssetKey,
      });
    } catch (e) {
      if (refused(e) || (await settle(mine, 12)) === "not there") throw e;
      return;
    }
    await landed(made, mine);
  };

  /** What the slide sends: the launch, or for a live token its page. */
  const go = async () => {
    if (going.current) return;
    going.current = true;
    setError(null);
    try {
      if (unsaved) await save(unsaved.token, unsaved.body);
      else await make();
    } catch (e) {
      setError(launchFailure(e));
    } finally {
      going.current = false;
      setStep(null);
    }
  };

  const clear = useCallback(() => setError(null), []);
  return { step, busy: step !== null, error, clear, unsaved, go };
}

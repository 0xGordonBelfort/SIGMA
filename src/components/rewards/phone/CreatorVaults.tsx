"use client";

// Reads what a creator's launches have waiting for them on chain, and hands it
// to the Rewards page with the way to claim each. Draws nothing.
//
// The same balances and the same claims as the dashboard's two cards
// (dashboard/FeeVaultClaimCard, and DashboardPanels' Robinhood payouts), from
// the same hooks:
//   Solana      two vaults: trades on the curve, trades after graduation
//   Robinhood   the curve's one balance, and one for each graduated launch
//
// It is loaded after the page is up: the wallet code behind it is the largest
// part of the app, and the page has plenty to show before it.

import { useCallback, useEffect, useRef } from "react";
import type { CreatorLaunchVM } from "@/lib/dashboard/types";
import { useEvmClaims } from "@/lib/evm/useEvmClaims";
import { describeTxError } from "@/lib/solana/describeTxError";
import { TxError, useSigma } from "@/lib/solana/useSigma";
import { Cancelled, type ClaimPart, type Vaults } from "./claims";

const LAMPORTS = 1e9;
const WEI = 1e18;
const NATIVE = "0x0000000000000000000000000000000000000000";

/** Refused before anything was sent, or by the program itself: the balance is
 *  where it was, and there is no answer to wait for. */
const refused = (e: unknown): e is TxError => e instanceof TxError && (e.code === "SIGN_REJECTED" || Boolean(e.programError));

/** Words for a claim that did not happen. */
function refusal(e: unknown): Error {
  if (refused(e)) return e.code === "SIGN_REJECTED" ? new Cancelled() : new Error(describeTxError(e));
  return new Error("The claim didn't go through. Your rewards are still here.");
}

/** How often, and how many times, a balance is read again for a claim whose
 *  own answer never came. */
const ASK_MS = 2_500;
const ASKS = 8;

export function CreatorVaults({ launches, turn, onRead }: { launches: readonly CreatorLaunchVM[]; turn: number; onRead: (vaults: Vaults) => void }) {
  const { readFeeVaults, claimFeeVault, walletAddress, configured } = useSigma();
  const evm = useEvmClaims();
  const { readCurveClaimable, readPoolClaimable, claimCurve, claimPool, available } = evm;
  const evmWallet = evm.walletAddress;
  const mints = launches
    .filter((l) => l.chain === "robinhood" && /^0x[0-9a-fA-F]{40}$/.test(l.mint))
    .map((l) => `${l.mint}|${l.ticker}`)
    .join(",");

  // A claim whose answer was lost may still have been paid. The balance says
  // which it was: gone from the vault, it was claimed.
  const settle = useCallback(async (run: () => Promise<string>, left: () => Promise<bigint>, was: bigint): Promise<{ tx: string | null; state: "done" }> => {
    try {
      return { tx: await run(), state: "done" };
    } catch (e) {
      for (let i = 0; i < (refused(e) ? 0 : ASKS); i++) {
        await new Promise((r) => setTimeout(r, ASK_MS));
        if ((await left().catch(() => was)) < was) return { tx: null, state: "done" };
      }
      throw refusal(e);
    }
  }, []);

  const read = useCallback(async (): Promise<ClaimPart[] | null> => {
    const solana: ClaimPart[] = [];
    const robinhood: ClaimPart[] = [];
    let answered = false;
    if (configured && walletAddress) {
      for (const v of await readFeeVaults()) {
        answered = true;
        if (v.claimable <= 0n) continue;
        solana.push({
          key: v.venue,
          name: v.venue === "launchpad" ? "Launch fees" : "Pool fees",
          paid: { cents: 0, sol: Number(v.claimable) / LAMPORTS, eth: 0 },
          claim: () =>
            settle(
              async () => (await claimFeeVault(v.venue)).signature,
              async () => (await readFeeVaults()).find((x) => x.venue === v.venue)?.claimable ?? 0n,
              v.claimable
            ),
        });
      }
    }
    if (available && evmWallet) {
      const curve = await readCurveClaimable(evmWallet);
      answered = true;
      if (curve > 0n) {
        robinhood.push({
          key: "robinhood",
          name: "Launch fees, Robinhood",
          paid: { cents: 0, sol: 0, eth: Number(curve) / WEI },
          claim: () => settle(async () => (await claimCurve()).txHash, () => readCurveClaimable(evmWallet), curve),
        });
      }
      for (const entry of mints ? mints.split(",") : []) {
        const [mint, ticker] = entry.split("|") as [`0x${string}`, string];
        const pool = await readPoolClaimable(mint, evmWallet).catch(() => null);
        // A pool paired in another asset pays in it: the dashboard's desktop
        // card claims that one, in its own unit.
        if (!pool || pool.claimableRaw <= 0n || pool.quote.toLowerCase() !== NATIVE) continue;
        robinhood.push({
          key: pool.pool,
          name: `$${ticker} pool fees`,
          paid: { cents: 0, sol: 0, eth: Number(pool.claimableRaw) / WEI },
          claim: () =>
            settle(async () => (await claimPool(pool.pool)).txHash, async () => (await readPoolClaimable(mint, evmWallet))?.claimableRaw ?? 0n, pool.claimableRaw),
        });
      }
    }
    return answered ? [...robinhood, ...solana] : null;
  }, [configured, walletAddress, readFeeVaults, claimFeeVault, available, evmWallet, readCurveClaimable, readPoolClaimable, claimCurve, claimPool, mints, settle]);

  const tell = useRef(onRead);
  useEffect(() => {
    tell.current = onRead;
  }, [onRead]);
  useEffect(() => {
    let live = true;
    let retry = 0;
    const go = async (tries: number) => {
      try {
        const parts = await read();
        if (live) tell.current({ read: true, parts });
      } catch {
        // The node did not answer. What is on the page stays; ask again.
        if (live && tries < 3) retry = window.setTimeout(() => void go(tries + 1), 5_000 * (tries + 1));
      }
    };
    void go(0);
    return () => {
      live = false;
      window.clearTimeout(retry);
    };
  }, [read, turn]);
  return null;
}

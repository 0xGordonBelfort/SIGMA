"use client";

// The fee tier a launch's NEXT trade is charged at, read from the chain.
//
// Every Gold / Golden Hour sentence used to price itself off the bonding
// tier (`bondingTierFor(chain)`), wherever the coin actually traded. That is
// right on the curve and on the standard pool (both 1.30%, creator 0.50%) and
// wrong on a pool in the large tier: there the total is 0.30% and the
// creator leg 0.05%, so "traders pay 0.80% instead of 1.30%" described a rate
// the chain does not charge (it charges 0.25% instead of 0.30%).
//
// The pool's own RESERVES are the authority. On every swap the program works
// out the tier from the pool's pre-trade reserves and the mint's live supply
// (supply × SOL reserves against a fixed lamport line — dexPoolDecode's
// poolIsLargeCap is the same comparison), with no oracle and no flag: the
// stored `large_cap` byte prices nothing. So this asks the pool and the mint,
// not the row and not a dollar figure: no pool, or one not yet graduated, is
// the bonding tier; a graduated pool is standard or large by that rule, and
// it snaps back to standard the moment the reserves say so. A quote/pair pool
// has no SOL reserves to measure and is always standard.
// Robinhood has one rate at every size, so its tier needs no read.

//
// RE-READ EVERY MINUTE (2026-11-16). The tier used to be read once per mount
// and a failed read fell silently back to bonding: a pool that crossed the
// line while the page was open, or one RPC hiccup, left 1.30% copy on a 0.30%
// pool. Now an open surface asks again every REREAD_MS, and a FAILED read
// changes nothing — the last good answer stands. Several surfaces on one page
// (the Gold block, the dashboard panels, the contract tile) share one request
// per mint through the small cache below.

import { useEffect, useState } from "react";
import { PublicKey } from "@solana/web3.js";
import { getConnection } from "@/lib/solanaConfig";
import { isDexConfigured } from "@/lib/solana/dexPrograms";
import { fetchDexPoolState } from "@/lib/solana/dexPoolState";
import { FEE_TIERS, bondingTierFor, type FeeChain, type FeeTier } from "@/lib/launchpad/fees";

/** How often an open surface re-reads the pool. */
export const TIER_REREAD_MS = 60_000;
/** How long one answer is shared between surfaces before the chain is asked
 *  again — short of the re-read interval, so each tick does reach the chain. */
const SHARE_MS = 20_000;

/** What the chain said: a pool tier, or `null` for "no graduated pool" (the
 *  bonding tier). A failed read is a rejection, never a `null`. */
type PoolTier = FeeTier | null;

const lastGood = new Map<string, { at: number; tier: PoolTier }>();
const inflight = new Map<string, Promise<PoolTier>>();

function readPoolTier(mint: string, key: PublicKey): Promise<PoolTier> {
  const hit = lastGood.get(mint);
  if (hit && Date.now() - hit.at < SHARE_MS) return Promise.resolve(hit.tier);
  const pending = inflight.get(mint);
  if (pending) return pending;
  const p = fetchDexPoolState(getConnection(), key)
    .then((state): PoolTier => {
      const pool = state?.pool;
      const tier = !state || !pool || !pool.graduated ? null : state.largeTier ? FEE_TIERS.dex_large : FEE_TIERS.dex_standard;
      lastGood.set(mint, { at: Date.now(), tier });
      return tier;
    })
    .finally(() => {
      inflight.delete(mint);
    });
  inflight.set(mint, p);
  return p;
}

/** The tier for `mint` on `chain`, and whether the chain has answered.
 *  `known` is true once a read has succeeded for this mint (and always on
 *  Robinhood, which has one rate): a surface that must not print a figure it
 *  has not read asks for it. */
export function useLaunchFeeTierState(
  mint: string | null | undefined,
  chain: FeeChain | null | undefined
): { tier: FeeTier; known: boolean } {
  const solana = (chain ?? "solana") === "solana";
  // undefined = not read yet (or never readable); null = read: no pool tier.
  const [poolTier, setPoolTier] = useState<PoolTier | undefined>(undefined);
  useEffect(() => {
    // No mint, no read: nothing is asked and no timer is started.
    if (!mint || !solana || !isDexConfigured()) {
      setPoolTier(undefined);
      return;
    }
    let key: PublicKey;
    try {
      key = new PublicKey(mint);
    } catch {
      setPoolTier(undefined);
      return;
    }
    // A different mint starts from what was last read for IT, never from the
    // previous mint's tier.
    setPoolTier(lastGood.get(mint)?.tier);
    let cancelled = false;
    const read = () => {
      readPoolTier(mint, key)
        .then((tier) => {
          if (!cancelled) setPoolTier(tier);
        })
        // A failed read keeps the last good tier: no fallback to bonding.
        .catch(() => undefined);
    };
    read();
    const id = setInterval(read, TIER_REREAD_MS);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [mint, solana]);
  return { tier: poolTier ?? bondingTierFor(chain), known: !solana ? !!mint : poolTier !== undefined };
}

/** The tier for `mint` on `chain`. Until the pool is read (and whenever it
 *  has never been) this is the chain's bonding tier — the rate every launch
 *  starts at, and the same total as the standard pool. */
export function useLaunchFeeTier(mint: string | null | undefined, chain: FeeChain | null | undefined): FeeTier {
  return useLaunchFeeTierState(mint, chain).tier;
}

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

import { useEffect, useState } from "react";
import { PublicKey } from "@solana/web3.js";
import { getConnection } from "@/lib/solanaConfig";
import { isDexConfigured } from "@/lib/solana/dexPrograms";
import { fetchDexPoolState } from "@/lib/solana/dexPoolState";
import { FEE_TIERS, bondingTierFor, type FeeChain, type FeeTier } from "@/lib/launchpad/fees";

/** The tier for `mint` on `chain`. Until the pool is read (and whenever it
 *  cannot be) this is the chain's bonding tier — the rate every launch starts
 *  at, and the same total as the standard pool. */
export function useLaunchFeeTier(mint: string | null | undefined, chain: FeeChain | null | undefined): FeeTier {
  const [poolTier, setPoolTier] = useState<FeeTier | null>(null);
  useEffect(() => {
    setPoolTier(null);
    if (!mint || (chain ?? "solana") !== "solana" || !isDexConfigured()) return;
    let key: PublicKey;
    try {
      key = new PublicKey(mint);
    } catch {
      return;
    }
    let cancelled = false;
    fetchDexPoolState(getConnection(), key)
      .then((state) => {
        const pool = state?.pool;
        if (cancelled || !state || !pool || !pool.graduated) return;
        setPoolTier(state.largeTier ? FEE_TIERS.dex_large : FEE_TIERS.dex_standard);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [mint, chain]);
  return poolTier ?? bondingTierFor(chain);
}

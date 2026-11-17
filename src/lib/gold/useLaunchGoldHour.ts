"use client";

// useLaunchGoldHour — the creator's hour a launch's holders share is waived
// in, read FROM THE CHAIN, and whether the clock is inside it right now.
//
// A fee surface that prints the live rate of a split coin needs two facts the
// launch row cannot be trusted for: which hour the chain holds (the creator
// can move it until a handover, and the row is only a mirror), and whether
// that hour is running. This hook answers both the way the rewards blocks do:
//   • Solana    — the mint's GoldConfig (`hour_utc`; 255 = no hour → null).
//   • Robinhood — the Gold token's `goldHourUtc()` (always 0–23 when the
//                 token exists; a launch with no holders share has no Gold
//                 token and so no hour).
// Pass `enabled: false` (a coin with no holders share, a handed-over coin
// whose hour another hook already answers) to ask nothing and run no timer.
//
// The hour is re-read every minute and a failed read keeps the last good
// answer; the clock ticks every 15 s, like useHandover, so a surface flips at
// the hour's edge within a quarter-minute. `inHour` is the browser's clock
// against the chain's hour — the same test the programs run on the chain's
// clock (isGoldHour), so the two can differ by seconds at the edge.

import { useEffect, useMemo, useState } from "react";
import { PublicKey } from "@solana/web3.js";
import { createPublicClient, http } from "viem";
import { robinhoodChain } from "@/lib/wallets/robinhoodChain";
import { isGoldHour, MAX_HOUR_UTC } from "@/lib/gold/encode";
import { readGoldConfig } from "@/lib/gold/read";
import { goldConnection } from "@/lib/gold/send";

/** How often the chain's hour is re-read. */
export const GOLD_HOUR_REREAD_MS = 60_000;
/** How often the clock is checked against the hour. */
export const GOLD_HOUR_TICK_MS = 15_000;

const EVM_ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;
const GOLD_HOUR_ABI = [
  { type: "function", name: "goldHourUtc", stateMutability: "view", inputs: [], outputs: [{ type: "uint8" }] },
] as const;

export interface LaunchGoldHour {
  /** The hour the chain holds, UTC 0–23; null when the coin has none, when it
   *  was not asked, or when no read has answered yet. */
  hourUtc: number | null;
  /** The chain's hour is known and the clock is inside it. */
  inHour: boolean;
}

const validHour = (h: unknown): number | null =>
  typeof h === "number" && Number.isInteger(h) && h >= 0 && h <= MAX_HOUR_UTC ? h : null;

export function useLaunchGoldHour(
  mint: string | null | undefined,
  chain: "solana" | "robinhood" | null | undefined,
  enabled: boolean
): LaunchGoldHour {
  const [hourUtc, setHourUtc] = useState<number | null>(null);
  const [nowSecs, setNowSecs] = useState(() => Math.floor(Date.now() / 1000));
  const evmClient = useMemo(
    // Built only when a read will be made: a board mounts this hook once per
    // row, closed, and a closed row should cost nothing at all.
    () => (enabled && chain === "robinhood" ? createPublicClient({ chain: robinhoodChain, transport: http() }) : null),
    [chain, enabled]
  );

  useEffect(() => {
    setHourUtc(null);
    if (!enabled || !mint || !chain) return;
    let cancelled = false;
    let read: () => Promise<number | null>;
    if (chain === "solana") {
      let mintPk: PublicKey;
      try {
        mintPk = new PublicKey(mint);
      } catch {
        return;
      }
      read = async () => {
        const config = await readGoldConfig(goldConnection(), mintPk);
        return config ? validHour(config.hourUtc) : null;
      };
    } else {
      if (!evmClient || !EVM_ADDRESS_RE.test(mint)) return;
      read = async () =>
        validHour(
          Number(await evmClient.readContract({ address: mint as `0x${string}`, abi: GOLD_HOUR_ABI, functionName: "goldHourUtc" }))
        );
    }
    // A failed read changes nothing: the last good hour stands.
    const run = () => {
      read()
        .then((h) => {
          if (!cancelled) setHourUtc(h);
        })
        .catch(() => undefined);
    };
    run();
    const id = setInterval(run, GOLD_HOUR_REREAD_MS);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [mint, chain, enabled, evmClient]);

  // The clock only matters once there is an hour to compare it with.
  const asked = enabled && !!mint && !!chain && hourUtc !== null;
  useEffect(() => {
    if (!asked) return;
    setNowSecs(Math.floor(Date.now() / 1000));
    const id = setInterval(() => setNowSecs(Math.floor(Date.now() / 1000)), GOLD_HOUR_TICK_MS);
    return () => clearInterval(id);
  }, [asked]);

  return { hourUtc, inHour: hourUtc !== null && isGoldHour(nowSecs, hourUtc) };
}

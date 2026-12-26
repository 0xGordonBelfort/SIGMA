"use client";

// A sample launch's Big Red: useBigRed's twin. It answers from memory, moves as
// a real one does, and sends nothing.

import { useState } from "react";
import type { useBigRed } from "@/components/dashboard/DashboardPanels";
import { contractReadBack } from "@/lib/dashboard/readBack";
import type { CreatorLaunchVM } from "@/lib/dashboard/types";
import { bigRedTargetLamportsForMcap } from "@/lib/launchpad/bigRed";
import { useUsdDisplay } from "@/lib/launchpad/usdDisplay";
import { MAX_BIGRED_POOL_FRACTION_BPS } from "@/lib/solana/programs";

/** What the drawer draws from, whoever answers. */
export type BigRedEngine = Omit<ReturnType<typeof useBigRed>, "loading" | "topUpInput" | "setTopUpInput">;

type Did = Exclude<BigRedEngine["busy"], null>;

const NOBODY = "0x0000000000000000000000000000000000000000";
const lamports = (sol: number) => BigInt(Math.round(sol * 1e9));
const wei = (eth: number) => lamports(eth) * 1_000_000_000n;

export function useSampleBigRed(launch: CreatorLaunchVM, marketingAllocationBps: number): BigRedEngine {
  const usd = useUsdDisplay(launch.chain);
  const isSolana = launch.chain === "solana";
  const { enabled, potNative, buybackPct, mode, targetMcapUsd } = launch.bigRed;
  const [is, setIs] = useState({
    on: enabled,
    pot: potNative,
    buyback: buybackPct ?? 50,
    // The trigger saved here; while there is none, the row's own.
    target: undefined as bigint | undefined,
    // Robinhood Chain's alone: what waits to be brought to the pot, and what
    // the fires so far bought and spent.
    coming: isSolana ? 0 : potNative / 7,
    fires: 3,
    spent: potNative * 2.4,
    bought: 1_240_000,
    liquidity: potNative * 1.2,
  });
  const [busy, setBusy] = useState<BigRedEngine["busy"]>(null);
  const [notice, setNotice] = useState<BigRedEngine["notice"]>(null);
  const [splitDraft, setSplitDraft] = useState<number | null>(null);

  const act = async (did: Did, next: (was: typeof is) => Partial<typeof is>) => {
    setBusy(did);
    setNotice(null);
    await new Promise((done) => setTimeout(done, 900));
    setIs((was) => ({ ...was, ...next(was) }));
    setNotice({ kind: "ok", did, text: "" });
    setBusy(null);
    return true;
  };

  // One fire spends no more than this much of one side of the pool.
  const side = launch.pool && usd.nativeUsd ? launch.pool.tvlUsd / 2 / usd.nativeUsd : null;
  const has = is.pot + is.coming;
  const most = side === null ? has : (side * MAX_BIGRED_POOL_FRACTION_BPS) / 10_000;
  const one = Math.min(has, most);
  const target = mode === "TARGET_MCAP" ? targetMcapUsd : null;
  const trigger = is.target ?? (target && usd.nativeUsd ? bigRedTargetLamportsForMcap({ mcapUsd: target, solUsd: usd.nativeUsd, marketingAllocationBps }) : null) ?? 0n;
  // The buyback buys at the price now, and the rest goes into the pool.
  const buys = (one * is.buyback) / 100;
  const fired = () => ({
    pot: has - one,
    coming: 0,
    fires: is.fires + 1,
    spent: is.spent + one,
    bought: is.bought + (buys * (usd.nativeUsd ?? 0)) / (launch.priceUsd || 1),
    liquidity: is.liquidity + one - buys,
  });

  return {
    usd,
    isSolana,
    walletAddress: isSolana ? launch.mint : NOBODY,
    read: {
      mint: launch.mint,
      available: true,
      fetchedAt: "",
      view: {
        creator: launch.mint,
        marketStatus: "graduated",
        migrated: true,
        state: { enabled: is.on, buybackBps: is.buyback * 100, handedOver: false, goldHourUtc: null, targetSol: trigger.toString(), autoFired: false },
        denomination: "sol",
        quote: null,
        pool: { graduated: true, largeTier: launch.pool?.feeTier === "LARGE", solReserves: lamports(side ?? 0).toString(), tokenReserves: "0", lpMint: "" },
        dexTreasury: null,
        vault: { address: "", lamports: "0", rentFloor: "0" },
        pot: { raw: lamports(is.pot).toString(), depthCap: lamports(most).toString(), fireable: lamports(one).toString() },
        plan: {
          thresholdMet: false,
          canAutoFire: false,
          autoBlockers: [],
          manualFloor: "0",
          canManualFire: is.on && is.pot > 0,
          manualBlockers: is.pot > 0 ? [] : ["POT_BELOW_FLOOR"],
          reclaimable: !is.on,
        },
        mintInfo: { tokenProgram: "", hooked: false, hookProgram: null, decimals: 6 },
      },
    },
    serverError: null,
    evmRead: isSolana
      ? null
      : {
          available: true,
          view: {
            vault: NOBODY,
            creator: NOBODY,
            token: NOBODY,
            pool: NOBODY,
            marketPool: NOBODY,
            buybackBps: is.buyback * 100,
            autoTriggerMarketCapWei: target && usd.nativeUsd ? wei(target / usd.nativeUsd) : 0n,
            autoFired: false,
            totalFiredWei: wei(is.spent),
            firings: BigInt(is.fires),
            canAutoFire: false,
            poolShares: is.liquidity > 0 ? 1n : 0n,
            balanceWei: wei(is.pot),
            claimableWei: 0n,
            poolClaimableWei: wei(is.coming),
            tokensHeldRaw: wei(is.bought),
            fireCapWei: wei(most),
            liquidityWei: wei(is.liquidity),
          },
        },
    busy,
    notice,
    splitDraft,
    setSplitDraft,
    refresh: async () => {},
    eligible: launch.phase !== "presale",
    readBack: contractReadBack(launch.features),
    onSolana: {
      fire: () => act("fire", fired),
      topUp: (amount) => act("topup", (was) => ({ pot: was.pot + Number(amount) / 1e9 })),
      reclaim: () => act("reclaim", () => ({ pot: 0 })),
      withdraw: () => act("reclaim", () => ({ pot: 0 })),
      configure: (on, buybackBps, targetSol) => act("configure", () => ({ on, buyback: buybackBps / 100, target: targetSol })),
    },
    onRobinhood: {
      fire: () => act("fire", fired),
      fireAll: () => act("fire", fired),
      withdrawAll: () => act("withdraw", () => ({ pot: 0, coming: 0 })),
      setPool: () => act("setpool", () => ({})),
      topUp: (_, amount) => act("topup", (was) => ({ pot: was.pot + Number(amount) / 1e18 })),
      pull: () => act("pull", (was) => ({ pot: was.pot + was.coming, coming: 0 })),
      sweepPool: () => act("sweep", (was) => ({ pot: was.pot + was.coming, coming: 0 })),
      withdraw: () => act("withdraw", () => ({ pot: 0 })),
      withdrawTokens: () => act("withdrawtokens", () => ({ bought: 0 })),
      redeem: () => act("redeem", () => ({ liquidity: 0 })),
    },
  };
}

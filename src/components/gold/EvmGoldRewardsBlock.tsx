"use client";

// EvmGoldRewardsBlock — the Robinhood twin of GoldRewardsBlock: the token
// page's "Rewards to holders" block for a Gold launch on Robinhood, where the
// market token IS a SigmaGoldToken (contracts/evm/SigmaGoldToken.sol — the
// curve / market deploys it when and only when the split's holdersBps > 0).
//
// What differs from Solana, and why the copy says so:
//   · NO ENROLLMENT. Every wallet that holds the token (anything that is not a
//     venue — curve, pool, Big Red vault) earns from the moment it holds, by
//     the accumulator in `_update`. So there is one button, Claim.
//   · PAID IN ETH. Gold markets are ETH-quoted on this chain (SigmaMarket's
//     KindMismatch: ERC-20 quotes are plain tokens only).
//   · PULL, NOT PUSH — BUT ALREADY COUNTED. The holders share accrues at the
//     venue first, yet SigmaGoldToken.sync() (EVM-4) counts `balance +
//     unpulled()` as income and runs at the top of every transfer, so after
//     any trade the venue IOU is ALREADY in accPerShare / totalReflected /
//     claimable(). `unpulled()` is therefore NOT "money not yet distributed";
//     the contract's NatSpec on it predates EVM-4. What is truly not yet in the
//     index is what sync() would fold next:
//       fresh = max(0, ethBalance + unpulled − accounted) + undistributed
//     and only THAT is shown as "more to come" — never `unpulled` itself,
//     which would count the same ETH twice.
//
// Every figure is a chain read (one parallel batch of view calls). The
// claim is signed by the viewer's Sigma EMBEDDED EVM wallet — the wallet the
// app trades from — through Privy's sendEvmEoaTransaction, the same send path
// useEvmLaunch / useEvmBigRed use (no wagmi in this app).

import { useCallback, useEffect, useMemo, useState } from "react";
import { createPublicClient, encodeFunctionData, formatEther, http } from "viem";
import { Coins, Info } from "lucide-react";
import { cn } from "@/lib/utils";
import { usePrivySnapshot } from "@/lib/privy/PrivyAppProvider";
import { findEmbeddedWallet } from "@/lib/privy/selectWallet";
import { evmSponsorshipEnabled } from "@/lib/gas/policy";
import { robinhoodChain } from "@/lib/wallets/robinhoodChain";
import { EVM_LAUNCHPAD_CHAIN_ID } from "@/lib/evm/launchpadConfig";
import { badgeChainFrom, goldHourFeeLabelFor } from "@/lib/launchpad/badges";
import { holdersFeeLabelFor, toFeeChain, tradeFeeLabelFor, type LaunchSplitBps } from "@/lib/launchpad/fees";
import { untilLabelFor } from "@/components/gold/GoldRewardsBlock";

/** SigmaGoldToken's surface, hand-written (the forge `out/` is gitignored).
 *  Each literal IS the selector — keep the parameter lists exactly as the
 *  Solidity declares them. */
const GOLD_TOKEN_ABI = [
  { type: "function", name: "claimable", stateMutability: "view", inputs: [{ name: "wallet", type: "address" }], outputs: [{ type: "uint256" }] },
  { type: "function", name: "unpulled", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] },
  { type: "function", name: "totalReflected", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] },
  { type: "function", name: "eligibleSupply", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] },
  { type: "function", name: "goldHourUtc", stateMutability: "view", inputs: [], outputs: [{ type: "uint8" }] },
  { type: "function", name: "balanceOf", stateMutability: "view", inputs: [{ name: "account", type: "address" }], outputs: [{ type: "uint256" }] },
  { type: "function", name: "accounted", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] },
  { type: "function", name: "undistributed", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] },
  { type: "function", name: "claim", stateMutability: "nonpayable", inputs: [], outputs: [{ name: "paid", type: "uint256" }] },
  { type: "error", name: "NothingToClaim", inputs: [] },
  { type: "error", name: "TransferFailed", inputs: [] },
] as const;

/** toFunctionSelector("NothingToClaim()") — matched alongside the name, since
 *  a raw revert from the wallet path carries only the selector. */
const NOTHING_TO_CLAIM_SELECTOR = "0x969bf728";

const ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;
const fmtH = (h: number) => `${String(h).padStart(2, "0")}:00`;

/** Wei → "0.0123 ETH", trimmed to `maxFraction` places (floored, never rounded
 *  up — the figure shown is never more than the chain pays). */
function formatEth(wei: bigint, maxFraction = 5): string {
  const [whole, frac = ""] = formatEther(wei).split(".");
  const f = frac.slice(0, maxFraction).replace(/0+$/, "");
  return `${Number(whole).toLocaleString("en-US")}${f ? `.${f}` : ""} ETH`;
}

interface EvmGoldSnapshot {
  hourUtc: number;
  totalReflected: bigint;
  /** Income the next sync() would fold into the index — NOT `unpulled()`,
   *  which every trade's sync has normally already counted. */
  fresh: bigint;
  eligibleSupply: bigint;
  /** null without a viewer wallet. */
  claimable: bigint | null;
  balance: bigint | null;
}

export function EvmGoldRewardsBlock({
  token,
  ticker,
  split,
}: {
  /** The market token's address — on a Gold launch, the SigmaGoldToken. */
  token: string;
  ticker: string;
  /** The launch's locked split. The block renders only when holdersBps > 0
   *  (no Gold token exists otherwise). */
  split: LaunchSplitBps | null;
}) {
  const { sendEvmEoaTransaction, linkedWallets } = usePrivySnapshot();
  const embedded = findEmbeddedWallet(linkedWallets, "ethereum");
  const viewer = (embedded?.address as `0x${string}` | undefined) ?? null;
  const isGold = !!split && split.holdersBps > 0 && ADDRESS_RE.test(token);
  const address = token as `0x${string}`;
  const client = useMemo(() => createPublicClient({ chain: robinhoodChain, transport: http() }), []);

  // undefined = loading; null = unreadable
  const [snap, setSnap] = useState<EvmGoldSnapshot | null | undefined>(undefined);
  const [readError, setReadError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ tone: "ok" | "err"; text: string } | null>(null);
  const [nowSecs, setNowSecs] = useState(() => Math.floor(Date.now() / 1000));

  const refresh = useCallback(async () => {
    if (!isGold) {
      setSnap(null);
      return;
    }
    try {
      const [
        hourUtc,
        totalReflected,
        unpulled,
        accounted,
        undistributed,
        ethBalance,
        eligibleSupply,
        claimable,
        balance,
      ] = await Promise.all([
        client.readContract({ address, abi: GOLD_TOKEN_ABI, functionName: "goldHourUtc" }),
        client.readContract({ address, abi: GOLD_TOKEN_ABI, functionName: "totalReflected" }),
        client.readContract({ address, abi: GOLD_TOKEN_ABI, functionName: "unpulled" }),
        client.readContract({ address, abi: GOLD_TOKEN_ABI, functionName: "accounted" }),
        client.readContract({ address, abi: GOLD_TOKEN_ABI, functionName: "undistributed" }),
        client.getBalance({ address }),
        client.readContract({ address, abi: GOLD_TOKEN_ABI, functionName: "eligibleSupply" }),
        viewer
          ? client.readContract({ address, abi: GOLD_TOKEN_ABI, functionName: "claimable", args: [viewer] })
          : Promise.resolve(null),
        viewer
          ? client.readContract({ address, abi: GOLD_TOKEN_ABI, functionName: "balanceOf", args: [viewer] })
          : Promise.resolve(null),
      ]);
      // Mirror sync(): income it has not seen yet, plus what it is holding
      // back for want of eligible supply / rounding remainder.
      const total = ethBalance + unpulled;
      const fresh = (total > accounted ? total - accounted : 0n) + undistributed;
      setSnap({ hourUtc: Number(hourUtc), totalReflected, fresh, eligibleSupply, claimable, balance });
      setReadError(null);
    } catch (e) {
      setReadError((e as Error).message.split("\n")[0]);
      setSnap(null);
    }
  }, [isGold, client, address, viewer]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // Wall clock for the hour label only; every money figure is a chain read.
  useEffect(() => {
    // 15 s, like GoldRewardsBlock's CLOCK_TICK_MS and useHandover: the chip
    // flips within seconds of the hour, not up to a minute late.
    const id = setInterval(() => setNowSecs(Math.floor(Date.now() / 1000)), 15_000);
    return () => clearInterval(id);
  }, []);

  if (!isGold || !split) return null;
  if (snap === undefined && !readError) return null; // loading: no placeholder figure
  if (readError || !snap) {
    return (
      <div className="rounded-xl border border-[#232723] bg-[#151815] px-3 py-2 text-[11px] leading-relaxed text-ink-400">
        <Info size={12} className="mr-1.5 inline-block align-[-2px] text-ink-500" />
        Couldn&apos;t read the Gold rewards for this market right now{readError ? ` (${readError})` : ""}.
      </div>
    );
  }

  const { hourUtc, totalReflected, fresh, eligibleSupply, claimable, balance } = snap;
  const hasHour = hourUtc <= 23;
  const inHour = hasHour && Math.floor(nowSecs / 3600) % 24 === hourUtc;
  const untilSecs = hasHour ? (((hourUtc * 3600 - (nowSecs % 86_400)) % 86_400) + 86_400) % 86_400 : 0;
  // Rounded up: the last minute reads "in <1m", never "in 0h 0m".
  const untilLabel = untilLabelFor(untilSecs);

  const feeChain = toFeeChain("robinhood");
  const reflectedLabel = holdersFeeLabelFor(feeChain, split);
  const totalLabel = tradeFeeLabelFor(feeChain);
  const hourLabel = goldHourFeeLabelFor(badgeChainFrom("robinhood"), split);

  // The viewer's pro-rata share of income the index has NOT folded in yet —
  // an estimate (claim() syncs first and divides by eligible supply then).
  const yourFresh =
    balance && balance > 0n && eligibleSupply > 0n ? (fresh * balance) / eligibleSupply : 0n;
  const canClaim = !!viewer && ((claimable ?? 0n) > 0n || yourFresh > 0n);

  const doClaim = async () => {
    if (!viewer) return;
    setBusy(true);
    setNote(null);
    try {
      // Simulate first, with the ABI, so a revert decodes to its name
      // (NothingToClaim) instead of a raw wallet-side revert string.
      await client.simulateContract({ address, abi: GOLD_TOKEN_ABI, functionName: "claim", account: viewer });
      const data = encodeFunctionData({ abi: GOLD_TOKEN_ABI, functionName: "claim" });
      const txHash = await sendEvmEoaTransaction({
        evmChainId: EVM_LAUNCHPAD_CHAIN_ID,
        address: viewer,
        to: address,
        data,
        value: 0n,
        sponsor: evmSponsorshipEnabled(),
      });
      const receipt = await client.waitForTransactionReceipt({ hash: txHash });
      if (receipt.status !== "success") {
        throw new Error("The claim reverted on chain. Nothing moved.");
      }
      setNote({ tone: "ok", text: `Claimed. (${txHash.slice(0, 10)}…)` });
      await refresh();
    } catch (e) {
      const msg = (e as Error).message ?? "";
      setNote({
        tone: "err",
        text:
          /NothingToClaim/.test(msg) || msg.toLowerCase().includes(NOTHING_TO_CLAIM_SELECTOR)
            ? "Nothing to claim yet."
            : msg.split("\n")[0],
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section
      aria-label="Rewards to holders"
      className="rounded-xl border border-amber-400/20 bg-[#151815] px-4 py-3"
    >
      <div className="flex flex-wrap items-center gap-2">
        <Coins size={16} className="text-amber-300" />
        <h3 className="text-[13px] font-bold text-white">Rewards to holders</h3>
        <span className="text-[11px] text-ink-500">· ${ticker} is a Gold launch</span>
        {hasHour ? (
          <span
            className={cn(
              "ml-auto rounded-md px-1.5 py-0.5 text-[11px] font-bold tabular-nums",
              inHour ? "bg-amber-400/15 text-amber-300" : "bg-[#0e100e] text-ink-400"
            )}
          >
            {inHour
              ? `Creator's hour · until ${fmtH((hourUtc + 1) % 24)} UTC`
              : `Creator's hour ${fmtH(hourUtc)}–${fmtH((hourUtc + 1) % 24)} UTC · ${untilLabel}`}
          </span>
        ) : null}
      </div>

      <div className="mt-3 grid gap-2 sm:grid-cols-3">
        <Stat
          label="Reflected to holders so far"
          value={formatEth(totalReflected)}
          sub={fresh > 0n ? `${formatEth(fresh)} more not yet reflected — the next trade or claim adds it` : undefined}
        />
        <Stat
          label="Holders share per trade"
          value={reflectedLabel}
          sub={viewer && !(balance && balance > 0n) ? `Hold $${ticker} to earn it` : undefined}
        />
        <Stat
          label="Your claimable"
          value={viewer ? formatEth(claimable ?? 0n) : "Connect a wallet"}
          sub={yourFresh > 0n ? `+ about ${formatEth(yourFresh)} at the next trade or claim` : undefined}
          accent={(claimable ?? 0n) > 0n}
        />
      </div>

      <p className="mt-3 text-[11px] leading-relaxed text-ink-400">
        The holders share of every creator fee on ${ticker} — {reflectedLabel} of the {totalLabel} total — reflects
        to every wallet holding ${ticker}, pro-rata by balance, in ETH. There is nothing to enroll on Robinhood: you
        earn from the moment you hold, and claim whenever you like.
        {hasHour ? (
          <>
            {" "}During the creator&apos;s hour that share isn&apos;t charged at all: traders pay {hourLabel}, the team
            wallet and the dev are paid as usual, and nobody receives the difference.
          </>
        ) : null}
      </p>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        {viewer ? (
          <button
            type="button"
            disabled={busy || !canClaim}
            onClick={doClaim}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-amber-400/15 px-3 text-[12px] font-bold text-amber-300 ring-1 ring-inset ring-amber-400/40 transition hover:bg-amber-400/25 disabled:opacity-50"
          >
            <Coins size={14} />{" "}
            {busy
              ? "Claiming…"
              : !canClaim
                ? "Nothing to claim yet"
                : (claimable ?? 0n) > 0n
                  ? `Claim ${formatEth(claimable ?? 0n)}${yourFresh > 0n ? "+" : ""}`
                  : "Claim"}
          </button>
        ) : null}
        {note ? (
          <span className={cn("text-[11px]", note.tone === "ok" ? "text-green-400" : "text-rose-400")}>{note.text}</span>
        ) : null}
      </div>
    </section>
  );
}

function Stat({ label, value, accent, sub }: { label: string; value: string; accent?: boolean; sub?: string }) {
  return (
    <div className="rounded-lg bg-[#0e100e] px-3 py-2">
      <div className="text-[10px] uppercase tracking-wide text-ink-500">{label}</div>
      <div className={cn("mt-0.5 text-[14px] font-bold tabular-nums", accent ? "text-amber-300" : "text-white")}>{value}</div>
      {sub ? <div className="mt-0.5 text-[10px] leading-snug text-ink-500">{sub}</div> : null}
    </div>
  );
}

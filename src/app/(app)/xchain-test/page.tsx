"use client";

// xchain-test — an isolated harness for the FIRST real execution of the
// cross-chain buy path.
//
// ── WHY THIS PAGE EXISTS ──
// The cross-chain seam was built end-to-end but connected to nothing:
//
//   useQuickBuyTrade -> /api/intents/quote -> user signs -> /api/intents/:id/submit
//                    -> intent-watcher -> settlement
//
// `QuickBuyTarget` is never constructed anywhere in src/, and no client code
// outside lib/execution sends `targetChain`. The live Quick Buy bolt cannot
// reach this path: it parses its target with `new PublicKey(launch.mint)` and
// falls through to an animation branch when that throws, so an EVM address is
// structurally unreachable there.
//
// This is the smallest surface that exercises the REAL path — same hook, same
// routes, same Privy signing, same watcher — without touching the working
// Solana Quick Buy. Wiring the bolt afterwards is then a UI change against a
// proven backend rather than debugging both at once.
//
// ⚠︎ THIS SPENDS REAL MONEY ON SOLANA MAINNET. Nothing here is a simulation.

import { useState } from "react";
import { findEmbeddedWallet } from "@/lib/privy/selectWallet";
// NOT `@privy-io/react-auth/solana` — those hooks need PrivyProvider, which no
// app page is inside. Read the mirrored snapshot instead.
import { usePrivySnapshot } from "@/lib/privy/PrivyAppProvider";
import { useQuickBuyTrade } from "@/lib/execution/useQuickBuyTrade";
import { useWithdraw } from "@/lib/execution/useWithdraw";
import { CHAINS, SIGMA_CHAINS, type SigmaChain } from "@/lib/wallets/chains";
import { encodeFunctionData } from "viem";
import { notFound } from "next/navigation";

// ── ONE-OFF RECOVERY: WETH -> USDC on Base ─────────────────────────────────
// Not product code. The real "sell a token back to balance" path is §3.8's EVM
// sell arm, which needs deBridge and costs a flat $2.37+ in native token. This
// is a same-chain Uniswap swap costing ~$0.003, used to turn the WETH stranded
// by an earlier test into ledger balance we can actually withdraw.
//
// It touches NO ledger code. The USDC simply lands in the user's Base wallet
// and the deposit watcher credits it on its next tick, exactly like any other
// deposit — which is also a live test of the EVM deposit path.
const BASE_WETH = "0x4200000000000000000000000000000000000006" as const;
const BASE_USDC = "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913" as const;
/** Uniswap SwapRouter02 on Base. */
const BASE_ROUTER = "0x2626664c2603336E57B271c5C0b26F421741e481" as const;
/** 0.01% tier — quoted 5.063892 USDC vs 5.063638 at the 0.05% tier. */
const POOL_FEE = 100;

const ERC20_ABI = [
  { type: "function", name: "approve", stateMutability: "nonpayable",
    inputs: [{ name: "spender", type: "address" }, { name: "amount", type: "uint256" }],
    outputs: [{ type: "bool" }] },
] as const;

const ROUTER_ABI = [
  { type: "function", name: "exactInputSingle", stateMutability: "payable",
    inputs: [{ type: "tuple", name: "params", components: [
      { name: "tokenIn", type: "address" }, { name: "tokenOut", type: "address" },
      { name: "fee", type: "uint24" }, { name: "recipient", type: "address" },
      { name: "amountIn", type: "uint256" }, { name: "amountOutMinimum", type: "uint256" },
      { name: "sqrtPriceLimitX96", type: "uint160" }] }],
    outputs: [{ name: "amountOut", type: "uint256" }] },
] as const;

/** The wallet the SERVER builds the transaction for: resolveWallet() sorts
 *  isPrimary first, so this is the funded primary, not the second empty one. */
const EXPECTED_SENDER = "BzqmuSECsS7VCAdMZ9aMTFtQTVGinUVGLDo5G9rp3n8c";

/** Buy targets on Base. Both verified against the chain, not a token list.
 *
 *  NATIVE_ETH is the zero address — deBridge's convention for "deliver the
 *  chain's native token". Confirmed against a live create-tx: it prices and
 *  builds, and the Base wallet needs native ETH for gas before ANY EVM action
 *  (swap, withdrawal) is possible at all. */
const TARGETS = {
  "native ETH (gas)": {
    chain: "base" as const,
    address: "0x0000000000000000000000000000000000000000",
    decimals: 18,
  },
  WETH: {
    chain: "base" as const,
    address: "0x4200000000000000000000000000000000000006",
    decimals: 18,
  },
} as const;
type TargetName = keyof typeof TARGETS;

export default function XChainTestPage() {
  // ── DEV ONLY. THIS PAGE SPENDS REAL MONEY. ──
  // It drives useQuickBuyTrade and useWithdraw against MAINNET: a cross-chain
  // buy and a withdrawal, both with real funds. It shipped ungated, so any
  // signed-in user — a beta tester, an investor clicking around — could reach
  // /xchain-test in production and move money through a debug harness.
  //
  // Same guard the repo's other dev-only routes use (trade-view-v2/page.tsx:29).
  if (process.env.NODE_ENV !== "development") notFound();

  const [targetName, setTargetName] = useState<TargetName>("native ETH (gas)");
  const TARGET = TARGETS[targetName];
  const trade = useQuickBuyTrade(TARGET);
  // READ-ONLY. useSignAndSubmit signs with solanaWallets[0], and this account
  // has TWO linked Privy Solana wallets — the funded primary and an empty one.
  // If [0] is the empty one, the signature is over a message whose required
  // signer is the primary, so mainnet rejects it at preflight and the attempt
  // is wasted. Show the order so a mismatch is visible BEFORE any money moves.
  const { linkedWallets, ready, sendEvmEoaTransaction } = usePrivySnapshot();
  const solanaWallets = linkedWallets.filter((w) => w.chainType === "solana");
  const signer = solanaWallets.find((w) => w.address === EXPECTED_SENDER)
    ? EXPECTED_SENDER
    : (solanaWallets[0]?.address ?? null);
  // The signer is now read from the built transaction itself, so the old
  // "wallet[0] might be the wrong one" hazard is gone. This panel stays as a
  // visible confirmation that the funded wallet is actually linked.
  const signerOk = ready && signer === EXPECTED_SENDER;
  // ~$1.50 at ~$92/SOL — enough ETH for ~360x the gas the Base steps need.
  const [amountSol, setAmountSol] = useState("0.0163");
  const [slippagePct, setSlippagePct] = useState("0.5");
  const [armed, setArmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<string | null>(null);

  // ── WETH -> USDC swap (one-off recovery) ──
  // The EMBEDDED wallet, like every other signer path. This page signs real
  // transactions ("one-off recovery"), and `linkedWallets` is
  // most-recently-connected first — so a connected MetaMask would have become
  // the sender here too.
  const evmAddr = findEmbeddedWallet(linkedWallets, "ethereum")?.address ?? null;
  const [swapAmt, setSwapAmt] = useState("2114467068689631");
  const [swapMin, setSwapMin] = useState("5000000");
  const [swapBusy, setSwapBusy] = useState(false);
  const [swapOut, setSwapOut] = useState<string | null>(null);

  async function runSwapStep(step: "approve" | "swap") {
    if (!evmAddr) { setSwapOut("NO_EVM_WALLET"); return; }
    setSwapBusy(true);
    try {
      const amountIn = BigInt(swapAmt);
      const data =
        step === "approve"
          ? encodeFunctionData({ abi: ERC20_ABI, functionName: "approve",
              args: [BASE_ROUTER, amountIn] })
          : encodeFunctionData({ abi: ROUTER_ABI, functionName: "exactInputSingle",
              args: [{ tokenIn: BASE_WETH, tokenOut: BASE_USDC, fee: POOL_FEE,
                       recipient: evmAddr as `0x${string}`, amountIn,
                       amountOutMinimum: BigInt(swapMin), sqrtPriceLimitX96: 0n }] });
      const hash = await sendEvmEoaTransaction({
        evmChainId: 8453,
        address: evmAddr,
        to: step === "approve" ? BASE_WETH : BASE_ROUTER,
        data,
        value: 0n,
      });
      setSwapOut(`${step} sent: ${hash}`);
    } catch (e) {
      setSwapOut(`${step} FAILED: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setSwapBusy(false);
    }
  }

  // ── Withdrawal ──
  const { state: wdState, withdraw } = useWithdraw();
  const [wdChain, setWdChain] = useState<SigmaChain>("solana");
  const [wdUsd, setWdUsd] = useState("1.00");
  // Deliberately blank. The route now REFUSES any wallet Sigma has linked for
  // this user on this chain, so pre-filling the sender would only produce a
  // guaranteed DESTINATION_IS_YOUR_OWN_WALLET.
  const [wdDest, setWdDest] = useState("");
  const [wdArmed, setWdArmed] = useState(false);
  const [wdBusy, setWdBusy] = useState(false);
  const [wdResult, setWdResult] = useState<string | null>(null);

  async function runWithdraw() {
    setWdBusy(true);
    setWdResult(null);
    try {
      // Dollars → micro-USD as an INTEGER STRING. Never send a float: the
      // ledger's unit is integer micro-USD and a float round-trip is exactly
      // how an off-by-one-lamport discrepancy enters.
      const micro = BigInt(Math.round(Number(wdUsd) * 1e6)).toString();
      const r = await withdraw({ chain: wdChain, amountMicroUsd: micro, destination: wdDest });
      setWdResult(JSON.stringify(r, null, 2));
    } catch (e) {
      setWdResult(`THREW: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setWdBusy(false);
      setWdArmed(false);
    }
  }

  async function run() {
    setBusy(true);
    setResult(null);
    try {
      const r = await trade.buy(Number(amountSol), Number(slippagePct));
      setResult(JSON.stringify(r, null, 2));
    } catch (e) {
      setResult(`THREW: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
      setArmed(false);
    }
  }

  const row = (k: string, v: string) => (
    <div key={k} className="flex justify-between gap-4 py-1">
      <span className="text-ink-400">{k}</span>
      <span className="font-mono text-ink-100">{v}</span>
    </div>
  );

  return (
    <div className="min-h-screen bg-ink-900 p-8 text-ink-100">
      <div className="mx-auto max-w-xl space-y-4">
        <div>
          <h1 className="text-lg font-semibold">Cross-chain buy — test harness</h1>
          <p className="mt-1 text-sm text-ink-400">
            Solana USDC → WETH on Base, via deBridge. Spends real money.
          </p>
        </div>

        <div className="rounded-lg border border-ink-700/70 bg-ink-800 p-4 text-sm">
          <div className="mb-2 text-xs uppercase tracking-wide text-ink-400">
            Target
          </div>
          <div className="mb-3 flex flex-wrap gap-2">
            {(Object.keys(TARGETS) as TargetName[]).map((n) => (
              <button
                key={n}
                onClick={() => setTargetName(n)}
                className={`rounded border px-3 py-1 font-mono text-xs transition ${
                  targetName === n
                    ? "border-green-400/60 bg-green-500/10 text-green-300"
                    : "border-ink-700/70 bg-ink-900 text-ink-400"
                }`}
              >
                {n}
              </button>
            ))}
          </div>
          {row("chain", TARGET.chain)}
          {row("token", TARGET.address)}
          {row("decimals", String(TARGET.decimals))}
          {row("isCrossChain", String(trade.isCrossChain))}
        </div>

        <div className="rounded-lg border border-ink-700/70 bg-ink-800 p-4 text-sm">
          <div className="mb-2 text-xs uppercase tracking-wide text-ink-400">
            Signing wallet
          </div>
          {row("server builds for", EXPECTED_SENDER)}
          {row("linked & will sign", signer ?? "…loading")}
          {row("solana wallets linked", String(solanaWallets.length))}
          <div
            className={`mt-2 rounded px-2 py-1 text-xs ${
              signer === null
                ? "bg-ink-900 text-ink-400"
                : signerOk
                  ? "bg-green-500/10 text-green-300"
                  : "bg-red-500/10 text-red-300"
            }`}
          >
            {signer === null
              ? "Waiting for Privy to report wallets…"
              : signerOk
                ? "Match — the signer is the wallet the transaction requires."
                : "MISMATCH — Privy would sign with the wrong wallet. Mainnet " +
                  "would reject this at preflight. Do not proceed."}
          </div>
        </div>

        <div className="rounded-lg border border-ink-700/70 bg-ink-800 p-4">
          <div className="mb-3 text-xs uppercase tracking-wide text-ink-400">
            Order
          </div>
          <label className="mb-3 block text-sm">
            <span className="mb-1 block text-ink-400">
              amountSol — converted to USD server-side by the oracle
            </span>
            <input
              value={amountSol}
              onChange={(e) => setAmountSol(e.target.value)}
              className="w-full rounded border border-ink-700/70 bg-ink-900 px-3 py-2 font-mono text-ink-100 outline-none focus:border-green-400/60"
            />
          </label>
          <label className="block text-sm">
            <span className="mb-1 block text-ink-400">slippagePct</span>
            <input
              value={slippagePct}
              onChange={(e) => setSlippagePct(e.target.value)}
              className="w-full rounded border border-ink-700/70 bg-ink-900 px-3 py-2 font-mono text-ink-100 outline-none focus:border-green-400/60"
            />
          </label>
        </div>

        <label className="flex items-center gap-2 text-sm text-ink-300">
          <input
            type="checkbox"
            checked={armed}
            onChange={(e) => setArmed(e.target.checked)}
          />
          I understand this spends real funds on mainnet.
        </label>

        <button
          onClick={run}
          disabled={!armed || busy || !signerOk}
          className="w-full rounded-lg bg-green-500 px-4 py-3 font-semibold text-ink-900 transition disabled:cursor-not-allowed disabled:bg-ink-700 disabled:text-ink-400"
        >
          {busy ? "Working…" : `Buy WETH on Base with ◎${amountSol}`}
        </button>

        <div className="rounded-lg border border-ink-700/70 bg-ink-800 p-4 text-sm">
          <div className="mb-2 text-xs uppercase tracking-wide text-ink-400">
            Live state
          </div>
          {row("phase", trade.phase)}
          {row("ready", String(trade.ready))}
          {row("error", trade.error ?? "—")}
          {result ? (
            <pre className="mt-3 overflow-x-auto rounded bg-ink-900 p-3 font-mono text-xs text-ink-100">
              {result}
            </pre>
          ) : null}
        </div>

        {/* ── WETH -> USDC SWAP (one-off) ──────────────────────────────── */}
        <div className="mt-8 border-t border-ink-700/70 pt-6">
          <h2 className="text-base font-semibold">Swap WETH → USDC on Base</h2>
          <p className="mt-1 text-sm text-ink-400">
            Same-chain Uniswap swap, ~$0.003 of gas. Turns the WETH stranded by
            the buy test into USDC, which the deposit watcher then credits as
            ledger balance. Two signatures: approve, then swap.
          </p>
        </div>

        <div className="rounded-lg border border-ink-700/70 bg-ink-800 p-4 text-sm">
          {row("from", `${Number(swapAmt) / 1e18} WETH`)}
          {row("quoted out", "5.063892 USDC (0.01% pool)")}
          {row("min out", `${Number(swapMin) / 1e6} USDC`)}
          {row("evm wallet", evmAddr ?? "…loading")}
          <div className="mt-3 flex gap-2">
            <button
              onClick={() => runSwapStep("approve")}
              disabled={swapBusy || !evmAddr}
              className="flex-1 rounded-lg bg-ink-700 px-4 py-2 font-semibold text-ink-100 transition disabled:cursor-not-allowed disabled:text-ink-400"
            >
              1. Approve
            </button>
            <button
              onClick={() => runSwapStep("swap")}
              disabled={swapBusy || !evmAddr}
              className="flex-1 rounded-lg bg-green-500 px-4 py-2 font-semibold text-ink-900 transition disabled:cursor-not-allowed disabled:bg-ink-700 disabled:text-ink-400"
            >
              2. Swap
            </button>
          </div>
          {swapOut ? (
            <pre className="mt-3 overflow-x-auto rounded bg-ink-900 p-3 font-mono text-xs text-ink-100">
              {swapOut}
            </pre>
          ) : null}
        </div>

        {/* ── WITHDRAWAL ─────────────────────────────────────────────────── */}
        <div className="mt-8 border-t border-ink-700/70 pt-6">
          <h2 className="text-base font-semibold">Withdraw — the exit</h2>
          <p className="mt-1 text-sm text-ink-400">
            Debits your USD balance and sends real USDC on Solana to the address
            below. The balance is only settled once the transfer confirms on
            chain, not when it is submitted.
          </p>
        </div>

        <div className="rounded-lg border border-ink-700/70 bg-ink-800 p-4">
          <div className="mb-3 text-sm">
            <span className="mb-1 block text-ink-400">
              chain — the exit spends the stablecoin on THIS chain, no bridge
            </span>
            <div className="flex flex-wrap gap-2">
              {SIGMA_CHAINS.map((c) => (
                <button
                  key={c}
                  onClick={() => setWdChain(c)}
                  className={`rounded border px-3 py-1 font-mono text-xs transition ${
                    wdChain === c
                      ? "border-green-400/60 bg-green-500/10 text-green-300"
                      : "border-ink-700/70 bg-ink-900 text-ink-400"
                  }`}
                >
                  {CHAINS[c].label}
                </button>
              ))}
            </div>
            <p className="mt-2 text-xs text-ink-400">
              Withdrawing on {CHAINS[wdChain].label} costs{" "}
              {wdChain === "solana" ? "~0.000005 SOL" : "~$0.001 in gas"}. Routing
              the same dollars through deBridge instead would cost a flat $2.37+
              in native token, which no paymaster can sponsor.
            </p>
          </div>
          <label className="mb-3 block text-sm">
            <span className="mb-1 block text-ink-400">amount (USD)</span>
            <input
              value={wdUsd}
              onChange={(e) => setWdUsd(e.target.value)}
              className="w-full rounded border border-ink-700/70 bg-ink-900 px-3 py-2 font-mono text-ink-100 outline-none focus:border-green-400/60"
            />
          </label>
          <label className="block text-sm">
            <span className="mb-1 block text-ink-400">
              destination — {wdChain === "solana"
                ? "Solana owner address (the token account is derived server-side)"
                : `${CHAINS[wdChain].label} address (0x…)`}
            </span>
            <input
              value={wdDest}
              onChange={(e) => setWdDest(e.target.value)}
              className="w-full rounded border border-ink-700/70 bg-ink-900 px-3 py-2 font-mono text-xs text-ink-100 outline-none focus:border-green-400/60"
            />
          </label>
          {linkedWallets.some((w) => w.address.toLowerCase() === wdDest.trim().toLowerCase()) ? (
            <p className="mt-2 rounded bg-red-500/10 px-2 py-1 text-xs text-red-300">
              That is one of your own Sigma wallets. The route will refuse it —
              the funds would not be leaving, and on your own deposit address
              the balance would drop with no way to recover it.
            </p>
          ) : wdDest.trim().length > 0 ? (
            <p className="mt-2 rounded bg-ink-900 px-2 py-1 text-xs text-ink-400">
              Real USDC leaves for good. Check this address character by
              character — a Solana transfer cannot be reversed.
            </p>
          ) : null}
        </div>

        <label className="flex items-center gap-2 text-sm text-ink-300">
          <input
            type="checkbox"
            checked={wdArmed}
            onChange={(e) => setWdArmed(e.target.checked)}
          />
          I understand this moves real USDC on mainnet.
        </label>

        <button
          onClick={runWithdraw}
          disabled={!wdArmed || wdBusy || !signerOk || wdDest.trim().length === 0}
          className="w-full rounded-lg bg-green-500 px-4 py-3 font-semibold text-ink-900 transition disabled:cursor-not-allowed disabled:bg-ink-700 disabled:text-ink-400"
        >
          {wdBusy ? "Working…" : `Withdraw $${wdUsd} USDC`}
        </button>

        <div className="rounded-lg border border-ink-700/70 bg-ink-800 p-4 text-sm">
          <div className="mb-2 text-xs uppercase tracking-wide text-ink-400">
            Withdrawal state
          </div>
          {row("phase", wdState.phase)}
          {row(
            "detail",
            wdState.phase === "error"
              ? (wdState.detail ?? wdState.message)
              : wdState.phase === "submitted"
                ? wdState.txId
                : "—"
          )}
          {wdResult ? (
            <pre className="mt-3 overflow-x-auto rounded bg-ink-900 p-3 font-mono text-xs text-ink-100">
              {wdResult}
            </pre>
          ) : null}
        </div>
      </div>
    </div>
  );
}

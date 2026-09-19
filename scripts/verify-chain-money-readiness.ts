// verify-chain-money-readiness — the GO/NO-GO gate for flipping a chain's
// ChainMeta.moneyEnabled from false to true.
//
//   npm run verify:money-ready -- hyperevm
//   npm run verify:money-ready -- ethereum
//
// WHY THIS EXISTS
// ---------------
// moneyEnabled is one boolean, and flipping it opens the withdraw picker
// and the buy dropdown on a live product. Everything that makes that safe
// is external to the repo — an RPC that can actually serve the deposit
// watcher, a stablecoin contract that is what we think it is, a DEX that
// really quotes. None of it is visible to tsc, and all of it fails
// SILENTLY: a wrong RPC answers eth_chainId perfectly and refuses the one
// query the watcher depends on.
//
// That exact failure has already cost this project 14.6 hours of
// uncredited Base deposits (see the header of src/lib/wallets/evmRpc.ts).
// So the flip gets a checklist that is executed, not remembered.
//
// This script only READS. It never writes moneyEnabled — a human still
// makes that edit, having seen a GO.

import {
  CHAINS,
  SIGMA_CHAINS,
  type SigmaChain,
} from "../src/lib/wallets/chains";
import { evmRpcUrl } from "../src/lib/wallets/evmRpc";
import { STABLE_ASSETS } from "../src/lib/ledger/assets";
import { UNISWAP, WRAPPED_NATIVE, FEE_TIERS } from "../src/lib/execution/sameChainSwap";

type Check = { name: string; ok: boolean; detail: string; fatal: boolean };

const TRANSFER =
  "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";

/** How far BACK to probe. This is the property that actually matters: the
 *  deposit watcher must be able to re-read OLD blocks to catch up, and an
 *  endpoint that only serves recent history works right until you fall
 *  behind and then can never recover. */
const CATCHUP_DEPTH_BLOCKS = 50_000;

/** How WIDE the probe window is — deliberately narrow, and that is not a
 *  weaker test.
 *
 *  Depth and payload size are different failures and must not be conflated.
 *  A 1,000-block window of mainnet USDC Transfers is tens of thousands of
 *  logs, which 500s on any public endpoint — including ones that serve
 *  archive queries perfectly. The first version of this check used that
 *  width and failed Ethereum on a healthy RPC, which would have taught
 *  whoever ran it to ignore the gate.
 *
 *  The watcher pages through narrow windows anyway, so this is what it
 *  actually does. */
const CATCHUP_WINDOW_BLOCKS = 50;

async function rpc(url: string, method: string, params: unknown[], ms = 25_000) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    signal: AbortSignal.timeout(ms),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const j = (await res.json()) as { result?: unknown; error?: { message?: string } };
  if (j.error) throw new Error(String(j.error.message).slice(0, 90));
  return j.result as string;
}

const pad = (h: string) => h.toLowerCase().replace("0x", "").padStart(64, "0");
const hex = (n: bigint) => n.toString(16).padStart(64, "0");

async function run(chain: SigmaChain): Promise<Check[]> {
  const meta = CHAINS[chain];
  const checks: Check[] = [];
  const add = (name: string, ok: boolean, detail: string, fatal = true) =>
    checks.push({ name, ok, detail, fatal });

  if (meta.chainType !== "EVM") {
    add("chain type", false, `${chain} is not EVM; this script is EVM-only`);
    return checks;
  }

  let url: string;
  try {
    url = evmRpcUrl(chain);
  } catch (e) {
    add("RPC configured", false, (e as Error).message);
    return checks;
  }
  const isEnvSupplied = !!process.env[`${chain.toUpperCase()}_RPC_URL`];
  add(
    "RPC configured",
    true,
    `${url}${isEnvSupplied ? " (from env)" : " ⚠ PUBLIC FALLBACK — set the env var"}`,
    false
  );

  // 1. Identity. A wrong chain here is a wrong-network signature.
  try {
    const id = parseInt(await rpc(url, "eth_chainId", []), 16);
    add("chainId matches registry", id === meta.evmChainId, `${id} vs ${meta.evmChainId}`);
  } catch (e) {
    add("chainId matches registry", false, (e as Error).message);
    return checks;
  }

  const head = parseInt(await rpc(url, "eth_blockNumber", []), 16);
  const stable = STABLE_ASSETS[chain];

  // 2. THE CHECK THAT ACTUALLY MATTERS: a filtered eth_getLogs over a deep,
  //    OLD range — the catch-up query, not the steady-state one.
  try {
    const from = head - CATCHUP_DEPTH_BLOCKS;
    const logs = (await rpc(url, "eth_getLogs", [
      {
        fromBlock: "0x" + from.toString(16),
        toBlock: "0x" + (from + CATCHUP_WINDOW_BLOCKS).toString(16),
        address: stable.address,
        topics: [TRANSFER],
      },
    ])) as unknown as unknown[];
    add(
      `archive getLogs (-${CATCHUP_DEPTH_BLOCKS} blocks)`,
      Array.isArray(logs),
      `${Array.isArray(logs) ? logs.length : "?"} logs — endpoint can re-scan history`
    );
  } catch (e) {
    add(
      `archive getLogs (-${CATCHUP_DEPTH_BLOCKS} blocks)`,
      false,
      `${(e as Error).message} — THIS is the failure that strands deposits`
    );
  }

  // 3. The stablecoin is what assets.ts claims.
  try {
    const d = parseInt(await rpc(url, "eth_call", [
      { to: stable.address, data: "0x313ce567" },
      "latest",
    ]), 16);
    add("USDC decimals match assets.ts", d === stable.decimals, `on-chain ${d} vs declared ${stable.decimals}`);
  } catch (e) {
    add("USDC decimals match assets.ts", false, (e as Error).message);
  }
  add(
    "stablecoin issuer confirmed",
    stable.canonical,
    stable.canonical
      ? `${stable.issuer}, canonical`
      : `issuer="${stable.issuer}", canonical=false — ${stable.riskNote ?? "unverified"}`,
    false
  );

  // 4. The DEX actually quotes. Without this the chain is buy-only and
  //    every position on it renders an em dash forever.
  const dex = UNISWAP[chain];
  const wnative = WRAPPED_NATIVE[chain];
  if (!dex || !wnative) {
    add("DEX deployment present", false, "no UNISWAP/WRAPPED_NATIVE entry — sells and USD pricing impossible");
  } else {
    let best = 0;
    let bestFee = 0;
    let quoted = 0;
    // ⚠️ TRANSPORT FAILURES MUST NOT LOOK LIKE "NO POOL AT THIS TIER".
    //
    // The first version of this check swallowed every error as "no pool",
    // which is normal and expected. On a rate-limited endpoint that made it
    // report GREEN on the DUST pool: tiers 3000 and 10000 were throttled,
    // tier 500 answered, and its $0.94 quote — against a pool holding $1.04
    // — became "the live price" for an asset actually worth $83.
    //
    // A safety gate that certifies a number 88× wrong is worse than no gate,
    // so an unreadable tier is now counted and reported, never assumed empty.
    let unreadable = 0;
    for (const fee of FEE_TIERS) {
      try {
        const res = await rpc(url, "eth_call", [
          {
            to: dex.quoter,
            data:
              "0xc6a5026a" +
              pad(wnative) +
              pad(stable.address) +
              hex(10n ** 18n) +
              pad("0x" + fee.toString(16)) +
              hex(0n),
          },
          "latest",
        ]);
        quoted++;
        const out = Number(BigInt("0x" + res.slice(2, 66))) / 10 ** stable.decimals;
        if (out > best) { best = out; bestFee = fee; }
      } catch (e) {
        // "execution reverted" genuinely means no pool at this tier.
        // Anything else — rate limit, timeout, HTTP error — means we did
        // not learn whether a pool exists, which is a different fact.
        if (/revert/i.test((e as Error).message)) continue;
        unreadable++;
      }
    }
    add(
      "quoter returns a live price",
      best > 0 && unreadable === 0,
      unreadable > 0
        ? `${unreadable}/${FEE_TIERS.length} tiers UNREADABLE (not "no pool") — ` +
          `any price from the rest is unsafe to trust` +
          (best > 0 ? `; the readable ones gave ${best.toFixed(4)}` : "")
        : best > 0
          ? `1 ${meta.nativeSymbol} = ${best.toFixed(4)} ${stable.symbol} ` +
            `(best of ${quoted} readable tiers: ${bestFee})`
          : "every fee tier reverted or returned zero"
    );
  }

  return checks;
}

async function main() {
  const arg = process.argv[2] as SigmaChain | undefined;
  if (!arg || !(SIGMA_CHAINS as readonly string[]).includes(arg)) {
    console.error(
      `usage: npm run verify:money-ready -- <chain>\n  chains: ${SIGMA_CHAINS.join(", ")}`
    );
    process.exitCode = 1;
    return;
  }

  console.log(`\n  money-readiness — ${arg} (${CHAINS[arg].label})`);
  console.log(`  currently moneyEnabled: ${CHAINS[arg].moneyEnabled}\n`);

  const checks = await run(arg);
  for (const c of checks) {
    const mark = c.ok ? "  ✓" : c.fatal ? "  ✗" : "  !";
    console.log(`${mark} ${c.name.padEnd(38)} ${c.detail}`);
  }

  const blocking = checks.filter((c) => !c.ok && c.fatal);
  console.log("");
  if (blocking.length === 0) {
    console.log(`  GO — nothing blocking. Set CHAINS.${arg}.moneyEnabled = true.`);
    console.log(`  Then: confirm the Privy paymaster for chain ${CHAINS[arg].evmChainId},`);
    console.log(`  add "${arg}" to DEPOSIT_CHAINS, set CHAINS.${arg}.depositsWatched = true`);
    console.log(`  in the SAME change, and restart the deposit watcher.`);
  } else {
    console.log(`  NO-GO — ${blocking.length} blocking check(s). Do NOT flip moneyEnabled.`);
    process.exitCode = 1;
  }
}

main().catch((e) => {
  console.error("verify:money-ready failed:", e);
  process.exitCode = 1;
});

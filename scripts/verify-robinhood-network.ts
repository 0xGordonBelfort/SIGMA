/**
 * verify-robinhood-network — the `robinhood` slug's network selector.
 *
 * NEXT_PUBLIC_ROBINHOOD_NETWORK moves the whole Robinhood entry of the chain
 * registry between mainnet 4663 and the testnet 46630 (founder, 2026-10-17:
 * local and beta on the testnet, production on mainnet). This gate pins the
 * three things a wrong answer would silently break:
 *   1. the DEFAULT is mainnet — unset and any value but "testnet" give 4663;
 *   2. the testnet is NOT a money chain — both money gates read false there;
 *   3. everything that derives from the registry moves together: the viem
 *      chain, the RPC default, the launchpad chain id, the explorer, the caip2.
 * The registry reads the env at module load, so each case runs in a child
 * process with its own environment.
 *
 * Usage: npx tsx scripts/verify-robinhood-network.ts
 */
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";

const ROOT = path.resolve(__dirname, "..");
let failures = 0;
function check(ok: boolean, msg: string, detail?: string) {
  console.log(`  ${ok ? "OK  " : "FAIL"}  ${msg}`);
  if (!ok) {
    failures++;
    if (detail) console.log(`        ${detail}`);
  }
}

type Probe = {
  network: string; testnet: boolean; evmChainId: number | null; caip2: string; label: string;
  explorerTxUrl: string; moneyEnabled: boolean; depositsWatched: boolean; rpc: string;
  viemId: number; viemTestnet: boolean | undefined; launchpadChainId: number;
};
const PROBE = `
import { CHAINS, ROBINHOOD_NETWORK, ROBINHOOD_IS_TESTNET } from "./src/lib/wallets/chains";
import { evmRpcUrl } from "./src/lib/wallets/evmRpc";
import { robinhoodChain } from "./src/lib/wallets/robinhoodChain";
import { EVM_LAUNCHPAD_CHAIN_ID } from "./src/lib/evm/launchpadConfig";
const r = CHAINS.robinhood;
console.log(JSON.stringify({ network: ROBINHOOD_NETWORK, testnet: ROBINHOOD_IS_TESTNET, evmChainId: r.evmChainId, caip2: r.caip2, label: r.label,
  explorerTxUrl: r.explorerTxUrl, moneyEnabled: r.moneyEnabled, depositsWatched: r.depositsWatched, rpc: evmRpcUrl("robinhood"),
  viemId: robinhoodChain.id, viemTestnet: robinhoodChain.testnet, launchpadChainId: EVM_LAUNCHPAD_CHAIN_ID }));
`;
function probe(env: Record<string, string | undefined>): Probe {
  const clean: NodeJS.ProcessEnv = { ...process.env };
  delete clean.NEXT_PUBLIC_ROBINHOOD_NETWORK;
  delete clean.ROBINHOOD_RPC_URL;
  const r = spawnSync(process.execPath, [path.join(ROOT, "node_modules/.bin/tsx"), "-e", PROBE], {
    cwd: ROOT, env: { ...clean, ...env }, encoding: "utf8",
  });
  const line = r.stdout.trim().split("\n").pop() ?? "";
  try { return JSON.parse(line) as Probe; } catch { throw new Error(`probe failed: ${r.stderr.slice(0, 400)}`); }
}

console.log("\n── 1. Default is MAINNET — unset, 'mainnet', and a typo all give 4663 ──");
for (const v of [undefined, "mainnet", "Testnet", "staging", ""]) {
  const p = probe({ NEXT_PUBLIC_ROBINHOOD_NETWORK: v });
  const label = v === undefined ? "unset" : JSON.stringify(v);
  check(p.network === "mainnet" && !p.testnet && p.evmChainId === 4663 && p.caip2 === "eip155:4663" && p.viemId === 4663 && p.launchpadChainId === 4663,
    `NEXT_PUBLIC_ROBINHOOD_NETWORK=${label} → mainnet 4663 everywhere`, JSON.stringify(p));
  check(p.moneyEnabled && p.depositsWatched, `  └ ${label}: both money gates stay ON for mainnet`);
  check(p.rpc === "https://rpc.mainnet.chain.robinhood.com" && p.explorerTxUrl === "https://explorer.mainnet.chain.robinhood.com/tx/" && p.label === "Robinhood Chain",
    `  └ ${label}: mainnet RPC default, explorer and label`, `${p.rpc} ${p.explorerTxUrl} ${p.label}`);
}

console.log("\n── 2. 'testnet' moves the whole entry to 46630, and turns the money gates OFF ──");
{
  const p = probe({ NEXT_PUBLIC_ROBINHOOD_NETWORK: "testnet" });
  check(p.network === "testnet" && p.testnet && p.evmChainId === 46630 && p.caip2 === "eip155:46630" && p.viemId === 46630 && p.launchpadChainId === 46630,
    "testnet → 46630 in the registry, the viem chain and the launchpad chain id", JSON.stringify(p));
  check(!p.moneyEnabled && !p.depositsWatched, "  └ both money gates are OFF on the testnet — test ETH is never credited as USD, never withdrawn or bridged");
  check(p.viemTestnet === true, "  └ the viem chain declares testnet: true");
  check(p.rpc === "https://rpc.testnet.chain.robinhood.com" && p.explorerTxUrl === "https://explorer.testnet.chain.robinhood.com/tx/" && p.label === "Robinhood Chain Testnet",
    "  └ testnet RPC default, explorer and label", `${p.rpc} ${p.explorerTxUrl} ${p.label}`);
  const o = probe({ NEXT_PUBLIC_ROBINHOOD_NETWORK: "testnet", ROBINHOOD_RPC_URL: "https://rpc.testnet.chain.robinhood.com/rpc" });
  check(o.rpc === "https://rpc.testnet.chain.robinhood.com/rpc" && o.evmChainId === 46630, "  └ ROBINHOOD_RPC_URL still overrides the default, and the chain id does not move with it");
}

console.log("\n── 3. Nothing else holds a second copy of the chain id ──");
{
  const files = ["src/lib/wallets/robinhoodChain.ts", "src/lib/evm/launchpadConfig.ts", "src/lib/privy/PrivySdkHost.tsx", "src/app/api/launchpad/evm/record/route.ts", "src/lib/evm/useEvmLaunch.ts", "src/lib/evm/useEvmBigRed.ts"];
  for (const f of files) {
    const src = readFileSync(path.join(ROOT, f), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
    check(!/\b4_?663\b|\b46_?630\b/.test(src), `${f} types no Robinhood chain id — it reads the registry`);
  }
  const chains = readFileSync(path.join(ROOT, "src/lib/wallets/chains.ts"), "utf8");
  check(/evmChainId: 4663,/.test(chains) && /evmChainId: 46630,/.test(chains) && /moneyEnabled: false,\s*depositsWatched: false,/.test(chains),
    "chains.ts declares both networks, and the testnet's money gates false, in source");
}

console.log(failures === 0 ? "\nverify-robinhood-network: all checks passed.\n" : `\nverify-robinhood-network: ${failures} check(s) FAILED.\n`);
process.exit(failures === 0 ? 0 : 1);

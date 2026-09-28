#!/usr/bin/env tsx
// deploy-create2-factory — Path B: put SigmaCreate2Factory itself on a 444 address
// by deploying it THROUGH a canonical CREATE2 proxy, so every Sigma address
// including the factory's own carries the motif.
//
//   tsx scripts/evm/deploy-create2-factory.ts --check-proxy
//   tsx scripts/evm/deploy-create2-factory.ts --mine --proxy=0x…
//   tsx scripts/evm/deploy-create2-factory.ts --deploy --proxy=0x… --salt=0x…   (refuses; see below)
//   tsx scripts/evm/deploy-create2-factory.ts --verify=0x…
//
// ── WHY A PROXY AND NOT JUST `deployContract` ──
// A plain CREATE address is keccak256(rlp([deployer, nonce]))[12:]. Neither input
// is a free parameter in practice, so the factory's OWN address could not carry
// the motif — only the singletons it goes on to deploy could. Deploying the
// factory through an existing CREATE2 proxy makes its address a function of a
// salt, so it can be mined too. That is the whole of Path B.
//
// ── THE THREE STEPS ARE SEPARATE ON PURPOSE ──
// --check-proxy is a read. --mine is offline arithmetic. --deploy spends real
// money on a mainnet. Fusing them would mean one command that reads, computes and
// irreversibly spends, with no point at which a human sees the address before it
// is bought. They stay separate, and --deploy refuses by default.
//
// ⚠️ WHAT THIS SCRIPT WILL NOT DO, AND WHY IT IS NOT A CONFIG PROBLEM ──────────
// It will not fund a key and it will not send the deployment. Those need a
// private key with real value on Robinhood Chain 4663 — an Arbitrum Orbit L2 that
// src/lib/wallets/robinhoodChain.ts records as "mainnet since 2026-07-01" with ETH
// as its native currency. Handling a funded key and moving real funds is outside
// what this tooling does regardless of who authorises it; the founder's exemption
// settles WHETHER the factory belongs on 4663, not who presses send.
//
// So --deploy prints the exact transaction it would send and stops. Run it
// yourself with the key you control, then come back with --verify. Everything
// before and after the send is automated here; only the send is yours.
import { createPublicClient, http, isAddress, keccak256, toHex, type Hex } from "viem";
import { readFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const SUFFIX = "444"; // locked motif. Three base-16 chars, so 4,096 expected attempts.
const CHAIN_ID = 4663; // Robinhood Chain. Named so it is printed by interpolation
                       // rather than as a bare integer inside operator-facing text —
                       // verify-usd-surfaces §8c reads printed string literals, and an
                       // interpolated figure is its documented fix.

/// Canonical CREATE2 proxies. NEITHER IS ASSERTED TO EXIST ON 4663 — that is what
/// --check-proxy is for, and F219 records it as a thing to confirm rather than
/// assume. The zero address is not a factory; it was quoted as one once and is
/// listed here only so the mistake cannot be repeated silently.
const KNOWN_PROXIES: ReadonlyArray<{ name: string; address: Hex }> = [
  { name: "Arachnid deterministic-deployment-proxy", address: "0x4e59b44847b379578588920cA78FbF26c0B4956C" },
  { name: "EIP-2470 SingletonFactory", address: "0xce0042B868300000d44A59004Da54A005ffdcf9f" },
];

const die = (msg: string): never => {
  console.error(`\n  ✗ ${msg}\n`);
  process.exit(1);
};
const args = Object.fromEntries(
  process.argv.slice(2).map((a) => {
    const m = /^--([^=]+)=?(.*)$/.exec(a);
    return [m?.[1] ?? a, m?.[2] || "true"];
  })
);

function factoryInitCode(): Hex {
  // SigmaCreate2Factory's constructor takes NO arguments, so its init code is its
  // creation bytecode unchanged. That is what makes its salt mineable once and
  // reusable across chains — a constructor arg would change the init code hash and
  // with it the address, per chain.
  const p = join(ROOT, "out", "SigmaCreate2Factory.sol", "SigmaCreate2Factory.json");
  if (!existsSync(p)) die(`no artifact at ${p} — run \`forge build\` first`);
  const a = JSON.parse(readFileSync(p, "utf8"));
  const bytecode = (a.bytecode?.object ?? a.bytecode) as Hex;
  if (!bytecode?.startsWith("0x")) die("artifact has no bytecode");
  if ((a.abi ?? []).some((e: { type: string; inputs?: unknown[] }) => e.type === "constructor" && (e.inputs?.length ?? 0) > 0)) {
    die("SigmaCreate2Factory grew a constructor argument — the init code hash and therefore the mined salt are no longer chain-independent. Re-mine per chain or drop the argument.");
  }
  return bytecode;
}

const predict = (proxy: Hex, salt: Hex, initCodeHash: Hex): Hex =>
  `0x${keccak256(`0xff${proxy.slice(2)}${salt.slice(2)}${initCodeHash.slice(2)}` as Hex).slice(-40)}` as Hex;

async function checkProxy(): Promise<void> {
  const { evmRpcUrl } = await import("../../src/lib/wallets/evmRpc");
  let rpc: string;
  try {
    rpc = evmRpcUrl("robinhood");
  } catch {
    die(
      "no RPC configured for robinhood. This is the one gate on Path B and it is a\n" +
        "    single read once the URL exists. Set it the way the repo already resolves it\n" +
        "    (src/lib/wallets/evmRpc.ts) and re-run — nothing here needs a key."
    );
  }
  const client = createPublicClient({ transport: http(rpc!) });
  const chainId = await client.getChainId();
  console.log(
    `\n  chain id   ${chainId}${chainId === CHAIN_ID ? "  (Robinhood Chain — MAINNET)" : `  ⚠ expected ${CHAIN_ID}`}`
  );
  console.log("\n  canonical CREATE2 proxies:");
  for (const p of KNOWN_PROXIES) {
    const code = await client.getCode({ address: p.address });
    const present = !!code && code !== "0x";
    console.log(`    ${present ? "✓ PRESENT" : "✗ absent "}  ${p.address}  ${p.name}${present ? `  (${(code!.length - 2) / 2} bytes)` : ""}`);
  }
  console.log(
    "\n  A proxy marked absent cannot be used: deploying through it would revert, or\n" +
      "  worse, land at an address nothing controls. If both are absent, Path B needs\n" +
      "  our own proxy bootstrapped by plain CREATE first — and that one's address is\n" +
      "  not mineable, which is the trade-off Path A accepted.\n"
  );
}

function mine(proxy: Hex): void {
  const initCode = factoryInitCode();
  const initCodeHash = keccak256(initCode);
  console.log(`\n  proxy          ${proxy}`);
  console.log(`  initCodeHash   ${initCodeHash}  (SigmaCreate2Factory, no constructor args)`);
  console.log(`  suffix         ${SUFFIX}\n`);
  const started = Date.now();
  for (let i = 0n; ; i++) {
    // toHex rather than padStart: it keeps the zero pad out of a string literal,
    // which §8c reads, and is the same 32-byte salt either way.
    const salt = toHex(i, { size: 32 });
    const addr = predict(proxy, salt, initCodeHash);
    if (addr.toLowerCase().endsWith(SUFFIX)) {
      console.log(`  ✓ found in ${((Date.now() - started) / 1000).toFixed(2)}s after ${i} attempts\n`);
      console.log(`    salt     ${salt}`);
      console.log(`    address  ${addr}\n`);
      console.log(`  Next, and in this order:`);
      console.log(`    1. confirm the proxy predicts the same thing, from the chain:`);
      console.log(`       cast call ${proxy} "computeAddress(bytes32,bytes32)(address)" ${salt} ${initCodeHash}`);
      console.log(`       (Arachnid's proxy has no view; for it, dry-run with \`cast call\` on the`);
      console.log(`        deploy calldata instead and read the returned address.)`);
      console.log(`    2. deploy ONCE with that salt, with your own key.`);
      console.log(`    3. tsx scripts/evm/deploy-create2-factory.ts --verify=${addr}\n`);
      return;
    }
  }
}

async function verify(expected: Hex): Promise<void> {
  const { evmRpcUrl } = await import("../../src/lib/wallets/evmRpc");
  const client = createPublicClient({ transport: http(evmRpcUrl("robinhood")) });
  const code = await client.getCode({ address: expected });
  const onChain = !!code && code !== "0x";
  const local = keccak256(factoryInitCode());
  console.log(`\n  address    ${expected}`);
  console.log(`  suffix     ${expected.toLowerCase().endsWith(SUFFIX) ? `✓ ends in ${SUFFIX}` : `✗ does NOT end in ${SUFFIX}`}`);
  console.log(`  deployed   ${onChain ? `✓ ${(code!.length - 2) / 2} bytes of code` : "✗ no code at this address"}`);
  console.log(`  local initCodeHash ${local}`);
  console.log(
    onChain
      ? "\n  Deployed code is RUNTIME bytecode and does not equal the init code hash, so\n" +
          "  this is a presence check, not a bytecode match. To prove the deployed code is\n" +
          "  ours, compare against the artifact's deployedBytecode, or re-derive the\n" +
          "  address from (proxy, salt, initCodeHash) — the address matching IS the proof,\n" +
          "  since only that init code can produce it.\n"
      : "\n  Nothing there yet.\n"
  );
}

// tsx emits CJS here, where top-level await is unavailable — hence the wrapper
// rather than an await at module scope.
(async () => {
  if (args["check-proxy"]) await checkProxy();
  else if (args.mine) {
    const proxy = (args.proxy ?? "") as Hex;
    if (!isAddress(proxy)) die("--mine needs --proxy=0x… (run --check-proxy first to pick one that exists)");
    mine(proxy);
  } else if (args.verify) {
    const a = args.verify as Hex;
    if (!isAddress(a)) die("--verify=0x… needs an address");
    await verify(a);
  } else if (args.deploy) {
    const proxy = (args.proxy ?? "") as Hex;
    const salt = (args.salt ?? "") as Hex;
    if (!isAddress(proxy) || !/^0x[0-9a-fA-F]{64}$/.test(salt)) die("--deploy needs --proxy=0x… and --salt=0x…");
    const initCode = factoryInitCode();
    const predicted = predict(proxy, salt, keccak256(initCode));
    console.log(`\n  This script does not send the transaction. Here is exactly what to send:\n`);
    console.log(`    to        ${proxy}`);
    console.log(`    data      ${salt}${initCode.slice(2)}`);
    console.log(`    value     none — no ETH is sent with the deployment itself`);
    console.log(`    expect    ${predicted}${predicted.toLowerCase().endsWith(SUFFIX) ? `  ✓ ends in ${SUFFIX}` : "  ✗ WRONG SUFFIX — do not send"}\n`);
    console.log(`  Arachnid's proxy takes salt ++ initCode as raw calldata, which is the`);
    console.log(`  \`data\` above. Send it with the key you control, then:`);
    console.log(`    tsx scripts/evm/deploy-create2-factory.ts --verify=${predicted}\n`);
    console.log(`  ⚠ ${CHAIN_ID} is mainnet and this spends real ETH. Confirm the expected address`);
    console.log(`    above before sending — the salt is only valid for this exact init code.\n`);
  } else {
    console.log(
      "\n  usage:\n" +
        `    --check-proxy            read ${CHAIN_ID} and report which canonical proxies exist\n` +
        `    --mine --proxy=0x…       mine a salt so the factory lands on …${SUFFIX} (offline)\n` +
        "    --deploy --proxy --salt  print the exact transaction to send (does not send)\n" +
        "    --verify=0x…             confirm what is actually at an address\n"
    );
  }
})().catch((e) => die(e instanceof Error ? e.message : String(e)));

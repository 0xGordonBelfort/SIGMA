#!/usr/bin/env tsx
// mine-create2-salt — search a CREATE2 salt so a contract deploys to an address
// ending in a chosen motif.
//
//   tsx scripts/evm/mine-create2-salt.ts --factory=0x.. --init-code-hash=0x.. --suffix=0ff
//   tsx scripts/evm/mine-create2-salt.ts --factory=0x.. --artifact=SigmaBondingCurve --suffix=0ff
//
// ── THE ONLY THING THAT MATTERS ABOUT THIS SCRIPT ──
// It searches OFFLINE. It never touches a chain, so the entire value of its
// output rests on its formula agreeing with the EVM's:
//
//     address = keccak256(0xff ++ factory ++ salt ++ keccak256(initCode))[12:]
//
// A one-byte divergence still yields a beautiful vanity address, and the deploy
// then lands somewhere else with the constructor already run and the salt spent.
// So the formula is implemented explicitly below AND cross-checked against
// viem's own getCreate2Address on every run (--self-check, default on), and the
// winning vector is pinned into test/evm/SigmaCreate2Factory.t.sol so Solidity's
// keccak confirms it too. Three implementations, or the salt is not trusted.
//
// ── COST, WHICH IS NOT WHAT BASE58 INTUITION SUGGESTS ──
// An EVM address is base-16, so an n-character suffix costs 16^n expected
// attempts, not 58^n:
//     3 chars      4,096      4 chars     65,536      5 chars  1,048,576
//     6 chars 16,777,216      7 chars 268,435,456
// The Solana program-id grind next door is 58^5 = 656,356,768 for five
// characters — four orders of magnitude more work for the same length. Node is
// therefore ample here: measured rate is printed on every run, and anything up
// to six characters lands in seconds. A Rust or GPU miner is only worth building
// past about seven.
//
// ── WHY IT REFUSES SOME MOTIFS ──
// The output is 20 bytes rendered base-16. The alphabet is [0-9a-f] and EIP-55
// only re-cases a-f, so no other letter can ever appear. A motif containing one
// is not expensive, it is unreachable, and a miner that accepted it would run
// forever reporting progress. Refused up front with the offending characters
// named. (scripts/grind-sigma-mints.ts makes the same kind of check for base58,
// where s/i/g/m/a ARE all present — which is why Solana can spell "Sigma" and
// hex cannot.)
import { keccak256, getCreate2Address, isAddress, type Hex } from "viem";
import { readFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const HEX_ALPHABET = new Set("0123456789abcdef");

const die = (msg: string): never => {
  console.error(`\n  ✗ ${msg}\n`);
  process.exit(1);
};

function parseArgs(argv: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const a of argv) {
    const m = /^--([^=]+)=(.*)$/.exec(a);
    if (m) out[m[1]!] = m[2]!;
    else if (a.startsWith("--")) out[a.slice(2)] = "true";
  }
  return out;
}

/** The whole point of the up-front check: an unreachable motif is not slow, it
 *  is impossible, and the difference is invisible from a progress counter. */
function assertReachable(suffix: string): void {
  if (suffix.length === 0) die("--suffix is empty");
  const bad = [...suffix.toLowerCase()].filter((c) => !HEX_ALPHABET.has(c));
  if (bad.length > 0) {
    const uniq = [...new Set(bad)].join(", ");
    die(
      `suffix ${JSON.stringify(suffix)} is NOT REACHABLE by any EVM address.\n` +
        `    An address is 20 bytes rendered base-16, so its alphabet is exactly\n` +
        `    [0-9a-f]; EIP-55 checksumming only re-cases a-f and cannot introduce\n` +
        `    another letter. Unreachable character(s): ${uniq}\n` +
        `    This is not a cost problem — no salt exists, and a miner that accepted\n` +
        `    it would search forever while printing progress.\n` +
        `    Reachable and readable motifs: 07f, 0ff, fee, cafe, beef, dead, face,\n` +
        `    facade, acce55, c0ffee, dec0de, 0ddba11 — or leading zeros, which also\n` +
        `    cut calldata gas when the address is passed as an argument.`
    );
  }
  const expected = 16 ** suffix.length;
  if (suffix.length > 7) {
    console.log(
      `  ⚠ ${suffix.length} characters = 16^${suffix.length} ≈ ${expected.toExponential(2)} expected attempts.\n` +
        `    Past ~7 this wants a Rust or GPU miner; Node will take hours.`
    );
  }
}

function initCodeHashFromArtifact(name: string): Hex {
  const candidates = [
    join(ROOT, "out", `${name}.sol`, `${name}.json`),
    join(ROOT, "artifacts", `${name}.json`),
  ];
  const found = candidates.find((p) => existsSync(p));
  if (!found) {
    die(
      `no compiled artifact for ${name}. Looked in:\n      ${candidates.join("\n      ")}\n` +
        `    Run \`forge build\` (or scripts/evm/compile.mjs) first.\n` +
        `    NOTE: the init code hash includes CONSTRUCTOR ARGS, so an artifact's\n` +
        `    bare bytecode only matches a constructor that takes none. For a\n` +
        `    contract with args, pass --init-code-hash= computed from\n` +
        `    bytecode ++ abi.encode(args).`
    );
  }
  const artifact = JSON.parse(readFileSync(found!, "utf8"));
  const bytecode = (artifact.bytecode?.object ?? artifact.bytecode) as Hex;
  if (!bytecode || !bytecode.startsWith("0x")) die(`artifact ${found} has no bytecode`);
  return keccak256(bytecode);
}

const args = parseArgs(process.argv.slice(2));
const factory = (args.factory ?? "") as Hex;
if (!isAddress(factory)) die("--factory=0x… must be a 20-byte address (the deployed CREATE2 factory)");

const suffix = (args.suffix ?? "").toLowerCase();
assertReachable(suffix);

const initCodeHash: Hex = args["init-code-hash"]
  ? (args["init-code-hash"] as Hex)
  : args.artifact
    ? initCodeHashFromArtifact(args.artifact)
    : die("pass --init-code-hash=0x… or --artifact=<Name>");
if (!/^0x[0-9a-fA-F]{64}$/.test(initCodeHash)) die(`--init-code-hash must be 32 bytes, got ${initCodeHash}`);

const selfCheck = args["self-check"] !== "false";
const limit = args.limit ? Number(args.limit) : Infinity;

console.log(`\n  factory        ${factory}`);
console.log(`  initCodeHash   ${initCodeHash}`);
console.log(`  suffix         ${suffix}   (16^${suffix.length} = ${(16 ** suffix.length).toLocaleString()} expected attempts)`);
console.log(`  self-check     ${selfCheck ? "on — every candidate cross-checked against viem" : "OFF"}\n`);

/** The formula, written out rather than delegated, so it can be read and audited
 *  against the yellow paper and against the Solidity in SigmaCreate2Factory. */
function predict(salt: Hex): Hex {
  const packed = `0xff${factory.slice(2)}${salt.slice(2)}${initCodeHash.slice(2)}` as Hex;
  return `0x${keccak256(packed).slice(-40)}` as Hex;
}

const saltOf = (i: bigint): Hex => `0x${i.toString(16).padStart(64, "0")}` as Hex;

let tried = 0n;
const started = Date.now();
let lastReport = started;

for (let i = 0n; tried < limit; i++) {
  const salt = saltOf(i);
  const addr = predict(salt);
  tried++;
  if (addr.toLowerCase().endsWith(suffix)) {
    // ⚠️ AGREEMENT BEFORE ANNOUNCEMENT. A miner's own formula confirming itself
    // proves nothing; viem's implementation is independent of the packing above.
    if (selfCheck) {
      const viemAddr = getCreate2Address({ from: factory, salt, bytecodeHash: initCodeHash });
      if (viemAddr.toLowerCase() !== addr.toLowerCase()) {
        die(
          `FORMULA DISAGREEMENT — this miner says ${addr}, viem says ${viemAddr}.\n` +
            `    Do not use this salt. One of the two packings is wrong.`
        );
      }
    }
    const secs = (Date.now() - started) / 1000;
    console.log(`  ✓ FOUND after ${tried.toLocaleString()} attempts in ${secs.toFixed(2)}s (${Math.round(Number(tried) / secs).toLocaleString()}/s)\n`);
    console.log(`    salt     ${salt}`);
    console.log(`    address  ${addr}`);
    console.log(`\n  VERIFY BEFORE DEPLOYING: call the factory's view and compare byte for byte —`);
    console.log(`    cast call ${factory} "computeAddressFromHash(bytes32,bytes32)(address)" ${salt} ${initCodeHash}`);
    console.log(`  It must print exactly ${addr}. Deploy only then, and only once.\n`);
    process.exit(0);
  }
  if (Date.now() - lastReport > 2000) {
    const secs = (Date.now() - started) / 1000;
    console.log(`    ${tried.toLocaleString()} tried, ${Math.round(Number(tried) / secs).toLocaleString()}/s, no match yet`);
    lastReport = Date.now();
  }
}
die(`no match in ${tried.toLocaleString()} attempts (--limit reached)`);

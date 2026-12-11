#!/usr/bin/env node
// The per-token venue's size gate: MEASURED sizes of the compiled artifacts,
// not estimates.
//
// ── WHY THIS GATE EXISTS ──
// The shared SigmaBondingCurve reached 22,580 of the 24,576-byte EIP-170 cap
// and could not take the ERC-20 quote path. The per-token split
// (SigmaLaunchFactory + SigmaMarketDeployer + SigmaMarket + SigmaMarketLens)
// exists to get that headroom back, and the one contract that can lose it again
// is SigmaMarketDeployer: its RUNTIME carries SigmaMarket's whole CREATION code.
// A market that grows past the deployer's limit does not fail at the market —
// it fails as "the factory cannot launch anything", on a deploy, which is the
// worst place to learn it. So every limit below is checked on every build.
//
// Stage 4 adds the quote-generic SigmaPool / SigmaBigRed and their factories
// to the table (each factory's runtime carries its child's creation code).
//
// The thesis escrow (THESIS-BOOK-SPEC.md) adds SigmaThesisMarkets, the
// deployable escrow, which sits near EIP-170 by design, and SigmaThesisBook,
// its matching engine. The book is a separate contract precisely because of
// the DELEGATECALL ban below: a linked library would have been the usual way
// to split a contract that size. The escrow creates the book in its
// constructor, so the book's code rides in the escrow's initcode, never its
// runtime.
//
// ── WHAT IS CHECKED ──
//   · EIP-170: every runtime ≤ 24,576 B.  EIP-3860: every initcode ≤ 49,152 B.
//   · The design's margins (docs: per-token design §2): the deployer keeps at
//     least DEPLOYER_MARGIN bytes free under EIP-170, so the ERC-20 stage has
//     room; SigmaMarket's initcode stays ≤ 23,552 B (the bound that keeps the
//     deployer legal).
//   · The disassembly of SigmaMarket, SigmaLaunchFactory, SigmaMarketLens,
//     SigmaPool, SigmaBigRed, SigmaThesisMarkets and SigmaThesisBook contains
//     no SELFDESTRUCT, DELEGATECALL or CALLCODE: no market can be destroyed
//     or have its code swapped, and nothing runs foreign code in its storage
//     context.
//
// Reads build/evm/*.json, so it runs after `npm run compile:evm`; it compiles
// first itself when the artifacts are missing.

import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { refuseIfTreeIsUnderTest } from "./tree-under-test.mjs";

// It compiles, so it defers while the attestation gate owns the tree
// (verify-lock §7): compiling then would hit that gate's planted fixtures.
refuseIfTreeIsUnderTest();

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const BUILD = path.join(ROOT, "build/evm");

const EIP170 = 24_576;
const EIP3860 = 49_152;
const DEPLOYER_MARGIN = 2_048;
const MARKET_INITCODE_MAX = 23_552;

// Fresh artifacts, always: a stale build/evm would measure last week's code.
const compile = spawnSync(process.execPath, [path.join(ROOT, "scripts/evm/compile.mjs"), "--quiet"], {
  cwd: ROOT,
  encoding: "utf8",
});
if (compile.status !== 0) {
  console.error(compile.stdout + compile.stderr);
  console.error("✗ compile failed — sizes not measured");
  process.exit(1);
}

let failures = 0;
const ok = (cond, msg) => {
  console.log(`  ${cond ? "OK  " : "FAIL"}  ${msg}`);
  if (!cond) failures += 1;
};

function sizes(name) {
  const file = path.join(BUILD, `${name}.json`);
  if (!fs.existsSync(file)) throw new Error(`no artifact for ${name} — is it still under contracts/evm?`);
  const a = JSON.parse(fs.readFileSync(file, "utf8"));
  return {
    runtime: (a.deployedBytecode.length - 2) / 2,
    initcode: (a.bytecode.length - 2) / 2,
    deployedBytecode: a.deployedBytecode,
  };
}

const fmt = (n) => n.toLocaleString("en-US");

console.log("\n── 1. Measured sizes against EIP-170 / EIP-3860 ──");
const TABLE = [
  "SigmaMarket",
  "SigmaMarketDeployer",
  "SigmaLaunchFactory",
  "SigmaMarketLens",
  "SigmaLaunchTokenFactory",
  "SigmaLaunchToken",
  "SigmaBondingCurve",
  // Stage 4: the quote-generic siblings every market migrates into / funds.
  "SigmaPool",
  "SigmaPoolFactory",
  "SigmaBigRed",
  "SigmaBigRedFactory",
  // The thesis escrow and its matching engine (THESIS-BOOK-SPEC.md).
  "SigmaThesisMarkets",
  "SigmaThesisBook",
];
const S = {};
for (const name of TABLE) {
  S[name] = sizes(name);
  const { runtime, initcode } = S[name];
  ok(
    runtime <= EIP170 && initcode <= EIP3860,
    `${name.padEnd(24)} runtime ${fmt(runtime).padStart(6)} B (${fmt(EIP170 - runtime)} free)   initcode ${fmt(initcode).padStart(6)} B (${fmt(EIP3860 - initcode)} free)`
  );
}

console.log("\n── 2. The design's margins ──");
ok(
  S.SigmaMarketDeployer.runtime <= EIP170 - DEPLOYER_MARGIN,
  `SigmaMarketDeployer keeps ≥ ${fmt(DEPLOYER_MARGIN)} B under EIP-170 (has ${fmt(EIP170 - S.SigmaMarketDeployer.runtime)}) — the binding limit: its runtime IS SigmaMarket's creation code`
);
ok(
  S.SigmaMarket.initcode <= MARKET_INITCODE_MAX,
  `SigmaMarket initcode ${fmt(S.SigmaMarket.initcode)} B ≤ ${fmt(MARKET_INITCODE_MAX)} B`
);
ok(
  S.SigmaMarketDeployer.runtime >= S.SigmaMarket.initcode,
  "and the deployer really does carry the market's creation code (runtime ≥ market initcode) — this gate is measuring the right thing"
);
ok(
  S.SigmaLaunchFactory.runtime < S.SigmaMarket.initcode,
  "and the factory's RUNTIME does not (the deployer is created in its constructor, so that code rides in its initcode only)"
);

console.log("\n── 3. No SELFDESTRUCT / DELEGATECALL / CALLCODE ──");
// Walk the runtime as opcodes, skipping PUSH data, with the trailing CBOR
// metadata stripped (its length is the last two bytes). None of these three
// contracts embeds another's creation code, so the whole stripped runtime is
// code.
const FORBIDDEN = { 0xff: "SELFDESTRUCT", 0xf4: "DELEGATECALL", 0xf2: "CALLCODE" };
function forbiddenOps(hex) {
  const code = Buffer.from(hex.replace(/^0x/, ""), "hex");
  const metaLen = code.length >= 2 ? code.readUInt16BE(code.length - 2) + 2 : 0;
  const end = metaLen > 0 && metaLen <= code.length ? code.length - metaLen : code.length;
  const found = new Set();
  for (let i = 0; i < end; i++) {
    const op = code[i];
    if (op >= 0x60 && op <= 0x7f) {
      i += op - 0x5f;
      continue;
    }
    if (FORBIDDEN[op]) found.add(FORBIDDEN[op]);
  }
  return [...found];
}
// The scanner, proved non-vacuous first: PUSH1 0xff is data, the f4 after it
// is a DELEGATECALL, and the two trailing bytes are a zero-length metadata tag.
{
  const probe = forbiddenOps("0x60fff40000");
  ok(
    probe.length === 1 && probe[0] === "DELEGATECALL",
    `scanner self-test: finds DELEGATECALL, skips PUSH data (${JSON.stringify(probe)})`
  );
}
for (const name of [
  "SigmaMarket",
  "SigmaLaunchFactory",
  "SigmaMarketLens",
  "SigmaPool",
  "SigmaBigRed",
  "SigmaThesisMarkets",
  "SigmaThesisBook",
]) {
  const bad = forbiddenOps(S[name].deployedBytecode);
  ok(bad.length === 0, `${name}: ${bad.length === 0 ? "none" : bad.join(", ")}`);
}

if (failures > 0) {
  console.error(`\n✗ ${failures} size check(s) FAILED.`);
  process.exit(1);
}
console.log("\nAll per-token venue size checks passed.");

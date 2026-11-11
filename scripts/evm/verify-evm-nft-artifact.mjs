#!/usr/bin/env node
// verify:evm-nft-artifact — the committed SigmaBasicNFT module IS a fresh
// compile of contracts/evm/SigmaBasicNFT.sol.
//
// ── WHY ──
// The app deploys collections from src/lib/evm/nft/sigmaBasicNftArtifact.ts,
// and the server's deploy verifier accepts a contract only when the creation
// transaction's input starts with that module's bytecode. The source of truth
// is the .sol file; build/evm is gitignored. Without this gate an edit to the
// contract (or to compile.mjs's settings) would leave the app deploying — and
// the server accepting — the PREVIOUS contract while every other gate compiled
// the new one.
//
// ── WHAT IS CHECKED ──
//   1. The module on disk equals, byte for byte, what export-nft-artifact.mjs
//      renders from THIS run's attested compile (ABI, creation bytecode,
//      hashes, solc version).
//   2. Its recorded source hash is the sha256 of the .sol on disk.
//   3. Non-vacuity: the bytecode is real (non-trivial length) and the ABI
//      carries the functions the app calls (mint, claim, splitRoyalty,
//      mintPriceWei, the Minted event) and the 9-argument constructor.
//   4. The fee constants the docs and the e2e proof state are what the source
//      says: PLATFORM_MINT_FEE_BPS = 100, SIGMA_TRADE_FEE_BPS = 100,
//      MAX_ROYALTY_BPS = 500.

import fs from "node:fs";
import path from "node:path";
import { ROOT, artifact, SOLC_VERSION } from "./attest.mjs";
import { NFT_CONTRACT, NFT_MODULE, NFT_SOURCE, renderNftModule, sha256 } from "./nft-artifact-render.mjs";

let failures = 0;
const check = (ok, msg, detail) => {
  if (!ok) failures += 1;
  console.log(`  ${ok ? "OK  " : "FAIL"}  ${msg}${!ok && detail ? `\n        ${detail}` : ""}`);
};

console.log("\n── verify:evm-nft-artifact ──");
const art = artifact(NFT_CONTRACT);
const source = fs.readFileSync(path.join(ROOT, NFT_SOURCE), "utf8");
const sourceHash = sha256(source);
const expected = renderNftModule(art, { sourceHash, solcVersion: SOLC_VERSION });
const modPath = path.join(ROOT, NFT_MODULE);
const onDisk = fs.existsSync(modPath) ? fs.readFileSync(modPath, "utf8") : null;

check(onDisk !== null, `${NFT_MODULE} exists`);
check(
  onDisk === expected,
  `${NFT_MODULE} is byte-identical to a fresh attested compile of ${NFT_SOURCE}`,
  "drifted — regenerate with `node scripts/evm/export-nft-artifact.mjs` and review the diff"
);
check(
  (onDisk ?? "").includes(`SIGMA_BASIC_NFT_SOURCE_HASH = "${sourceHash}"`),
  `and its recorded source hash is the .sol on disk (${sourceHash.slice(0, 12)}…)`
);
check(art.bytecode.length > 10_000, `the creation bytecode is real (${(art.bytecode.length - 2) / 2} bytes)`);
// The runtime check (evmNftVerify.ts verifyEvmNftRuntime) masks ONLY the
// immediates of zero-filled PUSH32s — the immutables. Walk the template
// opcode-aware and require at least one placeholder per immutable the source
// declares (royaltyBps, creator, treasury, maxSupply, mintPriceWei,
// maxPerWallet), and that the template is the compiler's runtime, so the mask
// is neither empty (nothing could deploy-differ) nor covering anything else.
{
  const hex = art.deployedBytecode.slice(2);
  let placeholders = 0;
  for (let i = 0; i < hex.length / 2; ) {
    const op = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
    const n = op >= 0x60 && op <= 0x7f ? op - 0x5f : 0;
    if (op === 0x7f && /^0{64}$/.test(hex.slice(i * 2 + 2, i * 2 + 2 + 64))) placeholders += 1;
    i += 1 + n;
  }
  const declared = (source.match(/\bimmutable\b/g) ?? []).length - (source.match(/\/\/\/[^\n]*\bimmutable\b/g) ?? []).length;
  check(
    placeholders >= declared && declared >= 6,
    `the runtime template carries ${placeholders} zero PUSH32 immutable slots for ${declared} declared immutables`
  );
}
const fnNames = new Set(art.abi.filter((x) => x.type === "function").map((x) => x.name));
for (const fn of ["mint", "claim", "splitRoyalty", "mintPriceWei", "claimable", "totalMinted", "creator", "treasury", "royaltyBps", "maxSupply", "baseURI", "unsplitRoyalty", "totalRoyaltyBps"]) {
  check(fnNames.has(fn), `the ABI carries ${fn}()`);
}
check(
  art.abi.some((x) => x.type === "event" && x.name === "Minted" && x.inputs.length === 3),
  "the ABI carries the Minted(to, tokenId, pricePaid) event the mints route decodes"
);
const ctor = art.abi.find((x) => x.type === "constructor");
check(
  !!ctor && ctor.inputs.map((i) => i.type).join(",") === "string,string,string,address,address,uint256,uint256,uint256,uint16",
  "the constructor is (name, symbol, baseURI, creator, treasury, maxSupply, mintPriceWei, maxPerWallet, royaltyBps)",
  ctor ? ctor.inputs.map((i) => i.type).join(",") : "no constructor"
);
// The hook's hand-written call ABI must agree with the compiled one: a wrong
// input list encodes a selector the contract does not have, and the mint
// reverts with no data.
{
  const hookSrc = fs.readFileSync(path.join(ROOT, "src/lib/evm/nft/useEvmNftCollection.ts"), "utf8");
  const block = /const NFT_CALL_ABI = \[([\s\S]*?)\] as const;/.exec(hookSrc)?.[1] ?? "";
  const entries = [...block.matchAll(/\{ type: "function", name: "(\w+)", stateMutability: "(\w+)", inputs: \[([^\]]*)\]/g)];
  check(entries.length >= 8, `useEvmNftCollection.ts NFT_CALL_ABI parsed (${entries.length} functions)`);
  for (const [, name, mut, inputs] of entries) {
    const types = [...inputs.matchAll(/type: "(\w+)"/g)].map((m) => m[1]).join(",");
    const compiled = art.abi.find((x) => x.type === "function" && x.name === name);
    const ctypes = compiled ? compiled.inputs.map((i) => i.type).join(",") : null;
    check(
      !!compiled && ctypes === types && compiled.stateMutability === mut,
      `  hook ABI ${name}(${types}) ${mut} matches the compiled contract`,
      compiled ? `compiled ${name}(${ctypes}) ${compiled.stateMutability}` : "no such function"
    );
  }
}
const constant = (name) => new RegExp(`uint16 public constant ${name} = (\\d+);`).exec(source)?.[1];
check(constant("PLATFORM_MINT_FEE_BPS") === "100", "PLATFORM_MINT_FEE_BPS = 100 (1% of the mint price to the treasury)");
check(constant("SIGMA_TRADE_FEE_BPS") === "100", "SIGMA_TRADE_FEE_BPS = 100 (Sigma's leg of the declared royalty)");
check(constant("MAX_ROYALTY_BPS") === "500", "MAX_ROYALTY_BPS = 500 (the creator's 0–5% ceiling)");

if (failures > 0) {
  console.error(`\n✗ verify:evm-nft-artifact — ${failures} failure(s)\n`);
  process.exit(1);
}
console.log("\n✓ verify:evm-nft-artifact — the app deploys exactly the contract in the tree\n");

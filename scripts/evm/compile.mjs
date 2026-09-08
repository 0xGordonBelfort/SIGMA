#!/usr/bin/env node
// Compile the EVM contracts with solc-js and write artifacts to build/evm/.
//
// WHY solc-js AND NOT HARDHAT/FOUNDRY
//   This repo had no Solidity toolchain at all before this branch. solc-js is a
//   single dev dependency with no native binary, no config file, and no global
//   install step, so `npm run compile:evm` works on a fresh clone and in CI
//   without asking anyone to curl an installer. Artifacts (abi + bytecode) are
//   what the deploy script and the TS adapter consume; nothing else is needed.
//
// Usage: node scripts/evm/compile.mjs [--quiet]

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

import { refuseIfTreeIsUnderTest } from "./tree-under-test.mjs";

const require = createRequire(import.meta.url);
const solc = require("solc");

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

// ⚠️ DEFER IF THE ATTESTATION GATE OWNS THE TREE. Without this, running
// `npm run compile:evm` while that gate is mid-run hits its deliberately
// planted duplicate-name contract and reports "two contracts are both named
// SigmaPool" — true of what it read, false about the repo.
refuseIfTreeIsUnderTest();
const SRC_DIR = path.join(ROOT, "contracts/evm");
const OUT_DIR = path.join(ROOT, "build/evm");
const QUIET = process.argv.includes("--quiet");

/** Every .sol under contracts/evm, recursively. */
function collect(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...collect(full));
    else if (entry.name.endsWith(".sol")) out.push(full);
  }
  return out;
}

const sources = {};
for (const file of collect(SRC_DIR)) {
  const key = path.relative(ROOT, file);
  sources[key] = { content: fs.readFileSync(file, "utf8") };
}

if (Object.keys(sources).length === 0) {
  console.error("No .sol files found under contracts/evm");
  process.exit(1);
}

// Resolve @openzeppelin/... and relative imports out of node_modules / disk.
function findImport(importPath) {
  const candidates = [
    path.join(ROOT, "node_modules", importPath),
    path.join(ROOT, importPath),
    path.join(SRC_DIR, importPath),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return { contents: fs.readFileSync(candidate, "utf8") };
    }
  }
  return { error: `File not found: ${importPath}` };
}

const input = {
  language: "Solidity",
  sources,
  settings: {
    optimizer: { enabled: true, runs: 200 },
    // The Trade event carries ten fields, which overflows the legacy codegen's
    // 16-slot stack in `sell`. viaIR is the documented fix and is required, not
    // cosmetic: without it the contract does not compile at all.
    viaIR: true,
    // Robinhood Chain is an Arbitrum Orbit L2. Orbit chains track upstream
    // Arbitrum Nitro, which supports the Shanghai opcode set; `paris` is chosen
    // deliberately to avoid emitting PUSH0, which some Orbit deployments and
    // several EVM tooling paths still reject.
    evmVersion: "paris",
    outputSelection: {
      "*": { "*": ["abi", "evm.bytecode.object", "evm.deployedBytecode.object", "metadata"] },
    },
  },
};

const output = JSON.parse(solc.compile(JSON.stringify(input), { import: findImport }));

const errors = (output.errors ?? []).filter((e) => e.severity === "error");
const warnings = (output.errors ?? []).filter((e) => e.severity === "warning");

if (!QUIET) {
  for (const w of warnings) console.warn(w.formattedMessage ?? w.message);
}
if (errors.length > 0) {
  for (const e of errors) console.error(e.formattedMessage ?? e.message);
  console.error(`\nsolc failed with ${errors.length} error(s).`);
  process.exit(1);
}

// ── THE ATTESTATION MANIFEST ──
// SHA-256 of every source that went into this build, plus the hash of each
// artifact's deployed bytecode. scripts/evm/attest.mjs recomputes the source
// hashes before a harness runs and REFUSES on any mismatch.
//
// ⚠️ BUILT FROM `output.contracts`, NOT FROM A DIRECTORY LISTING.
// This scanned OUT_DIR — which meant a stale artifact left behind by an earlier
// build (a contract since renamed or deleted) was hashed INTO the manifest and
// then "verified" against that same hash at load. The load-time guard was
// comparing a value to itself, and a harness could run last week's bytecode
// while printing "attested against bytecode compiled by THIS run". Recording
// only what solc actually emitted on THIS invocation is what makes that guard
// mean something.
//
// Stale files are deliberately NOT deleted: nothing here removes anything from
// disk. They are simply absent from the manifest, so attest.mjs refuses to load
// them — which is the property that matters, achieved without a delete.
const manifest = {
  solcVersion: solc.version(),
  builtFrom: {},
  artifacts: {},
};
const sha = (buf) => crypto.createHash("sha256").update(buf).digest("hex");
for (const key of Object.keys(sources)) {
  manifest.builtFrom[key] = sha(sources[key].content);
}

fs.mkdirSync(OUT_DIR, { recursive: true });
/** contract name -> the source that emitted it, to catch collisions. */
const emittedFrom = new Map();
let written = 0;
for (const [file, contracts] of Object.entries(output.contracts ?? {})) {
  // Only emit artifacts for our own sources, not the OZ files pulled in.
  if (!file.startsWith("contracts/evm/")) continue;
  for (const [name, c] of Object.entries(contracts)) {
    const artifact = {
      contractName: name,
      sourceName: file,
      abi: c.abi,
      bytecode: `0x${c.evm.bytecode.object}`,
      deployedBytecode: `0x${c.evm.deployedBytecode.object}`,
    };
    // ⚠️ A NAME COLLISION IS A BUILD ERROR, NOT SOMETHING TO ACCOMMODATE.
    // Artifacts are written to `${name}.json` and recorded as
    // manifest.artifacts[name] — by CONTRACT NAME, ignoring sourceName. Two
    // contracts sharing a name anywhere under contracts/evm collapsed into ONE
    // file, and because the manifest hash was overwritten in the same loop
    // iteration, the load-time guard compared the survivor against the
    // survivor's own hash and passed. A shadow contracts/evm/mocks/SigmaPool.sol
    // with different fee legs was enough: every harness check went green and
    // both still printed "Attested against bytecode compiled by THIS run".
    //
    // Refusing is the only safe answer. Picking a winner silently is how the
    // attestation lied, and mangling the filename would just move the problem
    // into whichever name the harnesses ask for.
    if (emittedFrom.has(name)) {
      console.error(
        `\n✗ COMPILE REFUSED — two contracts are both named "${name}":\n` +
          `   ${emittedFrom.get(name)}\n   ${file}\n` +
          "   Artifacts are keyed by contract name, so one would silently\n" +
          "   overwrite the other and the attestation would verify the survivor\n" +
          "   against itself. Rename one.\n"
      );
      process.exit(1);
    }
    emittedFrom.set(name, file);
    fs.writeFileSync(path.join(OUT_DIR, `${name}.json`), `${JSON.stringify(artifact, null, 2)}\n`);
    manifest.artifacts[name] = {
      bytecodeSha256: sha(artifact.deployedBytecode),
      // ⚠️ THE CREATION BYTECODE TOO. The load-time guard hashed only
      // `deployedBytecode` — the RUNTIME code — so an artifact whose
      // CONSTRUCTOR had been swapped passed every check. A deploy script reads
      // `bytecode` (creation), not `deployedBytecode`, so the one field the
      // deploy actually sends was the one field nothing covered: constructor
      // logic, and any immutable it plants, were unattested.
      creationBytecodeSha256: sha(artifact.bytecode),
      // Recorded so a later reader can see WHICH source produced this artifact,
      // and so attest.mjs can refuse one whose source has moved.
      sourceName: file,
    };
    const sizeKb = (c.evm.deployedBytecode.object.length / 2 / 1024).toFixed(2);
    if (!QUIET) console.log(`  ${name.padEnd(26)} ${sizeKb} KB deployed`);
    written += 1;
  }
}

fs.writeFileSync(path.join(OUT_DIR, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);

console.log(
  `solc ${solc.version()} — ${written} artifact(s) -> build/evm/  (${warnings.length} warning(s))`
);

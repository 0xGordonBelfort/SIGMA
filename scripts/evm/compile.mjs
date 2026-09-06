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
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const solc = require("solc");

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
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

fs.mkdirSync(OUT_DIR, { recursive: true });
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
    fs.writeFileSync(path.join(OUT_DIR, `${name}.json`), `${JSON.stringify(artifact, null, 2)}\n`);
    const sizeKb = (c.evm.deployedBytecode.object.length / 2 / 1024).toFixed(2);
    if (!QUIET) console.log(`  ${name.padEnd(26)} ${sizeKb} KB deployed`);
    written += 1;
  }
}

console.log(`solc ${solc.version()} — ${written} artifact(s) -> build/evm/  (${warnings.length} warning(s))`);

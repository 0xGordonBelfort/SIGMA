#!/usr/bin/env node
// Prove the harness REFUSES rather than merely claiming it would.
//
// ── WHY THIS EXISTS ──
// harness-fee-split.mjs now compiles from source and refuses on a mismatch.
// That is exactly the kind of guard that can be written, look right, and never
// actually fire — which is the failure this branch has hit repeatedly: a check
// that passes for the wrong reason is worse than no check.
//
// So this drives the refusal path for real. It temporarily breaks a contract,
// runs the harness, and requires a NON-ZERO exit with the refusal message. Then
// it restores the file and confirms the harness passes again — because a guard
// that refuses everything is no more useful than one that refuses nothing.
//
// The source file is restored in a `finally`, so an interrupt cannot leave the
// tree broken.
//
// Usage: node scripts/evm/verify-attestation.mjs

import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
// EVERY harness that makes an execution claim, not just the first one. They
// share one attestation root (scripts/evm/attest.mjs), and "the root is
// imported everywhere" is a claim that has to be tested per importer — a
// harness that forgot the import would still print its own confident footer.
const HARNESSES = [
  "scripts/evm/harness-fee-split.mjs",
  "scripts/evm/harness-bigred-latch.mjs",
].map((rel) => ({ rel, abs: path.join(ROOT, rel) }));
const VICTIM = path.join(ROOT, "contracts/evm/SigmaLaunchToken.sol");

let failures = 0;
const check = (ok, msg, detail) => {
  if (!ok) failures += 1;
  console.log(`  ${ok ? "OK  " : "FAIL"}  ${msg}${!ok && detail ? `\n        ${detail}` : ""}`);
};

const runHarness = (h) =>
  spawnSync(process.execPath, [h.abs], { cwd: ROOT, encoding: "utf8" });

const original = fs.readFileSync(VICTIM, "utf8");

try {
  console.log("\n── 1. Every harness passes on an intact tree ──");
  for (const h of HARNESSES) {
    const before = runHarness(h);
    check(before.status === 0, `${h.rel} exits 0`);
    check(/BY EXECUTION/.test(before.stdout), "  and only then claims an execution attestation");
    check(
      /BY SOURCE/.test(before.stdout),
      "  while naming what it did NOT execute — Solana has no in-process VM here"
    );
  }

  console.log("\n── 2. Every harness REFUSES when the contracts do not compile ──");
  // A syntax error the compiler must reject. If a harness were still loading
  // stale artifacts, this run would sail through on the previous build.
  fs.writeFileSync(VICTIM, `${original}\nthis is not solidity;\n`);
  for (const h of HARNESSES) {
    const broken = runHarness(h);
    check(broken.status !== 0, `${h.rel} exits non-zero on broken source (got ${broken.status})`);
    check(
      /ATTESTATION REFUSED/.test(broken.stderr + broken.stdout),
      "  and says REFUSED rather than reporting a pass"
    );
    check(!/BY EXECUTION/.test(broken.stdout), "  and makes no execution claim on the way out");
  }
} finally {
  fs.writeFileSync(VICTIM, original);
}

console.log("\n── 3. The tree is restored and every harness passes again ──");
for (const h of HARNESSES) {
  const after = runHarness(h);
  check(after.status === 0, `${h.rel} exits 0 again`);
  check(
    /Attested against bytecode compiled by THIS run/.test(after.stdout),
    "  and attests against bytecode from that very run"
  );
}

console.log("\n── 4. A stale artifact cannot pass itself off as this run's ──");
// The manifest used to be built by LISTING build/evm, so an artifact left
// behind by an earlier build was hashed into the manifest and then compared
// against that same hash at load: guard #3 checking a value against itself. A
// contract renamed or deleted left its old bytecode loadable while both
// harnesses printed "attested against bytecode compiled by THIS run".
//
// This plants exactly that: an artifact for a contract no .sol defines.
const GHOST = path.join(ROOT, "build/evm/GhostContract.json");
try {
  fs.writeFileSync(
    GHOST,
    `${JSON.stringify(
      {
        contractName: "GhostContract",
        sourceName: "contracts/evm/DoesNotExist.sol",
        abi: [],
        bytecode: "0x00",
        deployedBytecode: "0xdeadbeef",
      },
      null,
      2
    )}\n`
  );
  const probe = spawnSync(
    process.execPath,
    ["-e", 'import("./scripts/evm/attest.mjs").then((m) => { m.artifact("GhostContract"); })'],
    { cwd: ROOT, encoding: "utf8" }
  );
  const out = probe.stdout + probe.stderr;
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, "build/evm/manifest.json"), "utf8"));
  check(
    !Object.prototype.hasOwnProperty.call(manifest.artifacts, "GhostContract"),
    "a stale artifact is NOT written into the manifest by the compile"
  );
  check(/ATTESTATION REFUSED/.test(out), "and loading it is REFUSED", out.slice(0, 200));
} finally {
  // Only the file this check just created, in the gitignored build directory.
  if (fs.existsSync(GHOST)) fs.unlinkSync(GHOST);
}

console.log("\n── 5. Two contracts with one name are REFUSED, not silently merged ──");
// Artifacts are written to `${name}.json` and keyed by contract NAME, so a
// second contract with the same name anywhere under contracts/evm overwrote the
// first — and the manifest hash was overwritten in the same loop iteration, so
// the load-time guard compared the survivor against ITSELF and passed. A shadow
// pool with different fee legs made every harness check go green while both
// still printed "Attested against bytecode compiled by THIS run".
const SHADOW_DIR = path.join(ROOT, "contracts/evm/mocks");
const SHADOW = path.join(SHADOW_DIR, "SigmaPool.sol");
try {
  fs.mkdirSync(SHADOW_DIR, { recursive: true });
  fs.writeFileSync(
    SHADOW,
    fs
      .readFileSync(path.join(ROOT, "contracts/evm/SigmaPool.sol"), "utf8")
      .replace("uint16 public constant CREATOR_FEE_BPS = 35;", "uint16 public constant CREATOR_FEE_BPS = 5;")
      .replace("uint16 public constant HOUSE_FEE_BPS = 65;", "uint16 public constant HOUSE_FEE_BPS = 95;")
  );
  const compiled = spawnSync(process.execPath, [path.join(ROOT, "scripts/evm/compile.mjs")], {
    cwd: ROOT,
    encoding: "utf8",
  });
  check(compiled.status !== 0, `the compile REFUSES a duplicate name (exit ${compiled.status})`);
  check(
    /COMPILE REFUSED — two contracts are both named "SigmaPool"/.test(compiled.stdout + compiled.stderr),
    "and names both sources rather than picking a winner"
  );
  const h = runHarness(HARNESSES[1]);
  check(h.status !== 0, "and no harness can then run at all");
  check(
    !/BY EXECUTION/.test(h.stdout),
    "so nothing claims an execution attestation against a shadowed artifact"
  );
} finally {
  // Only the directory this check created.
  if (fs.existsSync(SHADOW)) fs.unlinkSync(SHADOW);
  if (fs.existsSync(SHADOW_DIR)) fs.rmdirSync(SHADOW_DIR);
}
// Leave the tree compiled, so a later run does not inherit a refused build.
spawnSync(process.execPath, [path.join(ROOT, "scripts/evm/compile.mjs"), "--quiet"], { cwd: ROOT });

console.log(
  failures === 0
    ? "\nThe attestation root refuses when it should, and only then.\n"
    : `\n${failures} check(s) FAILED.\n`
);
process.exit(failures === 0 ? 0 : 1);

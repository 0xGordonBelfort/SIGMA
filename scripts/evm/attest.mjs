// THE ATTESTATION ROOT — compile from source, then prove we ran what we built.
//
// ── WHY THIS IS A MODULE AND NOT A COPY ──
// Two harnesses now make execution claims (harness-fee-split, harness-bigred-latch)
// and more will follow. A copied attestation root is the "two writers, one
// column" shape this branch keeps finding: the copies drift, one keeps checking
// while the other quietly stops, and the output of both still says "attested".
// One implementation, imported.
//
// `verify:all` used to run neither compile nor hash check: the harness loaded
// whatever JSON happened to be in build/evm, so a contract edit could pass every
// gate against the PREVIOUS version's bytecode with nothing looking wrong.
//
// Three guards now stand between "ran" and "attested", and each closes a
// different hole — stated precisely, because overstating them is the same
// mistake in a new coat:
//   1. COMPILE FIRST, from this process. Not an npm-script sibling that can be
//      reordered or dropped — that is exactly how the hole appeared. THIS IS
//      THE GUARD THAT DOES THE REAL WORK.
//   2. VERIFY THE MANIFEST against the sources on disk. The compile in step 1
//      just wrote both sides, so this is narrow: it catches a source edited
//      mid-run, not much more. Saying so rather than dressing it up.
//   3. HASH EACH ARTIFACT AT LOAD against what this run built — that catches an
//      artifact swapped between the compile and the read.
//
// scripts/evm/verify-attestation.mjs drives the refusal path for real, on every
// harness that imports this, so none of the above is taken on trust.

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

const sha = (b) => crypto.createHash("sha256").update(b).digest("hex");

// ── DO NOT READ A TREE ANOTHER PROCESS IS DELIBERATELY BREAKING ──
// verify-attestation.mjs proves the refusal path by writing invalid Solidity
// into contracts/evm and putting it back. Any harness that compiles during that
// window sees the broken tree and reports "ATTESTATION REFUSED" — which is
// true of what it read and false about the repo. MEASURED: with that gate
// looping in one shell and harness-fee-split.mjs in another, 12 of 28 harness
// runs failed. A locked-out run must SAY SO rather than blame the contracts.
//
// The lock is only honoured while its owner is alive; the gate itself clears a
// dead owner's lock (see verify-attestation.mjs).
function refuseIfTreeIsUnderTest() {
  const lock = path.join(ROOT, "build/evm/.attestation.lock");
  if (!fs.existsSync(lock)) return;
  const pid = Number(fs.readFileSync(lock, "utf8").trim());
  if (!Number.isInteger(pid) || pid <= 0) return;
  // Our own gate's children must run — that is the whole point of the gate.
  if (pid === process.pid || pid === process.ppid) return;
  try {
    process.kill(pid, 0);
  } catch {
    return; // owner is gone; the tree is nobody's
  }
  console.error(
    "\n✗ ATTESTATION DEFERRED — scripts/evm/verify-attestation.mjs is running\n" +
      `   (pid ${pid}). It breaks contracts/evm on purpose and puts them back, so\n` +
      "   anything compiled right now would be attested against a tree that is\n" +
      "   invalid BY DESIGN for a few seconds. This is NOT a finding about the\n" +
      "   contracts. Wait for that run to finish, then re-run.\n"
  );
  process.exit(2);
}

function compileAndVerify() {
  refuseIfTreeIsUnderTest();
  const r = spawnSync(process.execPath, [path.join(ROOT, "scripts/evm/compile.mjs"), "--quiet"], {
    cwd: ROOT,
    encoding: "utf8",
  });
  if (r.status !== 0) {
    console.error("\n✗ ATTESTATION REFUSED — the contracts do not compile.\n");
    console.error(r.stdout || "", r.stderr || "");
    process.exit(1);
  }
  const manifestPath = path.join(ROOT, "build/evm/manifest.json");
  if (!fs.existsSync(manifestPath)) {
    console.error("\n✗ ATTESTATION REFUSED — compile produced no manifest.\n");
    process.exit(1);
  }
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  const drifted = [];
  for (const [rel, hash] of Object.entries(manifest.builtFrom)) {
    const abs = path.join(ROOT, rel);
    if (!fs.existsSync(abs) || sha(fs.readFileSync(abs, "utf8")) !== hash) drifted.push(rel);
  }
  if (drifted.length > 0) {
    console.error(
      `\n✗ ATTESTATION REFUSED — bytecode does not match source:\n   ${drifted.join("\n   ")}\n`
    );
    process.exit(1);
  }
  return manifest;
}

export const MANIFEST = compileAndVerify();
export const SOLC_VERSION = MANIFEST.solcVersion;

/** Load an artifact, refusing anything this run did not build. */
export const artifact = (n) => {
  const p = path.join(ROOT, `build/evm/${n}.json`);
  if (!fs.existsSync(p)) {
    console.error(`\n✗ ATTESTATION REFUSED — missing artifact ${n}.json\n`);
    process.exit(1);
  }
  const art = JSON.parse(fs.readFileSync(p, "utf8"));
  const entry = MANIFEST.artifacts[n];
  if (!entry || entry.bytecodeSha256 !== sha(art.deployedBytecode)) {
    console.error(`\n✗ ATTESTATION REFUSED — ${n}.json is not the artifact this run built.\n`);
    process.exit(1);
  }
  // ⚠️ AND THE CREATION BYTECODE. The check above covers only the RUNTIME code,
  // so an artifact whose CONSTRUCTOR was swapped passed — and a deploy script
  // sends `bytecode` (creation), not `deployedBytecode`. The one field the
  // deploy actually transmits was the one field nothing verified: constructor
  // logic, and any immutable it plants, were unattested.
  if (entry.creationBytecodeSha256 && entry.creationBytecodeSha256 !== sha(art.bytecode)) {
    console.error(
      `\n✗ ATTESTATION REFUSED — ${n}.json's CREATION bytecode is not this run's ` +
        `(the constructor differs, even though the deployed code matches).\n`
    );
    process.exit(1);
  }
  // The SOURCE must match too. The hash alone proves the bytecode is this run's;
  // it does not prove it came from the file the harness thinks it did, and
  // artifacts are keyed by contract NAME. compile.mjs now refuses a name
  // collision outright, and this is the second lock on the same door.
  if (entry.sourceName && art.sourceName !== entry.sourceName) {
    console.error(
      `\n✗ ATTESTATION REFUSED — ${n}.json came from ${art.sourceName}, ` +
        `but this run built it from ${entry.sourceName}.\n`
    );
    process.exit(1);
  }
  return art;
};

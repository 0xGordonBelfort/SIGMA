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

function compileAndVerify() {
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

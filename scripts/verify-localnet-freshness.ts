#!/usr/bin/env node
// The localnet suite must have run against the CURRENT program ids.
//
// ── THE GAP THIS CLOSES ──
// On 2026-09-23 the launchpad's `declare_id!` moved for the Phase I devnet
// deploy. Two things broke immediately and NEITHER was visible to a fast gate:
//   - test-localnet.sh loaded the .so at the old address, so the suite could
//     not load the program at all — 0 tests ran;
//   - sigma-dex still pinned the old id for its seed_pool authorisation, which
//     would have rejected `migrate` for any market that graduated.
// `cargo check` compiles both happily. `verify:all` never compared them. The
// only thing that could see either was the localnet suite, and the process for
// running it was "remember to".
//
// So the suite now STAMPS the ids it validated (scripts/localnet-validated.json,
// on success, on a full run only) and this gate compares the stamp against the
// live declare_id!s. Move an id without re-running the suite and verify:all
// goes red, naming the program.
//
// ⚠️ WHAT IT PROVES, EXACTLY. That a full localnet run validated THESE IDS. It
// does NOT prove the current source passes — any other change since the stamp
// is unverified by it. This is a staleness check on one specific, historically
// expensive axis, not a substitute for running the suite.
//
// Usage: npx tsx scripts/verify-localnet-freshness.ts

import fs from "node:fs";
import path from "node:path";
const ROOT = path.resolve(__dirname, "..");
let failures = 0;
const check = (ok: boolean, msg: string, detail?: string) => {
  console.log(`  ${ok ? "OK  " : "FAIL"}  ${msg}`);
  if (!ok) { failures += 1; if (detail) console.log(`        ${detail}`); }
};

const STAMP = "scripts/localnet-validated.json";
const stampPath = path.join(ROOT, STAMP);

console.log("\n── The localnet suite ran against today's program ids ──");
if (!fs.existsSync(stampPath)) {
  check(false, `${STAMP} exists`,
    "no stamp: run `npm run test:anchor` (a full run) to create one. A missing " +
      "stamp is not a pass — it means no localnet run has certified these ids.");
} else {
  const stamp = JSON.parse(fs.readFileSync(stampPath, "utf8"));
  check(stamp.fullSuite === true, "and it records a FULL suite run",
    "a partial run must never stamp; delete it and re-run the whole suite");
  const names: string[] = Object.keys(stamp.programs ?? {});
  check(names.length >= 4, `and it covers ${names.length} program(s)`,
    "fewer programs than the workspace has — the stamp is from an older layout");

  const drifted: string[] = [];
  for (const n of names) {
    const idlPath = path.join(ROOT, `target/idl/${n}.json`);
    if (!fs.existsSync(idlPath)) continue; // not built here; nothing to compare
    const live = JSON.parse(fs.readFileSync(idlPath, "utf8")).address as string;
    if (live && live !== stamp.programs[n]) {
      drifted.push(`${n}: validated ${stamp.programs[n]}, now ${live}`);
    }
  }
  check(drifted.length === 0,
    "and every program id matches the one the suite validated",
    drifted.join("; ") + " — re-run `npm run test:anchor` before trusting anything else");
  console.log(`        stamped ${stamp.validatedAt}`);
}

console.log(
  "\n  ⚠ STALENESS ON ONE AXIS ONLY. A green run means a full localnet suite\n" +
    "    certified THESE IDS. It says nothing about source changed since.\n"
);
console.log(failures === 0 ? "Localnet stamp is current.\n" : `${failures} check(s) FAILED.\n`);
process.exit(failures === 0 ? 0 : 1);

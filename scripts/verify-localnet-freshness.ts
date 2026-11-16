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
  // ⚠️ AND "FULL" MEANT "NO FILE ARGUMENT", NOT "EVERY SPEC RAN". The stamp's
  // boolean is set when test-localnet.sh is invoked without a target, which is
  // true of a run where tests/big-red.ts:86 skipped twelve specs because
  // BIGRED_FIRING was unset — the entire graduate → migrate → execute_big_red
  // path, and the only runtime coverage Big Red has. This gate then reported "a
  // FULL suite run" over it.
  //
  // Not promoted to a failure: running the firing path on every localnet
  // invocation is a deliberate cost decision that predates this check, and
  // flipping it here would make `verify:all` red on a correct run. Reported
  // instead, with the exact number, so "full" cannot be read as "complete". An
  // older stamp has neither field — that is stated rather than defaulted to zero,
  // because a missing count and a count of zero are the distinction this whole
  // file exists to keep.
  if (typeof stamp.pendingSpecs !== "number" || typeof stamp.firingSuites !== "boolean") {
    console.log(
      "        ····  this stamp predates spec accounting — it records no pending count, so\n" +
        "              how many specs actually ran is UNKNOWN. Re-run `npm run test:anchor`."
    );
  } else {
    console.log(
      `        ${stamp.passingSpecs ?? "?"} passing, ${stamp.pendingSpecs} pending; ` +
        `firing suites ${stamp.firingSuites ? "RAN" : "SKIPPED"}`
    );
    if (stamp.pendingSpecs > 0) {
      console.log(
        `        ····  ${stamp.pendingSpecs} spec(s) did not run, so "full" here means every spec\n` +
          "              FILE was targeted — not that every spec executed." +
          (stamp.firingSuites
            ? ""
            : " Set BIGRED_FIRING=1 to\n              include graduate → migrate → execute_big_red.")
      );
    }
  }
  const names: string[] = Object.keys(stamp.programs ?? {});
  check(names.length >= 4, `and it covers ${names.length} program(s)`,
    "fewer programs than the workspace has — the stamp is from an older layout");

  // ⚠️ AND IT ITERATED ONLY THE NAMES ALREADY IN THE STAMP. A program added
  // to the localnet suite after the last stamp was simply not there to be
  // compared, so this printed "current" over a stamp that had never seen it:
  // on 2026-11-15 a stamp from 2026-10-18 listed nine programs while
  // test-localnet.sh loaded twelve (sigma_zerocap, sigma_nft_auction and
  // sigma_fee_sharing had never been certified). The suite's own PROGRAM_NAMES
  // is the list of what a full run loads, so every name on it must be
  // stamped. Never hand-edit or `--record` the stamp to satisfy this — only
  // a full `npm run test:anchor` writes it.
  const SUITE = "scripts/test-localnet.sh";
  const suiteNames = (/^PROGRAM_NAMES=\(([^)]*)\)/m.exec(fs.readFileSync(path.join(ROOT, SUITE), "utf8"))?.[1] ?? "")
    .split(/\s+/)
    .filter(Boolean);
  const unstamped = suiteNames.filter((n) => !names.includes(n));
  check(suiteNames.length > 0 && unstamped.length === 0,
    `and every one of the ${suiteNames.length} program(s) ${SUITE} loads (PROGRAM_NAMES) is in the stamp`,
    suiteNames.length === 0
      ? `could not read PROGRAM_NAMES=(…) from ${SUITE}; if the line was reshaped, update this gate`
      : `never certified by a full localnet run: ${unstamped.join(", ")} — run \`npm run test:anchor\` (a full run re-stamps); do NOT edit ${STAMP} by hand`);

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

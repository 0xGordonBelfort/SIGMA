#!/usr/bin/env node
// sigma-dex's LAUNCHPAD_PROGRAM_ID must equal the launchpad's declare_id.
//
// ── WHY THIS IS NOT COVERED BY ANYTHING ELSE ──
// They live in different crates. `cargo check` compiles both happily whatever
// they say; the IDLs are generated per-program and never compared; verify:all
// had no cross-program id check at all. The constant's own docblock says "MUST
// match the launchpad's declare_id" — a claim in a comment, which is the class
// of claim this repo keeps finding broken.
//
// ── WHAT BREAKS WHEN THEY DISAGREE, AND WHEN ──
// sigma-dex gates `seed_pool` with `seeds::program = LAUNCHPAD_PROGRAM_ID`, so
// only a market PDA derived under that id may seed a pool. If the launchpad
// moves and the DEX does not, every instruction still works — create, buy,
// sell — right up until a market GRADUATES. Then `migrate` is rejected, on a
// one-shot path, for a market that is already finalized. The gap between the
// mistake and the symptom is the whole problem.
//
// Usage: npx tsx scripts/verify-launchpad-id-parity.ts

import fs from "node:fs";
import path from "node:path";
const ROOT = path.resolve(__dirname, "..");
const read = (p: string) => fs.readFileSync(path.join(ROOT, p), "utf8");
let failures = 0;
const check = (ok: boolean, msg: string, detail?: string) => {
  console.log(`  ${ok ? "OK  " : "FAIL"}  ${msg}`);
  if (!ok) { failures += 1; if (detail) console.log(`        ${detail}`); }
};

const lpSrc = read("programs/sigma-launchpad/src/lib.rs");
const dexSrc = read("programs/sigma-dex/src/constants.rs");

const declared = /declare_id!\("([1-9A-HJ-NP-Za-km-z]{32,44})"\)/.exec(lpSrc)?.[1] ?? null;
const pinned = /pub const LAUNCHPAD_PROGRAM_ID: Pubkey\s*=\s*pubkey!\("([1-9A-HJ-NP-Za-km-z]{32,44})"\)/.exec(dexSrc)?.[1] ?? null;

console.log("\n── The DEX's pinned launchpad id tracks the launchpad ──");
check(declared !== null, "the launchpad's declare_id is readable", "declare_id! not found");
check(pinned !== null, "and sigma-dex's LAUNCHPAD_PROGRAM_ID is readable", "constant not found");
console.log(`        launchpad declare_id      : ${declared}`);
console.log(`        sigma-dex LAUNCHPAD_PROGRAM_ID: ${pinned}`);
check(
  declared !== null && pinned !== null && declared === pinned,
  "and the two are the SAME id",
  "they disagree — a graduating market's migrate CPI will be rejected by " +
    "seeds::program, on a one-shot path, long after the edit that caused it"
);
// Non-vacuity: both patterns must actually match something, or equality of two
// nulls would read as agreement.
check(
  /declare_id!\("[1-9A-HJ-NP-Za-km-z]{32,44}"\)/.test('declare_id!("G9EfRXpp8vioiwqPffEfYaiMggr4F2CAB2iAwrMUzc8c")'),
  "and the declare_id pattern matches a real declaration"
);
console.log(
  failures === 0 ? "\nThe DEX and the launchpad agree on the launchpad's id.\n"
                 : `\n${failures} check(s) FAILED.\n`
);
process.exit(failures === 0 ? 0 : 1);

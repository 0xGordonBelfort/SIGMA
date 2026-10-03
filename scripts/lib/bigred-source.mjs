// ONE resolver for the Big Red Rust source, for every gate that reads it.
//
// ── WHY THIS EXISTS ──
// Four artifacts read `programs/sigma-launchpad-bigred/**` directly, with no
// existsSync guard between them:
//
//     verify:stripper    step  2 of 21   (fixture table)
//     verify:fork-parity step  6 of 21   (its whole thesis — see below)
//     verify:bigred      step  9 of 21   (the Rust rails)
//     harness:bigred     step 19 of 21   (the depth clamp)
//
// `npm run verify:all` is a fail-fast `&&` chain, so the moment that crate is
// deleted the FIRST of them throws on an unguarded readFileSync and **nothing
// downstream runs** — including every EVM gate, which is most of the suite's
// real execution coverage. The build would go dark at step 2 and stay dark,
// and the failure would look like a stripper bug rather than a missing crate.
//
// The fork crate IS scheduled for deletion: docs/custom-pairs-plan.md Phase C
// merges Big Red INTO `programs/sigma-launchpad` and deploys at the original
// program id, because Anchor pins `declare_id!` into the binary and there is no
// artifact that can sit at both ids. So these paths are not stable and the
// gates must stop hard-coding them.
//
// ── WHAT THIS RESOLVES, AND WHAT IT DELIBERATELY DOES NOT ──
// It answers ONE question: which crate currently carries the Big Red Rust. It
// does NOT paper over an absence — if neither crate has it, every caller fails
// loudly with both candidate paths named. A gate that silently skips when its
// subject vanishes is worse than one that throws, because it goes green while
// asserting nothing, and that is the specific failure this repo keeps finding.
//
// ── WHY DETECTION, NOT A CONSTANT ──
// A constant would have to be edited in the same commit that moves the code,
// by someone who may not know these four gates exist. Detection means the merge
// commit moves the source and the gates follow it with no edit at all — and if
// the merge is done wrong (Big Red in neither crate, or split across both), the
// gates say so on the next run instead of passing over a half-moved feature.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

/** Candidate crates, in the order the merge will make true. Main first: after
 *  Phase C that is the answer, and a stale fork left on disk must not win. */
const CANDIDATES = [
  "programs/sigma-launchpad/src",
  "programs/sigma-launchpad-bigred/src",
];

/** The marker that decides it. `execute_big_red` is the firing instruction —
 *  it is the feature itself, not a constant that could be copied ahead of the
 *  code or left behind after it.
 *  The optional `<…>` admits a lifetime list: the fire grew
 *  `<'info>(ctx: Context<'_, '_, '_, 'info, …>)` when it started reading
 *  remaining_accounts, and a marker pinned to the bare `(` declared the
 *  feature gone while the crate still carried — and had deployed — it. */
const MARKER = /pub fn execute_big_red(<[^>]*>)?\(/;

let cached = null;

/**
 * The crate directory carrying the Big Red Rust, relative to the repo root.
 * Throws — never returns null — if no candidate has it.
 */
export function bigRedSrcDir() {
  if (cached) return cached;
  const found = [];
  for (const dir of CANDIDATES) {
    const lib = path.join(ROOT, dir, "lib.rs");
    if (!fs.existsSync(lib)) continue;
    if (MARKER.test(fs.readFileSync(lib, "utf8"))) found.push(dir);
  }
  if (found.length === 0) {
    throw new Error(
      "bigred-source: no crate carries `pub fn execute_big_red[<…>](`. Looked in:\n" +
        CANDIDATES.map((c) => `  ${c}/lib.rs`).join("\n") +
        "\nIf Phase C moved Big Red somewhere else, add it to CANDIDATES in " +
        "scripts/lib/bigred-source.mjs. If Big Red was removed, these gates " +
        "should be removed with it rather than left passing over nothing."
    );
  }
  // Both carrying it means the merge is half-done: the fork still exists and
  // the main crate already has the code. That is a real state during Phase C
  // and the gates must not silently pick one — they would assert against a
  // copy nobody is deploying.
  if (found.length > 1) {
    throw new Error(
      "bigred-source: MORE THAN ONE crate carries Big Red — the merge is " +
        "half-applied and these gates cannot tell which copy ships:\n" +
        found.map((c) => `  ${c}`).join("\n") +
        "\nFinish the Phase C merge (delete the fork crate) or revert it."
    );
  }
  cached = found[0];
  return cached;
}

/** Read a file from the Big Red crate, e.g. readBigRed("constants.rs"). */
export function readBigRed(file) {
  return fs.readFileSync(path.join(ROOT, bigRedSrcDir(), file), "utf8");
}

/** Repo-relative path, for fixture tables and error messages. */
export function bigRedPath(file) {
  return `${bigRedSrcDir()}/${file}`;
}

/** True when the pre-merge fork crate is still on disk. Only the fork-parity
 *  gate should care: its entire thesis is fork-vs-main, so it has nothing to
 *  compare once the fork is gone. */
export function forkCrateExists() {
  return fs.existsSync(path.join(ROOT, "programs/sigma-launchpad-bigred/src/lib.rs"));
}

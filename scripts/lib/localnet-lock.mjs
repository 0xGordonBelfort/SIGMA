#!/usr/bin/env node
// Machine-global mutual exclusion for the localnet test suite.
//
// ── THE BUG THIS EXISTS FOR ──
// scripts/test-localnet.sh opened with `pkill -f solana-test-validator` and took
// no lock. Two checkouts on one machine — a repo and a `.claude/worktrees/…`
// worktree, which is the ordinary state when a background task is running —
// therefore did this to each other:
//
//   1. run A starts its validator on 127.0.0.1:8899
//   2. run B starts, pkills A's validator, starts its own
//   3. A's client keeps talking to :8899 and is now querying B'S LEDGER
//
// MEASURED, 2026-09-25: 17 of 60 specs failed, every one of them
// `ConstraintAddress` on `treasury`, because the config PDA on the other
// worktree's ledger names a different random treasury. The failure named an
// account that was not the problem and pointed at no cause — and the reverse
// direction is worse, because a run whose specs happen to pass against the
// WRONG ledger goes on to stamp scripts/localnet-validated.json, writing a
// certification that the full suite validated these program ids when it did
// not. verify-localnet-freshness then reads that stamp and reports green.
//
// A gate that can silently answer about the wrong machine state is not a gate.
//
// ── WHY THE LOCK IS MACHINE-GLOBAL AND NOT REPO-RELATIVE ──
// The contended resource is PORT 8899 ON THIS HOST, not a path in one checkout.
// A lock under the repo (or under .git) would not exclude a sibling worktree,
// which is precisely the case that broke. So the path is keyed to the port, in
// the OS temp dir, and every checkout on the host contends for the same file.
//
// ── WHY THIS IS A WRAPPER AND NOT A LOCK ──
// The locking is scripts/lib/exclusive-lock.mjs, which already exists, already
// has a gate (scripts/verify-lock.mjs, first in verify:all), and already carries
// the scars: a TOCTOU create, a stale-window inversion that stole locks from
// live owners, a torn pid read, and an unconditional steal that let five
// processes hold one lock at once. Writing a second lock in bash would be a
// second source of truth about the hardest logic in the repo. This file only
// adapts it to a shell caller.
//
// ── WHY THE PID IS AN ARGUMENT ──
// The holder must be the BASH script, not this short-lived node process. node
// exits immediately; the lock file has to outlive it and be released by the
// shell's EXIT trap. So the caller passes `$$` and liveness checks then track
// the actual suite run — if the shell is killed, its pid is dead and the next
// run may legitimately break the stale lock.
//
// Usage (from bash):
//   node scripts/lib/localnet-lock.mjs acquire $$   # exit 0 = held, 1 = refused
//   node scripts/lib/localnet-lock.mjs release $$   # best effort, always exit 0
//   node scripts/lib/localnet-lock.mjs path         # print the lock path

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { acquireLock } from "./exclusive-lock.mjs";

/** Keyed to the contended resource: the validator's RPC port on this host. */
const PORT = process.env.LOCALNET_PORT ?? "8899";
const LOCK_PATH =
  process.env.LOCALNET_LOCK_PATH ?? path.join(os.tmpdir(), `sigma-localnet-${PORT}.lock`);

/**
 * A run can legitimately take a long time (anchor build + ~85 SOL of airdrops to
 * reach graduation, plus the firing suites). The stale window must exceed the
 * longest honest run or a live owner gets its lock stolen — the exact inversion
 * exclusive-lock.mjs documents having shipped once. Observed full runs are 4-5
 * minutes; 45 is deliberately far above that, because refusing to run is cheap
 * and two concurrent runs are not.
 */
const STALE_MS = 45 * 60_000;

const cmd = process.argv[2];
const pidArg = Number(process.argv[3]);

if (cmd === "path") {
  process.stdout.write(`${LOCK_PATH}\n`);
  process.exit(0);
}

if (!Number.isInteger(pidArg) || pidArg <= 0) {
  console.error(
    `localnet-lock: need a positive integer pid as the second argument ` +
      `(pass the shell's own $$). Got: ${JSON.stringify(process.argv[3])}`
  );
  process.exit(2);
}

if (cmd === "release") {
  // ⚠️ ONLY EVER REMOVE OUR OWN LOCK — the same invariant exclusive-lock.mjs
  // states on its `release`, restated here because this is a separate process
  // and cannot reuse that closure. A run whose lock was legitimately stolen
  // (because it looked dead) must not delete the new holder's lock on its way
  // out; that would leave the port unprotected with a third run walking in.
  try {
    const raw = fs.readFileSync(LOCK_PATH, "utf8").trim();
    if (Number(raw) === pidArg) fs.unlinkSync(LOCK_PATH);
  } catch {
    /* already gone, or never ours — a stale lock ages out */
  }
  process.exit(0);
}

if (cmd !== "acquire") {
  console.error(`localnet-lock: unknown command ${JSON.stringify(cmd)} (acquire|release|path)`);
  process.exit(2);
}

const res = acquireLock({ lockPath: LOCK_PATH, staleMs: STALE_MS, pid: pidArg });
if (res.ok) {
  process.exit(0);
}

// Refuse LOUDLY and say what to do. The whole point is that the alternative —
// proceeding — kills somebody's validator and answers about the wrong ledger.
const lines = [];
lines.push("");
lines.push("✗ another localnet suite run holds the validator on this machine.");
lines.push(`  lock: ${LOCK_PATH}`);
lines.push(`  reason: ${res.reason}${res.holderPid ? `  holder pid: ${res.holderPid}` : ""}`);
lines.push("");
switch (res.reason) {
  case "held-live":
    lines.push("  That process is alive. Two runs cannot share 127.0.0.1:8899 —");
    lines.push("  whoever starts second pkills the first's validator and then");
    lines.push("  silently queries the survivor's ledger. Wait for it to finish.");
    lines.push("");
    lines.push("  Often it is a background task in .claude/worktrees/…:");
    lines.push("    ps -p <pid> -o command=");
    break;
  case "held-acquiring":
    lines.push("  A run is mid-acquire, or died between creating the lock and");
    lines.push("  writing its pid. This fails CLOSED rather than guessing.");
    lines.push("  Re-run in a moment; the lock ages out after 45 minutes.");
    break;
  case "lost-race":
    lines.push("  Another run won the lock at the same instant. Just re-run.");
    break;
  case "steal-abandoned":
    lines.push("  A previous run was killed while breaking a stale lock. This");
    lines.push("  fails closed on purpose — self-healing it re-opens the race.");
    lines.push(`  Remove it by hand once no suite is running:  rm ${res.stealPath}`);
    break;
  default:
    lines.push("  Unrecognised refusal — do not proceed; report this.");
}
lines.push("");
console.error(lines.join("\n"));
process.exit(1);

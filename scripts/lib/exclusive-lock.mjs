// A real exclusive lock for gates that mutate the working tree.
//
// WHY THIS IS A MODULE AND NOT TEN LINES INLINE
// It was ten lines inline in verify-attestation.mjs, and all three of its
// stated properties were false:
//
//   1. "Exclusive create: fails if another run holds it" sat above a plain
//      `fs.writeFileSync`. That is last-writer-wins, not an exclusive create,
//      and the `existsSync` check above it made it a textbook TOCTOU: two runs
//      starting in the same millisecond both saw no lock, both wrote one, and
//      both went on to break contracts/evm concurrently — the exact corruption
//      the lock exists to prevent (measured: 12 of 28 harness runs failed).
//
//   2. `if (age < STALE_MS && lockOwnerAlive())` refuses only when BOTH hold,
//      so once a run outlived the stale window its lock was stolen from it
//      WHILE IT WAS STILL RUNNING. That is not an edge case here: this gate
//      forces roughly fifteen full viaIR compiles, so passing ten minutes is
//      an ordinary outcome. The age was never refreshed either, so the window
//      was measured from acquisition, not from last activity.
//
//   3. A torn read — the instant after an exclusive create, before the pid is
//      written — parsed as `Number("") === 0`, which failed the pid check and
//      was treated as "no live owner", i.e. as licence to steal.
//
// Inline, none of that was testable. Here it is: every input the decision turns
// on (the clock, liveness, the pid) is injectable, so scripts/verify-lock.mjs
// drives all four races BY EXECUTION rather than asserting them BY SOURCE.

import fs from "node:fs";
import path from "node:path";

/** Signal 0 tests for existence without delivering anything. A RECYCLED pid
 *  reads as alive, which is the safe direction: refuse rather than race. */
const defaultPidAlive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

/**
 * Try to take `lockPath`.
 *
 * @returns {{ok: true, release: () => void} | {ok: false, reason: string, holderPid: number|null}}
 *   `reason` is one of: "held-live" (someone is running), "held-acquiring"
 *   (a young lock with no readable pid — fail closed), "lost-race" (another
 *   run won between our two attempts).
 */
export function acquireLock({
  lockPath,
  staleMs = 10 * 60_000,
  now = () => Date.now(),
  pidAlive = defaultPidAlive,
  pid = process.pid,
}) {
  fs.mkdirSync(path.dirname(lockPath), { recursive: true });

  // Atomic. `wx` fails with EEXIST if the path exists, so the check and the
  // create are one syscall and cannot be interleaved.
  const tryCreate = () => {
    let fd;
    try {
      fd = fs.openSync(lockPath, "wx");
    } catch (e) {
      if (e.code === "EEXIST") return false;
      throw e;
    }
    try {
      // Written through the exclusive fd, so the pid lands as soon as the path
      // is visible. A reader can still catch the gap between create and write;
      // that reads as "held-acquiring" below, which refuses rather than steals.
      fs.writeSync(fd, `${pid}\n`);
    } finally {
      fs.closeSync(fd);
    }
    return true;
  };

  const readPid = () => {
    try {
      const raw = fs.readFileSync(lockPath, "utf8").trim();
      const n = Number(raw);
      return Number.isInteger(n) && n > 0 ? n : null;
    } catch {
      return null; // vanished between existsSync and read — treat as unknown
    }
  };

  const release = () => {
    try {
      // Only ever remove OUR lock. Without this a run that had its lock stolen
      // would delete the thief's on the way out, and the tree would be
      // unprotected while a third run walked in.
      if (fs.existsSync(lockPath) && readPid() === pid) fs.unlinkSync(lockPath);
    } catch {
      /* best effort — a stale lock ages out */
    }
  };

  if (tryCreate()) return { ok: true, release };

  const holderPid = readPid();
  let age = Infinity;
  try {
    age = now() - fs.statSync(lockPath).mtimeMs;
  } catch {
    // The lock vanished under us — the owner finished. Fall through and retry.
  }

  if (holderPid === null) {
    // No readable pid. Either a run is mid-acquire right now, or one died
    // between the create and the write. Fail closed while it is young.
    if (age < staleMs) return { ok: false, reason: "held-acquiring", holderPid: null };
  } else if (pidAlive(holderPid)) {
    // A LIVE owner wins at ANY age. This is the one that was inverted before.
    return { ok: false, reason: "held-live", holderPid };
  }

  // The owner is demonstrably gone, or the lock is ancient and unreadable.
  try {
    fs.unlinkSync(lockPath);
  } catch {
    /* someone else cleared it first — fine, we retry below */
  }
  if (tryCreate()) return { ok: true, release };
  return { ok: false, reason: "lost-race", holderPid: readPid() };
}

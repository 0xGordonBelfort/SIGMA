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
 *   run won the lock, or is mid-steal), "steal-abandoned" (a steal mutex whose
 *   owner is dead — fail closed; `stealPath` names the file to remove).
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

  const readPidFrom = (file) => {
    try {
      const raw = fs.readFileSync(file, "utf8").trim();
      const n = Number(raw);
      return Number.isInteger(n) && n > 0 ? n : null;
    } catch {
      return null; // vanished between existsSync and read — treat as unknown
    }
  };
  const readPid = () => readPidFrom(lockPath);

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

  // ── THE STEAL, SERIALISED AND RE-JUDGED ──
  //
  // ⚠️ THE STEAL USED TO BE AN UNCONDITIONAL `unlink` THEN `create`, AND IT
  // BROKE EXCLUSION IN THE ONE CASE THIS MODULE MOST NEEDS TO GET RIGHT.
  // Every contender facing a DEAD holder took this path at once: each judged
  // the holder dead, and each then unlinked whatever was at the path — including
  // a lock another contender had created a moment earlier, AFTER that judgement.
  // MEASURED, 8 processes against a lock holding a dead pid, 20 trials: more
  // than one process came away holding the lock in 19 of them, up to five at
  // once. The absent-lock control stayed at exactly one winner in 20 of 20.
  // A stale lock is not an edge case here — verify-attestation §6 plants one on
  // purpose, and every killed run leaves one.
  //
  // `release()` above already states the invariant ("only ever remove OUR
  // lock"); this path was the one place it was dropped.
  //
  // Now: only the holder of a separate, exclusively-created steal mutex may
  // unlink, and it RE-JUDGES the lock under that mutex before doing so. Nobody
  // else ever unlinks a lock they did not create, so a lock created after
  // somebody's first judgement can no longer be removed by them. `tryCreate`'s
  // `wx` still settles the final create against any fast-path contender.
  const stealPath = `${lockPath}.steal`;
  const tryMutex = () => {
    let fd;
    try {
      fd = fs.openSync(stealPath, "wx");
    } catch (e) {
      if (e.code === "EEXIST") return false;
      throw e;
    }
    try {
      fs.writeSync(fd, `${pid}\n`);
    } finally {
      fs.closeSync(fd);
    }
    return true;
  };

  if (!tryMutex()) {
    const stealer = readPidFrom(stealPath);
    // ⚠️ AN ABANDONED STEAL MUTEX FAILS CLOSED, BY DESIGN, AND SAYS SO.
    // It is only left behind by a process killed inside the few syscalls
    // between taking the mutex and releasing it. Self-healing it would re-open
    // exactly the race above one level down (two processes both judging the
    // mutex abandoned, both removing it). A run that refuses with the file to
    // delete is recoverable; two runs breaking contracts/evm is not.
    if (stealer !== null && !pidAlive(stealer)) {
      return { ok: false, reason: "steal-abandoned", holderPid: stealer, stealPath };
    }
    return { ok: false, reason: "lost-race", holderPid: readPid() };
  }

  try {
    // RE-JUDGE. Between the first look above and now, another contender may
    // already have stolen and created a fresh, live lock.
    if (fs.existsSync(lockPath)) {
      const again = readPid();
      let againAge = Infinity;
      try {
        againAge = now() - fs.statSync(lockPath).mtimeMs;
      } catch {
        /* removed in between — nothing to unlink; the create below decides */
      }
      if (again === null) {
        if (againAge < staleMs) return { ok: false, reason: "held-acquiring", holderPid: null };
      } else if (pidAlive(again)) {
        return { ok: false, reason: "held-live", holderPid: again };
      }
      try {
        fs.unlinkSync(lockPath);
      } catch {
        /* gone already — the create below decides */
      }
    }
    if (tryCreate()) return { ok: true, release };
    return { ok: false, reason: "lost-race", holderPid: readPid() };
  } finally {
    try {
      if (readPidFrom(stealPath) === pid) fs.unlinkSync(stealPath);
    } catch {
      /* best effort; an abandoned mutex fails closed above */
    }
  }
}

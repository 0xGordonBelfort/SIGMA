#!/usr/bin/env node
// Does the attestation gate's lock actually exclude?
//
// The lock this exercises is the one thing standing between two concurrent
// `npm run verify:all` runs and a corrupted working tree — measured, not
// supposed: with verify-attestation looping in one shell and a harness looping
// in another, 12 of 28 harness runs FAILED. Its three stated properties were
// all false (see scripts/lib/exclusive-lock.mjs for what each one was).
//
// Every check here is BY EXECUTION against a lock in the OS temp dir. Nothing
// under contracts/evm is read or written, no compiler runs, and no gate is
// invoked — so this is safe to run concurrently with anything, which is the
// property the gate it tests conspicuously lacks.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { acquireLock } from "./lib/exclusive-lock.mjs";
import { stripComments } from "./lib/strip-comments.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "sigma-lock-"));
const LOCK = path.join(TMP, "t.lock");
const MODULE = path.join(ROOT, "scripts/lib/exclusive-lock.mjs");

let failures = 0;
let checksRun = 0;
const check = (ok, msg, detail) => {
  if (!ok) failures += 1;
  checksRun += 1;
  console.log(`  ${ok ? "OK  " : "FAIL"}  ${msg}${!ok && detail ? `\n        ${detail}` : ""}`);
};
const reset = () => {
  for (const f of [LOCK, `${LOCK}.steal`]) {
    try {
      fs.unlinkSync(f);
    } catch {
      /* absent is the state we want */
    }
  }
};

const main = async () => {
  // ⚠️ A WINNER IS HELD UNTIL EVERY CONTENDER HAS ANSWERED — IN EVERY RACE.
  // §1 let each winner exit the moment it printed WON. Under load, a contender
  // that reached acquireLock after that winner had exited CORRECTLY found a
  // dead holder and took the lock, and §1 reported "exactly 2 won": a red gate
  // over correct code, in 2 of 5 runs during this stretch's attestation proof.
  // §1b's own comment names that failure mode, and §1b's fixed 1.2-second hold
  // only narrowed it — a contender later than the hold steals the same way.
  // So a winner now holds until the parent has every answer and releases it,
  // and a second WON can only be a genuinely simultaneous hold.
  const race = async (n, lockPath, lateMs = () => 0) => {
    const release = path.join(TMP, `release-${process.hrtime.bigint()}`);
    const startAt = Date.now() + 600;
    const kids = Array.from({ length: n }, (_, i) => {
      const code = `
        const fs = require("node:fs");
        const startAt = ${startAt} + ${lateMs(i)};
        import(${JSON.stringify(MODULE)}).then(({ acquireLock }) => {
          while (Date.now() < startAt) {}
          const r = acquireLock({ lockPath: ${JSON.stringify(lockPath)}, pid: process.pid });
          console.log(r.ok ? "WON" : "LOST:" + r.reason);
          if (r.ok) {
            const until = Date.now() + 60000;
            const t = setInterval(() => {
              if (fs.existsSync(${JSON.stringify(release)}) || Date.now() > until) clearInterval(t);
            }, 20);
          }
        });
      `;
      const p = spawn(process.execPath, ["-e", code]);
      let out = "";
      const closed = new Promise((r) => p.on("close", r));
      const answered = new Promise((resolve) => {
        p.stdout.on("data", (d) => {
          out += d;
          if (out.includes("\n")) resolve(out.trim());
        });
        p.stderr.on("data", (d) => (out += d));
        closed.then(() => resolve(out.trim()));
      });
      return { answered, closed };
    });
    const outs = await Promise.all(kids.map((k) => k.answered));
    fs.writeFileSync(release, "");
    await Promise.all(kids.map((k) => k.closed));
    return outs;
  };

  console.log("\n── 1. Two runs starting together: exactly one wins — BY EXECUTION ──");
  {
    // The TOCTOU this replaces was not theoretical: `existsSync` then
    // `writeFileSync` let both runs through. Eight real processes, released
    // against a shared wall-clock barrier so they collide for real.
    reset();
    const N = 8;
    const outs = await race(N, LOCK);
    const won = outs.filter((o) => o === "WON").length;
    check(won === 1, `${N} processes raced for the lock and exactly ${won} won`, outs.join(" | "));
    // The losers must lose for the RIGHT reason. "held-live" or "held-acquiring"
    // is the lock working; a crash or an empty line is not.
    const bad = outs.filter((o) => o !== "WON" && !/^LOST:(held-live|held-acquiring|lost-race)$/.test(o));
    check(bad.length === 0, "and every loser refused for a stated lock reason", bad.join(" | "));
  }

  console.log("\n── 1b. Runs racing a DEAD holder's lock: exactly one holds it — BY EXECUTION ──");
  {
    // ⚠️ §1 RACES AN ABSENT LOCK, SO IT NEVER ENTERED THE STEAL PATH AT ALL.
    // Its `reset()` guaranteed every loser exited on the fast path, and the
    // steal was only ever driven single-threaded (§3, §5). The one state this
    // module most needs to get right — a killed run's lock, which
    // verify-attestation §6 plants on purpose — had no concurrent coverage.
    // The steal was an unconditional unlink-then-create, and every contender
    // facing a dead holder removed whatever was at the path, including a lock
    // another contender had just created.
    //
    // WINNERS STAY ALIVE, holding the lock, until every contender is done. If a
    // winner exited at once, a late contender would CORRECTLY see a dead holder
    // and steal — a second "WON" that is not a simultaneous hold, and a test
    // that could not tell the bug from correct behaviour. (This said "until
    // every contender is done" over a fixed 1.2-second hold, which is not the
    // same thing; race() above now makes it true, and for §1 as well.)
    const DEAD = 999999;
    let deadIsDead = true;
    try {
      process.kill(DEAD, 0);
      deadIsDead = false;
    } catch {
      /* ESRCH — the planted pid really is no process */
    }
    check(deadIsDead, `the planted holder pid ${DEAD} is genuinely not running`);
    const N = 8;
    const TRIALS = 10;
    const dist = {};
    let bad = null;
    for (let t = 0; t < TRIALS && !bad; t++) {
      reset();
      fs.writeFileSync(LOCK, `${DEAD}\n`);
      const outs = await race(N, LOCK);
      const won = outs.filter((o) => o === "WON").length;
      dist[won] = (dist[won] ?? 0) + 1;
      bad = outs.find(
        (o) => o !== "WON" && !/^LOST:(held-live|held-acquiring|lost-race)$/.test(o)
      ) ?? null;
    }
    check(bad === null, "every loser refused for a stated lock reason", bad ?? "");
    check(
      (dist[1] ?? 0) === TRIALS,
      `${TRIALS} trials × ${N} processes against a dead holder: exactly ONE simultaneous holder in every trial`,
      JSON.stringify(dist)
    );
    reset();
  }

  console.log("\n── 1c. A steal mutex: a dead one fails CLOSED, a live one loses — BY EXECUTION ──");
  {
    // An abandoned steal mutex is only left by a process killed inside the few
    // syscalls it is held. Self-healing it would re-open the §1b race one level
    // down, so it refuses and names the file — recoverable, where two runs
    // breaking contracts/evm is not.
    reset();
    let bothDead = true;
    for (const q of [999999, 999998]) {
      try {
        process.kill(q, 0);
        bothDead = false;
      } catch {
        /* not running */
      }
    }
    check(bothDead, "the planted holder and stealer pids are genuinely not running");
    fs.writeFileSync(LOCK, "999999\n");
    fs.writeFileSync(`${LOCK}.steal`, "999998\n");
    const x = acquireLock({ lockPath: LOCK, pid: 6161 });
    check(
      x.ok === false && x.reason === "steal-abandoned",
      "a dead run's steal mutex is REFUSED, not cleared",
      `got ok=${x.ok} reason=${x.reason}`
    );
    check(x.stealPath === `${LOCK}.steal`, "and the refusal names the exact file to remove");
    check(
      fs.readFileSync(LOCK, "utf8").trim() === "999999" && fs.existsSync(`${LOCK}.steal`),
      "and neither the lock nor the mutex was touched"
    );
    fs.writeFileSync(`${LOCK}.steal`, `${process.pid}\n`); // a LIVE stealer, mid-steal
    const y = acquireLock({ lockPath: LOCK, pid: 6262 });
    check(
      y.ok === false && y.reason === "lost-race",
      "a LIVE stealer's mutex means lost-race — never a second, concurrent steal",
      `got ok=${y.ok} reason=${y.reason}`
    );
    check(
      fs.readFileSync(LOCK, "utf8").trim() === "999999",
      "and the lock is still untouched while that steal is in progress"
    );
    reset();
  }

  console.log("\n── 2. A LIVE owner is never robbed, at any age — BY EXECUTION ──");
  {
    // The inverted guard: `age < STALE_MS && ownerAlive()` refuses only when
    // BOTH hold, so a run that outlived ten minutes had its lock taken while
    // still working. This gate forces ~15 viaIR compiles; that is ordinary.
    reset();
    const a = acquireLock({ lockPath: LOCK, pid: 4242 });
    check(a.ok === true, "an uncontended lock is taken");
    const ancient = () => Date.now() + 365 * 24 * 3_600_000;
    // ⚠️ RECORD THE ARGUMENT. Every section injected pidAlive as a constant, so
    // `pidAlive(holderPid)` -> `pidAlive(pid)` — probing OUR OWN pid instead of
    // the holder's — passed all of them: a constant cannot tell who it was asked
    // about. In production that one-token change makes every run think every
    // holder is alive (its own pid always is), and no stale lock is ever taken.
    const askedB = [];
    const b = acquireLock({
      lockPath: LOCK,
      now: ancient,
      pidAlive: (q) => {
        askedB.push(q);
        return true;
      },
      pid: 9999,
    });
    check(
      b.ok === false && b.reason === "held-live",
      "a lock a YEAR old whose owner is alive is refused, not stolen",
      `got ok=${b.ok} reason=${b.reason}`
    );
    check(b.holderPid === 4242, "and the refusal names the live holder", `got ${b.holderPid}`);
    check(
      askedB.length > 0 && askedB.every((q) => q === 4242),
      "and liveness was probed for the HOLDER's pid, never the caller's",
      JSON.stringify(askedB)
    );
  }

  console.log("\n── 3. A dead owner's lock IS taken — BY EXECUTION ──");
  {
    // The opposite failure is just as bad: a killed run must not block CI for
    // the full stale window. This is why the age rule existed at all.
    reset();
    acquireLock({ lockPath: LOCK, pid: 4242 });
    const askedC = [];
    const c = acquireLock({
      lockPath: LOCK,
      pidAlive: (q) => {
        askedC.push(q);
        return false;
      },
      pid: 7777,
    });
    check(c.ok === true, "a young lock whose owner is gone is taken immediately");
    check(
      askedC.length > 0 && askedC.every((q) => q === 4242),
      "and every liveness probe — first look and re-judgement — named the dead holder",
      JSON.stringify(askedC)
    );
    check(
      fs.readFileSync(LOCK, "utf8").trim() === "7777",
      "and the new owner's pid replaces the dead one",
      fs.readFileSync(LOCK, "utf8").trim()
    );
  }

  console.log("\n── 4. A torn lock fails CLOSED while young — BY EXECUTION ──");
  {
    // The gap between the exclusive create and the pid write. The old code
    // parsed "" as Number("") === 0, failed the pid test, and read that as
    // "no live owner" — i.e. as licence to steal, in the one state that means
    // another run is acquiring RIGHT NOW.
    reset();
    fs.writeFileSync(LOCK, "");
    const d = acquireLock({ lockPath: LOCK, pid: 5555 });
    check(
      d.ok === false && d.reason === "held-acquiring",
      "an empty (mid-acquire) lock is refused",
      `got ok=${d.ok} reason=${d.reason}`
    );
    const e = acquireLock({
      lockPath: LOCK,
      now: () => Date.now() + 365 * 24 * 3_600_000,
      pid: 5555,
    });
    check(e.ok === true, "but an ANCIENT unreadable lock is cleared, not honoured forever");
  }

  console.log("\n── 5. release() removes only its OWN lock — BY EXECUTION ──");
  {
    // A run whose lock was broken must not delete its successor's on the way
    // out; that would leave the tree unprotected with a third run walking in.
    reset();
    const f = acquireLock({ lockPath: LOCK, pid: 1111 });
    fs.writeFileSync(LOCK, "2222\n"); // someone else now owns it
    f.release();
    // Read defensively. When this mutation is live the file is GONE, and an
    // unguarded readFileSync throws — the gate would exit 1 from a crash
    // rather than from a check, which is the "exit 1 means caught" trap: a
    // crash before any assertion looks identical to a caught mutation.
    const held = fs.existsSync(LOCK) ? fs.readFileSync(LOCK, "utf8").trim() : "(removed)";
    check(fs.existsSync(LOCK), "a stale owner's release does not remove the new owner's lock");
    check(held === "2222", "and the new owner's pid survives it", `lock now holds ${held}`);
    const g = acquireLock({ lockPath: LOCK, pidAlive: () => false, pid: 3333 });
    g.release();
    check(!fs.existsSync(LOCK), "and its own release does remove it");
  }

  console.log("\n── 6. The attestation gate uses this lock, not its own — BY SOURCE ──");
  {
    const src = fs.readFileSync(path.join(ROOT, "scripts/evm/verify-attestation.mjs"), "utf8");
    check(
      /import \{ acquireLock \} from "\.\.\/lib\/exclusive-lock\.mjs"/.test(src),
      "verify-attestation.mjs imports the shared lock"
    );
    check(
      /const lock = acquireLock\(\{ lockPath: LOCK/.test(src),
      "and acquires through it, against the real lock path"
    );
    // Importing it proves nothing if the result is ignored: `acquireLock(...)`
    // with no refusal on `ok === false` runs the whole gate UNLOCKED while
    // reading as locked. This is the binding that matters.
    check(
      /if \(!lock\.ok\) \{/.test(src),
      "and REFUSES when the lock is held — an unchecked result is no lock at all"
    );
    // No hand-rolled acquisition left to drift back.
    check(
      !/fs\.existsSync\(LOCK\)/.test(src),
      "and has no check-then-take of its own left"
    );
    // ⚠️ AND IT NEVER WRITES ITS OWN LOCK. This was deliberately NOT banned,
    // because verify-attestation §6 "borrowed" the real lock to prove a harness
    // defers: it wrote a child's pid over it for a whole harness run, then
    // stamped its own pid back over whatever lock existed by then. A second run
    // starting after that child was killed saw a dead holder and took the lock
    // legitimately — and the stamp then clobbered it. Two holders. §6 now probes
    // against a TEMP lock via SIGMA_ATTESTATION_LOCK_PROBE, so the real one is
    // never handed over and the ban is finally correct.
    check(
      !/fs\.writeFileSync\(LOCK\b/.test(src),
      "and never writes its own lock file directly — not even to 'borrow' it"
    );
    // The recovery must sit AFTER the acquisition. It mutates a tracked file,
    // and running it first is what let a starting run repair a running one's
    // deliberately-broken tree and delete its backup.
    const iLock = src.indexOf("const lock = acquireLock(");
    const iRecover = src.indexOf("if (fs.existsSync(BACKUP))");
    check(
      iLock >= 0 && iRecover >= 0 && iLock < iRecover,
      "and takes the lock BEFORE the crash-recovery that writes the tree",
      `acquire at ${iLock}, recovery at ${iRecover}`
    );
    // The stale shadow contract is planted in section 5, after BACKUP is gone.
    // Keying its cleanup on BACKUP guarded the one window it cannot occur in.
    check(
      /if \(fs\.existsSync\(STALE_MOCK\)\) \{/.test(src),
      "and cleans the shadow contract on its OWN existence, not on the backup's"
    );
  }

  console.log("\n── 7. EVERY entry point that compiles defers to it — BY SOURCE ──");
  {
    // ⚠️ THE DEFERRAL LIVED IN ONE OF TWO ENTRY POINTS. It was a private
    // function inside attest.mjs, so `npm run compile:evm` — a documented
    // command anyone can run — had none. Running it while the gate held the
    // lock hit section 5's deliberately planted duplicate-name contract and
    // printed "COMPILE REFUSED — two contracts are both named SigmaPool": the
    // most alarming message the toolchain has, and entirely false.
    //
    // Proven by execution before this was written: with a live pid in the lock,
    // `node scripts/evm/compile.mjs` exited 2 with ATTESTATION DEFERRED; with a
    // dead owner's pid it exited 0 and compiled. This half is BY SOURCE because
    // driving it here would mean writing the REAL lock path, which is the one
    // thing a gate that must be safe to run concurrently cannot do. The
    // EXECUTION half is verify-attestation §6, which runs a harness and
    // compile.mjs under a live foreign owner twice: on the REAL lock path with
    // no override (that gate itself is the owner, and they are its
    // grandchildren), and on a TEMP probe lock. Source cannot see a call that
    // is present but never reached.
    const evmDir = path.join(ROOT, "scripts/evm");
    const compilers = [];
    for (const name of fs.readdirSync(evmDir)) {
      if (!name.endsWith(".mjs")) continue;
      const src = fs.readFileSync(path.join(evmDir, name), "utf8");
      // A file that invokes solc, or shells out to the one that does.
      // ⚠️ THE LOCK OWNER IS NOT A DEFERRER. verify-attestation.mjs spawns
      // compile.mjs and so matches the pattern below, but it is the process
      // that TAKES the lock — making it defer would make it defer to itself and
      // the gate could never run. My first version of this check had no
      // exemption and failed on correct source, naming the gate as a violation.
      if (name === "verify-attestation.mjs") continue;
      if (/require\("solc"\)|solc\.compile\(|compile\.mjs"\)/.test(src)) {
        compilers.push([name, src]);
      }
    }
    check(compilers.length >= 2, `found ${compilers.length} entry point(s) that compile`, compilers.map(([n]) => n).join(", "));
    // ⚠️ A CALL, ON STRIPPED SOURCE — NOT A MENTION. This was
    // `/refuseIfTreeIsUnderTest/` over RAW text, which the bare `import` line
    // satisfies on its own, as does a comment naming the function. Deleting
    // the call from compile.mjs and keeping the import passed, restoring the
    // exact false "two contracts are both named SigmaPool" report this
    // section's header describes.
    const missing = compilers.filter(
      ([, src]) => !/^\s*refuseIfTreeIsUnderTest\(\);/m.test(stripComments(src, ".mjs"))
    );
    check(
      missing.length === 0,
      "and every one of them defers while the attestation gate owns the tree",
      missing.map(([n]) => n).join(", ")
    );
    // And the deferral is one shared module, not a copy per caller.
    check(
      fs.existsSync(path.join(evmDir, "tree-under-test.mjs")),
      "the shared deferral module exists"
    );
    // ⚠️ EXISTENCE WAS THE WHOLE CHECK. It asserted that tree-under-test.mjs is
    // on disk and printed "a shared module, not a private copy" — a claim about
    // how the callers USE it that nothing here examined. Pasting the function
    // into compile.mjs and dropping the import passed every check in this
    // section, and the two copies were then free to drift apart.
    const privateCopies = compilers.filter(([, src]) =>
      /(?:function\s+refuseIfTreeIsUnderTest\b|(?:const|let|var)\s+refuseIfTreeIsUnderTest\s*=)/.test(
        stripComments(src, ".mjs")
      )
    );
    check(
      privateCopies.length === 0,
      "and no compiling entry point defines its OWN copy",
      privateCopies.map(([n]) => n).join(", ")
    );
    const importing = compilers.filter(([, src]) =>
      /import\s*\{\s*refuseIfTreeIsUnderTest\s*\}\s*from\s*"\.\/tree-under-test\.mjs"/.test(
        stripComments(src, ".mjs")
      )
    );
    check(
      importing.length === compilers.length,
      `and every one imports it FROM that module (${importing.length}/${compilers.length})`,
      compilers.filter((c) => !importing.includes(c)).map(([n]) => n).join(", ")
    );
  }

  fs.rmSync(TMP, { recursive: true, force: true });

  // The counts, stated by the gate itself. `grep -c FAIL` over this output
  // returns one MORE than the real figure, because it also matches the
  // "N check(s) FAILED." line below.
  console.log(`\nGATE-SUMMARY checks=${checksRun} failed=${failures}`);
  console.log(
    failures === 0
      ? "\nThe lock excludes concurrent runs, and never robs a live one.\n"
      : `\n${failures} check(s) FAILED.\n`
  );
  process.exit(failures === 0 ? 0 : 1);
};

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

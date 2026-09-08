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
  try {
    fs.unlinkSync(LOCK);
  } catch {
    /* absent is the state we want */
  }
};

const main = async () => {
  console.log("\n── 1. Two runs starting together: exactly one wins — BY EXECUTION ──");
  {
    // The TOCTOU this replaces was not theoretical: `existsSync` then
    // `writeFileSync` let both runs through. Eight real processes, released
    // against a shared wall-clock barrier so they collide for real.
    reset();
    const N = 8;
    const startAt = Date.now() + 700;
    const child = (i) =>
      new Promise((resolve) => {
        const code = `
          const startAt = ${startAt};
          import(${JSON.stringify(MODULE)}).then(({ acquireLock }) => {
            while (Date.now() < startAt) {}
            const r = acquireLock({ lockPath: ${JSON.stringify(LOCK)}, pid: process.pid });
            console.log(r.ok ? "WON" : "LOST:" + r.reason);
          });
        `;
        const p = spawn(process.execPath, ["-e", code], { encoding: "utf8" });
        let out = "";
        p.stdout.on("data", (d) => (out += d));
        p.stderr.on("data", (d) => (out += d));
        p.on("close", () => resolve(out.trim()));
      });
    const outs = await Promise.all(Array.from({ length: N }, (_, i) => child(i)));
    const won = outs.filter((o) => o === "WON").length;
    check(won === 1, `${N} processes raced for the lock and exactly ${won} won`, outs.join(" | "));
    // The losers must lose for the RIGHT reason. "held-live" or "held-acquiring"
    // is the lock working; a crash or an empty line is not.
    const bad = outs.filter((o) => o !== "WON" && !/^LOST:(held-live|held-acquiring|lost-race)$/.test(o));
    check(bad.length === 0, "and every loser refused for a stated lock reason", bad.join(" | "));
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
    const b = acquireLock({
      lockPath: LOCK,
      now: ancient,
      pidAlive: () => true,
      pid: 9999,
    });
    check(
      b.ok === false && b.reason === "held-live",
      "a lock a YEAR old whose owner is alive is refused, not stolen",
      `got ok=${b.ok} reason=${b.reason}`
    );
    check(b.holderPid === 4242, "and the refusal names the live holder", `got ${b.holderPid}`);
  }

  console.log("\n── 3. A dead owner's lock IS taken — BY EXECUTION ──");
  {
    // The opposite failure is just as bad: a killed run must not block CI for
    // the full stale window. This is why the age rule existed at all.
    reset();
    acquireLock({ lockPath: LOCK, pid: 4242 });
    const c = acquireLock({ lockPath: LOCK, pidAlive: () => false, pid: 7777 });
    check(c.ok === true, "a young lock whose owner is gone is taken immediately");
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
    // No hand-rolled acquisition left to drift back. Deliberately NOT a ban on
    // `writeFileSync(LOCK` outright: section 6 borrows the lock on purpose, to
    // prove a harness defers while a live owner holds it. Banning the write
    // would fail the gate on correct code, so the ban is on the check-then-take
    // SHAPE that was the actual TOCTOU.
    check(
      !/fs\.existsSync\(LOCK\)/.test(src),
      "and has no check-then-take of its own left"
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
    // thing a gate that must be safe to run concurrently cannot do.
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
    const missing = compilers.filter(
      ([, src]) => !/refuseIfTreeIsUnderTest/.test(src)
    );
    check(
      missing.length === 0,
      "and every one of them defers while the attestation gate owns the tree",
      missing.map(([n]) => n).join(", ")
    );
    // And the deferral is one shared module, not a copy per caller.
    check(
      fs.existsSync(path.join(evmDir, "tree-under-test.mjs")),
      "the deferral is a shared module, not a private copy"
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

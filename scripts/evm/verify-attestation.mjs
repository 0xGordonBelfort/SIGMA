#!/usr/bin/env node
// Prove the harness REFUSES rather than merely claiming it would.
//
// ── WHY THIS EXISTS ──
// harness-fee-split.mjs now compiles from source and refuses on a mismatch.
// That is exactly the kind of guard that can be written, look right, and never
// actually fire — which is the failure this branch has hit repeatedly: a check
// that passes for the wrong reason is worse than no check.
//
// So this drives the refusal path for real. It temporarily breaks a contract,
// runs the harness, and requires a NON-ZERO exit with the refusal message. Then
// it restores the file and confirms the harness passes again — because a guard
// that refuses everything is no more useful than one that refuses nothing.
//
// The source file is restored in a `finally`, so an interrupt cannot leave the
// tree broken.
//
// Usage: node scripts/evm/verify-attestation.mjs

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync, spawn } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createRequire } from "node:module";
import { acquireLock } from "../lib/exclusive-lock.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
// The TypeScript parser, to tell a check() CALL from the text `check(` in a
// comment or a string.
const ts = createRequire(import.meta.url)("typescript");
// EVERY harness that makes an execution claim, not just the first one. They
// share one attestation root (scripts/evm/attest.mjs), and "the root is
// imported everywhere" is a claim that has to be tested per importer — a
// harness that forgot the import would still print its own confident footer.
// ⚠️ DERIVED, NOT TYPED. This was two hardcoded strings under a comment
// claiming it covers EVERY harness — so adding a third that prints the same
// confident footer, and forgetting to add it here, left it unverified while the
// comment said otherwise. The suite is the authority: every scripts/evm/harness-*
// file on disk is covered, and the count is cross-checked against what
// package.json actually runs.
const HARNESS_FILES = fs
  .readdirSync(path.join(ROOT, "scripts/evm"))
  .filter((f) => /^harness-.*\.mjs$/.test(f))
  .sort();
const HARNESSES = HARNESS_FILES.map((f) => ({
  rel: `scripts/evm/${f}`,
  abs: path.join(ROOT, "scripts/evm", f),
}));
const VICTIM = path.join(ROOT, "contracts/evm/SigmaLaunchToken.sol");

// ── THIS GATE EDITS A TRACKED SOURCE FILE, SO IT NEEDS TWO SAFETY RAILS ──
// Sections 2 and 5 break contracts/evm on purpose and put them back. That is
// the only way to drive the refusal path for real, but it means the working
// tree is genuinely invalid for a few seconds — and two things can go wrong
// that a `finally` does not cover.
//
// 1. CONCURRENCY. Any other reader of the tree during that window sees broken
//    Solidity. MEASURED, not supposed: with this script looping in one shell
//    and harness-fee-split.mjs looping in another, 12 of 28 harness runs
//    FAILED. That is what two overlapping `npm run verify:all` invocations do
//    to each other — a CI matrix, two terminals, a watch task — and the
//    failure reads as "the fee split is wrong", which is the most alarming and
//    least true message it could produce.
//
// 2. A HARD KILL. `finally` runs for exceptions and for SIGINT, but not for
//    SIGKILL, an OOM, or the lid closing. Then broken Solidity is left in a
//    TRACKED file, and the next `git commit -a` commits it.
//
// So: an exclusive lock, and a crash-safe backup that the NEXT run restores
// from before it does anything else.
const LOCK = path.join(ROOT, "build/evm/.attestation.lock");
const BACKUP = path.join(ROOT, "build/evm/.attestation.victim-backup");
const STALE_MOCK = path.join(ROOT, "contracts/evm/mocks/SigmaPool.sol");

// ── THE LOCK COMES FIRST, BEFORE ANYTHING TOUCHES THE TREE ──
// It used to come second. The crash-recovery block below ran 37 lines EARLIER,
// unlocked — and it writes a tracked source file and deletes another run's
// backup. So the one block that mutated the tree unconditionally was the one
// block the lock did not cover: run B, starting while run A sat in section 2
// with the tree deliberately broken, would REPAIR run A's tree mid-test and
// destroy its safety net, and only then notice the lock and exit. Run A's
// remaining refusal checks then failed with "exits non-zero on broken source
// (got 0)" — the gate reporting that its refusal guard does not fire, which is
// the most alarming and least true message it can produce.
//
// The lock itself now lives in scripts/lib/exclusive-lock.mjs, where all three
// of its properties are driven BY EXECUTION by scripts/verify-lock.mjs. Inline
// here, all three were false: a check-then-write TOCTOU under a comment that
// said "exclusive create", an age test that robbed LIVE owners past ten
// minutes, and a torn read that parsed as licence to steal.
const lock = acquireLock({ lockPath: LOCK, staleMs: 10 * 60_000 });
if (!lock.ok) {
  const who =
    lock.reason === "held-live"
      ? `another run (pid ${lock.holderPid}) holds the lock`
      : lock.reason === "held-acquiring"
        ? "another run is acquiring the lock right now"
        : lock.reason === "steal-abandoned"
          ? `a run (pid ${lock.holderPid}) was killed mid-steal and left its steal mutex behind`
          : "another run won the lock first";
  console.error(
    `\n\u2717 ATTESTATION GATE REFUSED \u2014 ${who}.\n` +
      "   This gate breaks contracts/evm on purpose and puts them back, so two\n" +
      "   concurrent runs corrupt each other's tree (measured: 12 of 28 harness\n" +
      "   runs failed under overlap). Run verify:all serially.\n" +
      `   If nothing is running, delete ${path.relative(ROOT, lock.stealPath ?? LOCK)}.\n`
  );
  process.exit(1);
}
const releaseLock = lock.release;
process.on("exit", releaseLock);
for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"]) {
  process.on(sig, () => {
    releaseLock();
    process.exit(130);
  });
}

// ── RECOVERY FROM A KILLED RUN — NOW UNDER THE LOCK ──
// BACKUP is written immediately before the tree is broken and removed
// immediately after it is put back, so its presence means exactly one thing:
// the last run died while the tree was broken.
//
// It did NOT mean that before. It was written before section 1 — the longest
// phase, several full viaIR compiles, tree completely intact — and a kill
// anywhere in there left a backup behind. The next run then restored from it
// UNCONDITIONALLY, so a developer who edited SigmaLaunchToken.sol in between
// had that edit silently destroyed, with no diff and no confirmation, under a
// message saying the tree had been broken. Both halves of that were false.
//
// The content comparison is belt-and-braces on top of the narrower window: if
// the file already matches the backup there was nothing to restore, and saying
// so would be one more sentence that is not true.
if (fs.existsSync(BACKUP)) {
  const backed = fs.readFileSync(BACKUP, "utf8");
  let current = null;
  try {
    current = fs.readFileSync(VICTIM, "utf8");
  } catch {
    /* the run died between unlink and write — restore it */
  }
  if (current !== backed) {
    fs.writeFileSync(VICTIM, backed);
    console.log(
      "\n\u26a0 A previous run was killed while the tree was broken \u2014 restored\n" +
        `  ${path.relative(ROOT, VICTIM)} from its backup before starting.\n`
    );
  }
  fs.unlinkSync(BACKUP);
}

// The duplicate-name shadow contract, cleaned on its OWN existence.
// It used to be cleaned only inside the `if (BACKUP exists)` branch above —
// but section 5 plants it long AFTER BACKUP is deleted at the end of section 2,
// so that branch guarded precisely the window in which the mock cannot exist.
// A kill during section 5 therefore left it on disk with no backup to trigger
// the cleanup, and while it exists EVERY compile refuses (that is the point of
// section 5), so the tree stayed unbuildable until someone found it by hand.
//
// Keying it on itself is safe because it is never a legitimate file: section 5
// creates it and removes it within the same run. Nothing else is touched.
if (fs.existsSync(STALE_MOCK)) {
  fs.unlinkSync(STALE_MOCK);
  const dir = path.dirname(STALE_MOCK);
  if (fs.existsSync(dir) && fs.readdirSync(dir).length === 0) fs.rmdirSync(dir);
  console.log(
    "\n\u26a0 A previous run left the duplicate-name shadow contract behind \u2014\n" +
      `  removed ${path.relative(ROOT, STALE_MOCK)}, which made every compile refuse.\n`
  );
}

let failures = 0;
const check = (ok, msg, detail) => {
  if (!ok) failures += 1;
  console.log(`  ${ok ? "OK  " : "FAIL"}  ${msg}${!ok && detail ? `\n        ${detail}` : ""}`);
};

const runHarness = (h) =>
  spawnSync(process.execPath, [h.abs], { cwd: ROOT, encoding: "utf8" });

// The source offset of every check(...) CALL in a harness, read from its syntax
// tree: a comment or a string that spells `check(` is not a call.
const checkCallSites = (file, text) => {
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const at = [];
  const walk = (n) => {
    if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === "check") at.push(n.getStart(sf));
    ts.forEachChild(n, walk);
  };
  walk(sf);
  return at;
};

const original = fs.readFileSync(VICTIM, "utf8");

try {
  console.log("\n── 1. Every harness passes on an intact tree ──");
  check(HARNESSES.length >= 2, `discovered ${HARNESSES.length} harness(es) on disk`);
  {
    // Every discovered harness must be in the suite, or it is verified here and
    // run nowhere.
    const pkg = fs.readFileSync(path.join(ROOT, "package.json"), "utf8");
    const missing = HARNESSES.filter((h) => !pkg.includes(path.basename(h.rel)));
    check(
      missing.length === 0,
      "and every one of them is wired into package.json",
      missing.map((h) => h.rel).join(", ")
    );
  }
  for (const h of HARNESSES) {
    // Run under V8 block coverage, so the evidence bar below can count the call
    // sites that EXECUTED rather than the lines that were printed.
    const covDir = fs.mkdtempSync(path.join(os.tmpdir(), "sigma-harness-cov-"));
    let before;
    const ranges = [];
    try {
      before = spawnSync(process.execPath, [h.abs], {
        cwd: ROOT,
        encoding: "utf8",
        env: { ...process.env, NODE_V8_COVERAGE: covDir },
      });
      const scriptUrl = pathToFileURL(fs.realpathSync(h.abs)).href;
      for (const name of fs.readdirSync(covDir).filter((n) => n.endsWith(".json"))) {
        const cov = JSON.parse(fs.readFileSync(path.join(covDir, name), "utf8"));
        for (const script of cov.result ?? []) {
          if (script.url === scriptUrl) for (const fn of script.functions ?? []) ranges.push(...fn.ranges);
        }
      }
    } finally {
      fs.rmSync(covDir, { recursive: true, force: true });
    }
    check(before.status === 0, `${h.rel} exits 0`);
    check(/BY EXECUTION/.test(before.stdout), "  and only then claims an execution attestation");
    check(
      /BY SOURCE/.test(before.stdout),
      "  while naming what it did NOT execute — Solana has no in-process VM here"
    );
    // ⚠️ AND IT MUST HAVE ACTUALLY CHECKED SOMETHING. Every assertion above is a
    // regex over stdout, so a harness whose entire main() body was deleted —
    // leaving the imports and the footer — still exits 0 and still prints
    // "BY EXECUTION". The footer is the CLAIM; the OK lines are the evidence.
    // ⚠️ TWO POPULATIONS NOBODY MEASURED (third sweep, S3#7). The bar compared
    // `declared` — the TEXT `check(` in the file, comments and strings included —
    // with `okLines`, PRINTED lines, where one call site inside a loop prints once
    // per iteration. So a harness gutted to a couple of dozen real assertions,
    // with `check(` written into comments until the ratchet below was met and one
    // check() looped until the floor was, passed every evidence check here. Both
    // sides are CALL SITES now: check() calls in the harness's syntax tree, run
    // counted only where V8's block coverage for this very run says the code at
    // that call executed. STATED LIMIT: a call V8 gives no block of its own is
    // judged by the smallest block around it.
    const sites = checkCallSites(h.abs, fs.readFileSync(h.abs, "utf8"));
    const executed = (at) => {
      let best = null;
      for (const r of ranges) {
        if (r.startOffset <= at && at < r.endOffset && (!best || r.endOffset - r.startOffset < best.endOffset - best.startOffset)) best = r;
      }
      return best !== null && best.count > 0;
    };
    const ran = sites.filter(executed).length;
    check(ranges.length > 0, `  and V8 block coverage was collected for its run`);
    // ⚠️ THE BAR IS PER-HARNESS, DERIVED FROM WHAT THE HARNESS DECLARES.
    // It was a single global `okLines >= 20` applied to harnesses containing 83
    // and 67 `check()` calls, so either could silently lose roughly three
    // quarters of its assertions and still be certified — and nothing anywhere
    // recorded what the count HAD been, so no drop was ever detectable. Read the
    // harness's own source and require most of them to have actually run. 80%
    // leaves room for checks inside conditional branches without leaving room
    // for a gutted section.
    const declared = sites.length;
    const floor = Math.floor(declared * 0.8);
    check(
      declared >= 20,
      `  ${h.rel} has ${declared} check() call sites in its code`
    );
    // ⚠️ A FLOOR READ FROM THE FILE UNDER TEST MOVES WITH THE GUTTING. `declared`
    // is re-read from the harness on every run, so deleting 65 of
    // harness-bigred-latch's 85 checks lowered the bar to 16 and certified it
    // "BY EXECUTION" on 20. The closure report called this hole closed; it was
    // not, and "nothing anywhere recorded what the count HAD been" stayed true.
    // So the counts are RECORDED here, as a ratchet: a harness may grow freely,
    // and shrinking one below its figure fails until that figure is lowered on
    // purpose, in a reviewed diff. A new harness has to be given one.
    // Counted in CALL SITES since S3#7, which a comment cannot inflate; the text
    // counts these replaced were 102 and 68.
    // ⚠️ harness-fee-split moved 75 -> 93 with the fee-split pivot (2026-10-11),
    // deliberately: the five Cashback checks were deleted with the kind, and the
    // SPLIT section that replaced them pins the pool's split read, the hour's
    // holders-only reversal and seed()'s no-rewrite rule (eight checks) and
    // creates a 10 / 20 / 40 launch BY EXECUTION, reading all three shares back
    // (fifteen more). It is a MINIMUM: a harness that loses checks must say so
    // here, in a commit, not drift under the floor.
    const RECORDED_MIN_CHECKS = {
      "scripts/evm/harness-bigred-latch.mjs": 102,
      "scripts/evm/harness-fee-split.mjs": 93,
    };
    const recorded = RECORDED_MIN_CHECKS[h.rel];
    check(recorded !== undefined, `  ${h.rel} has a recorded minimum call-site count`);
    check(
      recorded !== undefined && declared >= recorded,
      `  and still has at least its recorded ${recorded} call sites (${declared})`
    );
    check(
      ran >= floor,
      `  and ${ran} of those call sites EXECUTED in this run — at least ${floor} (80% of ${declared})`
    );
    // It must also have driven the VM, not merely read source.
    // ⚠️ THE OLD REGEX WAS ANSWERED BY THE FOOTER IT EXISTS TO REFUSE.
    // `/deployed|Deploying|deploy/i` over the whole stdout matched
    // harness-bigred-latch's own SUCCESS FOOTER, which prints
    // "`require!(deployed)` in execute_big_red) are asserted BY SOURCE" — inside
    // the sentence declaring that half is NOT executed. So the check the comment
    // calls "evidence of a real run, not a bare footer" was satisfied by exactly
    // a bare footer. Look only at CHECK lines, which a gutted body cannot print.
    const deployEvidence = (before.stdout.match(/^ {2}OK {4}.*deploy/gim) ?? []).length;
    check(
      deployEvidence > 0,
      `  and shows deployment evidence in its CHECK lines, not its footer (${deployEvidence})`
    );
  }

  console.log("\n── 2. Every harness REFUSES when the contracts do not compile ──");
  // A syntax error the compiler must reject. If a harness were still loading
  // stale artifacts, this run would sail through on the previous build.
  //
  // The backup is written HERE, one statement before the break, and removed in
  // the `finally` one statement after the restore. That is the whole window in
  // which the tree is invalid, and now the whole window in which BACKUP exists
  // — which is what lets the recovery block at the top of this file say
  // "the last run died while the tree was broken" and be telling the truth.
  // It used to be written before section 1, so a kill during the longest,
  // entirely read-only phase left a backup behind and the next run restored
  // over whatever the developer had edited since.
  fs.writeFileSync(BACKUP, original);
  fs.writeFileSync(VICTIM, `${original}\nthis is not solidity;\n`);
  for (const h of HARNESSES) {
    const broken = runHarness(h);
    check(broken.status !== 0, `${h.rel} exits non-zero on broken source (got ${broken.status})`);
    check(
      /ATTESTATION REFUSED/.test(broken.stderr + broken.stdout),
      "  and says REFUSED rather than reporting a pass"
    );
    check(!/BY EXECUTION/.test(broken.stdout), "  and makes no execution claim on the way out");
  }
} finally {
  fs.writeFileSync(VICTIM, original);
  if (fs.existsSync(BACKUP)) fs.unlinkSync(BACKUP);
}

console.log("\n── 3. The tree is restored and every harness passes again ──");
for (const h of HARNESSES) {
  const after = runHarness(h);
  check(after.status === 0, `${h.rel} exits 0 again`);
  check(
    /Attested against bytecode compiled by THIS run/.test(after.stdout),
    "  and attests against bytecode from that very run"
  );
}

console.log("\n── 4. A stale artifact cannot pass itself off as this run's ──");
// The manifest used to be built by LISTING build/evm, so an artifact left
// behind by an earlier build was hashed into the manifest and then compared
// against that same hash at load: guard #3 checking a value against itself. A
// contract renamed or deleted left its old bytecode loadable while both
// harnesses printed "attested against bytecode compiled by THIS run".
//
// This plants exactly that: an artifact for a contract no .sol defines.
const GHOST = path.join(ROOT, "build/evm/GhostContract.json");
try {
  fs.writeFileSync(
    GHOST,
    `${JSON.stringify(
      {
        contractName: "GhostContract",
        sourceName: "contracts/evm/DoesNotExist.sol",
        abi: [],
        bytecode: "0x00",
        deployedBytecode: "0xdeadbeef",
      },
      null,
      2
    )}\n`
  );
  const probe = spawnSync(
    process.execPath,
    ["-e", 'import("./scripts/evm/attest.mjs").then((m) => { m.artifact("GhostContract"); })'],
    { cwd: ROOT, encoding: "utf8" }
  );
  const out = probe.stdout + probe.stderr;
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, "build/evm/manifest.json"), "utf8"));
  check(
    !Object.prototype.hasOwnProperty.call(manifest.artifacts, "GhostContract"),
    "a stale artifact is NOT written into the manifest by the compile"
  );
  check(/ATTESTATION REFUSED/.test(out), "and loading it is REFUSED", out.slice(0, 200));
} finally {
  // Only the file this check just created, in the gitignored build directory.
  if (fs.existsSync(GHOST)) fs.unlinkSync(GHOST);
}

console.log("\n── 4b. An artifact IN the manifest, swapped after the compile ──");
// ⚠️ THE ONE GUARD THIS FILE NEVER DROVE.
// Section 4 plants a GHOST artifact — one the manifest has never heard of — so
// it exercises only the `!entry` half of attest.mjs's load check. The other
// half, `entry.bytecodeSha256 !== sha(art.deployedBytecode)`, is guard #3 in
// this module's own header: "catches an artifact swapped BETWEEN the compile
// and the read". Nothing here ever drove it.
//
// ⚠️ AND THE WINDOW IS NARROW, WHICH IS WHY THE FIRST ATTEMPT FAILED.
// compileAndVerify() runs at IMPORT, so swapping the artifact before importing
// attest.mjs is pointless: the compile rewrites it and the load sees a clean
// file. The probe therefore does the swap INSIDE the .then(), after the import
// has compiled and before artifact() reads — which is precisely the window the
// guard is documented to cover.
{
  const REL = "build/evm/SigmaPool.json";
  const REAL = path.join(ROOT, REL);
  const swapProbe = (mutate) =>
    spawnSync(
      process.execPath,
      [
        "-e",
        `const fs=require("fs");` +
          `import("./scripts/evm/attest.mjs").then((m)=>{` +
          `const a=JSON.parse(fs.readFileSync(${JSON.stringify(REL)},"utf8"));` +
          mutate +
          `fs.writeFileSync(${JSON.stringify(REL)},JSON.stringify(a,null,2));` +
          `m.artifact("SigmaPool");});`,
      ],
      { cwd: ROOT, encoding: "utf8" }
    );

  const before = fs.readFileSync(REAL, "utf8");
  try {
    // One byte of the DEPLOYED bytecode — the exact thing the hash covers.
    const probe = swapProbe('a.deployedBytecode=a.deployedBytecode.slice(0,-2)+"ff";');
    const out = probe.stdout + probe.stderr;
    check(probe.status !== 0, `a swap AFTER the compile is refused (exit ${probe.status})`);
    check(
      /is not the artifact this run built/.test(out),
      "and names the reason — the bytecode hash",
      out.slice(0, 200)
    );
    check(
      !/missing artifact/.test(out),
      "and it is the HASH comparison that fired, not the missing-entry branch"
    );
  } finally {
    fs.writeFileSync(REAL, before);
  }

  // The CREATION bytecode is a separate field and was never covered at all: the
  // hash guard read only `deployedBytecode` (runtime), while a deploy script
  // sends `bytecode` (creation). A swapped constructor — and any immutable it
  // plants — passed every check.
  try {
    const probe = swapProbe('a.bytecode=a.bytecode.slice(0,-2)+"ff";');
    const out = probe.stdout + probe.stderr;
    check(probe.status !== 0, "a swapped CONSTRUCTOR is refused too");
    check(
      /CREATION bytecode is not this run's/.test(out),
      "and says so specifically — the deployed code still matched",
      out.slice(0, 200)
    );
  } finally {
    fs.writeFileSync(REAL, before);
  }

  // The sourceName lock is a separate branch and was never driven either.
  try {
    const probe = swapProbe('a.sourceName="contracts/evm/SomewhereElse.sol";');
    const out = probe.stdout + probe.stderr;
    check(probe.status !== 0, "an artifact whose SOURCE moved is refused too");
    check(
      /came from contracts\/evm\/SomewhereElse\.sol/.test(out),
      "and names where it claims to have come from",
      out.slice(0, 200)
    );
  } finally {
    fs.writeFileSync(REAL, before);
  }
  // Leave the tree with an artifact that matches its manifest.
  spawnSync(process.execPath, [path.join(ROOT, "scripts/evm/compile.mjs"), "--quiet"], {
    cwd: ROOT,
  });
}

console.log("\n── 5. Two contracts with one name are REFUSED, not silently merged ──");
// Artifacts are written to `${name}.json` and keyed by contract NAME, so a
// second contract with the same name anywhere under contracts/evm overwrote the
// first — and the manifest hash was overwritten in the same loop iteration, so
// the load-time guard compared the survivor against ITSELF and passed. A shadow
// pool with different fee legs made every harness check go green while both
// still printed "Attested against bytecode compiled by THIS run".
const SHADOW_DIR = path.join(ROOT, "contracts/evm/mocks");
const SHADOW = path.join(SHADOW_DIR, "SigmaPool.sol");
try {
  fs.mkdirSync(SHADOW_DIR, { recursive: true });
  fs.writeFileSync(
    SHADOW,
    fs
      .readFileSync(path.join(ROOT, "contracts/evm/SigmaPool.sol"), "utf8")
      .replace("uint16 public constant CREATOR_FEE_BPS = 35;", "uint16 public constant CREATOR_FEE_BPS = 5;")
      .replace("uint16 public constant HOUSE_FEE_BPS = 65;", "uint16 public constant HOUSE_FEE_BPS = 95;")
  );
  const compiled = spawnSync(process.execPath, [path.join(ROOT, "scripts/evm/compile.mjs")], {
    cwd: ROOT,
    encoding: "utf8",
  });
  check(compiled.status !== 0, `the compile REFUSES a duplicate name (exit ${compiled.status})`);
  check(
    /COMPILE REFUSED — two contracts are both named "SigmaPool"/.test(compiled.stdout + compiled.stderr),
    "the compile REFUSES a duplicate contract name rather than picking a winner"
  );
  // ⚠️ AND IT MUST NAME BOTH SOURCES — WHICH THE CHECK ABOVE NEVER TESTED.
  // The message said "and names both sources rather than picking a winner"
  // while the regex matched only the headline. Delete the two lines of
  // compile.mjs that print the colliding paths and the refusal degrades to
  // "two contracts are both named SigmaPool. Rename one." with no indication of
  // WHICH files collide — the entire remediation — and this stayed green.
  // Section 4b's third probe already does it right, matching the actual path.
  check(
    /contracts\/evm\/SigmaPool\.sol/.test(compiled.stdout + compiled.stderr) &&
      /contracts\/evm\/mocks\/SigmaPool\.sol/.test(compiled.stdout + compiled.stderr),
    "and names BOTH colliding sources, which is the whole remediation",
    (compiled.stdout + compiled.stderr).slice(0, 300));
  const h = runHarness(HARNESSES[1]);
  check(h.status !== 0, "and no harness can then run at all");
  check(
    !/BY EXECUTION/.test(h.stdout),
    "so nothing claims an execution attestation against a shadowed artifact"
  );
} finally {
  // Only the directory this check created.
  if (fs.existsSync(SHADOW)) fs.unlinkSync(SHADOW);
  if (fs.existsSync(SHADOW_DIR)) fs.rmdirSync(SHADOW_DIR);
}
// Leave the tree compiled, so a later run does not inherit a refused build.
spawnSync(process.execPath, [path.join(ROOT, "scripts/evm/compile.mjs"), "--quiet"], { cwd: ROOT });

console.log("\n── 6. A harness AND compile:evm DEFER to a live owner — on the REAL lock path, then on a temp lock ──");
// Sections 2 and 5 make contracts/evm invalid on purpose. Any harness that
// compiles in that window used to report "ATTESTATION REFUSED — the contracts
// do not compile", which is true of what it read and false about the repo.
// MEASURED before the fix: 12 of 28 harness runs failed while this gate looped.
// After: 0 false failures in 1,718 runs, 1,717 of them deferred by name.
//
// The owner must be a LIVE process that is neither us nor our parent, or the
// deferral is exempted for our own children — so a real child is started, and
// it owns a TEMP probe lock. This gate's own lock is never lent to it.
{
  // ⚠️ AGAINST A TEMP LOCK — THIS GATE'S REAL LOCK IS NEVER HANDED OVER.
  // This section used to overwrite our own real lock with a child's pid for a
  // full harness run, then stamp our pid back in a `finally` over whatever lock
  // existed by then. Between those writes the tree belonged to nobody: once the
  // child was killed, a second run saw a dead holder and took the lock
  // legitimately, our `finally` overwrote it, and our exit then deleted it —
  // two holders, both free to break contracts/evm. The probe now points at its
  // own temp lock through SIGMA_ATTESTATION_LOCK_PROBE, and the real lock stays
  // ours throughout.
  const probeDir = fs.mkdtempSync(path.join(os.tmpdir(), "sigma-defer-probe-"));
  const probeLock = path.join(probeDir, "attestation.lock");
  const probeEnv = { ...process.env, SIGMA_ATTESTATION_LOCK_PROBE: probeLock };
  delete probeEnv.SIGMA_ATTESTATION_CLEARED;
  const runUnderProbe = (file, args = []) =>
    spawnSync(process.execPath, [file, ...args], { cwd: ROOT, encoding: "utf8", env: probeEnv });
  // ⚠️ AND ON THE REAL LOCK PATH, WITH NO OVERRIDE (round-1 R1-0 / R1-9).
  // Every probe further down sets SIGMA_ATTESTATION_LOCK_PROBE, so each one is
  // decided by the LEFT side of tree-under-test.mjs's
  //   process.env.SIGMA_ATTESTATION_LOCK_PROBE ?? path.join(ROOT, "build/evm/.attestation.lock")
  // and the right side — the path every real harness run and every
  // `npm run compile:evm` reads — ran in no gate in a way that could fail.
  // Sections 1-5 start their harnesses and compiles as this gate's DIRECT
  // children, and a direct child returns at the ppid exemption when that path
  // is right and at "no lock file" when it is wrong: the same result. So
  // dropping the dot from it, deleting it, or moving this file's LOCK elsewhere
  // left every gate green while nothing deferred to a running gate. Before
  // Item 6.13 this section wrote a child's pid into the REAL lock, which did
  // run that path; moving the probe to a temp lock removed the only run of it.
  //
  // No lock is written for this. The live owner is THIS gate, which holds LOCK
  // under its own pid. The entry point is started through one intermediary
  // node process, so its parent is the intermediary, the ppid exemption does
  // not apply, and this gate is a foreign owner to it — which is what a run
  // from another shell sees. The deferral must also name THIS gate's pid, which
  // only the real lock holds. STATED LIMIT: this runs in section 6, not inside
  // sections 2 and 5 where a run from another shell would meet the deferral;
  // the lock, its path and this gate's pid are the same for the whole run.
  const realEnv = { ...process.env };
  delete realEnv.SIGMA_ATTESTATION_LOCK_PROBE;
  delete realEnv.SIGMA_ATTESTATION_CLEARED;
  const runAsGrandchild = (file, args = []) =>
    spawnSync(
      process.execPath,
      [
        "-e",
        'const r = require("node:child_process").spawnSync(process.execPath, process.argv.slice(1), { stdio: "inherit" }); process.exit(r.status ?? 1);',
        file,
        ...args,
      ],
      { cwd: ROOT, encoding: "utf8", env: realEnv }
    );
  const namesThisGate = (out) =>
    new RegExp(`ATTESTATION DEFERRED[\\s\\S]*\\(pid ${process.pid}\\)`).test(out);
  {
    const viaHarness = runAsGrandchild(HARNESSES[0].abs);
    const out = viaHarness.stdout + viaHarness.stderr;
    check(
      viaHarness.status === 2,
      `on the REAL lock path, no override: a harness DEFERS to this live gate (exit 2, got ${viaHarness.status})`,
      out.slice(0, 300)
    );
    check(namesThisGate(out), `and names THIS gate (pid ${process.pid}) as the owner it read from that lock`);
    check(!/the contracts do not compile/.test(out), "and does NOT report a finding about the contracts");
    const viaCompile = runAsGrandchild(path.join(ROOT, "scripts/evm/compile.mjs"), ["--quiet"]);
    const compiledOut = viaCompile.stdout + viaCompile.stderr;
    check(
      viaCompile.status === 2,
      `on the REAL lock path, no override: compile:evm DEFERS to this live gate (exit 2, got ${viaCompile.status})`,
      compiledOut.slice(0, 300)
    );
    check(
      namesThisGate(compiledOut) && !/COMPILE REFUSED/.test(compiledOut),
      "and names THIS gate as the owner — never the false duplicate-contract report"
    );
  }
  // A live pid that is neither this process nor its parent — a real child we
  // start here and reap in the finally.
  const child = spawn(process.execPath, ["-e", "setTimeout(()=>{},30000)"], {
    stdio: "ignore",
  });
  try {
    fs.writeFileSync(probeLock, `${child.pid}\n`);
    const probe = runUnderProbe(HARNESSES[0].abs);
    check(probe.status === 2, `a harness DEFERS (exit 2, got ${probe.status})`);
    const out = probe.stdout + probe.stderr;
    check(/ATTESTATION DEFERRED/.test(out), "and says DEFERRED, naming the running gate");
    check(
      !/the contracts do not compile/.test(out),
      "and does NOT report a finding about the contracts"
    );
    // ⚠️ AND compile.mjs, BY EXECUTION. Its deferral is the reason
    // tree-under-test.mjs was extracted at all, and no gate ever ran it under a
    // foreign live owner: the harness above exits inside attest.mjs before it
    // spawns compile.mjs, and every other compile in this file — apart from the
    // real-lock grandchild run at the top of this section — is our own
    // exempted child. verify-lock §7 reads the call from source, and source
    // cannot see a call that is present but never reached.
    //
    // ⚠️ AND BEFORE IT WRITES. Exit 2 with the right words is also what a
    // deferral moved BELOW the artifact writes prints — after overwriting
    // build/evm from a tree that may be broken on purpose. So the deferred run
    // must leave every artifact exactly as it found it.
    const artifactDir = path.join(ROOT, "build/evm");
    const stamp = () =>
      fs.existsSync(artifactDir)
        ? fs
            .readdirSync(artifactDir)
            .filter((f) => f.endsWith(".json"))
            .sort()
            .map((f) => `${f}@${fs.statSync(path.join(artifactDir, f)).mtimeMs}`)
            .join("|")
        : "";
    const artifactsBefore = stamp();
    check(artifactsBefore.length > 0, "build/evm holds artifacts for the next check to protect");
    const compiled = runUnderProbe(path.join(ROOT, "scripts/evm/compile.mjs"), ["--quiet"]);
    const compiledOut = compiled.stdout + compiled.stderr;
    check(
      compiled.status === 2,
      `compile:evm DEFERS under a foreign live owner (exit 2, got ${compiled.status})`
    );
    check(
      /ATTESTATION DEFERRED/.test(compiledOut) && !/COMPILE REFUSED/.test(compiledOut),
      "and says DEFERRED — never the false duplicate-contract report"
    );
    check(stamp() === artifactsBefore, "and it deferred BEFORE writing a single artifact");
    // And a lock whose owner is DEAD must not block anything.
    child.kill("SIGKILL");
    await new Promise((r) => child.once("exit", r));
    fs.writeFileSync(probeLock, `${child.pid}\n`);
    const after = runUnderProbe(HARNESSES[0].abs);
    check(after.status === 0, `a DEAD owner's lock blocks nothing (exit ${after.status})`);
    // Read, not probed for existence: an existence probe of the real lock is
    // the check-then-take SHAPE verify-lock §6 bans in this file, and my first
    // version of this check failed that gate on its own patch.
    let realHolder = "(absent)";
    try {
      realHolder = fs.readFileSync(LOCK, "utf8").trim();
    } catch {
      /* absent — reported as such below */
    }
    check(
      realHolder === String(process.pid),
      "and this gate's REAL lock stayed ours for the whole section",
      `real lock holds ${realHolder}, this run is ${process.pid}`
    );
  } finally {
    child.kill("SIGKILL");
    fs.rmSync(probeDir, { recursive: true, force: true });
  }
}

console.log(
  failures === 0
    ? "\nThe attestation root refuses when it should, and only then.\n"
    : `\n${failures} check(s) FAILED.\n`
);
process.exit(failures === 0 ? 0 : 1);

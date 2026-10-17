#!/usr/bin/env node
// Every constant a test MIRRORS from a program must still equal its source.
//
// ── THE BUG THIS EXISTS FOR ──
// `tests/big-red.ts` declared `CREATOR_FEE_BPS = 45` and asserted "vault grew by
// exactly the 0.45% slice", while `programs/sigma-launchpad/src/constants.rs`
// has declared 50 since the fee model was fixed. The test would have FAILED if
// anyone had run it. Nobody did: the Anchor tests need a local validator, they
// are not in `verify:all`, and until 2026-09-21 mocha/chai/ts-mocha were not
// even installed in this checkout. A wrong constant sat in a test for weeks
// looking exactly like a right one.
//
// ── WHY A GATE AND NOT "RUN THE TESTS" ──
// Running the tests IS the better check, and it now works — but it needs a
// local validator, several minutes, and ~85 SOL of airdrop to reach graduation.
// That cannot live in a fail-fast chain that must run everywhere. This gate is
// the part of that check which needs NOTHING: it compares two integers in two
// files. It runs in milliseconds, in CI, on a laptop with no toolchain.
//
// A test asserting the wrong constant is worse than no test. It does not just
// fail to catch a regression — it invites someone to "fix" the PROGRAM to match
// the test, which is how a green suite ships a behaviour change nobody chose.
//
// ── WHY DISCOVERY AND NOT A LIST ──
// The obvious shape is a hardcoded table of (test const, rust const) pairs. That
// shape goes VACUOUS the first time someone adds a mirrored constant and does not
// add it to the table — the gate stays green while covering less, which is the
// failure mode this repo keeps finding. So instead: every ALL-CAPS numeric const
// in a test file must resolve to a Rust constant, either by exact name or by an
// explicit `// mirrors <RUST_NAME>` annotation, or be explicitly marked
// `// local` — and anything that resolves to none of those FAILS as UNCHECKED.
// Adding a constant without classifying it breaks the build. That is the point.
//
// Usage: npx tsx scripts/verify-test-constants.ts

import * as fs from "node:fs";
import * as path from "node:path";

const ROOT = path.resolve(__dirname, "..");

let failures = 0;
const check = (ok: boolean, msg: string, detail?: string) => {
  console.log(`  ${ok ? "OK  " : "FAIL"}  ${msg}`);
  if (!ok) {
    failures += 1;
    if (detail) console.log(`        ${detail}`);
  }
};

function walk(dir: string, re: RegExp): string[] {
  const abs = path.join(ROOT, dir);
  if (!fs.existsSync(abs)) return [];
  const out: string[] = [];
  for (const e of fs.readdirSync(abs, { withFileTypes: true })) {
    const rel = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...walk(rel, re));
    else if (re.test(e.name)) out.push(rel);
  }
  return out;
}

// ──────────────────────────────────────────────────────────────────────────
// 1. The Rust constant universe
// ──────────────────────────────────────────────────────────────────────────
// Integer-only, deliberately. A const whose value is a float, a string, a byte
// string (PDA seeds) or a call is not comparable to a TS numeric literal, so it
// is skipped rather than guessed at. `*`, `+`, `-` and references to other
// consts in the same universe are resolved, because the real constants are
// written that way: `85 * 1_000_000_000`, `TOTAL_SUPPLY - CURVE_TOKENS`.

type RustConst = { name: string; crate: string; file: string; line: number; expr: string; value: bigint | null };

const rustFiles = walk("programs", /\.rs$/);
/** name -> EVERY declaration of it. Four independent programs each having a
 *  `CONFIG_SEED` is correct design, not a defect, so this is a multimap and a
 *  duplicate name is not itself an error. What IS an error is a test MIRRORING
 *  an ambiguous name, because bare-name lookup would silently pick one. */
const rustConsts = new Map<string, RustConst[]>();

const CONST_RE = /^\s*pub const ([A-Z][A-Z0-9_]*)\s*:\s*[A-Za-z0-9_<>&\[\] ]+\s*=\s*([^;]+);/;
const crateOf = (f: string) => f.split("/")[1] ?? "?";

for (const f of rustFiles) {
  const lines = fs.readFileSync(path.join(ROOT, f), "utf8").split("\n");
  lines.forEach((ln, i) => {
    const m = CONST_RE.exec(ln);
    if (!m) return;
    const [, name, expr] = m;
    const entry: RustConst = { name, crate: crateOf(f), file: f, line: i + 1, expr: expr.trim(), value: null };
    rustConsts.set(name, [...(rustConsts.get(name) ?? []), entry]);
  });
}

/** Resolve an integer expression. References resolve WITHIN THE DECLARING CRATE
 *  first — `TOTAL_SUPPLY - CURVE_TOKENS` in sigma-launchpad must not silently
 *  pick up another program's same-named constant. Returns null when the
 *  expression is not integer arithmetic, which is a SKIP, never a pass. */
function evalExpr(expr: string, crate: string, depth = 0): bigint | null {
  if (depth > 8) return null;
  // ⚠️ UNDERSCORES ARE STRIPPED ONLY INSIDE NUMERIC LITERALS, AND THE WHOLE-STRING
  //    VERSION OF THIS LINE SILENTLY BROKE THE TWO CASES THIS FILE ADVERTISES.
  // It read `.replace(/_/g, "")` across the ENTIRE expression. That normalises
  // Rust's digit separators, which is wanted — `85 * 1_000_000_000` →
  // `85 * 1000000000` — but it also mangles every IDENTIFIER on the same line:
  //     `10 * LAMPORTS_PER_SOL`        → `10 * LAMPORTSPERSOL`
  //     `TOTAL_SUPPLY - CURVE_TOKENS`  → `TOTALSUPPLY - CURVETOKENS`
  // Neither mangled spelling is a key in `rustConsts`, so the reference branch
  // below returned null and the whole expression resolved to null. Those are not
  // invented shapes — they are sigma-bagwork::FLOOR_SOL and
  // sigma-launchpad::LP_RESERVED_TOKENS, and `TOTAL_SUPPLY - CURVE_TOKENS` is
  // quoted VERBATIM in section 1's header comment as a form this resolver
  // handles. It did not.
  //
  // AND THE FAILURE WAS WORSE THAN A SKIP. The docstring above calls null "a
  // SKIP, never a pass", which is true of an unmirrored constant — but once a
  // test mirrors it, section 2 turns `rust.value === null` into an outright
  // FAILURE ("the Rust side is not integer arithmetic"). So annotating a test
  // `// mirrors sigma-bagwork::FLOOR_SOL` broke the build ON THE ANNOTATION
  // while never once comparing the two numbers: a gate that rejected the
  // correct way to use it, which is precisely why FLOOR_SOL was un-mirrorable.
  //
  // Anchoring the pattern on a DIGIT fixes it and touches nothing else: `\b\d`
  // cannot match inside an identifier (there is no word boundary between `U`
  // and `6` in `U64_MAX`), so only real literals are rewritten. Measured across
  // this repo's 166 `pub const` declarations the change resolves exactly 2 MORE
  // constants — the two named above — and alters or loses the value of none.
  const e = expr
    .replace(/\/\/.*$/, "")
    .replace(/\b\d[\d_]*\b/g, (lit) => lit.replace(/_/g, ""))
    .trim();
  if (/^\(.*\)$/.test(e)) {
    let d = 0, wraps = true;
    for (let i = 0; i < e.length; i++) {
      if (e[i] === "(") d++;
      else if (e[i] === ")") { d--; if (d === 0 && i < e.length - 1) { wraps = false; break; } }
    }
    if (wraps) return evalExpr(e.slice(1, -1), crate, depth + 1);
  }
  if (/^-?\d+$/.test(e)) return BigInt(e);
  for (const op of ["+", "-", "*"] as const) {
    let d = 0;
    for (let i = e.length - 1; i > 0; i--) {
      const c = e[i];
      if (c === ")") d++;
      else if (c === "(") d--;
      else if (c === op && d === 0) {
        const l = evalExpr(e.slice(0, i), crate, depth + 1);
        const r = evalExpr(e.slice(i + 1), crate, depth + 1);
        if (l === null || r === null) return null;
        return op === "+" ? l + r : op === "-" ? l - r : l * r;
      }
    }
  }
  if (/^[A-Z][A-Z0-9_]*$/.test(e)) {
    const all = rustConsts.get(e) ?? [];
    const ref = all.find((c) => c.crate === crate) ?? (all.length === 1 ? all[0] : undefined);
    if (ref) return ref.value ?? evalExpr(ref.expr, ref.crate, depth + 1);
    return null;
  }
  return null;
}
const allConsts = [...rustConsts.values()].flat();
for (const c of allConsts) c.value = evalExpr(c.expr, c.crate);

console.log("\n── 1. The Rust constant universe is real and non-vacuous ──");
{
  // Structural, not a magic number: if a crate exists it must have contributed.
  // A hardcoded ">= N" premise is exactly what went vacuous in
  // verify-fee-invariants.ts when a crate was deleted.
  const crates = fs
    .readdirSync(path.join(ROOT, "programs"), { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => e.name);
  const barren = crates.filter((c) => !rustFiles.some((f) => f.startsWith(`programs/${c}/`)));
  check(crates.length > 0, `programs/ holds ${crates.length} crate(s): ${crates.join(", ")}`);
  check(barren.length === 0, "and every one of them contributed at least one .rs file", barren.join(", "));
  check(allConsts.length > 0, `and ${allConsts.length} pub const declaration(s) were parsed out of ${rustFiles.length} file(s)`);
  const resolved = allConsts.filter((c) => c.value !== null);
  check(resolved.length > 0, `and ${resolved.length} of them resolve to an integer (the rest are seeds/strings/floats — skipped, never passed)`);
}

// ──────────────────────────────────────────────────────────────────────────
// 2. Every mirrored test constant still matches its source
// ──────────────────────────────────────────────────────────────────────────
const TEST_CONST_RE = /^const ([A-Z][A-Z0-9_]*)\s*=\s*([0-9_]+)\s*;(.*)$/;
const MIRRORS_RE = /\/\/.*\bmirrors\s+([a-z0-9-]+::)?([A-Z][A-Z0-9_]*)/;
const LOCAL_RE = /\/\/.*\blocal\b/;

type Mirror = {
  testFile: string; testLine: number; testName: string; testValue: bigint;
  rust: RustConst | null; via: "name" | "annotation" | "qualified";
  annotated: string | null; candidates: RustConst[];
};

const testFiles = walk("tests", /\.ts$/);
const mirrors: Mirror[] = [];
const unresolved: Mirror[] = [];
const ambiguous: Mirror[] = [];
const locals: string[] = [];

/** `// mirrors NAME` or `// mirrors crate-name::NAME`. The qualified form is how
 *  a test mirrors a constant whose name several programs share. */
function resolve(spec: string): { hit: RustConst | null; candidates: RustConst[] } {
  const [a, b] = spec.includes("::") ? spec.split("::") : [null, spec];
  const candidates = (rustConsts.get(b) ?? []).filter((c) => !a || c.crate === a);
  return { hit: candidates.length === 1 ? candidates[0] : null, candidates };
}

for (const f of testFiles) {
  const lines = fs.readFileSync(path.join(ROOT, f), "utf8").split("\n");
  lines.forEach((ln, i) => {
    const m = TEST_CONST_RE.exec(ln);
    if (!m) return;
    const [, name, lit, tail] = m;
    if (LOCAL_RE.test(tail)) { locals.push(`${f}:${i + 1} ${name}`); return; }
    const am = MIRRORS_RE.exec(tail);
    const ann = am ? `${am[1] ?? ""}${am[2]}` : null;
    const { hit, candidates } = resolve(ann ?? name);
    const rec: Mirror = {
      testFile: f, testLine: i + 1, testName: name,
      testValue: BigInt(lit.replace(/_/g, "")),
      rust: hit, annotated: ann, candidates,
      via: ann ? (ann.includes("::") ? "qualified" : "annotation") : "name",
    };
    if (hit) mirrors.push(rec);
    else if (candidates.length > 1) ambiguous.push(rec);
    else unresolved.push(rec);
  });
}

console.log("\n── 2. Every mirrored constant equals its Rust source ──");
check(testFiles.length > 0, `${testFiles.length} test file(s) scanned: ${testFiles.join(", ")}`);
check(mirrors.length > 0, `and ${mirrors.length} constant(s) resolve to a Rust source — the comparison is not vacuous`);

for (const m of mirrors) {
  const rv = m.rust!.value;
  if (rv === null) {
    check(false,
      `${m.testName} (${m.testFile}:${m.testLine}) → ${m.rust!.name}`,
      `the Rust side is not integer arithmetic (${m.rust!.file}:${m.rust!.line} = "${m.rust!.expr}") so it cannot be compared. ` +
      `Mark the test const \`// local\` if it is genuinely independent.`);
    continue;
  }
  check(rv === m.testValue,
    `${m.testName} = ${m.testValue} matches ${m.rust!.name} (${m.rust!.file}:${m.rust!.line})` +
      (m.via === "annotation" ? "  [via // mirrors]" : ""),
    `${m.testFile}:${m.testLine} says ${m.testValue}, the program says ${rv}. ` +
      `THE PROGRAM IS THE SOURCE OF TRUTH — fix the test, do not "fix" the program to match it.`);
}

console.log("\n── 3. Nothing is silently unclassified ──");
check(unresolved.length === 0,
  unresolved.length === 0
    ? "every ALL-CAPS numeric const in tests/ is either mirrored or explicitly local"
    : `${unresolved.length} test constant(s) resolve to NO Rust constant`,
  unresolved.map((u) =>
    `${u.testFile}:${u.testLine}  const ${u.testName} = ${u.testValue};` +
    (u.annotated ? `  // mirrors ${u.annotated}  ← no such pub const in programs/` : "") +
    `\n        Fix one of three ways: rename it to the Rust constant's name, ` +
    `annotate it \`// mirrors <RUST_NAME>\`, or mark it \`// local\` if it is the test's own.`
  ).join("\n        "));

console.log("\n── 4. No mirror resolves to an ambiguous name ──");
{
  // Several programs declaring the same const name is CORRECT — four independent
  // crates each have a CONFIG_SEED. That is not what this checks. It checks that
  // no TEST mirrors such a name unqualified, because bare-name lookup would pick
  // whichever file happened to be walked last and the gate would then certify a
  // comparison against the wrong program.
  check(ambiguous.length === 0,
    ambiguous.length === 0
      ? `no mirror is ambiguous (${[...rustConsts.entries()].filter(([, v]) => v.length > 1).length} name(s) ARE shared across crates, but no test mirrors one unqualified)`
      : `${ambiguous.length} mirror(s) name a constant that several crates declare`,
    ambiguous.map((a) =>
      `${a.testFile}:${a.testLine}  ${a.testName} → "${a.annotated ?? a.testName}" matches ${a.candidates.length}:` +
      `\n          ${a.candidates.map((c) => `${c.crate}::${c.name} = ${c.value} (${c.file}:${c.line})`).join("\n          ")}` +
      `\n        Qualify it: \`// mirrors ${a.candidates[0].crate}::${a.candidates[0].name}\``
    ).join("\n        "));
}

console.log("\n════ TEST CONSTANTS MIRRORED FROM PROGRAM SOURCE ════\n");
if (mirrors.length === 0) console.log("  (none)");
for (const m of mirrors) {
  const rv = m.rust!.value;
  const ok = rv !== null && rv === m.testValue;
  console.log(
    `  ${ok ? "✓" : "✗"} ${m.testName.padEnd(20)} ${String(m.testValue).padStart(14)}` +
    `   ${m.rust!.name} (${m.rust!.file}:${m.rust!.line})`
  );
}
const shared = [...rustConsts.entries()].filter(([, v]) => v.length > 1);
if (shared.length) {
  console.log(`\n  ${shared.length} const name(s) are declared by more than one crate. That is fine —`);
  console.log(`  they are independent programs. A test mirroring one must QUALIFY it:`);
  for (const [n, v] of shared) console.log(`    · ${n.padEnd(18)} ${v.map((c) => c.crate).join(", ")}`);
}
if (locals.length) {
  console.log(`\n  ${locals.length} const(s) declared test-local and deliberately NOT compared:`);
  for (const l of locals) console.log(`    · ${l}`);
}
console.log(
  `\n  ⚠ THIS GATE COMPARES INTEGERS, NOT BEHAVIOUR. It cannot tell you the test's\n` +
  `    ASSERTION is right — only that the number it asserts against has not drifted\n` +
  `    from the program. Running the suite is still the real check:\n` +
  `        anchor test                      (accrual / config / reclaim)\n` +
  `        BIGRED_FIRING=1 anchor test      (adds graduate → migrate → execute_big_red)\n`
);
console.log("════════════════════════════════════════════════════\n");

if (failures > 0) {
  console.log(`${failures} failure(s). A test constant has drifted from the program it mirrors.\n`);
  process.exit(1);
}
console.log("Test constants match their program sources.\n");
process.exit(0);

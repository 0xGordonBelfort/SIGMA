#!/usr/bin/env node
// The comment stripper's own test suite.
//
// ── WHY THIS EXISTS ──
// Every gate that reads source as text goes through scripts/lib/strip-comments.mjs.
// If it removes too much, a check passes because the counter-evidence is gone. If
// it removes too little, a check passes because a COMMENT satisfied it. Both
// directions make gates green, which is why this file pins the exact cases that
// were found broken rather than trusting a reading of the scanner.
//
// Every case below is a real defect that shipped: the first in the two-line regex
// the gates each carried, the next three in the hand-rolled scanner that replaced
// it, all four found by adversarial review rather than by writing the scanner
// more carefully.
//
// Usage: node scripts/verify-stripper.mjs

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { stripComments } from "./lib/strip-comments.mjs";
import { bigRedPath } from "./lib/bigred-source.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

let failures = 0;
const check = (ok, msg, detail) => {
  if (!ok) failures += 1;
  console.log(`  ${ok ? "OK  " : "FAIL"}  ${msg}${!ok && detail ? `\n        ${detail}` : ""}`);
};
/** The stripped source must CONTAIN `keep` and NOT contain `drop`. */
const t = (msg, src, keep, drop, ext = "") => {
  const got = stripComments(src, ext);
  const kept = keep === null || got.includes(keep);
  const dropped = drop === null || !got.includes(drop);
  check(kept && dropped, msg, `got: ${JSON.stringify(got.slice(0, 220))}`);
};

console.log("\n── 1. The original two-line regex: `/*` inside a line comment ──");
t(
  "a `//` comment containing /* does not swallow the rest of the file",
  'const a = 1; // produced by /api/upload/*\nconst KEEP_ME = 2;\n/* real */ const AFTER = 3;',
  "KEEP_ME",
  "produced by"
);

console.log("\n── 2. Apostrophes and Rust lifetimes are not string delimiters ──");
t(
  "Rust: a lifetime does not open a multi-line pseudo-string",
  "pub struct Buy<'info> {\n    // this comment must go\n    pub user: Signer<'info>,\n}",
  "pub user",
  "this comment must go",
  ".rs"
);
t(
  "Rust: a char literal is still a literal",
  "let c = 'x'; // gone\nlet KEEP = 1;",
  "'x'",
  "gone",
  ".rs"
);
t(
  "TSX: an apostrophe in prose does not swallow the following lines",
  "<p>you can't withdraw it</p>\n// this comment must go\n<p>KEEP_ME</p>",
  "KEEP_ME",
  "this comment must go",
  ".tsx"
);
t(
  "JS: a real single-quoted string is still a string",
  "const s = 'http://x/*y'; // gone\nconst KEEP = 1;",
  "'http://x/*y'",
  "gone"
);

console.log("\n── 3. Nested template literals keep string/code parity ──");
t(
  "a nested template with /* inside does not delete the rest of the file",
  'const cls = `grid ${cols.map(c => `w-${c}/*`).join(" ")}`;\nconst KEEP_ME = 2;',
  "KEEP_ME",
  null
);
t(
  "and a comment INSIDE an interpolation is still stripped",
  "const x = `a ${ 1 /* gone */ + 2 } b`;\nconst KEEP = 1;",
  "KEEP",
  "gone"
);

t(
  // PumpMaxActionModal.tsx's Refund label: a `//` comment INSIDE `${}` whose
  // apostrophe the interpolation's depth scan read as a string delimiter.
  "an apostrophe in a // comment inside an interpolation opens no string",
  "const l = `a ${\n  // usdOf's dollars\n  x ? 1 : 2\n}`;\n// gone\nconst KEEP = 'y';\n// also gone",
  "KEEP",
  "gone"
);
t(
  "and a } inside an interpolation's comment does not close it early",
  "const l = `a ${ /* } */ x } b`; // gone\nconst KEEP = 1;",
  "KEEP",
  "gone"
);

console.log("\n── 4. A `/` that starts no regex is division, not a regex ──");
t(
  "a division on a continuation line does not eat the trailing comment",
  "const rate = totalFees\n  / totalVolume; // gone\nconst KEEP = 1;",
  "KEEP",
  "gone"
);
t(
  "a JSX closing tag does not put the scanner into regex mode",
  "<p>Fee</p> // gone\nconst KEEP = 1;",
  "KEEP",
  "gone"
);
t(
  "a JSX fragment close likewise",
  "return <>{x}</>; // formatEther(wei)\nconst KEEP = 1;",
  "KEEP",
  "formatEther"
);
// ⚠️ THIS SECTION USED TO PASS WITH THE REGEX BRANCH ENTIRELY DELETED.
// Its only positive case was `/https:\/\/[a-z]*/`, whose slashes are ALL
// backslash-escaped — so no bare `//` or `/*` ever appeared inside it and it
// passed whether or not regex literals were recognised at all. The other cases
// test only the NEGATIVE direction (division, `</div>`, `</>`), which a stripper
// with no regex support also gets right. Verified: deleting the
// `REGEX_ALLOWED_BEFORE` branch and its regexEnd lookahead left all 39 checks OK
// and the gate at exit 0, while the mutated stripper silently ate 76 characters
// of CODE from DockSemiExpanded.tsx (which verify-indexer §6c reads) and leaked
// 4,079 characters of COMMENT from sanitizeSvg.ts.
//
// A positive case only bites if the regex contains an UNESCAPED comment marker.
// Inside a character class `/` and `*` are literal, so both of these are valid
// JS that a stripper without regex support must get WRONG:
t(
  "a regex containing an unescaped // survives — a naive stripper reads a LINE comment",
  'const re = /x[//]y/; const KEEP = 1; // gone',
  "KEEP",
  "gone"
);
t(
  // ⚠️ THE ASSERTION HAS TO BE ON CODE THE MUTATION EATS. My first version of
  // this case asserted `ALSO` present / `gone` absent, and a stripper with no
  // regex support PASSED it: the phantom block comment opened at `[/*` closes
  // at the `*/` of `/* gone */`, which eats "gone" (satisfying the negative)
  // while `ALSO` sits safely after it. The code that actually disappears is
  // KEEP, between the regex and the real comment. Same defect as the case this
  // section exists to fix, one level up — caught by running the mutation.
  "and one containing an unescaped /* survives — a naive stripper opens a BLOCK comment",
  'const re = /a[/*]b/; const KEEP = 1;\n/* gone */\nconst ALSO = 2;',
  "KEEP",
  "gone"
);
t(
  "and the regex's own body is preserved, not truncated at the marker",
  'const re = /x[//]y/; const KEEP = 1;',
  "x[//]y",
  "gone"
);
t(
  "and a REAL regex containing an ESCAPED comment marker survives too",
  'const re = /https:\\/\\/[a-z]*/; // gone\nconst KEEP = 1;',
  "https:",
  "gone"
);

console.log("\n── 4b. SQL comments are `--`, and ONLY in SQL ──");
// A gate read a .sql migration through the stripper and got it back BYTE FOR
// BYTE, so "commented out the DDL" — the ordinary way a blocking constraint is
// disabled during a migration — was invisible to it.
t(
  "a -- line comment is removed from SQL",
  "ALTER TABLE t ADD CONSTRAINT c CHECK (x);\n-- gone\n",
  "ADD CONSTRAINT",
  "gone",
  ".sql"
);
t(
  "and a commented-out statement leaves nothing behind",
  '-- ALTER TABLE "Collection" ADD CONSTRAINT gone CHECK (x);\nSELECT 1;',
  "SELECT 1",
  "ADD CONSTRAINT",
  ".sql"
);
t(
  "a -- inside a string literal is DATA, not a comment",
  "INSERT INTO t VALUES ('a--b'); -- gone",
  "a--b",
  "gone",
  ".sql"
);
// ⚠️ THE IDENTIFIER MUST CONTAIN THE THING THE BRANCH EXISTS FOR.
// This case used "Collection" — no `--` inside it — so it passed with the
// entire double-quote branch DELETED, which made the commit's claim that §4b
// "covers all six cases" untrue of this one. An identifier containing `--` is
// the only input that can tell the branch from its absence.
t(
  'and a "quoted identifier" survives intact, even holding a --',
  'ALTER TABLE "we--ird" ADD CONSTRAINT k CHECK (1); -- gone',
  '"we--ird" ADD CONSTRAINT k',
  "gone",
  ".sql"
);

// ⚠️ THE BLOCK-COMMENT BRANCH HAD ZERO COVERAGE IN THIS FILE.
// §4b tested only `--`, so scripts/lib/strip-comments.mjs's `/* … */` branch
// could be deleted outright with all 39 checks green — while a migration
// commented out the other way became invisible to the gate reading it.
t(
  "a /* block */ comment is removed from SQL",
  "ALTER TABLE t ADD CONSTRAINT c CHECK (x);\n/* gone */\n",
  "ADD CONSTRAINT",
  "gone",
  ".sql"
);
t(
  "and a block-commented statement leaves nothing behind",
  '/* ALTER TABLE "Collection" ADD CONSTRAINT gone CHECK (x); */\nSELECT 1;',
  "SELECT 1",
  "ADD CONSTRAINT",
  ".sql"
);
// ⚠️ AND THEY NEST — POSTGRES SAYS SO. Closing at the FIRST `*/` emitted the
// DDL below the inner comment as LIVE CODE, which is GW-136 exactly, reached
// through the other syntax. Verified by execution before the fix: this input
// returned the ALTER TABLE intact.
t(
  "and NESTED block comments do not re-open the code below them",
  '/* off\n/* why */\nALTER TABLE "Collection" ADD CONSTRAINT gone CHECK (x);\n*/\nSELECT 1;',
  "SELECT 1",
  "ADD CONSTRAINT",
  ".sql"
);
t(
  "and the stray closing */ does not survive either",
  '/* off\n/* why */\nDROP TABLE t;\n*/\nSELECT 1;',
  "SELECT 1",
  "*/",
  ".sql"
);
// A `/*` inside a string is DATA, the same rule the `--` case already pins.
t(
  "a /* inside a string literal is DATA, not a comment",
  "INSERT INTO t VALUES ('a/*b'); -- gone",
  "a/*b",
  "gone",
  ".sql"
);
// ⚠️ AND NOWHERE ELSE. `--` is the DECREMENT OPERATOR in JS and Solidity, and
// in Rust — which has no decrement — two adjacent minus signs are a subtraction
// of a negation. Treating `--` as a comment in any of them eats live code.
t(
  "a JS decrement is NOT a comment",
  "let i = 2;\nwhile (i-- > 0) { KEEP(); }\n// gone",
  "i-- > 0",
  "gone"
);
// ⚠️ THIS CASE CONTAINED NO `--` AT ALL. It was named "a Rust range with a
// negative bound", tested `a - -b` (two tokens, a space between them), and so
// exercised nothing about `--` in a non-SQL language — the very property the
// section header above it claims.
//
// ⚠️ AND THE FIX FOR THAT CLAIMED A CHANGE IT NEVER MADE. This comment then
// said the Rust case "now" carried an adjacent `--`, while its input was still
// `a - -b`. With a `--`-as-comment rule added to the non-SQL scanner, the JS
// and Solidity cases failed and this one stayed green. The adjacent Rust form
// is `a--b` — rustc accepts it (a = 5, b = 3 prints 8) — and it is exactly
// the input such a rule eats.
t(
  "a Rust `a--b` is untouched, and the // comment beside it still goes",
  "let x = a--b; // gone\nlet KEEP = 1;",
  "let x = a--b;",
  "gone",
  ".rs"
);
t(
  "and a Solidity decrement is NOT a comment",
  "for (uint256 i = n; i > 0; i--) { KEEP(); } // gone",
  "i--) { KEEP(); }",
  "gone",
  ".sol"
);

console.log("\n── 5. Nothing that looks like a comment survives in the real sources ──");
// The measure that matters: CODE survives in the files named here, and NO comment
// survives in any source a gate reads — that half derived below, not listed.
const REAL = [
  // `swap` and `execute_big_red` carry a `<'info>` lifetime list since they
  // began reading remaining_accounts; the literal names the declaration as it
  // is deployed, because a stripper that ate `<'info>` would be a real bug.
  ["programs/sigma-dex/src/lib.rs", ".rs", "pub fn swap<'info>("],
  ["programs/sigma-launchpad/src/lib.rs", ".rs", "fn split_trade_fee(fee: u64)"],
  [bigRedPath("lib.rs"), ".rs", "pub fn execute_big_red<'info>("],
  ["programs/sigma-launchpad/src/constants.rs", ".rs", "pub const TRADE_FEE_BPS: u16 = 130;"],
  [bigRedPath("constants.rs"), ".rs", "pub const CREATOR_FEE_BPS: u16 = 50;"],
  ["contracts/evm/SigmaBondingCurve.sol", ".sol", "function sweepStalledReserve(address token)"],
  ["contracts/evm/SigmaPool.sol", ".sol", "function skim() external nonReentrant {"],
  ["contracts/evm/SigmaBigRed.sol", ".sol", "function fire(bool auto_, uint256 minTokensOut)"],
  ["src/components/dashboard/DashboardPanels.tsx", ".tsx", "CREATOR_FEE_LABEL"],
  ["src/components/collections/CreateCollectionModal.tsx", ".tsx", "reasonFor"],
  ["src/components/launchpad/LaunchCreateInline.tsx", ".tsx", "bigRedBuybackBps"],
  ["src/app/api/launchpad/metadata/route.ts", ".ts", "imageUrl is required"],
  ["src/lib/evm/indexMarkets.ts", ".ts", "GRADUATED_POOL_UNKNOWN"],
  ["src/lib/treasury/report.ts", ".ts", "solanaHeldLamports"],
  // The two files §3's note records a stripper mutation damaging, and the SQL
  // migration verify-robinhood-nft reads through the SQL branch.
  ["src/components/dock/DockSemiExpanded.tsx", ".tsx", "export function useDockFrameHeight("],
  ["src/lib/upload/sanitizeSvg.ts", ".ts", "export function sanitizeSvg(input: string): SanitizeResult"],
  ["prisma/sql/2026-08-30-compression-solana-only.sql", ".sql", 'ADD CONSTRAINT "Collection_compression_solana_only_ck"'],
];
for (const [rel, ext, mustKeep] of REAL) {
  const raw = fs.readFileSync(path.join(ROOT, rel), "utf8");
  const out = stripComments(raw, ext);
  // `//` or `/*` at the start of a line is a comment that survived. A bare `*`
  // is NOT counted: Rust's `**account.try_borrow_mut_lamports()` starts with one.
  const leaked = out
    .split("\n")
    .filter((l) => (ext === ".sql" ? /^\s*(--|\/\*)/ : /^\s*(\/\/|\/\*)/).test(l));
  check(leaked.length === 0, `${rel}: no comment lines survive`, leaked.slice(0, 3).join(" | "));
  // And it must not have eaten the CODE: a stripper that returns almost nothing
  // makes every negative check pass. A ratio floor is the wrong instrument —
  // constants.rs is ~75% docblock by design, and a blanket 35% failed two
  // correct files. Naming a declaration each file must still contain tests the
  // same property without guessing at prose density.
  check(out.includes(mustKeep), `${rel}: real code survives (${mustKeep.slice(0, 44)})`);
}

// ⚠️ "EVERY FILE THE GATES ACTUALLY READ" WAS A HAND-PICKED FOURTEEN.
// verify-indexer §6c strips every .ts/.tsx it walks under src; §3's own note
// records a stripper mutation that ate code from DockSemiExpanded.tsx and
// leaked comments from sanitizeSvg.ts, neither of which was listed; and no .sql
// file was listed at all while verify-robinhood-nft reads a migration through
// the SQL branch. The named files pin that code survives. This pins that no
// comment does, over every source under the roots the gates read — found by
// walking them.
{
  const roots = [
    ["src", /\.(ts|tsx|mjs|js)$/],
    ["programs", /\.rs$/],
    ["contracts/evm", /\.sol$/],
    ["prisma/sql", /\.sql$/],
  ];
  const skipDirs = new Set(["node_modules", "target", ".next", "build", "dist"]);
  const corpus = [];
  const perRoot = {};
  const walk = (root, dir, re) => {
    for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
      const rel = `${dir}/${e.name}`;
      if (e.isDirectory()) {
        if (!skipDirs.has(e.name)) walk(root, rel, re);
      } else if (re.test(e.name)) {
        corpus.push(rel);
        perRoot[root] = (perRoot[root] ?? 0) + 1;
      }
    }
  };
  for (const [dir, re] of roots) walk(dir, dir, re);
  const leaks = [];
  for (const rel of corpus) {
    const ext = path.extname(rel);
    const out = stripComments(fs.readFileSync(path.join(ROOT, rel), "utf8"), ext);
    const lead = ext === ".sql" ? /^\s*(--|\/\*)/ : /^\s*(\/\/|\/\*)/;
    // A comment-shaped line INSIDE a template literal is data — a CSS block in
    // a style string, quoted evidence in the audit corpus — and backtick parity
    // tells the two apart. STATED LIMIT: a backtick inside a quoted string or a
    // regex desynchronises the parity for the rest of that file.
    const jsFamily = ![".sql", ".rs", ".sol"].includes(ext);
    let ticks = 0;
    for (const line of out.split("\n")) {
      if (lead.test(line) && !(jsFamily && ticks % 2 === 1)) leaks.push(`${rel}: ${line.trim().slice(0, 70)}`);
      if (jsFamily) ticks += (line.match(/(?<!\\)`/g) ?? []).length;
    }
  }
  check(
    roots.every(([dir]) => (perRoot[dir] ?? 0) > 0),
    `the derived corpus spans every source root a gate reads (${corpus.length} files: ${JSON.stringify(perRoot)})`
  );
  check(REAL.every(([rel]) => corpus.includes(rel)), "and contains every file named above");
  check(
    leaks.length === 0,
    `and no comment survives in any of them (${leaks.length} leaked line(s))`,
    leaks.slice(0, 5).join(" | ")
  );
}

console.log(
  failures === 0
    ? "\nNo comment survives in any source a gate reads, and no code is eaten from the files named.\n"
    : `\n${failures} check(s) FAILED.\n`
);
process.exit(failures === 0 ? 0 : 1);

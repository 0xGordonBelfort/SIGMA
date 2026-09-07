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
t(
  "and a REAL regex containing a comment marker survives intact",
  'const re = /https:\\/\\/[a-z]*/; // gone\nconst KEEP = 1;',
  "https:",
  "gone"
);

console.log("\n── 5. Nothing that looks like a comment survives in the real sources ──");
// The measure that matters: run it over every file the gates actually read.
const REAL = [
  ["programs/sigma-dex/src/lib.rs", ".rs", "pub fn swap("],
  ["programs/sigma-launchpad/src/lib.rs", ".rs", "fn split_trade_fee(fee: u64)"],
  ["programs/sigma-launchpad-bigred/src/lib.rs", ".rs", "pub fn execute_big_red("],
  ["programs/sigma-launchpad/src/constants.rs", ".rs", "pub const TRADE_FEE_BPS: u16 = 130;"],
  ["programs/sigma-launchpad-bigred/src/constants.rs", ".rs", "pub const CREATOR_FEE_BPS: u16 = 50;"],
  ["contracts/evm/SigmaBondingCurve.sol", ".sol", "function sweepStalledReserve(address token)"],
  ["contracts/evm/SigmaPool.sol", ".sol", "function skim() external nonReentrant {"],
  ["contracts/evm/SigmaBigRed.sol", ".sol", "function fire(bool auto_, uint256 minTokensOut)"],
  ["src/components/dashboard/DashboardPanels.tsx", ".tsx", "CREATOR_FEE_LABEL"],
  ["src/components/collections/CreateCollectionModal.tsx", ".tsx", "reasonFor"],
  ["src/components/launchpad/LaunchCreateInline.tsx", ".tsx", "bigRedBuybackBps"],
  ["src/app/api/launchpad/metadata/route.ts", ".ts", "imageUrl is required"],
  ["src/lib/evm/indexMarkets.ts", ".ts", "GRADUATED_POOL_UNKNOWN"],
  ["src/lib/treasury/report.ts", ".ts", "solanaHeldLamports"],
];
for (const [rel, ext, mustKeep] of REAL) {
  const raw = fs.readFileSync(path.join(ROOT, rel), "utf8");
  const out = stripComments(raw, ext);
  // `//` or `/*` at the start of a line is a comment that survived. A bare `*`
  // is NOT counted: Rust's `**account.try_borrow_mut_lamports()` starts with one.
  const leaked = out.split("\n").filter((l) => /^\s*(\/\/|\/\*)/.test(l));
  check(leaked.length === 0, `${rel}: no comment lines survive`, leaked.slice(0, 3).join(" | "));
  // And it must not have eaten the CODE: a stripper that returns almost nothing
  // makes every negative check pass. A ratio floor is the wrong instrument —
  // constants.rs is ~75% docblock by design, and a blanket 35% failed two
  // correct files. Naming a declaration each file must still contain tests the
  // same property without guessing at prose density.
  check(out.includes(mustKeep), `${rel}: real code survives (${mustKeep.slice(0, 44)})`);
}

console.log(
  failures === 0
    ? "\nThe stripper removes every comment and no code, on every source a gate reads.\n"
    : `\n${failures} check(s) FAILED.\n`
);
process.exit(failures === 0 ? 0 : 1);

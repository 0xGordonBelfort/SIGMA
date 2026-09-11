#!/usr/bin/env node
// Assert programs/sigma-launchpad-bigred still matches programs/sigma-launchpad
// in every way that a SHARED CLIENT depends on.
//
// ── WHY THIS EXISTS ──
// The Big Red fork is deployed AT THE SAME PROGRAM ID as the original — that is
// exactly what NEXT_PUBLIC_LAUNCHPAD_BIGRED switches between. So one client
// serves both: src/lib/solana/programs.ts builds the account list, and
// src/lib/solana/marketDecode.ts decodes the Market. Anchor matches accounts
// POSITIONALLY and the decoder matches bytes by OFFSET, so any divergence
// between the two programs is not a compile error in either — it is every
// transaction on the fork failing, or a silent mis-read of trailing fields.
//
// That is not hypothetical. The 1.30%-split rewrite added a `creator` account
// to Buy and Sell and an `lp_fee_reserve` field to Market in the main program
// only. The fork kept compiling, and would have broken every buy the moment the
// flag was flipped. This file turns that class of bug into a failed check.
//
// Usage: node scripts/verify-fork-parity.mjs

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { stripComments } from "./lib/strip-comments.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const MAIN = "programs/sigma-launchpad/src";
const FORK = "programs/sigma-launchpad-bigred/src";

const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
/** ONE stripper for every gate — scripts/lib/strip-comments.mjs.
 *  The two-line regex each gate used to carry runs its BLOCK pass first, so a
 *  `//` comment containing the characters `/*` (a real one describes
 *  `/api/upload/*`) opened a phantom block that swallowed 29,684 of 35,271
 *  characters — and the checks reading that file went green because what they
 *  searched for could no longer be contradicted. Six copies had also drifted:
 *  some carried the `https://` guard, some did not, one gate stripped its
 *  Robinhood source and not its Solana one. */
const stripSol = (src) => stripComments(src, ".sol");

let failures = 0;
const check = (ok, msg, detail) => {
  if (!ok) failures += 1;
  console.log(`  ${ok ? "OK  " : "FAIL"}  ${msg}${!ok && detail ? `\n        ${detail}` : ""}`);
};

/** Field names of a #[account] struct, in declaration order. */
function accountStructFields(src, name) {
  const re = new RegExp(`pub struct ${name}\\s*\\{([\\s\\S]*?)\\n\\}`, "m");
  const body = src.match(re)?.[1];
  if (!body) return null;
  // `pub?` — a PRIVATE field inserted mid-struct shifts every byte after it and
  // was invisible to this check, which only looked for `pub`.
  //
  // ⚠️ THE TYPE IS PART OF THE LAYOUT. This captured only the NAME and threw
  // the type away, so `pub raised_lamports: u64` -> `u32` — or `bump: u8` ->
  // `u16` — passed all six section-1 checks while shifting every byte after it.
  // The whole point of the section is that a shared decoder reads the same
  // offsets, and offsets are made of SIZES, not names. `name: type` now.
  return [...body.matchAll(/^\s*(?:pub\s+)?([a-z_0-9]+)\s*:\s*([^,\n]+?)\s*,/gm)].map(
    (m) => `${m[1]}: ${m[2].trim()}`
  );
}

/** Field names of an Accounts context, in declaration order — the ORDINALS. */
function contextFields(src, name) {
  const re = new RegExp(`pub struct ${name}<'info>\\s*\\{([\\s\\S]*?)\\n\\}`, "m");
  const body = src.match(re)?.[1];
  if (!body) return null;
  return [...body.matchAll(/^\s*pub\s+([a-z_0-9]+)\s*:/gm)].map((m) => m[1]);
}

/** Field name, its Anchor attribute, AND its type — the parts that decide what
 *  an account may be, not merely what it is called.
 *
 *  ⚠️ contextFields() ABOVE DISCARDS THE CONSTRAINTS, and the sections that
 *  compare the fork to the main program used it. Every `address =`,
 *  `has_one =`, `seeds =`, `mut`, `init`, and Signer-vs-UncheckedAccount
 *  difference was therefore invisible: the fork could drop the pinned
 *  `address = market.creator` on its fee recipient and the only gate that
 *  compares the two programs still printed "identical". */
function contextFieldsFull(src, name) {
  const re = new RegExp(`pub struct ${name}<'info>\\s*\\{([\\s\\S]*?)\\n\\}`, "m");
  const body = src.match(re)?.[1];
  if (!body) return null;
  const out = [];
  // Each entry is any #[account(...)] attributes immediately above the field,
  // flattened, plus `name: Type`.
  const fieldRe = /((?:^\s*#\[[\s\S]*?\]\s*$\n?)*)^\s*pub\s+([a-z_0-9]+)\s*:\s*([^,\n]+?)\s*,/gm;
  for (const m of body.matchAll(fieldRe)) {
    const attrs = (m[1] ?? "").replace(/\s+/g, " ").trim();
    out.push(`${attrs} ${m[2]}: ${m[3].trim()}`.trim());
  }
  return out;
}

const mainState = read(`${MAIN}/state.rs`);
const forkState = read(`${FORK}/state.rs`);
const mainLib = read(`${MAIN}/lib.rs`);
const forkLib = read(`${FORK}/lib.rs`);
const mainConsts = read(`${MAIN}/constants.rs`);
/** The single client both programs share. Its key ORDER is the thing the
 *  program structs must match — checking a struct against itself proves
 *  nothing. */
const clientSrc = read("src/lib/solana/programs.ts");
const forkConsts = read(`${FORK}/constants.rs`);

console.log("\n── 1. Account LAYOUTS must be PREFIX-COMPATIBLE (one shared decoder) ──");
// Not equality: the fork legitimately APPENDS its own Big Red fields to Market.
// What the shared decoder actually requires is that the main program's fields
// come first, in the same order, so every offset it reads is still that field —
// and that nothing is appended in the MIDDLE, which is the failure that reads
// one field's bytes as another's. marketDecode.ts rejects an account SHORTER
// than it expects and tolerates a longer one, which is precisely why a
// superset is safe and a reordering is not.
for (const struct of ["Config", "Market", "Contribution"]) {
  const a = accountStructFields(mainState, struct) ?? [];
  const b = accountStructFields(forkState, struct) ?? [];
  const prefix = b.slice(0, a.length);
  check(
    a.length > 0 && JSON.stringify(a) === JSON.stringify(prefix),
    `${struct}: the fork's first ${a.length} fields are the main program's, in order` +
      (b.length > a.length ? ` (+${b.length - a.length} fork-only appended)` : ""),
    `main:   ${JSON.stringify(a)}\n        prefix: ${JSON.stringify(prefix)}`
  );
  // A fork-only field must never appear before the shared ones.
  const forkOnly = b.filter((f) => !a.includes(f));
  const firstForkOnlyIdx = forkOnly.length ? b.indexOf(forkOnly[0]) : b.length;
  check(
    firstForkOnlyIdx >= a.length,
    `${struct}: no fork-only field is interleaved among the shared ones`,
    `first fork-only field sits at index ${firstForkOnlyIdx}, shared count is ${a.length}`
  );
}

console.log("\n── 2. Account ORDINALS must match (Anchor matches positionally) ──");
// The fork legitimately adds ONE optional account to Buy and Sell: the
// ["bigred", mint] vault. Everything before it must be identical, and it must
// be the LAST slot before the programs — which is what bigRedVaultKeys() emits.
for (const ctx of ["Graduate", "ClaimPresale"]) {
  const a = contextFields(mainLib, ctx);
  const b = contextFields(forkLib, ctx);
  check(
    a !== null && b !== null && JSON.stringify(a) === JSON.stringify(b),
    `${ctx} accounts identical`,
    `main: ${JSON.stringify(a)}\n        fork: ${JSON.stringify(b)}`
  );
}
{
  // CreateLaunch now initialises the sibling BigRedState PDA, so the fork adds
  // one account here too. It is the price of keeping Market's LAYOUT identical,
  // and an added ACCOUNT is a client change while an added FIELD is an
  // unfixable account-layout break — see docs/market-layout-migration.md.
  const a = contextFields(mainLib, "CreateLaunch") ?? [];
  const b = contextFields(forkLib, "CreateLaunch") ?? [];
  const extra = b.filter((f) => !a.includes(f));
  check(
    extra.length === 1 && extra[0] === "big_red_state",
    "CreateLaunch: the fork adds exactly one account, big_red_state",
    `main: ${JSON.stringify(a)}\n        fork: ${JSON.stringify(b)}`
  );
  check(
    JSON.stringify(b.filter((f) => f !== "big_red_state")) === JSON.stringify(a),
    "CreateLaunch: and every shared account keeps its relative order"
  );
}
for (const ctx of ["Buy", "Sell"]) {
  const a = contextFields(mainLib, ctx) ?? [];
  const b = contextFields(forkLib, ctx) ?? [];
  const extra = b.filter((f) => !a.includes(f));
  check(
    extra.length === 2 &&
      extra[0] === "big_red_vault" &&
      extra[1] === "big_red_state",
    `${ctx}: the fork adds exactly two accounts, big_red_vault then big_red_state`,
    `extra: ${JSON.stringify(extra)}`
  );
  // Every main account must appear in the fork, in the same relative order.
  const bFiltered = b.filter((f) => a.includes(f));
  check(
    JSON.stringify(a) === JSON.stringify(bFiltered),
    `${ctx}: every shared account keeps its relative order`,
    `main: ${JSON.stringify(a)}\n        fork: ${JSON.stringify(bFiltered)}`
  );
  // ⚠️ THE PIN, NOT THE NAME. This tested only that a field called `creator`
  // exists in both — and contextFields() discards every Anchor constraint, so
  // deleting `address = market.creator` (the pin the check is NAMED after) left
  // it green. Without that pin the fee recipient is any account the caller
  // passes: the creator's entire fee stream, redirected by the trader.
  {
    const pin = /#\[account\(mut, address = market\.creator\)\]\s*pub creator:/;
    const mainCtx = contextFieldsFull(mainLib, ctx) ?? [];
    const forkCtx = contextFieldsFull(forkLib, ctx) ?? [];
    const pinned = (fields) =>
      fields.some((f) => /\bcreator:/.test(f) && /address = market\.creator/.test(f));
    void pin;
    check(
      pinned(mainCtx) && pinned(forkCtx),
      `${ctx}: both PIN the creator account to market.creator, not merely name it`,
      `main: ${mainCtx.find((f) => /\bcreator:/.test(f)) ?? "(absent)"}\n        fork: ${
        forkCtx.find((f) => /\bcreator:/.test(f)) ?? "(absent)"
      }`
    );
    // And every SHARED account must match on its constraints too, not just its
    // name and position — `mut`, `has_one`, `seeds`, Signer vs UncheckedAccount.
    const forkByName = new Map(
      forkCtx.map((f) => [f.match(/\b([a-z_0-9]+):/)?.[1] ?? f, f])
    );
    const drift = mainCtx.filter((f) => {
      const name = f.match(/\b([a-z_0-9]+):/)?.[1];
      return name && forkByName.has(name) && forkByName.get(name) !== f;
    });
    check(
      drift.length === 0,
      `${ctx}: and every shared account matches on CONSTRAINTS and TYPE, not just name`,
      drift
        .map((f) => `main: ${f}\n        fork: ${forkByName.get(f.match(/\b([a-z_0-9]+):/)[1])}`)
        .join("\n        ")
    );
  }
  check(
    a.includes("creator") && b.includes("creator"),
    `${ctx}: both carry a creator account at all`
  );
  // The ORDINAL, which this section's own comment says is what matters and
  // which it did not previously check. bigRedVaultKeys() splices the slot at a
  // fixed position; if the struct puts it elsewhere, every fork tx mis-aligns.
  // Derived from the CLIENT, not restated from the program. Deriving it from
  // the program made the check compare the struct against itself, which is true
  // however the client actually orders its keys.
  const builder = clientSrc.match(
    new RegExp(`export function build${ctx}Instruction[\\s\\S]*?keys: \\[([\\s\\S]*?)\\n    \\],`)
  )?.[1];
  const clientSlots = builder
    ? [...builder.matchAll(/pubkey: (?:args\.)?(\w+)|\.\.\.(bigRedVaultKeys)/g)].map(
        (m) => m[1] ?? "big_red_vault"
      )
    : null;
  const clientIdx = clientSlots ? clientSlots.indexOf("big_red_vault") : -1;
  check(
    clientSlots !== null && b.indexOf("big_red_vault") === clientIdx,
    `${ctx}: big_red_vault's ordinal matches the CLIENT's key list`,
    `program ${b.indexOf("big_red_vault")} vs client ${clientIdx} — ${JSON.stringify(clientSlots)}`
  );
}

console.log("\n── 3. Fee constants must match (same id, so same fee) ──");
// ⚠️ THREE PROBLEMS, ALL OF WHICH LET A DIVERGENCE THROUGH.
//  1. The name list was HAND-WRITTEN and omitted BPS_DENOMINATOR — the divisor
//     every checked bps value is relative to. Halving it in one program doubles
//     every fee there while all six checks stay green. GRADUATION_FEE_BPS was
//     missing too.
//  2. `constOf` hardcoded `u16`, so BPS_DENOMINATOR (a u64) could not have been
//     compared even if it had been listed.
//  3. Sections 1-3 read these files RAW while every later section strips them.
//     `String.match` returns the FIRST hit, so a commented-out declaration above
//     the live one is what constOf reports — the exact hazard the sibling check
//     later in this file documents and avoids.
//
// So: strip first, accept any integer type, and DERIVE the name list from the
// files instead of typing it.
const mainConstsStripped = stripComments(mainConsts, "constants.rs");
const forkConstsStripped = stripComments(forkConsts, "constants.rs");
const constOf = (src, name) => {
  const m = src.match(new RegExp(`pub const ${name}:\\s*u\\d+\\s*=\\s*([\\d_]+)`));
  return m ? Number(m[1].replace(/_/g, "")) : null;
};
{
  const namesIn = (src) =>
    [...src.matchAll(/pub const ([A-Z0-9_]+):\s*u\d+\s*=/g)].map((m) => m[1]);
  const mainNames = namesIn(mainConstsStripped);
  const shared = mainNames.filter((n) => constOf(forkConstsStripped, n) !== null);
  check(
    shared.length >= 8,
    `${shared.length} integer constants are declared in BOTH programs`,
    "too few to be the fee set — the comparison below would be near-vacuous"
  );
  // Every constant the two programs SHARE must agree. A hand-written list can
  // omit the one that matters; this cannot.
  const diverged = shared.filter(
    (n) => constOf(mainConstsStripped, n) !== constOf(forkConstsStripped, n)
  );
  check(
    diverged.length === 0,
    "and every one of them holds the same value in both",
    diverged
      .map(
        (n) => `${n}: main ${constOf(mainConstsStripped, n)} != fork ${constOf(forkConstsStripped, n)}`
      )
      .join("\n        ")
  );
  // The fee set specifically, named so a rename cannot quietly drop one from
  // the shared set above.
  for (const name of [
    "TRADE_FEE_BPS",
    "CREATOR_FEE_BPS",
    "REFERRAL_FEE_BPS",
    "LP_FEE_BPS",
    "TREASURY_FEE_BPS",
    "MAX_FEE_BPS",
    "BPS_DENOMINATOR",
  ]) {
    const a = constOf(mainConstsStripped, name);
    const b = constOf(forkConstsStripped, name);
    check(a !== null && a === b, `${name}: main ${a} == fork ${b}`);
  }
}

console.log("\n── 4. The LP reserve must have an exit that is NOT graduation ──");
// The standing rule: a bucket whose only exit is a threshold most launches
// never cross is a permanent loss. Both programs accrue lp_fee_reserve on every
// trade, so both need the sweep — and the sweep needs created_at to measure
// staleness against. Shipping the field without the sweep, or the sweep without
// the field, is the half-fix this check exists to prevent.
/** Rust comments follow the same lexical rules that matter here. */
/** Rust: `'` is a lifetime or char literal, never a multi-line string. */
const stripRust = (src) => stripComments(src, ".rs");

/** The body of one `pub fn`, so a check about the sweep cannot be satisfied by
 *  a line belonging to `buy`. */
function fnBody(src, name) {
  const i = src.indexOf(`pub fn ${name}(`);
  if (i === -1) return null;
  // Walk braces from the first `{` after the signature.
  const start = src.indexOf("{", i);
  let depth = 0;
  for (let j = start; j < src.length; j++) {
    if (src[j] === "{") depth++;
    else if (src[j] === "}") {
      depth--;
      if (depth === 0) return src.slice(start, j + 1);
    }
  }
  return null;
}

/** The body of one `#[derive(Accounts)] pub struct X<'info>`. */
function ctxBody(src, name) {
  const m = src.match(new RegExp(`pub struct ${name}<'info>\\s*\\{([\\s\\S]*?)\\n\\}`, "m"));
  return m ? m[1] : null;
}

for (const [name, libRaw, constsRaw] of [
  ["main", mainLib, mainConsts],
  ["fork", forkLib, forkConsts],
]) {
  const lib = stripRust(libRaw);
  const consts = stripRust(constsRaw);
  const sweep = fnBody(lib, "sweep_stalled_lp_reserve");
  const sweepCtx = ctxBody(lib, "SweepStalledLpReserve");

  check(!!sweep, `${name}: sweep_stalled_lp_reserve exists`);
  // SCOPED TO THE SWEEP. These were file-wide, so "STALL_PERIOD_SECONDS
  // appears somewhere" was satisfied by a doc comment, "pub caller: Signer"
  // by any other context, and "address = config.platform_treasury" by
  // Buy/Sell/Graduate — none of which say anything about the sweep.
  // ⚠️ A BARE IDENTIFIER TEST. Flipping the comparator so a FRESH market is
  // sweepable keeps the identifier in the body and the check passed. Pin the
  // comparison: elapsed time must be AT LEAST the stall period.
  check(
    !!sweep &&
      /now\.saturating_sub\(last_activity_at\) >= STALL_PERIOD_SECONDS/.test(sweep) &&
      /STALL_PERIOD_SECONDS/.test(consts),
    `${name}: the sweep ITSELF requires elapsed >= STALL_PERIOD_SECONDS`
  );
  // ⚠️ `!has_one = authority` IS NOT HOW A SIGNER GETS PINNED HERE. A one-line
  // `#[account(address = config.authority)]` above `pub caller` makes the sweep
  // authority-only and leaves the forbidden string absent — the exit stops
  // being permissionless while the check still says it is. Forbid ANY address
  // or has_one constraint on the caller itself.
  {
    const callerDecl =
      sweepCtx?.match(/((?:^\s*#\[[\s\S]*?\]\s*$\n?)*)^\s*pub caller:.*$/m)?.[0] ?? "";
    check(
      !!sweepCtx && /pub caller: Signer<'info>/.test(sweepCtx),
      `${name}: the sweep's OWN context takes a plain Signer`
    );
    check(
      callerDecl.length > 0 && !/address\s*=|has_one\s*=|constraint\s*=/.test(callerDecl),
      `${name}: and the caller carries NO pin, so the exit stays permissionless`,
      callerDecl.replace(/\s+/g, " ").trim()
    );
  }
  check(
    !!sweepCtx && /address = config\.platform_treasury/.test(sweepCtx),
    `${name}: the sweep's OWN destination account is pinned to the treasury`
  );
  // ⚠️ AND THE TRANSFER MUST TARGET IT. The check above asserts only that the
  // Accounts struct DECLARES a pinned treasury; it never looks at where the
  // lamports go. Redirecting them to the anonymous caller —
  // `debit_market(..., &ctx.accounts.caller, amount)` — left it green, and the
  // sweep is permissionless, so anyone could take the reserve.
  check(
    !!sweep && /debit_market\(&ctx\.accounts\.market, &ctx\.accounts\.treasury, amount\)/.test(sweep),
    `${name}: and the transfer actually TARGETS that treasury account`
  );
  // GW-044: this was `/m\.last_activity_at = Clock::get.../.test(lib)`, which
  // cannot fail unless the STRONGER count check below (>= 3 stamps) also fails
  // — a duplicate that read as an extra line of coverage in every run. The
  // count subsumes it, so the useful thing to assert here instead is the
  // FIELD's existence in state, which the count does NOT imply.
  check(
    /pub last_activity_at: i64,/.test(name === "main" ? mainState : forkState),
    `${name}: Market declares last_activity_at, so staleness has somewhere to live`
  );
  // The stall period must be a real duration, not a token value that happens
  // to parse — a 1-second window would pass every check above.
  // From the STRIPPED source: read raw, a commented-out constant could supply
  // the value while the live one said something else.
  const secs = consts.match(/STALL_PERIOD_SECONDS: i64 = ([^;]+);/)?.[1] ?? "";
  const days = Function(`"use strict";return (${secs})`)() / 86400;
  check(days >= 30, `${name}: the stall window is a real one (${days} days)`);
}
for (const [name, lib] of [["main", mainLib], ["fork", forkLib]]) {
  // Two stamps minimum: creation is one, and every TRADE must reset the clock.
  // With only the creation stamp the sweep measures AGE, and a healthy market
  // older than the stall period gets its LP leg swept — repeatedly.
  const stamps = (stripRust(lib).match(/m\.last_activity_at = Clock::get\(\)\?\.unix_timestamp/g) ?? []).length;
  check(
    stamps >= 3,
    `${name}: the stall clock is reset on trades, not only at creation (${stamps} stamps)`
  );
}

// ── THE SAME PROPERTY ON THE EVM SIDE ──
// The two blocks above check the two Anchor programs and stopped there, so the
// Solidity port could measure AGE while every gate went green — and it did:
// sweepStalledReserve compared against `createdAt`, which is written once and
// never updated, so a healthy 91-day-old Robinhood market would have its held
// LP and protocol legs swept to the treasury, repeatedly, and the pool it
// eventually seeded would be short by the whole swept LP leg. Checking a rail
// on two of its three implementations is how the third one loses it.
{
  const curveSrc = stripSol(read("contracts/evm/SigmaBondingCurve.sol"));
  // ⚠️ A FILE-WIDE COUNT NEVER CHECKS WHERE THE STAMPS ARE, NOR THAT THEY RUN.
  // Wrapping buy's stamp as `if (snipeTax > 0) { m.lastActivityAt = ...; }`
  // keeps the literal count at 3 while the clock stops advancing for any buy
  // more than a few seconds after launch — the market then ages into
  // sweepability while trading normally. Scope to buy() and sell(), and require
  // the stamp on the UNCONDITIONAL path of each.
  const stamps = (curveSrc.match(/m\.lastActivityAt = uint64\(block\.timestamp\);/g) ?? []).length;
  for (const fn of ["buy", "sell"]) {
    const body =
      curveSrc.match(new RegExp(`function ${fn}\\([^)]*\\)[^{]*\\{[\\s\\S]*?\\n    \\}`))?.[0] ?? "";
    check(body.length > 0, `evm: ${fn}() was found, to scope its stamp check`);
    check(
      /m\.lastActivityAt = uint64\(block\.timestamp\);/.test(body),
      `evm: ${fn}() stamps the stall clock`
    );
    // Unconditional: the statement's own line must not sit inside an `if`
    // opened after the function's own brace and still unclosed at that point.
    const at = body.indexOf("m.lastActivityAt = uint64(block.timestamp);");
    const before = at >= 0 ? body.slice(0, at) : "";
    const opens = (before.match(/\{/g) ?? []).length;
    const closes = (before.match(/\}/g) ?? []).length;
    check(
      at >= 0 && opens - closes === 1,
      `evm: and does so UNCONDITIONALLY — not inside a branch that can be skipped`,
      `nesting depth ${opens - closes} (1 = the function body itself)`
    );
  }
  check(
    stamps >= 3,
    `evm: the stall clock is reset on trades, not only at creation (${stamps} stamps)`
  );
  // ⚠️ THE EVM BLOCK NEVER SAID WHERE THE MONEY GOES. It asserts three rails —
  // the last-activity gate, no createdAt, a zero clock failing closed — and not
  // the one property its Rust counterpart does name. `claimable[treasury]` ->
  // `claimable[msg.sender]` passed every check in the block, and
  // sweepStalledReserve is permissionless.
  {
    const evmSweepBody =
      curveSrc.match(/function sweepStalledReserve\([\s\S]*?\n    \}/)?.[0] ?? "";
    check(evmSweepBody.length > 0, "evm: sweepStalledReserve was found, to scope its checks");
    check(
      /claimable\[treasury\] \+= amount;/.test(evmSweepBody),
      "evm: and the swept reserve is credited to the TREASURY, not the caller"
    );
    check(
      !/claimable\[msg\.sender\]/.test(evmSweepBody),
      "evm: and never to msg.sender — the sweep is permissionless"
    );
  }
  // SCOPED to sweepStalledReserve's own body. A file-wide grep for
  // `lastActivityAt` is satisfied by the three stamps above and proves nothing
  // about what the sweep actually compares.
  const sweepBody =
    curveSrc.match(/function sweepStalledReserve\(address token\) external nonReentrant \{[\s\S]*?\n    \}/)?.[0] ?? "";
  check(sweepBody.length > 0, "evm: sweepStalledReserve() was found to scope the checks below");
  check(
    /block\.timestamp < uint256\(m\.lastActivityAt\) \+ STALL_PERIOD/.test(sweepBody),
    "evm: the sweep gates on LAST ACTIVITY"
  );
  check(
    !/createdAt/.test(sweepBody),
    "evm: and does NOT read createdAt — that field is the snipe-tax epoch"
  );
  check(
    /if \(m\.lastActivityAt == 0\) revert NotStalled\(\);/.test(sweepBody),
    "evm: an unstamped clock fails CLOSED rather than reading as the epoch"
  );

  // ── EVERY BUCKET NEEDS AN EXIT THAT DOES NOT DEPEND ON A KEY ──
  // migrate() is authority-only by design — an automatic migrate is a hot key
  // with standing authority over every market — but it was the ONLY exit for
  // lpReservedQuote, the whole raise plus the accrued LP leg. Lose that key and
  // nothing in the contract can move it: sweepStalledReserve refuses graduated
  // markets, buy/sell revert, and there is no proxy.
  const stalledBody =
    curveSrc.match(/function migrateStalled\(address token\) external nonReentrant \{[\s\S]*?\n    \}/)?.[0] ?? "";
  check(stalledBody.length > 0, "evm: migrateStalled() exists — the raise has a second exit");
  // ⚠️ A MODIFIER NAME IS ONE SPELLING. An inline `if (msg.sender != authority)
  // revert ...` gates the function identically and leaves `onlyAuthority`
  // absent. The exit exists so the raise does not depend on one key surviving;
  // reading msg.sender at all defeats that.
  {
    const stalledSig = curveSrc.match(/function migrateStalled\([^{]*\{/)?.[0] ?? "";
    check(
      !/only[A-Z]\w*/.test(stalledSig),
      "evm: migrateStalled carries no access modifier"
    );
    check(
      !/msg\.sender/.test(stalledBody),
      "evm: and never reads msg.sender — PERMISSIONLESS in any spelling"
    );
  }
  check(
    /ISigmaPoolFactory\(poolFactory\)\.create\(/.test(stalledBody),
    "evm: it DEPLOYS the pool rather than accepting an address"
  );
  // ⚠️ A TAUTOLOGY. `stalledBody` is captured by a regex whose literal prefix IS
  // `function migrateStalled(address token) external nonReentrant {`, so
  // `.split("{")[0]` is always exactly that string — it cannot contain
  // `address pool` for any content of any source file. Read the signature from
  // the file instead, so a second parameter would actually be visible.
  check(
    !/function migrateStalled\([^)]*\baddress pool\b/.test(curveSrc),
    "evm: it takes no pool argument at all — a fake can answer any getter, so there is nothing to substitute"
  );
  check(
    /block\.timestamp < uint256\(m\.lastActivityAt\) \+ STALL_PERIOD/.test(stalledBody),
    "evm: and it is time-boxed, so it cannot race a normal migrate"
  );
  // It is an EXIT for a graduated market's raise, not an alternative route TO
  // graduation. Both preconditions were present and neither was asserted.
  check(
    /if \(!m\.graduated\) revert NotGraduatable\(\);/.test(stalledBody),
    "evm: it CANNOT bypass graduation — an ungraduated market is refused"
  );
  check(
    /if \(m\.migrated\) revert AlreadyGraduated\(\);/.test(stalledBody),
    "evm: and it is one-shot, so it cannot re-migrate a market"
  );
  {
    // "Destination is a contract, never an EOA" is only true because the
    // factory constructs one — `new` cannot yield an EOA. Asserting the
    // factory's body, not just that migrateStalled calls it.
    const factorySrc = stripSol(read("contracts/evm/SigmaPoolFactory.sol"));
    check(
      /pool = address\(new SigmaPool\(launchpad, token, creator, treasury\)\);/.test(factorySrc),
      "evm: the factory CONSTRUCTS the pool, so the destination is a contract by construction"
    );
    // ⚠️ THE NEGATIVE LOOKAHEAD ONLY REJECTED A LOWERCASE NAME THAT IS NOT
    // `create...`. `function Seed(`, `function _move(`, a `receive()`, a
    // `fallback()`, a modifier, or `function createAndDrain(` all passed — five
    // of six added-function mutations. Enumerate what IS there instead.
    {
      const fns = [...stripSol(factorySrc).matchAll(/function\s+([A-Za-z_][\w]*)\s*\(/g)].map(
        (m) => m[1]
      );
      check(
        fns.length === 1 && fns[0] === "create",
        `evm: the factory declares exactly ONE function, create (found: ${fns.join(", ") || "none"})`
      );
      check(
        !/\breceive\s*\(\s*\)\s*external|\bfallback\s*\(\s*\)\s*external/.test(stripSol(factorySrc)),
        "evm: and no receive/fallback — it cannot take custody of anything"
      );
      check(
        !/\bmodifier\s+\w+|\bowner\b|\bauthority\b/.test(stripSol(factorySrc)),
        "evm: and holds no owner or authority — it cannot be a privileged party"
      );
    }
  }
}

// Stripped, not raw: `String.match` returns the FIRST hit, so a stale value
// left in a comment above the live declaration satisfied the equality while the
// two compiled constants diverged — the precise hazard the sibling check in
// this file documents and avoids.
const stallMain = mainConstsStripped.match(/STALL_PERIOD_SECONDS: i64 = ([^;]+);/)?.[1];
const stallFork = forkConstsStripped.match(/STALL_PERIOD_SECONDS: i64 = ([^;]+);/)?.[1];
check(
  !!stallMain && stallMain === stallFork,
  `both programs use the same stall period (${stallMain})`
);

console.log("\n── 4b. Error CODES must line up, not just error names ──");
{
  // Anchor derives each code as 6000 + variant index, which the main program's
  // errors.rs says in a comment. The fork inserted two variants at indices 2
  // and 3 and shifted all seventeen shared variants below them by two, so 6002
  // meant Unauthorized in one program and FeeBelowCreatorSlice in the other.
  // The fork is deployed AT THE MAIN PROGRAM'S ID and marketDecode.ts treats
  // the main IDL as canonical for that id, so an error map from one used
  // against the other mislabels every revert from 6002 up — reporting a failed
  // slippage check as "Market has already graduated".
  // ⚠️ THE PATTERN WAS BLIND TO MOST WAYS A VARIANT CAN BE WRITTEN. `[A-Z][A-Za-z]*`
  // with a trailing comma misses a digit (`Error2`), an underscore, a payload
  // (`Foo(u64)`), a struct variant, and one declared without a trailing comma —
  // so an INSERTED variant of any of those shapes was invisible, and Anchor
  // derives 6000 + index, which is the exact off-by-N renumbering this section
  // exists to catch. It also skipped `#[msg(...)]` attribute lines correctly
  // only by accident.
  const variants = (src) => {
    const body = src.split("pub enum LaunchpadError {")[1] ?? "";
    // Everything up to the closing brace of the enum.
    const inner = body.split(/\n\}/)[0] ?? "";
    return [...inner.matchAll(/^ {4}([A-Za-z_][A-Za-z0-9_]*)\s*(?:\([^)]*\)|\{[^}]*\})?\s*,?\s*$/gm)]
      .map((m) => m[1])
      // Attribute lines start with `#`, so they never match; this drops any
      // stray keyword that could.
      .filter((n) => !["pub", "enum", "impl"].includes(n));
  };
  const mainV = variants(read("programs/sigma-launchpad/src/errors.rs"));
  const forkV = variants(read("programs/sigma-launchpad-bigred/src/errors.rs"));
  check(mainV.length > 15, `main declares ${mainV.length} error variants`);
  check(forkV.length >= mainV.length, `fork declares ${forkV.length}, a superset`);
  const misplaced = mainV
    .map((name, i) => [name, i, forkV.indexOf(name)])
    .filter(([, i, j]) => i !== j);
  check(
    misplaced.length === 0,
    "every SHARED variant sits at the same index in both, so 6000+i means one thing",
    misplaced.map(([n, i, j]) => `${n}: main ${6000 + i} vs fork ${j < 0 ? "MISSING" : 6000 + j}`).join(", ")
  );
  // ⚠️ "AT THE TOP" WAS NOT TESTED. The file was searched whole and unstripped,
  // so the banner could be moved to the last line, inside a `#[msg("...")]`
  // string, or below the enum — anywhere the next person adding a variant will
  // never see it — and the check still reported OK. The whole value of this
  // line is its POSITION.
  {
    const errSrc = read("programs/sigma-launchpad-bigred/src/errors.rs");
    const bannerIdx = errSrc.indexOf("FORK-ONLY VARIANTS ARE APPENDED AFTER THEM. DO NOT INSERT.");
    const enumIdx = errSrc.indexOf("pub enum LaunchpadError {");
    check(
      bannerIdx >= 0 && enumIdx > 0 && bannerIdx < enumIdx,
      "and the fork says so ABOVE the enum, where the next person adding one will read it",
      bannerIdx < 0 ? "banner absent" : `banner at ${bannerIdx}, enum at ${enumIdx}`
    );
    // And it must be a real comment line, not text inside an #[msg("...")].
    const bannerLine = errSrc.slice(0, bannerIdx).split("\n").pop() ?? "";
    check(
      bannerIdx >= 0 && /^\s*\/\/\/?/.test(bannerLine),
      "and it is a comment line, not a string inside an attribute"
    );
  }
}

console.log("\n── 4d. ONE fee-split formula, not two ──");
{
  // The fork computed its legs as a slice of the trade NOTIONAL while main
  // computed a slice of the FEE. Equal only while config.trade_fee_bps is
  // pinned — which both do — and even then they round differently: brute
  // forcing 0..200,000 lamports, the creator and LP legs disagreed by up to one
  // lamport in ~19% of sizes, first at 200. The fork is deployed at the MAIN
  // program's id, so flipping to it changed the dust economics of every trade.
  for (const [name, lib] of [["main", mainLib], ["fork", forkLib]]) {
    check(
      /fn split_trade_fee\(fee: u64\) -> Result<FeeLegs>/.test(lib),
      `${name}: derives its legs from split_trade_fee(fee)`
    );
    // ⚠️ A SIGNATURE IS NOT A CALL. The check above tests only that the
    // function is DECLARED, so the whole split could be re-inlined at the buy
    // and sell call sites — different arithmetic, different legs — with the
    // gate still printing OK. Both trade paths must actually call it.
    {
      const calls = (stripRust(lib).match(/split_trade_fee\(/g) ?? []).length;
      check(
        calls >= 3,
        `${name}: and buy() and sell() CALL it (${calls} occurrences: 1 definition + 2 sites)`,
        "a declared-but-uncalled splitter is the split being done somewhere else"
      );
    }
    // ⚠️ ALL THREE SUBTRACTIONS, NOT THE FIRST. This matched only
    // `let treasury = fee .checked_sub(creator)` — so deleting the referral and
    // lp subtractions from BOTH programs left the gate fully green while the
    // four legs OVER-SUM the fee by referral+lp on every single trade. The
    // remainder is only a remainder if everything else is taken out of it.
    check(
      /let treasury = fee\s*\.checked_sub\(creator\)\s*\.and_then\(\|v\| v\.checked_sub\(referral\)\)\s*\.and_then\(\|v\| v\.checked_sub\(lp\)\)/.test(
        stripRust(lib).replace(/\s+/g, " ").replace(/ \./g, " .")
      ) ||
        /let treasury = fee[\s\S]{0,200}?checked_sub\(creator\)[\s\S]{0,120}?checked_sub\(referral\)[\s\S]{0,120}?checked_sub\(lp\)/.test(
          stripRust(lib)
        ),
      `${name}: and the treasury leg subtracts ALL THREE others, so the legs cannot over-sum`
    );
    const stripped = stripRust(lib);
    // ⚠️ TWO OF FOUR LEGS, TWO HARDCODED BASE SPELLINGS, and `fee_base` does not
    // occur anywhere in the main program. So `fee_cut(<anything>,
    // TREASURY_FEE_BPS)` or `..., REFERRAL_FEE_BPS)` — the historical bug with
    // one token changed — sailed through. The rule is that a leg comes from
    // split_trade_fee and from nowhere else: forbid fee_cut with ANY leg
    // constant, whatever base it is handed.
    check(
      !/fee_cut\([^)]*,\s*(?:LP|CREATOR|REFERRAL|TREASURY)_FEE_BPS\s*\)/.test(stripped),
      `${name}: no leg is carved from the notional behind the fee's back — any leg, any base`,
      stripped.match(/fee_cut\([^)]*,\s*(?:LP|CREATOR|REFERRAL|TREASURY)_FEE_BPS\s*\)/)?.[0]
    );
  }
  // The CODE must carry no trace of the deleted clamp either. Comments may
  // describe it historically — two do, both saying plainly that it is gone —
  // but a `.min(fee)` in stripped source means it came back.
  for (const [name, lib] of [["main", mainLib], ["fork", forkLib]]) {
    check(
      !/\.min\(fee\)|\.min\(fee_after_lp\)/.test(stripRust(lib)),
      `${name}: no .min(fee) clamp on a fee leg — split_trade_fee makes it unnecessary`
    );
  }

  // The pin is what makes the two bases equivalent at all; it must hold in both
  // programs at every entry point, or the shared formula is being fed different
  // fees.
  for (const [name, lib] of [["main", mainLib], ["fork", forkLib]]) {
    // ⚠️ A FILE-WIDE COUNT NAMED AFTER FOUR SPECIFIC FUNCTIONS. Nothing tied a
    // pin to a call site, so deleting buy()'s pin and duplicating
    // initialize_config's kept the count at 4 and the check green — while the
    // hot path ran unpinned. Check each function's own body.
    const stripped2 = stripRust(lib);
    const pins = (stripped2.match(/require!\([\s\S]{0,40}?trade_fee_bps == TRADE_FEE_BPS/g) ?? []).length;
    check(pins >= 4, `${name}: trade_fee_bps is pinned to TRADE_FEE_BPS at ${pins} sites`);
    for (const fn of ["initialize_config", "update_config", "buy", "sell"]) {
      const body = fnBody(stripped2, fn);
      check(
        !!body && /require!\([\s\S]{0,40}?trade_fee_bps == TRADE_FEE_BPS/.test(body),
        `${name}: and ${fn}() carries the pin in its OWN body`
      );
    }
  }
}

console.log("\n── 4e. The Market layout cannot move without saying so ──");
{
  // Anchor allocates 8 + INIT_SPACE at init and Borsh-deserializes the EXACT
  // struct on every later read, so an account allocated by one version cannot
  // be read by a program expecting a larger one. The fork appends four Big Red
  // fields (190 -> 202 bytes) AND is designed to deploy at the main program's
  // id, where markets already exist on devnet. See docs/market-layout-migration.md.
  const SIZES = {
    Pubkey: 32, u64: 8, i64: 8, u128: 16, u32: 4, u16: 2, u8: 1, bool: 1, i32: 4,
    LaunchMode: 1, MarketStatus: 1, "[u8; 32]": 32,
  };
  const sizeOf = (src) => {
    const body = src.split("pub struct Market {")[1]?.split("\n}")[0] ?? "";
    let total = 0;
    let unknown = [];
    for (const m of body.matchAll(/^\s*pub ([a-z_0-9]+):\s*([^,\n]+?),\s*$/gm)) {
      const t = m[2].trim();
      if (t in SIZES) total += SIZES[t];
      else unknown.push(`${m[1]}: ${t}`);
    }
    return { total, unknown };
  };
  const version = (src) =>
    Number((src.match(/pub const MARKET_LAYOUT_VERSION: u8 = (\d+);/) ?? [])[1] ?? -1);

  // ⚠️ THE SAME SIZE AND THE SAME VERSION, BOTH PROGRAMS. That is the invariant
  // the sibling-PDA design guarantees: the fork adds NO fields to Market, so a
  // Market written by either program is readable by the other. Adding a field to
  // Market itself now fails this gate, which is the point — it would reintroduce
  // exactly the break that moving the fields closed.
  const EXPECT = { main: { bytes: 190, version: 1 }, fork: { bytes: 190, version: 1 } };
  for (const [name, statePath, constPath] of [
    ["main", "programs/sigma-launchpad/src/state.rs", "programs/sigma-launchpad/src/constants.rs"],
    ["fork", "programs/sigma-launchpad-bigred/src/state.rs", "programs/sigma-launchpad-bigred/src/constants.rs"],
  ]) {
    const { total, unknown } = sizeOf(read(statePath));
    check(unknown.length === 0, `${name}: every Market field's size is known`, unknown.join(", "));
    check(
      total === EXPECT[name].bytes,
      `${name}: Market is ${EXPECT[name].bytes} bytes (got ${total})`,
      "Market's layout is SHARED by both programs — the fork is deployed at the " +
        "main program's id and Anchor deserializes the exact struct, so a Market " +
        "written by one must read in the other. A fork-only field belongs on the " +
        "BigRedState sibling PDA, not here. If this really is a change to BOTH " +
        "programs, bump MARKET_LAYOUT_VERSION in both and write the migration " +
        "down in docs/market-layout-migration.md."
    );
    check(
      version(read(constPath)) === EXPECT[name].version,
      `${name}: MARKET_LAYOUT_VERSION is ${EXPECT[name].version}`
    );
  }
  check(
    version(read("programs/sigma-launchpad/src/constants.rs")) ===
      version(read("programs/sigma-launchpad-bigred/src/constants.rs")),
    "the two layouts share a version — a Market from either program reads in the other"
  );
  // And the fields really are on the sibling, not back on Market.
  const forkState = stripRust(read("programs/sigma-launchpad-bigred/src/state.rs"));
  check(
    /pub struct BigRedState \{/.test(forkState),
    "the BigRedState sibling account exists"
  );
  for (const f of ["big_red_enabled", "big_red_buyback_bps", "big_red_target_sol", "big_red_auto_fired"]) {
    check(!new RegExp(`pub ${f}:`).test(forkState), `Market carries no ${f} field`);
  }
  check(
    /pub const BIG_RED_STATE_SEED: &\[u8\] = b"bigred_state";/.test(
      read("programs/sigma-launchpad-bigred/src/constants.rs")
    ) && /Buffer.from\("bigred_state"\)/.test(read("src/lib/solana/programs.ts")),
    "and the Rust seed and the TS derivation agree on the seed string"
  );
}

console.log("\n── 4f. The in-place upgrade must not brick existing markets ──");
{
  // ⚠️ OPTION A TRADED ONE MIGRATION BREAK FOR ANOTHER, AND ONLY ONE WAS CLOSED.
  // Moving the Big Red fields off Market made the LAYOUT break unrepresentable.
  // But buy/sell now REQUIRE the ["bigred_state", mint] PDA — correctly, since
  // reading its absence as "disabled" is a routing bypass a caller could forge
  // by omission — and only `create_launch` could `init` it. This fork deploys at
  // the SAME program id as sigma-launchpad, so every market that already exists
  // has no such PDA: after the upgrade every buy and sell on it fails with
  // AccountNotInitialized, permanently, with no instruction able to fix it.
  const forkStripped = stripRust(forkLib);
  check(
    /pub fn init_big_red_state\(ctx: Context<InitBigRedState>\)/.test(forkStripped),
    "a backfill instruction exists, so a pre-existing market can be unbricked"
  );
  {
    const ctxBlock =
      forkStripped.match(/pub struct InitBigRedState<'info> \{[\s\S]*?\n\}/)?.[0] ?? "";
    check(ctxBlock.length > 0, "its Accounts context was found");
    check(
      /init,\s*payer = payer,[\s\S]{0,160}?seeds = \[BIG_RED_STATE_SEED, market\.mint\.as_ref\(\)\]/.test(
        ctxBlock
      ),
      "and it INITS the PDA at the seed buy/sell read"
    );
    // It must prove the mint is a real launch of this program, or the PDA could
    // be created against an arbitrary key.
    check(
      /seeds = \[MARKET_SEED, market\.mint\.as_ref\(\)\], bump = market\.bump/.test(ctxBlock),
      "and requires the MARKET PDA, so it cannot be created for an arbitrary mint"
    );
    // Permissionless is the point — anyone may unbrick — but it must grant
    // nothing, so it may not be gated on the creator AND may not enable.
    check(
      !/has_one = creator/.test(ctxBlock),
      "and is permissionless — a brick nobody can clear is the same as a brick"
    );
    check(
      !/init_if_needed/.test(ctxBlock),
      "and uses init, not init_if_needed — no re-initialisation path over a live latch"
    );
  }
  {
    const body =
      forkStripped.match(/pub fn init_big_red_state[\s\S]*?\n    \}/)?.[0] ?? "";
    check(
      /brs\.enabled = false;/.test(body) &&
        /brs\.buyback_bps = 0;/.test(body) &&
        /brs\.auto_fired = false;/.test(body),
      "and it writes the DISABLED state — identical to what create_launch writes"
    );
    check(
      !/enabled = true/.test(body),
      "so an anonymous caller cannot switch Big Red on for a market they do not own"
    );
  }
  // Enabling stays creator-only.
  {
    const cfg =
      forkStripped.match(/pub struct ConfigureBigRed<'info> \{[\s\S]*?\n\}/)?.[0] ?? "";
    check(
      /has_one = creator/.test(cfg),
      "configure_big_red is still has_one = creator — the backfill grants nothing"
    );
  }
}

console.log("\n── 4c. The fork's PROSE must not describe a dead fee model ──");
{
  const forkConsts = read("programs/sigma-launchpad-bigred/src/constants.rs");
  // The constants drifted to 45/15/70 once and were fixed; the docblock above
  // them drifted at the same moment and was not. A comment is the only source
  // of truth a compiler cannot check, which is why it needs a gate.
  check(
    !/0\.45%|45 bps\)|Referral\s+0\.15%|House\s+0\.70%/.test(forkConsts),
    "no 45/15/70 split survives in the fork's comments"
  );
  // ⚠️ ONE HISTORICAL SENTENCE FRAGMENT WAS BANNED while the message claims the
  // far broader property. Any rewording of the same false idea passes. Ban the
  // IDEA: the fee is split four ways, so no comment may describe it arriving
  // whole at one destination.
  check(
    !/routes it to platform_treasury|entire fee to (the )?treasury|whole fee to (the )?treasury|one undivided|single transfer to (the )?treasury/i.test(
      forkConsts
    ),
    "and it no longer claims the fee is taken in one undivided transfer, in any wording"
  );
  check(
    !/^pub const HOUSE_FEE_BPS/m.test(stripRust(forkConsts)),
    "the dead HOUSE_FEE_BPS alias is gone — it had no readers in the crate"
  );
  // ⚠️ THIS LOOP BUILT A REGEXP AND NEVER USED IT. `const re = new RegExp(...)`
  // was dead code, so the section under the heading "The fork's PROSE must not
  // describe a dead fee model" performed ZERO prose-versus-value verification —
  // its four checks asserted only that the constants are DECLARED, which the
  // section above already covers. The whole point is that the trailing comment
  // on each line agrees with the number beside it; that is now what is checked.
  for (const name of ["CREATOR_FEE_BPS", "REFERRAL_FEE_BPS", "LP_FEE_BPS", "TREASURY_FEE_BPS"]) {
    const decl = forkConsts.match(
      new RegExp(`pub const ${name}: u16 = (\\d+);([^\\n]*)`)
    );
    check(!!decl, `${name} is still declared in the fork`);
    if (decl) {
      const bps = Number(decl[1]);
      const prose = decl[2] ?? "";
      const stated = prose.match(/(\d+\.\d\d)%/);
      check(
        !!stated,
        `${name}: its comment states a percentage, so prose and value can be compared`,
        prose.trim()
      );
      check(
        !!stated && Math.abs(Number(stated[1]) - bps / 100) < 1e-9,
        `${name}: and that percentage MATCHES the value (${bps} bps = ${(bps / 100).toFixed(2)}%)`,
        stated ? `comment says ${stated[1]}%` : undefined
      );
    }
  }
}

// Labelled 4e until item 6.76 — the same label as the Market-layout section at
// 744, so every "§4e" citation named two sections. The layout keeps 4e: five
// citations mean it, one meant this.
console.log("\n── 4g. A full-balance sell must CLAMP, never revert ──");
{
  // ⚠️ THE STANDING FUND-TRAP RULE, ON ALL THREE IMPLEMENTATIONS.
  // buy_tokens_out FLOORS in the buyer's favour, so k = virtual_sol *
  // virtual_token shrinks on every buy while real_sol_reserves is exactly
  // virtual_sol - INIT_VIRTUAL_SOL. Selling the whole circulating supply
  // therefore quotes STRICTLY MORE than the curve holds — by the accumulated
  // rounding dust the buyer was given.
  //
  // Measured against the real constants (VS0=30e9, VT0=1.073e15, 130 bps):
  //   after ONE 1 SOL buy   real = 987,000,000   sell 100% quotes 987,000,001
  //   after fifty 1 SOL buys the holder must leave 50 base units behind
  // So `require!(sol_out_gross <= real_sol_reserves)` made "sell 100%" — the
  // most common sell there is — impossible for the sole or final holder,
  // permanently, with an error naming arithmetic rather than the cause.
  //
  // The EVM port had this right; both Anchor programs did not. Checking a rail
  // on one of its three implementations is how the other two lose it.
  for (const [name, lib] of [["main", mainLib], ["fork", forkLib]]) {
    const sellBody = fnBody(stripRust(lib), "sell");
    check(!!sellBody, `${name}: sell() was found, to scope the clamp checks`);
    check(
      !!sellBody &&
        /if sol_out_gross > m\.real_sol_reserves \{\s*sol_out_gross = m\.real_sol_reserves;/.test(
          sellBody
        ),
      `${name}: sell() CLAMPS the gross to what the curve holds`
    );
    check(
      !!sellBody && !/require!\(sol_out_gross <= m\.real_sol_reserves/.test(sellBody),
      `${name}: and does NOT revert on it — that was the fund trap`
    );
    // The fee must be cut from the CLAMPED gross, or the legs over-sum by the
    // dust; and the slippage floor must be checked AFTER, or it protects a
    // figure the caller will not receive.
    check(
      !!sellBody &&
        sellBody.indexOf("sol_out_gross = m.real_sol_reserves") <
          sellBody.indexOf("curve::fee_cut(sol_out_gross"),
      `${name}: the fee is cut from the CLAMPED gross`
    );
    check(
      !!sellBody &&
        sellBody.indexOf("curve::fee_cut(sol_out_gross") <
          sellBody.indexOf("require!(sol_out >= min_sol_out"),
      `${name}: and min_sol_out is checked after the clamp, on the real payout`
    );
  }
  // And the EVM twin, which is where the correct version already lived.
  check(
    /if \(quoteOutGross > m\.realQuoteReserves\) quoteOutGross = m\.realQuoteReserves;/.test(
      stripSol(read("contracts/evm/SigmaBondingCurve.sol"))
    ),
    "evm: sell() clamps too — the rail holds on all three"
  );
}

console.log("\n── 5. The fork must not strand the LP reserve ──");
// Stripped, like every neighbouring check. This was the ONE unstripped read in
// the file, so a commented-out accrual satisfied it while the live code had
// none — the precise hazard this file's own header documents.
check(
  /m\.lp_fee_reserve\s*=\s*m\.lp_fee_reserve\.checked_add/.test(stripRust(forkLib)),
  "fork accrues lp_fee_reserve on trade"
);
// SCOPED TO graduate(). `m.lp_fee_reserve = 0;` also appears in create_launch's
// initialisation, so the file-wide version passed on a fork whose graduate()
// never touched the reserve at all.
// ⚠️ "FOLDS THE RESERVE INTO THE SEED" WAS NEVER CHECKED. Both checks asserted
// only that the identifier `accrued_lp` appears somewhere in the body and that
// the zeroing statement exists — so DELETING the `.checked_add(accrued_lp)`
// from the seed arithmetic left them green, and the reserve would be zeroed
// without ever reaching the pool. That is the LP leg destroyed at graduation,
// which is the failure this whole section is named for.
for (const [name, lib] of [["fork", forkLib], ["main", mainLib]]) {
  const grad = fnBody(stripRust(lib), "graduate");
  check(!!grad, `${name} graduate() was found, to scope the fold checks`);
  check(
    !!grad && /let accrued_lp = ctx\.accounts\.market\.lp_fee_reserve;/.test(grad),
    `${name} graduate() reads the accrued LP reserve`
  );
  check(
    !!grad && /\.checked_add\(accrued_lp\)/.test(grad),
    `${name} graduate() ADDS it into the seed — the fold itself, not just the name`
  );
  check(
    !!grad && /m\.lp_fee_reserve = 0;/.test(grad),
    `${name} graduate() then zeroes it, so it cannot be spent twice`
  );
  // Order matters: zeroing BEFORE the read would fold a zero.
  check(
    !!grad &&
      grad.indexOf("let accrued_lp") < grad.indexOf("m.lp_fee_reserve = 0;"),
    `${name} graduate() reads the reserve BEFORE zeroing it`
  );
}

console.log(
  failures === 0
    ? "\nFork parity: the two programs agree everywhere one client depends on.\n"
    : `\n${failures} check(s) FAILED — do NOT set NEXT_PUBLIC_LAUNCHPAD_BIGRED=1.\n`
);
process.exit(failures === 0 ? 0 : 1);

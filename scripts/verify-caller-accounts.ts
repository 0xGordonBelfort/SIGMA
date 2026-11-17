#!/usr/bin/env node
// Every Anchor call site in tests/ and scripts/ must supply what the program
// will demand — checked in verify:all, not at first invocation.
//
// ── THE BUGS THIS EXISTS FOR ──
// Four in one round, all the same shape: an instruction grew an account and a
// caller was not updated. Anchor's TypeScript client refuses the call while
// BUILDING —
//
//   node_modules/@coral-xyz/anchor/.../program/common.js:
//     if (!accounts[acc.name]) throw new Error(`Account \`${acc.name}\` not provided.`);
//
// — for BOTH `.accounts()` and `.accountsPartial()` (measured; "partial" does not
// mean lenient about accounts it cannot resolve). So nothing was silently wrong
// and nothing reached the chain. What happened instead is worse in its own way:
// the call site was DEAD, and stayed dead until somebody ran it.
//
//   • migrate            — 4 optionals, 3 callers
//   • execute_big_red    — "Account `poolQuoteVault` not provided", 8 sites
//   • launchpad-e2e swap — 11 keys for a 19-account instruction
//   • launchpad-e2e buy  — missing `mint`, dead since the stage-2 Token-2022
//                          change, TWO releases before anyone noticed
//
// The last one is the argument for this gate: scripts/launchpad-e2e.ts is the
// only end-to-end exercise of the DEX fee split, and it could not run at all.
// `verify-client-ordinals` did not see any of these — it builds from the web
// client's EXPORTED builder functions, and scripts do not export theirs.
//
// ── WHY ANCHOR IS THE ORACLE, NOT A MODEL OF ANCHOR ──
// The obvious implementation compares each call site's keys against the IDL's
// account list. That over-reports immediately: Anchor RESOLVES some accounts on
// its own, and callers deliberately omit those — tests/big-red.ts's `buy` helper
// says so out loud, "`big_red_state` (ordinal 10) is left to Anchor: it IS a PDA
// over ["bigred_state", market.mint] and resolves from account data". A gate that
// flagged it would be wrong, and a gate that hardcoded the exceptions would be a
// second source of truth about Anchor's resolver.
//
// So this asks Anchor. For each call site it builds the real instruction with
// dummy pubkeys for exactly the keys the source supplies, against a DEAD RPC, and
// reads the outcome:
//
//   builds                          -> the caller is complete
//   "Account `X` not provided."     -> FAIL, naming the missing account
//   anything else                   -> UNRESOLVED, which also FAILS
//
// The dead RPC is deliberate. A complete call site needs no network (measured:
// the 19-key swap builds offline), so a network error means the site is relying
// on Anchor fetching an account to derive another — which this gate cannot judge
// offline. It reports that as UNRESOLVED rather than passing, because a check
// that cannot tell "fine" from "unknown" is the vacuity this repo keeps finding.
//
// ── AND IT REFUSES TO GO QUIET ──
// A call site whose accounts argument it cannot parse is a FAILURE, not a skip.
// Silently skipping is how a gate ends up covering less than it did last month
// while still printing green. Same reason it derives the instruction list from
// the IDLs rather than a list in this file.
//
// Two more rules of the same kind (review [15], 2026-10-17 — both creates in
// tests/marketing-bolt-on.ts had left the check through `const m =
// launchpad.methods as any`, and nothing printed): a `.methods` that is
// ALIASED rather than called is a FAILURE (SITE_RE / ALIAS_RE below), and
// every launchpad instruction the tests call must have at least one scanned
// site (the coverage block at the end). Measured against both mutations —
// the alias restored, and `marketingAllocation` dropped from the v2 create —
// each fails the gate by name.
//
// Usage: npx tsx scripts/verify-caller-accounts.ts [--verbose]

import * as fs from "node:fs";
import * as path from "node:path";
import * as anchor from "@coral-xyz/anchor";
import { Connection, Keypair, PublicKey } from "@solana/web3.js";

const { stripComments } = require("./lib/strip-comments.mjs") as {
  stripComments: (src: string, p?: string) => string;
};

const ROOT = path.resolve(__dirname, "..");
const VERBOSE = process.argv.includes("--verbose");
// Every program the workspace builds. A name here and no IDL on disk is a
// FAILURE (below), which is why this stays a list rather than a readdir: a
// program that silently fell out of the build would otherwise take its call
// sites out of the check with it. `sigma_marketing` and `sigma_paperhands`
// share instruction names with older programs (`claim`, `sweep`), so without
// them here their callers were being judged against prediction_escrow's IDL.
const IDL_NAMES = [
  "sigma_launchpad",
  "sigma_dex",
  "bounty_escrow",
  "prediction_escrow",
  "sigma_marketing",
  "sigma_paperhands",
  // Gold shares `claim` with sigma_marketing and prediction_escrow and
  // `initialize` with nothing — listed for the same reason as the two above.
  "sigma_gold",
  // Bagwork's own program (enroll, quote_holdings, withdraw_withheld_to_vault).
  // Its tests call it through `(bagwork.methods as any).ix(…)`, a form this
  // scanner did not read until 2026-10-17 (below) — so its sites were never
  // judged, and without its IDL here they would now be judged against none.
  "sigma_bagwork",
  // Joined 2026-10-18 with the founder's three reserved steps (its keypair,
  // its id in Anchor.toml and declare_id!, its IDL). Until then the gate had no
  // royalty IDL to read, matched tests/sigma-nft-royalty.test.ts's `initialize`
  // against gold's and bagwork's and found no `split` at all — 13 reds that were
  // the gate's blind spot, not missing accounts.
  "sigma_nft_royalty",
  // Zero Capital's grant program (2026-11-06, docs/zero-capital-launch-2026-11-06.md
  // §8.1). Its `initialize_config` and `claim` share names with the launchpad,
  // marketing and gold, so without it here tests/zerocap.ts was judged against
  // the wrong IDLs and its three zerocap-only names (set_unlock, record_grant,
  // create_launch_zerocap's sibling calls) read as "no IDL defines" — 5 reds
  // that were the gate's blind spot, not missing accounts.
  "sigma_zerocap",
  // Fee sharing (2026-11-15, docs/fee-split-pivot-2026-10-11.md §6.9). Its
  // three instructions (create_fee_sharing_config, update_fee_shares_v2,
  // distribute_creator_fees_v2) share no name with another program, so
  // without its IDL here tests/fee-sharing.ts's calls would read as "no IDL
  // defines an instruction" rather than being judged account by account —
  // and create's fifteen accounts (nine of them the launchpad's and the
  // DEX's PDAs, bound by seeds::program, plus the two program slots) are
  // exactly the kind Anchor resolves silently when a caller leaves one out.
  //
  // ⚠️ target/idl/sigma_fee_sharing.json is git-ignored like every IDL: it
  // reaches a fresh checkout only if it was committed with `git add -f
  // target/idl/sigma_fee_sharing.json target/deploy/sigma_fee_sharing.so`.
  "sigma_fee_sharing",
  // The NFT auction program (2026-11-15 audit). It was built, loaded on
  // localnet and called from tests/sigma-nft-auction.test.ts, but not named
  // here — so that file's sites were judged against no IDL (or against
  // another program's instruction of the same name) and the gate sat at 24
  // reds, every one of them this blind spot. A gate that is already red
  // cannot be turned red: a fee-sharing caller that dropped an account
  // would have printed one more FAIL line and changed nothing about the
  // exit status.
  "sigma_nft_auction",
];

let failures = 0;
const fail = (where: string, msg: string, detail?: string) => {
  failures += 1;
  console.log(`  FAIL  ${where}`);
  console.log(`        ${msg}`);
  if (detail) console.log(`        ${detail}`);
};
const pass = (where: string, msg: string) => {
  if (VERBOSE) console.log(`  OK    ${where} — ${msg}`);
};

/* ── IDLs, and one Program per IDL over a DEAD connection ─────────────────── */

type Loaded = { name: string; idl: any; program: any };
const loaded: Loaded[] = [];
{
  // 127.0.0.1:1 is closed. Nothing here may depend on the network; see the
  // header for why a network error is a FAILURE and not a pass.
  const provider = new anchor.AnchorProvider(
    new Connection("http://127.0.0.1:1", "confirmed"),
    new anchor.Wallet(Keypair.generate()),
    {}
  );
  for (const name of IDL_NAMES) {
    const p = path.join(ROOT, "target/idl", `${name}.json`);
    if (!fs.existsSync(p)) {
      fail(`idl/${name}`, `missing ${p} — run \`anchor build\` first`,
        "the gate derives every expectation from the IDLs; without one it would " +
        "silently stop checking that program's call sites.\n" +
        "        On CI or a fresh checkout the build is not what is missing: target/ is git-ignored and\n" +
        "        CI only restores committed files, so this IDL was never committed. Commit it with\n" +
        `          git add -f target/idl/${name}.json target/deploy/${name}.so\n` +
        `        (never target/deploy/${name}-keypair.json).`);
      continue;
    }
    const idl = JSON.parse(fs.readFileSync(p, "utf8"));
    loaded.push({ name, idl, program: new anchor.Program(idl as any, provider) });
  }
}

const snake = (s: string) => s.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);

/** Every instruction name, and which IDL(s) define it. */
const byIx = new Map<string, Loaded[]>();
for (const l of loaded) {
  for (const ix of l.idl.instructions) {
    if (!byIx.has(ix.name)) byIx.set(ix.name, []);
    byIx.get(ix.name)!.push(l);
  }
}

/* ── Synthesise instruction args from the IDL's own types ─────────────────── */

const DUMMY = Keypair.generate().publicKey;
function synthArg(t: any, idl: any): any {
  if (t === "u64" || t === "i64") return new anchor.BN(1);
  if (t === "u16" || t === "u8" || t === "u32") return 1;
  if (t === "bool") return true;
  if (t === "string") return "x";
  if (t === "pubkey") return DUMMY;
  if (t?.option !== undefined) return null;
  if (t?.vec !== undefined) return [];
  if (t?.array) return new Array(t.array[1]).fill(0);
  if (t?.defined) {
    // An enum: the IDL carries its variants, so take the first rather than
    // guessing a name. Anchor encodes `{ variantName: {} }`.
    const def = (idl.types ?? []).find((x: any) => x.name === t.defined.name);
    const v = def?.type?.variants?.[0]?.name;
    if (v) return { [v.charAt(0).toLowerCase() + v.slice(1)]: {} };
    return {};
  }
  throw new Error(`unhandled arg type ${JSON.stringify(t)}`);
}

/* ── Source scanning ──────────────────────────────────────────────────────── */

/** Match from `open` forward, returning the slice inside the brackets. */
function balanced(src: string, open: number, o: string, c: string): string | null {
  let depth = 0;
  for (let i = open; i < src.length; i++) {
    const ch = src[i];
    if (ch === '"' || ch === "'" || ch === "`") {
      const q = ch;
      i++;
      while (i < src.length && src[i] !== q) {
        if (src[i] === "\\") i++;
        i++;
      }
      continue;
    }
    if (ch === o) depth++;
    else if (ch === c) {
      depth--;
      if (depth === 0) return src.slice(open + 1, i);
    }
  }
  return null;
}

/** Top-level keys of an object-literal body. `...spread` is recorded separately
 *  — a spread can only ADD or REPLACE keys, never remove one, so the literal's
 *  own keys remain a sound LOWER BOUND on what the call site supplies. */
function literalKeys(body: string): { keys: string[]; spread: boolean } {
  const keys: string[] = [];
  let spread = false;
  let depth = 0;
  let tok = "";
  const flush = () => {
    const t = tok.trim();
    tok = "";
    if (!t) return;
    if (t.startsWith("...")) { spread = true; return; }
    const m = /^([A-Za-z_$][\w$]*)\s*(:|$)/.exec(t);
    if (m) keys.push(m[1]);
  };
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (ch === '"' || ch === "'" || ch === "`") {
      const q = ch;
      tok += ch; i++;
      while (i < body.length && body[i] !== q) { if (body[i] === "\\") { tok += body[i]; i++; } tok += body[i]; i++; }
      tok += q;
      continue;
    }
    if ("{([".includes(ch)) depth++;
    else if ("})]".includes(ch)) depth--;
    if (ch === "," && depth === 0) { flush(); continue; }
    tok += ch;
  }
  flush();
  return { keys, spread };
}

/** Resolve a helper that returns an accounts object literal, in the same file.
 *
 *  ⚠️ THE PARAMETER LIST MUST BE MATCHED, NOT SKIPPED WITH indexOf("{").
 *  The first version did the latter and missed `execAccounts` entirely, because
 *  its signature ends `overrides: Record<string, PublicKey> = {}` — the `{}` of
 *  a DEFAULT VALUE. It read that as the function body, found no `return {`, and
 *  reported the site unparseable. Four real call sites, silently unmeasured had
 *  an unparseable site been a skip instead of a failure. */
function helperLiteral(src: string, fn: string): { keys: string[]; spread: boolean } | null {
  for (const decl of [
    new RegExp(`\\b(?:const|let)\\s+${fn}\\s*=\\s*(?:async\\s*)?\\(`),
    new RegExp(`\\bfunction\\s+${fn}\\s*\\(`),
  ]) {
    const m = decl.exec(src);
    if (!m) continue;
    const parenOpen = src.indexOf("(", m.index + m[0].length - 1);
    const params = balanced(src, parenOpen, "(", ")");
    if (params === null) continue;
    const afterParams = parenOpen + params.length + 2;
    const brace = src.indexOf("{", afterParams);
    if (brace < 0) continue;
    const body = balanced(src, brace, "{", "}");
    if (body === null) continue;
    // `=> ({ ... })` — the braces ARE the literal.
    const between = src.slice(afterParams, brace);
    if (/=>\s*\(?\s*$/.test(between)) return literalKeys(body);
    // `{ ... return { ... } }` — find the returned literal.
    const r = /\breturn\s*\{/.exec(body);
    if (r) {
      const b = body.indexOf("{", r.index + r[0].length - 1);
      const lit = balanced(body, b, "{", "}");
      if (lit !== null) return literalKeys(lit);
    }
  }
  return null;
}

type Site = {
  file: string;
  line: number;
  ix: string;
  keys: string[];
  spread: boolean;
  viaHelper?: string;
};

/** `.methods`, optionally through an inline `as any` cast, IMMEDIATELY called:
 *  `X.methods.ix(` or `(X.methods as any).ix(` / `(X.methods as any)\n  .ix(`.
 *
 *  ⚠️ THE CAST FORM WAS INVISIBLE UNTIL 2026-10-17. The pattern used to be
 *  `\.methods\s*\.?\s*ident\s*\(`, which reads `as` as the method name and
 *  then needs a `(` — so every `(launchpad.methods as any).createLaunchBagwork(…)
 *  .accountsPartial({…})` in the bagwork suites was silently not a site at
 *  all: 27 call sites, never judged, while the gate printed green. */
const SITE_RE = /\.methods(?:\s+as\s+any\s*\))?\s*\.?\s*([A-Za-z_$][\w$]*)\s*\(/g;

/** Any `.methods` that is NOT immediately called — `const m = launchpad.methods
 *  as any;`, `(prog.methods as any)[name](…)`, `const { buy } = p.methods` —
 *  is an ALIAS, and every call made through it is a site this gate cannot
 *  see. That is exactly how both creates in tests/marketing-bolt-on.ts left
 *  the check on 2026-10-17 (review [15]): `m.createLaunchSplit(…)` matched
 *  nothing, the output did not change, and dropping
 *  `marketingAllocation: … : null` from the money-minting create would have
 *  passed. A hidden site is a FAILURE, never a skip. */
const ALIAS_RE = /\.methods(?!(?:\s+as\s+any\s*\))?\s*\.\s*[A-Za-z_$][\w$]*\s*\()/g;

/** This file's own source names `.methods` inside the patterns above — text,
 *  not a call. It is the only file excused from the alias check. */
const SELF = "scripts/verify-caller-accounts.ts";

function scanAliases(rel: string): { line: number; text: string }[] {
  if (rel === SELF) return [];
  const src = stripComments(fs.readFileSync(path.join(ROOT, rel), "utf8"), rel);
  const out: { line: number; text: string }[] = [];
  let m: RegExpExecArray | null;
  ALIAS_RE.lastIndex = 0;
  while ((m = ALIAS_RE.exec(src))) {
    const line = src.slice(0, m.index).split("\n").length;
    const text = src.slice(src.lastIndexOf("\n", m.index) + 1, src.indexOf("\n", m.index) < 0 ? undefined : src.indexOf("\n", m.index)).trim();
    out.push({ line, text });
  }
  return out;
}

function scanFile(rel: string): Site[] {
  const raw = fs.readFileSync(path.join(ROOT, rel), "utf8");
  const src = stripComments(raw, rel);
  const sites: Site[] = [];
  // `.methods` … `.someIx(` … `.accounts|accountsPartial(`
  const re = new RegExp(SITE_RE.source, "g");
  let m: RegExpExecArray | null;
  while ((m = re.exec(src))) {
    const method = m[1];
    const argsOpen = m.index + m[0].length - 1;
    const afterArgs = (() => {
      const inner = balanced(src, argsOpen, "(", ")");
      return inner === null ? -1 : argsOpen + inner.length + 2;
    })();
    if (afterArgs < 0) continue;
    const tail = src.slice(afterArgs, afterArgs + 4000);
    const am = /^\s*\.accounts(Partial)?\s*\(/.exec(tail);
    if (!am) continue;
    const accOpen = afterArgs + am[0].length - 1;
    const argText = balanced(src, accOpen, "(", ")");
    if (argText === null) continue;
    const line = src.slice(0, m.index).split("\n").length;
    const trimmed = argText.trim();

    if (trimmed.startsWith("{")) {
      const body = balanced(trimmed, 0, "{", "}");
      if (body === null) {
        sites.push({ file: rel, line, ix: method, keys: [], spread: false });
        continue;
      }
      const { keys, spread } = literalKeys(body);
      sites.push({ file: rel, line, ix: method, keys, spread });
      continue;
    }
    const hm = /^([A-Za-z_$][\w$]*)\s*\(/.exec(trimmed);
    if (hm) {
      const lit = helperLiteral(src, hm[1]);
      if (lit) {
        sites.push({ file: rel, line, ix: method, keys: lit.keys, spread: lit.spread, viaHelper: hm[1] });
      } else {
        sites.push({ file: rel, line, ix: method, keys: [], spread: false, viaHelper: hm[1] });
      }
      continue;
    }
    sites.push({ file: rel, line, ix: method, keys: [], spread: false });
  }
  return sites;
}

/* ── What must the CALLER supply? Derived from the IDL, not guessed ───────── */

/**
 * ⚠️ THIS REPLACED AN "ASK ANCHOR OFFLINE" ORACLE, AND THE REASON IS WORTH
 *    KEEPING, BECAUSE THE ORACLE WAS THE MORE PRINCIPLED DESIGN AND IT DID NOT
 *    WORK.
 * The first version built each instruction with dummy pubkeys against a closed
 * RPC and read the outcome. Anchor is then the authority and nothing models it —
 * which is the right instinct. But it reported 24 legitimate call sites as
 * UNRESOLVED: "Reached maximum depth for account resolution. Unresolved
 * accounts: `bigRedState`". Those resolve fine in production, because Anchor
 * FETCHES `market` to read `market.mint` out of it for the seeds. Offline it
 * cannot, and a gate that fails two dozen correct call sites is not a gate.
 *
 * So this models resolvability instead — from the IDL's own metadata, with one
 * rule and one documented exception:
 *
 *   • `address` present  -> a CONSTANT address; Anchor fills it (system_program).
 *   • `pda` present      -> Anchor derives it, given a live RPC for any
 *                           `{kind:"account"}` seed path.
 *   • EXCEPT a SELF-REFERENTIAL pda, where the seeds read a field off the
 *     account being derived — `market`'s seeds are ["market", market.mint].
 *     That is circular and Anchor cannot do it, which is why every call site in
 *     this repo passes `market` explicitly. Excusing it would let a future site
 *     omit `market` and pass a green gate.
 *   • otherwise           -> THE CALLER MUST SUPPLY IT.
 *
 * All four incidents fall out of that rule: `mint` (no pda, no address),
 * `quoteMint`, `poolQuoteVault` and `quoteTokenProgram` (optionals with no pda).
 * The accounts callers legitimately omit — config, vault, vault_token,
 * contribution, big_red_state, big_red_vault — all carry a non-self pda.
 */
function callerMustSupply(ix: any): string[] {
  const out: string[] = [];
  for (const a of ix.accounts ?? []) {
    // ⚠️ AN OPTIONAL ACCOUNT MUST ALWAYS BE STATED, AND EXCUSING ONE WITH A pda
    //    WAS A HOLE IN THIS GATE FOUND BY REVIEW TWO COMMITS AFTER IT SHIPPED.
    // `null` and OMITTED are not the same thing to Anchor. Measured on
    // seed_pool.pool_quote_vault (optional, pda over [POOL_QUOTE_VAULT_SEED,
    // token_mint]):
    //
    //   pool_quote_vault OMITTED  -> slot = the DERIVED PDA   (a real account)
    //   pool_quote_vault = null   -> slot = the program id     (Anchor's None)
    //
    // So omitting it does NOT encode None — Anchor derives the address and sends
    // it, and the program receives Some(account) for an account that may not
    // exist, whose Option<InterfaceAccount<..>> deserialization then fails and
    // reverts the instruction. The original rule excused any optional carrying a
    // pda, so a caller that omitted one passed this gate and failed at runtime:
    // exactly the class the gate exists to catch, in the gate.
    //
    // Optional therefore means REQUIRED-TO-STATE, whatever metadata it carries —
    // `address` included, since an omitted optional with a constant address is
    // filled in as Some(program) rather than None for the same reason.
    if (a.optional) {
      out.push(a.name);
      continue;
    }
    if (a.address) continue;
    const pda = a.pda;
    if (pda) {
      const selfRef = (pda.seeds ?? []).some(
        (sd: any) => sd.kind === "account" && typeof sd.path === "string" &&
          sd.path.split(".")[0] === a.name
      );
      if (!selfRef) continue;
    }
    out.push(a.name);
  }
  return out;
}

const camel = (s: string) => s.replace(/_([a-z])/g, (_, c) => c.toUpperCase());

/* ── Run ──────────────────────────────────────────────────────────────────── */

const files = [
  ...fs.readdirSync(path.join(ROOT, "tests")).filter((f) => f.endsWith(".ts")).map((f) => `tests/${f}`),
  ...fs.readdirSync(path.join(ROOT, "scripts")).filter((f) => f.endsWith(".ts")).map((f) => `scripts/${f}`),
];

console.log("\n── Anchor call sites in tests/ and scripts/ ──");
let sitesFound = 0;
let complete = 0;
/** camelCase instruction name → scanned sites in tests/ (for the coverage rule below). */
const testSitesByIx = new Map<string, number>();

for (const rel of files) {
  let sites: Site[];
  try {
    sites = scanFile(rel);
    for (const a of scanAliases(rel)) {
      fail(`${rel}:${a.line}`, `\`.methods\` is aliased, not called — every call through it is invisible to this gate: ${a.text}`,
        "write each call as `<program>.methods.<ix>(…).accounts|accountsPartial({…})` " +
        "(an inline `(<program>.methods as any).<ix>(…)` cast is fine), or route the " +
        "accounts through a local helper that returns the object literal.");
    }
  } catch (e) {
    fail(rel, `could not scan: ${e instanceof Error ? e.message : e}`);
    continue;
  }
  for (const s of sites) {
    sitesFound += 1;
    if (rel.startsWith("tests/")) testSitesByIx.set(s.ix, (testSitesByIx.get(s.ix) ?? 0) + 1);
    const where = `${s.file}:${s.line} ${s.ix}()${s.viaHelper ? ` via ${s.viaHelper}()` : ""}`;
    const idlName = snake(s.ix);
    const owners = byIx.get(idlName);
    if (!owners || owners.length === 0) {
      fail(where, `no IDL defines an instruction \`${idlName}\``,
        "either the method name is wrong or a program was renamed and this caller " +
        "was left behind. Not skipped: an unrecognised instruction is exactly " +
        "what a rotting gate would report as green.");
      continue;
    }
    if (s.keys.length === 0) {
      fail(where, "could not read the accounts argument",
        "a call site this gate cannot parse is a FAILURE, not a skip — give it an " +
        "inline object literal, or a local helper that returns one.");
      continue;
    }

    // ⚠️ TRY EVERY PROGRAM THAT DECLARES THIS INSTRUCTION NAME.
    // `initialize_config` and `update_config` exist in all four programs, and the
    // receiver variable (`launchpad`, `dex`, `program`) is not reliably traceable
    // to an IDL from source. It does not need to be: the claim is "this site
    // supplies enough", so satisfying ANY declaring program is enough. Only a
    // site that satisfies none is broken, and then every candidate is reported.
    const supplied = new Set(s.keys);
    let satisfiedBy: string | null = null;
    const complaints: string[] = [];
    for (const owner of owners) {
      const ix = owner.idl.instructions.find((x: any) => x.name === idlName);
      const missing = callerMustSupply(ix).filter((n) => !supplied.has(camel(n)) && !supplied.has(n));
      if (missing.length === 0) { satisfiedBy = owner.name; break; }
      // The two kinds fail DIFFERENTLY, and saying so matters: an omitted
      // optional does NOT throw, which is why it went unnoticed.
      const optNames = new Set(
        (ix.accounts ?? []).filter((a: any) => a.optional).map((a: any) => a.name)
      );
      const label = (m: string) =>
        `\`${camel(m)}\`${optNames.has(m) ? " (optional — silently derived, not None)" : ""}`;
      complaints.push(`${owner.name}: missing ${missing.map(label).join(", ")}`);
    }
    if (satisfiedBy) {
      complete += 1;
      pass(where, `${s.keys.length} keys satisfy ${satisfiedBy}${s.spread ? " (+spread)" : ""}`);
      continue;
    }
    fail(where, complaints.join("  |  "),
      "A missing REQUIRED account throws \"Account `X` not provided.\" in the " +
      "client, before a transaction exists. A missing OPTIONAL one is worse " +
      "because it does NOT throw: Anchor derives the address and sends it, so the " +
      "program receives Some(account) where the caller meant None — measured on " +
      "seed_pool.pool_quote_vault. State every optional explicitly, null " +
      "included. A spread can only ADD keys, so it cannot rescue a missing one.");
  }
}

/* ── Coverage: every LAUNCHPAD instruction the tests call has a scanned site ──
 * (review [15], 2026-10-17.) The alias rule catches the one way a site was
 * seen to vanish; this catches the rest — a call spelled any way the scanner
 * does not read (`.methods.x(…).signers([…]).accounts({…})`, a dynamic name, a
 * new helper shape). The launchpad is the money program, so for each of its
 * instructions: if tests/ calls `.<ix>(` anywhere and NO scanned site in
 * tests/ names it, that call is unmeasured — a FAILURE. Derived from the IDL,
 * so a new instruction joins the rule the moment a test calls it. */
{
  const lp = loaded.find((l) => l.name === "sigma_launchpad");
  if (!lp) {
    fail("coverage/sigma_launchpad", "the launchpad IDL is not loaded — the coverage rule cannot run");
  } else {
    const testSrc = files
      .filter((f) => f.startsWith("tests/"))
      .map((f) => [f, stripComments(fs.readFileSync(path.join(ROOT, f), "utf8"), f)] as const);
    let covered = 0;
    for (const ix of lp.idl.instructions as { name: string }[]) {
      const name = camel(ix.name);
      const call = new RegExp(`\\.${name}\\s*\\(`);
      const callers = testSrc.filter(([, src]) => call.test(src)).map(([f]) => f);
      if (callers.length === 0) continue;
      if ((testSitesByIx.get(name) ?? 0) === 0) {
        fail(`coverage/${ix.name}`, `tests call \`.${name}(\` (${callers.join(", ")}) but no call site of it was scanned`,
          "the call is spelled in a form this gate does not read, so its accounts are unchecked — " +
          "write it as `launchpad.methods." + name + "(…).accountsPartial({…})`.");
        continue;
      }
      covered += 1;
      pass(`coverage/${ix.name}`, `${testSitesByIx.get(name)} scanned site(s) in tests/`);
    }
    console.log(`\n  launchpad coverage: ${covered} instruction(s) called by tests/, each with ≥ 1 scanned site.`);
  }
}

console.log(`\n  ${sitesFound} call site(s) found, ${complete} complete.`);
console.log("\n  ⚠ ACCOUNT NAMES ONLY, AND A MODEL OF ANCHOR'S RESOLVER.");
console.log("    It proves a site names everything Anchor will demand. It does NOT");
console.log("    prove the pubkeys are right — seed and address constraints do that,");
console.log("    on chain — and it trusts the IDL's pda/address metadata to say what");
console.log("    Anchor can derive. See callerMustSupply for the one exception.");
console.log("\n═════════════════════════════════════════════\n");
if (failures > 0) {
  console.error(`Caller accounts: ${failures} problem(s).`);
  process.exit(1);
}
console.log("Every Anchor call site in tests/ and scripts/ supplies what the program demands.");

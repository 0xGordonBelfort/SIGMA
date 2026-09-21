#!/usr/bin/env node
// Every hand-built account list in the client must match the program's IDL,
// position for position.
//
// ── THE BUG THIS EXISTS FOR ──
// `src/lib/solana/programs.ts` gated the Big Red account slots behind
// `LAUNCHPAD_BIGRED` (NEXT_PUBLIC_LAUNCHPAD_BIGRED). That flag chose between two
// bytecodes that could be deployed at the launchpad id. Phase C merged Big Red
// into sigma-launchpad and deployed it; the flag was never turned on. The client
// therefore emitted create_launch with 9 accounts against a program wanting 10,
// buy with 11 against 13, and sell with 8 against 10. Every create, buy and sell
// from the web app was mis-aligned and failing on chain.
//
// Nothing caught it. Anchor matches accounts POSITIONALLY and a hand-built
// `keys: [...]` array is just an array — a missing element is not a type error,
// not a lint error, and not visible in a diff that only deletes a conditional.
// The only thing outside the app that calls these builders is
// scripts/client-smoke-e2e.ts, which has no npm script and is in no chain.
//
// ── WHY IT READS THE IDL AND NOT A CHECKED-IN LIST ──
// A hardcoded expected-ordinals table is a THIRD copy of the ABI, and the first
// time the program changes it becomes a second thing to forget. `anchor build`
// regenerates target/idl/*.json from the `#[derive(Accounts)]` structs, so the
// IDL IS the program's account list. This gate compares the client to that.
//
// It builds each instruction with throwaway pubkeys and compares LENGTH and
// per-slot ROLE (signer / writable). It cannot check that slot N holds the
// RIGHT pubkey — that is what the on-chain seed constraints do — but length and
// role are exactly what a dropped or inserted slot changes.
//
// ── THE TOKEN-2022 SURGERY WALKS STRAIGHT INTO THIS ──
// Appending mint slots to Buy / Sell / ClaimPresale is the same edit shape that
// broke here: change the program's account list, forget one builder. After the
// surgery this gate fails until both builders are moved — which is the point.
//
// Usage: npx tsx scripts/verify-client-ordinals.ts

import * as fs from "node:fs";
import * as path from "node:path";
import { PublicKey, TransactionInstruction } from "@solana/web3.js";

const ROOT = path.resolve(__dirname, "..");

let failures = 0;
const check = (ok: boolean, msg: string, detail?: string) => {
  console.log(`  ${ok ? "OK  " : "FAIL"}  ${msg}`);
  if (!ok) {
    failures += 1;
    if (detail) console.log(`        ${detail}`);
  }
};

type IdlAccount = { name: string; signer?: boolean; writable?: boolean; optional?: boolean };
type Idl = { address: string; instructions: { name: string; accounts: IdlAccount[] }[] };

function loadIdl(file: string): Idl | null {
  const p = path.join(ROOT, "target/idl", file);
  if (!fs.existsSync(p)) return null;
  return JSON.parse(fs.readFileSync(p, "utf8")) as Idl;
}

const K = (n: number) => new PublicKey(new Uint8Array(32).fill(n || 1));
const MINT = K(2), USER = K(3), TREASURY = K(4), CREATOR = K(5), TOKEN = K(6);

console.log("\n── 1. The IDLs the gate measures against exist ──");
const lpIdl = loadIdl("sigma_launchpad.json");
const dexIdl = loadIdl("sigma_dex.json");
check(!!lpIdl, "target/idl/sigma_launchpad.json is present (run `anchor build` if not)");
check(!!dexIdl, "target/idl/sigma_dex.json is present");
if (!lpIdl || !dexIdl) {
  console.log("\n  Cannot measure anything without the IDLs. This is a HARD FAIL, not a skip —\n" +
              "  a gate that quietly passes when its reference is missing is worse than no gate.\n");
  process.exit(1);
}

// The client reads program ids from env. Point it at the IDL's own address so
// the builders derive real PDAs instead of the PublicKey.default sentinel.
process.env.NEXT_PUBLIC_SIGMA_PROGRAM_ID = lpIdl.address;
process.env.NEXT_PUBLIC_SIGMA_DEX_PROGRAM_ID = dexIdl.address;

/* eslint-disable @typescript-eslint/no-var-requires */
const lp = require("../src/lib/solana/programs");
const dex = require("../src/lib/solana/dexPrograms");

type Case = { ix: string; idl: Idl; build: () => TransactionInstruction; via: string };

const CASES: Case[] = [
  { ix: "create_launch", idl: lpIdl, via: "buildCreateLaunchInstruction",
    build: () => lp.buildCreateLaunchInstruction({ mint: MINT, creator: CREATOR, mode: 0, whitelistRoot: new Uint8Array(32) }) },
  { ix: "buy", idl: lpIdl, via: "buildBuyInstruction (bigRedEnabled: false)",
    build: () => lp.buildBuyInstruction({ mint: MINT, user: USER, userToken: TOKEN, treasury: TREASURY, creator: CREATOR, solIn: 1n, minTokensOut: 0n, proof: [] }) },
  { ix: "buy", idl: lpIdl, via: "buildBuyInstruction (bigRedEnabled: true)",
    build: () => lp.buildBuyInstruction({ mint: MINT, user: USER, userToken: TOKEN, treasury: TREASURY, creator: CREATOR, solIn: 1n, minTokensOut: 0n, proof: [], bigRedEnabled: true }) },
  { ix: "sell", idl: lpIdl, via: "buildSellInstruction (bigRedEnabled: false)",
    build: () => lp.buildSellInstruction({ mint: MINT, user: USER, userToken: TOKEN, treasury: TREASURY, creator: CREATOR, tokensIn: 1n, minSolOut: 0n }) },
  { ix: "sell", idl: lpIdl, via: "buildSellInstruction (bigRedEnabled: true)",
    build: () => lp.buildSellInstruction({ mint: MINT, user: USER, userToken: TOKEN, treasury: TREASURY, creator: CREATOR, tokensIn: 1n, minSolOut: 0n, bigRedEnabled: true }) },
  { ix: "claim_presale", idl: lpIdl, via: "buildClaimPresaleInstruction",
    build: () => lp.buildClaimPresaleInstruction({ mint: MINT, user: USER, userToken: TOKEN }) },
];

for (const name of ["buildSwapInstruction", "buildAddLiquidityInstruction", "buildRemoveLiquidityInstruction"]) {
  if (typeof dex[name] !== "function") continue;
  const ix = name.replace(/^build|Instruction$/g, "").replace(/([a-z])([A-Z])/g, "$1_$2").toLowerCase();
  CASES.push({
    ix, idl: dexIdl, via: name,
    // A superset of every DEX builder's arg shape. If a builder gains a required
    // bigint the union does not cover, it throws "Cannot convert undefined to a
    // BigInt" and this gate FAILS rather than silently skipping that builder.
    build: () => dex[name]({
      mint: MINT, tokenMint: MINT, user: USER, userToken: TOKEN, userLp: K(7), treasury: TREASURY,
      amountIn: 1n, minOut: 0n, isBuy: true,
      solIn: 1n, maxTokenIn: 1n, minLpOut: 0n,
      lpIn: 1n, minSolOut: 0n, minTokenOut: 0n,
    }),
  });
}

console.log("\n── 2. Every builder matches its instruction's account list ──");
let compared = 0;
const rows: string[] = [];

for (const c of CASES) {
  const spec = c.idl.instructions.find((i) => i.name === c.ix);
  if (!spec) {
    check(false, `${c.via} → instruction "${c.ix}" is not in the IDL`,
      `The client builds an instruction the program does not declare. Either the builder is dead ` +
      `or the IDL is stale (\`anchor build\`).`);
    continue;
  }
  let built: TransactionInstruction;
  try {
    built = c.build();
  } catch (e) {
    check(false, `${c.via} → threw while building`, String((e as Error).message).slice(0, 220));
    continue;
  }
  compared += 1;

  const got = built.keys.length, want = spec.accounts.length;
  const ok = got === want;
  check(ok, `${c.ix.padEnd(14)} ${String(got).padStart(2)} accounts from ${c.via}`,
    ok ? undefined :
    `PROGRAM WANTS ${want}, CLIENT SENDS ${got}. Anchor matches POSITIONALLY, so every slot from the\n` +
    `        first difference onward is wrong and the failure surfaces as a seed/constraint error naming\n` +
    `        an account that is not the problem.\n` +
    `        program: ${spec.accounts.map((a, i) => `${i}:${a.name}${a.optional ? "?" : ""}`).join(" ")}`);

  if (ok) {
    const bad: string[] = [];
    spec.accounts.forEach((a, i) => {
      const k = built.keys[i];
      if (!!a.signer !== k.isSigner) bad.push(`${i}:${a.name} signer idl=${!!a.signer} client=${k.isSigner}`);
      // An Anchor "None" optional is encoded as the program id and is never writable,
      // so a writable mismatch on an omitted optional is expected, not a defect.
      const isNone = a.optional && k.pubkey.equals(new PublicKey(c.idl.address));
      if (!isNone && !!a.writable !== k.isWritable) bad.push(`${i}:${a.name} writable idl=${!!a.writable} client=${k.isWritable}`);
    });
    check(bad.length === 0, `  └ and every slot's signer/writable role matches`, bad.join("\n        "));
    rows.push(`  ${built.keys.length === spec.accounts.length && bad.length === 0 ? "✓" : "✗"} ${c.ix.padEnd(14)} ${String(got).padStart(2)}/${String(want).padEnd(2)}  ${c.via}`);
  } else {
    rows.push(`  ✗ ${c.ix.padEnd(14)} ${String(got).padStart(2)}/${String(want).padEnd(2)}  ${c.via}`);
  }
}

console.log("\n── 3. The comparison is not vacuous ──");
check(compared > 0, `${compared} builder(s) were actually built and compared`);
{
  // Every launchpad instruction the app can send must be covered here. If a new
  // builder is exported and not listed above, this gate would stay green while
  // covering less — the exact way the LAUNCHPAD_BIGRED break stayed invisible.
  const exported = Object.keys(lp).filter((k) => /^build.*Instruction$/.test(k));
  const covered = new Set(CASES.map((c) => c.via.split(" ")[0]));
  const missing = exported.filter((e) => !covered.has(e));
  check(missing.length === 0,
    missing.length === 0
      ? `and all ${exported.length} exported launchpad builder(s) are covered`
      : `${missing.length} exported builder(s) are NOT covered by this gate`,
    missing.join(", ") + "\n        Add a case to CASES in scripts/verify-client-ordinals.ts.");
}

console.log("\n════ CLIENT ACCOUNT LISTS vs PROGRAM IDL ════\n");
for (const r of rows) console.log(r);
console.log(
  `\n  ⚠ LENGTH AND ROLE ONLY. This gate cannot tell you slot N holds the RIGHT\n` +
  `    pubkey — the program's seed constraints do that on chain. What it catches\n` +
  `    is a dropped, inserted or reordered slot, which is what actually happens\n` +
  `    when an account is added to an instruction and one builder is forgotten.\n`
);
console.log("═════════════════════════════════════════════\n");

if (failures > 0) {
  console.log(`${failures} failure(s). The client and the program disagree about an account list.\n`);
  process.exit(1);
}
console.log("Client account lists match the program IDLs.\n");
process.exit(0);

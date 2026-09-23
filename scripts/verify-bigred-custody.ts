#!/usr/bin/env node
// BIG RED CUSTODY — the creator's money stays the creator's.
//
// Big Red diverts the CREATOR'S OWN fee leg (0.5% of the 1.3% trade tax on
// Solana, 0.7% on EVM) and spends it on their behalf. Every output of that
// spend must land in an account the creator controls:
//
//   LEG A  buyback  -> the creator's token ATA
//   LEG B  liquidity -> the creator's LP ATA, withdrawable like any LP position
//
// The protocol is the AGENT here, never the beneficiary. A one-word edit —
// `creator_token` to `vault_token` — silently converts a creator buyback into
// a protocol-owned treasury position, and nothing else in this repo would
// notice: verify-bigred.mjs is 1,266 lines and checks sizing, latches and
// slippage, but never once asks WHERE THE OUTPUT GOES.
//
// Usage: npx tsx scripts/verify-bigred-custody.ts

import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(__dirname, "..");
const src = fs.readFileSync(
  path.join(ROOT, "programs/sigma-launchpad/src/lib.rs"), "utf8"
);
let failures = 0;
const check = (ok: boolean, msg: string, detail?: string) => {
  console.log(`  ${ok ? "OK  " : "FAIL"}  ${msg}`);
  if (!ok) { failures += 1; if (detail) console.log(`        ${detail}`); }
};

// Scope to execute_big_red's body: custody elsewhere is a different question,
// and a repo-wide grep would match the ordinary user-buy path at line 510.
const start = src.indexOf("// ── LEG A: pure buyback");
const end = src.indexOf("require!(deployed,");
const body = start >= 0 && end > start ? src.slice(start, end) : "";

console.log("\n── 1. The fire's body was located ──");
{
  check(body.length > 0,
    "execute_big_red's LEG A/LEG B body is findable",
    "the anchors moved — this gate is scoped to that body and would otherwise " +
      "check nothing while reporting OK");
  check(body.length > 400, `and is ${body.length} chars — not a truncated match`);
}

console.log("\n── 2. LEG A: the buyback's tokens go to the CREATOR ──");
{
  // The swap's `user` is who PAYS (the vault). `user_token` is who RECEIVES.
  const legA = body.slice(0, body.indexOf("// ── LEG B") >= 0 ? body.indexOf("// ── LEG B") : body.length);
  check(/user_token:\s*ctx\.accounts\.creator_token/.test(legA),
    "the DEX swap delivers bought tokens to ctx.accounts.creator_token");
  check(!/user_token:\s*ctx\.accounts\.(vault_token|treasury|pool_token)/.test(legA),
    "and never to the vault, the treasury or the pool",
    "buyback output routed away from the creator — Big Red spends the CREATOR'S " +
      "fee leg, so the protocol may act as agent but never as beneficiary");
}

console.log("\n── 3. LEG B: the LP position is the CREATOR'S ──");
{
  const legB = body.slice(body.indexOf("// ── LEG B") >= 0 ? body.indexOf("// ── LEG B") : 0);
  check(/to:\s*ctx\.accounts\.creator_lp/.test(legB),
    "minted LP is swept to ctx.accounts.creator_lp");
  check(!/to:\s*ctx\.accounts\.(treasury|dex_treasury|market)\.to_account_info\(\),\s*\n\s*authority:\s*ctx\.accounts\.big_red_vault/.test(legB),
    "and not to the treasury or the market");
  // The sweep must be unconditional in amount: leaving LP in the vault would
  // make it protocol-held even though nothing "routed" it anywhere.
  // WARNING: ANCHORED TO THE STATEMENT END, AND IT HAD TO BE.
  // This first read vault_lp.amount with nothing after it, which happily
  // matches a half sweep written as "vault_lp.amount / 2". The check
  // announced "ALL of it" and accepted a partial sweep. Caught by writing
  // the half sweep on purpose, not by re-reading the regex.
  check(/lp_to_creator\s*=\s*ctx\.accounts\.vault_lp\.amount\s*;/.test(legB),
    "and ALL of it — the sweep takes vault_lp.amount, leaving no residue behind",
    "a partial sweep leaves creator-funded LP sitting in a protocol PDA");
}

console.log("\n── 4. The slider spans the whole range ──");
{
  // 100% buyback, 100% liquidity, or any ratio — the creator's choice.
  check(/buyback_bps\s*<=\s*10_000/.test(src),
    "buyback_bps is bounded at 10_000 — every ratio from 0/100 to 100/0 is allowed");
}

console.log("\n── 4b. Big Red is SOL-native on Solana, and the guard cannot be skipped ──");
{
  // Founder decision: on Solana, Big Red fires only against SOL-denominated
  // pools. Both its legs pay the pool in that pool's quote asset — LEG A buys
  // the chart token FROM it, LEG B deposits INTO it — so lamports cannot pay
  // either leg on a non-SOL pool. The alternative was an external swap CPI,
  // which puts third-party routing, slippage and MEV on a path anyone can
  // crank, bounded by a slippage constant written for known pool reserves.
  const body = src.slice(src.indexOf("pub fn execute_big_red"));
  const head = body.slice(0, body.indexOf("require!(enabled"));
  check(
    /quote_config\s*\.\s*data_is_empty\(\)/.test(head),
    "execute_big_red refuses when a QuoteConfig exists",
    "the SOL-only guard is gone — Big Red would fire against a pool it cannot pay"
  );
  // ⚠️ REQUIRED, NOT OPTIONAL. `Option<UncheckedAccount>` would let a caller
  // skip the check simply by omitting the account, which is a guard that any
  // attacker can decline. Anchor enforces the seeds, so a required account can
  // be neither substituted nor left out.
  const accs = src.slice(src.indexOf("pub struct ExecuteBigRed"));
  const decl = accs.slice(0, accs.indexOf("}"));
  check(
    /pub quote_config:\s*UncheckedAccount<'info>/.test(decl),
    "and takes quote_config as a REQUIRED account, so omission cannot bypass it",
    "an Option<> here would make the guard opt-in for the caller"
  );
  check(
    /seeds = \[QUOTE_SEED, market\.mint\.as_ref\(\)\]/.test(decl),
    "and constrains it by seeds, so a substitute account cannot satisfy it"
  );
}

console.log("\n── 5. Non-vacuity: the patterns fire ──");
{
  check(/user_token:\s*ctx\.accounts\.creator_token/.test("user_token: ctx.accounts.creator_token.to_account_info(),"),
    "the LEG A pattern matches a real destination line");
  check(/user_token:\s*ctx\.accounts\.(vault_token|treasury|pool_token)/.test("user_token: ctx.accounts.vault_token.to_account_info(),"),
    "and the forbidden-destination pattern matches a real violation");
}

console.log(
  failures === 0
    ? "\nBig Red's output belongs to the creator.\n"
    : `\n${failures} check(s) FAILED.\n`
);
process.exit(failures === 0 ? 0 : 1);

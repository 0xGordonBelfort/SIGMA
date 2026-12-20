// Diamonds settlement init (M5): the one-time initialize_config can be called
// only by the program's upgrade authority, and the fee it stores is the
// canonical constant. Both rules live in the program source; this pins them,
// and pins that every caller passes the accounts the first rule needs. Static
// and offline: sources are read, nothing is built or sent.
//
//   npx tsx --test tests/remediation/*.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const DIR = "src/lib/diamonds/onchain";
const PROGRAM = `${DIR}/program/programs/diamonds-settlement/src`;
const read = (p: string) => readFileSync(p, "utf8");
/** Rust or JS source without its comments, so prose cannot satisfy a check. */
const code = (p: string) =>
  read(p)
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "")
    .replace(/([^:"'`])\/\/.*$/gm, "$1");

test("M5: initialize_config is gated to the program's upgrade authority", () => {
  const lib = code(`${PROGRAM}/lib.rs`);
  const ctx = lib.match(/pub struct InitializeConfig<'info> \{[\s\S]*?\n\}/);
  assert.ok(ctx, "the InitializeConfig context was found");
  assert.match(ctx[0], /program\.programdata_address\(\)\?\s*==\s*Some\(program_data\.key\(\)\)/);
  assert.match(ctx[0], /program_data\.upgrade_authority_address\s*==\s*Some\(authority\.key\(\)\)/);
  assert.match(ctx[0], /pub authority: Signer<'info>/);
  assert.match(ctx[0], /pub program_data: Account<'info, ProgramData>/);
});

test("M5: the stored fee is the canonical constant, and only init writes it", () => {
  const lib = code(`${PROGRAM}/lib.rs`);
  assert.match(lib, /require!\(\s*platform_fee_bps == DIAMOND_PLATFORM_FEE_BPS\b/);
  assert.equal([...lib.matchAll(/\.platform_fee_bps\s*=[^=]/g)].length, 1, "one assignment, in initialize_config");
  const rust = code(`${PROGRAM}/constants.rs`).match(/pub const DIAMOND_PLATFORM_FEE_BPS: u16 = (\d+);/);
  const ts = code(`${DIR}/fees.ts`).match(/export const DIAMOND_PLATFORM_FEE_BPS = (\d+);/);
  assert.ok(rust && ts, "both constants were found");
  assert.equal(rust[1], ts[1], "the program's constant and the app's are the same number");
});

test("M5: every initialize_config caller passes program and program_data", () => {
  // The app's builder.
  const settlement = code(`${DIR}/settlement.ts`);
  const from = settlement.indexOf("export function buildInitializeConfigIx(");
  assert.ok(from >= 0, "buildInitializeConfigIx was found");
  const next = settlement.indexOf("\nexport function ", from + 1);
  const builder = settlement.slice(from, next > from ? next : undefined);
  assert.match(builder, /pubkey: DIAMONDS_SETTLEMENT_PROGRAM_ID, isSigner: false/);
  assert.match(builder, /pubkey: deriveProgramData\(\)/);
  // The devnet one-shot.
  const devnet = code(`${DIR}/program/scripts/init-config.mjs`);
  assert.match(devnet, /pubkey: PROGRAM_ID, isSigner: false/);
  assert.match(devnet, /pubkey: PROGRAM_DATA, isSigner: false/);
  // The mainnet init: its expected account order for this program, which it
  // asserts against the IDL before it builds anything.
  const mainnet = code("scripts/mainnet-init-configs.mjs").match(/name: "diamonds_settlement",[\s\S]*?args:[^\n]*\n/);
  assert.ok(mainnet, "the diamonds_settlement entry was found");
  assert.match(mainnet[0], /accounts: \["config", "authority", "program", "program_data", "system_program"\]/);
  assert.match(mainnet[0], /u16\(1000\)/, "and it initialises with the canonical fee");
});

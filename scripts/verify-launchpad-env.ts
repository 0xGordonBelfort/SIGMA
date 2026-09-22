#!/usr/bin/env node
// Are the launchpad's public env values the ones the CHAIN agrees with?
//
// ── THE TWO FAILURES THIS PREVENTS, AND WHY NEITHER LOOKS LIKE A CONFIG BUG ──
// 1. NEXT_PUBLIC_SIGMA_PROGRAM_ID pointing at a STRANDED id. The 2026-09-12 wipe
//    lost the upgrade authority for six devnet programs (docs/KEY-MIGRATION.md),
//    so those ids still resolve, still hold bytecode, and can NEVER be upgraded.
//    An app pointed at one is talking to dead code, and nothing in the failure
//    says so.
// 2. NEXT_PUBLIC_PLATFORM_TREASURY not equal to Config.platform_treasury. The
//    program pins it with `address = config.platform_treasury`, so EVERY buy and
//    sell fails on a constraint that names the TREASURY ACCOUNT — not the env
//    var that is actually wrong. A user sees "account constraint failed" and has
//    no path from that to a misconfigured deployment.
//
// ── WHY THERE IS NO BLOCKLIST OF BAD IDS ──
// The obvious shape is a hardcoded list of stranded ids to reject. That list is
// a second source of truth about deployment history and goes stale the first
// time someone redeploys. So this DERIVES the answer instead: the id must name a
// program that is (a) actually deployed on the target cluster and (b) running
// the bytecode this repo currently builds. Every stranded id fails (a) or (b)
// automatically, including ones nobody has written down.
//
// Usage:
//   npm run verify:env                                   # reads process.env
//   npm run verify:env -- --file .env.vercel.beta-after  # reads a file
//   RPC=https://api.devnet.solana.com npm run verify:env
//
// NOT in verify:all: it needs an RPC endpoint, and a build gate that depends on
// one fails for reasons that are not the code's fault — the same reasoning
// verify-quote-registry.ts records for its --online probes.

import * as fs from "node:fs";
import * as path from "node:path";
import * as crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import { Connection, PublicKey } from "@solana/web3.js";

const ROOT = path.resolve(__dirname, "..");
const RPC = process.env.RPC ?? "https://api.devnet.solana.com";
const fileArg = process.argv.indexOf("--file");
const ENV_FILE = fileArg > -1 ? process.argv[fileArg + 1] : null;

let failures = 0;
const check = (ok: boolean, msg: string, detail?: string) => {
  console.log(`  ${ok ? "OK  " : "FAIL"}  ${msg}`);
  if (!ok) { failures += 1; if (detail) console.log(`        ${detail}`); }
};

/** ⚠️ NORMALISATION AND REDACTION DETECTION APPLY TO BOTH SOURCES, DELIBERATELY.
 *  They used to live only in the `--file` branch, and the documented workflow is
 *  `vercel env pull` then grep the value into the ENVIRONMENT — which skipped
 *  both. The result was this gate reporting "Non-base58 character" for a value
 *  Vercel had redacted: precisely the opaque, unactionable error it exists to
 *  replace. A check whose own failure mode is the bug it hunts is worse than
 *  useless, because it is trusted. */
function normalise(raw: string | null): { value: string | null; redacted: boolean } {
  if (raw === null) return { value: null, redacted: false };
  // `vercel env pull` writes values quoted; a shell grep|cut carries the quotes
  // through verbatim, so strip them regardless of where the value came from.
  const v = raw.trim().replace(/^["']|["']$/g, "");
  if (!v) return { value: null, redacted: false };
  // Vercel writes this literal for any value marked Secret in the target
  // environment. It is not a value and must never be parsed as one.
  return { value: v, redacted: /^\[?SENSITIVE\]?$/i.test(v) };
}

function readEnv(key: string): { value: string | null; redacted: boolean } {
  if (!ENV_FILE) return normalise(process.env[key] ?? null);
  const p = path.join(ROOT, ENV_FILE);
  if (!fs.existsSync(p)) { console.log(`\n✗ no such file: ${ENV_FILE}\n`); process.exit(1); }
  const line = fs.readFileSync(p, "utf8").split("\n").find((l) => l.startsWith(`${key}=`));
  return normalise(line ? line.slice(key.length + 1) : null);
}

function solanaBin(): string {
  const c = `${process.env.HOME}/.local/share/solana/install/active_release/bin/solana`;
  return fs.existsSync(c) ? c : "solana";
}

(async () => {
  console.log(`\nlaunchpad env vs chain · ${RPC}`);
  console.log(`source: ${ENV_FILE ?? "process.env"}\n`);

  const pid = readEnv("NEXT_PUBLIC_SIGMA_PROGRAM_ID");
  const tre = readEnv("NEXT_PUBLIC_PLATFORM_TREASURY");

  console.log("── 1. Both values are present and readable ──");
  for (const [k, v] of [["NEXT_PUBLIC_SIGMA_PROGRAM_ID", pid], ["NEXT_PUBLIC_PLATFORM_TREASURY", tre]] as const) {
    if (v.redacted) {
      check(false, `${k} is REDACTED — Vercel wrote "[SENSITIVE]", not a value`,
        `This variable is marked Secret in that environment, so \`vercel env pull\` CANNOT\n` +
        `        reveal it — the placeholder is all the API returns. Nothing about the real value\n` +
        `        is knowable from the pulled file, so this gate refuses rather than guessing.\n` +
        `        Two ways to get a real answer:\n` +
        `          1. Read it from the Vercel dashboard and pass it directly:\n` +
        `               ${k}=<value> RPC=${RPC} npm run verify:env\n` +
        `          2. Read what SHIPPED instead of what is configured. NEXT_PUBLIC_* vars are\n` +
        `             inlined into the client bundle at build time, so the live deployment is\n` +
        `             stronger evidence than the dashboard:\n` +
        `               curl -s <deployment-url> | grep -oE '[1-9A-HJ-NP-Za-km-z]{43,44}'`);
    } else {
      check(!!v.value, `${k} is set${v.value ? ` (${v.value.slice(0, 12)}…)` : ""}`,
        v.value ? undefined :
        `Unset. isSigmaConfigured() gates launchpad writes on THIS and the treasury only, so an\n` +
        `        unset value disables create/buy/sell rather than breaking them — quieter, still wrong.`);
    }
  }
  if (failures > 0 || !pid.value || !tre.value) { console.log(`\n${failures} failure(s).\n`); process.exit(1); }

  let pidKey: PublicKey, treKey: PublicKey;
  try { pidKey = new PublicKey(pid.value!); treKey = new PublicKey(tre.value!); }
  catch (e) { check(false, "both values parse as base58 pubkeys", String((e as Error).message)); console.log(""); process.exit(1); }

  const conn = new Connection(RPC, "confirmed");

  console.log("\n── 2. The program id names a LIVE program, not a stranded one ──");
  const acc = await conn.getAccountInfo(pidKey);
  check(!!acc, `a program account exists at ${pidKey.toBase58()}`,
    acc ? undefined : `Nothing is deployed there on ${RPC}. A stranded or wrong-cluster id.`);
  if (!acc) { console.log(`\n${failures} failure(s).\n`); process.exit(1); }
  check(acc.executable, "and it is executable");

  console.log("\n── 3. That program is the bytecode this repo builds ──");
  // Derived, not declared: a stranded id fails here even if it is executable,
  // because the code it carries is not the code HEAD produces.
  const local = path.join(ROOT, "target/deploy/sigma_launchpad.so");
  if (!fs.existsSync(local)) {
    check(false, "target/deploy/sigma_launchpad.so exists", "run `anchor build` first");
  } else {
    const tmp = path.join(ROOT, ".anchor", "env-check.so");
    try {
      fs.mkdirSync(path.dirname(tmp), { recursive: true });
      execFileSync(solanaBin(), ["program", "dump", "-u", RPC, pidKey.toBase58(), tmp], { stdio: "pipe" });
      const strip = (b: Buffer) => { let e = b.length; while (e > 0 && b[e - 1] === 0) e--; return b.subarray(0, e); };
      const sha = (b: Buffer) => crypto.createHash("sha256").update(strip(b)).digest("hex");
      const live = sha(fs.readFileSync(tmp)), mine = sha(fs.readFileSync(local));
      check(live === mine, `live bytecode ${live === mine ? "matches" : "does NOT match"} the local build`,
        live === mine ? undefined :
        `live ${live.slice(0, 16)}…  local ${mine.slice(0, 16)}…\n` +
        `        Either this id is stale/stranded, or HEAD has not been deployed yet. Both are\n` +
        `        real answers — \`npm run verify:client-ordinals -- --deployed\` tells them apart.`);
      fs.rmSync(tmp, { force: true });
    } catch (e) {
      check(false, "could not dump the deployed program", String((e as Error).message).slice(0, 180));
    }
  }

  console.log("\n── 4. The treasury is the one the PROGRAM will accept ──");
  const [cfgPda] = PublicKey.findProgramAddressSync([Buffer.from("config")], pidKey);
  const cfg = await conn.getAccountInfo(cfgPda);
  check(!!cfg, `Config PDA exists under this program (${cfgPda.toBase58().slice(0, 12)}…)`,
    cfg ? undefined : "initialize_config has never run against this program id.");
  if (cfg) {
    // Config: 8 discriminator + authority(32) + platform_treasury(32)
    const onChain = new PublicKey(cfg.data.subarray(40, 72));
    check(onChain.equals(treKey),
      `NEXT_PUBLIC_PLATFORM_TREASURY ${onChain.equals(treKey) ? "equals" : "DOES NOT EQUAL"} Config.platform_treasury`,
      onChain.equals(treKey) ? undefined :
      `env   ${treKey.toBase58()}\n` +
      `        chain ${onChain.toBase58()}\n` +
      `        EVERY buy and sell will fail. The program pins the treasury with\n` +
      `        \`address = config.platform_treasury\`, so the error names the TREASURY ACCOUNT,\n` +
      `        not this env var — "account constraint failed", with no hint that it is config.\n` +
      `        Set the env to the chain value above, or run update_config to move the treasury.`);
  }

  console.log("\n════════════════════════════════════════════");
  if (failures > 0) {
    console.log(`${failures} failure(s). Do NOT ship this configuration.\n`);
    process.exit(1);
  }
  console.log("Launchpad env agrees with the chain.\n");
  process.exit(0);
})();

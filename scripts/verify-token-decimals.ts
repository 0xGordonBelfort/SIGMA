#!/usr/bin/env node
// The launch token's decimals, pinned everywhere it is repeated.
//
// ── WHAT THIS IS NOT ABOUT ──
// `TOKEN_DECIMALS` is the decimals of the token the LAUNCHPAD MINTS. It is used
// in exactly one place on chain — `mint::decimals` in `CreateLaunch`. It has
// nothing to do with a QUOTE asset's decimals (STRCx is 8, USDC 6, SOL 9);
// those live in `src/lib/launchpad/quoteAssets.ts` and are already asserted by
// `verify-quote-registry.ts`. The two are orthogonal axes and conflating them is
// how someone talks themselves into "STRCx is 8, so make the constant 8" —
// which would mint 10,000,000 tokens per launch instead of 1,000,000,000,
// because TOTAL_SUPPLY is written `1e9 * 1e6`.
//
// ── THE REAL HAZARD ──
// The number 6 is repeated in FIVE TypeScript files that convert raw amounts to
// whole tokens for display and for market-cap maths. Nothing pinned them to the
// Rust source. A change to the program constant would leave five call sites
// quietly dividing by the wrong power of ten — no type error, no lint error, and
// the output still looks like a number.
//
// ── CHEAP PROVENANCE, AND EXPENSIVE PROVENANCE ──
// The default check's authority is the FILESYSTEM: it reads the Rust constant
// and compares. That costs nothing, so it belongs in `verify:all`.
// `--online` additionally reads a real launch mint from the chain and asks what
// decimals it actually declares. That authority costs an RPC round-trip, so it
// stays out of the fail-fast chain — the same split as `verify:env` and
// `verify-client-ordinals --deployed`.
//
// Usage:
//   npx tsx scripts/verify-token-decimals.ts
//   RPC=https://api.devnet.solana.com npx tsx scripts/verify-token-decimals.ts --online

import * as fs from "node:fs";
import * as path from "node:path";

const ROOT = path.resolve(__dirname, "..");
const ONLINE = process.argv.includes("--online");
const RPC = process.env.RPC ?? "https://api.devnet.solana.com";

let failures = 0;
const check = (ok: boolean, msg: string, detail?: string) => {
  console.log(`  ${ok ? "OK  " : "FAIL"}  ${msg}`);
  if (!ok) { failures += 1; if (detail) console.log(`        ${detail}`); }
};

function walk(dir: string, re: RegExp): string[] {
  const abs = path.join(ROOT, dir);
  if (!fs.existsSync(abs)) return [];
  const out: string[] = [];
  for (const e of fs.readdirSync(abs, { withFileTypes: true })) {
    if (e.name === "node_modules" || e.name === ".next") continue;
    const rel = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...walk(rel, re));
    else if (re.test(e.name)) out.push(rel);
  }
  return out;
}

console.log("\n── 1. The Rust constant is readable and singular ──");
const rustFile = "programs/sigma-launchpad/src/constants.rs";
const rustSrc = fs.readFileSync(path.join(ROOT, rustFile), "utf8");
const m = /pub const TOKEN_DECIMALS:\s*u8\s*=\s*(\d+);/.exec(rustSrc);
check(!!m, `${rustFile} declares TOKEN_DECIMALS`);
if (!m) { console.log(""); process.exit(1); }
const RUST = Number(m[1]);
console.log(`        TOKEN_DECIMALS = ${RUST}`);

{
  // If a second crate ever declares it, a bare-name mirror becomes ambiguous.
  const all = walk("programs", /\.rs$/).filter((f) =>
    /pub const TOKEN_DECIMALS\s*:/.test(fs.readFileSync(path.join(ROOT, f), "utf8")));
  check(all.length === 1, `and exactly one crate declares it (${all.join(", ")})`,
    all.length === 1 ? undefined : "qualify the mirrors, or the lookup is ambiguous");
}
{
  // TOTAL_SUPPLY is written as `1e9 * 1eD`. If D and TOKEN_DECIMALS ever
  // disagree, every launch mints the wrong number of whole tokens — silently.
  const ts = /pub const TOTAL_SUPPLY:\s*u64\s*=\s*([0-9_]+)\s*\*\s*([0-9_]+);/.exec(rustSrc);
  check(!!ts, "and TOTAL_SUPPLY is expressed as whole-tokens x scale");
  if (ts) {
    const scale = BigInt(ts[2].replace(/_/g, ""));
    const expect = 10n ** BigInt(RUST);
    check(scale === expect,
      `and its scale (${scale}) is 10^TOKEN_DECIMALS (10^${RUST} = ${expect})`,
      scale === expect ? undefined :
      `TOTAL_SUPPLY would mint ${BigInt(ts[1].replace(/_/g,"")) * scale / expect} whole tokens, not ` +
      `${ts[1]}. Changing TOKEN_DECIMALS without rescaling TOTAL_SUPPLY, INIT_VIRTUAL_TOKEN and ` +
      `CURVE_TOKENS is a 100x supply change wearing a one-line diff.`);
  }
}

console.log("\n── 2. Every TypeScript copy equals it ──");
// Discovery, not a list: any const whose NAME ends in TOKEN_DECIMALS must be
// classified. A list would go vacuous the first time someone adds a sixth copy.
const MIRROR = /\/\/.*\bmirrors\s+(?:[a-z0-9-]+::)?TOKEN_DECIMALS/;
const INDEPENDENT = /\/\/.*\bindependent\b/;
const DECL = /^\s*(?:export\s+)?const\s+([A-Z][A-Z0-9_]*_)?(TOKEN_DECIMALS)\s*=\s*(\d+)\s*;(.*)$/;

type Site = { file: string; line: number; name: string; value: number; tail: string };
const mirrors: Site[] = [], independent: Site[] = [], unclassified: Site[] = [];

for (const f of walk("src", /\.tsx?$/)) {
  fs.readFileSync(path.join(ROOT, f), "utf8").split("\n").forEach((ln, i) => {
    const d = DECL.exec(ln);
    if (!d) return;
    const site: Site = { file: f, line: i + 1, name: `${d[1] ?? ""}${d[2]}`, value: Number(d[3]), tail: d[4] };
    if (MIRROR.test(d[4])) mirrors.push(site);
    else if (INDEPENDENT.test(d[4])) independent.push(site);
    else unclassified.push(site);
  });
}

check(mirrors.length > 0, `${mirrors.length} TypeScript copy/copies claim to mirror the Rust constant`);
for (const s of mirrors) {
  check(s.value === RUST, `${s.name} = ${s.value}  (${s.file}:${s.line})`,
    s.value === RUST ? undefined :
    `the program says ${RUST}. THE PROGRAM IS THE SOURCE OF TRUTH — this value divides raw ` +
    `amounts into whole tokens, so a mismatch is a display and market-cap error by a power of ten.`);
}

console.log("\n── 3. Nothing is silently unclassified ──");
{
  // ⚠️ THE NON-VACUITY CHECK MUST NOT MEASURE ITSELF. An earlier version counted
  // only declarations its own regex had matched, so three bare
  // `const TOKEN_DECIMALS = 6;` sites were invisible AND the check reported
  // "nothing unclassified" — green while covering 2 of 5. This counts
  // declarations with a deliberately LOOSER pattern and asserts the strict
  // parser accounted for every one.
  const LOOSE = /^\s*(?:export\s+)?const\s+\w*TOKEN_DECIMALS\b/;
  let loose = 0;
  for (const f of walk("src", /\.tsx?$/))
    for (const ln of fs.readFileSync(path.join(ROOT, f), "utf8").split("\n"))
      if (LOOSE.test(ln)) loose += 1;
  const parsed = mirrors.length + independent.length + unclassified.length;
  check(parsed === loose,
    `the parser accounted for all ${loose} TOKEN_DECIMALS declaration(s) in src/`,
    parsed === loose ? undefined :
    `a looser scan finds ${loose} but the strict parser matched ${parsed}. The gate would be ` +
    `green while measuring only part of the surface — fix DECL, do not lower this check.`);
}
check(unclassified.length === 0,
  unclassified.length === 0
    ? "every *TOKEN_DECIMALS const in src/ is marked `mirrors` or `independent`"
    : `${unclassified.length} unclassified *TOKEN_DECIMALS const(s)`,
  unclassified.map((s) => `${s.file}:${s.line}  const ${s.name} = ${s.value};` +
    `\n        Annotate it \`// mirrors sigma-launchpad::TOKEN_DECIMALS\`, or \`// independent\` ` +
    `if it genuinely describes a different token.`).join("\n        "));

if (independent.length) {
  console.log(`\n  ${independent.length} const(s) declared independent and deliberately NOT compared:`);
  for (const s of independent) console.log(`    · ${s.file}:${s.line} ${s.name} = ${s.value}`);
}

console.log("\n════ LAUNCH-TOKEN DECIMALS ════\n");
console.log(`  Rust  ${rustFile}  TOKEN_DECIMALS = ${RUST}`);
for (const s of mirrors) console.log(`  ${s.value === RUST ? "✓" : "✗"} ${String(s.value).padStart(2)}  ${s.name.padEnd(26)} ${s.file}:${s.line}`);
console.log(
  `\n  ⚠ THIS IS THE LAUNCH TOKEN, NOT A QUOTE ASSET. Quote-asset decimals (STRCx 8,\n` +
  `    USDC 6, SOL 9) live in src/lib/launchpad/quoteAssets.ts and are asserted by\n` +
  `    verify-quote-registry.ts. The two axes are independent; do not reconcile them.\n`
);

if (ONLINE) {
  (async () => {
    console.log("── 4. What real launch mints actually declare (RPC authority) ──");
    // ── WHY THIS DISCOVERS THE MINT INSTEAD OF TAKING ONE ──
    // An earlier version required `--mint <pubkey>`. That is not chain authority,
    // it is a constant that moved: whoever runs the gate picks which mint it
    // asks, and picking a 6-decimal one proves nothing about the rest. This
    // enumerates Market accounts under the launchpad, reads `mint` out of each
    // (field 0, so offset 8 past the discriminator), and asks the MINT ITSELF
    // what it declares. The source of truth is the thing that cannot be talked
    // into agreeing.
    const { Connection, PublicKey } = await import("@solana/web3.js");
    const conn = new Connection(RPC, "confirmed");

    const idlPath = path.join(ROOT, "target/idl/sigma_launchpad.json");
    if (!fs.existsSync(idlPath)) { check(false, "target/idl/sigma_launchpad.json is present", "run `anchor build`"); return finish(); }
    const idl = JSON.parse(fs.readFileSync(idlPath, "utf8"));
    const disc: number[] = idl.accounts.find((a: any) => a.name === "Market").discriminator;
    const programId = new PublicKey(idl.address);

    // `PublicKey` here is the runtime value from the dynamic import, not a type,
    // so it cannot annotate this local. The shape is asserted by use below.
    let rows: { account: { data: Buffer } }[];
    try {
      rows = (await conn.getProgramAccounts(programId, {
        filters: [{ memcmp: { offset: 0, bytes: Buffer.from(disc).toString("base64"), encoding: "base64" } as any }],
        // Only field 0 (`mint`) is needed; do not pull whole Market accounts.
        dataSlice: { offset: 8, length: 32 },
      })) as unknown as { account: { data: Buffer } }[];
    } catch (e) {
      check(false, `could not enumerate Market accounts at ${programId.toBase58()}`,
        String((e as Error).message).slice(0, 180));
      return finish();
    }

    // Zero markets is a FAILURE to verify, never a pass. A gate that goes green
    // because it found nothing to check is the vacuity this repo keeps finding.
    check(rows.length > 0, `${rows.length} Market account(s) found on ${RPC}`,
      rows.length > 0 ? undefined :
      "nothing to sample, so nothing was proved. Create a launch on this cluster, or point RPC= elsewhere.");
    if (!rows.length) return finish();

    const MAX = 25;
    const sample = rows.slice(0, MAX);
    const mints = sample.map((r) => new PublicKey(r.account.data));
    const infos = await conn.getMultipleAccountsInfo(mints);

    let checked = 0, bad: string[] = [];
    infos.forEach((ai, i) => {
      if (!ai) return;
      // SPL Mint layout: decimals is byte 44. Token-2022 keeps the base layout.
      const dec = ai.data[44];
      checked += 1;
      if (dec !== RUST) bad.push(`${mints[i].toBase58()} declares ${dec}`);
    });

    check(checked > 0, `and ${checked} of them resolved to a readable mint account`);
    check(bad.length === 0,
      bad.length === 0
        ? `and every one declares ${RUST} decimals — the constant matches the chain`
        : `${bad.length} mint(s) disagree with TOKEN_DECIMALS = ${RUST}`,
      bad.slice(0, 5).join("\n        ") +
      (bad.length ? `\n        A deployed mint disagreeing with HEAD means the constant moved AFTER ` +
      `that launch was created. Existing markets keep the decimals they were minted with; ` +
      `changing the constant does not migrate them.` : ""));
    if (rows.length > MAX) console.log(`        (sampled ${MAX} of ${rows.length}; raise MAX to widen)`);
    finish();
  })();
} else {
  console.log("  ····  --online not set; no mint was read from the chain\n");
  finish();
}

function finish(): void {
  console.log("════════════════════════════════\n");
  if (failures > 0) {
    console.log(`${failures} failure(s). The launch-token decimals disagree somewhere.\n`);
    process.exit(1);
  }
  console.log("Launch-token decimals agree everywhere.\n");
  process.exit(0);
}

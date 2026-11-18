#!/usr/bin/env node
// verify-deployed-idl-parity.ts — the two DEPLOYED programs' wire, compared
// mechanically against the commit that is live on devnet, and their bytecode
// pinned by hash.
//
// ── WHY A GATE, NOT A STATEMENT ──
// Spec §0.1 / §0.8: the launchpad and DEX are deployed, so this build may change
// them by APPENDS only, and `create_launch` stays byte-identical on the wire.
// §10a records "17 instructions byte-identical, mechanically checked" — a Sep 30
// statement that could not be re-run on Oct 2 from anything on disk or on chain:
//   - the whole v2 integration is uncommitted, so `git diff` on the two programs
//     is HEAD→today (6 files, +720/−194), not Sep 30→today;
//   - target/ is ignored, so there is no HEAD IDL in git to diff against;
//   - the devnet IDL PDA was never written (`anchor idl fetch` → AccountNotFound
//     for both programs), so there is nothing to fetch.
// What was left was fingerprints: instruction counts, error ranges, .so sizes
// equal to §10a's. Equal size is not identity, and the converse fails too — a
// `//` comment that shifts line numbers can move the panic locations baked into
// an SBF binary and change the bytes without changing the size. So the claim
// was very likely true and not proven. This file proves it, and keeps proving
// it on every run.
//
// ── WHAT IT DOES ──
//  §A  Rebuilds the BASELINE IDL from the deployed commit's own source:
//      `git archive <sha> | tar -x` into a scratch dir (read-only on git — no
//      checkout, no worktree, no stash) and `anchor idl build` there, the
//      compilation method rather than a parse. Cached as two JSON files under
//      target/idl-baseline/<sha>/; the cargo target dir is the scratch dir and
//      is deleted. About 20 s on the build machine with a warm cargo cache; a
//      cold one compiles the anchor dependency tree once.
//  §B  Compares every baseline instruction, account, type, event and error
//      against target/idl/<program>.json. A baseline entry that is missing or
//      differs on the WIRE (discriminator, accounts, args, layouts, codes)
//      fails. `docs` and error `msg` are not wire: a change there is reported,
//      not failed. Additions are listed and must be appends — every new error
//      code above the baseline's last.
//  §C  Pins sha256 + length of target/deploy/<program>.so and of both IDLs in
//      scripts/deployed-program-fingerprints.json — a lockfile, not a log:
//      drift fails until re-recorded with --record after review — and checks
//      the .so still fits the devnet programdata (docs/deploy-vanity-devnet.md).
//
// The gate reads what is in target/: run `anchor build` first.
//
// Usage: npx tsx scripts/verify-deployed-idl-parity.ts [--record | --record=<program>[,<program>…]]
//   --record=<programs>     re-pin ONLY the named programs (each must pass its own §B/§C/§D);
//                           the other entries stay exactly as recorded
//   BASELINE_REF=<commit>   compare every program against another commit (default: DEPLOYED, per program)
//   BASELINE_IDL_DIR=<dir>  use pre-built baseline IDLs instead of building them

import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const ROOT = path.resolve(__dirname, "..");
const RECORD = "scripts/deployed-program-fingerprints.json";
const RECORD_ARG = process.argv.find((a) => a === "--record" || a.startsWith("--record="));
const RECORDING = RECORD_ARG !== undefined;
/** `--record=<p>[,<p>…]`: the programs to re-pin; null = all of them. */
const RECORD_ONLY: string[] | null =
  RECORD_ARG?.startsWith("--record=") ? RECORD_ARG.slice("--record=".length).split(",").map((x) => x.trim()).filter(Boolean) : null;

/** The commit whose source is live on devnet. Moved 2026-10-11 from 8d86e23b
 *  (the 2026-10-02 deploy) to f6a5597a — "Deploy the launchpad" (2026-10-07):
 *  the launchpad on chain is that commit's build (its .so hash was verified
 *  against a chain dump in that commit), the DEX on chain is the 2026-10-05
 *  coupled redeploy (9de892b5) and `git diff 9de892b5 f6a5597a --
 *  programs/sigma-dex` is empty, and sigma_gold's source has not changed since.
 *  WHY IT HAD TO MOVE: the 10-02 baseline predates the LIVE create_launch_gold,
 *  set_launch_referral and create_launch_bagwork appends, so §B could not see
 *  an incompatible change to a deployed instruction — the fee-split pivot
 *  (docs/fee-split-pivot-2026-10-11.md, step 0) touches exactly those paths.
 *  When the founder redeploys, move this and PROGRAMDATA together, then
 *  --record. */
/** Moved again 2026-10-16: the fee-split build was deployed to devnet in the
 *  order gold → launchpad → DEX (each .so verified byte-for-byte against a
 *  chain dump before the record was written), from a tree whose programs/ is
 *  identical to this commit's — the merge of main that follows it touched no
 *  program. PROGRAMDATA moved with it (the two extends above). */
/** Moved again 2026-10-18: the pre-launch marketing build — the launchpad
 *  ONLY (create_launch_split_v2, set_marketing_mode, set_marketing_member,
 *  claim_marketing_v2, publish_curated_snapshot appended; errors 6093–6102;
 *  claim_marketing v1 retired in its body) — was deployed to devnet on the
 *  founder's go, its .so (sha256 a58ffae0…) verified byte-for-byte against a
 *  chain dump before this record was written. Gold and the DEX did not change
 *  (their builds are byte-identical to the 2026-10-16 record). PROGRAMDATA did
 *  not move: the new launchpad .so is 1_504_344 B of 1_612_928 B. */
/** Moved again 2026-10-18 (evening): sigma_nft_royalty deployed to devnet for
 *  the first time at EytkXB53nia6bqRTyEXAa8XpZENeR8BPYdQCkJKqUP3V (the keypair
 *  adopted that day — docs/KEY-MIGRATION.md addendum), .so verified
 *  byte-for-byte against a chain dump (sha256 0cc40a19…). This commit carries
 *  that source; launchpad, DEX and gold are identical here to the previous
 *  pin, 69112051 (`git diff 69112051 0468e7e3 -- programs/sigma-launchpad
 *  programs/sigma-dex programs/sigma-gold` is empty). */
const DEPLOYED_COMMIT = "0468e7e3dbb9b0b9d8336defe397d506e0d8281a";

/** PER PROGRAM since 2026-11-06, because the programs stopped sharing one
 *  deployed commit. That day the launchpad ALONE was upgraded on devnet (its
 *  upgrade authority 78YMDp…, through a 191_200 B `solana program extend`) to
 *  the build committed at c397fcb6 — create_launch_split_v3, buy-creates-ATA,
 *  the merged Grok v3 work — its .so (sha256 c51ce9dd…, 1_804_128 B) dumped
 *  back from the chain and matched byte for byte. The DEX, sigma_gold and
 *  sigma_nft_royalty were NOT redeployed: they still run the 0468e7e3 builds
 *  (scripts/verify-deployed-programs.sh reports them as differing from HEAD).
 *  A single DEPLOYED_COMMIT could only lie about one side: keep 0468e7e3 and
 *  the launchpad's live v3 wire reads as an incompatible change; move it and
 *  the DEX and Gold would be claimed current when they are not. So each program
 *  names the commit whose source it is actually running. Move an entry with
 *  that program's redeploy, then `--record=<program>`. */
/** Launchpad moved again 2026-11-06 (later the same day): the build committed
 *  at db12bb06 — the bundled creator first buy on a delayed v3 create
 *  (3a497823) and the migrate fix that debits the migration fee after
 *  seed_pool (no SOL market could migrate on c397fcb6) — deployed on the
 *  founder's go after a 10_240 B extend (the loader's minimum), its .so
 *  (sha256 0ddce2af…, 1_811_064 B) dumped back from the chain and matched byte
 *  for byte. DEX, Gold and NFT royalty unchanged. */
/** 2026-11-07: the launchpad AND the DEX moved to the build committed at
 *  13b42ee2 (claude/pre-mainnet-fixes; program sources unchanged since
 *  272a99fb) — the launchpad's 38th instruction `create_launch_zerocap` and
 *  error 6115, the DEX's `init_if_needed` pool ATA + recipient fee vaults
 *  (`claim_fee_vault`, errors 6026–6030). Each signed by its own upgrade
 *  authority (78YMDp… / ECPSLx…), fee paid by the deploy wallet, both .so
 *  dumped back from the chain and matched byte for byte (launchpad slot
 *  519819589, sha256 402e44e5…, 1_805_864 B; DEX slot 519819183, sha256
 *  89106467…, 596_232 B). sigma_zerocap first deployed the same day at
 *  4kbeZgRkSaBf8oksHTC366SYzH531SSQcwd6VNVb6jr2 (slot 519816463, sha256
 *  75ce5c5d…, 410_576 B, upgrade authority the deploy wallet) and joins
 *  parity from its first deploy. Gold and NFT royalty NOT redeployed. */
/** Gold followed later on 2026-11-07: the build at bbf13f50 (Gold source
 *  identical since 452ce498 — the paper-hands outflow refactor + tests, IDL
 *  and account layouts unchanged, so the DEX's fixed-offset GoldConfig reads
 *  and the launchpad's CPI are untouched) one-shot deployed by its upgrade
 *  authority, the deploy wallet, into the existing 434_568 B programdata
 *  (slot 519865480, sha256 a36b92c4…, 342_584 B, dumped back and matched byte
 *  for byte). Named as 13b42ee2 because that is the commit whose program
 *  sources it carries. NFT royalty remains the 0468e7e3 build. */
/** 2026-11-17: fee sharing (PR 82, merged with the e2e fixes as PR 83) went
 *  to devnet in the PR's order — DEX, launchpad (after a 58_040 B extend),
 *  Gold, then sigma_fee_sharing's first deploy — all built from main
 *  c4e6c01d, each one-shot deployed through the project RPC with the deploy
 *  wallet paying and its own upgrade authority signing, each dumped back and
 *  matched byte for byte: DEX slot 523441275 (sig 3ERbiFmS…, 605_600 B),
 *  launchpad slot 523441682 (sig 2zEA4rL4…, 1_872_408 B), Gold slot
 *  523441794 (sig iHwzkkAk…, 345_720 B), sigma_fee_sharing
 *  EkC4tM9q89B3KUw2Z8U4ShY7hYbHmRGwRB6ydg1LtAJo slot 523441877
 *  (sig 4UhDjn33…, 278_720 B, upgrade authority the deploy wallet). */
const DEPLOYED: Record<string, string> = {
  sigma_launchpad: "c4e6c01d6a613623314f48bfea6563ec05b7ebdf",
  sigma_dex: "c4e6c01d6a613623314f48bfea6563ec05b7ebdf",
  sigma_zerocap: "13b42ee262c754e0aa38db708624ee8940f12791",
  sigma_gold: "c4e6c01d6a613623314f48bfea6563ec05b7ebdf",
  sigma_fee_sharing: "c4e6c01d6a613623314f48bfea6563ec05b7ebdf",
  sigma_nft_royalty: DEPLOYED_COMMIT,
  // First deployed 2026-11-15 (slot 522496240, sig 27DHvyoB…) on the
  // founder's go: the D6 unwind build merged to main as PR 79 (5b44a9ad), its
  // .so (sha256 c7dc5316…, 476_904 B) dumped back from the chain and matched
  // byte for byte. Upgrade authority the deploy wallet.
  sigma_nft_auction: "5b44a9ad34abcc650a24dd0cdb4d105b748c9345",
};

/** Devnet programdata lengths — the account's Data Length, which is what
 *  `solana program extend` raises. The programdata ACCOUNT is 45 bytes larger
 *  (the BPF upgradeable header), so `solana account <programdata>` reports
 *  Data Length + 45; compare .so sizes against the figures here, not against
 *  that. An upgrade must fit or needs `solana program extend` first — §10a's
 *  "the new .so sizes fit" is this check.
 *
 *  EVERY DEPLOYED PROGRAM BELONGS HERE, INCLUDING ONES OUTSIDE WIRE PARITY.
 *  sigma_bagwork was first deployed 2026-10-05 and was absent from this table,
 *  so nothing checked its fit — and it had been deployed with ZERO slack, its
 *  Data Length equal to its .so to the byte. The next build was 360 B larger
 *  and would have failed the deploy outright with no gate having said a word. */
const PROGRAMDATA: Record<string, number> = {
  // Raised on devnet 2026-10-04 via `solana program extend` (+250_000) so the
  // Bagwork port fits; the old 1_100_784 would now fail a build that is fine.
  // Raised on devnet 2026-10-16 via `solana program extend … 262144` for the
  // fee-split build (its .so is 1_413_952 B), up from 1_350_784.
  // Raised on devnet 2026-11-06 via `solana program extend … 191200` (signed by
  // the launchpad's upgrade authority) for the v3 build, whose .so is
  // 1_804_128 B — so it sits at ZERO headroom again: the next build that grows
  // needs another extend first.
  // Raised again 2026-11-06 via `solana program extend … 10240` (the loader
  // refuses smaller extends) for the db12bb06 build, 1_811_064 B: 3_304 B of
  // headroom.
  // Raised again 2026-11-17 via `solana program extend … 58040` (signed and
  // paid by the launchpad's upgrade authority 78YMDp…) for the fee-sharing
  // build, 1_872_408 B: ZERO headroom again.
  sigma_launchpad: 1_872_408,
  sigma_dex: 759_344,
  // First deployed 2026-11-07 at exactly its .so (programdata
  // CqWPBws6UqnfSfTpQp9HoxjXhzF95ekHVdMFTuVExV3i, upgrade authority the deploy
  // wallet). ZERO HEADROOM, like every first deploy: the next build that grows
  // by one byte needs `solana program extend 4kbeZgRkSaBf8oksHTC366SYzH531SSQcwd6VNVb6jr2 <bytes>`
  // first; raise this figure when that happens, never before.
  sigma_zerocap: 410_576,
  // Raised 2026-10-06 via `solana program extend … 131072`, up from 363_144 —
  // which was its .so size exactly. 363_504 B live leaves 130_712 B headroom.
  // programdata 2fcvGoU91HqcsVjwmy3pT9iQR1giERYHBc8z79CTf1Ex (account 494_261 B).
  sigma_bagwork: 494_216,
  // The three hook-side programs, added 2026-10-11 (fee-split pivot, step 0).
  // sigma_gold is deployed with ZERO headroom — its programdata equals its .so
  // to the byte — so the first composite-hook build will not fit until the
  // founder runs `solana program extend 9evqbGZ8hFJom8gjZR4yacEg6pSXZDkUBhzuEpZqpeaz <bytes>`
  // from the deploy wallet; raise this figure when that happens, never before.
  // Raised on devnet 2026-10-16 via `solana program extend … 131072` for the
  // composite hook (its .so is 341_624 B), up from 303_496 — the figure that
  // was its .so size exactly.
  sigma_gold: 434_568,
  // First deployed 2026-10-18 at exactly its .so (programdata
  // A4fhc82aeWZdkYpYXU2oekcq3ejTHVeai1adRVu6UJwW, upgrade authority the deploy
  // wallet). ZERO HEADROOM, like every first deploy (docs/KEY-MIGRATION.md §3):
  // the next build that grows by one byte needs
  // `solana program extend EytkXB53nia6bqRTyEXAa8XpZENeR8BPYdQCkJKqUP3V <bytes>`
  // first; raise this figure when that happens, never before.
  sigma_nft_royalty: 208_208,
  // First deployed 2026-11-15 at exactly its .so (programdata
  // B3KNZZRTrs34rt5zqG8EcusZ7VwVRnP7NS8wB9dG1uCw, upgrade authority the deploy
  // wallet). ZERO HEADROOM, like every first deploy: the next build that grows
  // by one byte needs
  // `solana program extend Cjne8t7nYrCqqLKsKqRy7MtQsDvZetvUHWsvjLDVCy6f <bytes>`
  // first; raise this figure when that happens, never before.
  sigma_nft_auction: 476_904,
  // First deployed 2026-11-17 at exactly its .so (upgrade authority the deploy
  // wallet). ZERO HEADROOM, like every first deploy: the next build that grows
  // by one byte needs
  // `solana program extend EkC4tM9q89B3KUw2Z8U4ShY7hYbHmRGwRB6ydg1LtAJo <bytes>`
  // first; raise this figure when that happens, never before.
  sigma_fee_sharing: 278_720,
  // Deployed 2026-10-04 at exactly its then .so; the local build is already
  // 824 B larger (SnapshotNotMonotonic 6020 was appended after the deploy), so
  // this row is RED until an extend — a true statement about a build that could
  // not be deployed today. The pivot retires this program into the launchpad.
  sigma_marketing: 491_664,
  sigma_paperhands: 244_136,
};

/** The programs under WIRE PARITY (§A/§B) and the §C fingerprint lockfile — a
 *  DELIBERATELY SMALLER SET than PROGRAMDATA, which is why it is written out
 *  rather than derived from it.
 *
 *  This was `Object.keys(PROGRAMDATA)`, which silently welded "we check this
 *  program's capacity" to "we hold this program to its deployed wire". Those
 *  are different claims: §A/§B compare against a baseline IDL built at
 *  DEPLOYED_COMMIT, and sigma_bagwork DID NOT EXIST at 8d86e23b — it has no
 *  baseline for that commit and never can. Under the old coupling, adding it to
 *  the capacity table would have made §A fail on a missing baseline, so the fix
 *  for one blind spot would have broken the gate that exposed it.
 *  To put a program under parity: add it here AND give it a baseline. To check
 *  only that its build still fits on chain: PROGRAMDATA alone is enough.
 *  sigma_gold joined 2026-10-11: it is deployed (zero accounts, zero headroom)
 *  and the fee-split pivot appends to it, so its pre-existing wire is pinned. */
/** sigma_nft_royalty joined 2026-10-18 with its first deploy: a baseline exists
 *  at DEPLOYED_COMMIT, so its wire is pinned from the start. */
/** sigma_zerocap joined 2026-11-07 with its first deploy: a baseline exists at
 *  13b42ee2, so its wire is pinned from the start. */
/** sigma_nft_auction joined 2026-11-15 with its first deploy: a baseline
 *  exists at 5b44a9ad, so its wire is pinned from the start. */
/** sigma_fee_sharing joined 2026-11-17 with its first deploy: a baseline
 *  exists at c4e6c01d, so its wire is pinned from the start. */
const PROGRAMS = ["sigma_launchpad", "sigma_dex", "sigma_zerocap", "sigma_gold", "sigma_nft_royalty", "sigma_nft_auction", "sigma_fee_sharing"];

/** Deployed and capacity-checked but outside wire parity: everything in
 *  PROGRAMDATA that PROGRAMS does not cover. DERIVED, so a program added to the
 *  capacity table can never be silently left unchecked by both lists. */
/** Deployed on devnet and RETIRED by the fee-split pivot (2026-10-11, P10):
 *  the launchpad refuses their create paths (MarketingRetiredUseSplit) and
 *  nothing will ever upgrade them again, so a local build of either crate
 *  that no longer fits its programdata is not a deploy risk — there is no
 *  deploy. Their PROGRAMDATA rows stay as the record of what is on chain;
 *  the capacity check skips them. Un-retiring one means removing it here. */
const RETIRED = ["sigma_marketing", "sigma_paperhands"];
const CAPACITY_ONLY = Object.keys(PROGRAMDATA).filter((n) => !PROGRAMS.includes(n) && !RETIRED.includes(n));

/** Spec §0.6's toolchain line, so `npm run` works from a shell that has not
 *  exported it. Prepended, never substituted: a user's own anchor wins. */
const TOOLCHAIN_PATH = [
  path.join(os.homedir(), ".cargo/bin"),
  path.join(os.homedir(), ".avm/bin"),
  path.join(os.homedir(), ".local/share/solana/install/active_release/bin"),
  process.env.PATH ?? "",
].join(path.delimiter);

let failures = 0;
/** Failures attributed to the program a check was about ("_shared" = setup and
 *  anything not program-specific). A scoped `--record=<p>` needs its own
 *  programs and "_shared" clean, not every program in the table. */
const failuresBy = new Map<string, number>();
let currentProgram: string | null = null;
const check = (ok: boolean, msg: string, detail?: string) => {
  console.log(`  ${ok ? "OK  " : "FAIL"}  ${msg}`);
  if (!ok) {
    failures += 1;
    const k = currentProgram ?? "_shared";
    failuresBy.set(k, (failuresBy.get(k) ?? 0) + 1);
    if (detail) for (const line of detail.split("\n")) console.log(`        ${line}`);
  }
};
const info = (msg: string) => console.log(`        ····  ${msg}`);

const sha256 = (buf: Buffer | string) => crypto.createHash("sha256").update(buf).digest("hex");

function run(cmd: string, args: string[], opts: { cwd: string; env?: NodeJS.ProcessEnv }) {
  const r = spawnSync(cmd, args, { cwd: opts.cwd, env: opts.env ?? process.env, encoding: "utf8" });
  return { ok: r.status === 0 && !r.error, out: `${r.stdout ?? ""}${r.stderr ?? ""}`, error: r.error };
}

// ── IDL shape, only as deep as the comparison needs ──────────────────────────
type Named = { name: string; [k: string]: unknown };
type Idl = {
  address: string;
  metadata?: Record<string, unknown>;
  instructions: Named[];
  accounts?: Named[];
  types?: Named[];
  events?: Named[];
  errors?: (Named & { code: number; msg?: string })[];
};
const SECTIONS = ["instructions", "accounts", "types", "events", "errors"] as const;

/** Not wire. Doc comments reach the IDL through `///`, and `#[msg]` text is a
 *  log line; neither changes what a client sends or a program decodes. */
const NON_WIRE = new Set(["docs", "msg"]);

/** JSON with sorted keys, optionally dropping keys, so two IDLs compare by
 *  content rather than by the emitter's key order. */
function canon(v: unknown, drop: Set<string> = new Set()): string {
  if (Array.isArray(v)) return `[${v.map((x) => canon(x, drop)).join(",")}]`;
  if (v && typeof v === "object") {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o)
      .filter((k) => !drop.has(k))
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canon(o[k], drop)}`)
      .join(",")}}`;
  }
  return JSON.stringify(v);
}

/** One line per top-level key that differs, naming the entries where the value
 *  is a list of named things (accounts, args) so the diff reads at a glance. */
function describeDiff(a: Named, b: Named): string {
  const names = (v: unknown) =>
    Array.isArray(v) && v.every((x) => x && typeof x === "object" && "name" in (x as object))
      ? `[${(v as Named[]).map((x) => x.name).join(", ")}]`
      : canon(v);
  const keys = new Set([...Object.keys(a), ...Object.keys(b)].filter((k) => !NON_WIRE.has(k)));
  return [...keys]
    .filter((k) => canon(a[k], NON_WIRE) !== canon(b[k], NON_WIRE))
    .map((k) => `${k}: baseline ${names(a[k])} → current ${names(b[k])}`)
    .join("\n");
}

// ═══ §A · the baseline IDL, from the deployed commit's own source ════════════
console.log("\n── §A · baseline IDL from the deployed commit ──");

if (RECORD_ONLY) {
  const unknown = RECORD_ONLY.filter((n) => !PROGRAMS.includes(n));
  check(unknown.length === 0 && RECORD_ONLY.length > 0, `--record=${RECORD_ONLY.join(",")} names programs under parity`,
    `not under wire parity: ${unknown.join(", ") || "(empty list)"}; choose from ${PROGRAMS.join(", ")}`);
}

/** Each program's baseline commit: BASELINE_REF for all, else its DEPLOYED entry. */
const SHA_FOR: Record<string, string> = {};
for (const name of PROGRAMS) {
  const refIn = process.env.BASELINE_REF ?? DEPLOYED[name] ?? DEPLOYED_COMMIT;
  const rev = run("git", ["rev-parse", "--verify", `${refIn}^{commit}`], { cwd: ROOT });
  check(rev.ok, `${name}: baseline commit resolves: ${refIn}`, rev.out.trim());
  if (rev.ok) SHA_FOR[name] = rev.out.trim();
}
if (PROGRAMS.some((n) => !SHA_FOR[n])) {
  console.log("\nCannot compare without a baseline commit for every program.\n");
  process.exit(1);
}
const shortFor = (name: string) => SHA_FOR[name].slice(0, 8);

const baselineDirFor = (name: string) => process.env.BASELINE_IDL_DIR ?? path.join(ROOT, "target/idl-baseline", SHA_FOR[name]);
const baselinePath = (name: string) => path.join(baselineDirFor(name), `${name}.json`);
const haveBaseline = () => PROGRAMS.every((n) => fs.existsSync(baselinePath(n)));

if (haveBaseline()) {
  for (const sha of new Set(PROGRAMS.map((n) => SHA_FOR[n]))) {
    console.log(`        baseline IDLs present for ${sha.slice(0, 8)} (${PROGRAMS.filter((n) => SHA_FOR[n] === sha).join(", ")})`);
  }
} else if (process.env.BASELINE_IDL_DIR) {
  check(false, `BASELINE_IDL_DIR has an IDL for every program`, `missing under ${process.env.BASELINE_IDL_DIR}`);
} else {
  // Build what is missing, ONE git archive per distinct commit. A missing tool
  // must not read as a parity failure — the same lesson
  // scripts/verify-deployed-programs.sh learned on 2026-09-13 — so the
  // prerequisite is checked by name first.
  const env = { ...process.env, PATH: TOOLCHAIN_PATH };
  const anchor = run("anchor", ["--version"], { cwd: ROOT, env });
  check(anchor.ok, `anchor is on PATH to build the baseline (${anchor.out.trim() || "not found"})`,
    'export PATH="$HOME/.cargo/bin:$HOME/.avm/bin:$HOME/.local/share/solana/install/active_release/bin:$PATH"');
  if (anchor.ok) {
    const missing = PROGRAMS.filter((n) => !fs.existsSync(baselinePath(n)));
    for (const sha of new Set(missing.map((n) => SHA_FOR[n]))) {
      const short = sha.slice(0, 8);
      const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "sigma-idl-baseline-"));
      try {
        // `git archive` reads the object store and writes a tar; nothing about
        // the working tree, index or refs moves. The sha is a verified 40-hex
        // commit, so interpolating it into the pipeline is safe.
        const ar = run("sh", ["-c", `git archive ${sha} Anchor.toml Cargo.toml Cargo.lock programs | tar -x -C "${scratch}"`], { cwd: ROOT });
        check(ar.ok, `git archive ${short} → scratch`, ar.out.trim());
        if (ar.ok) {
          fs.mkdirSync(path.join(ROOT, "target/idl-baseline", sha), { recursive: true });
          for (const name of missing.filter((n) => SHA_FOR[n] === sha)) {
            const started = Date.now();
            const b = run("anchor", ["idl", "build", "-p", name, "-o", baselinePath(name)], {
              cwd: scratch,
              env: { ...env, CARGO_TARGET_DIR: path.join(scratch, "cargo-target") },
            });
            check(b.ok && fs.existsSync(baselinePath(name)), `anchor idl build -p ${name} at ${short} (${((Date.now() - started) / 1000).toFixed(1)} s)`,
              b.out.split("\n").slice(-12).join("\n"));
          }
        }
      } finally {
        fs.rmSync(scratch, { recursive: true, force: true });
      }
    }
  }
}

if (!haveBaseline()) {
  console.log("\nNo baseline IDL — nothing below can run.\n");
  process.exit(1);
}

// ═══ §B · wire parity, section by section ════════════════════════════════════
const readIdl = (p: string): Idl | null => (fs.existsSync(p) ? (JSON.parse(fs.readFileSync(p, "utf8")) as Idl) : null);

for (const name of PROGRAMS) {
  currentProgram = name;
  const SHORT = shortFor(name);
  console.log(`\n── §B · ${name}: every pre-existing definition identical on the wire to ${SHORT} ──`);
  const base = readIdl(baselinePath(name))!;
  const cur = readIdl(path.join(ROOT, "target/idl", `${name}.json`));
  check(cur !== null, `target/idl/${name}.json exists`, "run `anchor build` first — the gate reads the built IDL, not the source");
  if (!cur) continue;

  check(cur.address === base.address, `address unchanged (${cur.address})`, `baseline ${base.address}`);
  if (canon(cur.metadata) !== canon(base.metadata)) info(`metadata differs: ${canon(base.metadata)} → ${canon(cur.metadata)}`);

  for (const sec of SECTIONS) {
    const baseList = base[sec] ?? [];
    const curMap = new Map((cur[sec] ?? []).map((x) => [x.name, x]));
    const missing: string[] = [];
    const wire: string[] = [];
    const soft: string[] = [];
    for (const b of baseList) {
      const c = curMap.get(b.name);
      if (!c) { missing.push(b.name); continue; }
      if (canon(b, NON_WIRE) !== canon(c, NON_WIRE)) wire.push(`${b.name}\n  ${describeDiff(b, c).replace(/\n/g, "\n  ")}`);
      else if (canon(b) !== canon(c)) soft.push(b.name);
    }
    const added = [...curMap.keys()].filter((k) => !baseList.some((b) => b.name === k));
    check(missing.length === 0 && wire.length === 0,
      `${sec}: ${baseList.length - missing.length - wire.length}/${baseList.length} pre-existing identical` +
        (added.length ? `, +${added.length} appended (${added.join(", ")})` : ", nothing added"),
      [...missing.map((m) => `${m} — present at ${SHORT}, absent now: a deployed definition was removed`), ...wire].join("\n"));
    if (soft.length) info(`${sec}: docs/msg-only change on ${soft.join(", ")} — not wire, reported for the record`);

    // Appends only. Error codes are the one place order IS wire: a new variant
    // inserted before an existing one renumbers everything after it, and every
    // client mapping (describeTxError.ts) would then name the wrong failure.
    if (sec === "errors" && added.length) {
      const errs = base.errors ?? [];
      const lastBase = Math.max(...errs.map((e) => e.code));
      const addedCodes = (cur.errors ?? []).filter((e) => added.includes(e.name)).map((e) => e.code);
      check(addedCodes.every((c) => c > lastBase),
        `new error codes ${addedCodes.join(", ")} all follow the baseline's last (${lastBase})`,
        "a new variant sits inside the deployed range — append it after the last existing one");
    }
  }
}
currentProgram = null;

// ═══ §C · fingerprints — the bytes, pinned ═══════════════════════════════════
console.log(`\n── §C · bytecode and IDL hashes vs ${RECORD} ──`);

type Fingerprint = { bytes: number; sha256: string };
/** `deployedCommit` / `recordedAt` per entry since 2026-11-06 (programs no
 *  longer share one deployed commit). Older records carry only the top-level
 *  `deployedCommit`, which is read as every entry's. */
type Entry = { so: Fingerprint; idl: Fingerprint; baselineIdl: Fingerprint; deployedCommit?: string; recordedAt?: string };
type Record_ = { recordedAt: string; deployedCommit?: string; programs: Record<string, Entry> };

const fingerprint = (p: string): Fingerprint | null => {
  if (!fs.existsSync(p)) return null;
  const buf = fs.readFileSync(p);
  return { bytes: buf.length, sha256: sha256(buf) };
};

const current: Record<string, Entry> = {};
for (const name of PROGRAMS) {
  currentProgram = name;
  const so = fingerprint(path.join(ROOT, "target/deploy", `${name}.so`));
  const idl = fingerprint(path.join(ROOT, "target/idl", `${name}.json`));
  const baselineIdl = fingerprint(baselinePath(name));
  check(so !== null && idl !== null && baselineIdl !== null, `${name}: .so, IDL and baseline IDL all readable`,
    "run `anchor build` first");
  if (!so || !idl || !baselineIdl) continue;
  current[name] = { so, idl, baselineIdl };
  console.log(`        ${name}.so    ${so.bytes.toLocaleString("en-US").padStart(9)} B  sha256 ${so.sha256}`);
  console.log(`        ${name}.json  ${idl.bytes.toLocaleString("en-US").padStart(9)} B  sha256 ${idl.sha256}`);
  check(so.bytes <= PROGRAMDATA[name],
    `${name}.so fits the devnet programdata (${so.bytes.toLocaleString("en-US")} of ${PROGRAMDATA[name].toLocaleString("en-US")} B, ` +
      `${(PROGRAMDATA[name] - so.bytes).toLocaleString("en-US")} B headroom)`,
    "an upgrade needs `solana program extend` first — the founder's step, not a build fix");
}
currentProgram = null;

// Capacity for the deployed programs that are NOT under wire parity. Same fit
// check, no baseline and no fingerprint required — which is the whole point:
// sigma_bagwork is deployed and upgradeable, so its build has to fit on chain
// whether or not anything pins its wire. Without this loop the row added to
// PROGRAMDATA would be inert, and "it's in the table" would be false comfort.
for (const name of CAPACITY_ONLY) {
  currentProgram = name;
  const so = fingerprint(path.join(ROOT, "target/deploy", `${name}.so`));
  if (!so) {
    check(false, `${name}: .so readable for the capacity check`, "run `anchor build` first");
    continue;
  }
  check(so.bytes <= PROGRAMDATA[name],
    `${name}.so fits the devnet programdata (${so.bytes.toLocaleString("en-US")} of ${PROGRAMDATA[name].toLocaleString("en-US")} B, ` +
      `${(PROGRAMDATA[name] - so.bytes).toLocaleString("en-US")} B headroom) — capacity only, not under §A/§B`,
    "an upgrade needs `solana program extend` first — the founder's step, not a build fix");
}
currentProgram = null;

const recordPath = path.join(ROOT, RECORD);
const prior: Record_ | null = fs.existsSync(recordPath) ? (JSON.parse(fs.readFileSync(recordPath, "utf8")) as Record_) : null;

const RECORD_SCOPE = RECORD_ONLY ?? PROGRAMS;
const inScope = (name: string) => RECORDING && RECORD_SCOPE.includes(name);
/** Failures that block THIS record: everything for a full record; the scoped
 *  programs plus shared setup for `--record=<p>`. */
const recordBlockers = () =>
  RECORD_ONLY ? (failuresBy.get("_shared") ?? 0) + RECORD_ONLY.reduce((t, n) => t + (failuresBy.get(n) ?? 0), 0) : failures;
let wroteRecord = false;

if (RECORDING) {
  // A pin of a reviewed state. Recording over a failing comparison would turn
  // the lockfile into a rubber stamp, so the hashes are written only when
  // everything above held — for a scoped record, everything about the scoped
  // programs; the others' failures are theirs and are not overwritten.
  check(recordBlockers() === 0 && RECORD_SCOPE.every((n) => current[n]),
    RECORD_ONLY
      ? `--record=${RECORD_ONLY.join(",")}: §A–§C passed for ${RECORD_ONLY.length === 1 ? "it" : "them"}, so the state is one worth pinning`
      : "--record: §A–§C passed, so the state is one worth pinning",
    "fix the failures above first; nothing was written");
  if (recordBlockers() === 0 && RECORD_SCOPE.every((n) => current[n])) {
    const now = new Date().toISOString();
    const programs: Record<string, Entry> = {};
    for (const name of PROGRAMS) {
      const was = prior?.programs[name];
      programs[name] = inScope(name)
        ? { ...current[name], deployedCommit: SHA_FOR[name], recordedAt: now }
        : was
          ? { ...was, deployedCommit: was.deployedCommit ?? prior?.deployedCommit, recordedAt: was.recordedAt ?? prior?.recordedAt }
          : current[name];
    }
    const commits = new Set(PROGRAMS.map((n) => programs[n].deployedCommit));
    const rec: Record_ = {
      recordedAt: now,
      ...(commits.size === 1 ? { deployedCommit: [...commits][0] } : {}),
      programs,
    };
    fs.writeFileSync(recordPath, `${JSON.stringify(rec, null, 2)}\n`);
    wroteRecord = true;
    console.log(`        wrote ${RECORD}${RECORD_ONLY ? ` — re-pinned ${RECORD_ONLY.join(", ")} only` : ""}${prior ? ` (replacing the ${prior.recordedAt} record)` : ""}`);
  }
} else if (!prior) {
  check(false, `${RECORD} exists`,
    "no record: run with --record once the diff above has been reviewed. A missing record is not a pass — " +
      "it means no reviewed state has pinned these binaries.");
} else {
  for (const name of PROGRAMS) {
    currentProgram = name;
    const was = prior.programs[name];
    const now = current[name];
    if (!was || !now) { check(false, `${name} is in the record`, "re-record"); continue; }
    const pinnedCommit = was.deployedCommit ?? prior.deployedCommit ?? "";
    const when = was.recordedAt ?? prior.recordedAt;
    check(pinnedCommit === SHA_FOR[name], `${name}: record was taken against the same baseline (${pinnedCommit.slice(0, 8)})`,
      `the record pins ${pinnedCommit.slice(0, 8)}; this run compares against ${shortFor(name)}. Re-record after a redeploy (--record=${name}), or set BASELINE_REF.`);
    const same = (k: "so" | "idl" | "baselineIdl") => was[k].sha256 === now[k].sha256 && was[k].bytes === now[k].bytes;
    check(same("so"), `${name}.so unchanged since ${when}`,
      `recorded ${was.so.bytes.toLocaleString("en-US")} B ${was.so.sha256}\n` +
        `now      ${now.so.bytes.toLocaleString("en-US")} B ${now.so.sha256}\n` +
        "the bytecode moved. If §B passed this is a non-wire change (or a comment that shifted panic line " +
        "numbers); review the source diff, then --record. If §B failed, the deployed wire changed — undo it.");
    check(same("idl"), `${name} IDL unchanged since ${when}`,
      `recorded ${was.idl.sha256}\nnow      ${now.idl.sha256}\nsee §B for whether the change is wire or docs; then --record`);
    check(same("baselineIdl"), `${name} baseline IDL is the one the record compared against`,
      "the baseline was rebuilt differently (another anchor version?) — the comparison basis moved; " +
        `delete target/idl-baseline/${SHA_FOR[name]} and re-run`);
  }
  currentProgram = null;
}

/* ── §D · the RECORD vs WHAT IS ACTUALLY ON CHAIN ────────────────────────────
 *
 * THE HOLE THIS CLOSES, and it is a hole in §C itself. §C compares the LOCAL
 * BUILD to the last recorded hash. It never looks at the chain. So the moment a
 * local change lands, §C goes red — correctly, meaning "your build has moved
 * ahead of what was pinned" — and `--record` makes it green again whether or
 * not the new build was ever deployed. On 2026-10-06 that is exactly what
 * happened: a comment-only edit shifted the panic line numbers baked into the
 * SBF, §C went red, it was recorded under the gate's own "review the diff, then
 * --record" guidance, and the record then described a binary that existed only
 * on a laptop. Nothing in the gate could say so, because nothing in the gate
 * read the chain.
 *
 * So §D asks the one question §C cannot: does the pinned hash match the bytes
 * the cluster is actually executing? And `--record` now REFUSES to pin a hash
 * that chain disagrees with, which is the half that would have prevented it
 * rather than merely reported it.
 *
 * ⚠️ UNREACHABLE RPC IS REPORTED, NEVER PASSED OVER IN SILENCE. This gate is a
 * verify:all member and ran fully offline until now; making a network call a
 * hard requirement would break it on a laptop with no egress. So an
 * unreachable cluster prints an explicit UNVERIFIED line and leaves the exit
 * code alone — but it never prints an OK it has not earned, because "no output"
 * reading as "checked and fine" is the failure this whole section exists to
 * stop. Set SKIP_CHAIN_PARITY=1 to opt out deliberately; that too is announced.
 */
const CHAIN_RPC = process.env.SOLANA_RPC_URL?.trim() || "https://api.devnet.solana.com";
const SKIP_CHAIN = process.env.SKIP_CHAIN_PARITY === "1";

/** sha256 of the first `bytes` bytes the cluster holds for `programId`, or null
 *  with the reason. `solana program dump` writes the whole programdata buffer
 *  (Data Length, trailing zeros included), so the leading `bytes` are the
 *  program proper — the same slice compared by hand after every deploy. */
function deployedSha(programId: string, bytes: number): { sha: string } | { err: string } {
  const tmp = path.join(os.tmpdir(), `sigma-chain-${programId.slice(0, 8)}-${process.pid}.so`);
  try {
    const r = run("solana", ["program", "dump", programId, tmp, "--url", CHAIN_RPC], {
      cwd: ROOT,
      env: { ...process.env, PATH: TOOLCHAIN_PATH },
    });
    if (!r.ok) return { err: `solana program dump failed: ${r.out.trim().split("\n").slice(-1)[0] ?? "unknown"}` };
    if (!fs.existsSync(tmp)) return { err: "solana program dump wrote nothing" };
    const buf = fs.readFileSync(tmp);
    if (buf.length < bytes) {
      return { err: `chain holds ${buf.length.toLocaleString("en-US")} B, fewer than the recorded ${bytes.toLocaleString("en-US")} B` };
    }
    return { sha: sha256(buf.subarray(0, bytes)) };
  } catch (e) {
    return { err: `${(e as Error).message}` };
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

console.log(`── §D · the record vs the bytes on chain (${CHAIN_RPC.replace(/\?.*$/, "")}) ──`);
if (SKIP_CHAIN) {
  info("SKIP_CHAIN_PARITY=1 — the chain axis was NOT checked. §C alone cannot tell a pinned");
  info("build from a deployed one, so this run does not establish that they agree.");
} else {
  // Compare against the record if there is one, else against this build: with
  // --record the write happens below, so the hash being pinned is `current`.
  // A scoped record pins `current` for its own programs only; every other
  // program is still checked against what the record says.
  const pinnedFor = (name: string): Entry | undefined => (inScope(name) ? current[name] : prior?.programs[name]);
  if (!RECORDING && !prior) {
    info("no record and not recording — nothing to compare the chain against yet");
  } else {
    for (const name of PROGRAMS) {
      currentProgram = name;
      const entry = pinnedFor(name);
      if (!entry) continue;
      const addr = (readIdl(path.join(ROOT, "target/idl", `${name}.json`))?.address ?? "").trim();
      if (!addr) {
        check(false, `${name}: the built IDL names a program address`, "no `address` in the IDL — cannot ask the chain");
        continue;
      }
      const got = deployedSha(addr, entry.so.bytes);
      if ("err" in got) {
        info(`${name}: UNVERIFIED against chain — ${got.err}`);
        info(`${name}: so this run does NOT establish that ${addr} is executing the pinned bytes.`);
        if (RECORDING) {
          info(`${name}: recording anyway, because the cluster could not be reached — but the pin is`);
          info(`${name}: unconfirmed. Re-run without SKIP_CHAIN_PARITY once egress is available.`);
        }
        continue;
      }
      const agree = got.sha === entry.so.sha256;
      check(agree,
        `${name}: the ${inScope(name) ? "hash being pinned" : "recorded hash"} is what ${addr.slice(0, 8)}… is executing`,
        `recorded/pinned ${entry.so.sha256}\n` +
          `on chain       ${got.sha}\n` +
          (inScope(name)
            ? "REFUSING TO PIN A BUILD THAT IS NOT DEPLOYED. Deploy this binary first, then --record — \n" +
              "otherwise the record describes a binary that exists only locally, which is precisely how \n" +
              "§C stops meaning anything."
            : "the record does not describe the deployed program. Either the chain was upgraded without \n" +
              "re-recording, or a --record pinned a build that was never deployed. Deploy, or re-record \n" +
              "against the deployed binary — and check which of the two happened before choosing."));
    }
    currentProgram = null;
  }
}
console.log("");

if (wroteRecord && recordBlockers() > 0 && fs.existsSync(recordPath)) {
  // §D can fail AFTER the write above. Undo it rather than leave a pin the gate
  // itself has just called wrong.
  const restored = prior ? `${JSON.stringify(prior, null, 2)}\n` : null;
  if (restored) {
    fs.writeFileSync(recordPath, restored);
    console.log(`        reverted ${RECORD} to the ${prior!.recordedAt} record — the new pin failed §D\n`);
  }
}

console.log(failures === 0 ? "\nAll checks passed.\n" : `\n${failures} check(s) FAILED.\n`);
process.exit(failures === 0 ? 0 : 1);

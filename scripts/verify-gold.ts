#!/usr/bin/env node
// verify-gold.ts — the Gold contract's client, pins and copy, asserted
// mechanically (docs/TOKEN_CONTRACTS_SPEC.md §3). Pure: no network, no
// database, no validator. Needs the built IDLs (`anchor build`) for §1–§2;
// §3–§6 read source text and run without one.
//
// ── WHAT IT PROVES ──
//   1. Ordinals: every Gold client builder (enroll / claim / set_gold_hour /
//      sync in src/lib/gold/encode.ts, create_launch_split in solana/programs.ts) emits
//      exactly the IDL's account list — count, position, signer and writable
//      flags, and the derivable PDAs at the right slots — and its data starts
//      with the IDL's discriminator. Anchor matches positionally; a slot out of
//      place binds the next pubkey onto the wrong constraint.
//   2. Layouts: GoldConfig (151) and HolderState (73) — the offsets the DEX
//      reads by (programs/sigma-dex/src/constants.rs) and the client decodes by
//      (encode.ts) both equal the offsets COMPUTED from the IDL's field order
//      and types, and the discriminators equal Anchor's. A synthetic account
//      round-trips through the decoders.
//   3. Id parity: sigma-gold's declare_id == the launchpad pin == the DEX pin
//      == Anchor.toml; sigma-gold's LAUNCHPAD_PROGRAM_ID == the launchpad's
//      declare_id (text, no build).
//   4. Hour math: the TS mirror and both Rust copies agree on the boundary
//      vectors (text-level identity of the Rust bodies; the TS function on
//      the vectors), and SECONDS_PER_DAY / SECONDS_PER_HOUR / MAX_HOUR_UTC are
//      equal across sigma-gold, sigma-dex and encode.ts.
//   5. Copy: no "cashback" in any sigma-gold .rs (verify-fee-invariants §4c
//      premise); no "airdrop" and no "on top" in the Gold surfaces; the
//      hook's validation list declares the vault writable (the venues credit
//      it in the same transaction).
//   6. The accumulator mirror: claimableLamports on the math.rs vectors.
//   7. Trade paths: useSigma.buy / sell / claimPresale and useSigmaDex.swap /
//      addLiquidity / removeLiquidity each append the Gold list with the
//      right OWNERS as the `else` of the paper-hands branch, and
//      requireKnownHook admits the gold hook — until this check existed the
//      launch-time first buy was the only path that could move a Gold mint
//      from the app; every other one refused it as a FOREIGN hook.
//
// Usage: npx tsx scripts/verify-gold.ts

import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = join(__dirname, "..");
const B58 = "[1-9A-HJ-NP-Za-km-z]{32,44}";

let failures = 0;
function check(ok: boolean, msg: string, detail?: string) {
  if (!ok) failures++;
  console.log(`  ${ok ? "OK  " : "FAIL"}  ${msg}${!ok && detail ? `\n        ${detail}` : ""}`);
}
const ser = (v: unknown) => JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? `${x}n` : x));
function eq<T>(got: T, want: T, msg: string) {
  const ok = ser(got) === ser(want);
  check(ok, msg, ok ? undefined : `got ${ser(got)}, want ${ser(want)}`);
}
const read = (rel: string): string | null => (existsSync(join(ROOT, rel)) ? readFileSync(join(ROOT, rel), "utf8") : null);
const grab = (src: string | null, re: RegExp) => (src ? re.exec(src)?.[1] ?? null : null);

async function main(): Promise<void> {
  // The PDA module resolves the program id from the environment at load; the
  // gate needs a REAL id so the builders construct and the PDAs are stable.
  // The declare_id is read from the source so the gate never pastes it.
  const goldLib = read("programs/sigma-gold/src/lib.rs");
  const goldDeclared = grab(goldLib, new RegExp(`declare_id!\\("(${B58})"\\)`));
  check(!!goldDeclared, "sigma-gold declare_id! is readable", "programs/sigma-gold/src/lib.rs missing or unparsable");
  if (!goldDeclared) {
    console.log("\nCannot continue without the Gold id.\n");
    process.exit(1);
  }
  process.env.NEXT_PUBLIC_SIGMA_GOLD_PROGRAM_ID ||= goldDeclared;
  process.env.NEXT_PUBLIC_SIGMA_PROGRAM_ID ||= "NLLtPSqZ5Tc1PJ3uZmATojJuDj74GetdkkYbioSigma";
  process.env.NEXT_PUBLIC_PLATFORM_TREASURY ||= "3ZjdGtXAhygDtqgkK21bbbScjV7QRGsEGJifM298ukDa";

  const { PublicKey, Keypair } = await import("@solana/web3.js");
  const { TOKEN_2022_PROGRAM_ID } = await import("@solana/spl-token");
  const pda = await import("../src/lib/gold/pda");
  const encode = await import("../src/lib/gold/encode");
  const hook = await import("../src/lib/gold/hookAccounts");
  const programs = await import("../src/lib/solana/programs");

  type IdlAccount = { name: string; signer?: boolean; writable?: boolean; optional?: boolean; pda?: unknown };
  type IdlIx = { name: string; discriminator: number[]; accounts: IdlAccount[]; args: { name: string; type: unknown }[] };
  type IdlType = { name: string; type: { kind: string; fields?: { name: string; type: unknown }[] } };
  type Idl = { address: string; instructions: IdlIx[]; accounts?: { name: string; discriminator: number[] }[]; types?: IdlType[]; errors?: { code: number; name: string }[] };
  const loadIdl = (name: string): Idl | null => {
    const p = join(ROOT, "target/idl", `${name}.json`);
    return existsSync(p) ? (JSON.parse(readFileSync(p, "utf8")) as Idl) : null;
  };
  const goldIdl = loadIdl("sigma_gold");
  const lpIdl = loadIdl("sigma_launchpad");
  const dexIdl = loadIdl("sigma_dex");

  const MINT = Keypair.generate().publicKey;
  const WALLET = Keypair.generate().publicKey;
  const CREATOR = Keypair.generate().publicKey;

  /* ── 1. Ordinals against the IDL ──────────────────────────────────── */
  console.log("\n── 1. Client builders emit the IDL's account list, slot by slot ──");
  check(!!goldIdl, "target/idl/sigma_gold.json exists (run `anchor build`)");
  check(!!lpIdl, "target/idl/sigma_launchpad.json exists");
  check(!!dexIdl, "target/idl/sigma_dex.json exists");
  if (goldIdl) {
    eq(goldIdl.address, goldDeclared, "the IDL's address is the declare_id");
    eq(
      goldIdl.instructions.map((i) => i.name).sort(),
      ["claim", "enroll", "enroll_allocation", "execute", "grant_excess", "initialize", "set_gold_hour", "sync"],
      "eight instructions: initialize (CPI-only), set_gold_hour, enroll, execute (the composite hook), claim, sync, and the paper-hands pair enroll_allocation / grant_excess (CPI-only — the launchpad's market PDA signs)"
    );
    const ixByName = (name: string) => goldIdl.instructions.find((i) => i.name === name)!;
    /** Compare a built instruction with an IDL instruction: count, flags per
     *  slot, discriminator, and the PDAs this gate can derive by name. */
    const compare = (
      label: string,
      built: { keys: { pubkey: InstanceType<typeof PublicKey>; isSigner: boolean; isWritable: boolean }[]; data: Buffer | Uint8Array },
      spec: IdlIx,
      expected: Record<string, InstanceType<typeof PublicKey> | null>
    ) => {
      eq(built.keys.length, spec.accounts.length, `${label}: ${spec.accounts.length} named accounts`);
      spec.accounts.forEach((a, i) => {
        const k = built.keys[i];
        if (!k) return;
        check(k.isSigner === !!a.signer, `${label}[${i}] ${a.name}: signer=${!!a.signer}`, `builder says ${k.isSigner}`);
        check(k.isWritable === !!a.writable, `${label}[${i}] ${a.name}: writable=${!!a.writable}`, `builder says ${k.isWritable}`);
        const want = expected[a.name];
        if (want !== undefined) {
          const wantKey = want ?? new PublicKey(goldIdl.address);
          check(k.pubkey.equals(wantKey), `${label}[${i}] ${a.name} is ${want ? "the derived PDA / pinned account" : "the program id (Anchor's None)"}`, `${k.pubkey.toBase58()} ≠ ${wantKey.toBase58()}`);
        }
      });
      const disc = Buffer.from(spec.discriminator);
      check(Buffer.from(built.data).subarray(0, 8).equals(disc), `${label}: data starts with the IDL discriminator`);
    };
    const SYS = new PublicKey("11111111111111111111111111111111");
    const ATA_PROGRAM = new PublicKey("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL");
    const holderToken = Keypair.generate().publicKey;
    compare("enroll", encode.buildEnrollInstruction({ mint: MINT, wallet: WALLET, holderToken }), ixByName("enroll"), {
      config: pda.goldConfigPda(MINT),
      vault: pda.goldVaultPda(MINT),
      mint: MINT,
      wallet: WALLET,
      holder_token: holderToken,
      holder: pda.holderStatePda(MINT, WALLET),
      token_program: TOKEN_2022_PROGRAM_ID,
      associated_token_program: ATA_PROGRAM,
      system_program: SYS,
    });
    {
      const none = encode.buildEnrollInstruction({ mint: MINT, wallet: WALLET, holderToken: null });
      check(none.keys[4]!.pubkey.equals(new PublicKey(goldIdl.address)), "enroll with no ATA sends the program id in the optional holder_token slot (Anchor's None)");
      check(!!ixByName("enroll").accounts[4]!.optional, "…and the IDL marks that slot optional");
    }
    compare("claim", encode.buildClaimInstruction({ mint: MINT, wallet: WALLET }), ixByName("claim"), {
      config: pda.goldConfigPda(MINT),
      vault: pda.goldVaultPda(MINT),
      wallet: WALLET,
      holder: pda.holderStatePda(MINT, WALLET),
      system_program: SYS,
    });
    // set_gold_hour — THREE accounts since 2026-11-16 (founder decision D4,
    // pivot doc §6.9.1b): the launchpad's ["creator_handoff", mint] is
    // appended last, required and read-only, and the hour is frozen once the
    // launchpad has written a record there. The expected address is derived
    // HERE from the launchpad's own source (its declare_id! and HANDOFF_SEED),
    // not through the client helper the builder uses.
    const lpDeclaredForHandoff = grab(read("programs/sigma-launchpad/src/lib.rs"), new RegExp(`declare_id!\\("(${B58})"\\)`));
    const lpHandoffSeed = grab(read("programs/sigma-launchpad/src/constants.rs"), /^pub const HANDOFF_SEED: &\[u8\] = b"([^"]*)";/m);
    check(!!lpDeclaredForHandoff && !!lpHandoffSeed, "the launchpad's declare_id! and HANDOFF_SEED are readable");
    const HANDOFF =
      lpDeclaredForHandoff && lpHandoffSeed
        ? PublicKey.findProgramAddressSync([Buffer.from(lpHandoffSeed), MINT.toBuffer()], new PublicKey(lpDeclaredForHandoff))[0]
        : SYS;
    compare("set_gold_hour", encode.buildSetGoldHourInstruction({ mint: MINT, creator: CREATOR, hourUtc: 9 }), ixByName("set_gold_hour"), {
      config: pda.goldConfigPda(MINT),
      creator: CREATOR,
      creator_handoff: HANDOFF,
    });
    {
      const accts = ixByName("set_gold_hour").accounts;
      eq(accts.map((a) => a.name), ["config", "creator", "creator_handoff"], "set_gold_hour's accounts are exactly config · creator · creator_handoff — the handoff record APPENDED LAST (2026-11-16); the two deployed slots did not move");
      const h = accts[2];
      check(!!h && !h.writable && !h.signer && !h.optional, "…and creator_handoff is REQUIRED (not optional), read-only and not a signer — it cannot be left out");
      const hp = h?.pda as { seeds?: { kind: string; value?: number[]; path?: string }[]; program?: { kind: string; value?: number[] } } | undefined;
      check(
        !!hp && hp.seeds?.length === 2 &&
          hp.seeds[0]!.kind === "const" && Buffer.from(hp.seeds[0]!.value ?? []).toString("utf8") === "creator_handoff" &&
          hp.seeds[1]!.kind === "account" && hp.seeds[1]!.path === "config.mint" &&
          hp.program?.kind === "const" && !!lpDeclaredForHandoff && new PublicKey(Buffer.from(hp.program.value ?? [])).toBase58() === lpDeclaredForHandoff,
        "…and the IDL pins it: seeds [\"creator_handoff\", config.mint] under the LAUNCHPAD's program id — no other address can stand in the slot"
      );
    }
    eq(Buffer.from(encode.buildSetGoldHourInstruction({ mint: MINT, creator: CREATOR, hourUtc: 23 }).data)[8], 23, "set_gold_hour: hour_utc is the u8 at offset 8");
    eq(ixByName("set_gold_hour").args.map((a) => a.name), ["hour_utc"], "set_gold_hour takes exactly hour_utc");
    compare("sync", encode.buildSyncInstruction({ mint: MINT }), ixByName("sync"), {
      config: pda.goldConfigPda(MINT),
      vault: pda.goldVaultPda(MINT),
    });
    for (const bad of [-1, 24, 1.5, NaN]) {
      let threw = false;
      try {
        encode.encodeSetGoldHour(bad);
      } catch {
        threw = true;
      }
      check(threw, `encodeSetGoldHour(${bad}) refuses before a signature (program: BadHour)`);
    }
    // execute (the hook): the client never builds it, Token-2022 does — but
    // the local derivation of its extras must match the IDL's extra order.
    const ex = ixByName("execute");
    eq(
      ex.accounts.map((a) => a.name),
      ["source_token", "mint", "destination_token", "owner", "extra_account_meta_list", "config", "vault", "source_holder", "destination_holder"],
      "execute: the interface's five, then config · vault · source_holder · destination_holder"
    );
    const srcOwner = Keypair.generate().publicKey;
    const dstOwner = Keypair.generate().publicKey;
    const metas = hook.goldHookAccountMetas(MINT, srcOwner, dstOwner);
    eq(metas.length, 7, "goldHookAccountMetas: FIVE extras (the Gold four + the source owner's paper-hands row) + the hook program + the validation account");
    check(metas[0]!.pubkey.equals(pda.goldConfigPda(MINT)) && metas[0]!.isWritable, "…[0] config, writable (the hook syncs into it)");
    check(metas[1]!.pubkey.equals(pda.goldVaultPda(MINT)) && metas[1]!.isWritable, "…[1] vault, WRITABLE (the venue credits it in the same tx)");
    check(metas[2]!.pubkey.equals(pda.holderStatePda(MINT, srcOwner)) && metas[2]!.isWritable, "…[2] the source owner's row, writable");
    check(metas[3]!.pubkey.equals(pda.holderStatePda(MINT, dstOwner)) && metas[3]!.isWritable, "…[3] the destination owner's row, writable");
    check(metas[4]!.pubkey.equals(pda.paperHandsRowPda(MINT, srcOwner)) && metas[4]!.isWritable, "…[4] the SOURCE owner's ['ph', mint, owner] row, writable (the rule measures outflows; a wallet with no row is not a claimant and the hook passes it)");
    check(metas[5]!.pubkey.equals(pda.goldProgramId()) && !metas[5]!.isWritable, "…[5] the hook program");
    check(metas[6]!.pubkey.equals(pda.extraAccountMetasPda(MINT)) && !metas[6]!.isWritable, "…[6] the validation account");
    {
      // appendGoldHookAccounts merges an already-present key instead of duplicating it.
      const ix = encode.buildSyncInstruction({ mint: MINT }); // names config (writable) and vault (readonly)
      const before = ix.keys.length;
      hook.appendGoldHookAccounts(ix, MINT, srcOwner, dstOwner);
      eq(ix.keys.length, before + 5, "appendGoldHookAccounts: keys already named are merged, not duplicated (five of the seven are new here)");
      check(ix.keys[1]!.isWritable, "…and a merged key gains the writable flag the hook needs (vault)");
    }
    // Errors — the names the suite and describeTxError key on.
    eq(
      (goldIdl.errors ?? []).map((e) => `${e.code} ${e.name}`),
      ["6000 Unauthorized", "6001 NotTransferring", "6002 BadHour", "6003 MintNotHooked", "6004 AlreadyEnrolled", "6005 NothingToClaim", "6006 MathOverflow", "6007 PaperHandsTaxDue", "6008 BadRow", "6009 BadAmount", "6010 HourFrozenAtHandover"],
      "sigma-gold errors are the spec §3 seven, then the paper-hands three APPENDED (6007 PaperHandsTaxDue, 6008 BadRow, 6009 BadAmount), then HourFrozenAtHandover APPENDED LAST (6010, 2026-11-16) — Rule 2, nothing renumbered"
    );
  }
  if (lpIdl) {
    // create_launch_gold is RETIRED (GoldRetiredUseSplit, 6091): the Gold rule
    // — the holders share and its hour — is one leg of create_launch_split,
    // THE create since the pivot (docs/fee-split-pivot-2026-10-11.md §6.6).
    // The deployed slot stays declared (Rule 2) and refuses before it writes.
    const retired = lpIdl.instructions.find((i) => i.name === "create_launch_gold");
    check(!!retired, "sigma_launchpad IDL still declares create_launch_gold (the deployed slot, kept by Rule 2)");
    const lpLibSrc = read("programs/sigma-launchpad/src/lib.rs");
    const retiredBody = lpLibSrc ? lpLibSrc.slice(lpLibSrc.indexOf("pub fn create_launch_gold("), lpLibSrc.indexOf("pub fn create_launch_split(")) : "";
    check(retiredBody.length > 0 && /GoldRetiredUseSplit/.test(retiredBody), "…and its handler refuses with GoldRetiredUseSplit");
    const g = lpIdl.instructions.find((i) => i.name === "create_launch_split");
    check(!!g, "sigma_launchpad IDL has create_launch_split");
    if (g) {
      const built = programs.buildCreateLaunchSplitInstruction({ mint: MINT, creator: CREATOR, mode: 0, whitelistRoot: new Uint8Array(32), delaySeconds: 0, hourUtc: 9, teamWallet: null, teamBps: 0, devBps: 30, holdersBps: 20, marketingBps: 0, marketingWindowSeconds: 0 });
      eq(built.keys.length, g.accounts.length, `create_launch_split: ${g.accounts.length} named accounts`);
      eq(programs.CREATE_LAUNCH_SPLIT_ACCOUNT_COUNT, g.accounts.length, "…CREATE_LAUNCH_SPLIT_ACCOUNT_COUNT is the IDL's count");
      const lpId = new PublicKey(lpIdl.address);
      g.accounts.forEach((a, i) => {
        const k = built.keys[i];
        if (!k) return;
        // An omitted optional (marketing off) is Anchor None: the program id, never writable.
        const none = !!(a as { optional?: boolean }).optional && k.pubkey.equals(lpId);
        check(k.isSigner === !!a.signer && (none ? !k.isWritable : k.isWritable === !!a.writable), `create_launch_split[${i}] ${a.name}: signer=${!!a.signer} writable=${none ? "None (program id)" : !!a.writable}`, `builder says signer=${k.isSigner} writable=${k.isWritable}`);
      });
      const names = g.accounts.map((a) => a.name);
      const slot = (n: string) => built.keys[names.indexOf(n)]!.pubkey;
      check(slot("gold_config").equals(pda.goldConfigPda(MINT)), "…gold_config is ['gold', mint] under the Gold program");
      check(slot("gold_vault").equals(pda.goldVaultPda(MINT)), "…gold_vault is ['gold_vault', mint]");
      check(slot("extra_account_meta_list").equals(pda.extraAccountMetasPda(MINT)), "…extra_account_meta_list is the Gold program's validation PDA");
      check(slot("launch_split").equals(programs.deriveLaunchSplit(MINT)[0]), "…launch_split is ['split', mint] under the launchpad");
      check(slot("marketing_allocation").equals(lpId) && slot("marketing_vault").equals(lpId), "…marketing_allocation and marketing_vault are None (the program id) when marketing_bps is 0");
      check(slot("gold_program").equals(pda.goldProgramId()), "…gold_program is the Gold program id");
      check(slot("token_program").equals(TOKEN_2022_PROGRAM_ID), "…token_program is pinned to Token-2022 (every split mint carries the composite hook)");
      check(!built.keys[names.indexOf("mint")]!.isSigner, "…the mint does NOT sign (created client-side earlier in the tx)");
      const data = Buffer.from(built.data);
      check(data.subarray(0, 8).equals(Buffer.from(g.discriminator)), "…data starts with the IDL discriminator");
      eq(data.length, programs.CREATE_LAUNCH_SPLIT_DATA_BYTES, "…8 + 1 + 32 + 4 + 1 + 32 + 2 + 2 + 2 + 2 + 4 = 90 data bytes");
      eq(data.length, 90, "…and that constant is 90");
      eq(data[45], 9, "…hour_utc is the byte after the delay (offset 45)");
      eq([data.readUInt16LE(78), data.readUInt16LE(80), data.readUInt16LE(82)], [0, 30, 20], "…team / dev / holders sit after the 32-byte team wallet (offsets 78 / 80 / 82)");
      eq(g.args.map((a) => a.name), ["mode", "whitelist_root", "delay_seconds", "hour_utc", "team_wallet", "team_bps", "dev_bps", "holders_bps", "marketing_bps", "marketing_window_seconds"], "…args are the split's ten");
      if (retired) {
        eq(names.slice(0, 7), retired.accounts.slice(0, 7).map((a) => a.name), "…the first seven accounts are the retired Gold create's prefix (config · market · mint · vault_token · vault · creator · big_red_state)");
      }
      const withMarketing = programs.buildCreateLaunchSplitInstruction({ mint: MINT, creator: CREATOR, mode: 0, whitelistRoot: new Uint8Array(32), delaySeconds: 0, hourUtc: 255, teamWallet: null, teamBps: 0, devBps: 50, holdersBps: 0, marketingBps: 2000, marketingWindowSeconds: 7 * 86_400 });
      check(!withMarketing.keys[names.indexOf("marketing_allocation")]!.pubkey.equals(lpId) && withMarketing.keys[names.indexOf("marketing_allocation")]!.isWritable && withMarketing.keys[names.indexOf("marketing_vault")]!.isWritable, "…and with a marketing allocation both optional slots carry the real PDAs, writable (created here)");
      eq([Buffer.from(withMarketing.data).readUInt16LE(84), Buffer.from(withMarketing.data).readUInt32LE(86)], [2000, 7 * 86_400], "…marketing_bps and marketing_window_seconds close the data (offsets 84 / 86)");
    }
    // create_launch_split_v2 (pre-launch marketing, founder 2026-10-17;
    // docs/pre-launch-marketing-2026-10-17.md §3.3): an APPEND, so v1's pins
    // above stay exactly as deployed. v2 is v1's account list and ten args
    // plus `marketing_mode: u8` — eleven args, 91 bytes — and it is what a
    // Founder-curated launch sends (the Gold leg is the same leg either way).
    const v2 = lpIdl.instructions.find((i) => i.name === "create_launch_split_v2");
    check(!!v2, "sigma_launchpad IDL has create_launch_split_v2 (the pre-launch marketing mode's create, appended)");
    if (v2 && g) {
      eq(v2.accounts.map((a) => a.name), g.accounts.map((a) => a.name), "…its accounts are create_launch_split's seventeen, in order (one CreateLaunchSplit struct)");
      eq(v2.args.map((a) => a.name), [...g.args.map((a) => a.name), "marketing_mode"], "…args are the split's ten, then marketing_mode — eleven");
      eq(programs.CREATE_LAUNCH_SPLIT_V2_DATA_BYTES, 91, "…CREATE_LAUNCH_SPLIT_V2_DATA_BYTES is 91 (v1's 90 + the mode byte)");
      const curated = programs.buildCreateLaunchSplitInstruction({ mint: MINT, creator: CREATOR, mode: 0, whitelistRoot: new Uint8Array(32), delaySeconds: 0, hourUtc: 9, teamWallet: null, teamBps: 0, devBps: 30, holdersBps: 20, marketingBps: 1000, marketingWindowSeconds: 21 * 86_400, marketingMode: "CURATED" });
      const cd = Buffer.from(curated.data);
      check(cd.subarray(0, 8).equals(Buffer.from(v2.discriminator)), "…a Founder-curated build starts with v2's IDL discriminator");
      eq(cd.length, 91, "…and is 91 data bytes");
      eq([cd[45], cd.readUInt16LE(78), cd.readUInt16LE(80), cd.readUInt16LE(82), cd.readUInt16LE(84), cd[90]], [9, 0, 30, 20, 1000, 1], "…with v1's offsets unchanged (hour 45, team/dev/holders 78/80/82, marketing_bps 84) and marketing_mode = 1 at offset 90");
    }
    // ⚠️ THE EXPECTATION IS THE SIX GOLD CODES, NOT "EVERYTHING FROM 6046 UP".
    // An open-ended filter against a closed list makes this gate fail on the
    // next append by ANY other pass — which is what the launch referral's
    // appended 6052/6053 did, reporting a Gold renumbering that had not
    // happened. Comparing the FIRST SIX keeps the property this check is
    // actually about (Gold's codes start at 6046, in this order, with nothing
    // inserted before or among them) and stays silent about later appends,
    // which verify-deployed-idl-parity §B is the gate for.
    const lpErrs = (lpIdl.errors ?? []).filter((e) => e.code >= 6046).map((e) => `${e.code} ${e.name}`);
    const goldErrs = ["6046 GoldHourOutOfRange", "6047 GoldMintNotFresh", "6048 GoldMintExtensions", "6049 GoldMarket", "6050 GoldAccountsMissing", "6051 GoldQuoteMarketUnsupported"];
    eq(
      lpErrs.slice(0, goldErrs.length),
      goldErrs,
      "launchpad Gold errors are APPENDED after 6045 (MarketingMintExtensions)"
    );
  }
  if (dexIdl) {
    eq(
      (dexIdl.errors ?? []).filter((e) => e.code >= 6024).map((e) => `${e.code} ${e.name}`),
      // The fee-split pivot's three (2026-10-11) follow the two Gold ones — the
      // roster stays exact so the NEXT append has to be written here too.
      ["6024 GoldAccountsMissing", "6025 GoldQuotePoolUnsupported", "6026 TeamWalletMissing", "6027 SplitConfigMismatch", "6028 SplitMissing",
        // Review 2026-11-01's five, appended after SplitMissing.
        "6029 QuoteMintHasAuthority", "6030 FeeVaultMissing", "6031 FeeVaultEmpty", "6032 FeeVaultTopUpExceedsProceeds", "6033 PoolTokenAccountTampered",
        // The reserve-derived fee tier (2026-11-15): set_pool_tier's refusal, appended LAST.
        "6034 TierIsReserveDerived"],
      "DEX Gold errors are APPENDED after 6023 (BadReferrerAccount), the split's three after them, then the 2026-11-01 review's five, then TierIsReserveDerived (6034)"
    );
    check(dexIdl.instructions.find((i) => i.name === "swap")!.accounts.length === 19, "swap keeps its 19 named accounts: the gold config and vault ride in remaining accounts, no slot moved");
  }

  /* ── 2. Layouts from the IDL ──────────────────────────────────────── */
  console.log("\n── 2. GoldConfig / HolderState offsets: IDL-computed == DEX pins == client decoders ──");
  const sizeOf = (t: unknown): number => {
    if (t === "pubkey") return 32;
    if (t === "u8" || t === "bool") return 1;
    if (t === "u16") return 2;
    if (t === "u32") return 4;
    if (t === "u64" || t === "i64") return 8;
    if (t === "u128") return 16;
    if (t && typeof t === "object" && "option" in (t as object)) return 1 + sizeOf((t as { option: unknown }).option);
    throw new Error(`unsized type ${JSON.stringify(t)}`);
  };
  const offsetsOf = (idl: Idl, name: string): { offsets: Record<string, number>; len: number } | null => {
    const t = idl.types?.find((x) => x.name === name);
    if (!t?.type.fields) return null;
    let off = 8;
    const offsets: Record<string, number> = {};
    for (const f of t.type.fields) {
      offsets[f.name] = off;
      off += sizeOf(f.type);
    }
    return { offsets, len: off };
  };
  const disc = (name: string) => createHash("sha256").update(`account:${name}`).digest().subarray(0, 8);
  const dexConst = read("programs/sigma-dex/src/constants.rs");
  if (goldIdl) {
    const gc = offsetsOf(goldIdl, "GoldConfig");
    check(!!gc, "GoldConfig is in the IDL's types");
    if (gc) {
      eq(gc.len, encode.GOLD_CONFIG_ACCOUNT_LEN, `GoldConfig is ${gc.len} bytes (client GOLD_CONFIG_ACCOUNT_LEN)`);
      eq(goldIdl.types?.find((x) => x.name === "GoldConfig")?.type.fields?.find((f) => f.name === "quote_mint")?.type, "pubkey", "quote_mint is a fixed-width pubkey (borsh Option would move every later offset)");
      eq(
        Object.keys(gc.offsets),
        ["mint", "creator", "hour_utc", "quote_mint", "acc_per_share", "eligible_supply", "total_reflected", "accounted", "holders", "bump", "vault_bump"],
        "GoldConfig field order is the spec §3 order"
      );
      const o = encode.GOLD_CONFIG_OFFSETS;
      eq([o.mint, o.creator, o.hourUtc, o.quoteMint, o.accPerShare, o.eligibleSupply, o.totalReflected, o.accounted, o.holders, o.bump, o.vaultBump], Object.values(gc.offsets), "client GOLD_CONFIG_OFFSETS == IDL-computed offsets");
      const dexNum = (name: string) => {
        const m = dexConst ? new RegExp(`pub const ${name}: usize\\s*=\\s*([0-9_\\s+]+);`).exec(dexConst) : null;
        if (!m) return null;
        return m[1]!.replace(/_/g, "").split("+").reduce((a, b) => a + Number(b.trim()), 0);
      };
      eq(dexNum("GOLD_CONFIG_LEN"), gc.len, "DEX GOLD_CONFIG_LEN == IDL length");
      eq(dexNum("GOLD_CONFIG_MINT_OFFSET"), gc.offsets.mint, "DEX GOLD_CONFIG_MINT_OFFSET == IDL offset");
      eq(dexNum("GOLD_CONFIG_HOUR_OFFSET"), gc.offsets.hour_utc, "DEX GOLD_CONFIG_HOUR_OFFSET == IDL offset");
      eq(dexNum("GOLD_CONFIG_BUMP_OFFSET"), gc.offsets.bump, "DEX GOLD_CONFIG_BUMP_OFFSET == IDL offset");
      eq(dexNum("GOLD_CONFIG_VAULT_BUMP_OFFSET"), gc.offsets.vault_bump, "DEX GOLD_CONFIG_VAULT_BUMP_OFFSET == IDL offset");
      const dexDisc = grab(dexConst, /pub const GOLD_CONFIG_DISCRIMINATOR: \[u8; 8\] = \[([0-9, ]+)\];/);
      eq(dexDisc ? dexDisc.split(",").map((s) => Number(s.trim())) : null, [...disc("GoldConfig")], "DEX GOLD_CONFIG_DISCRIMINATOR == sha256('account:GoldConfig')[..8]");
      eq([...(goldIdl.accounts?.find((a) => a.name === "GoldConfig")?.discriminator ?? [])], [...disc("GoldConfig")], "…and the IDL agrees");
    }
    const hs = offsetsOf(goldIdl, "HolderState");
    check(!!hs, "HolderState is in the IDL's types");
    if (hs) {
      eq(hs.len, encode.HOLDER_STATE_ACCOUNT_LEN, `HolderState is ${hs.len} bytes`);
      const o = encode.HOLDER_STATE_OFFSETS;
      eq([o.wallet, o.trackedBalance, o.accPaid, o.pending, o.bump], Object.values(hs.offsets), "client HOLDER_STATE_OFFSETS == IDL-computed offsets");
    }
    // A synthetic GoldConfig round-trips through the decoder; a wrong length does not.
    {
      const b = Buffer.alloc(encode.GOLD_CONFIG_ACCOUNT_LEN);
      disc("GoldConfig").copy(b, 0);
      MINT.toBuffer().copy(b, encode.GOLD_CONFIG_OFFSETS.mint);
      CREATOR.toBuffer().copy(b, encode.GOLD_CONFIG_OFFSETS.creator);
      b[encode.GOLD_CONFIG_OFFSETS.hourUtc] = 17;
      b.writeBigUInt64LE(123n, encode.GOLD_CONFIG_OFFSETS.accPerShare);
      b.writeBigUInt64LE(1n, encode.GOLD_CONFIG_OFFSETS.accPerShare + 8); // high half → + 2^64
      b.writeBigUInt64LE(5_000n, encode.GOLD_CONFIG_OFFSETS.eligibleSupply);
      b.writeBigUInt64LE(900n, encode.GOLD_CONFIG_OFFSETS.totalReflected);
      b.writeBigUInt64LE(800n, encode.GOLD_CONFIG_OFFSETS.accounted);
      b.writeUInt32LE(3, encode.GOLD_CONFIG_OFFSETS.holders);
      b[encode.GOLD_CONFIG_OFFSETS.bump] = 254;
      b[encode.GOLD_CONFIG_OFFSETS.vaultBump] = 253;
      const d = encode.decodeGoldConfig(b);
      check(!!d, "a synthetic GoldConfig decodes");
      if (d) {
        check(d.mint.equals(MINT) && d.creator.equals(CREATOR), "…mint and creator");
        eq([d.hourUtc, d.quoteMint, d.accPerShare, d.eligibleSupply, d.totalReflected, d.accounted, d.holders, d.bump, d.vaultBump], [17, null, 123n + (1n << 64n), 5_000n, 900n, 800n, 3, 254, 253], "…every field, u128 included");
      }
      check(encode.decodeGoldConfig(b.subarray(0, 100)) === null, "a short buffer decodes to null, never to garbage");
      const wrong = Buffer.from(b);
      wrong[0] ^= 1;
      check(encode.decodeGoldConfig(wrong) === null, "a wrong discriminator decodes to null");
    }
  }

  /* ── 3. Id parity (text) ──────────────────────────────────────────── */
  console.log("\n── 3. Id parity across sigma-gold, the launchpad, the DEX and Anchor.toml ──");
  const lpConst = read("programs/sigma-launchpad/src/constants.rs");
  const lpLib = read("programs/sigma-launchpad/src/lib.rs");
  const goldConst = read("programs/sigma-gold/src/constants.rs");
  const anchorToml = read("Anchor.toml");
  const lpPin = grab(lpConst, new RegExp(`pub const GOLD_PROGRAM_ID: anchor_lang::prelude::Pubkey\\s*=\\s*anchor_lang::pubkey!\\("(${B58})"\\)`));
  const dexPin = grab(dexConst, new RegExp(`pub const GOLD_PROGRAM_ID: Pubkey\\s*=\\s*pubkey!\\("(${B58})"\\)`));
  const tomlPin = grab(anchorToml, new RegExp(`^sigma_gold = "(${B58})"`, "m"));
  const lpDeclared = grab(lpLib, new RegExp(`declare_id!\\("(${B58})"\\)`));
  const goldLpPin = grab(goldConst, new RegExp(`pub const LAUNCHPAD_PROGRAM_ID: Pubkey\\s*=\\s*pubkey!\\("(${B58})"\\)`));
  eq(lpPin, goldDeclared, "launchpad GOLD_PROGRAM_ID == sigma-gold declare_id");
  eq(dexPin, goldDeclared, "DEX GOLD_PROGRAM_ID == sigma-gold declare_id");
  eq(tomlPin, goldDeclared, "Anchor.toml sigma_gold == sigma-gold declare_id");
  eq(goldLpPin, lpDeclared, "sigma-gold LAUNCHPAD_PROGRAM_ID == launchpad declare_id");
  check(!!lpConst && /same_key\(&GOLD_PROGRAM_ID\.to_bytes\(\), &sigma_gold::ID\.to_bytes\(\)\)/.test(lpConst), "the launchpad pin is const-asserted equal to sigma_gold::ID at compile time");
  check(!!lpConst && /sigma_gold::ID/.test(lpConst) && !!read("programs/sigma-launchpad/Cargo.toml")?.includes('sigma-gold = { path = "../sigma-gold", features = ["cpi"] }'), "the launchpad depends on the sigma-gold crate with the cpi feature");
  check(!!read("programs/sigma-dex/Cargo.toml") && !read("programs/sigma-dex/Cargo.toml")!.includes("sigma-gold"), "the DEX does NOT depend on the sigma-gold crate (pins the id; reads GoldConfig by offset)");
  for (const [name, src] of [["sigma-gold", goldConst], ["sigma-dex", dexConst], ["sigma-launchpad", lpConst]] as const) {
    const seedC = grab(src, /pub const (?:GOLD_)?CONFIG_SEED: &\[u8\] = b"(gold)"/);
    const seedV = grab(src, /pub const (?:GOLD_)?VAULT_SEED: &\[u8\] = b"(gold_vault)"/);
    check(seedC === "gold" && seedV === "gold_vault", `${name} spells the seeds "gold" / "gold_vault"`);
  }
  /* ── 3b. The hour is frozen at the fee handover (D4, 2026-11-16) ──── */
  // docs/fee-split-pivot-2026-10-11.md §6.9.1b. Read from the SOURCE: the IDL
  // pins above say the slot exists and where it points; these say the handler
  // actually refuses on it, and that nothing else can move the hour.
  console.log("\n── 3b. The Golden Hour freezes at the fee handover ──");
  {
    const stripRs = (src: string | null): string => (src ?? "").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
    const cutTests = (src: string): string => {
      const at = src.indexOf("#[cfg(test)]");
      return at < 0 ? src : src.slice(0, at);
    };
    const lib = stripRs(goldLib);
    const consts = stripRs(goldConst);
    const errs = stripRs(read("programs/sigma-gold/src/errors.rs"));
    const mathSrc = cutTests(stripRs(read("programs/sigma-gold/src/math.rs")));
    const lpConsts = stripRs(lpConst);
    const seedOf = (src: string, name: string): string | null => new RegExp(`pub const ${name}: &\\[u8\\] = b"([^"]*)";`).exec(src)?.[1] ?? null;
    const goldSeed = seedOf(consts, "LAUNCHPAD_HANDOFF_SEED");
    const lpSeed = seedOf(lpConsts, "HANDOFF_SEED");
    check(
      goldSeed !== null && goldSeed === lpSeed && goldSeed === "creator_handoff",
      "sigma-gold LAUNCHPAD_HANDOFF_SEED == the launchpad's HANDOFF_SEED (b\"creator_handoff\") — a drifted mirror derives an address nothing ever creates, and the freeze would silently never fire",
      `gold says ${JSON.stringify(goldSeed)}, the launchpad says ${JSON.stringify(lpSeed)}`
    );
    check(seedOf('pub const LAUNCHPAD_HANDOFF_SEED: &[u8] = b"creator_handof";', "LAUNCHPAD_HANDOFF_SEED") === "creator_handof", "…and the reader still parses a drifted seed rather than silently reading null");
    const structAt = lib.indexOf("pub struct SetGoldHour<'info>");
    const structBody = structAt < 0 ? "" : lib.slice(structAt, lib.indexOf("\n}\n", structAt));
    check(
      /pub config: Account<'info, GoldConfig>,\s*pub creator: Signer<'info>,\s*#\[account\(\s*seeds = \[LAUNCHPAD_HANDOFF_SEED, config\.mint\.as_ref\(\)\],\s*bump,\s*seeds::program = LAUNCHPAD_PROGRAM_ID,\s*\)\]\s*pub creator_handoff: UncheckedAccount<'info>,\s*$/.test(structBody),
      "SetGoldHour ends config · creator · creator_handoff, the last one an UncheckedAccount pinned by seeds [LAUNCHPAD_HANDOFF_SEED, config.mint] with seeds::program = LAUNCHPAD_PROGRAM_ID — a named, required account (not Option, not a remaining account)"
    );
    check(!/Option<[^>]*>\s*,?\s*$/.test(structBody) && !/creator_handoff: Option</.test(lib), "…and it is not an Option");
    const fnAt = lib.indexOf("pub fn set_gold_hour(");
    const fnBody = fnAt < 0 ? "" : lib.slice(fnAt, lib.indexOf("\n    }\n", fnAt));
    const refuseAt = fnBody.search(/require!\(\s*!math::is_handed_over\(handoff\.owner, &LAUNCHPAD_PROGRAM_ID, handoff\.data_is_empty\(\)\),\s*GoldError::HourFrozenAtHandover\s*\);/);
    const writeAt = fnBody.indexOf("c.hour_utc = hour_utc;");
    check(
      /let handoff = &ctx\.accounts\.creator_handoff;/.test(fnBody) && refuseAt >= 0 && writeAt > refuseAt && !/remaining_accounts/.test(fnBody),
      "set_gold_hour refuses HourFrozenAtHandover when creator_handoff is the launchpad's record — BEFORE the one line that writes the hour — and reads no remaining account"
    );
    check(
      /pub fn is_handed_over\(handoff_owner: &Pubkey, launchpad: &Pubkey, handoff_data_is_empty: bool\) -> bool \{\s*handoff_owner == launchpad && !handoff_data_is_empty\s*\}/.test(mathSrc),
      "math::is_handed_over is exactly `owner == launchpad && !data_is_empty` — launchpad-OWNED and holding DATA, so lamports sent to the address (system-owned, dataless) freeze nothing"
    );
    // Every write of hour_utc in the crate, comments and tests stripped.
    const goldFiles = ["lib", "state", "constants", "errors", "events", "math", "paperhands"];
    const writes = goldFiles.flatMap((f) => {
      const src = cutTests(stripRs(read(`programs/sigma-gold/src/${f}.rs`)));
      return [...src.matchAll(/\bhour_utc\s*(?:[-+*/%&|^]|<<|>>)?=(?!=)/g)].map(() => f);
    });
    const libNoTests = cutTests(lib);
    const initAt = libNoTests.indexOf("pub fn initialize(");
    const setAt = libNoTests.indexOf("pub fn set_gold_hour(");
    const enrollAt = libNoTests.indexOf("pub fn enroll(");
    const writeIdx = [...libNoTests.matchAll(/\bhour_utc\s*=(?!=)/g)].map((m) => m.index ?? -1);
    check(
      writes.length === 2 && writes.every((f) => f === "lib") && writeIdx.length === 2 && initAt >= 0 && setAt > initAt && enrollAt > setAt &&
        writeIdx[0]! > initAt && writeIdx[0]! < setAt && writeIdx[1]! > setAt && writeIdx[1]! < enrollAt &&
        !/&mut\s+[\w.()*]*\bhour_utc\b/.test(goldFiles.map((f) => cutTests(stripRs(read(`programs/sigma-gold/src/${f}.rs`)))).join("\n")),
      "hour_utc is written in exactly two places in the whole crate — `initialize` (once, at creation) and `set_gold_hour` (the guarded setter) — and never borrowed mutably: no third writer can move a frozen hour",
      `writes by file: ${JSON.stringify(writes)}`
    );
    const variants = [...errs.matchAll(/^\s*([A-Z][A-Za-z]+),\s*$/gm)].map((m) => m[1]);
    check(variants.length === 11 && variants[variants.length - 1] === "HourFrozenAtHandover" && variants.indexOf("HourFrozenAtHandover") === 10, "GoldError has eleven variants and HourFrozenAtHandover is the LAST (appended — codes are wire)", `variants: ${variants.join(", ")}`);
    const txErr = read("src/lib/solana/describeTxError.ts") ?? "";
    check(/6010: \[\s*"HourFrozenAtHandover",/.test(txErr), "describeTxError maps Gold 6010 HourFrozenAtHandover to a sentence");
    const dash = read("src/components/dashboard/DashboardPanels.tsx") ?? "";
    check(
      /const programError = parseProgramErrorFromLogs\(logs\);\s*if \(programError\?\.name === "HourFrozenAtHandover"\) setSawFrozen\(true\);/.test(dash) &&
        /text: programError\s*\? describeTxError\(\{ code: "SEND_FAILED", message: \(e as Error\)\.message, programError \}\)/.test(dash) &&
        /const handedOver = handedOverRead \|\| sawFrozen;/.test(dash),
      "the Gold panel's save DELIVERS that sentence: a refused set_gold_hour is parsed from the logs and shown through describeTxError (never `custom program error: 0x177a`), and the chain's own refusal locks the panel even while the cached handover read still says no"
    );
    check(
      /const hourLocked = solana && handedOver;/.test(dash) && /\{hourLocked \? \(\s*<span[^>]*>\s*The hour was locked when the creator fees were handed over, and it can no longer be moved\.\s*<\/span>\s*\) : \(\s*<button/.test(dash) && /disabled=\{hourLocked\}/.test(dash) && /if \(!snap \|\| !signer \|\| hourLocked\) return;/.test(dash),
      "the dashboard's Gold panel offers no save on a handed-over coin: the picker is disabled, \"Save window\" is replaced by one sentence, and save() returns before building a transaction the chain would refuse"
    );
    // NO HOUR (2026-11-16). The Gold config's hour is 255 on a coin with no
    // creator's hour. The panel printed it as a time ("255:00–16:00 UTC"),
    // counted down to it, drew its window and promised a waiver the chain
    // never gives. Pinned: the chain's 255 never becomes the pick, the stat
    // and the copy branch on `chainNoHour`, a handed-over no-hour coin hides
    // the picker and says nothing can be added, and the rewards block prints
    // no hour chip and no waiver without `hasHour`.
    check(
      /if \(s && s\.config\.hourUtc <= 23\) setHour\(s\.config\.hourUtc\);/.test(dash) &&
        /const chainHasHour = chainHour !== null && chainHour <= 23;/.test(dash) &&
        /const chainNoHour = solana && !!snap && !chainHasHour;/.test(dash) &&
        /const noHourForGood = chainNoHour && hourLocked;/.test(dash) &&
        /\{chainNoHour \? \(\s*<MiniStat label="Hour on chain" value="No hour" \/>/.test(dash) &&
        /\{handedOver && chainNoHour \? \(/.test(dash) && /\) : chainNoHour \? \(/.test(dash) &&
        /This coin has no creator&apos;s hour, and none can be added now that the creator fees are handed over\./.test(dash) &&
        /\{noHourForGood \? null : \(/.test(dash) &&
        (dash.match(/noHourForGood && "hidden"/g) ?? []).length === 2 &&
        /chainHour !== null && chainHasHour && mirroredHour !== chainHour/.test(dash),
      "a coin with NO hour (255 on chain) is never given one by the Gold panel: 255 is never the pick, the stat reads \"No hour\", the copy has its own two arms (handed over / not), a handed-over no-hour coin hides the picker, the window and the strip and says none can be added, and Sync to Sigma never offers to mirror 255"
    );
    const rewardsFile = read("src/components/gold/GoldRewardsBlock.tsx") ?? "";
    // The Solana block is everything before the Robinhood twin; the twin is
    // pinned on its own just below (it gained its own `hasHour` arms in the
    // 2026-11-17 e2e fixes, so a whole-file count of three would read a
    // correctly gated twin as a missing Solana arm).
    const twinAt = rewardsFile.indexOf("function RobinhoodGoldRewards(");
    const rewards = twinAt < 0 ? rewardsFile : rewardsFile.slice(0, twinAt);
    const twin = twinAt < 0 ? "" : rewardsFile.slice(twinAt);
    check(
      /const hasHour = Number\.isInteger\(config\.hourUtc\) && config\.hourUtc >= 0 && config\.hourUtc <= MAX_HOUR_UTC;/.test(rewards) &&
        /\{handedOver && !hasHour \? \(/.test(rewards) && /\) : !hasHour \? \(\s*<span[^>]*>\s*No creator&apos;s hour\s*<\/span>/.test(rewards) &&
        (rewards.match(/\{hasHour \? \(/g) ?? []).length === 3 &&
        /handedOverNoHourInfo\(totalLabel\)/.test(rewards) && !/HANDED_OVER_NO_HOUR_INFO/.test(rewards) &&
        (rewardsFile.match(/setInterval\(\(\) => setNowSecs\(Math\.floor\(Date\.now\(\) \/ 1000\)\), CLOCK_TICK_MS\)/g) ?? []).length === 2 &&
        /const CLOCK_TICK_MS = 15_000;/.test(rewardsFile),
      "the rewards block does the same: no hour chip, no countdown and no waiver sentence without `hasHour` (handed over or not), its handed-over no-hour sentence is priced at the tier's total (never the bonding constant), and both of its clocks tick every 15 s like useHandover"
    );
    check(
      twinAt >= 0 &&
        /const hasHour = hasGoldHour\(gold\.hourUtc\);/.test(twin) &&
        /const untilLabel = hasHour \? untilLabelFor\(secondsUntilGoldHour\(nowSecs, gold\.hourUtc\)\) : "";/.test(twin) &&
        /\) : hasHour \? \(\s*<span/.test(twin) && /\) : \(\s*<span[^>]*>\s*No creator&apos;s hour\s*<\/span>/.test(twin) &&
        (twin.match(/\{hasHour \? \(/g) ?? []).length === 1 &&
        /export function hasGoldHour\(hourUtc: number\): boolean \{\s*return Number\.isInteger\(hourUtc\) && hourUtc >= 0 && hourUtc <= MAX_HOUR_UTC;\s*\}/.test(read("src/lib/gold/encode.ts") ?? ""),
      "…and its Robinhood twin likewise: the hour chip, the countdown and the waiver sentence are gated on `hasHour` (hasGoldHour, the same 0..23 test), and a no-hour coin reads \"No creator's hour\""
    );
    const encSrc = read("src/lib/gold/encode.ts") ?? "";
    check(/keys: \[mut\(goldConfigPda\(a\.mint\)\), signerRo\(a\.creator\), ro\(deriveCreatorHandoff\(a\.mint\)\[0\]\)\],/.test(encSrc), "buildSetGoldHourInstruction derives the third account with the launchpad's own deriveCreatorHandoff (programs.ts) — one spelling of the seed on the client");
  }

  const envExample = read(".env.example");
  const envHasGold = !!envExample && /NEXT_PUBLIC_SIGMA_GOLD_PROGRAM_ID=/.test(envExample);
  console.log(
    envHasGold
      ? `  OK    .env.example names NEXT_PUBLIC_SIGMA_GOLD_PROGRAM_ID`
      : `  ····  .env.example does not yet carry NEXT_PUBLIC_SIGMA_GOLD_PROGRAM_ID / _MAINNET — the client reads them (src/lib/gold/pda.ts); add the two lines beside the paper-hands block (not failed: the file is outside this gate's owner's set)`
  );

  /* ── 4. Hour math ─────────────────────────────────────────────────── */
  console.log("\n── 4. The hour window: TS mirror and both Rust copies agree ──");
  const goldMath = read("programs/sigma-gold/src/math.rs");
  const dexLib = read("programs/sigma-dex/src/lib.rs");
  const rustBody = (src: string | null) => {
    const m = src ? /fn is_gold_hour\(now: i64, hour_utc: u8\) -> bool \{([\s\S]*?)\n\}/.exec(src) : null;
    return m ? m[1]!.replace(/\/\/[^\n]*/g, "").replace(/MAX_HOUR_UTC/g, "23").replace(/\s+/g, " ").trim() : null;
  };
  const goldBody = rustBody(goldMath);
  const dexBody = rustBody(dexLib);
  check(!!goldBody && !!dexBody, "both is_gold_hour bodies are readable");
  check(!!goldBody && goldBody.includes("rem_euclid(SECONDS_PER_DAY) / SECONDS_PER_HOUR") || (!!goldBody && goldBody.includes("rem_euclid(SECONDS_PER_DAY); (secs_today / SECONDS_PER_HOUR)")), "sigma-gold: rem_euclid(day) / hour == hour_utc");
  check(!!dexBody && dexBody.includes("rem_euclid(SECONDS_PER_DAY) / SECONDS_PER_HOUR"), "sigma-dex: the same expression");
  const T0 = 1_700_000_000;
  const DAY = T0 - (T0 % 86_400);
  const nine = DAY + 9 * 3_600;
  const vectors: [number, number, boolean][] = [
    [nine, 9, true],
    [nine + 3_599, 9, true],
    [nine + 3_600, 9, false],
    [nine - 1, 9, false],
    [nine + 3_600, 10, true],
    [DAY + 23 * 3_600 + 3_599, 23, true],
    [DAY + 24 * 3_600, 23, false],
    [DAY + 24 * 3_600, 0, true],
    [DAY - 1, 23, true],
    [DAY, 0, true],
    [T0, 24, false],
    [-1, 23, true],
  ];
  for (const [now, h, want] of vectors) eq(encode.isGoldHour(now, h), want, `isGoldHour(${now}, ${h}) = ${want}`);
  eq(encode.secondsUntilGoldHour(nine - 1, 9), 1, "secondsUntilGoldHour: one second before the hour");
  eq(encode.secondsUntilGoldHour(nine, 9), 0, "…inside it: 0");
  eq(encode.secondsUntilGoldHour(nine + 3_600, 9), 23 * 3_600, "…just after it: 23 hours");
  const rustI64 = (src: string | null, name: string) => {
    const m = src ? new RegExp(`pub const ${name}: (?:i64|u8|u128)\\s*=\\s*([0-9_]+);`).exec(src) : null;
    return m ? Number(m[1]!.replace(/_/g, "")) : null;
  };
  eq(rustI64(goldConst, "SECONDS_PER_DAY"), encode.SECONDS_PER_DAY, "sigma-gold SECONDS_PER_DAY == encode.ts");
  eq(rustI64(dexConst, "SECONDS_PER_DAY"), encode.SECONDS_PER_DAY, "sigma-dex SECONDS_PER_DAY == encode.ts");
  eq(rustI64(goldConst, "SECONDS_PER_HOUR"), encode.SECONDS_PER_HOUR, "sigma-gold SECONDS_PER_HOUR == encode.ts");
  eq(rustI64(dexConst, "SECONDS_PER_HOUR"), encode.SECONDS_PER_HOUR, "sigma-dex SECONDS_PER_HOUR == encode.ts");
  eq(rustI64(goldConst, "MAX_HOUR_UTC"), encode.MAX_HOUR_UTC, "sigma-gold MAX_HOUR_UTC == encode.ts");
  check(!!goldConst && /pub const ACC_PRECISION: u128 = 1u128 << 64;/.test(goldConst) && encode.ACC_PRECISION === 1n << 64n, "ACC_PRECISION is 2^64 in both");

  /* ── 5. Copy and the validation list ──────────────────────────────── */
  console.log("\n── 5. Copy, premises, the validation list ──");
  for (const f of ["lib", "state", "constants", "errors", "events", "math"]) {
    const src = read(`programs/sigma-gold/src/${f}.rs`);
    check(!!src && !/cashback/i.test(src), `programs/sigma-gold/src/${f}.rs never says "cashback" (verify-fee-invariants §4c premise)`);
  }
  const surfaces = [
    "src/components/gold/GoldRewardsBlock.tsx",
    "src/components/dashboard/DashboardPanels.tsx",
    "src/lib/gold/encode.ts",
    "src/lib/gold/read.ts",
    "src/app/api/launchpad/[mint]/gold-hour/route.ts",
  ];
  for (const s of surfaces) {
    const src = read(s);
    check(!!src, `${s} exists`);
    if (src) {
      check(!/airdrop/i.test(src), `${s} never says "airdrop"`);
      check(!/on top/i.test(src), `${s} never says "on top"`);
    }
  }
  check(!!goldLib && /#\[interface\(spl_transfer_hook_interface::execute\)\]/.test(goldLib), "execute carries the SPL transfer-hook interface discriminator");
  {
    // The vault's ExtraAccountMeta must be writable (its 3rd arg).
    const m = goldLib ? /VAULT_SEED\.to_vec\(\) \}, Seed::AccountKey \{ index: 1 \}\],\s*false,\s*(true|false),/.exec(goldLib) : null;
    eq(m?.[1] ?? null, "true", "the validation list declares the vault WRITABLE — the launchpad and DEX credit it in the same transaction");
    const holders = goldLib ? [...goldLib.matchAll(/Seed::AccountData \{ account_index: (\d), data_index: 32, length: 32 \}/g)].map((x) => Number(x[1])) : [];
    eq(holders, [0, 2, 0], "the two holder rows are seeded on the SOURCE (0) and DESTINATION (2) owners' bytes 32..64 — and the paper-hands row on the SOURCE owner again (its outflows are what the rule measures)");
  }
  check(
    !!goldLib && /if src_owner == dst_owner \{/.test(goldLib),
    "a wallet moving between its own accounts loads its one row once: ATA → side account releases, side account → ATA tracks, anything else only checkpoints (audit #6)"
  );
  check(!!goldLib && !/init_if_needed[\s\S]{0,400}pub struct Execute/.test(goldLib.slice(goldLib.indexOf("pub struct Execute"))), "the hook creates no account (Execute has no init)");
  check(!!lpLib && /fn find_gold_route/.test(lpLib) && /fn mint_hooked_by/.test(lpLib), "launchpad: find_gold_route + mint_hooked_by exist");
  check(!!dexLib && /fn find_gold_route/.test(dexLib) && /fn mint_hooked_by_gold/.test(dexLib), "DEX: find_gold_route + mint_hooked_by_gold exist");
  check(!!dexLib && /program == Some\(PAPERHANDS_PROGRAM_ID\) \|\| program == Some\(GOLD_PROGRAM_ID\)/.test(dexLib), "DEX guard admits paper-hands OR gold, authority None");
  for (const err of ["SplitHoldersOnQuoteMarket", "SplitMissing"]) {
    const buyV2 = lpLib ? lpLib.slice(lpLib.indexOf("pub fn buy_v2"), lpLib.indexOf("pub fn sell_v2")) : "";
    const sellV2 = lpLib ? lpLib.slice(lpLib.indexOf("pub fn sell_v2"), lpLib.indexOf("pub fn ", lpLib.indexOf("pub fn sell_v2") + 10)) : "";
    check(buyV2.includes(err) && sellV2.includes(err), `buy_v2 and sell_v2 refuse with ${err} (${err === "SplitMissing" ? "a hooked mint traded without its split — never routed around" : "a holders share on a quote market"})`);
  }
  {
    // create_launch is byte-identical: its handler and struct are untouched by the Gold pass.
    const cl = lpLib ? lpLib.slice(lpLib.indexOf("pub fn create_launch("), lpLib.indexOf("pub fn create_launch_marketing(")) : "";
    check(cl.length > 0 && !/gold/i.test(cl), "create_launch's handler mentions nothing Gold");
    const st = lpLib ? lpLib.slice(lpLib.indexOf("pub struct CreateLaunch<"), lpLib.indexOf("pub struct CreateLaunchMarketing<")) : "";
    check(st.length > 0 && !/gold/i.test(st), "CreateLaunch's accounts mention nothing Gold");
  }
  // ⚠️ THIS PINS THE TAIL OF THE ARRAY, SO APPENDING A PROGRAM MOVES IT. The
  // Bagwork port appended `sigma_bagwork` after `sigma_gold`, which closed the
  // paren this literal was matching and failed a gate that had nothing wrong
  // with it. Whoever appends the next program updates this line in the same
  // commit — the literal is deliberate (it pins the ORDER, not just
  // membership), not an accident to be loosened into a regex.
  // 2026-10-18: sigma_nft_royalty appended after sigma_bagwork (the founder's
  // reserved royalty steps), so the pinned tail moves with it, as above says.
  // 2026-11-06: sigma_zerocap appended after sigma_nft_royalty (Zero Capital's
  // grant program, docs/zero-capital-launch-2026-11-06.md) — the tail moves
  // once more, same rule.
  // 2026-11-14: sigma_nft_auction appended after sigma_zerocap (escrowed
  // mpl-core auctions, docs/auction-settlement-scope-2026-11-14.md) — same rule.
  // 2026-11-15: sigma_fee_sharing appended after sigma_nft_auction (the fee
  // sharing program, tests/fee-sharing.ts) — same rule.
  check(!!read("scripts/test-localnet.sh")?.includes("sigma_paperhands sigma_gold sigma_bagwork sigma_nft_royalty sigma_zerocap sigma_nft_auction sigma_fee_sharing)"), "scripts/test-localnet.sh PROGRAM_NAMES includes sigma_gold");
  check(!!read("scripts/verify-caller-accounts.ts")?.includes('"sigma_gold"'), "scripts/verify-caller-accounts.ts IDL_NAMES includes sigma_gold");
  // package.json is outside this gate's owner's set: reported, not failed,
  // with the exact line the orchestrator adds.
  console.log(
    read("package.json")?.includes("-p sigma-gold")
      ? "  OK    package.json verify:rust-units covers sigma-gold"
      : "  ····  package.json verify:rust-units does not yet name sigma-gold — add `-p sigma-gold` to verify:rust-units and `\"verify:gold\": \"tsx scripts/verify-gold.ts\"` to verify:all"
  );

  /* ── 6. The accumulator mirror ────────────────────────────────────── */
  console.log("\n── 6. claimableLamports — the math.rs vectors through the TS mirror ──");
  const cfg = (eligible: bigint, acc = 0n, accounted = 0n): import("../src/lib/gold/encode").GoldConfigAccount => ({
    mint: MINT,
    creator: CREATOR,
    hourUtc: 9,
    quoteMint: null,
    accPerShare: acc,
    eligibleSupply: eligible,
    totalReflected: accounted,
    accounted,
    holders: 2,
    bump: 255,
    vaultBump: 254,
  });
  const holder = (tracked: bigint, accPaid = 0n, pending = 0n) => ({ wallet: WALLET, trackedBalance: tracked, accPaid, pending, bump: 255 });
  const FLOOR = 890_880n;
  {
    const c = cfg(2n << 20n);
    eq(encode.claimableLamports(c, holder(1n << 20n), FLOOR + 1_000n, FLOOR), 500n, "two equal (power-of-two) holders, 1,000 unsynced in the vault: 500 each");
    eq(encode.unsyncedIncome(c, FLOOR + 1_000n, FLOOR), 1_000n, "unsyncedIncome: vault − floor − accounted");
    eq(encode.totalReflectedIncludingUnsynced(c, FLOOR + 1_000n, FLOOR), 1_000n, "totalReflected includes what the next sync folds");
    eq(encode.reflectedToHolders(c, FLOOR + 1_000n, FLOOR), 1_000n, "somebody eligible: the unsynced 1,000 is theirs on the next touch, so it counts as reflected");
    eq(encode.waitingIncome(c, FLOOR + 1_000n, FLOOR), 0n, "…and nothing is waiting");
    eq(encode.claimableLamports(cfg(0n), holder(0n), FLOOR + 1_000n, FLOOR), 0n, "nobody eligible: the income waits, nobody is quoted it");
    eq(encode.reflectedToHolders(cfg(0n), FLOOR + 1_000n, FLOOR), 0n, "nobody eligible: nothing has been reflected to anyone — the UI must not say it has");
    eq(encode.waitingIncome(cfg(0n), FLOOR + 1_000n, FLOOR), 1_000n, "nobody eligible: the whole unsynced 1,000 is waiting for the first enrolled wallet with a balance");
    eq(encode.reflectedToHolders(cfg(0n), FLOOR + 1_000n, FLOOR) + encode.waitingIncome(cfg(0n), FLOOR + 1_000n, FLOOR), encode.totalReflectedIncludingUnsynced(cfg(0n), FLOOR + 1_000n, FLOOR), "reflected + waiting == the vault's whole history");
    const synced = cfg(2n << 20n, (1_000n << 64n) / (2n << 20n), 1_000n);
    eq(encode.claimableLamports(synced, holder(1n << 20n), FLOOR + 1_000n, FLOOR), 500n, "already synced: the same 500 from the index alone");
    eq(encode.claimableLamports(synced, holder(1n << 20n, synced.accPerShare, 7n), FLOOR + 1_000n, FLOOR), 7n, "a holder at the current index is owed only its pending");
    eq(encode.claimableLamports(cfg(2_000_000n), holder(1_000_000n), FLOOR + 1_000n, FLOOR), 499n, "the one-lamport floor: 1,000 over 2,000,000 non-power-of-two units quotes 499, exactly as the program pays");
  }

  /* ── 7. The trade paths serve a Gold mint ─────────────────────────── */
  // The hook accounts are useless if no trade path appends them. Each path is
  // pinned to the OWNERS it must name — the hook keys its rows on the source
  // and destination token accounts' owners (bytes 32..64), and a wrong owner
  // derives a row nobody holds: the transfer passes, the holder is simply
  // never tracked and earns nothing. Text-level, like §3–§5: the owners are
  // a spelling, and a build is not needed to read one.
  console.log("\n── 7. Every app trade path appends the Gold list, with the right owners ──");
  const sigma = read("src/lib/solana/useSigma.ts");
  const dex = read("src/lib/solana/useSigmaDex.ts");
  const between = (src: string | null, from: string, to: string): string => {
    if (!src) return "";
    const a = src.indexOf(from);
    const b = a < 0 ? -1 : src.indexOf(to, a + from.length);
    return a < 0 || b < 0 ? "" : src.slice(a, b);
  };
  const rkh = between(sigma, "export function requireKnownHook(", "\n}");
  check(rkh.includes("!info.hooked && !isGoldHookProgram(info.hookProgram)"), "requireKnownHook admits the gold hook (and still refuses every other foreign hook)");
  const GOLD_BRANCH = "} else if (isGoldHookProgram(mintInfo.hookProgram)) {";
  const tradePaths: [string, string | null, string, string, string[]][] = [
    ["useSigma.buy", sigma, "const buy = useCallback(", "const sell = useCallback(", ["appendGoldHookAccounts(ix, mint, deriveSigmaVaultAuthority(mint)[0], user)"]],
    ["useSigma.sell", sigma, "const sell = useCallback(", "const claimPresale = useCallback(", ["appendGoldHookAccounts(ix, mint, user, deriveSigmaVaultAuthority(mint)[0])"]],
    ["useSigma.claimPresale", sigma, "const claimPresale = useCallback(", "const readBigRed = useCallback(", ["appendGoldHookAccounts(ix, mint, deriveSigmaVaultAuthority(mint)[0], user)"]],
    ["useSigmaDex.swap", dex, "const swap = useCallback(", "const addLiquidity = useCallback(", ["appendGoldHookAccounts(swapIx, mint, poolPda, userPk)", "appendGoldHookAccounts(swapIx, mint, userPk, poolPda)"]],
    ["useSigmaDex.addLiquidity", dex, "const addLiquidity = useCallback(", "const removeLiquidity = useCallback(", ["appendGoldHookAccounts(addIx, mint, userPk, poolPda)"]],
    ["useSigmaDex.removeLiquidity", dex, "const removeLiquidity = useCallback(", "const fetchLpBalance = useCallback(", ["appendGoldHookAccounts(removeIx, mint, poolPda, userPk)"]],
  ];
  for (const [label, src, from, to, calls] of tradePaths) {
    const body = between(src, from, to);
    check(body.length > 0, `${label}: the callback sits where the gate expects it`);
    for (const call of calls) check(body.includes(call), `${label}: ${call}`);
    // The Gold branch is the ELSE of the paper-hands branch, so the tax
    // prepay inside the latter can never run against a Gold mint.
    check(
      body.split("if (mintInfo.hooked) {").length === 2 && body.split(GOLD_BRANCH).length === 2,
      `${label}: one paper-hands branch and one Gold branch, as if / else if`
    );
  }
  check(!!dex && dex.includes('from "@/lib/gold/hookAccounts"'), "useSigmaDex imports the Gold hook module");

  /* ── 8. The trade paths read the split and append it, with the Gold pair ── */
  // The split (pivot §6.3) rides REMAINING accounts like the referral did, so
  // verify-client-ordinals §2 cannot see a hook that stopped reading it, and
  // the program REFUSES a hooked mint traded without it (SplitMissing) rather
  // than routing around — a path that dropped the read would fail every trade
  // on every split market, loudly, but only on chain. Text-level, like §7,
  // with §7's `between`: each path reads the record and hands it to the
  // builder; launchSplitKeys is the one helper that turns it into accounts —
  // the record, the team destination (when the team has a share), and the
  // Gold config + vault (the venue credits the holders' leg in the same tx).
  console.log("\n── 8. Every app trade path reads the split and appends launchSplitKeys ──");
  const splitPaths: [string, string | null, string, string, string[]][] = [
    ["useSigma.buy", sigma, "const buy = useCallback(", "const sell = useCallback(",
      ["readLaunchReferral(connection, mint),", "readLaunchSplit(connection, mint),", "referralWallet,", "split,"]],
    ["useSigma.sell", sigma, "const sell = useCallback(", "const claimPresale = useCallback(",
      ["readLaunchReferral(connection, mint),", "readLaunchSplit(connection, mint),", "referralWallet,", "split,"]],
    ["useSigmaDex.swap", dex, "const swap = useCallback(", "const addLiquidity = useCallback(",
      ["readLaunchReferral(connection, mint),", "readLaunchSplit(connection, mint),",
        // Review 2026-11-01: the team / partner leg is paid into the recipient's
        // ["fee_vault", wallet] PDA under the DEX id, and the creator leg into
        // the creator's — the wallets themselves are refused (FeeVaultMissing).
        "? (split.teamBps > 0 ? dexVault(split.teamWallet) : null)",
        "? (team ? dexVault(team) : null)",
        "if (creator) extra.push(feeVaultMeta(creator, DEX_PROGRAM_ID));",
        "const extra = split ? launchSplitKeys(mint, split, undefined, DEX_PROGRAM_ID) : launchReferralKeys(mint, team, undefined, DEX_PROGRAM_ID);"]],
  ];
  for (const [label, src, from, to, calls] of splitPaths) {
    const body = between(src, from, to);
    check(body.length > 0, `${label}: the callback sits where the gate expects it`);
    for (const call of calls) check(body.includes(call), `${label}: ${call}`);
  }
  const programsTs = read("src/lib/solana/programs.ts");
  check(!!programsTs && programsTs.split("...(args.split ? launchSplitKeys(args.mint, args.split) : [])").length === 3,
    "programs.ts: buildBuyInstruction and buildSellInstruction append launchSplitKeys(mint, split) exactly when a split was read — the legacy plain-mint referral fold is the only path without one");
  const lsk = between(programsTs, "export function launchSplitKeys(", "\n}");
  check(lsk.includes("const keys: AccountMeta[] = [META(deriveLaunchSplit(mint)[0], false)];"),
    'launchSplitKeys: the ["split", mint] record first, read-only, unsigned');
  check(lsk.includes("if (split.teamBps > 0) {") && lsk.includes("keys.push(META(destination, true));"),
    "…the team destination (its fee vault, or its quote ATA on a pair market), WRITABLE, only when the team has a share — FeeVaultMissing is the program's answer to its absence");
  check(lsk.includes(": deriveFeeVault(split.teamWallet, feeVaultProgramId)[0];"),
    '…on a SOL market that destination is ["fee_vault", team] under the VENUE\'s id (launchpad for buy/sell, DEX for a swap) — review 2026-11-01');
  check(!!programsTs && programsTs.split("      feeVaultMeta(args.creator),\n").length === 3,
    "programs.ts: buildBuyInstruction and buildSellInstruction append the creator's [\"fee_vault\", creator] PDA, writable — review 2026-11-01");
  check(lsk.includes("if (isGoldProgramConfigured()) {") && lsk.includes("keys.push(META(goldConfigPda(mint), true), META(goldVaultPda(mint), true));"),
    "…then the Gold config and vault, both WRITABLE (the venue credits the holders' leg and the hook syncs in the same tx)");
  check(!!programsTs && programsTs.includes("META(deriveLaunchSplit(args.mint)[0], false)]"),
    "programs.ts: configure_big_red appends the mint and the split record — its only sight of the dev share (BigRedNothingToRedirect when it is 0)");

  console.log(failures === 0 ? "\nverify-gold: all checks passed.\n" : `\nverify-gold: ${failures} check(s) FAILED.\n`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

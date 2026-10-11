#!/usr/bin/env node
// verify-gold.ts — the Gold contract's client, pins and copy, asserted
// mechanically (docs/TOKEN_CONTRACTS_SPEC.md §3). Pure: no network, no
// database, no validator. Needs the built IDLs (`anchor build`) for §1–§2;
// §3–§6 read source text and run without one.
//
// ── WHAT IT PROVES ──
//   1. Ordinals: every Gold client builder (enroll / claim / set_gold_hour /
//      sync in src/lib/gold/encode.ts, create_launch_gold in launch.ts) emits
//      exactly the IDL's account list — count, position, signer and writable
//      flags, and the derivable PDAs at the right slots — and its data starts
//      with the IDL's discriminator. Anchor matches positionally; a slot out of
//      place binds the next pubkey onto the wrong constraint.
//   2. Layouts: GoldConfig (152) and HolderState (73) — the offsets the DEX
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
  const launch = await import("../src/lib/gold/launch");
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
      ["claim", "enroll", "execute", "initialize", "set_gold_hour", "sync"],
      "six instructions: initialize (CPI-only), set_gold_hour, enroll, execute (the hook), claim, sync"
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
    compare("set_gold_hour", encode.buildSetGoldHourInstruction({ mint: MINT, creator: CREATOR, hourUtc: 9 }), ixByName("set_gold_hour"), {
      config: pda.goldConfigPda(MINT),
      creator: CREATOR,
    });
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
    eq(metas.length, 6, "goldHookAccountMetas: four extras + the hook program + the validation account");
    check(metas[0]!.pubkey.equals(pda.goldConfigPda(MINT)) && metas[0]!.isWritable, "…[0] config, writable (the hook syncs into it)");
    check(metas[1]!.pubkey.equals(pda.goldVaultPda(MINT)) && metas[1]!.isWritable, "…[1] vault, WRITABLE (the venue credits it in the same tx)");
    check(metas[2]!.pubkey.equals(pda.holderStatePda(MINT, srcOwner)) && metas[2]!.isWritable, "…[2] the source owner's row, writable");
    check(metas[3]!.pubkey.equals(pda.holderStatePda(MINT, dstOwner)) && metas[3]!.isWritable, "…[3] the destination owner's row, writable");
    check(metas[4]!.pubkey.equals(pda.goldProgramId()) && !metas[4]!.isWritable, "…[4] the hook program");
    check(metas[5]!.pubkey.equals(pda.extraAccountMetasPda(MINT)) && !metas[5]!.isWritable, "…[5] the validation account");
    {
      // appendGoldHookAccounts merges an already-present key instead of duplicating it.
      const ix = encode.buildSyncInstruction({ mint: MINT }); // names config (writable) and vault (readonly)
      const before = ix.keys.length;
      hook.appendGoldHookAccounts(ix, MINT, srcOwner, dstOwner);
      eq(ix.keys.length, before + 4, "appendGoldHookAccounts: keys already named are merged, not duplicated");
      check(ix.keys[1]!.isWritable, "…and a merged key gains the writable flag the hook needs (vault)");
    }
    // Errors — the names the suite and describeTxError key on.
    eq(
      (goldIdl.errors ?? []).map((e) => `${e.code} ${e.name}`),
      ["6000 Unauthorized", "6001 NotTransferring", "6002 BadHour", "6003 MintNotHooked", "6004 AlreadyEnrolled", "6005 NothingToClaim", "6006 MathOverflow"],
      "sigma-gold errors are the spec §3 seven, in order"
    );
  }
  if (lpIdl) {
    const g = lpIdl.instructions.find((i) => i.name === "create_launch_gold");
    check(!!g, "sigma_launchpad IDL has create_launch_gold");
    if (g) {
      const built = launch.buildCreateLaunchGoldInstruction({ mint: MINT, creator: CREATOR, mode: 0, whitelistRoot: new Uint8Array(32), delaySeconds: 0, hourUtc: 9 });
      eq(built.keys.length, g.accounts.length, `create_launch_gold: ${g.accounts.length} named accounts`);
      eq(launch.CREATE_LAUNCH_GOLD_ACCOUNT_COUNT, g.accounts.length, "…CREATE_LAUNCH_GOLD_ACCOUNT_COUNT is the IDL's count");
      g.accounts.forEach((a, i) => {
        const k = built.keys[i];
        if (!k) return;
        check(k.isSigner === !!a.signer && k.isWritable === !!a.writable, `create_launch_gold[${i}] ${a.name}: signer=${!!a.signer} writable=${!!a.writable}`, `builder says signer=${k.isSigner} writable=${k.isWritable}`);
      });
      const names = g.accounts.map((a) => a.name);
      const slot = (n: string) => built.keys[names.indexOf(n)]!.pubkey;
      check(slot("gold_config").equals(pda.goldConfigPda(MINT)), "…gold_config is ['gold', mint] under the Gold program");
      check(slot("gold_vault").equals(pda.goldVaultPda(MINT)), "…gold_vault is ['gold_vault', mint]");
      check(slot("extra_account_meta_list").equals(pda.extraAccountMetasPda(MINT)), "…extra_account_meta_list is the Gold program's validation PDA");
      check(slot("gold_program").equals(pda.goldProgramId()), "…gold_program is the Gold program id");
      check(slot("token_program").equals(TOKEN_2022_PROGRAM_ID), "…token_program is pinned to Token-2022");
      check(!built.keys[names.indexOf("mint")]!.isSigner, "…the mint does NOT sign (created client-side earlier in the tx)");
      check(Buffer.from(built.data).subarray(0, 8).equals(Buffer.from(g.discriminator)), "…data starts with the IDL discriminator");
      eq(built.data.length, 8 + 1 + 32 + 4 + 1, "…8 + 1 + 32 + 4 + 1 = 46 data bytes");
      eq(Buffer.from(built.data)[45], 9, "…hour_utc is the last byte");
      eq(g.args.map((a) => a.name), ["mode", "whitelist_root", "delay_seconds", "hour_utc"], "…args are (mode, whitelist_root, delay_seconds, hour_utc)");
      // The create_launch prefix is byte-identical in shape to create_launch_marketing's.
      const mk = lpIdl.instructions.find((i) => i.name === "create_launch_marketing")!;
      eq(names.slice(0, 7), mk.accounts.slice(0, 7).map((a) => a.name), "…the first seven accounts are the marketing launch's prefix");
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
      // Cashback's one DEX error (2026-10-11) follows the two Gold ones — the
      // roster stays exact so the NEXT append has to be written here too.
      ["6024 GoldAccountsMissing", "6025 GoldQuotePoolUnsupported", "6026 CashbackConfigMismatch", "6027 CashbackReferralProofMissing"],
      "DEX Gold errors are APPENDED after 6023 (BadReferrerAccount), and Cashback's two after them"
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
    eq(holders, [0, 2], "the two holder rows are seeded on the SOURCE (0) and DESTINATION (2) owners' bytes 32..64");
  }
  check(!!goldLib && /if src_owner == dst_owner \{/.test(goldLib), "a self-transfer is checkpointed once, balances unchanged");
  check(!!goldLib && !/init_if_needed[\s\S]{0,400}pub struct Execute/.test(goldLib.slice(goldLib.indexOf("pub struct Execute"))), "the hook creates no account (Execute has no init)");
  check(!!lpLib && /fn find_gold_route/.test(lpLib) && /fn mint_hooked_by/.test(lpLib), "launchpad: find_gold_route + mint_hooked_by exist");
  check(!!dexLib && /fn find_gold_route/.test(dexLib) && /fn mint_hooked_by_gold/.test(dexLib), "DEX: find_gold_route + mint_hooked_by_gold exist");
  check(!!dexLib && /program == Some\(PAPERHANDS_PROGRAM_ID\) \|\| program == Some\(GOLD_PROGRAM_ID\)/.test(dexLib), "DEX guard admits paper-hands OR gold, authority None");
  check(!!lpLib && /GoldQuoteMarketUnsupported/.test(lpLib.slice(lpLib.indexOf("pub fn buy_v2"), lpLib.indexOf("pub fn sell_v2"))) && /GoldQuoteMarketUnsupported/.test(lpLib.slice(lpLib.indexOf("pub fn sell_v2"), lpLib.indexOf("pub fn init_quote_config"))), "buy_v2 and sell_v2 refuse a Gold mint (SOL-only release)");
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
  check(!!read("scripts/test-localnet.sh")?.includes("sigma_paperhands sigma_gold sigma_bagwork)"), "scripts/test-localnet.sh PROGRAM_NAMES includes sigma_gold");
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

  /* ── 8. The trade paths read the Cashback kind and present the referral state ── */
  // Cashback (spec §1.1) rides REMAINING accounts like the referral, so
  // verify-client-ordinals §2 cannot see a hook that stopped reading the kind;
  // §2f pins what the BUILDERS append, this pins that the hooks ASK them to.
  // And the program demands the referral state on every Cashback trade
  // (CashbackReferralProofMissing): a hook presenting the config without the
  // partner trades red, and a hook presenting neither pays the creator the leg
  // the trader was promised back. Text-level, like §7, with §7's `between`.
  console.log("\n── 8. Every app trade path reads the Cashback kind and presents the referral state ──");
  const cbPaths: [string, string | null, string, string, string[]][] = [
    ["useSigma.buy", sigma, "const buy = useCallback(", "const sell = useCallback(",
      ["readLaunchReferral(connection, mint),", "readCashbackConfig(connection, mint),", "referralWallet,", "cashback,"]],
    ["useSigma.sell", sigma, "const sell = useCallback(", "const claimPresale = useCallback(",
      ["readLaunchReferral(connection, mint),", "readCashbackConfig(connection, mint),", "referralWallet,", "cashback,"]],
    ["useSigmaDex.swap", dex, "const swap = useCallback(", "const addLiquidity = useCallback(",
      ["readLaunchReferral(connection, mint),", "readCashbackConfig(connection, mint),", "const referrer = team ?? nominee;",
        "...launchReferralKeys(mint, team),", "...(isCashback ? cashbackKeys(mint, !!team) : []),"]],
  ];
  for (const [label, src, from, to, calls] of cbPaths) {
    const body = between(src, from, to);
    check(body.length > 0, `${label}: the callback sits where the gate expects it`);
    for (const call of calls) check(body.includes(call), `${label}: ${call}`);
  }
  const programsTs = read("src/lib/solana/programs.ts");
  check(!!programsTs && programsTs.split("cashbackKeys(args.mint, !!args.referralWallet)").length === 3,
    "programs.ts: buildBuyInstruction and buildSellInstruction append cashbackKeys(mint, !!referralWallet) — the proof rides exactly when no partner pair does");
  check(!!programsTs && programsTs.includes("...cashbackKeys(args.mint, true)]"),
    "programs.ts: configure_big_red appends the config alone — it pays nobody, so it proves nothing");
  check(between(programsTs, "export function cashbackKeys(", "\n}").includes("if (!referralPresented) keys.push(META(deriveLaunchReferral(mint)[0], false));"),
    'cashbackKeys: the proof is the canonical ["referral", mint] address, read-only, unsigned');

  console.log(failures === 0 ? "\nverify-gold: all checks passed.\n" : `\nverify-gold: ${failures} check(s) FAILED.\n`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

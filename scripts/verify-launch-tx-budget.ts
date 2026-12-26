// verify-launch-tx-budget — the ATOMIC launch's 1,232-byte guarantee (t35u).
//
// The create and the creator's first buy ride ONE transaction so there is no
// gap for a sniper between them. That holds only while every reachable shape
// fits Solana's packet limit. This gate builds the transaction with the SAME
// functions the app signs (src/lib/solana/atomicLaunch.ts — the instruction
// list createSplitLaunch sends, plus the budget prefix sendInstructions adds)
// and measures it with txSize.wireSize, over EVERY account combination the
// create flow can reach, legacy and v0 against the shared lookup table:
//
//   marketing      none · OPEN · WHITELIST · CURATED   (accounts 11/12 present or None)
//   team share     none · a team wallet (+ its fee-vault PDA in buy)
//   holders share  > 0 (a Golden Hour) · 0 (NO_GOLD_HOUR)
//   first buy      none · present (buy, which creates the ATA by CPI, + 7 Gold hook accounts)
//   execution      no tip · Jito tip (Sniper / MEV), each of the 8 tip accounts
//   create mode    fair · presale fixed · presale whitelist (create-only: the
//                  first buy is refused on a presale, DELAY_WITH_FIRST_BUY on
//                  a timer, FIRST_BUY_ON_PAIR_MARKET on a pair market)
//   lookup table   none (legacy) · full table · the required subset only
//
// §4 adds the HELD launch (a delayed launch with a creator buy, option e:
// signed at scheduling, sent at the open). It cannot use a recent blockhash,
// so it is a DURABLE-NONCE transaction — AdvanceNonceAccount first, naming a
// per-creator nonce account (static: never in a shared table) and the
// RecentBlockhashes sysvar (in the table) — over every first-buy shape, with
// and without a tip. Its cushion is pinned separately; it is the thin one.
// Runtime rules this models (agave get_durable_nonce / system_processor):
// AdvanceNonceAccount must be instruction 0 (data 4u32 LE) or the tx is read
// as a plain blockhash tx (BlockhashNotFound); the nonce account must be a
// STATIC key (SIMD-0242, active on mainnet-beta and devnet), as must the
// System program (invoked) and the authority (a signer); only the sysvar may
// be loaded from a table, and it may not be omitted. Not verified here: that
// the lookup-table program accepts the sysvar address on extend.
//
// each over fresh random mints / creators / team wallets / treasuries (sizes
// must not depend on the keys). Then it prices the accounts that would break
// the guarantee if they were ever added to the first buy — the referral pair,
// the Big Red vault, a whitelist proof — against the worst real case.
//
// §5 holds two more transactions to the same limit (2026-12-25): Big Red's fire
// (src/lib/solana/bigRedFire.ts), which only fits as v0 with the shared table on
// a coin with the composite hook, over who sends it, a team share and a tip; and
// the phone's one-slide withdraw while Big Red is on (off, take the pot home, on
// again: useSigma.reclaimBigRed `whileOn`), which goes out as a legacy one.
//
// PINNED: the worst-case v0 size is a constant here. Any change to the launch's
// accounts or data moves it and fails this gate on purpose: update the pin
// deliberately, knowing the new cushion. A shape past 1,232 bytes fails always.
//
// Usage: npm run verify:launch-tx-budget   (tsx; no chain, no RPC, no keys)

// Program ids are read from env at import; any valid keys give the same sizes,
// but use the cluster's real ids so the table's addresses are the real ones.
process.env.NEXT_PUBLIC_SIGMA_PROGRAM_ID ||= "NLLtPSqZ5Tc1PJ3uZmATojJuDj74GetdkkYbioSigma";
process.env.NEXT_PUBLIC_SIGMA_GOLD_PROGRAM_ID ||= "9evqbGZ8hFJom8gjZR4yacEg6pSXZDkUBhzuEpZqpeaz";
process.env.NEXT_PUBLIC_SIGMA_DEX_PROGRAM_ID ||= "dwxaow2gx8FP9XyYtqviqGiF3HpWdpcbvrKZcESigma";

import { AddressLookupTableAccount, Keypair, PublicKey, type TransactionInstruction } from "@solana/web3.js";

const PACKET = 1232;
/** The worst reachable shape, v0 with the shared table: team + marketing +
 *  first buy + Jito tip + a LAUNCH TIMER. 51 bytes of cushion. Since
 *  2026-11-06 a delayed launch may carry the creator's first buy (the program
 *  admits the buy bundled immediately after the create), and that buy carries
 *  the Instructions sysvar so the program can see the create: +33 B (a static
 *  32-byte key and its index) over the undelayed worst, 1,148 B / 84 B
 *  cushion. Adding the sysvar to the shared table would cut it to +2 B.
 *  Moving this is a decision. */
const PINNED_WORST_V0 = 1181;
/** The worst reachable shape without the table (legacy): same combination
 *  (1,298 B undelayed). */
const PINNED_WORST_LEGACY = 1331;
/** The worst HELD launch (durable nonce), v0 with the table: the same team +
 *  marketing + first buy + tip shape plus AdvanceNonceAccount. 41 bytes of
 *  cushion (1 before the ATA moved into `buy`): one more account fits, two
 *  do not. */
const PINNED_WORST_HELD_V0 = 1191;
/** The worst HELD launch without a Jito tip — 59 bytes of cushion. */
const PINNED_WORST_HELD_NO_TIP_V0 = 1173;
/** The worst Big Red fire, v0 with the table: the creator's own, on a coin with
 *  a team share, with a tip. 8 bytes of cushion, so not one more account. The
 *  shared table does not hold the DEX's own three addresses (program, config,
 *  treasury); adding them would take 93 bytes off. */
const PINNED_WORST_FIRE_V0 = 1224;
/** The worst withdraw while Big Red is on, legacy, with a tip. */
const PINNED_WORST_WITHDRAW = 1023;
const SAMPLES = Number(process.env.BUDGET_SAMPLES ?? 25);

let failures = 0;
let checks = 0;
const ok = (c: boolean, m: string) => {
  checks++;
  if (!c) {
    failures++;
    console.log(`FAIL  ${m}`);
  }
};

async function main() {
  const P = await import("../src/lib/solana/programs");
  const L = await import("../src/lib/solana/atomicLaunch");
  const A = await import("../src/lib/solana/sharedAlt");
  const T = await import("../src/lib/solana/txSize");
  const S = await import("../src/lib/launchpad/sniperMode");
  const SPLIT = await import("../src/lib/solana/launchSplit");
  const R = await import("../src/lib/solana/programs");

  const tipAccounts = S.JITO_TIP_ACCOUNTS.map((a: string) => new PublicKey(a));
  const table = (addresses: PublicKey[]) =>
    new AddressLookupTableAccount({
      key: Keypair.generate().publicKey,
      state: {
        deactivationSlot: BigInt("18446744073709551615"),
        lastExtendedSlot: 0,
        lastExtendedSlotStartIndex: 0,
        authority: undefined,
        addresses,
      },
    });

  type Marketing = "none" | "OPEN" | "WHITELIST" | "CURATED";
  type Mode = "fair" | "presaleFixed" | "presaleWhitelist";
  interface Shape {
    marketing: Marketing;
    team: boolean;
    holders: boolean;
    buy: boolean;
    tip: number; // -1 = none, else index into the 8 tip accounts
    /** A launch timer (delaySeconds > 0). With a first buy the buy carries the
     *  Instructions sysvar so the program can see the bundled create
     *  (is_bundled_creator_first_buy, founder 2026-11-06). */
    delayed: boolean;
    mode: Mode;
  }
  const label = (s: Shape) =>
    `mode=${s.mode} mkt=${s.marketing} team=${+s.team} holders=${+s.holders} buy=${+s.buy} tip=${s.tip < 0 ? "-" : s.tip}${s.delayed ? " delayed" : ""}`;

  /** Build exactly what createSplitLaunch + sendInstructions put on the wire. */
  function build(s: Shape, keys: { mint: PublicKey; creator: PublicKey; team: PublicKey; treasury: PublicKey }) {
    const teamBps = s.team ? 20 : 0;
    const holdersBps = s.holders ? 10 : 0;
    const devBps = SPLIT.SPLIT_LEG_BPS_SOLANA - teamBps - holdersBps;
    const create = {
      mint: keys.mint,
      creator: keys.creator,
      mode:
        s.mode === "fair"
          ? P.LAUNCH_MODE_FAIR_LAUNCH
          : s.mode === "presaleFixed"
            ? P.LAUNCH_MODE_PRESALE_FIXED
            : P.LAUNCH_MODE_PRESALE_WHITELIST,
      whitelistRoot: s.mode === "presaleWhitelist" ? new Uint8Array(32).fill(7) : P.ZERO_WHITELIST_ROOT,
      delaySeconds: s.delayed ? 3_600 : 0,
      hourUtc: s.holders ? 14 : SPLIT.NO_GOLD_HOUR,
      teamWallet: s.team ? keys.team : null,
      teamBps,
      devBps,
      holdersBps,
      marketingBps: s.marketing === "none" ? 0 : 500,
      marketingWindowSeconds: s.marketing === "none" ? 0 : 86_400,
      marketingMode: s.marketing === "none" ? undefined : s.marketing,
      pairMarket: false,
    };
    const ixs = L.buildAtomicLaunchInstructions({
      create,
      treasury: keys.treasury,
      // Max-width values: u64s are fixed-width, so any value sizes the same.
      firstBuy: s.buy ? { lamports: 85_000_000_000n, minTokensOut: 2n ** 63n } : null,
    });
    const prefix = L.executionBudgetInstructions(
      keys.creator,
      { computeUnitPriceMicroLamports: 4_294_967_295, tipLamports: s.tip < 0 ? 0 : 1_000_000 },
      () => tipAccounts[Math.max(0, s.tip)]
    );
    return [...prefix, ...ixs];
  }

  const freshKeys = () => ({
    mint: Keypair.generate().publicKey,
    creator: Keypair.generate().publicKey,
    team: Keypair.generate().publicKey,
    treasury: Keypair.generate().publicKey,
  });

  function measure(ixs: TransactionInstruction[], payer: PublicKey, tables: AddressLookupTableAccount[] | null) {
    return T.wireSize(payer, ixs, tables);
  }

  // ── 1. Every reachable shape ────────────────────────────────────────────
  const marketings: Marketing[] = ["none", "OPEN", "WHITELIST", "CURATED"];
  const modes: Mode[] = ["fair", "presaleFixed", "presaleWhitelist"];
  const shapes: Shape[] = [];
  for (const mode of modes)
    for (const marketing of marketings)
      for (const team of [false, true])
        for (const holders of [false, true])
          for (const buy of [false, true])
            for (const delayed of [false, true])
              for (let tip = -1; tip < tipAccounts.length; tip++) {
                if (buy && mode !== "fair") continue; // first buy is fair-launch only
                shapes.push({ mode, marketing, team, holders, buy, tip, delayed });
              }

  interface Row {
    shape: Shape;
    legacy: number;
    v0: number;
    v0Required: number;
  }
  const rows: Row[] = [];
  const refused = new Map<string, number>();
  for (const shape of shapes) {
    // The builder runs the ONE input rule (validateLaunchSplit); a shape it
    // refuses can never be signed, so it is unreachable, not measured.
    try {
      build(shape, freshKeys());
    } catch (e) {
      const code = (e as Error).message.split(":")[0];
      refused.set(code, (refused.get(code) ?? 0) + 1);
      continue;
    }
    const sizes = new Set<string>();
    let row: Row | null = null;
    for (let i = 0; i < SAMPLES; i++) {
      const keys = freshKeys();
      const full = table(A.sharedAltAddresses(keys.treasury));
      const required = table(A.sharedAltRequired(keys.treasury));
      const ixs = build(shape, keys);
      const r: Row = {
        shape,
        legacy: measure(ixs, keys.creator, null),
        v0: measure(ixs, keys.creator, [full]),
        v0Required: measure(ixs, keys.creator, [required]),
      };
      sizes.add(`${r.legacy}/${r.v0}/${r.v0Required}`);
      row = r;
    }
    ok(sizes.size === 1, `${label(shape)}: size depends on the keys (${[...sizes].join(", ")})`);
    rows.push(row!);
  }

  // ── 2. The guarantee ────────────────────────────────────────────────────
  for (const r of rows) {
    ok(r.v0 <= PACKET, `${label(r.shape)}: v0 ${r.v0} > ${PACKET} — the atomic launch cannot land`);
    ok(r.v0Required === r.v0, `${label(r.shape)}: the required table subset (${r.v0Required}) must size like the full table (${r.v0}) — sharedAltRequired is missing an address the launch loads`);
    if (!r.shape.buy) ok(r.legacy <= PACKET, `${label(r.shape)}: create-only must fit legacy (${r.legacy})`);
  }
  const worstV0 = rows.reduce((a, b) => (b.v0 > a.v0 ? b : a));
  const worstLegacy = rows.reduce((a, b) => (b.legacy > a.legacy ? b : a));
  ok(worstV0.v0 === PINNED_WORST_V0, `worst v0 moved: ${worstV0.v0} (pinned ${PINNED_WORST_V0}) at ${label(worstV0.shape)} — update the pin deliberately`);
  ok(worstLegacy.legacy === PINNED_WORST_LEGACY, `worst legacy moved: ${worstLegacy.legacy} (pinned ${PINNED_WORST_LEGACY}) at ${label(worstLegacy.shape)}`);

  // ── 3. What would break it: accounts NOT in the first buy today ─────────
  // Re-measure the worst real shape with each addition spliced into its buy.
  const worstShape = worstV0.shape;
  const keys = freshKeys();
  const full = table(A.sharedAltAddresses(keys.treasury));
  const base = build(worstShape, keys);
  const buyIdx = base.length - 1;
  const mutated = (f: (ix: TransactionInstruction) => void) => {
    const ixs = build(worstShape, keys);
    f(ixs[buyIdx]);
    return measure(ixs, keys.creator, [full]);
  };
  const referral = R.launchReferralKeys(keys.mint, Keypair.generate().publicKey);
  const bigRedVault = R.deriveBigRedVault(keys.mint)[0];
  const additions: Array<[string, (ix: TransactionInstruction) => void]> = [
    ["+ referral pair (set_launch_referral)", (ix) => ix.keys.push(...referral)],
    [
      "+ Big Red vault (configure_big_red)",
      (ix) => {
        const slot = ix.keys.findIndex((k) => k.pubkey.equals(R.SIGMA_PROGRAM_ID) && !k.isWritable);
        ix.keys[slot] = { pubkey: bigRedVault, isSigner: false, isWritable: true };
      },
    ],
    [
      "+ referral + Big Red",
      (ix) => {
        const slot = ix.keys.findIndex((k) => k.pubkey.equals(R.SIGMA_PROGRAM_ID) && !k.isWritable);
        ix.keys[slot] = { pubkey: bigRedVault, isSigner: false, isWritable: true };
        ix.keys.push(...referral);
      },
    ],
    ["+ one new per-launch account", (ix) => ix.keys.push({ pubkey: Keypair.generate().publicKey, isSigner: false, isWritable: true })],
    ["+ whitelist proof, 1 node", (ix) => (ix.data = Buffer.concat([ix.data, Buffer.alloc(32)]))],
  ];

  const pad = (s: string, n: number) => (s + " ".repeat(n)).slice(0, n);
  console.log(`\nverify-launch-tx-budget — ${rows.length} reachable shapes × ${SAMPLES} key sets, packet limit ${PACKET}`);
  console.log(`refused by the input rule (unreachable): ${[...refused].map(([c, n]) => `${c} ×${n}`).join(", ") || "none"}\n`);
  console.log(pad("shape (fair launch, worst tip)", 52), pad("legacy", 8), pad("v0", 6), "v0 cushion");
  const fairBuy = rows.filter((r) => r.shape.mode === "fair" && r.shape.holders && (r.shape.tip === -1 || r.shape.tip === 0));
  for (const r of fairBuy) {
    console.log(
      pad(`mkt=${r.shape.marketing} team=${+r.shape.team} buy=${+r.shape.buy} tip=${r.shape.tip < 0 ? "no" : "yes"}`, 52),
      pad(`${r.legacy}${r.legacy > PACKET ? "*" : ""}`, 8),
      pad(String(r.v0), 6),
      PACKET - r.v0
    );
  }
  const holdersInvariant = rows.every((r) => {
    const twin = rows.find((t) => t !== r && t.shape.holders !== r.shape.holders && t.shape.mode === r.shape.mode && t.shape.marketing === r.shape.marketing && t.shape.team === r.shape.team && t.shape.buy === r.shape.buy && t.shape.tip === r.shape.tip);
    return !twin || (twin.v0 === r.v0 && twin.legacy === r.legacy);
  });
  const tipInvariant = rows.every((r) => r.shape.tip < 0 || rows.find((t) => t.shape.tip === 0 && t.shape.mode === r.shape.mode && t.shape.marketing === r.shape.marketing && t.shape.team === r.shape.team && t.shape.buy === r.shape.buy && t.shape.holders === r.shape.holders)!.v0 === r.v0);
  const modeInvariant = rows.filter((r) => !r.shape.buy).every((r) => rows.find((t) => !t.shape.buy && t.shape.mode === "fair" && t.shape.marketing === r.shape.marketing && t.shape.team === r.shape.team && t.shape.holders === r.shape.holders && t.shape.tip === r.shape.tip)!.legacy === r.legacy);
  console.log(`(* = over ${PACKET}: legacy cannot carry it, the shared table is required)`);
  console.log(`holders share on/off: ${holdersInvariant ? "same size" : "SIZES DIFFER"}; which of the 8 tip accounts: ${tipInvariant ? "same size" : "SIZES DIFFER"}; create mode (create-only): ${modeInvariant ? "same size" : "SIZES DIFFER"}`);
  console.log(`legacy fits: ${rows.filter((r) => r.legacy <= PACKET).length}/${rows.length} shapes; v0 fits: ${rows.filter((r) => r.v0 <= PACKET).length}/${rows.length}`);
  console.log(`worst v0: ${worstV0.v0} B (${PACKET - worstV0.v0} B cushion) at ${label(worstV0.shape)}`);
  console.log(`\nadditions to the worst shape's first buy (v0, base ${worstV0.v0}):`);
  for (const [name, f] of additions) {
    const size = mutated(f);
    console.log(`  ${pad(name, 42)} ${size} B  ${size <= PACKET ? `fits (${PACKET - size} left)` : `BREAKS by ${size - PACKET}`}`);
  }

  // ── 4. The HELD launch: durable nonce (DELAY_WITH_FIRST_BUY, option e) ──
  // [AdvanceNonceAccount, price, (tip), limit, create(delay 0), ATA, buy].
  // AdvanceNonceAccount must be instruction 0; the nonce account is
  // per-creator (static), the RecentBlockhashes sysvar comes from the table.
  const { SYSVAR_RECENT_BLOCKHASHES_PUBKEY } = await import("@solana/web3.js");
  ok(
    A.sharedAltAddresses(Keypair.generate().publicKey).some((a: PublicKey) => a.equals(SYSVAR_RECENT_BLOCKHASHES_PUBKEY)),
    "the shared table holds the RecentBlockhashes sysvar (a held launch loads it)"
  );
  interface HeldRow { shape: Shape; v0: number; v0HeldRequired: number; v0NoSysvar: number; legacy: number }
  const held: HeldRow[] = [];
  // Held launches send a delay-0 create at the open, so only undelayed shapes.
  for (const shape of shapes.filter((x) => x.buy && !x.delayed && x.mode === "fair" && (x.tip === -1 || x.tip === 0))) {
    if (!rows.some((r) => r.shape === shape)) continue; // refused by the input rule
    const sizes = new Set<string>();
    let row: HeldRow | null = null;
    for (let i = 0; i < SAMPLES; i++) {
      const keys = freshKeys();
      const ixs = L.withDurableNonce(build(shape, keys), { account: Keypair.generate().publicKey, authority: keys.creator });
      ok(ixs[0].programId.equals(new PublicKey("11111111111111111111111111111111")) && ixs[0].data.readUInt32LE(0) === 4, `${label(shape)}: AdvanceNonceAccount is instruction 0`);
      const r: HeldRow = {
        shape,
        v0: measure(ixs, keys.creator, [table(A.sharedAltAddresses(keys.treasury))]),
        v0HeldRequired: measure(ixs, keys.creator, [table(A.sharedAltRequiredForHeldLaunch(keys.treasury))]),
        v0NoSysvar: measure(ixs, keys.creator, [table(A.sharedAltRequired(keys.treasury))]),
        legacy: measure(ixs, keys.creator, null),
      };
      sizes.add(`${r.v0}/${r.v0HeldRequired}/${r.v0NoSysvar}/${r.legacy}`);
      row = r;
    }
    ok(sizes.size === 1, `held ${label(shape)}: size depends on the keys (${[...sizes].join(", ")})`);
    held.push(row!);
  }
  for (const h of held) {
    ok(h.v0 <= PACKET, `held ${label(h.shape)}: v0 ${h.v0} > ${PACKET} — the held launch cannot land`);
    ok(h.v0HeldRequired === h.v0, `held ${label(h.shape)}: the held-required table subset (${h.v0HeldRequired}) must size like the full table (${h.v0})`);
  }
  const worstHeld = held.reduce((a, b) => (b.v0 > a.v0 ? b : a));
  const worstHeldNoTip = held.filter((h) => h.shape.tip < 0).reduce((a, b) => (b.v0 > a.v0 ? b : a));
  ok(worstHeld.v0 === PINNED_WORST_HELD_V0, `worst held v0 moved: ${worstHeld.v0} (pinned ${PINNED_WORST_HELD_V0}) at ${label(worstHeld.shape)}`);
  ok(worstHeldNoTip.v0 === PINNED_WORST_HELD_NO_TIP_V0, `worst held v0 without a tip moved: ${worstHeldNoTip.v0} (pinned ${PINNED_WORST_HELD_NO_TIP_V0})`);
  // One more account on the worst held launch — the margin in practice.
  const hk = freshKeys();
  const heldPlusOne = (() => {
    const ixs = L.withDurableNonce(build(worstHeld.shape, hk), { account: Keypair.generate().publicKey, authority: hk.creator });
    ixs[ixs.length - 1].keys.push({ pubkey: Keypair.generate().publicKey, isSigner: false, isWritable: true });
    return measure(ixs, hk.creator, [table(A.sharedAltAddresses(hk.treasury))]);
  })();

  console.log(`\nheld launch (durable nonce, delay 0 create sent at the open) — ${held.length} first-buy shapes × ${SAMPLES} key sets:`);
  console.log(pad("shape", 52), pad("v0", 6), pad("cushion", 8), pad("no sysvar in table", 20), "legacy");
  for (const h of held.filter((x) => x.shape.holders)) {
    console.log(
      pad(`mkt=${h.shape.marketing} team=${+h.shape.team} tip=${h.shape.tip < 0 ? "no" : "yes"}`, 52),
      pad(String(h.v0), 6),
      pad(String(PACKET - h.v0), 8),
      pad(`${h.v0NoSysvar}${h.v0NoSysvar > PACKET ? " BREAKS" : ""}`, 20),
      `${h.legacy}${h.legacy > PACKET ? "*" : ""}`
    );
  }
  console.log(`worst held: ${worstHeld.v0} B (${PACKET - worstHeld.v0} B cushion) with a tip; ${worstHeldNoTip.v0} B (${PACKET - worstHeldNoTip.v0} B) without`);
  console.log(`worst held + one more account: ${heldPlusOne} B — ${heldPlusOne <= PACKET ? "fits" : `BREAKS by ${heldPlusOne - PACKET}`}`);
  console.log(`held shapes over ${PACKET} if the table lacks RecentBlockhashes: ${held.filter((h) => h.v0NoSysvar > PACKET).length}/${held.length}`);

  // ── 5. Big Red's fire, and the withdraw that leaves it on ───────────────
  // The fire is built the way its three senders build it: the instruction, the
  // composite hook's rows for its two owner pairs, then the split's keys.
  const F = await import("../src/lib/solana/bigRedFire");
  const H = await import("../src/lib/gold/hookAccounts");
  const D = await import("../src/lib/solana/dexPrograms");
  const { TOKEN_2022_PROGRAM_ID } = await import("@solana/spl-token");
  const prefixFor = (payer: PublicKey, tip: boolean) =>
    L.executionBudgetInstructions(payer, { computeUnitPriceMicroLamports: 4_294_967_295, tipLamports: tip ? 1_000_000 : 0 }, () => tipAccounts[0]);
  interface FireRow { name: string; legacy: number; v0: number }
  const fires: FireRow[] = [];
  for (const team of [false, true])
    for (const by of ["creator", "keeper"] as const)
      for (const tip of by === "creator" ? [false, true] : [false]) {
        const name = `by the ${by} team=${+team} tip=${+tip}`;
        const sizes = new Set<string>();
        let row: FireRow | null = null;
        for (let i = 0; i < SAMPLES; i++) {
          const k = freshKeys();
          const cranker = by === "creator" ? k.creator : Keypair.generate().publicKey;
          const fire = P.buildExecuteBigRedInstruction({
            mint: k.mint,
            creator: k.creator,
            cranker,
            dexTreasury: Keypair.generate().publicKey,
            tokenProgram: TOKEN_2022_PROGRAM_ID,
            quote: null,
          });
          const [pool] = D.deriveDexPool(k.mint);
          const [vault] = P.deriveBigRedVault(k.mint);
          H.appendGoldHookAccounts(fire, k.mint, pool, k.creator);
          H.appendGoldHookAccounts(fire, k.mint, vault, pool);
          const teamBps = team ? 20 : 0;
          const split = { teamWallet: k.team, teamBps, devBps: SPLIT.SPLIT_LEG_BPS_SOLANA - teamBps, holdersBps: 0 };
          for (const m of P.launchSplitKeys(k.mint, split as Parameters<typeof P.launchSplitKeys>[1], undefined, D.DEX_PROGRAM_ID)) {
            const have = fire.keys.find((x) => x.pubkey.equals(m.pubkey));
            if (have) have.isWritable ||= m.isWritable;
            else fire.keys.push(m);
          }
          // The keepers send no price and no tip; the app always sends a price.
          const ixs = [...(by === "creator" ? prefixFor(cranker, tip) : []), ...F.bigRedFireInstructions(fire)];
          const r = { name, legacy: measure(ixs, cranker, null), v0: measure(ixs, cranker, [table(A.sharedAltAddresses(k.treasury))]) };
          sizes.add(`${r.legacy}/${r.v0}`);
          row = r;
        }
        ok(sizes.size === 1, `fire ${name}: size depends on the keys (${[...sizes].join(", ")})`);
        fires.push(row!);
      }
  for (const f of fires) {
    ok(f.v0 <= PACKET, `fire ${f.name}: v0 ${f.v0} > ${PACKET} — Big Red cannot be fired`);
    ok(f.legacy > PACKET, `fire ${f.name}: legacy ${f.legacy} fits now, so bigRedFire.ts's reason for v0 is out of date`);
  }
  const worstFire = fires.reduce((a, b) => (b.v0 > a.v0 ? b : a));
  ok(worstFire.v0 === PINNED_WORST_FIRE_V0, `worst fire moved: ${worstFire.v0} (pinned ${PINNED_WORST_FIRE_V0}) ${worstFire.name} — update the pin deliberately`);

  const withdraws = [false, true].map((tip) => {
    const k = freshKeys();
    const [vault] = P.deriveBigRedVault(k.mint);
    const home = P.buildReclaimBigRedInstruction({ mint: k.mint, creator: k.creator, tokenProgram: TOKEN_2022_PROGRAM_ID, residue: { tokens: true, lp: true }, quote: null });
    H.appendGoldHookAccounts(home, k.mint, vault, k.creator);
    const set = (enabled: boolean) => P.buildConfigureBigRedInstruction({ mint: k.mint, creator: k.creator, enabled, buybackBps: 5_000, targetSol: 100_000_000_000n });
    return measure([...prefixFor(k.creator, tip), set(false), home, set(true)], k.creator, null);
  });
  const worstWithdraw = Math.max(...withdraws);
  ok(worstWithdraw <= PACKET, `the withdraw while on is ${worstWithdraw} > ${PACKET}`);
  ok(worstWithdraw === PINNED_WORST_WITHDRAW, `worst withdraw moved: ${worstWithdraw} (pinned ${PINNED_WORST_WITHDRAW})`);

  console.log(`\nBig Red's fire on a coin with the composite hook — ${fires.length} shapes × ${SAMPLES} key sets:`);
  for (const f of fires) console.log(pad(f.name, 52), pad(`${f.legacy}${f.legacy > PACKET ? "*" : ""}`, 8), pad(String(f.v0), 6), PACKET - f.v0);
  console.log(`withdraw while on (off, home, on again; legacy): ${withdraws[0]} B, ${worstWithdraw} B with a tip`);

  console.log(`\nverify-launch-tx-budget: ${checks - failures}/${checks} checks passed`);
  if (failures > 0) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

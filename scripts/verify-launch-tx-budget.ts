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
//   first buy      none · present (ATA + buy + 7 Gold hook accounts)
//   execution      no tip · Jito tip (Sniper / MEV), each of the 8 tip accounts
//   create mode    fair · presale fixed · presale whitelist (create-only: the
//                  first buy is refused on a presale, DELAY_WITH_FIRST_BUY on
//                  a timer, FIRST_BUY_ON_PAIR_MARKET on a pair market)
//   lookup table   none (legacy) · full table · the required subset only
//
// each over fresh random mints / creators / team wallets / treasuries (sizes
// must not depend on the keys). Then it prices the accounts that would break
// the guarantee if they were ever added to the first buy — the referral pair,
// the Big Red vault, a whitelist proof — against the worst real case.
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

import { AddressLookupTableAccount, Keypair, PublicKey, type TransactionInstruction } from "@solana/web3.js";

const PACKET = 1232;
/** The worst reachable shape, v0 with the shared table: team + marketing +
 *  first buy + Jito tip. 44 bytes of cushion. Moving this is a decision. */
const PINNED_WORST_V0 = 1188;
/** The worst reachable shape without the table (legacy): same combination. */
const PINNED_WORST_LEGACY = 1307;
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
    mode: Mode;
  }
  const label = (s: Shape) =>
    `mode=${s.mode} mkt=${s.marketing} team=${+s.team} holders=${+s.holders} buy=${+s.buy} tip=${s.tip < 0 ? "-" : s.tip}`;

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
      delaySeconds: 0,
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
            for (let tip = -1; tip < tipAccounts.length; tip++) {
              if (buy && mode !== "fair") continue; // first buy is fair-launch only
              shapes.push({ mode, marketing, team, holders, buy, tip });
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
  console.log(`\nverify-launch-tx-budget: ${checks - failures}/${checks} checks passed`);
  if (failures > 0) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

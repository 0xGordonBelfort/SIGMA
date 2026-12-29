// Jupiter v6 `route_v2` and its shared-accounts form: what a swap may spend,
// and what it must return.
//
// ══════════════════════════════════════════════════════════════════════════
//  WHY THIS FILE EXISTS
// ══════════════════════════════════════════════════════════════════════════
// Jupiter's builder (GET https://api.jup.ag/swap/v2/build) answers with
// `route_v2` or `shared_accounts_route_v2`, which jupiterRoute.ts does not
// read. Relay mixes them with the old `route`: on the same night SOL came as
// route_v2 and BONK as `route`, so both readers are needed. Somebody else
// writes that answer and the user signs it, so the server reads the instruction
// itself first and refuses it unless
//   • it spends no more than the order,
//   • the minimum the CHAIN enforces is no less than the order's minimum,
//   • the signer, both token accounts, both mints and both token programs are
//     the order's own,
//   • nobody takes a fee that is not ours.
//
// ── THE LAYOUT IS JUPITER'S OWN ──
// Read from Jupiter v6's on-chain IDL (program
// JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4, IDL account
// C88XWfp26heEmDkmfSzeXP7Fd7GQJ2j9dDTUsyiZbUTa) at slot 487,288,578,
// 2026-12-29: 230 kinds of step. Here the amounts stand BEFORE the route plan,
// so a step this file does not know cannot shift them. The plan is still walked
// to its end, because that is the only way to know that nothing follows it.
//
// ── WHAT THE CHAIN ENFORCES ── (each line simulated on mainnet, 2026-12-29)
//   • The floor is quoted_out × (10000 − slippage) / 10000, rounded UP. One
//     unit below it fails with 6001. It is net of a platform fee.
//   • A slippage of 10000, or a quoted_out of 0, means NO floor, and the
//     program accepts both.
//   • Unlike the old `route`, stray bytes after the arguments make the swap
//     fail (102). Only a well-formed list of per-hop limits is accepted there.
//     Both are refused here.
//   • When slot 7 of route_v2 names an account, ALL of the output goes there.
//
// ── WHAT THIS FILE CANNOT SEE ──
// In the shared form the program itself pays the account in the `destination`
// slot, so the fixed accounts settle where the money goes. In route_v2 they do
// NOT: every step brings its own accounts behind the fixed ones, and the output
// lands in whatever account stands there. An answer with honest fixed accounts
// and a stranger's account inside a step paid the stranger, met the floor and
// succeeded. So what passes here must ALSO be simulated, and the user's own
// destination must rise by at least the order's minimum, with nothing else of
// theirs falling (spendBound.ts does that). Do it for the
// shared form too: some venues name the wallet there, and it signs for them.
//
// That is enough for ordinary steps: they use the same accounts when they land.
// It is not enough for the two Dynamic steps, which carry several venues and
// let the chain pick one at landing: a stranger's account can sit in a venue
// that did not win the simulation. They are refused unless the caller allows
// them. Ask /build for `dynamicSwap=false`.
//
// Check the FINAL message, decompiled with lookup tables read from the chain.
// The answer carries its own copy of the tables, and a lie there would put
// other accounts where the checked ones stood.
//
// ── FAIL CLOSED ──
// Anything this file does not know is refused, never skipped by a guess. When
// Jupiter adds a kind of step, refresh TYPES from the on-chain IDL.

export type BorshTy =
  | string
  | { defined: string }
  | { option: BorshTy }
  | { vec: BorshTy }
  | { array: [BorshTy, number] };
type BorshDef = { enum: BorshTy[][] } | { struct: BorshTy[] };

/** Jupiter's `Swap` enum and every type it reaches, in the IDL's own order. */
const TYPES: Record<string, BorshDef> = {"Swap":{"enum":[[],[],[],[],[],[],[],[],["bool"],[],[],[],[{"defined":"Side"}],[],[],[{"defined":"Side"}],[{"defined":"Side"}],["bool"],["bool"],[],[],["bool"],[],["bool"],[{"defined":"Side"}],[],[],[{"defined":"Side"}],[{"defined":"Side"}],["u64","u64"],[],[],[],["u32"],[],[],[],[],[],[{"defined":"Side"}],[],["u32"],["u8","bool","bool"],["u8","u8","u32","u32"],["u8","u32"],["u8","u32"],[],["bool",{"option":{"defined":"RemainingAccountsInfo"}}],[],[],[],[],[],[],[],[],[],[],["bool"],[],["bool"],["bool"],[],[],[{"defined":"Side"}],[],[],[],[],[],[],["u8","u8"],[],[],[],[{"defined":"RemainingAccountsInfo"}],[],[],[],[],[],["u64"],["u64"],[],[],[{"defined":"Side"}],["bool","u8"],["u64","bool"],[],[{"defined":"Side"}],[],[],[],[],["bool"],["bool"],[],[],[],[],[],[],[],["bool",{"option":{"defined":"RemainingAccountsInfo"}}],["bool"],[],["bool"],[{"defined":"Side"}],[],[],[{"defined":"Side"}],[{"vec":{"defined":"CandidateSwap"}},{"option":"u8"}],[],[],[],[],[{"defined":"Side"}],["bool"],["u64","bool"],["bool"],[{"defined":"Side"},"bytes"],["bool"],["u128"],[{"array":["u64",5]},"u64"],[],[{"defined":"Side"}],[{"defined":"Side"},"u64","u64"],["bool"],[],["bool"],[],[],[{"defined":"HyloSwapType"}],[],[],["u8","u8","u32","u32"],["bool"],[],[],[],[],["bool"],[],[],[],["bool"],[{"vec":{"defined":"CandidateSwapWithBps"}},"u8","u8"],[],[],[],[],["bool"],["bool"],["bool"],[],[{"defined":"BisonFiPredictSide"},"bool"],[],["u64","bool"],[],["u64"],["bool"],[{"defined":"Side"},"u32"],["bool"],[],["bool"],["bool"],["bool"],["bool","bool"],["bool"],[],["u8"],[{"defined":"SanctumSolsSwapType"}],[{"defined":"HyloSwapType"}],[],[{"defined":"Side"}],[],[],["bool"],[{"defined":"Side"}],[],[],["bool"],[{"defined":"PerenaTrancheKind"}],[{"defined":"PerenaTrancheKind"},{"option":"u8"}],["bool"],["u64",{"array":["u8",32]},{"array":["u8",16]},"bool"],["u64","u64",{"array":["u8",32]},{"array":["u8",16]},"bool"],["bool","bool"],[],["bool"],["u64","u64","u64","u64",{"array":["u8",32]},{"array":["u8",16]},"bool"],["bool","bool"],["bool"],["bool"],["bool"],[],["bool"],[{"defined":"Side"}],[],["bool"],[],[],[],["bool"],["bool"],["bool"],["bool"],["u128"],[{"defined":"Side"}],[{"defined":"Side"}],[{"defined":"RemainingAccountsInfo"}],[],[],["bool"],[],["bool"],[],[],[],[],[],[],[],[],[],["bool"],["bool"],["u32","u32","u64","u16","u64","u8",{"array":["u8",32]},"bool"],[],["bool"]]},"Side":{"enum":[[],[]]},"RemainingAccountsInfo":{"struct":[{"vec":{"defined":"RemainingAccountsSlice"}}]},"CandidateSwap":{"enum":[["u64","bool"],[{"defined":"Side"}],["u64","bool"],[],[],["bool"],[],["bool"],["bool"],["bool"],["bool",{"option":{"defined":"RemainingAccountsInfo"}}],[],["bool"],[],[{"defined":"Side"}],["u64",{"array":["u8",32]},{"array":["u8",16]},"bool"],["u64","u64",{"array":["u8",32]},{"array":["u8",16]},"bool"],["u64","u64","u64","u64",{"array":["u8",32]},{"array":["u8",16]},"bool"],[],["bool"],["bool"],["bool"],[{"defined":"Side"}],["u128"],["u32","u32","u64","u16","u64","u8",{"array":["u8",32]},"bool"],[],[{"defined":"Side"}]]},"HyloSwapType":{"enum":[[],[],[],[],[],[],[],[]]},"CandidateSwapWithBps":{"struct":[{"defined":"CandidateSwap"},"u32"]},"BisonFiPredictSide":{"enum":[[],[]]},"SanctumSolsSwapType":{"enum":[[],[],[]]},"PerenaTrancheKind":{"enum":[[],[]]},"RemainingAccountsSlice":{"struct":["u8","u8"]}};

const PRIM: Record<string, number> = {
  bool: 1, u8: 1, i8: 1, u16: 2, i16: 2, u32: 4, i32: 4,
  u64: 8, i64: 8, u128: 16, i128: 16, pubkey: 32,
};

/** DynamicV1 and DynamicV2, the only steps that carry candidate venues. */
const DYNAMIC_TAGS: ReadonlySet<number> = new Set([111, 146]);

/** Far longer than any real plan (the longest seen has 4 steps). */
const MAX_STEPS = 32;

/** The signature Jupiter puts behind the plan in the "with attestation" forms. */
const ATTESTATION_BYTES = 74;

export const JUPITER_V6_PROGRAM = "JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4";
const JUPITER_EVENT_AUTHORITY = "D8cy77BBepLMngZx6ZukaTff5hCt1HrWyKk3Hnd9oitf";
const TOKEN_2022_PROGRAM = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";

export type JupiterRouteV2Kind =
  | "route_v2"
  | "shared_accounts_route_v2"
  | "route_with_attestation"
  | "shared_accounts_route_with_attestation";

/** The four exact-in forms. The exact-out forms and the old ones are not here
 *  on purpose: they are refused. */
const FORMS = new Map<string, { kind: JupiterRouteV2Kind; shared: boolean; attested: boolean }>([
  ["bb64facc31c4af14", { kind: "route_v2", shared: false, attested: false }],
  ["d19853937cfed8e9", { kind: "shared_accounts_route_v2", shared: true, attested: false }],
  ["a0752c34dc4d5140", { kind: "route_with_attestation", shared: false, attested: true }],
  ["252ef97ec9a238ca", { kind: "shared_accounts_route_with_attestation", shared: true, attested: true }],
]);

function need(b: Buffer, o: number, n: number): void {
  if (o + n > b.length) throw new Error("route data ends inside a field");
}

function skip(ty: BorshTy, b: Buffer, o: number): number {
  if (typeof ty === "string") {
    if (ty === "bytes") {
      need(b, o, 4);
      const n = b.readUInt32LE(o);
      need(b, o + 4, n);
      return o + 4 + n;
    }
    const w = PRIM[ty];
    if (w === undefined) throw new Error(`unknown primitive ${ty}`);
    need(b, o, w);
    if (ty === "bool" && b[o] > 1) throw new Error("malformed bool");
    return o + w;
  }
  if ("defined" in ty) {
    const def = TYPES[ty.defined];
    if (!def) throw new Error(`unknown type ${ty.defined}`);
    if ("enum" in def) {
      need(b, o, 1);
      const variant = def.enum[b[o]];
      if (!variant) throw new Error(`unknown Jupiter ${ty.defined} tag ${b[o]}`);
      let p = o + 1;
      for (const f of variant) p = skip(f, b, p);
      return p;
    }
    let p = o;
    for (const f of def.struct) p = skip(f, b, p);
    return p;
  }
  if ("option" in ty) {
    need(b, o, 1);
    if (b[o] === 0) return o + 1;
    if (b[o] !== 1) throw new Error("malformed option flag");
    return skip(ty.option, b, o + 1);
  }
  if ("vec" in ty) {
    need(b, o, 4);
    const n = b.readUInt32LE(o);
    // Every element is at least one byte, so a longer list cannot be real.
    if (n > b.length) throw new Error("implausible list length");
    let p = o + 4;
    for (let i = 0; i < n; i++) p = skip(ty.vec, b, p);
    return p;
  }
  let p = o;
  for (let i = 0; i < ty.array[1]; i++) p = skip(ty.array[0], b, p);
  return p;
}

export type JupiterStep = {
  /** Position in Jupiter's `Swap` enum. */
  tag: number;
  /** The chain picks the venue when the transaction lands. */
  dynamic: boolean;
  /** The share of the coin at `inputIndex` that this step spends. */
  bps: number;
  /** 0 is the coin sold; every other number is a coin an earlier step made. */
  inputIndex: number;
  outputIndex: number;
};

export type JupiterRouteV2Args = {
  kind: JupiterRouteV2Kind;
  shared: boolean;
  /** Which of Jupiter's own authorities the shared form uses; null otherwise. */
  authorityId: number | null;
  inAmount: bigint;
  quotedOut: bigint;
  slippageBps: number;
  platformFeeBps: number;
  positiveSlippageBps: number;
  steps: JupiterStep[];
  attestation: Buffer | null;
  /** The least the program lets the swap return. */
  onChainFloor: bigint;
};

/** The program's own minimum, rounded UP exactly as it does. */
export function jupiterOnChainFloor(quotedOut: bigint, slippageBps: number): bigint {
  return (quotedOut * BigInt(10_000 - slippageBps) + 9_999n) / 10_000n;
}

/**
 * The arguments, read where Anchor reads them. THROWS on anything that cannot
 * be walked exactly: another instruction, an unknown step, a field running past
 * the end, or ANY byte after the last one.
 */
export function readJupiterRouteV2Args(data: Buffer): JupiterRouteV2Args {
  need(data, 0, 8);
  const disc = data.subarray(0, 8).toString("hex");
  const form = FORMS.get(disc);
  if (!form) throw new Error(`not a Jupiter route this server reads (${disc})`);
  let o = 8;
  let authorityId: number | null = null;
  if (form.shared) {
    need(data, o, 1);
    authorityId = data[o];
    o += 1;
  }
  need(data, o, 26);
  const inAmount = data.readBigUInt64LE(o);
  const quotedOut = data.readBigUInt64LE(o + 8);
  const slippageBps = data.readUInt16LE(o + 16);
  const platformFeeBps = data.readUInt16LE(o + 18);
  const positiveSlippageBps = data.readUInt16LE(o + 20);
  const count = data.readUInt32LE(o + 22);
  o += 26;
  if (slippageBps > 10_000) throw new Error(`impossible slippage (${slippageBps} bps)`);
  if (count === 0 || count > MAX_STEPS) throw new Error(`implausible route plan (${count} steps)`);
  const steps: JupiterStep[] = [];
  for (let i = 0; i < count; i++) {
    need(data, o, 1);
    const tag = data[o];
    o = skip({ defined: "Swap" }, data, o);
    need(data, o, 4); // bps, input_index, output_index
    steps.push({
      tag,
      dynamic: DYNAMIC_TAGS.has(tag),
      bps: data.readUInt16LE(o),
      inputIndex: data[o + 2],
      outputIndex: data[o + 3],
    });
    o += 4;
  }
  let attestation: Buffer | null = null;
  if (form.attested) {
    need(data, o, ATTESTATION_BYTES);
    attestation = data.subarray(o, o + ATTESTATION_BYTES);
    o += ATTESTATION_BYTES;
  }
  const left = data.length - o;
  if (left !== 0) {
    // `perHopSlippage` appends a count and ten bytes a step. It can only make a
    // swap stricter, but we never ask for it, so it does not belong here.
    const hops = left === 4 + 10 * count && data.readUInt32LE(o) === count;
    throw new Error(
      hops
        ? "route carries a per-hop limit list we did not ask for"
        : `route carries ${left} byte(s) after its arguments`
    );
  }
  return {
    kind: form.kind,
    shared: form.shared,
    authorityId,
    inAmount,
    quotedOut,
    slippageBps,
    platformFeeBps,
    positiveSlippageBps,
    steps,
    attestation,
    onChainFloor: jupiterOnChainFloor(quotedOut, slippageBps),
  };
}

/**
 * The same instruction with a lower slippage, so that the chain itself refuses
 * anything under `minOut`. Throws when the quote is already below it.
 *
 * Jupiter's builder takes one slippage before it knows its quote; the order's
 * own minimum is only known once the quote has been held against the market.
 */
export function withFloor(data: Buffer, minOut: bigint, maxSlippageBps: number): Buffer {
  const { shared, quotedOut } = readJupiterRouteV2Args(data);
  if (quotedOut < minOut) throw new Error(`the route quotes ${quotedOut}, less than the order's ${minOut}`);
  const room = Number(((quotedOut - minOut) * 10_000n) / quotedOut);
  const out = Buffer.from(data);
  out.writeUInt16LE(Math.min(room, maxSlippageBps), shared ? 25 : 24);
  return out;
}

export type JupiterAccountMeta = { pubkey: string; isSigner: boolean; isWritable: boolean };
export type JupiterInstruction = {
  programId: string;
  accounts: readonly JupiterAccountMeta[];
  data: Buffer;
};

export type JupiterRouteV2 = JupiterRouteV2Args & {
  accounts: {
    /** user_transfer_authority: the wallet that signs. */
    authority: string;
    source: string;
    /** Where the program pays the user. In route_v2 only when the steps agree. */
    destination: string;
    sourceMint: string;
    destinationMint: string;
    sourceTokenProgram: string;
    destinationTokenProgram: string;
    /** route_v2 slot 7: when it is there, ALL of the output goes to it. Absent
     *  (null here) is written as the Jupiter program's own address. */
    payout: string | null;
    eventAuthority: string;
    program: string;
    /** Shared form only: Jupiter's authority and its two token accounts. */
    programAuthority: string | null;
    programSource: string | null;
    programDestination: string | null;
    /** Not one of the IDL's named accounts: with a platform fee, the first
     *  account behind the fixed ones receives it. */
    feeAccount: string | null;
  };
  /** Everything behind the fixed accounts (and the fee account): the steps'. */
  stepAccounts: readonly JupiterAccountMeta[];
};

const OWN_FIXED = 10;
const SHARED_FIXED = 12;

/** The arguments plus the accounts by name. Reads; judges nothing. */
export function readJupiterRouteV2(ix: JupiterInstruction): JupiterRouteV2 {
  if (ix.programId !== JUPITER_V6_PROGRAM) throw new Error("not a Jupiter v6 instruction");
  const args = readJupiterRouteV2Args(ix.data);
  const fixed = args.shared ? SHARED_FIXED : OWN_FIXED;
  const behind = args.platformFeeBps > 0 ? fixed + 1 : fixed;
  if (ix.accounts.length <= behind) throw new Error("route names too few accounts");
  const at = (i: number) => ix.accounts[i].pubkey;
  const feeAccount = args.platformFeeBps > 0 ? at(fixed) : null;
  const accounts: JupiterRouteV2["accounts"] = args.shared
    ? {
        programAuthority: at(0),
        authority: at(1),
        source: at(2),
        programSource: at(3),
        programDestination: at(4),
        destination: at(5),
        sourceMint: at(6),
        destinationMint: at(7),
        sourceTokenProgram: at(8),
        destinationTokenProgram: at(9),
        eventAuthority: at(10),
        program: at(11),
        payout: null,
        feeAccount,
      }
    : {
        authority: at(0),
        source: at(1),
        destination: at(2),
        sourceMint: at(3),
        destinationMint: at(4),
        sourceTokenProgram: at(5),
        destinationTokenProgram: at(6),
        payout: at(7) === JUPITER_V6_PROGRAM ? null : at(7),
        eventAuthority: at(8),
        program: at(9),
        programAuthority: null,
        programSource: null,
        programDestination: null,
        feeAccount,
      };
  return { ...args, accounts, stepAccounts: ix.accounts.slice(behind) };
}

/** What the user agreed to. Every address is derived by US, never taken from
 *  the answer. */
export type JupiterRouteV2Order = {
  /** The wallet that signs and owns both token accounts. */
  owner: string;
  /** The user's own token accounts. For SOL: their wrapped-SOL account. */
  source: string;
  destination: string;
  sourceMint: string;
  destinationMint: string;
  sourceTokenProgram: string;
  destinationTokenProgram: string;
  /** Raw units: the most to spend, the least to receive. */
  maxIn: bigint;
  minOut: bigint;
  maxSlippageBps: number;
  /** The program pays SOL straight to the wallet instead of leaving wrapped SOL
   *  in `destination`. Must match the answer exactly, both ways. */
  nativeOut?: boolean;
  /** The platform fee that was agreed on. Left out: any fee at all is refused.
   *  An account of null: whoever's it is. The floor is what is left after it. */
  platformFee?: { bps: number; account: string | null };
  /** Whoever pays the network when it is not the user. They sign the whole
   *  transaction, so they are the one other signer a step may name. */
  paidBy?: string;
  /** We read the bought coin's mint and it has no transfer-fee extension.
   *  Needed only when a Token-2022 coin comes through Jupiter's own account:
   *  the program checks its floor BEFORE that last transfer. */
  destinationHasNoTransferFee?: boolean;
  /** Accept the "with attestation" forms. */
  allowAttested?: boolean;
  /** Accept Dynamic steps. Read WHAT THIS FILE CANNOT SEE first. */
  allowDynamic?: boolean;
};

function refuse(why: string): never {
  throw new Error(`Jupiter route refused: ${why}`);
}

/**
 * Refuse a Jupiter v6 instruction that could spend more, or return less, than
 * the order. Returns what was read when it passes. For route_v2 a pass here is
 * HALF the check: simulate too (WHAT THIS FILE CANNOT SEE).
 */
export function assertJupiterRouteV2(
  ix: JupiterInstruction,
  order: JupiterRouteV2Order
): JupiterRouteV2 {
  if (order.maxIn <= 0n || order.minOut <= 0n) refuse("the order has no amount or no minimum");
  if (!(order.maxSlippageBps >= 0 && order.maxSlippageBps < 10_000)) refuse("the order has no slippage limit");
  if (order.sourceMint === order.destinationMint) refuse("the order buys what it sells");

  const r = readJupiterRouteV2(ix);
  const a = r.accounts;

  if (r.attestation && !order.allowAttested) refuse("an attested form was not expected");
  if (!order.allowDynamic && r.steps.some((s) => s.dynamic)) {
    refuse("a Dynamic step lets the chain choose the venue after the check");
  }

  // ── the amounts ──
  if (r.inAmount === 0n) refuse("it spends nothing");
  if (r.inAmount > order.maxIn) refuse(`it spends ${r.inAmount}, more than the order's ${order.maxIn}`);
  if (r.slippageBps > order.maxSlippageBps) {
    refuse(`it allows ${r.slippageBps} bps slippage, more than the order's ${order.maxSlippageBps}`);
  }
  if (r.onChainFloor < order.minOut) {
    refuse(`the chain would accept ${r.onChainFloor} out, less than the order's ${order.minOut}`);
  }

  // ── the fees ──
  if (r.positiveSlippageBps !== 0) refuse(`it takes ${r.positiveSlippageBps} bps of a better price`);
  const feeBps = order.platformFee?.bps ?? 0;
  if (r.platformFeeBps !== feeBps) refuse(`it takes a ${r.platformFeeBps} bps platform fee, not ${feeBps}`);
  if (order.platformFee?.account && feeBps > 0 && a.feeAccount !== order.platformFee.account) {
    refuse("the platform fee goes to an account that is not ours");
  }
  // The steps' accounts begin with a venue's program, which nothing can write
  // to, so a writable account there is a fee account nobody agreed to. (Meteora
  // DLMM Pro names its own program AGAIN, marked writable, where an optional
  // account is absent, and a compiled message then marks it writable
  // everywhere.) The program refuses an extra account here too: 6027.
  const [first, ...rest] = r.stepAccounts;
  if (first.isWritable && !rest.some((m) => m.pubkey === first.pubkey)) {
    refuse("it names a fee account nobody expects");
  }

  // ── who signs, and whose accounts ──
  if (a.authority !== order.owner) refuse("somebody else would authorise the spend");
  if (!ix.accounts.some((m) => m.pubkey === order.owner && m.isSigner)) refuse("the user does not sign it");
  for (const m of ix.accounts) {
    if (m.isSigner && m.pubkey !== order.owner && m.pubkey !== order.paidBy) refuse(`${m.pubkey} would sign too`);
  }
  if (a.source !== order.source) refuse("it spends from another account");
  if (a.sourceMint !== order.sourceMint) refuse("it sells another coin");
  if (a.destinationMint !== order.destinationMint) refuse("it buys another coin");
  if (a.sourceTokenProgram !== order.sourceTokenProgram) refuse("the sold coin's token program is wrong");
  if (a.destinationTokenProgram !== order.destinationTokenProgram) {
    refuse("the bought coin's token program is wrong");
  }
  // The shared form logs under its event authority, or under the authority it
  // spends with: /build names the one, /order the other (2026-12-29).
  const logs = a.eventAuthority === JUPITER_EVENT_AUTHORITY || (r.shared && a.eventAuthority === a.programAuthority);
  if (!logs || a.program !== JUPITER_V6_PROGRAM) {
    refuse("Jupiter's own two accounts are not where they belong");
  }

  // ── where the money lands ──
  const steps = new Set(r.stepAccounts.map((m) => m.pubkey));
  if (r.shared) {
    const lands = order.nativeOut ? order.owner : order.destination;
    if (a.destination !== lands) refuse("it pays another account");
    const straight = a.programDestination === a.destination;
    if (!straight && order.destinationTokenProgram === TOKEN_2022_PROGRAM && !order.destinationHasNoTransferFee) {
      refuse("a transfer fee on the bought coin could come off after the minimum is checked");
    }
    // Jupiter spends from its own accounts here; the user's have no business in
    // a step, except one it names as its own: the source when the first step
    // spends it straight, the destination when the last one pays it straight.
    const spendsStraight = a.programSource === a.source;
    if ((steps.has(order.source) && !spendsStraight) || (steps.has(order.destination) && !straight)) {
      refuse("a step names the user's own token account");
    }
  } else {
    if (a.destination !== order.destination) refuse("it pays another account");
    if (a.payout !== (order.nativeOut ? order.owner : null)) {
      refuse(a.payout ? "it pays the output out to another account" : "it does not pay SOL to the wallet");
    }
    if (!steps.has(order.source) || !steps.has(order.destination)) {
      refuse("no step uses the user's own accounts");
    }
  }

  // ── the plan spends everything it takes, and ends in one coin ──
  const shares = new Map<number, number>();
  const made = new Set<number>([0]);
  for (const s of r.steps) {
    if (!made.has(s.inputIndex)) refuse("a step spends a coin no step has made");
    shares.set(s.inputIndex, (shares.get(s.inputIndex) ?? 0) + s.bps);
    made.add(s.outputIndex);
  }
  for (const [index, bps] of shares) {
    if (bps !== 10_000) refuse(`the plan spends ${bps} of 10000 parts of coin ${index}`);
  }
  if ([...made].filter((i) => !shares.has(i)).length !== 1) refuse("the plan leaves a coin behind on the way");

  return r;
}

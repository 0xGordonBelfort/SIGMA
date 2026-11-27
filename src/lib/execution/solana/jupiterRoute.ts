// Jupiter v6 `route` — where its arguments REALLY are.
//
// ══════════════════════════════════════════════════════════════════════════
//  WHY THIS FILE EXISTS
// ══════════════════════════════════════════════════════════════════════════
// The same-chain Relay guard (relay.ts) checks the arguments of the Jupiter
// `route` instruction a stock buy signs — in_amount, quoted_out_amount,
// slippage_bps, platform_fee_bps — because they are what the CHAIN enforces
// long after any simulation: quoted_out × (1 − slippage) is the on-chain
// minimum the user is protected by.
//
// They used to be read from the LAST 19 bytes of the instruction. Jupiter is
// an Anchor program, and Anchor reads arguments right after route_plan and
// IGNORES trailing bytes. So a response could carry real arguments with a
// zero floor (quoted_out = 1, slippage 100%) and append a harmless-looking
// copy for the guard to read — verified by simulation on 2026-11-24 (review
// of PR "stock spot buy"): the guard passed, the swap would have executed
// with no floor at all.
//
// So the arguments are located where Anchor locates them: route_plan is
// walked step by step (each step is a `Swap` enum variant, then percent,
// input_index, output_index), and NOTHING may follow the arguments.
//
// ── THE LAYOUT IS JUPITER'S OWN ──
// TYPES below is the `Swap` enum and every type it references, extracted
// from Jupiter v6's on-chain IDL (program JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4,
// IDL account C88XWfp26heEmDkmfSzeXP7Fd7GQJ2j9dDTUsyiZbUTa), read 2026-11-24 —
// 211 variants. Two tags live routes use are newer
// than that IDL; their widths were measured (EXTRA_SWAP_TAGS). Every one of
// the 194 Relay same-chain routes measured that day walks to an exact end.
//
// ── FAIL CLOSED ──
// A tag this table does not know is REFUSED, not skipped by a guess: a wrong
// width would read the arguments from the wrong place, which is the bug this
// file exists to close. The cost is a refused route when Jupiter adds an AMM;
// the fix is to refresh TYPES from the on-chain IDL.

export type BorshTy =
  | string
  | { defined: string }
  | { option: BorshTy }
  | { vec: BorshTy }
  | { array: [BorshTy, number] };
type BorshDef = { enum: BorshTy[][] } | { struct: BorshTy[] };

const TYPES: Record<string, BorshDef> = {"Swap":{"enum":[[],[],[],[],[],[],[],[],["bool"],[],[],[],[{"defined":"Side"}],[],[],[{"defined":"Side"}],[{"defined":"Side"}],["bool"],["bool"],[],[],["bool"],[],["bool"],[{"defined":"Side"}],[],[],[{"defined":"Side"}],[{"defined":"Side"}],["u64","u64"],[],[],[],["u32"],[],[],[],[],[],[{"defined":"Side"}],[],["u32"],["u8","bool","bool"],["u8","u8","u32","u32"],["u8","u32"],["u8","u32"],[],["bool",{"option":{"defined":"RemainingAccountsInfo"}}],[],[],[],[],[],[],[],[],[],[],["bool"],[],["bool"],["bool"],[],[],[{"defined":"Side"}],[],[],[],[],[],[],["u8","u8"],[],[],[],[{"defined":"RemainingAccountsInfo"}],[],[],[],[],[],["u64"],["u64"],[],[],[{"defined":"Side"}],["bool","u8"],["u64","bool"],[],[{"defined":"Side"}],[],[],[],[],["bool"],["bool"],[],[],[],[],[],[],[],["bool",{"option":{"defined":"RemainingAccountsInfo"}}],["bool"],[],["bool"],[{"defined":"Side"}],[],[],[{"defined":"Side"}],[{"vec":{"defined":"CandidateSwap"}},{"option":"u8"}],[],[],[],[],[{"defined":"Side"}],["bool"],["u64","bool"],["bool"],[{"defined":"Side"},"bytes"],["bool"],["u128"],[{"array":["u64",5]},"u64"],[],[{"defined":"Side"}],[{"defined":"Side"},"u64","u64"],["bool"],[],["bool"],[],[],[{"defined":"HyloSwapType"}],[],[],["u8","u8","u32","u32"],["bool"],[],[],[],[],["bool"],[],[],[],["bool"],[{"vec":{"defined":"CandidateSwapWithBps"}},"u8","u8"],[],[],[],[],["bool"],["bool"],["bool"],[],[{"defined":"BisonFiPredictSide"},"bool"],[],["u64","bool"],[],["u64"],["bool"],[{"defined":"Side"},"u32"],["bool"],[],["bool"],["bool"],["bool"],["bool","bool"],["bool"],[],["u8"],[{"defined":"SanctumSolsSwapType"}],[{"defined":"HyloSwapType"}],[],[{"defined":"Side"}],[],[],["bool"],[{"defined":"Side"}],[],[],["bool"],[{"defined":"PerenaTrancheKind"}],[{"defined":"PerenaTrancheKind"},{"option":"u8"}],["bool"],["u64",{"array":["u8",32]},{"array":["u8",16]},"bool"],["u64","u64",{"array":["u8",32]},{"array":["u8",16]},"bool"],["bool","bool"],[],["bool"],["u64","u64","u64","u64",{"array":["u8",32]},{"array":["u8",16]},"bool"],["bool","bool"],["bool"],["bool"],["bool"],[],["bool"],[{"defined":"Side"}],[],["bool"],[],[],[],["bool"],["bool"],["bool"],["bool"],["u128"],[{"defined":"Side"}],[{"defined":"Side"}],[{"defined":"RemainingAccountsInfo"}]]},"Side":{"enum":[[],[]]},"RemainingAccountsInfo":{"struct":[{"vec":{"defined":"RemainingAccountsSlice"}}]},"CandidateSwap":{"enum":[["u64","bool"],[{"defined":"Side"}],["u64","bool"],[],[],["bool"],[],["bool"],["bool"],["bool"],["bool",{"option":{"defined":"RemainingAccountsInfo"}}],[],["bool"],[],[{"defined":"Side"}],["u64",{"array":["u8",32]},{"array":["u8",16]},"bool"],["u64","u64",{"array":["u8",32]},{"array":["u8",16]},"bool"],["u64","u64","u64","u64",{"array":["u8",32]},{"array":["u8",16]},"bool"],[],["bool"],["bool"],["bool"],[{"defined":"Side"}]]},"HyloSwapType":{"enum":[[],[],[],[],[],[],[],[]]},"CandidateSwapWithBps":{"struct":[{"defined":"CandidateSwap"},"u32"]},"BisonFiPredictSide":{"enum":[[],[]]},"SanctumSolsSwapType":{"enum":[[],[],[]]},"PerenaTrancheKind":{"enum":[[],[]]},"RemainingAccountsSlice":{"struct":["u8","u8"]}};

/** Swap tags newer than the IDL above, with their measured field layouts. */
const EXTRA_SWAP_TAGS: Record<number, BorshTy[]> = { 212: [], 213: ["u8"] };

const PRIM: Record<string, number> = {
  bool: 1, u8: 1, i8: 1, u16: 2, i16: 2, u32: 4, i32: 4,
  u64: 8, i64: 8, u128: 16, i128: 16, pubkey: 32,
};

/** A route plan longer than this is not something Relay builds. */
const MAX_STEPS = 32;

function need(b: Buffer, o: number, n: number): void {
  if (o + n > b.length) throw new Error("route data ends inside a field");
}

function skip(ty: BorshTy, b: Buffer, o: number): number {
  if (typeof ty === "string") {
    if (ty === "bytes" || ty === "string") {
      need(b, o, 4);
      const n = b.readUInt32LE(o);
      need(b, o + 4, n);
      return o + 4 + n;
    }
    const w = PRIM[ty];
    if (w === undefined) throw new Error(`unknown primitive ${ty}`);
    need(b, o, w);
    return o + w;
  }
  if ("defined" in ty) {
    const def = TYPES[ty.defined];
    if (!def) throw new Error(`unknown type ${ty.defined}`);
    if ("enum" in def) {
      need(b, o, 1);
      const variant = def.enum[b[o]];
      if (!variant) throw new Error(`unknown ${ty.defined} variant ${b[o]}`);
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
    const flag = b[o];
    if (flag === 0) return o + 1;
    if (flag !== 1) throw new Error("malformed option flag");
    return skip(ty.option, b, o + 1);
  }
  if ("vec" in ty) {
    need(b, o, 4);
    const n = b.readUInt32LE(o);
    if (n > 1024) throw new Error("implausible vec length");
    let p = o + 4;
    for (let i = 0; i < n; i++) p = skip(ty.vec, b, p);
    return p;
  }
  let p = o;
  for (let i = 0; i < ty.array[1]; i++) p = skip(ty.array[0], b, p);
  return p;
}

export type JupiterRouteArgs = {
  inAmount: bigint;
  quotedOutAmount: bigint;
  slippageBps: number;
  platformFeeBps: number;
};

/**
 * The arguments of a Jupiter v6 `route` instruction, read where Anchor reads
 * them. `data` must already be known to start with the `route`
 * discriminator. THROWS on anything it cannot walk exactly — an unknown swap
 * tag, a field running past the end, or ANY byte after the arguments.
 */
export function readJupiterRouteArgs(data: Buffer): JupiterRouteArgs {
  let o = 8; // discriminator
  need(data, o, 4);
  const steps = data.readUInt32LE(o);
  o += 4;
  if (steps === 0 || steps > MAX_STEPS) throw new Error(`implausible route plan (${steps} steps)`);
  const swapEnum = TYPES.Swap;
  if (!("enum" in swapEnum)) throw new Error("Swap layout missing");
  for (let i = 0; i < steps; i++) {
    need(data, o, 1);
    const tag = data[o];
    if (tag < swapEnum.enum.length) {
      o = skip({ defined: "Swap" }, data, o);
    } else if (EXTRA_SWAP_TAGS[tag]) {
      o += 1;
      for (const f of EXTRA_SWAP_TAGS[tag]) o = skip(f, data, o);
    } else {
      throw new Error(`unknown Jupiter swap tag ${tag}`);
    }
    need(data, o, 3); // percent, input_index, output_index
    o += 3;
  }
  if (o + 19 !== data.length) {
    throw new Error(
      `route carries ${data.length - o - 19} byte(s) after its arguments`
    );
  }
  return {
    inAmount: data.readBigUInt64LE(o),
    quotedOutAmount: data.readBigUInt64LE(o + 8),
    slippageBps: data.readUInt16LE(o + 16),
    platformFeeBps: data.readUInt8(o + 18),
  };
}

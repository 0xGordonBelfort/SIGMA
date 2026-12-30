// The reader of Jupiter's swap (jupiterRouteV2.ts) against real answers.
//
// jupiterRouteV2.answers.json holds two ordinary ones (2026-12-29, for a random
// address), one of each form, and the data of two that must be refused as they
// are. Every address expected here is derived from the ORDER, never taken from
// the answer, and every tampered copy has to be refused for the right reason: a
// refusal for another one would hide a hole.
//
// Run: npx tsx src/lib/execution/solana/jupiterRouteV2.check.ts

import { readFileSync } from "node:fs";
import {
  AddressLookupTableAccount,
  PublicKey,
  TransactionInstruction,
  TransactionMessage,
} from "@solana/web3.js";
import {
  getAssociatedTokenAddressSync,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
} from "@solana/spl-token";
import {
  assertJupiterRouteV2,
  JUPITER_V6_PROGRAM,
  jupiterOnChainFloor,
  readJupiterRouteV2Args,
  withFloor,
  type JupiterAccountMeta,
  type JupiterInstruction,
  type JupiterRouteV2Order,
} from "./jupiterRouteV2";
import { USDC_MINT } from "./venues";

type Answer = {
  taker: string;
  inputMint: string;
  outputMint: string;
  amount: string;
  slippageBps: number;
  outAmount: string;
  otherAmountThreshold: string;
  data: string;
  accounts: string[];
};
const answers = JSON.parse(
  readFileSync(new URL("./jupiterRouteV2.answers.json", `file://${__filename}`), "utf8")
) as Record<"own" | "shared", Answer> & Record<"dynamic" | "perHop", { data: string }>;

const NVDA = "Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh"; // Token-2022
const STRANGER = "BmFdpraQhkiDQE6SnfG5omcA1VwzqfXrwtNYBwWTymy6";
const OTHER_COIN = "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN";

const programOf = (mint: string) => (mint === NVDA ? TOKEN_2022_PROGRAM_ID : TOKEN_PROGRAM_ID);
const accountOf = (mint: string, owner: string, program = programOf(mint)) =>
  getAssociatedTokenAddressSync(new PublicKey(mint), new PublicKey(owner), true, program).toBase58();

/** What the server knows: the order. Its minimum is the strictest a caller
 *  could ask of this answer. */
const orderOf = (a: Answer): JupiterRouteV2Order => ({
  owner: a.taker,
  source: accountOf(a.inputMint, a.taker),
  destination: accountOf(a.outputMint, a.taker),
  sourceMint: a.inputMint,
  destinationMint: a.outputMint,
  sourceTokenProgram: programOf(a.inputMint).toBase58(),
  destinationTokenProgram: programOf(a.outputMint).toBase58(),
  maxIn: BigInt(a.amount),
  minOut: BigInt(a.otherAmountThreshold),
  maxSlippageBps: a.slippageBps,
});
const swapOf = (a: Answer): JupiterInstruction => ({
  programId: JUPITER_V6_PROGRAM,
  accounts: a.accounts.map((line) => {
    const [pubkey, ...flags] = line.split(" ");
    return { pubkey, isSigner: flags.includes("s"), isWritable: flags.includes("w") };
  }),
  data: Buffer.from(a.data, "hex"),
});

let passed = 0;
const failed: string[] = [];
const say = (ok: boolean, what: string, got = "") => {
  if (ok) passed++;
  else {
    failed.push(what);
    console.log(`  FAIL ${what}${got ? `: ${got}` : ""}`);
  }
};
const refusal = (ix: JupiterInstruction, order: JupiterRouteV2Order): string | null => {
  try {
    assertJupiterRouteV2(ix, order);
    return null;
  } catch (e) {
    return (e as Error).message;
  }
};
/** A compiled message keeps one pair of flags for each address: signer or
 *  writable anywhere means everywhere. The verdict must be the same on both. */
const asInMessage = (ix: JupiterInstruction): JupiterInstruction => {
  const having = (flag: "isSigner" | "isWritable") => new Set(ix.accounts.filter((m) => m[flag]).map((m) => m.pubkey));
  const [signs, writes] = [having("isSigner"), having("isWritable")];
  return { ...ix, accounts: ix.accounts.map((m) => ({ pubkey: m.pubkey, isSigner: signs.has(m.pubkey), isWritable: writes.has(m.pubkey) })) };
};
const passes = (ix: JupiterInstruction, order: JupiterRouteV2Order, what: string) => {
  for (const one of [ix, asInMessage(ix)]) {
    const why = refusal(one, order);
    say(why === null, `${what}: should pass`, String(why));
  }
};
const refuses = (ix: JupiterInstruction, order: JupiterRouteV2Order, why: RegExp, what: string) => {
  for (const one of [ix, asInMessage(ix)]) {
    const got = refusal(one, order);
    say(got !== null && why.test(got), `${what}: should be refused (${why.source})`, got ?? "it was ACCEPTED");
  }
};

/* ───────────── ways of tampering ───────────── */

type Of = {
  ix: JupiterInstruction;
  order: JupiterRouteV2Order;
  shared: boolean;
  /** where each argument stands in the data */
  at: { in: number; out: number; slip: number; fee: number; pos: number; count: number };
  /** where each fixed account stands */
  slot: Record<string, number>;
  /** the first of the steps' accounts */
  tail: number;
};
function of(ix: JupiterInstruction, order: JupiterRouteV2Order): Of {
  const shared = ix.data.subarray(0, 8).toString("hex") === "d19853937cfed8e9";
  const s = shared ? 1 : 0;
  return {
    ix,
    order,
    shared,
    at: { in: 8 + s, out: 16 + s, slip: 24 + s, fee: 26 + s, pos: 28 + s, count: 30 + s },
    slot: shared
      ? { authority: 1, source: 2, programSource: 3, programDestination: 4, destination: 5, sourceMint: 6, destinationMint: 7, sourceTokenProgram: 8, destinationTokenProgram: 9, event: 10, program: 11 }
      : { authority: 0, source: 1, destination: 2, sourceMint: 3, destinationMint: 4, sourceTokenProgram: 5, destinationTokenProgram: 6, payout: 7, event: 8, program: 9 },
    tail: shared ? 12 : 10,
  };
}
const bytes = (c: Of, f: (d: Buffer) => Buffer | void): JupiterInstruction => {
  const d = Buffer.from(c.ix.data);
  return { ...c.ix, data: f(d) ?? d };
};
const metas = (c: Of, f: (a: JupiterAccountMeta[]) => JupiterAccountMeta[] | void): JupiterInstruction => {
  const a = c.ix.accounts.map((m) => ({ ...m }));
  return { ...c.ix, accounts: f(a) ?? a };
};
const put = (c: Of, slot: string, pubkey: string) => metas(c, (a) => { a[c.slot[slot]].pubkey = pubkey; });
const inSteps = (c: Of, from: string, to: string) => metas(c, (a) => { for (let i = c.tail; i < a.length; i++) if (a[i].pubkey === from) a[i].pubkey = to; });
const strangers = (mint: string) => accountOf(mint, STRANGER);
const feeAccount = (c: Of): JupiterAccountMeta => ({ pubkey: strangers(c.order.sourceMint), isSigner: false, isWritable: true });

/** The quote that puts the chain's floor exactly one unit under the order's. */
function quoteJustBelow(minOut: bigint, slip: number): bigint {
  let q = ((minOut - 1n) * 10_000n) / BigInt(10_000 - slip);
  while (jupiterOnChainFloor(q, slip) >= minOut) q--;
  return q;
}

const TAMPERS: Array<[what: string, make: (c: Of) => JupiterInstruction | null, why: RegExp]> = [
  // the amounts
  ["the floor one unit lower", (c) => bytes(c, (d) => { d.writeBigUInt64LE(quoteJustBelow(c.order.minOut, c.order.maxSlippageBps), c.at.out); }), /the chain would accept/],
  ["a quote of 0", (c) => bytes(c, (d) => { d.writeBigUInt64LE(0n, c.at.out); }), /the chain would accept 0 /],
  ["slippage 1 bps higher", (c) => bytes(c, (d) => { d.writeUInt16LE(c.order.maxSlippageBps + 1, c.at.slip); }), /bps slippage, more than/],
  ["slippage 100%", (c) => bytes(c, (d) => { d.writeUInt16LE(10_000, c.at.slip); }), /bps slippage, more than/],
  ["slippage above 100%", (c) => bytes(c, (d) => { d.writeUInt16LE(10_001, c.at.slip); }), /impossible slippage/],
  ["spends one unit more", (c) => bytes(c, (d) => { d.writeBigUInt64LE(c.order.maxIn + 1n, c.at.in); }), /it spends .* more than/],
  ["spends nothing", (c) => bytes(c, (d) => { d.writeBigUInt64LE(0n, c.at.in); }), /it spends nothing/],
  // the fees
  ["a platform fee", (c) => bytes(c, (d) => { d.writeUInt16LE(1, c.at.fee); }), /platform fee, not 0/],
  ["a fee account without a fee", (c) => metas(c, (a) => { a.splice(c.tail, 0, feeAccount(c)); }), /fee account nobody expects/],
  ["a share of a better price", (c) => bytes(c, (d) => { d.writeUInt16LE(1, c.at.pos); }), /bps of a better price/],
  // the bytes
  ["one byte appended", (c) => bytes(c, (d) => Buffer.concat([d, Buffer.from([0])])), /1 byte\(s\) after its arguments/],
  ["a second instruction appended", (c) => bytes(c, (d) => Buffer.concat([d, d])), /after its arguments/],
  ["the old route's discriminator", (c) => bytes(c, (d) => { Buffer.from("e517cb977ae3ad2a", "hex").copy(d); }), /not a Jupiter route this server reads/],
  ["an exact-out discriminator", (c) => bytes(c, (d) => { Buffer.from("9d8ab85215f4f324", "hex").copy(d); }), /not a Jupiter route this server reads/],
  ["the attested form", (c) => bytes(c, (d) => { Buffer.from(c.shared ? "252ef97ec9a238ca" : "a0752c34dc4d5140", "hex").copy(d); return Buffer.concat([d, Buffer.alloc(74, 7)]); }), /attested form was not expected/],
  // the plan
  ["a step this file does not know", (c) => bytes(c, (d) => { d[c.at.count + 4] = 230; }), /unknown Jupiter Swap tag 230/],
  ["no steps", (c) => bytes(c, (d) => { d.writeUInt32LE(0, c.at.count); }), /implausible route plan/],
  ["more steps than there are", (c) => bytes(c, (d) => { d.writeUInt32LE(d.readUInt32LE(c.at.count) + 1, c.at.count); }), /ends inside a field/],
  ["the last step spends one part less", (c) => bytes(c, (d) => { d.writeUInt16LE(d.readUInt16LE(d.length - 4) - 1, d.length - 4); }), /of 10000 parts of coin/],
  ["the last step spends a coin nobody made", (c) => bytes(c, (d) => { d[d.length - 2] = 99; }), /a coin no step has made/],
  // the accounts
  ["pays a stranger's token account", (c) => put(c, "destination", strangers(c.order.destinationMint)), /it pays another account/],
  ["pays a stranger in the steps only", (c) => (c.shared ? null : inSteps(c, c.order.destination, strangers(c.order.destinationMint))), /no step uses the user's own accounts/],
  ["spends from another account in the steps only", (c) => (c.shared ? null : inSteps(c, c.order.source, strangers(c.order.sourceMint))), /no step uses the user's own accounts/],
  ["the user's own account in a shared step", (c) => (c.shared ? metas(c, (a) => { a.push({ pubkey: c.order.source, isSigner: false, isWritable: true }); }) : null), /a step names the user's own token account/],
  ["pays the output out to a stranger", (c) => (c.shared ? null : put(c, "payout", STRANGER)), /pays the output out to another account/],
  ["pays the output out to the wallet, not agreed", (c) => (c.shared ? null : put(c, "payout", c.order.owner)), /pays the output out to another account/],
  ["a stranger authorises the spend", (c) => put(c, "authority", STRANGER), /somebody else would authorise/],
  ["the user does not sign", (c) => metas(c, (a) => { for (const m of a) m.isSigner = false; }), /the user does not sign it/],
  ["a second signer", (c) => metas(c, (a) => { a[a.length - 1] = { pubkey: STRANGER, isSigner: true, isWritable: false }; }), /would sign too/],
  ["spends from another account", (c) => put(c, "source", strangers(c.order.sourceMint)), /it spends from another account/],
  ["sells another coin", (c) => put(c, "sourceMint", OTHER_COIN), /it sells another coin/],
  ["buys another coin", (c) => put(c, "destinationMint", OTHER_COIN), /it buys another coin/],
  ["another token program for the sold coin", (c) => put(c, "sourceTokenProgram", STRANGER), /sold coin's token program/],
  ["another token program for the bought coin", (c) => put(c, "destinationTokenProgram", STRANGER), /bought coin's token program/],
  ["another event authority", (c) => put(c, "event", STRANGER), /Jupiter's own two accounts/],
  ["the user in the event authority's place", (c) => put(c, "event", c.order.owner), /Jupiter's own two accounts/],
  ["another program in its slot", (c) => put(c, "program", STRANGER), /Jupiter's own two accounts/],
  ["another program altogether", (c) => ({ ...c.ix, programId: STRANGER }), /not a Jupiter v6 instruction/],
  ["no accounts for the steps", (c) => metas(c, (a) => a.slice(0, c.tail)), /too few accounts/],
];

/* ───────────── the two real answers ───────────── */

for (const name of ["own", "shared"] as const) {
  const answer = answers[name];
  const ix = swapOf(answer);
  const order = orderOf(answer);
  const c = of(ix, order);
  say(c.shared === (name === "shared"), `${name}: is of that form`);
  passes(ix, order, name);

  const read = assertJupiterRouteV2(ix, order);
  say(read.inAmount === BigInt(answer.amount), `${name}: spends what was asked`);
  say(read.quotedOut === BigInt(answer.outAmount), `${name}: quotes what the answer says`);
  say(read.onChainFloor === BigInt(answer.otherAmountThreshold), `${name}: the chain's floor is the answer's own`);

  // the order's own limits, one unit too tight
  refuses(ix, { ...order, minOut: order.minOut + 1n }, /the chain would accept/, `${name}: a minimum one unit higher`);
  refuses(ix, { ...order, maxIn: order.maxIn - 1n }, /it spends .* more than/, `${name}: an order one unit smaller`);
  refuses(ix, { ...order, maxSlippageBps: order.maxSlippageBps - 1 }, /bps slippage, more than/, `${name}: slippage 1 bps tighter`);
  refuses(ix, { ...order, owner: STRANGER }, /somebody else would authorise/, `${name}: another user's order`);
  refuses(ix, { ...order, minOut: 0n }, /no amount or no minimum/, `${name}: an order without a minimum`);
  refuses(ix, { ...order, maxSlippageBps: 10_000 }, /no slippage limit/, `${name}: an order without a slippage limit`);
  refuses(ix, { ...order, destinationMint: order.sourceMint }, /buys what it sells/, `${name}: an order that buys what it sells`);

  for (const [what, make, why] of TAMPERS) {
    const bad = make(c);
    if (bad) refuses(bad, order, why, `${name}: ${what}`);
  }
  let cut = 0;
  for (let n = 0; n < ix.data.length; n++) if (refusal({ ...ix, data: ix.data.subarray(0, n) }, order) !== null) cut++;
  say(cut === ix.data.length, `${name}: every truncation is refused`, `${cut} of ${ix.data.length}`);

  // our own fee, once there is an account for it
  const fee = { bps: 70, account: strangers(order.sourceMint) };
  const paying = { ...metas(c, (a) => { a.splice(c.tail, 0, feeAccount(c)); }), data: bytes(c, (d) => { d.writeUInt16LE(70, c.at.fee); }).data };
  passes(paying, { ...order, platformFee: fee }, `${name}: a fee we asked for`);
  refuses(paying, order, /70 bps platform fee, not 0/, `${name}: the same fee, not asked for`);
  refuses(paying, { ...order, platformFee: { ...fee, account: order.source } }, /goes to an account that is not ours/, `${name}: our fee paid elsewhere`);
  refuses(ix, { ...order, platformFee: fee }, /0 bps platform fee, not 70/, `${name}: our fee is missing`);
  // or somebody else's, who pays the network for the user
  passes(paying, { ...order, platformFee: { bps: 70, account: null } }, `${name}: a fee agreed on, whoever's account it goes to`);
  refuses(paying, { ...order, platformFee: { bps: 69, account: null } }, /70 bps platform fee, not 69/, `${name}: the same, and more than was agreed`);

  if (c.shared) {
    // finished orders of this form log under the authority they spend with
    passes(put(c, "event", ix.accounts[0].pubkey), order, `${name}: its own authority twice`);
    // and some spend straight from the user's account
    const straight = metas(c, (a) => { const theirs = a[c.slot.programSource].pubkey; for (const m of a) if (m.pubkey === theirs) m.pubkey = order.source; });
    passes(straight, order, `${name}: the first step spends the user's own account`);
    refuses(put({ ...c, ix: straight }, "programSource", strangers(order.sourceMint)), order, /a step names the user's own token account/, `${name}: the same, and Jupiter names another source`);
  }

  // through a message and back, as it is signed
  const table = new AddressLookupTableAccount({
    key: new PublicKey(STRANGER),
    state: { deactivationSlot: 2n ** 64n - 1n, lastExtendedSlot: 0, lastExtendedSlotStartIndex: 0, addresses: ix.accounts.slice(3).map((m) => new PublicKey(m.pubkey)) },
  });
  const message = new TransactionMessage({
    payerKey: new PublicKey(order.owner),
    recentBlockhash: STRANGER,
    instructions: [new TransactionInstruction({ programId: new PublicKey(ix.programId), keys: ix.accounts.map((m) => ({ ...m, pubkey: new PublicKey(m.pubkey) })), data: ix.data })],
  }).compileToV0Message([table]);
  const [back] = TransactionMessage.decompile(message, { addressLookupTableAccounts: [table] }).instructions;
  passes(
    { programId: back.programId.toBase58(), accounts: back.keys.map((k) => ({ ...k, pubkey: k.pubkey.toBase58() })), data: Buffer.from(back.data) },
    order,
    `${name}: read back from the message`
  );
}

/* ───────────── answers that are never signed as they come ───────────── */

{
  const ix = swapOf(answers.own);
  const order = orderOf(answers.own);
  const c = of(ix, order);
  const dynamic = { ...ix, data: Buffer.from(answers.dynamic.data, "hex") };
  refuses(dynamic, order, /a Dynamic step/, "a step that picks its venue when it lands");
  passes(dynamic, { ...order, minOut: 1n, allowDynamic: true }, "the same, allowed");
  refuses({ ...ix, data: Buffer.from(answers.perHop.data, "hex") }, order, /per-hop limit list/, "limits for every hop");

  // SOL paid straight to the wallet
  const wallet = put(c, "payout", order.owner);
  passes(wallet, { ...order, nativeOut: true }, "SOL to the wallet, agreed");
  refuses(ix, { ...order, nativeOut: true }, /does not pay SOL to the wallet/, "SOL to the wallet was agreed and does not come");

  // whoever pays the network signs as well, and nobody beside them
  const signs = (pubkey: string) => metas(c, (a) => { a[a.length - 1] = { pubkey, isSigner: true, isWritable: true }; });
  passes(signs(STRANGER), { ...order, paidBy: STRANGER }, "a step names the wallet that pays the network");
  refuses(signs(OTHER_COIN), { ...order, paidBy: STRANGER }, /would sign too/, "and another one that signs");
  refuses(put(c, "authority", STRANGER), { ...order, paidBy: STRANGER }, /somebody else would authorise/, "the wallet that pays authorises the spend");
}
{
  // Token-2022's transfer fee comes off after the program has checked its floor
  // when the output passes through Jupiter's own account.
  const c = of(swapOf(answers.shared), orderOf(answers.shared));
  const theirs = accountOf(c.order.destinationMint, c.order.owner, TOKEN_2022_PROGRAM_ID);
  const order = { ...c.order, destinationTokenProgram: TOKEN_2022_PROGRAM_ID.toBase58(), destination: theirs };
  const straight = metas(c, (a) => {
    for (const m of a) if (m.pubkey === c.order.destination) m.pubkey = theirs;
    a[c.slot.destinationTokenProgram].pubkey = TOKEN_2022_PROGRAM_ID.toBase58();
    a[c.slot.programDestination].pubkey = theirs;
  });
  const detour = metas({ ...c, ix: straight }, (a) => { a[c.slot.programDestination].pubkey = strangers(c.order.destinationMint); for (let i = c.tail; i < a.length; i++) if (a[i].pubkey === theirs) a[i].pubkey = strangers(c.order.destinationMint); });
  passes(straight, order, "a coin with a transfer fee, paid straight");
  refuses(detour, order, /could come off after the minimum is checked/, "a coin with a transfer fee, through another account");
  passes(detour, { ...order, destinationHasNoTransferFee: true }, "the same for a coin without a transfer fee");
}

/* ───────────── plans no answer has shown yet ───────────── */

{
  const order = orderOf(answers.own);
  const c = of(swapOf(answers.own), order);
  const plan = (...steps: number[][]) =>
    bytes(c, (d) => {
      const n = Buffer.alloc(4);
      n.writeUInt32LE(steps.length);
      return Buffer.concat([d.subarray(0, c.at.count), n, ...steps.map((s) => Buffer.from(s))]);
    });
  const step = (bps: number, from: number, to: number, kind = [0]) => [...kind, bps & 255, bps >> 8, from, to];
  passes(plan(step(10_000, 0, 1, [8, 1])), order, "a yes-or-no that is yes");
  refuses(plan(step(10_000, 0, 1, [8, 2])), order, /malformed bool/, "a yes-or-no that is neither");
  passes(plan(step(10_000, 0, 1, [47, 0, 1, 1, 0, 0, 0, 5, 6])), order, "a list with one entry");
  refuses(plan(step(10_000, 0, 1, [47, 0, 1, 255, 255, 255, 255, 5, 6])), order, /implausible list length/, "a list of four billion");
  passes(plan(step(5_000, 0, 1), step(5_000, 0, 1)), order, "two halves into one coin");
  passes(plan(step(10_000, 0, 1), step(10_000, 1, 2)), order, "two steps in a row");
  refuses(plan(step(5_000, 0, 1), step(5_000, 0, 2)), order, /leaves a coin behind/, "two halves into two coins");
  refuses(plan(step(10_000, 1, 2), step(10_000, 0, 1)), order, /no step has made/, "two steps in the wrong order");
  refuses(plan(step(10_000, 0, 0)), order, /leaves a coin behind/, "a circle");
  const row = (n: number) => plan(...Array.from({ length: n }, (_, i) => step(10_000, i, i + 1)));
  passes(row(32), order, "32 steps");
  refuses(row(33), order, /implausible route plan/, "33 steps");
}

/* ───────────── the floor ───────────── */

for (const [quoted, slip, floor] of [[10_000n, 100, 9_900n], [10_001n, 100, 9_901n], [1n, 9_999, 1n], [1n, 10_000, 0n], [0n, 0, 0n]] as const) {
  say(jupiterOnChainFloor(quoted, slip) === floor, `the floor of ${quoted} at ${slip} bps is ${floor}, rounded up`);
}
for (const name of ["own", "shared"] as const) {
  const d = Buffer.from(answers[name].data, "hex");
  const quoted = BigInt(answers[name].outAmount);
  // For every minimum the chain has to insist on at least that much, and on no
  // more than one part in ten thousand above it.
  let kept = true;
  for (let bps = 0; bps <= 600; bps += 7) {
    const minOut = (quoted * BigInt(10_000 - bps)) / 10_000n - 3n;
    const read = readJupiterRouteV2Args(withFloor(d, minOut, 10_000));
    if (read.onChainFloor < minOut || read.onChainFloor > minOut + quoted / 10_000n + 1n) kept = false;
  }
  say(kept, `${name}: the floor written is the order's own`);
  const capped = readJupiterRouteV2Args(withFloor(d, 1n, 35));
  say(capped.slippageBps === 35, `${name}: and never looser than the slippage allowed`, String(capped.slippageBps));
  say(capped.quotedOut === quoted && capped.inAmount === BigInt(answers[name].amount), `${name}: and nothing else is touched`);
  const over = (() => { try { withFloor(d, quoted + 1n, 100); return null; } catch (e) { return (e as Error).message; } })();
  say(/less than the order's/.test(over ?? ""), `${name}: a quote below the order's minimum is refused`, String(over));
}

/* ───────────── the known limit ───────────── */
// A route whose fixed accounts are honest, whose step pays a stranger, and which
// names the user's own account once more at the end: this reader ACCEPTS it. Only
// running it shows where the money goes (spendBound.ts). If this ever starts to
// fail, the header of jupiterRouteV2.ts is out of date.
{
  const c = of(swapOf(answers.own), orderOf(answers.own));
  const theft = inSteps(c, c.order.destination, strangers(c.order.destinationMint));
  passes({ ...theft, accounts: [...theft.accounts, { pubkey: c.order.destination, isSigner: false, isWritable: true }] }, c.order, "the known limit");
}

say(USDC_MINT === answers.own.inputMint, "the answers are for dollars");
console.log(`${passed} passed, ${failed.length} failed`);
if (failed.length > 0) process.exit(1);

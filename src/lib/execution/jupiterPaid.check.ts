// Orders whose network fee Jupiter pays, on a made-up order desk and a made-up
// Solana (solana/stage.ts).
//
// The transaction comes finished, so everything depends on reading it. Whatever
// may be signed is then RUN, and the wallet has to end up with what the order
// said and not one lamport less. Every way it could take something, or bring
// less, has to end without a transaction. What Jupiter says of a signed one is
// believed as far as it can be proven.
//
// The pretend desk writes them the way the real one did on 2026-12-29. Five of
// those are in jupiterPaid.answers.json as they came, asked for public pools'
// accounts and never signed, and have to be read as well.
//
// Run: npx tsx src/lib/execution/jupiterPaid.check.ts

import { readFileSync } from "node:fs";
import {
  type AddressLookupTableAccount,
  ComputeBudgetProgram,
  Keypair,
  PublicKey,
  SystemProgram,
  TransactionMessage,
  VersionedTransaction,
} from "@solana/web3.js";
import { TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID } from "@solana/spl-token";
import bs58 from "bs58";
import { landPaid } from "@/lib/execution/jupiterPaid";
import { solToReceive } from "@/lib/execution/solana/holding";
import { amountOf, RENT, run, walletAccount, type Account, type World } from "@/lib/execution/solana/imitation";
import { checkSurroundings, readSwap } from "@/lib/execution/solana/jupiterChecks";
import { RouteWouldFailError } from "@/lib/execution/solana/spendBound";
import {
  accountOf,
  asked,
  chain,
  close,
  COIN,
  desk,
  fresh,
  GAS,
  having,
  held,
  ix,
  JUPITER,
  jupiter,
  key,
  lookup,
  meta,
  open,
  OWNER,
  raise,
  send,
  SIGNER,
  STOCK,
  STRANGER,
  tables,
  u64,
  USDC,
  VENUE_PROGRAM,
  WSOL,
  type Answer,
  type Desk,
  type Order,
} from "@/lib/execution/solana/stage";
import { RoutePreflightUnavailableError, UnsafeRouteError, type TradeIntent } from "@/lib/execution/types";

const order = (sell: PublicKey, buy: PublicKey, raw: bigint, slippageBps = 2_000): TradeIntent => ({
  userId: "somebody",
  sell: { chain: "solana", token: sell.toBase58(), decimals: 6, amountRaw: raw },
  buy: { chain: "solana", token: buy.toBase58(), decimals: 6 },
  slippageBps,
  recipient: OWNER.toBase58(),
  sender: OWNER.toBase58(),
  outsideCoin: true,
});
const buyCoin = order(USDC, COIN, 25_000_000n);
const buyStock = order(USDC, STOCK, 25_000_000n);
const buySol = order(USDC, WSOL, 25_000_000n);
const sellCoin = order(COIN, USDC, 8_000_000_000n);

let passed = 0;
const failed: string[] = [];
const say = (ok: boolean, what: string, got: unknown = "") => {
  if (ok) passed++;
  else failed.push(what);
  console.log(`${ok ? "  ok  " : "  FAIL"} ${what}${ok ? "" : `: ${String(got)}`}`);
};
const ceil = (n: bigint, d: bigint) => (n + d - 1n) / d;

/** $100, and nothing that could pay the network. */
const broke = (...more: Array<[PublicKey, Account | null]>): World => having([OWNER, null], ...more);
const coins: [PublicKey, Account] = [accountOf(COIN), held(COIN, 9_000_000_000n)];

async function main() {
  await raise();
  delete process.env.JUPITER_API_KEY;
  console.warn = () => {}; // the rail notes a refused route; the stories below make many
  const { JupiterProvider } = await import("@/lib/execution/jupiter");
  const rail = new JupiterProvider();
  const make = async (o: TradeIntent) => {
    const quote = await rail.quote(o);
    if (!quote) throw new Error("no quote");
    return { quote, route: await rail.build(o, quote) };
  };
  const attempt = (o: TradeIntent): Promise<Error | null> => make(o).then(() => null, (e: Error) => e);
  const read = (payload: string) => VersionedTransaction.deserialize(Buffer.from(payload.slice(2), "hex"));
  const holds = (w: World, mint: PublicKey) => amountOf(w.get(accountOf(mint).toBase58()));
  const sol = (w: World, who = OWNER) => w.get(who.toBase58())?.lamports ?? 0n;

  /* ───────────── may be signed ───────────── */
  console.log("\nmay be signed, and does what the order says");
  const stories: Array<[string, TradeIntent, World?, Partial<Desk>?]> = [
    ["a coin is bought, its account opened for it", buyCoin],
    ["a coin is bought by somebody who has it", buyCoin, broke(coins)],
    ["a stock is bought", buyStock],
    ["all the dollars there are go into a stock", order(USDC, STOCK, 100_000_000n)],
    ["a coin is bought by way of SOL", buyCoin, undefined, { overSol: true }],
    ["a coin is bought by way of SOL, by somebody with wrapped SOL", buyCoin, broke([accountOf(WSOL), held(WSOL, 7_000n, { lamports: RENT + 7_000n })]), { overSol: true }],
    ["SOL is bought", buySol],
    ["SOL is bought by somebody with wrapped SOL", buySol, broke([accountOf(WSOL), held(WSOL, 7_000n, { lamports: RENT + 7_000n })])],
    ["SOL is bought by somebody with a little of it", buySol, having([OWNER, walletAccount(500_000n)])],
    ["a coin is sold", sellCoin, broke(coins)],
    ["a coin is sold by somebody without a dollar account", sellCoin, broke(coins, [accountOf(USDC), null])],
    ["a stock is sold", order(STOCK, USDC, 17_000_000n), broke([accountOf(STOCK), held(STOCK, 17_000_000n)])],
    ["it takes nothing for paying", buyCoin, undefined, { takes: 0 }],
    ["it takes a lot for it", buyCoin, undefined, { takes: 450 }],
  ];
  for (const [what, o, w = broke(), how] of stories) {
    fresh(w);
    Object.assign(desk, how);
    let written = "";
    let number: string | undefined;
    desk.retouch = (a) => { written = a.transaction; number = a.requestId; };
    try {
      const { quote, route } = await make(o);
      const tx = read(route.payload);
      const [sell, buy] = [new PublicKey(o.sell.token), new PublicKey(o.buy.token)];
      const { after, err, logs } = run(chain.world, tx, tables());
      const floor = ceil(quote.estimatedOutRaw * 9_950n, 10_000n);
      const wrong: string[] = [];
      const want = (ok: boolean, why: string) => { if (!ok) wrong.push(why); };
      want(err === null, `it fails: ${JSON.stringify(err)} ${logs}`);
      want(quote.sol === null, "nobody is told that the network is paid for");
      want(route.payload === `0x${Buffer.from(written, "base64").toString("hex")}`, "it is not what Jupiter wrote, to the byte");
      want(route.providerOrderId === number && !!number, "Jupiter's number for it is not kept");
      want(tx.message.header.numRequiredSignatures === 2 && tx.message.staticAccountKeys[0].equals(GAS) && tx.message.staticAccountKeys[1].equals(OWNER), "it is not Jupiter who pays, or not the user who signs");
      want(route.actualInRaw === o.sell.amountRaw && route.minReceiveRaw === floor, `it sells ${route.actualInRaw}, its floor is ${route.minReceiveRaw}, not ${floor}`);
      want(route.lastValidBlockHeight === 5_150n, `it is over at ${route.lastValidBlockHeight}`);
      // what the wallet has afterwards
      want(holds(chain.world, sell) - holds(after, sell) === o.sell.amountRaw, "it does not take what was sold");
      const wrapped = chain.world.get(accountOf(WSOL).toBase58())?.lamports ?? 0n;
      const unwraps = how?.overSol || buy.equals(WSOL) ? wrapped : 0n;
      want(sol(after) === sol(chain.world) + unwraps + (buy.equals(WSOL) ? quote.estimatedOutRaw : 0n), `their SOL is ${sol(after)}`);
      if (!buy.equals(WSOL)) want(holds(after, buy) - holds(chain.world, buy) === quote.estimatedOutRaw, "the bought coin is not there");
      // and whoever pays does not gain by it
      want(sol(after, GAS) < sol(chain.world, GAS), "the wallet that pays has more than before");
      // what the chain insists on when the venue brings less
      want(run(chain.world, tx, tables(), () => floor).err === null, "it refuses its own floor");
      want(run(chain.world, tx, tables(), () => floor - 1n).err !== null, "it takes less than its floor");
      say(wrong.length === 0, what, wrong.join("; "));
    } catch (e) {
      say(false, what, `${(e as Error).name}: ${(e as Error).message}`);
    }
  }

  /* ───────────── real ones ───────────── */
  console.log("\nfive real ones, as they came");
  const real = JSON.parse(readFileSync(new URL("./jupiterPaid.answers.json", `file://${__filename}`), "utf8")) as Array<
    Record<"what" | "taker" | "inputMint" | "outputMint" | "inAmount" | "outAmount" | "otherAmountThreshold" | "transaction", string> & {
      slippageBps: number;
      feeBps: number;
      /** What the order uses of each lookup table: where it stands, and what. */
      tables: Record<string, Array<[number, string]>>;
    }
  >;
  for (const a of real) {
    const raw = Buffer.from(a.transaction, "base64");
    const { message, version } = VersionedTransaction.deserialize(raw);
    const [payer, user] = message.staticAccountKeys;
    const { instructions } = TransactionMessage.decompile(message, {
      addressLookupTableAccounts: Object.entries(a.tables).map(([k, used]) => {
        const addresses: PublicKey[] = [];
        for (const [i, address] of used) addresses[i] = new PublicKey(address);
        return { key: new PublicKey(k), state: { addresses } } as unknown as AddressLookupTableAccount;
      }),
    });
    const swaps = instructions.filter((i) => i.programId.toBase58() === JUPITER);
    const around = instructions.filter((i) => i !== swaps[0] && !i.programId.equals(ComputeBudgetProgram.programId));
    const o = { ...order(new PublicKey(a.inputMint), new PublicKey(a.outputMint), BigInt(a.inAmount), a.slippageBps), sender: a.taker, recipient: a.taker };
    const facts = (mint: string) => ({ mint: new PublicKey(mint), program: mint === STOCK.toBase58() ? TOKEN_2022_PROGRAM_ID : TOKEN_PROGRAM_ID, decimals: 6, transferFee: false });
    const least = BigInt(a.otherAmountThreshold);
    const read = (minOut: bigint, feeBps: number) => {
      checkSurroundings(around, swaps[0], o, payer);
      return readSwap(swaps[0], o, { sold: facts(a.inputMint), bought: facts(a.outputMint) }, minOut, { by: payer.toBase58(), feeBps });
    };
    const refuses = (f: () => unknown) => { try { f(); return false; } catch (e) { return e instanceof UnsafeRouteError; } };
    try {
      const route = read(least, a.feeBps);
      say(
        version === 0 && message.header.numRequiredSignatures === 2 && user.toBase58() === a.taker && swaps.length === 1 &&
          route.inAmount === BigInt(a.inAmount) && route.quotedOut === BigInt(a.outAmount) && route.onChainFloor >= least && route.onChainFloor <= least + 1n,
        `${a.what}: read, and its floor is the one it names`,
        `${route.inAmount} ${route.quotedOut} ${route.onChainFloor}`
      );
      say(refuses(() => read(least + 2n, a.feeBps)) && refuses(() => read(least, a.feeBps - 1)), "and refused for two units more, or a fee it does not name");
      say(refuses(() => checkSurroundings(around, swaps[0], o)), "and by whoever takes it for one that the user pays for");
    } catch (e) {
      say(false, a.what, (e as Error).message);
    }
  }

  /* ───────────── who is sent this way ───────────── */
  console.log("\nwho is sent this way");
  {
    fresh(broke());
    await rail.quote(buyCoin);
    const [{ q, key: sent }] = asked.desk;
    say(
      JSON.stringify(q) === JSON.stringify({ inputMint: USDC.toBase58(), outputMint: COIN.toBase58(), amount: "25000000", taker: OWNER.toBase58(), excludeRouters: "jupiterz,dflow,okx", maxSupportedTransactionVersion: "0" }),
      "it asks for Jupiter's own router and a transaction we can read",
      JSON.stringify(q)
    );
    say(sent === null, "no key header without a key");
    process.env.JUPITER_API_KEY = "made-up";
    await rail.quote(buyCoin);
    delete process.env.JUPITER_API_KEY;
    say(asked.desk[1].key === "made-up", "the key goes into its header");

    jupiter.impact = "0.0359"; // and 3 bps for paying
    const quote = (await rail.quote(buyCoin))!;
    say(quote.costBps === 361 && quote.inUsdMicro === 25_000_000n && quote.outUsdMicro === 24_095_275n, "it is worth what the trade keeps, what Jupiter takes for paying included", `${quote.costBps} ${quote.outUsdMicro}`);

    const connection = lookup();
    const { need } = await solToReceive(connection, COIN.toBase58(), OWNER.toBase58());
    for (const [what, lamports, o, times] of [
      ["with just enough SOL they pay for themselves", need, buyCoin, 0],
      ["a lamport less, and Jupiter does", need - 1n, buyCoin, 1],
      ["whoever sells SOL has some, and is asked no such thing", 100n, order(WSOL, USDC, 50n), 0],
    ] as const) {
      fresh(having([OWNER, walletAccount(lamports)]));
      const { sol: paid } = (await rail.quote(o))!;
      say(asked.desk.length === times && (paid === null) === (times === 1), what, `${asked.desk.length} ${paid}`);
    }

    /** Why the ordinary way is taken all the same, which then says what it needs. */
    const own: Array<[string, () => void]> = [
      ["it does not pay for them", () => { desk.takes = null; }],
      ["it does not answer", () => { desk.says = "nothing"; }],
      ["it is busy", () => { desk.says = { status: 429, body: {} }; }],
      ["it has no way", () => { desk.says = { status: 400, body: { error: "Failed to get quotes" } }; }],
      ["the dollars are not in the wallet", () => { chain.world = broke([accountOf(USDC), held(USDC, 24_999_999n)]); }],
      ["it gives no number to land it by", () => { desk.retouch = (a) => { delete a.requestId; }; }],
      ["it sells another amount", () => { desk.retouch = (a) => { a.inAmount = "25000001"; }; }],
      ["it brings nothing", () => { desk.retouch = (a) => { a.outAmount = "0"; }; }],
      ["it does not say what is lost on the way", () => { desk.retouch = (a) => { delete (a as Partial<Order>).priceImpactPct; }; }],
      ["it does not say how much less it may bring", () => { desk.retouch = (a) => { delete (a as Partial<Order>).slippageBps; }; }],
      ["it may bring less than the order allows", () => { desk.retouch = (a) => { a.slippageBps = 2_001; }; }],
    ];
    for (const [what, first] of own) {
      fresh(broke());
      first();
      const got = await rail.quote(buyCoin);
      say(got?.sol?.have === 0n && got.sol.need === need, `${what}: they are told what they need`, JSON.stringify(got, (_, v) => (typeof v === "bigint" ? String(v) : v)));
    }

    // Enough for an order, and this one's way opens another account.
    const dear = (a: Answer) => {
      a.setupInstructions.push(open(WSOL));
      a.swapInstruction.accounts.push(meta(accountOf(WSOL), "w"));
    };
    const little = having([OWNER, walletAccount(1_200_000n)]);
    fresh(little);
    jupiter.tamper = dear;
    desk.takes = 60; // more than the 0.5% the quote itself may lose
    const { quote: first, route } = await make(buyCoin);
    say(first.sol !== null && asked.desk.length === 1 && read(route.payload).message.staticAccountKeys[0].equals(GAS), "the trial run finds the wallet short: Jupiter pays for it, for a little less", route.providerOrderId);
    fresh(little);
    jupiter.tamper = dear;
    desk.takes = 60;
    const tight = await attempt({ ...buyCoin, slippageBps: 50 });
    say(tight instanceof RouteWouldFailError && tight.why === "sol", "but never for less than the order allows: they are told it was the SOL", tight);
    fresh(little);
    jupiter.tamper = dear;
    desk.takes = null;
    const alone = await attempt(buyCoin);
    say(alone instanceof RouteWouldFailError && alone.why === "sol", "and when nobody pays", alone);
    fresh();
    chain.fails = { err: { InstructionError: [4, { Custom: 17 }] }, logs: ["Program log: Error: Account is frozen"] };
    await attempt(buyCoin);
    say(asked.desk.length === 0, "a run that failed for another reason is nothing Jupiter could pay for", asked.desk.length);
  }

  /* ───────────── never signed ───────────── */
  console.log("\nnever signed");
  const theirs = (mint: PublicKey) => accountOf(mint, STRANGER);
  const bytes = (a: Answer, f: (d: Buffer) => void) => {
    const d = Buffer.from(a.swapInstruction.data, "base64");
    f(d);
    a.swapInstruction.data = d.toString("base64");
  };
  const token = (accounts: Parameters<typeof ix>[1], data: Buffer | number[]) => ix(TOKEN_PROGRAM_ID, accounts, data);
  /** The transaction written anew, with something about it changed. */
  const again = (a: Order, f: (m: TransactionMessage) => void, legacy = false) => {
    const m = TransactionMessage.decompile(VersionedTransaction.deserialize(Buffer.from(a.transaction, "base64")).message, { addressLookupTableAccounts: tables() });
    f(m);
    const message = legacy ? m.compileToLegacyMessage() : m.compileToV0Message(tables());
    a.transaction = Buffer.from(new VersionedTransaction(message).serialize()).toString("base64");
  };
  const elsewhere = [{ key: key(), state: { addresses: [VENUE_PROGRAM] } } as unknown as AddressLookupTableAccount];

  const bad: Array<[string, RegExp, TradeIntent, (a: Answer) => void, World?]> = [
    ["it sends their SOL to a stranger", /sends SOL somewhere/, buySol, (a) => { a.otherInstructions = [send(STRANGER, RENT)]; }],
    ["it takes back more than an account has ever cost", /sends SOL somewhere/, buySol, (a) => { a.otherInstructions = [send(GAS, 2_039_281n)]; }],
    ["it takes it back twice", /sends SOL somewhere/, buySol, (a) => { a.otherInstructions.push(send(GAS, 1n)); }],
    ["it takes it back before it has opened anything", /sends SOL somewhere/, buySol, (a) => { a.setupInstructions.unshift(send(GAS, RENT)); a.otherInstructions = []; }],
    ["it takes something back, and the way never led over SOL", /sends SOL somewhere/, buyCoin, (a) => { a.otherInstructions = [send(GAS, 1n)]; }],
    ["it takes something back for the coin's own account", /sends SOL somewhere/, buyStock, (a) => { a.otherInstructions = [send(GAS, RENT)]; }],
    ["it takes back what the account cost, and more of the SOL they have", /would take 1 lamports from the user/, { ...buyCoin }, (a) => { a.otherInstructions = [send(GAS, RENT + 1n)]; }, having([OWNER, walletAccount(900_000n)])],
    ["it wraps SOL while dollars are spent", /sends SOL somewhere/, buySol, (a) => { a.setupInstructions.push(send(accountOf(WSOL), 1n)); }],
    ["it uses the wallet's SOL for something else altogether", /sends SOL somewhere/, buyCoin, (a) => { a.setupInstructions.unshift(ix(SystemProgram.programId, [meta(STRANGER, "w"), meta(GAS, "s")], [4, 0, 0, 0])); }],
    ["the user pays for the coin's account", /account that is not the user's own/, buyCoin, (a) => { a.setupInstructions[0] = open(COIN); }],
    ["a stranger's account is opened", /account that is not the user's own/, buyCoin, (a) => { a.setupInstructions.push(open(USDC, STRANGER, GAS)); }],
    ["one of theirs is opened that the swap never uses", /never uses/, buyCoin, (a) => { a.setupInstructions.push(open(STOCK, OWNER, GAS)); }],
    ["the bought SOL is unwrapped into another wallet", /instruction we do not sign .*op 9/, buySol, (a) => { a.cleanupInstruction = close(accountOf(WSOL), STRANGER); }],
    ["and into the wallet that pays", /instruction we do not sign .*op 9/, buySol, (a) => { a.cleanupInstruction = close(accountOf(WSOL), GAS); a.otherInstructions = []; }],
    ["the bought SOL stays wrapped", /below the order's floor/, buySol, (a) => { a.cleanupInstruction = null; a.otherInstructions = []; }],
    ["a stranger may move the dollars later", /instruction we do not sign .*op 4/, buyCoin, (a) => { a.setupInstructions.push(token([meta(accountOf(USDC), "w"), meta(STRANGER), meta(OWNER, "s")], Buffer.concat([Buffer.from([4]), u64(100_000_000n)]))); }],
    ["dollars go to a stranger on the side", /instruction we do not sign .*op 3/, buyCoin, (a) => { a.setupInstructions.push(token([meta(accountOf(USDC), "w"), meta(theirs(USDC), "w"), meta(OWNER, "s")], Buffer.concat([Buffer.from([3]), u64(1n)]))); }],
    ["the dollar account is closed", /instruction we do not sign .*op 9/, buyCoin, (a) => { a.cleanupInstruction = close(accountOf(USDC)); }],
    ["a program nobody named", /instruction we do not sign/, buyCoin, (a) => { a.otherInstructions.push(ix(STRANGER, [meta(OWNER, "s")], [1])); }],
    ["a third signature", /somebody else pays for and the user signs/, buyCoin, (a) => { a.swapInstruction.accounts.push(meta(STRANGER, "s")); }],
    ["it pays a stranger", /pays another account/, buyCoin, (a) => { a.swapInstruction.accounts[2] = meta(theirs(STOCK), "w"); }],
    ["a step pays a stranger, the rest looks right", /below the order's floor/, buyStock, (a) => { a.swapInstruction.accounts[13] = meta(theirs(STOCK), "w"); a.swapInstruction.accounts.push(meta(accountOf(STOCK), "w")); }],
    ["its bytes sell more than the order", /it spends/, buyCoin, (a) => bytes(a, (d) => d.writeBigUInt64LE(25_000_001n, 8))],
    ["its bytes sell less than the order, whose fee is on all of it", /bytes sell 24999999, the order 25000000/, buyCoin, (a) => bytes(a, (d) => d.writeBigUInt64LE(24_999_999n, 8))],
    ["its bytes take more for paying than it says", /4 bps platform fee, not 3/, buyCoin, (a) => bytes(a, (d) => d.writeUInt16LE(4, 26))],
    ["its bytes keep part of a better price", /of a better price/, buyCoin, (a) => bytes(a, (d) => d.writeUInt16LE(1, 28))],
    ["its bytes insist on less than it says", /the chain would accept/, buyCoin, (a) => bytes(a, (d) => d.writeUInt16LE(60, 24))],
    ["two swaps", /carries 2 swaps/, buyCoin, (a) => { a.otherInstructions.push(a.swapInstruction); }],
    ["no swap at all", /carries 0 swaps/, buyCoin, (a) => { a.swapInstruction = close(accountOf(WSOL)); }],
    ["a step the reader does not know", /unknown Jupiter Swap tag/, buyCoin, (a) => bytes(a, (d) => { d[34] = 230; })],
  ];
  const badAnswers: Array<[string, RegExp, TradeIntent, (a: Order) => void]> = [
    ["it promises more than its bytes insist on", /the chain would accept/, buyCoin, (a) => { a.outAmount = String(BigInt(a.outAmount) * 2n); }],
    ["the user pays, and Jupiter only signs", /somebody else pays for and the user signs/, buyCoin, (a) => again(a, (m) => { m.payerKey = OWNER; })],
    ["a stranger's order", /somebody else pays for and the user signs/, buyCoin, (a) => again(a, (m) => { for (const i of m.instructions) for (const k of i.keys) if (k.pubkey.equals(OWNER)) k.pubkey = STRANGER; })],
    ["nobody else pays at all", /somebody else pays for and the user signs/, buyCoin, (a) => again(a, (m) => { m.payerKey = OWNER; for (const i of m.instructions) for (const k of i.keys) if (k.pubkey.equals(GAS)) k.pubkey = OWNER; })],
    ["a transaction of the old kind", /is version legacy/, buyCoin, (a) => again(a, (m) => { m.instructions = m.instructions.slice(0, 3); }, true)],
    ["something that is no transaction", /could not be read/, buyCoin, (a) => { a.transaction = Buffer.from("not a transaction").toString("base64"); }],
    ["something that reads back differently", /reads back differently/, buyCoin, (a) => { a.transaction = Buffer.concat([Buffer.from(a.transaction, "base64"), Buffer.from([0])]).toString("base64"); }],
    ["a lookup table that is not on chain", /not on chain/, buyCoin, (a) => {
      const tx = VersionedTransaction.deserialize(Buffer.from(a.transaction, "base64"));
      tx.message.addressTableLookups[0].accountKey = elsewhere[0].key;
      a.transaction = Buffer.from(tx.serialize()).toString("base64");
    }],
    ["it can land for longer than any transaction can", /longer than any can/, buyCoin, (a) => { a.lastValidBlockHeight = "5301"; }],
  ];
  for (const [what, why, o, tamper, w] of bad) {
    fresh(w ?? broke());
    if (/what the account cost, and more/.test(what)) desk.overSol = true;
    desk.tamper = tamper;
    const e = await attempt(o);
    say(e instanceof UnsafeRouteError && why.test(e.message) && asked.desk.length === 2, what, e === null ? "it was let through" : `${e.name}: ${e.message} (asked ${asked.desk.length})`);
  }
  for (const [what, why, o, retouch] of badAnswers) {
    fresh(broke());
    desk.retouch = retouch;
    const e = await attempt(o);
    say(e instanceof UnsafeRouteError && why.test(e.message) && asked.desk.length === 2, what, e === null ? "it was let through" : `${e.name}: ${e.message} (asked ${asked.desk.length})`);
  }
  for (const [what, o, w] of [["a coin", buyCoin, broke()], ["SOL", buySol, broke()], ["dollars", sellCoin, broke(coins)]] as const) {
    fresh(w);
    chain.delivers = (n) => [n, n / 100n];
    const e = await attempt(o);
    say(e instanceof UnsafeRouteError && /below the order's floor/.test(e.message), `its own minimum is met, and most of ${what} went elsewhere`, e);
  }
  {
    fresh(broke());
    const e = await attempt({ ...buyCoin, recipient: STRANGER.toBase58() });
    say(e instanceof UnsafeRouteError, "an order that pays somebody else's wallet", e);
  }

  /* ───────────── again, and for how long ───────────── */
  console.log("\nanother answer, and for how long one is good");
  {
    const quoted = async (w = broke()) => { fresh(w); return (await rail.quote(buyCoin))!; };
    const build = (quote: Awaited<ReturnType<typeof quoted>>, o = buyCoin) => rail.build(o, quote).then((route) => ({ route, e: null }), (e: Error) => ({ route: null, e }));
    const now = Date.now;

    let quote = await quoted();
    await build(quote);
    say(asked.desk.length === 1, "a fresh answer is taken as it came, not asked for again");
    quote = await quoted();
    Date.now = () => now() + 11_000;
    let r = await build(quote);
    Date.now = now;
    say(r.e === null && asked.desk.length === 2, "one older than ten seconds is asked for again", r.e);
    quote = await quoted();
    Date.now = () => now() + 11_000;
    jupiter.impact = "0.0110"; // a percent less than was quoted
    r = await build(quote);
    Date.now = now;
    say(r.e instanceof RouteWouldFailError && r.e.why === "price", "a new one that brings less than was promised is a price that moved", r.e);
    quote = await quoted();
    r = await build(quote, { ...buyCoin, slippageBps: 40 });
    say(r.e instanceof RouteWouldFailError && r.e.why === "price", "an order held tighter since: Jupiter's own floor cannot be moved, so it is not taken", r.e);
    for (const [what, first] of [["it pays no more", () => { desk.takes = null; }], ["it is silent by then", () => { desk.says = "nothing"; }]] as const) {
      quote = await quoted();
      Date.now = () => now() + 11_000;
      first();
      r = await build(quote);
      Date.now = now;
      say(r.e instanceof RoutePreflightUnavailableError, `${what}: nobody is told the route was bad`, r.e);
    }
    quote = await quoted();
    chain.fails = { err: { InstructionError: [4, { Custom: 17 }] }, logs: ["Program log: Error: Account is frozen"] };
    r = await build(quote);
    say(r.e instanceof RouteWouldFailError && r.e.why === "other" && asked.desk.length === 2, "the trial run fails: asked once more, and told as it is", r.e);
    quote = await quoted();
    chain.world = broke([GAS, walletAccount(10n)]);
    r = await build(quote);
    say(r.e instanceof RouteWouldFailError && r.e.why === "other", "the wallet that pays has nothing left: never called the user's SOL", r.e);
    for (const [what, first, left] of [
      ["the price ran away: asked once more, the venue as it stands now", () => { chain.delivers = (n) => n / 2n; desk.tamper = (_, n) => { if (n === 2) chain.delivers = undefined; }; }, undefined],
      ["a route nobody can read: asked once more, without its venue", () => { desk.tamper = (a, n) => { if (n === 1) bytes(a, (d) => { d[34] = 230; }); }; }, "Whirlpool"],
    ] as const) {
      fresh(broke());
      first();
      const e = await attempt(buyCoin);
      say(e === null && asked.desk.length === 2 && asked.desk[1].q.excludeDexes === left, what, `${e} ${JSON.stringify(asked.desk[1]?.q)}`);
    }
    for (const method of ["getLatestBlockhash", "simulateTransaction"]) {
      quote = await quoted();
      chain.down = method;
      r = await build(quote);
      say(r.e instanceof RoutePreflightUnavailableError, `${method} fails: nobody is told the route was bad`, r.e);
    }
    for (const [what, named, until] of [
      ["Jupiter's own block, when it is later than ours", "5180", 5_180n],
      ["ours, when that is later", "5001", 5_150n],
      ["ours, when it names none", undefined, 5_150n],
      ["ours, when what it names is no block", "soon", 5_150n],
      ["the last one any could have", "5300", 5_300n],
    ] as const) {
      fresh(broke());
      desk.retouch = (a) => { a.lastValidBlockHeight = named; };
      const { route } = await make(buyCoin);
      say(route.lastValidBlockHeight === until, `the dollars stay reserved until ${what}`, route.lastValidBlockHeight);
    }
  }

  /* ───────────── signed, and handed back ───────────── */
  console.log("\nsigned, and handed back");
  {
    const written = async (w = broke()) => {
      fresh(w);
      const { route } = await make(buyCoin);
      const tx = read(route.payload);
      tx.sign([SIGNER]);
      return { tx, number: route.providerOrderId! };
    };
    let { tx, number } = await written();
    process.env.JUPITER_API_KEY = "made-up";
    let r = await landPaid(tx, number);
    delete process.env.JUPITER_API_KEY;
    const [l] = chain.landed!;
    say(!!r && "signature" in r && r.signature === l.signature && l.err === null, "it is landed, and its id is the chain's", JSON.stringify(r));
    say(asked.execute.length === 1 && asked.execute[0].requestId === number && asked.execute[0].key === "made-up", "by its own number, with the key in its header", JSON.stringify(asked.execute));
    r = await landPaid(tx, number);
    say(!!r && "signature" in r && r.signature === l.signature && chain.landed!.length === 1, "handed over twice, it is the same one", JSON.stringify(r));

    ({ tx, number } = await written());
    chain.delivers = (n) => n / 2n;
    r = await landPaid(tx, number);
    say(!!r && "signature" in r && r.signature === chain.landed![0].signature && chain.landed![0].err !== null, "landed and failed there: its id all the same, and the chain says the rest", JSON.stringify(r));

    ({ tx, number } = await written());
    r = await landPaid(tx, "another order");
    say(!!r && "refused" in r && /-1: Order not found/.test(r.refused) && chain.landed!.length === 0, "an order it does not know is refused, and nowhere", JSON.stringify(r));
    tx.signatures[1] = new Uint8Array(64);
    r = await landPaid(tx, number);
    say(!!r && "refused" in r && chain.landed!.length === 0, "so is one that is not signed", JSON.stringify(r));

    /** What it says, and whether the order can be out all the same. */
    const says: Array<[string, Desk["lands"], "nowhere" | "nobody knows"]> = [
      ["no connection", "lost", "nobody knows"],
      ["landed, and the answer is lost", "unheard", "nobody knows"],
      ["a busy desk", { status: 429, body: {} }, "nobody knows"],
      ["a gateway that gave up", { status: 504, body: "<html>" }, "nobody knows"],
      ["a request that took too long", { status: 408, body: {} }, "nobody knows"],
      ["\"failed to land\"", { status: 200, body: { status: "Failed", code: -1000 } }, "nobody knows"],
      ["\"it expired before it landed\"", { status: 200, body: { status: "Failed", code: -1005 } }, "nobody knows"],
      ["\"success\", and no id", { status: 200, body: { status: "Success", code: 0 } }, "nobody knows"],
      ["nothing that can be read", { status: 200, body: "<html>" }, "nobody knows"],
      ["\"invalid\"", { status: 200, body: { status: "Failed", code: -2, error: "Invalid signed transaction" } }, "nowhere"],
      ["\"not signed\"", { status: 400, body: { code: -1003 } }, "nowhere"],
      ["a key it does not take", { status: 401, body: { message: "Unauthorized" } }, "nowhere"],
    ];
    for (const [what, lands, where] of says) {
      ({ tx, number } = await written());
      desk.lands = lands;
      r = await landPaid(tx, number);
      say(where === "nowhere" ? !!r && "refused" in r : r === null, `${what}: ${where}`, JSON.stringify(r));
    }

    // An id is believed when it is the payer's signature on this transaction.
    const other = Keypair.generate();
    for (const [what, id] of [
      ["the user's own signature", () => bs58.encode(tx.signatures[1])],
      ["another transaction's id", () => bs58.encode(other.secretKey)],
      ["words", () => "it landed"],
      ["letters no id has", () => "0OIl"],
      ["a number", () => 7 as unknown as string],
    ] as const) {
      ({ tx, number } = await written());
      desk.lands = { status: 200, body: { status: "Success", code: 0, signature: id() } };
      r = await landPaid(tx, number);
      say(r === null, `${what} is not its id`, JSON.stringify(r));
    }
  }

  say(asked.strays.length === 0, "nobody was asked whom the app must never ask", asked.strays);
  console.log(`\n${passed} passed, ${failed.length} failed`);
  for (const f of failed) console.log(`  FAILED: ${f}`);
  process.exit(failed.length > 0 ? 1 : 0);
}
void main().catch((e) => {
  console.log("the check itself broke:", e);
  process.exit(1);
});

// The Jupiter rail, from the question to the finished bytes, on a made-up
// Jupiter and a made-up Solana (solana/imitation.ts).
//
// Every order that may be signed is then RUN, and the wallet has to end up with
// what the order said. Every way the answer could be made to take something, or
// bring less, has to end without a transaction. The router's order on one chain,
// what a refused order says, the question "is it ours?" and the all-in amount are
// checked at the end.
//
// Run: npx tsx src/lib/execution/jupiter.check.ts

import { spawnSync } from "node:child_process";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import {
  type AddressLookupTableAccount,
  ComputeBudgetProgram,
  Connection,
  Keypair,
  PublicKey,
  SystemProgram,
  VersionedTransaction,
} from "@solana/web3.js";
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  getAssociatedTokenAddressSync,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
} from "@solana/spl-token";
import {
  amountOf,
  askNode,
  type Chain,
  KEEP,
  mintAccount,
  RENT,
  run,
  tableAccount,
  tokenAccount,
  walletAccount,
  world,
  type Account,
  type World,
} from "@/lib/execution/solana/imitation";
import type { Ordered } from "@/lib/execution/refusal";
import type { RouteDecision } from "@/lib/execution/router";
import { solToReceive } from "@/lib/execution/solana/holding";
import { RouteWouldFailError } from "@/lib/execution/solana/spendBound";
import { USDC_MINT, WSOL_MINT } from "@/lib/execution/solana/venues";
import {
  InsufficientSellBalanceError,
  NoRouteError,
  RoutePreflightUnavailableError,
  UnsafeRouteError,
  type TradeIntent,
} from "@/lib/execution/types";

const JUPITER = "JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4";
const EVENTS = "D8cy77BBepLMngZx6ZukaTff5hCt1HrWyKk3Hnd9oitf";

const key = () => Keypair.generate().publicKey;
const OWNER = key();
const STRANGER = key();
const VENUE = key();
const VENUE_PROGRAM = key();
const TABLE = key();
const USDC = new PublicKey(USDC_MINT);
const WSOL = new PublicKey(WSOL_MINT);
const STOCK = new PublicKey("Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh"); // Token-2022, in the registry
const COIN = key();
const UNSEEN = key(); // a coin nobody has asked about before
/** Sigma's own programs. The app reads their addresses when its modules load, so
 *  they are set before the first of those does. Two more runs of this file leave
 *  one of them out. */
const LAUNCHPAD = key();
const DEX = key();
const PROGRAMS = { NEXT_PUBLIC_SIGMA_PROGRAM_ID: LAUNCHPAD, NEXT_PUBLIC_SIGMA_DEX_PROGRAM_ID: DEX };
const without = process.argv[2];
for (const [name, id] of Object.entries(PROGRAMS)) {
  process.env[name] = process.env[`${name}_MAINNET`] = name === without ? "" : id.toBase58();
}
const programOf = (mint: PublicKey) => (mint.equals(STOCK) ? TOKEN_2022_PROGRAM_ID : TOKEN_PROGRAM_ID);
const accountOf = (mint: PublicKey, owner = OWNER) =>
  getAssociatedTokenAddressSync(mint, owner, true, programOf(mint));
const poolOf = new Map([USDC, WSOL, STOCK, COIN, UNSEEN].map((m) => [m.toBase58(), key()]));

/** Millionths of a dollar for so many of a coin's smallest unit. */
const PRICE: Record<string, [usd: bigint, raw: bigint]> = {
  [USDC_MINT]: [1n, 1n],
  [WSOL_MINT]: [60n, 1_000n], // $60
  [STOCK.toBase58()]: [147n, 100n], // $147, 8 decimals
  [COIN.toBase58()]: [1n, 400n], // $0.0025, 6 decimals
  [UNSEEN.toBase58()]: [1n, 400n],
};

/* ───────────── a pretend Solana ───────────── */

const held = (mint: PublicKey, n: bigint, o: { owner?: PublicKey; lamports?: bigint } = {}): Account =>
  tokenAccount(mint, o.owner ?? OWNER, n, { program: programOf(mint), lamports: o.lamports });
const IN_TABLE = [VENUE_PROGRAM, USDC, WSOL, STOCK, COIN, ...poolOf.values()];
const everywhere: Array<[PublicKey, Account]> = [
  [USDC, mintAccount(TOKEN_PROGRAM_ID, 6)],
  [WSOL, mintAccount(TOKEN_PROGRAM_ID, 9)],
  [STOCK, mintAccount(TOKEN_2022_PROGRAM_ID, 8)],
  [COIN, mintAccount(TOKEN_PROGRAM_ID, 6)],
  [UNSEEN, mintAccount(TOKEN_PROGRAM_ID, 6)],
  [TABLE, tableAccount(IN_TABLE)],
  ...[...poolOf].map(([m, pool]): [PublicKey, Account] => [
    pool,
    held(new PublicKey(m), 10n ** 15n, { owner: VENUE, lamports: m === WSOL_MINT ? 10n ** 15n + RENT : RENT }),
  ]),
  [accountOf(USDC, STRANGER), held(USDC, 0n, { owner: STRANGER })],
  [accountOf(STOCK, STRANGER), held(STOCK, 0n, { owner: STRANGER })],
];
/** 1 SOL and $100. */
const START = world([...everywhere, [OWNER, walletAccount(1_000_000_000n)], [accountOf(USDC), held(USDC, 100_000_000n)]]);
const having = (...more: Array<[PublicKey, Account | null]>): World => {
  const w = new Map(START);
  for (const [k, a] of more) {
    if (a) w.set(k.toBase58(), a);
    else w.delete(k.toBase58());
  }
  return w;
};
const chain: Chain & { down: string | null; asks: string[] } = {
  world: START,
  blockhash: key().toBase58(),
  height: 5_000,
  down: null,
  asks: [],
};
const node = createServer((req, res) => {
  const parts: Buffer[] = [];
  req.on("data", (d: Buffer) => parts.push(d));
  req.on("end", () => {
    const { id, method, params } = JSON.parse(Buffer.concat(parts).toString()) as { id: string; method: string; params: unknown[] };
    chain.asks.push(method);
    if (chain.down === method) return res.writeHead(503).end();
    let answer: object;
    try {
      answer = { result: askNode(chain, method, params) };
    } catch (e) {
      answer = { error: { code: -32_000, message: (e as Error).message } };
    }
    res.end(JSON.stringify({ jsonrpc: "2.0", id, ...answer }));
  });
});

/* ───────────── a pretend Jupiter ───────────── */

type Meta = { pubkey: string; isSigner: boolean; isWritable: boolean };
type Ix = { programId: string; accounts: Meta[]; data: string };
type Answer = {
  inAmount: string;
  outAmount: string;
  slippageBps?: number;
  priceImpactPct: string;
  routePlan: Array<{ swapInfo: { label: string } }>;
  computeBudgetInstructions: Ix[];
  setupInstructions: Ix[];
  swapInstruction: Ix;
  cleanupInstruction: Ix | null;
  otherInstructions: Ix[];
  tipInstruction: Ix | null;
  addressesByLookupTableAddress: Record<string, string[]>;
};
const meta = (k: PublicKey | string, flags = ""): Meta => ({
  pubkey: typeof k === "string" ? k : k.toBase58(),
  isSigner: flags.includes("s"),
  isWritable: flags.includes("w"),
});
const ix = (program: PublicKey | string, accounts: Meta[], data: Buffer | number[]): Ix => ({
  programId: typeof program === "string" ? program : program.toBase58(),
  accounts,
  data: Buffer.from(data as Buffer).toString("base64"),
});
const u64 = (n: bigint) => {
  const b = Buffer.alloc(8);
  b.writeBigUInt64LE(n);
  return b;
};
const open = (mint: PublicKey, owner = OWNER): Ix =>
  ix(ASSOCIATED_TOKEN_PROGRAM_ID, [meta(OWNER, "sw"), meta(accountOf(mint, owner), "w"), meta(owner), meta(mint), meta(SystemProgram.programId), meta(programOf(mint))], [1]);
const send = (to: PublicKey, lamports: bigint): Ix =>
  ix(SystemProgram.programId, [meta(OWNER, "sw"), meta(to, "w")], Buffer.concat([Buffer.from([2, 0, 0, 0]), u64(lamports)]));
const close = (account: PublicKey, to = OWNER): Ix =>
  ix(TOKEN_PROGRAM_ID, [meta(account, "w"), meta(to, "w"), meta(OWNER, "s")], [9]);
const budget = (d: Buffer): Ix => ix(ComputeBudgetProgram.programId, [], d);
const unitPrice = (n: bigint) => budget(Buffer.concat([Buffer.from([3]), u64(n)]));

type Pretend = {
  impact: string;
  slippage?: number;
  label: string;
  price: bigint;
  /** What the answer is turned into before it goes out. */
  tamper: (a: Answer, asked: number) => void;
  /** Instead of an answer. */
  says: null | { status: number; body: unknown } | "nothing";
};
const usual = (): Pretend => ({ impact: "0.0012", slippage: 50, label: "Whirlpool", price: 20_000n, tamper: () => {}, says: null });
let jupiter = usual();
let relay: () => { status: number; body: unknown } = () => ({ status: 400, body: { message: "Unsupported currency" } });
const asked: { jupiter: Array<{ q: Record<string, string>; key: string | null }>; relay: number } = { jupiter: [], relay: 0 };

function swapFor(q: URLSearchParams): Answer {
  const sell = new PublicKey(q.get("inputMint")!);
  const buy = new PublicKey(q.get("outputMint")!);
  const n = BigInt(q.get("amount")!);
  const [inUsd, inRaw] = PRICE[sell.toBase58()];
  const [outUsd, outRaw] = PRICE[buy.toBase58()];
  const kept = BigInt(Math.round((1 - Number(jupiter.impact)) * 1_000_000));
  const out = (n * inUsd * outRaw * kept) / (inRaw * outUsd * 1_000_000n);
  // route_v2: 100% of coin 0 into coin 1 over one step that has no settings.
  const data = Buffer.concat([
    Buffer.from("bb64facc31c4af14", "hex"),
    u64(n),
    u64(out),
    Buffer.from([jupiter.slippage ?? 50, 0, 0, 0, 0, 0]),
    Buffer.from([1, 0, 0, 0, 0, 0x10, 0x27, 0, 1]),
  ]);
  const sol = sell.equals(WSOL) || buy.equals(WSOL);
  return {
    inAmount: n.toString(),
    outAmount: out.toString(),
    slippageBps: jupiter.slippage,
    priceImpactPct: jupiter.impact,
    routePlan: [{ swapInfo: { label: jupiter.label } }],
    computeBudgetInstructions: [unitPrice(jupiter.price)],
    setupInstructions: sell.equals(WSOL)
      ? [open(WSOL), send(accountOf(WSOL), n), ix(TOKEN_PROGRAM_ID, [meta(accountOf(WSOL), "w")], [17]), open(buy)]
      : [open(buy)],
    swapInstruction: ix(
      JUPITER,
      [
        meta(OWNER, "s"),
        meta(accountOf(sell), "w"),
        meta(accountOf(buy), "w"),
        meta(sell),
        meta(buy),
        meta(programOf(sell)),
        meta(programOf(buy)),
        meta(JUPITER),
        meta(EVENTS),
        meta(JUPITER),
        // the step: its venue, whom it takes from, whom it pays, its two pools
        meta(VENUE_PROGRAM),
        meta(accountOf(sell), "w"),
        meta(accountOf(buy), "w"),
        meta(poolOf.get(sell.toBase58())!, "w"),
        meta(poolOf.get(buy.toBase58())!, "w"),
      ],
      data
    ),
    cleanupInstruction: sol ? close(accountOf(WSOL)) : null,
    otherInstructions: [],
    tipInstruction: null,
    addressesByLookupTableAddress: { [TABLE.toBase58()]: [] },
  };
}

const reply = ({ status, body }: { status: number; body: unknown }) =>
  new Response(typeof body === "string" ? body : JSON.stringify(body), { status });
globalThis.fetch = (async (input: string | URL, init?: RequestInit) => {
  const url = new URL(String(input));
  if (url.host === "api.jup.ag" && url.pathname === "/swap/v2/build") {
    const q = Object.fromEntries(url.searchParams);
    asked.jupiter.push({ q, key: new Headers(init?.headers).get("x-api-key") });
    if (jupiter.says === "nothing") throw new TypeError("fetch failed");
    if (jupiter.says) return reply(jupiter.says);
    const a = swapFor(url.searchParams);
    jupiter.tamper(a, asked.jupiter.length);
    return reply({ status: 200, body: a });
  }
  if (url.host === "api.relay.link" && url.pathname === "/quote") {
    asked.relay++;
    return reply(relay());
  }
  throw new Error(`the check asked ${url.host}${url.pathname}, which it must never do`);
}) as typeof fetch;

/* ───────────── orders ───────────── */

const order = (sell: PublicKey, buy: PublicKey, raw: bigint, slippageBps = 2_000): TradeIntent => ({
  userId: "somebody",
  sell: { chain: "solana", token: sell.toBase58(), decimals: 6, amountRaw: raw },
  buy: { chain: "solana", token: buy.toBase58(), decimals: 6 },
  slippageBps,
  recipient: OWNER.toBase58(),
  sender: OWNER.toBase58(),
  outsideCoin: true,
});
const buyStock = order(USDC, STOCK, 25_000_000n);

let passed = 0;
const failed: string[] = [];
const say = (ok: boolean, what: string, got: unknown = "") => {
  if (ok) passed++;
  else failed.push(what);
  console.log(`${ok ? "  ok  " : "  FAIL"} ${what}${ok ? "" : `: ${String(got)}`}`);
};
const fresh = (w: World = START) => {
  jupiter = usual();
  asked.jupiter = [];
  asked.relay = 0;
  chain.world = w;
  chain.delivers = undefined;
  chain.fails = null;
  chain.behind = null;
  chain.down = null;
  chain.asks = [];
};
const tables = () => [{ key: TABLE, state: { addresses: IN_TABLE } } as unknown as AddressLookupTableAccount];
const ceil = (n: bigint, d: bigint) => (n + d - 1n) / d;

/** Launches the database knows of. */
let launched: string[] | "down" = [];
(globalThis as { prisma?: unknown }).prisma = {
  tokenLaunch: {
    findUnique: async ({ where }: { where: { mint: string } }) => {
      if (launched === "down") throw new Error("the database is not there");
      return launched.includes(where.mint) ? { id: "a launch" } : null;
    },
  },
};
const lookup = () => new Connection(process.env.SOLANA_MAINNET_RPC_URL!, { commitment: "confirmed", disableRetryOnRateLimit: true });

/** One of the short runs: nobody has told the app where one of Sigma's programs
 *  is. */
async function withoutOne() {
  const { marketOf } = await import("@/lib/execution/solana/outsideCoin");
  console.log(await marketOf(COIN.toBase58(), lookup()).catch((e: Error) => `refused: ${e.message}`));
  process.exit(0);
}

async function main() {
  await new Promise<void>((ready) => node.listen(0, "127.0.0.1", ready));
  process.env.SOLANA_MAINNET_RPC_URL = `http://127.0.0.1:${(node.address() as AddressInfo).port}`;
  if (without) return withoutOne();
  delete process.env.JUPITER_API_KEY;
  console.warn = () => {}; // the rail notes a refused route; the stories below make many
  const { JupiterProvider } = await import("@/lib/execution/jupiter");
  const rail = new JupiterProvider();
  const make = async (o: TradeIntent) => {
    const quote = await rail.quote(o);
    if (!quote) throw new Error("no quote");
    return { quote, route: await rail.build(o, quote) };
  };
  const attempt = async (o: TradeIntent): Promise<Error | null> => make(o).then(() => null, (e: Error) => e);

  /* ───────────── may be signed ───────────── */
  console.log("\nmay be signed, and does what the order says");
  const holds = (w: World, mint: PublicKey) => amountOf(w.get(accountOf(mint).toBase58()));
  const sol = (w: World) => w.get(OWNER.toBase58())!.lamports;
  const stories: Array<[string, TradeIntent, World?]> = [
    ["a stock is bought, its account opened for it", buyStock],
    ["a stock is bought by somebody who holds some", buyStock, having([accountOf(STOCK), held(STOCK, 9_000_000n)])],
    ["a coin is bought", order(USDC, COIN, 40_000_000n)],
    ["all the dollars there are go into a coin", order(USDC, COIN, 100_000_000n)],
    ["SOL is bought", order(USDC, WSOL, 25_000_000n)],
    ["SOL is sold", order(WSOL, USDC, 400_000_000n)],
    ["SOL is sold by somebody without a dollar account", order(WSOL, USDC, 400_000_000n), having([accountOf(USDC), null])],
    ["a stock is sold", order(STOCK, USDC, 17_000_000n), having([accountOf(STOCK), held(STOCK, 17_000_000n)])],
    ["a coin is sold", order(COIN, USDC, 8_000_000_000n), having([accountOf(COIN), held(COIN, 9_000_000_000n)])],
  ];
  for (const [what, o, w] of stories) {
    fresh(w);
    try {
      const { quote, route } = await make(o);
      const tx = VersionedTransaction.deserialize(Buffer.from(route.payload.slice(2), "hex"));
      const [sell, buy] = [new PublicKey(o.sell.token), new PublicKey(o.buy.token)];
      const done = run(chain.world, tx, tables());
      const floor = ceil(quote.estimatedOutRaw * 9_950n, 10_000n);
      const wrong: string[] = [];
      const want = (ok: boolean, why: string) => { if (!ok) wrong.push(why); };
      want(done.err === null, `it fails: ${JSON.stringify(done.err)} ${done.logs}`);
      want(tx.message.header.numRequiredSignatures === 1 && tx.message.staticAccountKeys[0].equals(OWNER), "somebody else signs or pays");
      want(tx.message.recentBlockhash === chain.blockhash && route.lastValidBlockHeight === 5_150n, "its lifetime is not the chain's");
      want(route.payload.length / 2 - 1 <= 1_232, "it is too long to send");
      want(route.provider === "SIGMA_SOLANA" && route.kind === "solana-tx" && route.providerOrderId === null, "it is filed wrongly");
      want(route.actualInRaw === o.sell.amountRaw, "it sells another amount");
      want(route.minReceiveRaw === floor, `its floor is ${route.minReceiveRaw}, not ${floor}`);
      // what the wallet has afterwards
      const cost = 1_000_000n + 2n * RENT; // the network's fee and two accounts at most
      if (sell.equals(WSOL)) want(sol(chain.world) - sol(done.after) >= o.sell.amountRaw && sol(chain.world) - sol(done.after) <= o.sell.amountRaw + cost, "it takes more SOL than was sold");
      else {
        want(holds(chain.world, sell) - holds(done.after, sell) === o.sell.amountRaw, "it does not take what was sold");
        want(sol(chain.world) - sol(done.after) <= cost, "it costs too much SOL");
      }
      if (buy.equals(WSOL)) want(sol(done.after) - sol(chain.world) >= quote.estimatedOutRaw - cost, "the bought SOL is not in the wallet");
      else want(holds(done.after, buy) - holds(chain.world, buy) === quote.estimatedOutRaw, "the bought coin is not there");
      // and what the chain insists on when the venue brings less
      want(run(chain.world, tx, tables(), () => floor).err === null, "it refuses its own floor");
      want(run(chain.world, tx, tables(), () => floor - 1n).err !== null, "it takes less than its floor");
      say(wrong.length === 0, what, wrong.join("; "));
    } catch (e) {
      say(false, what, `${(e as Error).name}: ${(e as Error).message}`);
    }
  }

  /* ───────────── the question and the numbers ───────────── */
  console.log("\nwhat is asked, and what is said about the price");
  {
    fresh();
    await rail.quote(buyStock);
    const { q, key: sent } = asked.jupiter[0];
    say(
      JSON.stringify(q) === JSON.stringify({ inputMint: USDC_MINT, outputMint: STOCK.toBase58(), amount: "25000000", taker: OWNER.toBase58(), slippageBps: "rtse", transactionVersion: "0", dynamicSwap: "false" }),
      "it asks for its own slippage estimate and no Dynamic steps",
      JSON.stringify(q)
    );
    say(sent === null, "no key header without a key");
    process.env.JUPITER_API_KEY = "made-up";
    await rail.quote(buyStock);
    delete process.env.JUPITER_API_KEY;
    say(asked.jupiter[1].key === "made-up", "the key goes into its header");

    jupiter.impact = "0.0362";
    const buy = (await rail.quote(buyStock))!;
    say(buy.costBps === 362 && buy.inUsdMicro === 25_000_000n && buy.outUsdMicro === 24_095_000n && buy.netMicroUsd === -905_000n && buy.feesMicroUsd === 905_000n, "a purchase is worth what the trade keeps of the dollars", JSON.stringify({ c: buy.costBps, o: String(buy.outUsdMicro) }));
    say(buy.buyDecimals === 8 && buy.requiredInRaw === 25_000_000n, "the decimals are the coin's own, read from the chain", buy.buyDecimals);
    chain.world = having([accountOf(STOCK), held(STOCK, 17_000_000n)]);
    const sale = (await rail.quote(order(STOCK, USDC, 17_000_000n)))!;
    say(sale.costBps === 362 && sale.outUsdMicro === sale.estimatedOutRaw && sale.buyDecimals === 6, "a sale is worth the dollars it brings, and costs the same way", `${sale.costBps} ${sale.outUsdMicro}`);
    jupiter.impact = "-0.001";
    say((await rail.quote(buyStock))!.feesMicroUsd === 0n, "a price better than the venues' own costs nothing");
  }

  console.log("\nhow much worse than quoted a fill may be");
  for (const [own, allowed, want] of [[35, 2_000, 35], [120, 50, 50], [undefined, 300, 300], [-1, 300, 300], [0, 300, 0]] as const) {
    fresh();
    jupiter.slippage = own;
    jupiter.tamper = (a) => {
      // Whatever the instruction says by itself, the order's is written into it.
      const d = Buffer.from(a.swapInstruction.data, "base64");
      d.writeUInt16LE(9_000, 24);
      a.swapInstruction.data = d.toString("base64");
    };
    const o = { ...buyStock, slippageBps: allowed };
    const { quote, route } = await make(o);
    const floor = ceil(quote.estimatedOutRaw * BigInt(10_000 - want), 10_000n);
    say(quote.slippageBps === want && route.minReceiveRaw === floor, `Jupiter says ${own ?? "nothing"}, the order allows ${allowed}: ${want} bps`, `${quote.slippageBps}, floor ${route.minReceiveRaw} not ${floor}`);
  }
  {
    fresh();
    const quote = (await rail.quote(buyStock))!;
    const tighter = await rail.build({ ...buyStock, slippageBps: 10 }, quote);
    say(tighter.minReceiveRaw === ceil(quote.estimatedOutRaw * 9_990n, 10_000n), "an order held tighter after its quote is built that tight", tighter.minReceiveRaw);
    say(asked.jupiter.length === 1, "a fresh answer is built from, not asked for again");
    const now = Date.now;
    Date.now = () => now() + 11_000;
    await rail.build(buyStock, quote);
    say(asked.jupiter.length === 2, "one older than ten seconds is asked for again");
    jupiter.impact = "0.0042"; // 0.3% less than was quoted
    const within = await rail.build(buyStock, quote);
    say(within.minReceiveRaw >= (quote.estimatedOutRaw * 9_950n) / 10_000n, "a new one may be worse than the quote, as far as the order allows");
    const beyond = await rail.build({ ...buyStock, slippageBps: 10 }, quote).then(() => null, (x: Error) => x);
    say(beyond instanceof UnsafeRouteError && /less than the order's/.test(beyond.message), "and no further", beyond);
    Date.now = now;
  }

  console.log("\nthe network's fee");
  for (const [price, most] of [[20_000n, 1_000_000n], [10n ** 13n, 1_000_000n]] as const) {
    fresh();
    jupiter.price = price;
    const { route } = await make(buyStock);
    const tx = VersionedTransaction.deserialize(Buffer.from(route.payload.slice(2), "hex"));
    const [limit, per] = tx.message.compiledInstructions.map((i) => Buffer.from(i.data));
    const units = BigInt(limit.readUInt32LE(1));
    const fee = (units * per.readBigUInt64LE(1)) / 1_000_000n;
    say(fee <= most && units < 400_000n && units > 120_000n, `at ${price} a unit it stays under a tenth of a cent of a SOL`, `${fee} lamports for ${units} units`);
  }
  {
    fresh();
    const made = new Set<string>();
    for (let i = 0; i < 6; i++) made.add((await make(buyStock)).route.payload);
    say(made.size > 1, "two orders for the same amount in the same block are never the same bytes", made.size);
  }
  {
    const connection = lookup();
    const needs = (mint: PublicKey, owner = OWNER) => solToReceive(connection, mint.toBase58(), owner.toBase58());
    fresh();
    const first = await needs(STOCK);
    say(first.have === 1_000_000_000n && first.need === KEEP + 10_000n + RENT, "the first of a coin takes its account, the fee and what a wallet must keep", `${first.have} ${first.need}`);
    fresh(having([accountOf(STOCK), held(STOCK, 1n)]));
    say((await needs(STOCK)).need === KEEP + 10_000n, "more of it takes only the last two");
    say((await needs(STOCK, key())).have === 0n, "a wallet the network has never seen holds none");
    // One lamport a unit, in a crush: the trial run must not ask for what the
    // finished order never pays.
    fresh(having([OWNER, walletAccount(first.need + 300_000n)]));
    jupiter.price = 1_000_000n;
    const e = await attempt(buyStock);
    say(e === null, "a wallet that can pay for the order is not turned away by its trial run", e);
  }

  console.log("\nwhat is read from the chain");
  {
    const lists = (l: PublicKey[]) => (a: Answer) => { a.addressesByLookupTableAddress[TABLE.toBase58()] = l.map(String); };
    const reads = () => chain.asks.filter((m) => m === "getAccountInfo").length;
    fresh();
    jupiter.tamper = lists(IN_TABLE);
    await make(buyStock);
    say(reads() === 0, "a lookup table that is known is not read again", reads());
    const more = [...IN_TABLE, key()];
    fresh(having([TABLE, tableAccount(more)]));
    jupiter.tamper = lists(more);
    await make(buyStock);
    await make(buyStock);
    say(reads() === 1, "one that has grown is, once", reads());

    // The dollars arrived a moment ago, and the run reaches a node that has not
    // heard of them.
    fresh();
    chain.behind = { runs: 2, world: having([accountOf(USDC), null]) };
    const e = await attempt(buyStock);
    say(e === null && asked.jupiter.length === 1, "a run is never believed from a node that is behind", e);
  }

  /* ───────────── never signed ───────────── */
  console.log("\nnever signed");
  const theirs = (mint: PublicKey) => accountOf(mint, STRANGER);
  const bytes = (a: Answer, f: (d: Buffer) => void) => {
    const d = Buffer.from(a.swapInstruction.data, "base64");
    f(d);
    a.swapInstruction.data = d.toString("base64");
  };
  const buySol = order(USDC, WSOL, 25_000_000n);
  const sellSol = order(WSOL, USDC, 400_000_000n);
  const bad: Array<[string, RegExp, TradeIntent, (a: Answer) => void]> = [
    ["it names a better price than its bytes hold", /less than the order's/, buyStock, (a) => { a.outAmount = (BigInt(a.outAmount) + 200_000n).toString(); }],
    ["its bytes sell more than the order", /it spends/, buyStock, (a) => bytes(a, (d) => d.writeBigUInt64LE(25_000_001n, 8))],
    ["its bytes sell less than the order, whose fee is on all of it", /bytes sell 24999999, the order 25000000/, buyStock, (a) => bytes(a, (d) => d.writeBigUInt64LE(24_999_999n, 8))],
    ["it takes a fee of its own", /platform fee/, buyStock, (a) => bytes(a, (d) => d.writeUInt16LE(5, 26))],
    ["it pays a stranger", /pays another account/, buyStock, (a) => { a.swapInstruction.accounts[2] = meta(theirs(STOCK), "w"); }],
    ["a step pays a stranger, the rest looks right", /below the order's floor/, buyStock, (a) => { a.swapInstruction.accounts[12] = meta(theirs(STOCK), "w"); a.swapInstruction.accounts.push(meta(accountOf(STOCK), "w")); }],
    ["somebody else would sign too", /would sign too/, buyStock, (a) => { a.swapInstruction.accounts.push(meta(STRANGER, "s")); }],
    ["another signer hides in the setup", /somebody else's signature/, buyStock, (a) => { a.setupInstructions[0].accounts.push(meta(STRANGER, "s")); }],
    ["a stranger may move the dollars later", /instruction we do not sign .*op 4/, buyStock, (a) => { a.setupInstructions.push(ix(TOKEN_PROGRAM_ID, [meta(accountOf(USDC), "w"), meta(STRANGER), meta(OWNER, "s")], Buffer.concat([Buffer.from([4]), u64(100_000_000n)]))); }],
    ["dollars go to a stranger on the side", /instruction we do not sign .*op 3/, buyStock, (a) => { a.setupInstructions.push(ix(TOKEN_PROGRAM_ID, [meta(accountOf(USDC), "w"), meta(theirs(USDC), "w"), meta(OWNER, "s")], Buffer.concat([Buffer.from([3]), u64(1n)]))); }],
    ["the dollar account is closed", /instruction we do not sign .*op 9/, buyStock, (a) => { a.cleanupInstruction = close(accountOf(USDC)); }],
    ["it opens an account for a stranger", /account that is not the user's own/, buyStock, (a) => { a.setupInstructions.push(open(USDC, STRANGER)); }],
    ["it opens one of theirs under the wrong address", /account that is not the user's own/, buyStock, (a) => { a.setupInstructions[0].accounts[1] = meta(theirs(STOCK), "w"); }],
    ["it opens the right address in a stranger's name", /account that is not the user's own/, buyStock, (a) => { a.setupInstructions[0].accounts[2] = meta(STRANGER); }],
    ["it opens one of theirs that the swap never uses", /never uses/, buyStock, (a) => { a.setupInstructions.push(open(COIN)); }],
    ["it opens one with an instruction we do not know", /account that is not the user's own/, buyStock, (a) => { a.setupInstructions[0].data = Buffer.from([2]).toString("base64"); }],
    ["it sends SOL while dollars are spent", /sends SOL somewhere/, buyStock, (a) => { a.setupInstructions.push(send(STRANGER, 1n)); }],
    ["it wraps SOL while dollars are spent", /sends SOL somewhere/, buyStock, (a) => { a.setupInstructions.push(send(accountOf(WSOL), 25_000_000n)); }],
    ["the sold SOL goes to a stranger", /sends SOL somewhere/, sellSol, (a) => { a.setupInstructions[1] = send(STRANGER, 400_000_000n); }],
    ["it wraps more SOL than is sold", /sends SOL somewhere/, sellSol, (a) => { a.setupInstructions[1] = send(accountOf(WSOL), 400_000_001n); }],
    ["the bought SOL is unwrapped into another wallet", /instruction we do not sign .*op 9/, buySol, (a) => { a.cleanupInstruction = close(accountOf(WSOL), STRANGER); }],
    ["a program nobody named", /instruction we do not sign/, buyStock, (a) => { a.setupInstructions.push(ix(STRANGER, [meta(OWNER, "s")], [1])); }],
    ["a tip", /nobody asked for/, buyStock, (a) => { a.tipInstruction = send(STRANGER, 1n); }],
    ["other instructions", /nobody asked for/, buyStock, (a) => { a.otherInstructions = [open(USDC)]; }],
    ["a compute budget that is not a price", /price per unit/, buyStock, (a) => { a.computeBudgetInstructions.push(budget(Buffer.from([2, 0, 0, 0, 0]))); }],
    ["a lookup table that is not on chain", /not on chain/, buyStock, (a) => { a.addressesByLookupTableAddress[STRANGER.toBase58()] = []; }],
    ["a step the reader does not know", /unknown Jupiter Swap tag/, buyStock, (a) => bytes(a, (d) => { d[34] = 230; })],
    ["an account that is no address", /could not be read/, buyStock, (a) => { a.swapInstruction.accounts[12].pubkey = "not an address"; }],
    ["a transaction too long to send", /too long to send/, buyStock, (a) => { for (let i = 0; i < 30; i++) a.swapInstruction.accounts.push(meta(key())); }],
  ];
  for (const [what, why, o, tamper] of bad) {
    fresh();
    jupiter.tamper = tamper;
    const e = await attempt(o);
    say(e instanceof UnsafeRouteError && why.test(e.message), what, e === null ? "it was let through" : `${e.name}: ${e.message}`);
  }
  {
    fresh();
    const e = await attempt({ ...buyStock, recipient: STRANGER.toBase58() });
    say(e instanceof UnsafeRouteError, "an order that pays somebody else's wallet", e);
    fresh(having([accountOf(USDC), held(USDC, 24_999_999n)]));
    const poor = await attempt(buyStock);
    say(poor instanceof InsufficientSellBalanceError && asked.jupiter.length === 1, "dollars that are not there, said as such and not asked twice", poor);
  }

  /* ───────────── another way ───────────── */
  console.log("\none bad route is not a coin that cannot be bought");
  {
    const FROZEN = {
      err: { InstructionError: [4, { Custom: 17 }] },
      logs: ["Program log: Error: Account is frozen", ...[TOKEN_2022_PROGRAM_ID.toBase58(), JUPITER].map((p) => `Program ${p} failed: custom program error: 0x11`)],
    };
    /** What becomes of one order, when the first answer is bad and the second is
     *  what `then` makes of it. */
    const twice = async (first: () => void, then: (a: Answer) => void = () => {}) => {
      fresh();
      first();
      const { tamper } = jupiter;
      jupiter.tamper = (a, n) => (n === 1 ? tamper(a, n) : then(a));
      const e = await attempt(buyStock);
      return { e, why: e instanceof RouteWouldFailError ? e.why : null, times: asked.jupiter.length, left: asked.jupiter[1]?.q.excludeDexes };
    };
    const half = () => { chain.delivers = (n) => n / 2n; };
    const well = () => { chain.delivers = undefined; chain.fails = null; };
    const unknown = () => { jupiter.tamper = (a) => bytes(a, (d) => { d[34] = 230; }); };

    let r = await twice(half, well);
    say(r.e === null && r.times === 2 && r.left === undefined, "the price ran away: asked once more, the venue as it stands now", JSON.stringify(r));
    r = await twice(unknown);
    say(r.e === null && r.times === 2 && r.left === "Whirlpool", "a route nobody can read: asked once more, without its venue", JSON.stringify(r));
    r = await twice(half);
    say(r.why === "price" && r.times === 2, "twice is enough", JSON.stringify(r));
    r = await twice(() => { chain.fails = FROZEN; });
    say(r.why === "other" && r.times === 2, "a coin that is frozen is never called a price that moved", JSON.stringify(r));
    r = await twice(() => { chain.world = having([OWNER, walletAccount(600_000n)]); });
    say(r.why === "sol" && r.times === 1, "a wallet without the SOL for the account: said as such, and not asked twice", JSON.stringify(r));
    r = await twice(() => { chain.fails = FROZEN; }, () => { well(); half(); });
    say(r.why === "other", "no better the second time: the first reason is told", JSON.stringify(r));
    for (const [says, what] of [[{ status: 400, body: { error: "No routes found" } }, "no other way"], [{ status: 429, body: {} }, "no answer the second time"]] as const) {
      fresh();
      chain.fails = FROZEN;
      jupiter.tamper = () => { jupiter.says = says; };
      const e = await attempt(buyStock);
      say(e instanceof RouteWouldFailError && e.why === "other", `${what}: the first reason is told`, e);
    }
    fresh();
    const quote = (await rail.quote(buyStock))!;
    jupiter.tamper = (a) => { a.outAmount = "1"; bytes(a, (d) => d.writeBigUInt64LE(1n, 16)); };
    half();
    const worse = await rail.build(buyStock, quote).then(() => null, (x: Error) => x);
    say(worse instanceof UnsafeRouteError, "a second answer far below the first quote is not taken", worse);

    // The screen stood open for a while, so the quote is asked for again.
    const now = Date.now;
    const late = async (says: Pretend["says"]) => {
      fresh();
      const q = (await rail.quote(buyStock))!;
      Date.now = () => now() + 11_000;
      jupiter.says = says;
      const e = await rail.build(buyStock, q).then(() => null, (x: Error) => x);
      Date.now = now;
      return e;
    };
    const gone = await late({ status: 400, body: { error: "No routes found" } });
    say(gone instanceof RouteWouldFailError && gone.why === "price", "there was a way when it was quoted and there is none now: the price moved", gone);
    const silent = await late("nothing");
    say(silent instanceof RoutePreflightUnavailableError, "Jupiter is silent by then: nobody is told the route was bad", silent);
  }

  /* ───────────── no answer ───────────── */
  console.log("\nno, and no answer");
  {
    for (const [says, want] of [
      [{ status: 400, body: { error: "No routes found" } }, "No routes found"],
      [{ status: 400, body: "<html>" }, "HTTP 400"],
    ] as const) {
      fresh();
      jupiter.says = says;
      const e = await rail.quote(buyStock).then(() => null, (x: Error) => x);
      say(e instanceof NoRouteError && e.railMessage === want, `"${want}" is a no`, e);
    }
    for (const says of [{ status: 401, body: {} }, { status: 429, body: {} }, { status: 500, body: "oops" }, { status: 200, body: "oops" }, { status: 200, body: {} }, "nothing"] as const) {
      fresh();
      jupiter.says = says;
      say((await rail.quote(buyStock)) === null, `${says === "nothing" ? "a dead line" : `HTTP ${says.status} ${JSON.stringify(says.body)}`} is no answer`);
    }
    for (const [what, tamper] of [
      ["an amount that is no number", (a: Answer) => { a.outAmount = "1.5e9"; }],
      ["nothing out", (a: Answer) => { a.outAmount = "0"; }],
      ["no price impact", (a: Answer) => { delete (a as Partial<Answer>).priceImpactPct; }],
      ["more in than asked", (a: Answer) => { a.inAmount = "25000001"; }],
      ["less in than asked", (a: Answer) => { a.inAmount = "24999999"; }],
    ] as const) {
      fresh();
      jupiter.tamper = tamper;
      say((await rail.quote(buyStock)) === null, `${what} is no answer`);
    }
    fresh();
    const nowhere = await rail.quote(order(COIN, STOCK, 1_000_000n)).then(() => null, (x: Error) => x);
    say(nowhere instanceof NoRouteError, "a trade with no dollars in it is not offered", nowhere);
    for (const method of ["getLatestBlockhash", "simulateTransaction"]) {
      fresh();
      const quote = (await rail.quote(buyStock))!;
      chain.down = method;
      const e = await rail.build(buyStock, quote).then(() => null, (x: Error) => x);
      say(e instanceof RoutePreflightUnavailableError, `${method} fails: nobody is told the route was bad`, e);
    }
    say((await rail.status()).state === "BRIDGE_PENDING", "it never says that an order is done");
    say(rail.supports("solana", "solana") && !rail.supports("solana", "base") && !rail.supports("base", "base"), "it serves Solana to Solana and nothing else");
  }

  /* ───────────── the router ───────────── */
  console.log("\nwhich rail is asked");
  {
    const { routeIntent, dispatchFor } = await import("@/lib/execution/router");
    const report: { considered?: RouteDecision["considered"] } = {};
    const usd = (n: number) => String(n);
    const relayQuote = (out: string, outUsd: number) => () => ({
      status: 200,
      body: { requestId: "0x1", details: { currencyIn: { amount: "25000000", amountUsd: usd(25) }, currencyOut: { amount: out, amountUsd: usd(outUsd), currency: { decimals: 8 } }, timeEstimate: 1 } },
    });
    fresh();
    relay = relayQuote("17000000", 24.99);
    let d = await routeIntent(buyStock, report);
    say(d?.best.provider === "SIGMA_SOLANA" && asked.relay === 0, "Jupiter first; Relay is not asked when it answers", d?.best.provider);

    fresh();
    jupiter.says = { status: 400, body: { error: "Not tradable" } };
    d = await routeIntent(buyStock, report);
    say(d?.best.provider === "RELAY" && asked.relay === 1 && /Not tradable/.test(report.considered?.[0].rejected ?? ""), "Relay when Jupiter has no way", JSON.stringify(report.considered?.map((c) => c.rejected)));

    fresh();
    jupiter.impact = "0.2501";
    d = await routeIntent(buyStock, report);
    say(d?.best.provider === "RELAY" && /2501bps exceeds/.test(report.considered?.[0].rejected ?? ""), "and when Jupiter's way loses more than a quarter", JSON.stringify(report.considered?.map((c) => c.rejected)));
    fresh();
    jupiter.impact = "0.25";
    d = await routeIntent(buyStock, report);
    say(d?.best.provider === "SIGMA_SOLANA", "a quarter is still allowed", d?.best.provider);

    fresh();
    jupiter.says = { status: 400, body: { error: "No routes found" } };
    relay = () => ({ status: 400, body: { message: "Unsupported currency" } });
    d = await routeIntent(buyStock, report);
    say(d === null && report.considered?.length === 2 && report.considered[0].provider === "SIGMA_SOLANA", "nobody has a way: none is made up, and both reasons are kept", JSON.stringify(report.considered?.map((c) => [c.provider, c.rejected])));
    for (let i = 0; i < 8; i++) await routeIntent(buyStock, report);
    fresh();
    d = await routeIntent(buyStock, report);
    say(d?.best.provider === "SIGMA_SOLANA", "however often it says no, it is asked again", d?.best.provider);

    jupiter.says = { status: 429, body: {} };
    for (let i = 0; i < 5; i++) await routeIntent(buyStock, report);
    fresh();
    await routeIntent(buyStock, report);
    say(asked.jupiter.length === 0, "five times no answer: left alone for a minute", asked.jupiter.length);
    const now = Date.now;
    Date.now = () => now() + 61_000;
    d = await routeIntent(buyStock, report);
    Date.now = now;
    say(d?.best.provider === "SIGMA_SOLANA", "and asked again after it", d?.best.provider);

    fresh();
    chain.down = "getMultipleAccounts";
    for (let i = 0; i < 6; i++) await routeIntent(order(USDC, UNSEEN, 25_000_000n), report);
    const told = report.considered?.[0].rejected ?? "";
    fresh();
    d = await routeIntent(order(USDC, UNSEEN, 25_000_000n), report);
    say(d?.best.provider === "SIGMA_SOLANA" && /RoutePreflightUnavailable/.test(told), "our own node's silence is not held against Jupiter", `${d?.best.provider} ${told}`);

    const { outsideCoin: _, ...unlooked } = order(USDC, COIN, 25_000_000n);
    say(dispatchFor(unlooked).kind === "solana-native", "a coin nobody has looked up stays with Sigma's own market");
    const refused = await routeIntent(unlooked).then(() => false, () => true);
    say(refused, "and the router will not price it");
    say(dispatchFor(order(USDC, COIN, 1n)).kind === "solana-outside-coin", "one that was looked up goes to the rail");
    const { outsideCoin: __, ...stock } = order(STOCK, USDC, 1n);
    say(dispatchFor(stock).kind === "solana-spot-equity" && dispatchFor({ ...buyStock, outsideCoin: undefined }).kind === "solana-spot-equity", "a stock goes there both ways without being looked up");
  }

  /* ───────────── what the person is told ───────────── */
  console.log("\nwhat the person is told");
  {
    const { routeIntent } = await import("@/lib/execution/router");
    const { noRoute, notBuilt, notOutside } = await import("@/lib/execution/refusal");
    const stock: Ordered = { side: "buy", symbol: "NVDAX", sameChain: true };
    const sale: Ordered = { side: "sell", symbol: null, sameChain: true };
    const says = (what: string, no: { status: number; code: string; detail: string }, status: number, code: string, words: RegExp, never: RegExp) =>
      say(no.status === status && no.code === code && words.test(no.detail) && !never.test(no.detail), what, JSON.stringify(no));
    const refusal = async (first: () => void, o = stock) => {
      fresh();
      first();
      const e = await attempt(buyStock);
      if (!(e instanceof UnsafeRouteError)) throw new Error(`it was not refused: ${e}`);
      return notBuilt(e, o);
    };
    says("no SOL for the network", await refusal(() => { chain.world = having([OWNER, walletAccount(600_000n)]); }),
      402, "INSUFFICIENT_SOL_FOR_RENT", /^Buying NVDAX needs a little more SOL .*Nothing was charged\.$/, /price|moved/);
    says("the price moved", await refusal(() => { chain.delivers = (n) => n / 2n; }),
      409, "PRICE_MOVED", /^The price of NVDAX moved .*Nothing was charged\. Try again\.$/, /SOL/);
    says("a venue is paused, and nobody knows more", await refusal(() => { chain.fails = { err: { InstructionError: [4, { Custom: 6032 }] }, logs: [`Program ${VENUE_PROGRAM} failed: custom program error: 0x1790`] }; }),
      422, "WOULD_FAIL", /^NVDAX can't be bought right now\. .*turned it down\. Nothing was charged\.$/, /price|SOL|again/);
    says("nobody can read the route", await refusal(() => { jupiter.tamper = (a) => bytes(a, (d) => { d[34] = 230; }); }, sale),
      502, "ROUTE_REFUSED", /^The route for this coin came back .*Nothing was sold\. Try again shortly\.$/, /price|SOL|bought/);

    const unsupported = () => ({ status: 400, body: { message: "Unsupported currency" } });
    const nowhere = async (first: () => void, o = stock) => {
      const report: { considered?: RouteDecision["considered"] } = {};
      fresh();
      relay = unsupported;
      first();
      const d = await routeIntent(buyStock, report);
      if (d) throw new Error("there was a way");
      return noRoute(report.considered ?? [], o);
    };
    says("Jupiter finds no way, Relay does not do stocks", await nowhere(() => { jupiter.says = { status: 400, body: { error: "No routes found" } }; }),
      422, "THIN_LIQUIDITY", /^NVDAX doesn't have enough liquidity .*Nothing was charged\.$/, /supported/);
    says("Jupiter is silent, Relay does not do stocks", await nowhere(() => { jupiter.says = { status: 429, body: {} }; }),
      422, "ROUTING_UNAVAILABLE", /^Routing for NVDAX is unavailable .*Nothing was charged\.$/, /supported|liquidity/);
    says("a coin Jupiter does not trade", await nowhere(() => { jupiter.says = { status: 400, body: { error: "Not tradable" } }; }, sale),
      422, "NO_ROUTE", /^This coin isn't supported .*can't be sold.*Nothing was sold\.$/, /bought|charged/);
    says("a refusal in words we do not know", await nowhere(() => { jupiter.says = { status: 400, body: { error: "Market closed until Monday" } }; }),
      422, "NO_ROUTE", /refused it \("Market closed until Monday"\)\. Nothing was charged\.$/, /no route:|Error/);
    says("the only way loses more than a quarter", await nowhere(() => { jupiter.impact = "0.31"; }),
      422, "ROUTE_TOO_COSTLY", /more than 25% below what you'd pay.*Nothing was charged\.$/, /supported/);
    says("a coin that is ours", notOutside("sigma", "buy"), 400, "USE_EXISTING_DEX", /its own market on Sigma/, /isn't a coin/);
    says("something that is no coin", notOutside("none", "sell"), 400, "NOT_A_COIN", /can be sold\. Nothing was sold\.$/, /Sigma|bought/);
  }

  /* ───────────── is it ours? ───────────── */
  console.log("\nwhose market is it?");
  {
    const { marketOf } = await import("@/lib/execution/solana/outsideCoin");
    const connection = lookup();
    const at = (seed: string, program: PublicKey) => PublicKey.findProgramAddressSync([Buffer.from(seed), COIN.toBuffer()], program)[0];
    const curve = at("market", LAUNCHPAD);
    const pool = at("pool", DEX);
    const theirs = (owner: PublicKey, data = Buffer.alloc(200, 7)): Account => ({ owner, lamports: RENT, data });
    const coin = COIN.toBase58();
    const of = async (mint: string, w: World = START, down: string | null = null) => {
      fresh(w);
      chain.down = down;
      return marketOf(mint, connection).catch((e: Error) => e);
    };
    say((await of(coin)) === "outside", "no launch, no curve and no pool: somebody else's");
    launched = [coin];
    say((await of(coin)) === "sigma", "launched here: ours");
    launched = [];
    say((await of(coin, having([curve, theirs(LAUNCHPAD)]))) === "sigma", "launched here, and its row was never written: ours");
    say((await of(coin, having([pool, theirs(DEX)]))) === "sigma", "a pool of ours: ours");
    say((await of(coin, having([curve, theirs(LAUNCHPAD, Buffer.alloc(0))]))) === "sigma", "a curve we could not read: ours all the same");
    for (const [what, place] of [["curve", curve], ["pool", pool]] as const) {
      say((await of(coin, having([place, walletAccount(5n)]))) === "outside", `somebody sent SOL to where a ${what} would be: still somebody else's`);
      say((await of(coin, having([place, theirs(STRANGER)]))) === "outside", `and so is another program's account there`);
    }
    say((await of(coin, having([curve, theirs(DEX)], [pool, theirs(LAUNCHPAD)]))) === "outside", "each place counts only for its own program");
    say((await of(USDC_MINT)) === "none", "the dollars themselves are no coin to buy");
    for (const nothing of ["BonkButNotAnAddress", `${coin} `, `solana:${coin}`, "0x0E09FaBB73Bd3Ade0a17ECC321fD13a19e81cE82"]) {
      say((await of(nothing)) === "none", `"${nothing.replace(coin, "<coin>")}" is no address`);
    }
    launched = "down";
    say((await of(coin)) instanceof Error, "the launches cannot be read: not somebody else's");
    launched = [];
    say((await of(coin, START, "getMultipleAccounts")) instanceof Error, "the chain cannot be read: not somebody else's");
    for (const name of Object.keys(PROGRAMS)) {
      const child = spawnSync(process.execPath, [...process.execArgv, process.argv[1], name], { encoding: "utf8" });
      say(/^refused: .*no address on this network/m.test(child.stdout), `${name} is not set: not somebody else's`, `${child.stdout}${child.stderr}`.slice(0, 400));
    }
  }

  /* ───────────── the amount typed is the amount paid ───────────── */
  console.log("\nthe amount typed is the amount paid");
  {
    const { orderWithin } = await import("@/lib/execution/allIn");
    const { computeCrossChainFeeMicroUsd } = await import("@/lib/launchpad/fees");
    const schedules: Array<[string, (n: bigint) => bigint]> = [
      ["0.70% on Solana", (n) => (n * 70n) / 10_000n],
      ["the bands between chains", (n) => computeCrossChainFeeMicroUsd(n)],
      ["the bands, referred", (n) => computeCrossChainFeeMicroUsd(n, { referred: true })],
    ];
    for (const [what, fee] of schedules) {
      let wrong = "";
      const check = (total: bigint) => {
        const n = orderWithin(total, fee);
        if (n < 0n || n + (n > 0n ? fee(n) : 0n) > total || n + 1n + fee(n + 1n) <= total) wrong ||= `${total} -> ${n}`;
      };
      for (const at of [2_000_000n, 5_000_000n, 5_100_000n, 47_500_000n, 48_450_000n, 190_000_000n, 190_950_000n, 25_000_000n, 15_000_000_000n]) {
        for (let k = -120n; k <= 120n; k++) check(at + k);
      }
      for (let n = 1n; n < 10n ** 13n; n = n * 3n + 7n) check(n);
      say(wrong === "", what, wrong);
    }
    say(orderWithin(25_000_000n, schedules[0][1]) === 24_826_217n, "$25 typed is an order of $24.83 and a fee of $0.17", orderWithin(25_000_000n, schedules[0][1]));
    say(orderWithin(0n, schedules[1][1]) === 0n, "nothing typed is nothing");
  }

  console.log(`\n${passed} passed, ${failed.length} failed`);
  for (const f of failed) console.log(`  FAILED: ${f}`);
  process.exit(failed.length > 0 ? 1 : 0);
}
void main().catch((e) => {
  console.log("the check itself broke:", e);
  process.exit(1);
});

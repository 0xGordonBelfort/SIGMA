// The stage a check plays an order on: somebody with 1 SOL and $100, a pretend
// Jupiter, a pretend market and a pretend Solana (imitation.ts), all on this
// machine. Loading it puts them where `fetch` was, and nobody else is ever asked.
//
// Used by checks only, never by the app.

import { createPublicKey, randomUUID, verify } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import {
  type AddressLookupTableAccount,
  ComputeBudgetProgram,
  Connection,
  Keypair,
  PublicKey,
  SystemProgram,
  TransactionInstruction,
  TransactionMessage,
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
  type Account,
  type Chain,
  land,
  mintAccount,
  RENT,
  tableAccount,
  tokenAccount,
  walletAccount,
  world,
  type World,
} from "./imitation";
import { USDC_MINT, WSOL_MINT } from "./venues";

export const JUPITER = "JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4";
const EVENTS = "D8cy77BBepLMngZx6ZukaTff5hCt1HrWyKk3Hnd9oitf";

export const key = () => Keypair.generate().publicKey;
/** Whose orders these are, and what signs them. */
export const SIGNER = Keypair.generate();
export const OWNER = SIGNER.publicKey;
export const STRANGER = key();
/** Jupiter's wallet that pays the network for somebody without SOL. */
const PAYER = Keypair.generate();
export const GAS = PAYER.publicKey;
const VENUE = key();
export const VENUE_PROGRAM = key();
export const TABLE = key();
export const USDC = new PublicKey(USDC_MINT);
export const WSOL = new PublicKey(WSOL_MINT);
export const STOCK = new PublicKey("Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh"); // NVDAX: Token-2022, in the registry
export const COIN = key();
export const UNSEEN = key(); // a coin nobody has asked about before
/** Sigma's own programs. The app reads their addresses when its modules load, so
 *  a check loads those only after this file. */
export const LAUNCHPAD = key();
export const DEX = key();
export const PROGRAMS = { NEXT_PUBLIC_SIGMA_PROGRAM_ID: LAUNCHPAD, NEXT_PUBLIC_SIGMA_DEX_PROGRAM_ID: DEX };
for (const [name, id] of Object.entries(PROGRAMS)) {
  process.env[name] = process.env[`${name}_MAINNET`] = id.toBase58();
}
const programOf = (mint: PublicKey) => (mint.equals(STOCK) ? TOKEN_2022_PROGRAM_ID : TOKEN_PROGRAM_ID);
export const accountOf = (mint: PublicKey, owner = OWNER) =>
  getAssociatedTokenAddressSync(mint, owner, true, programOf(mint));
const COINS = [USDC, WSOL, STOCK, COIN, UNSEEN];
const poolOf = new Map(COINS.map((m) => [m.toBase58(), key()]));
/** Where Jupiter keeps what it takes, in each of them. */
const tillOf = new Map(COINS.map((m) => [m.toBase58(), key()]));

/** What Jupiter has it for: millionths of a dollar for so many of a coin's
 *  smallest unit. */
export const PRICE: Record<string, [usd: bigint, raw: bigint]> = {
  [USDC_MINT]: [1n, 1n],
  [WSOL_MINT]: [60n, 1_000n], // $60
  [STOCK.toBase58()]: [147n, 100n], // $147 a token of 8 decimals, $146.59 a share
  [COIN.toBase58()]: [1n, 400n], // $0.0025, 6 decimals
  [UNSEEN.toBase58()]: [1n, 400n],
};

/** The shares one token of the stock stands for. */
export const SHARES = 1.00282;

/* ───────────── a pretend Solana ───────────── */

export const held = (mint: PublicKey, n: bigint, o: { owner?: PublicKey; lamports?: bigint } = {}): Account =>
  tokenAccount(mint, o.owner ?? OWNER, n, { program: programOf(mint), lamports: o.lamports });
export const IN_TABLE = [VENUE_PROGRAM, USDC, WSOL, STOCK, COIN, ...poolOf.values()];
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
  ...[...tillOf].map(([m, till]): [PublicKey, Account] => [till, held(new PublicKey(m), 0n, { owner: GAS })]),
  [GAS, walletAccount(31_000_000_000n)],
  [accountOf(USDC, STRANGER), held(USDC, 0n, { owner: STRANGER })],
  [accountOf(STOCK, STRANGER), held(STOCK, 0n, { owner: STRANGER })],
];
/** 1 SOL and $100. */
export const START = world([...everywhere, [OWNER, walletAccount(1_000_000_000n)], [accountOf(USDC), held(USDC, 100_000_000n)]]);
export const having = (...more: Array<[PublicKey, Account | null]>): World => {
  const w = new Map(START);
  for (const [k, a] of more) {
    if (a) w.set(k.toBase58(), a);
    else w.delete(k.toBase58());
  }
  return w;
};
export const chain: Chain & { down: string | null; deaf: ((method: string, params: unknown[]) => boolean) | null; quiet: string | null; asks: string[] } = {
  world: START,
  blockhash: key().toBase58(),
  height: 5_000,
  down: null,
  /** Single questions that it doesn't answer, by what they ask. */
  deaf: null,
  /** A question it thinks about for five seconds, and then can't answer. */
  quiet: null,
  asks: [],
};
const node = createServer((req, res) => {
  const parts: Buffer[] = [];
  req.on("data", (d: Buffer) => parts.push(d));
  req.on("end", () => {
    const { id, method, params } = JSON.parse(Buffer.concat(parts).toString()) as { id: string; method: string; params: unknown[] };
    chain.asks.push(method);
    if (chain.down === method || chain.deaf?.(method, params)) return res.writeHead(503).end();
    if (chain.quiet === method) return void setTimeout(() => res.writeHead(503).end(), 5_000);
    let answer: object;
    try {
      answer = { result: askNode(chain, method, params) };
    } catch (e) {
      answer = { error: { code: -32_000, message: (e as Error).message } };
    }
    res.end(JSON.stringify({ jsonrpc: "2.0", id, ...answer }));
  });
});
/** Opens the node, and points the app at it. */
export async function raise(): Promise<void> {
  await new Promise<void>((ready) => node.listen(0, "127.0.0.1", ready));
  process.env.SOLANA_MAINNET_RPC_URL = `http://127.0.0.1:${(node.address() as AddressInfo).port}`;
}
export const lookup = () =>
  new Connection(process.env.SOLANA_MAINNET_RPC_URL!, { commitment: "confirmed", disableRetryOnRateLimit: true });

/** The lookup table, for whoever takes a transaction apart. */
export const tables = () => [{ key: TABLE, state: { addresses: IN_TABLE } } as unknown as AddressLookupTableAccount];

/** Launches the database knows of, and the table the app finds them in. */
export const launches: { known: string[] | "down" } = { known: [] };
export const tokenLaunch = {
  findUnique: async ({ where }: { where: { mint: string } }) => {
    if (launches.known === "down") throw new Error("the database is not there");
    return launches.known.includes(where.mint) ? { id: "a launch" } : null;
  },
};

/* ───────────── a pretend Jupiter ───────────── */

export type Meta = { pubkey: string; isSigner: boolean; isWritable: boolean };
export type Ix = { programId: string; accounts: Meta[]; data: string };
export type Answer = {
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
export const meta = (k: PublicKey | string, flags = ""): Meta => ({
  pubkey: typeof k === "string" ? k : k.toBase58(),
  isSigner: flags.includes("s"),
  isWritable: flags.includes("w"),
});
export const ix = (program: PublicKey | string, accounts: Meta[], data: Buffer | number[]): Ix => ({
  programId: typeof program === "string" ? program : program.toBase58(),
  accounts,
  data: Buffer.from(data as Buffer).toString("base64"),
});
export const u64 = (n: bigint) => {
  const b = Buffer.alloc(8);
  b.writeBigUInt64LE(n);
  return b;
};
export const open = (mint: PublicKey, owner = OWNER, payer = OWNER): Ix =>
  ix(ASSOCIATED_TOKEN_PROGRAM_ID, [meta(payer, "sw"), meta(accountOf(mint, owner), "w"), meta(owner), meta(mint), meta(SystemProgram.programId), meta(programOf(mint))], [1]);
export const send = (to: PublicKey, lamports: bigint): Ix =>
  ix(SystemProgram.programId, [meta(OWNER, "sw"), meta(to, "w")], Buffer.concat([Buffer.from([2, 0, 0, 0]), u64(lamports)]));
export const close = (account: PublicKey, to = OWNER): Ix =>
  ix(TOKEN_PROGRAM_ID, [meta(account, "w"), meta(to, "w"), meta(OWNER, "s")], [9]);
export const budget = (d: Buffer): Ix => ix(ComputeBudgetProgram.programId, [], d);
const unitPrice = (n: bigint) => budget(Buffer.concat([Buffer.from([3]), u64(n)]));

export type Pretend = {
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
export const jupiter = usual();
type Said = { status: number; body: unknown };
/** Relay does no stocks, and says so. */
const unsupported = (): Said => ({ status: 400, body: { message: "Unsupported currency" } });
const notPaid = (): Said => ({ status: 200, body: { status: "waiting" } });
export type RelayAsked = { path: string; key: string | null; body: Record<string, unknown> };
/** What it offers, and what it tells about an order. "nothing": no answer at all. */
export const relay: { says: (asked: RelayAsked) => Said | "nothing"; tells: (order: string) => Said | "nothing"; heard: RelayAsked[] } = {
  says: unsupported,
  tells: notPaid,
  heard: [],
};

/** What Jupiter's order desk answers: a finished transaction. */
export type Order = {
  gasless: boolean;
  /** base64 */
  transaction: string;
  requestId?: string;
  lastValidBlockHeight?: string;
  inAmount: string;
  outAmount: string;
  slippageBps: number;
  feeBps: number;
  priceImpactPct: string;
  routePlan: Answer["routePlan"];
};
export type Desk = {
  /** What it takes for paying the network, in bps. Null: it does not pay. */
  takes: number | null;
  /** The way leads over SOL, which needs an account for a moment. */
  overSol: boolean;
  /** What the order is turned into before it is put together, and the answer
   *  before it goes out. */
  tamper: (a: Answer, asked: number) => void;
  retouch: (o: Order, asked: number) => void;
  /** Instead of an answer. */
  says: Pretend["says"];
  /** What becomes of a signed one: on chain · on chain, and the answer is lost ·
   *  never arrived · or what is said to it instead. */
  lands: "yes" | "unheard" | "lost" | Said;
};
const open247 = (): Desk => ({ takes: 3, overSol: false, tamper: () => {}, retouch: () => {}, says: null, lands: "yes" });
export const desk = open247();
/** The orders it has written, by their number. */
const written = new Map<string, Buffer>();

type Question = { q: Record<string, string>; key: string | null };
export const asked: { jupiter: Question[]; desk: Question[]; execute: Array<{ requestId: string; key: string | null }>; relay: number; strays: string[] } = {
  jupiter: [],
  desk: [],
  execute: [],
  relay: 0,
  /** Whom the app must never ask, and did. */
  strays: [],
};

/** The parts of a swap. `takes`: Jupiter pays for it, and keeps so much. */
function swapFor(q: URLSearchParams, takes?: number): Answer {
  const sell = new PublicKey(q.get("inputMint")!);
  const buy = new PublicKey(q.get("outputMint")!);
  const n = BigInt(q.get("amount")!);
  const [inUsd, inRaw] = PRICE[sell.toBase58()];
  const [outUsd, outRaw] = PRICE[buy.toBase58()];
  const kept = BigInt(Math.round((1 - Number(jupiter.impact)) * 1_000_000));
  const out = (n * inUsd * outRaw * kept * BigInt(10_000 - (takes ?? 0))) / (inRaw * outUsd * 10_000_000_000n);
  // route_v2: 100% of coin 0 into coin 1 over one step that has no settings.
  const limits = Buffer.alloc(6); // slippage, platform fee, share of a better price
  limits.writeUInt16LE((jupiter.slippage ?? 50) & 0xffff, 0);
  limits.writeUInt16LE(takes ?? 0, 2);
  const data = Buffer.concat([
    Buffer.from("bb64facc31c4af14", "hex"),
    u64(n),
    u64(out),
    limits,
    Buffer.from([1, 0, 0, 0, 0, 0x10, 0x27, 0, 1]),
  ]);
  const paid = takes !== undefined;
  const sol = sell.equals(WSOL) || buy.equals(WSOL) || (paid && desk.overSol);
  /** They pay for that account too, and take it back once it is closed. */
  const lends = paid && sol && !chain.world.has(accountOf(WSOL).toBase58());
  return {
    inAmount: n.toString(),
    outAmount: out.toString(),
    slippageBps: jupiter.slippage,
    priceImpactPct: jupiter.impact,
    routePlan: [{ swapInfo: { label: jupiter.label } }],
    computeBudgetInstructions: [unitPrice(jupiter.price)],
    setupInstructions: sell.equals(WSOL)
      ? [open(WSOL), send(accountOf(WSOL), n), ix(TOKEN_PROGRAM_ID, [meta(accountOf(WSOL), "w")], [17]), open(buy)]
      : [...(lends ? [open(WSOL, OWNER, GAS)] : []), ...(paid && buy.equals(WSOL) ? [] : [open(buy, OWNER, paid ? GAS : OWNER)])],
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
        ...(takes ? [meta(tillOf.get(buy.toBase58())!, "w")] : []),
        // the step: its venue, whom it takes from, whom it pays, its two pools
        meta(VENUE_PROGRAM),
        meta(accountOf(sell), "w"),
        meta(accountOf(buy), "w"),
        meta(poolOf.get(sell.toBase58())!, "w"),
        meta(poolOf.get(buy.toBase58())!, "w"),
        ...(paid && desk.overSol ? [meta(accountOf(WSOL), "w")] : []),
      ],
      data
    ),
    cleanupInstruction: sol ? close(accountOf(WSOL)) : null,
    otherInstructions: lends ? [send(GAS, RENT)] : [],
    tipInstruction: null,
    addressesByLookupTableAddress: { [TABLE.toBase58()]: [] },
  };
}

/** Below this a wallet is taken for one without SOL. */
const POOR = 10_000_000n;

/** An order as its desk writes it: finished, and signed by nobody yet. */
function orderFor(q: URLSearchParams, n: number): Order {
  const [sell, taker] = [new PublicKey(q.get("inputMint")!), q.get("taker")!];
  const covers = desk.takes !== null && (chain.world.get(taker)?.lamports ?? 0n) < POOR;
  const a = swapFor(q, covers ? desk.takes! : undefined);
  desk.tamper(a, n);
  const real = (i: Ix) =>
    new TransactionInstruction({
      programId: new PublicKey(i.programId),
      keys: i.accounts.map((k) => ({ ...k, pubkey: new PublicKey(k.pubkey) })),
      data: Buffer.from(i.data, "base64"),
    });
  const message = new TransactionMessage({
    payerKey: covers ? GAS : OWNER,
    recentBlockhash: chain.blockhash,
    instructions: [
      ComputeBudgetProgram.setComputeUnitLimit({ units: 180_000 }),
      ...[...a.computeBudgetInstructions, ...a.setupInstructions, a.swapInstruction].map(real),
      ...(a.cleanupInstruction ? [real(a.cleanupInstruction)] : []),
      ...a.otherInstructions.map(real),
    ],
  }).compileToV0Message(tables());
  const there = amountOf(chain.world.get(accountOf(sell).toBase58())) >= BigInt(a.inAmount);
  const [inUsd, inRaw] = PRICE[sell.toBase58()];
  const [outUsd, outRaw] = PRICE[q.get("outputMint")!];
  const worth = (raw: string, usd: bigint, per: bigint) => (Number(raw) * Number(usd)) / Number(per);
  const o: Order = {
    gasless: covers,
    transaction: there ? Buffer.from(new VersionedTransaction(message).serialize()).toString("base64") : "",
    requestId: randomUUID(),
    lastValidBlockHeight: String(chain.height + 149), // its node is a block behind ours
    inAmount: a.inAmount,
    outAmount: a.outAmount,
    slippageBps: jupiter.slippage ?? 50,
    feeBps: covers ? desk.takes! : 2,
    // A loss is below zero here, and what it takes is part of it.
    priceImpactPct: String(worth(a.outAmount, outUsd, outRaw) / worth(a.inAmount, inUsd, inRaw) - 1),
    routePlan: a.routePlan,
  };
  written.set(o.requestId!, Buffer.from(message.serialize()));
  desk.retouch(o, n);
  return o;
}

const wasSigned = (message: Uint8Array, signature: Uint8Array, by: PublicKey) =>
  verify(
    null,
    message,
    createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: by.toBuffer().toString("base64url") }, format: "jwk" }),
    signature
  );

/** The user has signed: Jupiter signs too, and lands it. It knows an order again
 *  that it has landed. */
function execute({ signedTransaction, requestId }: { signedTransaction: string; requestId: string }): Said {
  if (typeof desk.lands === "object") return desk.lands;
  if (desk.lands === "lost") throw new TypeError("fetch failed");
  const no = (code: number, error: string): Said => ({ status: 200, body: { status: "Failed", code, error } });
  const tx = VersionedTransaction.deserialize(Buffer.from(signedTransaction, "base64"));
  const message = Buffer.from(tx.message.serialize());
  if (!written.get(requestId)?.equals(message)) return no(-1, "Order not found, it might have expired");
  if (!wasSigned(message, tx.signatures[1], OWNER)) return no(-1003, "Transaction not fully signed");
  tx.sign([PAYER]);
  const l =
    chain.landed?.find((x) => Buffer.from(x.tx.signatures[0]).equals(Buffer.from(tx.signatures[0]))) ?? land(chain, tx);
  if (desk.lands === "unheard") throw new TypeError("terminated");
  return { status: 200, body: { status: l.err ? "Failed" : "Success", signature: l.signature, slot: String(l.height + 40), code: l.err ? 6001 : 0 } };
}

/* ───────────── a pretend market ───────────── */

/** What others say things cost, in dollars. Null: they do not answer. Everybody
 *  else the app asks for a price is silent all the time. */
const fair = () => ({
  /** One coin, one token of the stock, one SOL: the pools a page is drawn from. */
  coin: 0.0025 as number | null,
  token: 147 as number | null,
  sol: 60 as number | null,
  /** SOL again, as the app's own price of it is read. */
  oracle: 60 as number | null,
  /** One share: an order book, and the company's own price. */
  book: 146.6 as number | null,
  company: 146.58 as number | null,
  /** What a coin costs by Jupiter's own list, for those it has. Null: it doesn't answer. */
  listed: {} as Record<string, number> | null,
});
export const market = fair();

const pair = (chain: string, base: PublicKey, usd: number) => ({
  chainId: chain,
  dexId: "a-dex",
  url: "https://dexscreener.com/x",
  pairAddress: poolOf.get(base.toBase58())!.toBase58(),
  baseToken: { address: base.toBase58(), symbol: "IT", name: "It" },
  quoteToken: base.equals(WSOL) ? { address: USDC_MINT, symbol: "USDC", name: "USDC" } : { address: WSOL_MINT, symbol: "SOL", name: "SOL" },
  priceUsd: String(usd),
  marketCap: usd * 1e9,
  liquidity: { usd: 500_000 },
});
function priceSaid(url: URL): Said {
  const silent: Said = { status: 404, body: {} }; // a 5xx is asked again, after a wait
  if (url.host === "api.dexscreener.com") {
    const [chainId, ids] = url.pathname.split("/").slice(-2);
    const known: Array<[PublicKey, number | null]> = [[COIN, market.coin], [STOCK, market.token], [WSOL, market.sol]];
    const found = known.filter(([c, usd]) => usd !== null && ids.split(",").includes(c.toBase58()));
    return { status: 200, body: found.map(([c, usd]) => pair(chainId, c, usd!)) };
  }
  if (url.host === "api.coingecko.com" && url.pathname.endsWith("/simple/price") && market.oracle !== null) {
    return { status: 200, body: { solana: { usd: market.oracle } } };
  }
  if (url.host === "api.hyperliquid.xyz" && market.book !== null) {
    const level = (px: number) => [{ px: String(px), sz: "900", n: 1 }];
    return { status: 200, body: { time: Date.now(), levels: [level(market.book * 0.9999), level(market.book * 1.0001)] } };
  }
  const { listed } = market;
  if (url.host === "api.jup.ag" && url.pathname === "/price/v3" && listed !== null) {
    const asked = (url.searchParams.get("ids") ?? "").split(",");
    const known = asked.flatMap((coin) => {
      const company = coin === STOCK.toBase58() ? market.company : null;
      return coin in listed || company !== null ? [[coin, { usdPrice: listed[coin], ...(company === null ? {} : { stockData: { price: company } }) }] as const] : [];
    });
    // One it has no price for is left out of its answer. (Without the company's own it says nothing.)
    if (known.length > 0 || !asked.includes(STOCK.toBase58())) return { status: 200, body: Object.fromEntries(known) };
  }
  return silent;
}

const reply = ({ status, body }: Said) => new Response(typeof body === "string" ? body : JSON.stringify(body), { status });
const wire = globalThis.fetch;
globalThis.fetch = (async (input: string | URL, init?: RequestInit) => {
  const url = new URL(String(input));
  if (url.hostname === "127.0.0.1") return wire(input, init); // the node above
  const its = new Headers(init?.headers).get("x-api-key");
  if (url.host === "api.jup.ag" && ["/swap/v2/build", "/swap/v2/order"].includes(url.pathname)) {
    const builds = url.pathname.endsWith("build");
    const [who, list] = builds ? [jupiter, asked.jupiter] : [desk, asked.desk];
    list.push({ q: Object.fromEntries(url.searchParams), key: its });
    if (who.says === "nothing") throw new TypeError("fetch failed");
    if (who.says) return reply(who.says);
    if (!builds) return reply({ status: 200, body: orderFor(url.searchParams, list.length) });
    const a = swapFor(url.searchParams);
    jupiter.tamper(a, list.length);
    return reply({ status: 200, body: a });
  }
  if (url.host === "api.jup.ag" && url.pathname === "/swap/v2/execute" && init?.method === "POST") {
    const signed = JSON.parse(String(init.body)) as Parameters<typeof execute>[0];
    asked.execute.push({ requestId: signed.requestId, key: its });
    return reply(execute(signed));
  }
  if (url.host === "api.relay.link" && ["/quote", "/quote/v2", "/quote/v3"].includes(url.pathname)) {
    asked.relay++;
    relay.heard.push({ path: url.pathname, key: its, body: JSON.parse(String(init?.body)) });
    const said = relay.says(relay.heard[relay.heard.length - 1]);
    if (said === "nothing") throw new TypeError("fetch failed");
    return reply(said);
  }
  if (url.host === "api.relay.link" && url.pathname === "/intents/status/v3") {
    const said = relay.tells(url.searchParams.get("requestId")!);
    if (said === "nothing") throw new TypeError("fetch failed");
    return reply(said);
  }
  if (url.host === "api.relay.link" || url.pathname.startsWith("/swap/")) {
    asked.strays.push(`${init?.method ?? "GET"} ${url.host}${url.pathname}`);
    throw new Error("nobody the app should ask");
  }
  return reply(priceSaid(url));
}) as typeof fetch;

/** Everything as it was, in this world. What the app itself keeps stays. */
export function fresh(w: World = START) {
  Object.assign(jupiter, usual());
  Object.assign(desk, open247());
  Object.assign(market, fair());
  Object.assign(relay, { says: unsupported, tells: notPaid, heard: [] });
  launches.known = [];
  asked.jupiter = [];
  asked.desk = [];
  asked.execute = [];
  asked.relay = 0;
  chain.world = w;
  chain.landed = [];
  chain.shownAs = { [STOCK.toBase58()]: SHARES };
  chain.delivers = undefined;
  chain.fails = null;
  chain.behind = null;
  chain.down = null;
  chain.deaf = null;
  chain.quiet = null;
  chain.asks = [];
}

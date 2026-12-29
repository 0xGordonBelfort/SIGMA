// The stage a check plays an order on: somebody with 1 SOL and $100, a pretend
// Jupiter, a pretend market and a pretend Solana (imitation.ts), all on this
// machine. Loading it puts them where `fetch` was, and nobody else is ever asked.
//
// Used by checks only, never by the app.

import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { ComputeBudgetProgram, Connection, Keypair, PublicKey, SystemProgram } from "@solana/web3.js";
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  getAssociatedTokenAddressSync,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
} from "@solana/spl-token";
import {
  askNode,
  type Account,
  type Chain,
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
const poolOf = new Map([USDC, WSOL, STOCK, COIN, UNSEEN].map((m) => [m.toBase58(), key()]));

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
export const chain: Chain & { down: string | null; asks: string[] } = {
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
/** Opens the node, and points the app at it. */
export async function raise(): Promise<void> {
  await new Promise<void>((ready) => node.listen(0, "127.0.0.1", ready));
  process.env.SOLANA_MAINNET_RPC_URL = `http://127.0.0.1:${(node.address() as AddressInfo).port}`;
}
export const lookup = () =>
  new Connection(process.env.SOLANA_MAINNET_RPC_URL!, { commitment: "confirmed", disableRetryOnRateLimit: true });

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
export const open = (mint: PublicKey, owner = OWNER): Ix =>
  ix(ASSOCIATED_TOKEN_PROGRAM_ID, [meta(OWNER, "sw"), meta(accountOf(mint, owner), "w"), meta(owner), meta(mint), meta(SystemProgram.programId), meta(programOf(mint))], [1]);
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
export const relay: { says: () => Said } = { says: unsupported };
export const asked: { jupiter: Array<{ q: Record<string, string>; key: string | null }>; relay: number } = { jupiter: [], relay: 0 };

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

/* ───────────── a pretend market ───────────── */

/** What others say things cost, in dollars. Null: they do not answer. Everybody
 *  else the app asks for a price is silent all the time. */
const fair = () => ({
  /** One coin, one token of the stock: the pools a page is drawn from. */
  coin: 0.0025 as number | null,
  token: 147 as number | null,
  /** One share: an order book, and the company's own price. */
  book: 146.6 as number | null,
  company: 146.58 as number | null,
});
export const market = fair();

const pair = (chain: string, base: PublicKey, usd: number) => ({
  chainId: chain,
  dexId: "a-dex",
  url: "https://dexscreener.com/x",
  pairAddress: poolOf.get(base.toBase58())!.toBase58(),
  baseToken: { address: base.toBase58(), symbol: "IT", name: "It" },
  quoteToken: { address: WSOL_MINT, symbol: "SOL", name: "SOL" },
  priceUsd: String(usd),
  marketCap: usd * 1e9,
  liquidity: { usd: 500_000 },
});
function priceSaid(url: URL): Said {
  const silent: Said = { status: 404, body: {} }; // a 5xx is asked again, after a wait
  if (url.host === "api.dexscreener.com") {
    const [chainId, ids] = url.pathname.split("/").slice(-2);
    const known: Array<[PublicKey, number | null]> = [[COIN, market.coin], [STOCK, market.token]];
    const found = known.filter(([c, usd]) => usd !== null && ids.split(",").includes(c.toBase58()));
    return { status: 200, body: found.map(([c, usd]) => pair(chainId, c, usd!)) };
  }
  if (url.host === "api.hyperliquid.xyz" && market.book !== null) {
    const level = (px: number) => [{ px: String(px), sz: "900", n: 1 }];
    return { status: 200, body: { time: Date.now(), levels: [level(market.book * 0.9999), level(market.book * 1.0001)] } };
  }
  if (url.host === "api.jup.ag" && url.pathname === "/price/v3" && market.company !== null) {
    return { status: 200, body: { [STOCK.toBase58()]: { stockData: { price: market.company } } } };
  }
  return silent;
}

const reply = ({ status, body }: Said) => new Response(typeof body === "string" ? body : JSON.stringify(body), { status });
const wire = globalThis.fetch;
globalThis.fetch = (async (input: string | URL, init?: RequestInit) => {
  const url = new URL(String(input));
  if (url.hostname === "127.0.0.1") return wire(input, init); // the node above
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
    return reply(relay.says());
  }
  if (url.host === "api.relay.link" || url.pathname.startsWith("/swap/")) {
    throw new Error(`the check asked ${url.host}${url.pathname}, which it must never do`);
  }
  return reply(priceSaid(url));
}) as typeof fetch;

/** Everything as it was, in this world. What the app itself keeps stays. */
export function fresh(w: World = START) {
  Object.assign(jupiter, usual());
  Object.assign(market, fair());
  relay.says = unsupported;
  launches.known = [];
  asked.jupiter = [];
  asked.relay = 0;
  chain.world = w;
  chain.landed = [];
  chain.shownAs = { [STOCK.toBase58()]: SHARES };
  chain.delivers = undefined;
  chain.fails = null;
  chain.behind = null;
  chain.down = null;
  chain.asks = [];
}

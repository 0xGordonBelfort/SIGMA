// A purchase and a sale for dollars, from the tap to the closed books, and what
// every list of the app says of them afterwards.
//
// The real routes and readers on a pretend Jupiter, market and Solana
// (solana/stage.ts) and a pretend database (ledger/imitation.ts). The wallet
// signs, the network takes the transaction or does not, and what is in the balance
// afterwards has to be what the chain shows. Every story has a server that has
// just started.
//
// Run: npx tsx src/lib/execution/routes.check.ts

import { createRequire } from "node:module";
import { PublicKey, VersionedTransaction } from "@solana/web3.js";
import { ImitationDb } from "@/lib/ledger/imitation";
import { amountOf, KEEP, RENT, walletAccount, type Account, type World } from "@/lib/execution/solana/imitation";
import {
  accountOf,
  asked,
  chain,
  COIN,
  desk,
  fresh,
  having,
  held,
  jupiter,
  LAUNCHPAD,
  launches,
  market,
  meta,
  open,
  OWNER,
  PRICE,
  raise,
  send,
  SHARES,
  SIGNER,
  START,
  STOCK,
  STRANGER,
  tokenLaunch,
  USDC,
  WSOL,
} from "@/lib/execution/solana/stage";

let passed = 0;
const failed: string[] = [];
const text = (v: unknown) => JSON.stringify(v, (_, x) => (typeof x === "bigint" ? String(x) : x));
const out = console.log.bind(console);
const say = (ok: boolean, what: string, got?: unknown) => {
  if (ok) passed++;
  else failed.push(what);
  out(`${ok ? "  ok  " : "  FAIL"} ${what}${ok ? "" : `: ${text(got)}`}`);
};

/* ───────────── the server ───────────── */

const ME = "somebody";
let signedIn: { id: string } | null = { id: ME };
/** What a route still does once its answer is out. */
const later: Array<() => Promise<unknown>> = [];

const load = createRequire(__filename);
const stoodIn = new Set<string>();
const stand = (id: string, exports: unknown) => {
  const at = load.resolve(id);
  stoodIn.add(at);
  load.cache[at] = { id: at, filename: at, loaded: true, exports } as unknown as NodeJS.Module;
};
stand("server-only", {});
stand("next/server", {
  NextResponse: load("next/dist/server/web/spec-extension/response").NextResponse,
  after: (work: () => Promise<unknown>) => void later.push(work),
});
stand("@/lib/auth", {
  getCurrentUser: async () => signedIn,
  requireUser: async () => signedIn ?? Promise.reject(new Error("nobody is signed in")),
});
stand("@/lib/ledger/reconcile", { solvencyBlock: async () => null }); // reads all books in plain SQL
stand("@/lib/marketplace/holdings", { splBalances: async () => new Map() }); // launches, on their own network

/** The wallet of an account from before wallets had a table of their own. */
let legacy: string | null = null;
/** Who brought them to Sigma, the code they signed up with, and how long after signing up
 *  the friend was written down. */
let invitedBy: string | null = null;
let cameWith: string | null = null;
let afterMs = 0;
const SIGNED_UP = new Date("2026-06-01T12:00:00Z");
const invite = (friend: string | null, code: string | null = friend && "a-code", after = 0) => {
  invitedBy = friend;
  cameWith = code;
  afterMs = after;
};
const me = () => ({
  id: ME,
  username: "me",
  displayName: null,
  avatarUrl: null,
  isPrivate: false,
  createdAt: SIGNED_UP,
  referredByCode: cameWith,
  asReferred: invitedBy ? { referrerId: invitedBy, createdAt: new Date(SIGNED_UP.getTime() + afterMs) } : null,
  embeddedWalletAddress: null,
  walletAddress: legacy,
  wallets: [{ address: OWNER.toBase58(), chainType: "SOLANA", provider: "PRIVY_EMBEDDED" }],
});
/** What they wrote about the coin the story is about. */
let about = { subjectId: "", assetClass: "MEME" };
const thesis = () => ({
  id: "a thesis", createdAt: new Date(), userId: ME, postId: null, quote: "Going up", heartCount: 0, stance: "LONG", ...about,
  subjectName: "It", assetTicker: "IT", assetChain: "solana", assetImageUrl: null, user: { ...me(), xAccount: null }, post: null, rewards: [],
});

/** The money watchers at work. */
let watchers: string[] = [];

const db = new ImitationDb();
/** A table with nothing in it. */
const empty = { findMany: async () => [], findFirst: async () => null, count: async () => 0 };
const others = ["tokenTrade", "dexSwap", "evmTrade", "perpsFillLedger", "marketToken", "block", "like", "repost", "predictionMarket"];
const client = Object.assign(db.client(), {
  ...Object.fromEntries(others.map((table) => [table, empty])),
  tokenLaunch: { ...empty, ...tokenLaunch },
  user: { findUnique: async () => me(), findMany: async () => [me()], findFirst: async () => null },
  watcherLease: { findMany: async () => watchers.map((holder) => ({ holder })) },
  follow: { findMany: async () => [{ followingId: ME }] },
  callout: { findMany: async () => [thesis()] },
}) as unknown as { wallet: { create: (q: { data: object }) => Promise<unknown> } };
(globalThis as { prisma?: unknown }).prisma = client;

const APP = /\/src\/(app|lib|features)\//;
const STAGE = /(\.check|\/stage|\/imitation)\.ts$/;
/** The server starts anew: what it kept in memory is gone. */
function restart() {
  for (const at of Object.keys(load.cache)) {
    if (APP.test(at) && !STAGE.test(at) && !stoodIn.has(at)) delete load.cache[at];
  }
}
const ROUTES = {
  quote: ["intents/quote", "POST"],
  sell: ["intents/sell", "POST"],
  submit: ["intents/[id]/submit", "POST"],
  look: ["intents/[id]", "GET"],
  status: ["intents/[id]", "POST"],
  cancel: ["intents/[id]/cancel", "POST"],
  held: ["positions/held", "GET"],
  entry: ["positions/entry", "GET"],
  balance: ["ledger/balance", "GET"],
  history: ["me/history", "GET"],
} as const;

type Said = { status: number; body: any }; // eslint-disable-line @typescript-eslint/no-explicit-any
/** What the last answer waited for: so many milliseconds, and these questions to the node. */
let waited = { ms: 0, asks: [] as string[] };
async function call(route: keyof typeof ROUTES, o: { body?: object; id?: string; search?: string } = {}): Promise<Said> {
  const [at, how] = ROUTES[route];
  const from = { at: Date.now(), asks: chain.asks.length };
  const req = new Request(`https://x.test/${o.search ?? ""}`, o.body ? { method: "POST", body: JSON.stringify(o.body) } : {});
  const res: Response = await load(`@/app/api/${at}/route`)[how](req, { params: Promise.resolve({ id: o.id }) });
  const said = { status: res.status, body: await res.json() };
  waited = { ms: Date.now() - from.at, asks: chain.asks.slice(from.asks) };
  await Promise.all(later.splice(0).map((work) => work()));
  if (route !== "submit") {
    for (const s of [said.body.detail, ...(said.body.blockers ?? []).map((b: { detail: string }) => b.detail)]) {
      if (typeof s === "string" && PLUMBING.test(s) && !leaks.includes(s)) leaks.push(s);
    }
  }
  return said;
}
/** What nobody who buys or sells is ever told of: how it gets there. `submit` answers
 *  the app, which shows its code's own sentence and not the detail. */
const PLUMBING = /\brout|bridg|solana|\bSOL\b|\bbase\b|robinhood|jupiter|\brelay|\bsign(?!ed in\b)|liquidity|network|blockhash|\bchain\b|convert/i;
const leaks: string[] = [];

const usd = (n: number) => BigInt(Math.round(n * 1e6));
/** A new story: somebody with these dollars, in this world. */
async function start(balance = 100, w: World = START) {
  db.reset();
  fresh(w);
  chain.height = 5_000;
  signedIn = { id: ME };
  legacy = null;
  invite(null);
  watchers = [];
  delete process.env.RAIL_FEE_TREASURY_SOLANA;
  restart();
  const { caip2For } = load("@/lib/wallets/chains") as typeof import("@/lib/wallets/chains");
  const { postTransfer } = load("@/lib/ledger/postTransfer") as typeof import("@/lib/ledger/postTransfer");
  const books = load("@/lib/ledger/accounts") as typeof import("@/lib/ledger/accounts");
  await client.wallet.create({
    data: { userId: ME, caip2: caip2For("solana"), address: OWNER.toBase58(), provider: "PRIVY_EMBEDDED", isPrimary: true },
  });
  if (balance === 0) return;
  await postTransfer({
    kind: "SEED" as never,
    idempotencyKey: "seed",
    legs: [
      { accountId: await books.userAccount(ME, "USER_AVAILABLE"), direction: "DEBIT", amountMicroUsd: usd(balance) },
      { accountId: await books.externalWorldAccount("solana"), direction: "CREDIT", amountMicroUsd: usd(balance) },
    ],
  });
}
const books = () => ({
  available: db.balance({ kind: "USER_AVAILABLE" }),
  pending: db.balance({ kind: "USER_PENDING" }),
  locked: db.balance({ kind: "USER_LOCKED" }),
  fees: db.balance({ kind: "PLATFORM_FEE" }),
  faults: db.faults(),
});
const orders = () => db.rows("crossChainIntent") as Array<Record<string, any>>; // eslint-disable-line @typescript-eslint/no-explicit-any
const untouched = (balance = 100) => text(books()) === text({ available: usd(balance), pending: 0n, locked: 0n, fees: 0n, faults: [] });

let taps = 0;
const buy = (more: object = {}) =>
  call("quote", {
    body: {
      targetChain: "solana",
      targetToken: COIN.toBase58(),
      amountMicroUsd: "25000000",
      amountIsTotal: true,
      slippagePct: 20,
      idempotencyKey: `purchase-${++taps}`,
      ...more,
    },
  });
const sell = (more: object = {}) =>
  call("sell", { body: { token: COIN.toBase58(), shareBps: 10_000, slippagePct: 20, idempotencyKey: `sale-key-${++taps}`, ...more } });

/** What the wallet makes of the bytes it is handed. */
function signed(payload: string): VersionedTransaction {
  const tx = VersionedTransaction.deserialize(Buffer.from(payload.slice(2), "hex"));
  tx.sign([SIGNER]);
  return tx;
}
const submit = (id: string, tx: VersionedTransaction) =>
  call("submit", { id, body: { signedTx: `0x${Buffer.from(tx.serialize()).toString("hex")}` } });
const holds = (mint: PublicKey, w: World = chain.world) => amountOf(w.get(accountOf(mint).toBase58()));

/** 10,000 of the coin ($25) and a tenth of a stock's token ($14.70). */
const coins = having([accountOf(COIN), held(COIN, 10_000_000_000n)]);
const shares = having([accountOf(STOCK), held(STOCK, 10_000_000n)]);
const frozen = (a: Account): Account => {
  a.data[108] = 2;
  return a;
};

/** An order signed, sent and closed. The transaction it went by. */
async function through(asks: Said): Promise<string> {
  const { intentId, payload } = asks.body;
  if (!payload) throw new Error(`there is nothing to sign: ${text(asks)}`);
  const sent = await submit(intentId, signed(payload));
  await call("status", { id: intentId });
  return sent.body.txId;
}
/** What the app shows of what they did in a coin. */
async function shown(token: PublicKey, sig: string) {
  restart();
  const address = token.toBase58();
  const { stockTokenFor } = load("@/lib/stocks/spotEquities") as typeof import("@/lib/stocks/spotEquities");
  const { profileBook } = load("@/lib/profile/book") as typeof import("@/lib/profile/book");
  const { readWorth } = load("@/lib/profile/worth") as typeof import("@/lib/profile/worth");
  const { followedHolders, memberHolders } = load("@/lib/holders/members") as typeof import("@/lib/holders/members");
  const { thesesOnToken } = load("@/lib/thesis/byToken") as typeof import("@/lib/thesis/byToken");
  const stock = stockTokenFor("solana", address);
  about = { subjectId: `${stock ? "stock" : "meme"}:solana:${address}`, assetClass: stock ? "STOCK" : "MEME" };
  const coin = stock ? { kind: "stock" as const, chain: "solana", address, stock } : { kind: "outside" as const, chain: "solana", address };
  const { lines } = await readWorth({ id: ME, createdAt: new Date(0), embeddedWalletAddress: null, walletAddress: null });
  return {
    entry: (await call("entry", { search: `?chain=solana&address=${address}&outside=1&sig=${sig}` })).body.entry,
    book: await profileBook(ME),
    holders: await memberHolders(coin, "a reader"),
    followed: await followedHolders(coin, "a reader"),
    thesis: (await thesesOnToken("solana", address, null))[0],
    balance: (await call("balance")).body,
    line: lines["24h"].points[lines["24h"].points.length - 1],
    moves: (await call("history")).body.moves,
  };
}

async function main() {
  await raise();
  for (const k of ["log", "warn", "error"] as const) console[k] = () => {}; // the routes say why in the log

  /* ───────────── a purchase ───────────── */
  out("\na purchase, from the tap to the closed books");
  for (const [what, token, extra, total, order, fee] of [
    ["a coin for $25, all in", COIN, {}, 25_000_000n, 24_826_217n, 173_783n],
    ["$25 of a stock, the fee on top", STOCK, { amountIsTotal: undefined }, 25_175_000n, 25_000_000n, 175_000n],
  ] as const) {
    await start();
    const asks = await buy({ targetToken: token.toBase58(), ...extra });
    const q = asks.body.quote ?? {};
    say(
      asks.status === 200 && q.provider === "SIGMA_SOLANA" && q.notionalMicroUsd === String(order) && q.sigmaFeeMicroUsd === String(fee),
      `${what}: ${order} and a fee of ${fee}`,
      asks
    );
    say(books().locked === total && books().available === usd(100) - total, "that much is reserved, and no more", books());
    const [row] = orders();
    say(row.buyToken === token.toBase58() && row.sellRaw === order && row.state === "SIGNING", "the order names what is bought", row);

    const tx = signed(asks.body.payload);
    const sent = await submit(asks.body.intentId, tx);
    const bought = holds(token);
    say(sent.status === 200 && sent.body.txId === chain.landed![0].signature && bought > 0n, "it is sent, and the coin is in the wallet", sent);
    say(holds(USDC) === usd(100) - order, "the wallet paid the order and nothing else", holds(USDC));
    const closed = await call("status", { id: asks.body.intentId });
    const [now] = orders();
    say(closed.body.phase === "filled" && closed.body.settled && now.state === "FILLED" && now.buyFilledRaw === bought, "it is closed with what arrived", { closed, now });
    const b = books();
    say(b.available === usd(100) - total && b.locked === 0n && b.fees === fee && b.faults.length === 0, "the balance is short by exactly that, and the fee is booked", b);
    const again = await call("status", { id: asks.body.intentId });
    say(again.body.pollAfterMs === null && text(books()) === text(b), "asked again, nothing moves");
  }

  out("\nthe ways of asking for one");
  await start();
  {
    const r = await buy({ dryRun: true });
    say(r.status === 200 && text(r.body).includes("173783") && r.body.blockers.length === 0 && untouched() && orders().length === 0, "a preview names the same fee and touches nothing", r);
  }
  await start(25);
  {
    const r = await buy();
    say(r.status === 200 && books().available === 0n && books().locked === usd(25), "all the dollars there are can be spent", r);
  }
  await start();
  {
    const least = await buy({ amountMicroUsd: "2000000" });
    const less = await buy({ amountMicroUsd: "1999999" });
    say(least.status === 200 && less.status === 400 && less.body.error === "BELOW_MINIMUM" && /^The smallest trade is \$2\.00\. Nothing was charged\.$/.test(less.body.detail), "$2 is enough and less is not", less);
  }
  await start();
  {
    const once = await buy({ idempotencyKey: "one-and-the-same" });
    launches.known = "down";
    chain.down = "getMultipleAccounts";
    const twice = await buy({ idempotencyKey: "one-and-the-same" });
    say(twice.status === 200 && twice.body.replayed && twice.body.payload === once.body.payload && books().locked === usd(25), "a second tap is the first one's order, whatever cannot be looked up by then", twice);
  }
  await start(100, having([accountOf(COIN), held(COIN, 1n)], [OWNER, walletAccount(KEEP + 20_000n)]));
  say((await buy()).status === 200, "somebody who has the coin already needs no SOL for its account");
  await start(40);
  {
    db.turn = () => new Promise((r) => setTimeout(r, Math.random() * 3));
    const both = await Promise.all([buy(), buy()]);
    say(both.map((r) => r.status).sort().join() === "200,402" && books().locked === usd(25), "two at once against the same dollars: one of them", both);
  }

  /** One that must not be built, and what the person is told. */
  const no = async (ask: () => Promise<Said>, what: string, status: number, code: string, words: RegExp, first: () => void = () => {}, w?: World) => {
    await start(100, w);
    first();
    const r = await ask();
    say(
      r.status === status && r.body.error === code && words.test(r.body.detail) && untouched() && orders().every((o) => o.state !== "SIGNING"),
      what,
      { r, books: books(), orders: orders().length }
    );
  };

  out("\nno purchase, and why");
  const curve = PublicKey.findProgramAddressSync([Buffer.from("market"), COIN.toBuffer()], LAUNCHPAD)[0];
  const stock = { targetToken: STOCK.toBase58() };
  const says = (status: number, error: string) => () => void (jupiter.says = { status, body: { error } });
  const NOT_NOW = /^This coin can't be bought right now\. Nothing was charged\. Try again in a moment\.$/;
  const NOT_NOW_SOLD = /^(This coin|NVDAX?) can't be sold right now\. Nothing was sold\. Try again in a moment\.$/;
  await no(buy, "a coin launched on Sigma", 400, "USE_EXISTING_DEX", /its own market on Sigma/, () => { launches.known = [COIN.toBase58()]; });
  await no(() => buy({ outsideCoin: true }), "and no word of the client's changes that", 400, "USE_EXISTING_DEX", /its own market on Sigma/, () => { launches.known = [COIN.toBase58()]; });
  await no(buy, "one whose row was never written", 400, "USE_EXISTING_DEX", /its own market on Sigma/, undefined, having([curve, { owner: LAUNCHPAD, lamports: RENT, data: Buffer.alloc(200) }]));
  await no(buy, "nobody can say whose it is", 503, "ROUTING_UNAVAILABLE", NOT_NOW, () => { launches.known = "down"; });
  await no(() => buy({ targetToken: USDC.toBase58() }), "the dollars themselves", 400, "NOT_A_COIN", /^That isn't a coin that can be bought\. Nothing was charged\.$/);
  await no(buy, "there is no way to it", 422, "THIN_LIQUIDITY", /^This coin can't be bought at this size right now\. Nothing was charged\. Try a smaller amount\.$/, says(400, "No routes found"));
  await no(buy, "nobody trades it", 422, "NO_ROUTE", /^This coin can't be bought on Sigma right now\. Nothing was charged\.$/, says(400, "Not tradable"));
  await no(buy, "Jupiter is busy", 422, "ROUTING_UNAVAILABLE", NOT_NOW, says(429, ""));
  await no(buy, "it loses too much on the way", 422, "ROUTE_TOO_COSTLY", /^This coin can't be bought at a fair price right now\. Nothing was charged\. Try a smaller amount\.$/, () => { jupiter.impact = "0.31"; });
  await no(buy, "the price moved", 409, "PRICE_MOVED", /^The price of this coin moved/, () => { chain.delivers = (n) => n / 2n; });
  await no(() => buy(stock), "a stock is called by its name", 409, "PRICE_MOVED", /^The price of NVDA/, () => { chain.delivers = (n) => n / 2n; });
  await no(buy, "the way takes something on the side", 502, "ROUTE_REFUSED", NOT_NOW, () => { jupiter.tamper = (a) => { a.tipInstruction = send(STRANGER, 1n); }; });
  await no(buy, "it is frozen", 422, "WOULD_FAIL", /^This coin can't be bought right now\. Nothing was charged\.$/, () => { chain.fails = { err: { InstructionError: [4, { Custom: 17 }] }, logs: ["Program log: Error: Account is frozen"] }; });
  const nobodyPays = () => { desk.takes = null; };
  await no(buy, "too little SOL to receive it, and nobody pays for it", 402, "INSUFFICIENT_SOL_FOR_RENT", NOT_NOW, nobodyPays, having([OWNER, walletAccount(900_000n)]));
  await no(buy, "too little SOL for what the way opens, and nobody pays for that", 402, "INSUFFICIENT_SOL_FOR_RENT", NOT_NOW, () => {
    nobodyPays();
    jupiter.tamper = (a) => {
      a.setupInstructions.push(open(WSOL));
      a.swapInstruction.accounts.push(meta(accountOf(WSOL), "w"));
    };
  }, having([OWNER, walletAccount(1_200_000n)]));
  await no(buy, "Solana falls silent while it is built", 503, "CUSTODY_PREFLIGHT_UNAVAILABLE", NOT_NOW, () => { chain.down = "getLatestBlockhash"; });

  /* ───────────── the price ───────────── */
  out("\nthe price, held against somebody else's");
  const ABOVE = /^The price for this amount is too far above the market, so nothing was bought\.$/;
  const BELOW = /^The price for this amount is too far below the market, so nothing was sold\.$/;
  const UNSURE = /^We can't confirm this price right now, so nothing was (bought|sold)\.$/;
  const sellStock = () => sell({ token: STOCK.toBase58() });
  await no(buy, "a coin at more than twice the market", 422, "PRICE_TOO_FAR", ABOVE, () => { market.coin = 0.0012; });
  await no(sell, "a coin sold at less than half of it", 422, "PRICE_TOO_FAR", BELOW, () => { market.coin = 0.0052; }, coins);
  await no(() => buy(stock), "a stock 8% too dear", 422, "PRICE_TOO_FAR", ABOVE, () => { jupiter.impact = "0.08"; });
  await no(sellStock, "a stock 8% too cheap", 422, "PRICE_TOO_FAR", BELOW, () => { jupiter.impact = "0.08"; }, shares);
  await no(() => buy(stock), "a stock nobody else has a price for", 503, "PRICE_NOT_CONFIRMED", UNSURE, () => { market.book = market.company = null; });
  await no(sellStock, "neither is it sold", 503, "PRICE_NOT_CONFIRMED", UNSURE, () => { market.book = market.company = null; }, shares);
  await start();
  {
    market.coin = 0.0012;
    const r = await buy({ dryRun: true });
    say(r.status === 200 && r.body.blockers.length === 1 && r.body.blockers[0].code === "PRICE_TOO_FAR" && ABOVE.test(r.body.blockers[0].detail), "a preview says so beforehand", r);
  }
  await start();
  {
    market.coin = null;
    say((await buy()).status === 200, "a coin the feed has never heard of is bought");
  }
  const forSol = { targetToken: WSOL.toBase58() };
  await no(() => buy(forSol), "SOL at 5% more than either price of it", 422, "PRICE_TOO_FAR", ABOVE, () => { market.sol = market.oracle = 57; });
  await no(() => buy(forSol), "SOL nobody else has a price for", 503, "PRICE_NOT_CONFIRMED", UNSURE, () => { market.sol = market.oracle = null; });
  await no(() => sell({ token: WSOL.toBase58() }), "SOL sold at 5% less", 422, "PRICE_TOO_FAR", BELOW, () => { market.sol = market.oracle = 63.2; });
  /** How much of what is quoted the order still accepts, when Jupiter has no
   *  estimate of its own and the order would allow all of 20%. */
  const accepts = async (ask: () => Promise<Said>, w: World, impact: string) => {
    await start(100, w);
    Object.assign(jupiter, { slippage: undefined, impact });
    const { quote } = (await ask()).body;
    return Number(orders()[0]?.buyMinRaw) / Number(quote?.estimatedOutRaw ?? quote?.notionalMicroUsd);
  };
  const near = (n: number, want: number) => Math.abs(n - want) < 0.006;
  for (const [what, ask, w] of [["bought", () => buy(stock), START], ["sold", sellStock, shares]] as const) {
    const usual = await accepts(ask, w, "0.0012");
    say(near(usual, 0.953), `a stock is ${what} for as long as its price stays confirmed, not down to 20% less`, usual);
    const late = await accepts(ask, w, "0.045");
    say(near(late, 0.995), "and quoted near that limit, there is next to nothing left to lose", late);
  }
  const coin = await accepts(buy, START, "0.0012");
  say(near(coin, 0.8), "a coin's price moves more: as the order says", coin);
  await start();
  {
    jupiter.slippage = undefined;
    const { quote } = (await buy({ ...stock, dryRun: true })).body;
    const least = Number(quote.minReceiveRaw) / Number(quote.estimatedOutRaw);
    say(near(least, 0.953), "a preview names the same least", quote);
  }

  /* ───────────── a sale ───────────── */
  out("\na sale, from the tap to dollars that can be spent");
  for (const [what, token, w, before, gross, fee] of [
    ["all of a coin", COIN, coins, 10_000_000_000n, 24_970_000n, 174_790n],
    ["a tenth of a stock", STOCK, shares, 10_000_000n, 14_682_360n, 102_776n],
  ] as const) {
    await start(100, w);
    const asks = await sell({ token: token.toBase58() });
    const q = asks.body.quote ?? {};
    say(
      asks.status === 200 && q.soldRaw === String(before) && q.notionalMicroUsd === String(gross) && q.sigmaFeeMicroUsd === String(fee) && q.proceedsMicroUsd === String(gross - fee),
      `${what}: ${gross} less a fee of ${fee}`,
      asks
    );
    say(q.minProceedsMicroUsd === String(orders()[0].buyMinRaw - fee), "the least it can bring, after the fee", q);
    say(untouched() && holds(token) === before, "nothing is reserved, and nothing has moved", books());
    const sent = await submit(asks.body.intentId, signed(asks.body.payload));
    say(sent.status === 200 && holds(token) === 0n && holds(USDC) === usd(100) + gross, "it is sent: the coin is gone, the dollars are in the wallet", sent);
    const landed = await call("status", { id: asks.body.intentId });
    const p = landed.body.proceeds ?? {};
    say(
      landed.body.phase === "filled" && landed.body.detail === "Sold. Your dollars are on their way." && p.microUsd === String(gross - fee) && p.spendable === false && landed.body.pollAfterMs === 4_000,
      "sold, and the dollars on their way",
      landed
    );
    say(books().available === usd(100) && books().pending > 0n && books().faults.length === 0, "they cannot be spent while the network could take them back", books());
    chain.landed!.forEach((l) => (l.final = true));
    const over = await call("status", { id: asks.body.intentId });
    const b = books();
    say(over.body.proceeds.spendable && over.body.detail === "Sold. The dollars are in your balance." && over.body.pollAfterMs === null, "then they are in the balance", over);
    say(b.available === usd(100) + gross - fee && b.pending === 0n && b.locked === 0n && b.fees === fee && b.faults.length === 0, "what it brought less the fee, and the fee is Sigma's", b);
    await call("status", { id: asks.body.intentId });
    say(text(books()) === text(b), "asked again, nothing is counted twice", books());
  }

  out("\nhow much of it");
  for (const [what, more, sold] of [
    ["half", { shareBps: 5_000 }, 5_000_000_000n],
    ["an exact amount", { shareBps: undefined, amountRaw: "4000000000" }, 4_000_000_000n],
    ["a hair more than there is: all there is", { shareBps: undefined, amountRaw: "10000000001" }, 10_000_000_000n],
  ] as const) {
    await start(100, coins);
    const r = await sell(more);
    say(r.status === 200 && r.body.quote.soldRaw === String(sold) && orders()[0].sellRaw === sold, what, r);
  }
  await start(100, coins);
  {
    const r = await sell({ shareBps: 800 });
    say(r.status === 200 && r.body.quote.notionalMicroUsd < "2000000", "$2 of it, though the way there takes a little", r);
  }
  await start(100, having([accountOf(COIN), held(COIN, 400_000_000n)]));
  {
    const r = await sell();
    say(r.status === 200 && r.body.quote.soldRaw === "400000000", "all of it, though that is a dollar's worth", r);
  }
  await start();
  {
    const r = await sell({ token: WSOL.toBase58() });
    say(r.status === 200 && r.body.quote.soldRaw === "990000000", "all the SOL, but for what the network's fees will take", r);
  }
  await start();
  {
    const r = await sell({ token: WSOL.toBase58(), shareBps: 5_000 });
    say(r.status === 200 && r.body.quote.soldRaw === "495000000", "half of it is half of that", r);
  }
  await start(100, having([accountOf(COIN), held(COIN, 2n ** 64n - 1n)]));
  {
    const usual = PRICE[COIN.toBase58()];
    PRICE[COIN.toBase58()] = [1n, 400_000_000_000n]; // a coin of which there are very many
    market.coin = null;
    const r = await sell();
    PRICE[COIN.toBase58()] = usual;
    say(orders()[0]?.sellRaw === 2n ** 63n - 1n, "more units than an order can name: as many as it can", r);
  }

  out("\none tap, one sale");
  await start(100, coins);
  {
    const once = await sell({ idempotencyKey: "one-and-the-same" });
    chain.down = "getMultipleAccounts";
    const twice = await sell({ idempotencyKey: "one-and-the-same" });
    say(twice.status === 200 && twice.body.replayed && twice.body.payload === once.body.payload && orders().length === 1, "a second tap is the first one's sale", twice);
  }
  await start(100, coins);
  {
    db.turn = () => new Promise((r) => setTimeout(r, Math.random() * 3));
    const both = await Promise.all([1, 2].map(() => sell({ idempotencyKey: "one-and-the-same" })));
    say(both.every((r) => r.status === 200 && r.body.payload === both[0].body.payload) && orders().length === 1, "both at once: one sale, handed to both", both);
  }
  await start(100, coins);
  {
    const first = await sell({ idempotencyKey: "one-and-the-same" });
    await submit(first.body.intentId, signed(first.body.payload));
    const r = await sell({ idempotencyKey: "one-and-the-same" });
    say(r.status === 409 && r.body.error === "QUOTE_STALE_RETRY" && /Nothing was sold/.test(r.body.detail), "one that is on its way is not handed out again", r);
  }
  await start(100, coins);
  {
    await sell({ idempotencyKey: "one-and-the-same" });
    const now = Date.now;
    Date.now = () => now() + 91_000;
    const r = await sell({ idempotencyKey: "one-and-the-same" });
    Date.now = now;
    say(r.status === 409 && r.body.error === "QUOTE_STALE_RETRY" && !r.body.payload, "nor is one whose price is a minute and a half old", r);
  }
  await start(100, coins);
  {
    const mine = await sell({ idempotencyKey: "one-and-the-same" });
    const { caip2For } = load("@/lib/wallets/chains") as typeof import("@/lib/wallets/chains");
    await client.wallet.create({ data: { userId: "somebody else", caip2: caip2For("solana"), address: STRANGER.toBase58(), provider: "PRIVY_EMBEDDED", isPrimary: true } });
    signedIn = { id: "somebody else" };
    const theirs = await sell({ idempotencyKey: "one-and-the-same" });
    say(mine.status === 200 && theirs.body.error === "NOTHING_TO_SELL", "somebody else's tap with the same key is their own", theirs);
  }
  await start(100, coins);
  {
    await buy({ idempotencyKey: "sell:one-and-the-same" });
    const r = await sell({ idempotencyKey: "one-and-the-same" });
    say(r.status === 409 && r.body.error === "QUOTE_STALE_RETRY" && !r.body.payload, "a purchase is never handed out as a sale", r);
  }

  out("\nno sale, and why");
  await no(sell, "nothing there to sell", 409, "NOTHING_TO_SELL", /^You don't have any of this coin to sell\.$/);
  await no(sellStock, "none of the stock", 409, "NOTHING_TO_SELL", /^You don't have any NVDAX? to sell\.$/i);
  await no(sell, "the coin is frozen in the wallet", 409, "FROZEN", /has frozen it in your wallet, so it can't be moved\. Nothing was sold\.$/, undefined, having([accountOf(COIN), frozen(held(COIN, 5n))]));
  await no(sell, "a coin launched on Sigma", 400, "USE_EXISTING_DEX", /its own market on Sigma/, () => { launches.known = [COIN.toBase58()]; }, coins);
  await no(() => sell({ token: USDC.toBase58() }), "the dollars themselves", 400, "NOT_A_COIN", /can be sold\. Nothing was sold\.$/);
  await no(sell, "nobody can say whose it is", 503, "ROUTING_UNAVAILABLE", NOT_NOW_SOLD, () => { launches.known = "down"; }, coins);
  await no(sellStock, "nobody can say what is there", 503, "ROUTING_UNAVAILABLE", NOT_NOW_SOLD, () => { chain.down = "getAccountInfo"; }, shares);
  await no(sell, "there is no way for it", 422, "THIN_LIQUIDITY", /^This coin can't be sold at this size right now\. Nothing was sold\. Try a smaller amount\.$/, says(400, "No routes found"), coins);
  await no(() => sell({ shareBps: 500 }), "less than $2 of it, while there is more", 400, "BELOW_MINIMUM", /^The smallest sale is \$2, unless it is all you have\. Nothing was sold\.$/, undefined, coins);
  await no(sell, "worth less than a cent", 400, "AMOUNT_TOO_SMALL", /less than a cent/, undefined, having([accountOf(COIN), held(COIN, 4_000_000n)]));
  await no(() => sell({ shareBps: 1 }), "a share that rounds to nothing", 400, "AMOUNT_TOO_SMALL", /rounds to nothing/, undefined, having([accountOf(COIN), held(COIN, 9_000n)]));
  await no(sell, "the price moved", 409, "PRICE_MOVED", /^The price of this coin moved .*Nothing was sold\. Try again\.$/, () => { chain.delivers = (n) => n / 2n; }, coins);
  await no(sell, "no SOL for the network, and nobody pays it", 402, "INSUFFICIENT_SOL_FOR_RENT", NOT_NOW_SOLD, nobodyPays, having([accountOf(COIN), held(COIN, 10_000_000_000n)], [accountOf(USDC), null], [OWNER, walletAccount(600_000n)]));
  await no(sell, "some of it went elsewhere meanwhile", 409, "HOLDING_CHANGED", /^You have less of this coin than a moment ago\. Nothing was sold\. Try again\.$/, () => {
    jupiter.tamper = () => { chain.world = having([accountOf(COIN), held(COIN, 9_000_000_000n)]); };
  }, coins);
  await no(sell, "Solana falls silent while it is built", 503, "ROUTING_UNAVAILABLE", NOT_NOW_SOLD, () => { chain.down = "getLatestBlockhash"; }, coins);
  await no(sell, "the way takes something on the side", 502, "ROUTE_REFUSED", NOT_NOW_SOLD, () => { jupiter.tamper = (a) => { a.tipInstruction = send(STRANGER, 1n); }; }, coins);
  const gone = () => { for (const w of db.rows("wallet")) w.userId = "somebody else"; };
  await no(sell, "no wallet", 409, "NO_SOLANA_WALLET", /^Your wallet is still being set up\. Nothing was sold\./, gone, coins);
  await no(sell, "one that was never linked properly, whose signature is not taken", 409, "NO_SOLANA_WALLET", /finish linking .*Nothing was sold\.$/, () => { gone(); legacy = OWNER.toBase58(); }, coins);
  await no(sell, "nobody is signed in", 401, "UNAUTHENTICATED", /signed in/, () => { signedIn = null; }, coins);
  for (const [what, more] of [
    ["both an amount and a share", { amountRaw: "5" }],
    ["neither", { shareBps: undefined }],
    ["more than all", { shareBps: 10_001 }],
    ["a minus", { shareBps: undefined, amountRaw: "-5" }],
    ["no coin named", { token: "SOL" }],
    ["no key", { idempotencyKey: "" }],
  ] as const) {
    await no(() => sell(more), `an order that makes no sense: ${what}`, 400, "INVALID_BODY", /malformed.*Nothing was sold\.$/, undefined, coins);
  }

  /* ───────────── somebody with dollars and no SOL ───────────── */
  out("\nsomebody with dollars and no SOL");
  /** Nothing in the wallet that could pay the network. */
  const broke = (...more: Array<[PublicKey, Account | null]>) => having([OWNER, null], ...more);
  const some: [PublicKey, Account] = [accountOf(COIN), held(COIN, 10_000_000_000n)];
  const sols = () => chain.world.get(OWNER.toBase58())?.lamports ?? 0n;
  const buySol = () => buy({ targetToken: WSOL.toBase58() });
  for (const [what, ask, w, mint, first] of [
    ["a coin", buy, broke(), COIN],
    ["more of a coin they have", buy, broke(some), COIN],
    ["a stock", () => buy({ ...stock, amountIsTotal: true }), broke(), STOCK],
    ["a coin whose way leads over SOL", buy, broke(), COIN, () => { desk.overSol = true; }],
    ["a coin with a little SOL, too little", buy, having([OWNER, walletAccount(900_000n)]), COIN],
    ["a coin with SOL enough, but not for what the way opens", buy, having([OWNER, walletAccount(1_200_000n)]), COIN, () => {
      jupiter.tamper = (a) => {
        a.setupInstructions.push(open(WSOL));
        a.swapInstruction.accounts.push(meta(accountOf(WSOL), "w"));
      };
    }],
    ["SOL itself", buySol, broke(), WSOL],
  ] as Array<[string, () => Promise<Said>, World, PublicKey, (() => void)?]>) {
    await start(100, w);
    first?.();
    const [had, sol] = [holds(mint), sols()];
    const asks = await ask();
    const { txId } = (await submit(asks.body.intentId, signed(asks.body.payload))).body;
    const closed = await call("status", { id: asks.body.intentId });
    const [row] = orders();
    const came = mint.equals(WSOL) ? sols() - sol : holds(mint) - had;
    const b = books();
    say(
      txId === chain.landed![0].signature && asked.execute.length === 1 && closed.body.phase === "filled" && row.state === "FILLED" && row.buyFilledRaw === came && came >= row.buyMinRaw,
      `they buy ${what}`,
      { asks, closed, row }
    );
    say(
      b.available === usd(75) && b.locked === 0n && b.fees === 173_783n && b.faults.length === 0 && holds(USDC) === usd(100) - row.sellRaw && (mint.equals(WSOL) || sols() === sol),
      "for $25, all in, and it took no SOL",
      { b, sols: sols(), sol }
    );
  }
  for (const [what, w, ask] of [
    ["a coin", broke(some), sell],
    ["a coin, and never had a dollar", broke(some, [accountOf(USDC), null]), sell],
    ["a stock", broke([accountOf(STOCK), held(STOCK, 10_000_000n)]), sellStock],
  ] as const) {
    await start(0, w);
    const had = holds(USDC);
    const asks = await ask();
    await through(asks);
    chain.landed!.forEach((l) => (l.final = true));
    const over = await call("status", { id: asks.body.intentId });
    const [row] = orders();
    const b = books();
    say(
      over.body.phase === "filled" && over.body.proceeds.spendable && b.available + row.feeMicroUsd === row.buyFilledRaw && row.buyFilledRaw === holds(USDC) - had && b.faults.length === 0 && sols() === 0n,
      `they sell ${what}`,
      { asks, over, b, row }
    );
  }
  await start(100, broke());
  {
    const r = await buy({ dryRun: true });
    say(r.status === 200 && r.body.blockers.length === 0 && orders().length === 0 && untouched(), "a preview finds nothing in their way", r);
  }
  await no(buy, "Jupiter would let it fill worse than the order allows", 402, "INSUFFICIENT_SOL_FOR_RENT", NOT_NOW, () => { jupiter.slippage = 2_001; }, broke());
  await no(buy, "what it wrote takes SOL they do not have", 502, "ROUTE_REFUSED", NOT_NOW, () => { desk.tamper = (a) => { a.otherInstructions.push(send(STRANGER, 1n)); }; }, broke());
  for (const [what, ask, w, balance] of [["purchase", buy, broke(), 100], ["sale", sell, broke(some), 0]] as const) {
    // Jupiter writes the same transaction twice, and one transaction must never
    // stand for two orders.
    await start(balance, w);
    const once = await ask();
    const twice = await ask();
    const reserved = books().locked;
    say(once.status === 200 && twice.status === 409 && twice.body.error === "QUOTE_STALE_RETRY" && orders().map((o) => o.state).join() === "SIGNING,FAILED", `a second ${what} of the very same bytes is not handed out`, twice);
    await submit(once.body.intentId, signed(once.body.payload));
    await call("status", { id: once.body.intentId });
    say(reserved === (balance ? usd(25) : 0n) && orders()[0].state === "FILLED" && orders()[1].state === "FAILED" && chain.landed!.length === 1, "and the first one is not disturbed", { orders: orders(), reserved });
    await start(balance, w);
    const key = { idempotencyKey: "one-and-the-same" };
    const tap = what === "sale" ? () => sell(key) : () => buy(key);
    const [a, b] = [await tap(), await tap()];
    say(b.status === 200 && b.body.replayed && b.body.payload === a.body.payload && orders().length === 1, "a second tap is the first one's", b);
  }

  /* ───────────── the step before a launch, and after one ───────────── */
  out("\ndollars into SOL for a trade that is paid in it, and back");
  const toSol = (more: object = {}) => buy({ ...forSol, amountMicroUsd: "25600000", slippagePct: 1, conversion: OWNER.toBase58(), ...more });
  const toDollars = (more: object = {}) => sell({ token: WSOL.toBase58(), shareBps: undefined, amountRaw: "400000000", slippagePct: 1, conversion: OWNER.toBase58(), ...more });
  for (const [who, w] of [["somebody", START], ["somebody without any SOL", broke()]] as const) {
    for (const [what, micro] of [["$25.60", 25_600_000n], ["60 cents: what was still missing", 600_000n]] as const) {
      await start(100, w);
      const sol = sols();
      const asks = await toSol({ amountMicroUsd: String(micro) });
      const q = asks.body.quote ?? {};
      await through(asks);
      const [row] = orders();
      const b = books();
      say(
        q.notionalMicroUsd === String(micro) && q.sigmaFeeMicroUsd === "0" && q.sigmaFeeLabel === "0.00%" && row.state === "FILLED" && b.available === usd(100) - micro && b.locked === 0n && b.fees === 0n && b.faults.length === 0,
        `${who}: ${what}, and nothing for Sigma`,
        { asks, b, row }
      );
      const fee = row.buyFilledRaw - (sols() - sol); // the network's
      say(
        (w === START ? fee > 5_000n && fee < 100_000n : fee === 0n) && row.buyFilledRaw >= row.buyMinRaw && row.buyFilledRaw > (micro * 990n) / 60n && row.buyFilledRaw < (micro * 1_000n) / 60n,
        "all of it is SOL in the wallet now",
        { sols: sols(), sol, row }
      );
    }
  }
  for (const [what, raw, gross] of [["0.4 SOL", 400_000_000n, 23_971_200n], ["60 cents' worth", 10_000_000n, 599_280n]] as const) {
    await start(0);
    const asks = await toDollars({ amountRaw: String(raw) });
    await through(asks);
    chain.landed!.forEach((l) => (l.final = true));
    const over = await call("status", { id: asks.body.intentId });
    const b = books();
    say(
      asks.body.quote.sigmaFeeMicroUsd === "0" && asks.body.quote.proceedsMicroUsd === String(gross) && over.body.proceeds.spendable && b.available === gross && b.fees === 0n && b.faults.length === 0,
      `${what} back: all it brings is in the balance`,
      { asks, over, b }
    );
  }
  await start();
  {
    await through(await toSol());
    const sig = await through(await toDollars());
    chain.landed!.forEach((l) => (l.final = true));
    for (const o of orders()) await call("status", { id: o.id });
    const has = await shown(WSOL, sig);
    say(
      text(has.book.trades) === "[]" && has.book.closed.length === 0 && text(has.moves) === "[]" && has.entry.avgEntryUsd === null && has.holders.open.length + has.holders.closed.length === 0,
      "nobody made a trade: no list has a word of either",
      has
    );
  }
  await start();
  {
    // Whoever calls a purchase that pays for it all the same.
    const r = await buy({ ...forSol, idempotencyKey: "convert:a-purchase" });
    const sig = await through(r);
    const has = await shown(WSOL, sig);
    say(r.body.quote.sigmaFeeMicroUsd === "173783" && books().fees === 173_783n && has.book.trades.length === 1, "a purchase of SOL is one, whatever it calls itself", { r, trades: has.book.trades });
  }
  await start();
  {
    const key = { idempotencyKey: "one-and-the-same" };
    const step = await toSol(key);
    const trade = await buy({ ...forSol, ...key });
    say(step.status === 200 && trade.status === 200 && !trade.body.replayed && orders().length === 2, "nor is one handed out for the other", { step, trade });
  }
  const NOTHING = /malformed.*Nothing was (charged|sold)\.$/;
  await no(() => toSol({ targetToken: COIN.toBase58() }), "another coin than SOL is not converted into", 400, "INVALID_BODY", NOTHING);
  await no(() => toSol({ targetChain: "base", targetToken: "0x532f27101965dd16442E59d40670FaF5eBB142E4" }), "nor another than ETH elsewhere", 400, "INVALID_BODY", NOTHING);
  await no(() => toDollars({ token: COIN.toBase58() }), "nor back from another", 400, "INVALID_BODY", NOTHING, undefined, coins);
  const ELSEWHERE = /^Your balance is kept in another wallet/;
  await no(() => toSol({ conversion: STRANGER.toBase58() }), "into a wallet the dollars are not kept with", 409, "OTHER_WALLET", ELSEWHERE);
  await no(() => toDollars({ conversion: STRANGER.toBase58() }), "or out of the wrong one", 409, "OTHER_WALLET", ELSEWHERE);
  await no(() => toSol({ amountMicroUsd: "100000001" }), "more dollars than there are", 402, "INSUFFICIENT_BALANCE", /^This order needs \$100\.00/);
  await no(() => toSol(), "at a price that is not the market's", 422, "PRICE_TOO_FAR", ABOVE, () => { market.sol = market.oracle = 57; });
  await no(() => toDollars({ amountRaw: undefined, shareBps: 10_000 }), "SOL that is not there", 409, "NOTHING_TO_SELL", /to sell\.$/, undefined, having([OWNER, walletAccount(9_000_000n)]));

  /* ───────────── what is on record of it ───────────── */
  const like = (got: unknown, want: unknown): boolean =>
    typeof want === "number" && typeof got === "number"
      ? Math.abs(got - want) <= 1e-6 * Math.max(1, Math.abs(want))
      : want !== null && typeof want === "object"
        ? got !== null && typeof got === "object" && (!Array.isArray(want) || want.length === (got as unknown[]).length) && Object.entries(want).every(([k, v]) => like((got as Record<string, unknown>)[k], v))
        : got === want;
  const same = (what: string, got: unknown, want: unknown) => say(like(got, want), what, { got, want });
  const meme = { assetClass: "MEME", name: "It", ticker: "IT" } as const;
  for (const [what, token, unit, now, on, w, collects] of [
    ["a coin", COIN, 1e6, 0.0025, meme, START],
    ["a coin that took Sigma's fee along,", COIN, 1e6, 0.0025, meme, START, true],
    ["a coin, without any SOL,", COIN, 1e6, 0.0025, meme, broke()],
    ["a stock", STOCK, 1e8 / SHARES, 147 / SHARES, { assetClass: "STOCK", ticker: "NVDAX" }, START],
  ] as Array<[string, PublicKey, number, number, { assetClass: string; name?: string; ticker: string }, World, boolean?]>) {
    out(`\n${what} for $25, and what every list says of it`);
    const address = token.toBase58();
    const row = { on: { ...on, chain: "solana", marketMint: `solana:${address}` } };
    const who = { key: ME, handle: "me", owner: null };
    await start(100, w);
    if (collects) process.env.RAIL_FEE_TREASURY_SOLANA = STRANGER.toBase58();
    const bought = await through(await buy({ targetToken: address }));
    const tokens = Number(holds(token)) / unit;
    const paid = 25 / tokens;
    const has = await shown(token, bought);
    same("their own page: what they paid for one", has.entry, { tokens, avgRatio: null, avgEntryUsd: paid, included: true });
    same("the profile: open, and what it has made", has.book, {
      open: [{ ...row, valueUsd: tokens * now, gainUsd: tokens * now - 25, gainPct: (now / paid - 1) * 100 }],
      closed: [],
      trades: [{ ...row, side: "buy", usd: 25, capUsd: on.assetClass === "MEME" ? paid * 1e9 : null }],
      trading: { tradeCount: 1, avgHoldSeconds: null },
      partial: undefined,
    });
    say(!text(has.book).includes(orders()[0].id), "and nothing the order goes by");
    const holder = { open: [{ ...who, tokens, entryRatio: null, entryUsd: paid }], closed: [] };
    same("the holders of it, and those the reader follows", [has.holders, has.followed], [holder, holder]);
    same("under their thesis", has.thesis, { held: { tokens, entryRatio: null, entryUsd: paid }, sold: null });
    same("the balance, its line, and no deposit", [has.balance, has.line, has.moves], [{ availableMicroUsd: "75000000", pendingMicroUsd: "0", lockedMicroUsd: "0" }, 75, []]);

    await through(await sell({ token: address, shareBps: 5_000 }));
    const left = await shown(token, bought);
    same("half of it sold: the rest is still in, at what it was bought for", [left.entry, left.holders.open, left.holders.closed, left.thesis], [
      { tokens: Number(holds(token)) / unit, avgEntryUsd: paid },
      [{ tokens: Number(holds(token)) / unit, entryUsd: paid }],
      [],
      { held: { entryUsd: paid }, sold: null },
    ]);
    same("and that half is a trade, not yet a position closed", left.book, { open: [{ ...row, gainPct: (now / paid - 1) * 100 }], closed: [], trades: [{ side: "sell" }, { side: "buy" }] });

    const asks = await sell({ token: address });
    const sold = await through(asks);
    const brought = orders().slice(1).map((o) => Number(o.buyFilledRaw - o.feeMicroUsd) / 1e6);
    const got = brought[0] + brought[1];
    const soon = await shown(token, sold);
    const coming = Number(books().pending);
    same("all of it sold: the dollars count from the moment they are seen", [soon.balance, soon.line, soon.moves], [{ availableMicroUsd: "75000000", pendingMicroUsd: String(coming) }, 75 + coming / 1e6, []]);
    chain.landed!.forEach((l) => (l.final = true));
    const before = text([orders(), books()]);
    say((await call("look", { id: asks.body.intentId })).status === 200 && text([orders(), books()]) === before, "a page that looks moves nothing");
    for (const o of orders().slice(1)) await call("status", { id: o.id });
    const over = await shown(token, sold);
    same("their own page: out of it", over.entry, { tokens: 0, avgRatio: null, avgEntryUsd: null, included: true });
    same("the profile: closed, and what it made", over.book, {
      open: [],
      closed: [{ ...row, valueUsd: got, gainUsd: got - 25, gainPct: (got / 25 - 1) * 100 }],
      trades: [{ ...row, side: "sell", usd: brought[1] }, { ...row, side: "sell", usd: brought[0] }, { ...row, side: "buy", usd: 25 }],
      trading: { tradeCount: 3 },
      partial: undefined,
    });
    const shut = { tokens, entryRatio: paid, exitRatio: got / tokens, usd: true };
    same("those who sold it", [over.holders, over.followed], [{ open: [], closed: [{ ...who, ...shut }] }, { open: [], closed: [{ ...who, ...shut }] }]);
    same("under their thesis: where they got out", over.thesis, { held: null, sold: shut });
    same("the balance, its line, and still no deposit", [over.balance, over.line, over.moves], [{ availableMicroUsd: String(Math.round((75 + got) * 1e6)), pendingMicroUsd: "0" }, 75 + got, []]);

    const { creditDepositPending } = load("@/lib/ledger/deposits") as typeof import("@/lib/ledger/deposits");
    await creditDepositPending({ chain: "solana", userId: ME, txId: "somebody sent it", index: 0, rawAmount: usd(10), blockNumber: 1n, messageHash: "of a transaction of no order" });
    const then = await shown(token, sold);
    same("money that was sent to them is one", [then.moves, then.line], [[{ kind: "in", usd: 10, who: "Solana" }], 85 + got]);
  }
  out("\nSOL for dollars");
  await start();
  {
    const sig = await through(await buy({ targetToken: WSOL.toBase58() }));
    const has = await shown(WSOL, sig);
    same("a trade on the profile, and nothing they hold there: it is cash", has.book, { open: [], closed: [], trades: [{ side: "buy", usd: 25 }] });
  }

  /* ───────────── what does not go as planned ───────────── */
  out("\nit was signed, and then");
  const DAYS = 200; // blocks: nothing signed before them can land any more
  for (const [what, ask, w, back] of [["a purchase", buy, START, "released"], ["a sale", sell, coins, "nothing to release"]] as const) {
    await start(100, w);
    const asks = await ask();
    chain.delivers = (n) => n / 2n;
    const sent = await submit(asks.body.intentId, signed(asks.body.payload));
    say(sent.status === 502 && sent.body.error === "BROADCAST_REJECTED" && chain.landed!.length === 0, `${what} the network would not take`, sent);
    chain.height += DAYS;
    const over = await call("cancel", { id: asks.body.intentId });
    say(over.status === 200 && ["EXPIRED", "FAILED"].includes(orders()[0].state) && untouched(), `is over a minute later (${back})`, { over, books: books(), order: orders()[0] });
  }
  for (const [what, ask, w] of [["a purchase", buy, START], ["a sale", sell, coins]] as const) {
    // Taken into a block, and turned down there.
    await start(100, w);
    const asks = await ask();
    const sent = await submit(asks.body.intentId, signed(asks.body.payload));
    const [l] = chain.landed!;
    Object.assign(l, { err: { InstructionError: [4, { Custom: 6001 }] }, after: l.before });
    chain.world = l.before;
    const r = await call("status", { id: asks.body.intentId });
    say(sent.status === 200 && r.body.phase === "failed" && r.body.settled && orders()[0].state === "FAILED" && untouched(), `${what} that failed on chain costs nothing`, { r, books: books() });
  }
  for (const [what, ask, w] of [["a purchase", buy, START], ["a sale", sell, coins]] as const) {
    // This time nothing is signed at all.
    await start(100, w);
    const asks = await ask();
    const early = await call("cancel", { id: asks.body.intentId });
    say(early.body.cancelled === false && early.body.pending === true, `${what} nobody signed is held while it could still be`, early);
    chain.height += DAYS;
    const late = await call("cancel", { id: asks.body.intentId });
    say(late.body.cancelled === true && orders()[0].state === "EXPIRED" && untouched(), "and given up after that", { late, books: books() });
  }
  for (const [what, next] of [["purchase", buy], ["sale", sell]] as const) {
    // The answer to the tap never came back, and the page was closed.
    await start(100, coins);
    const asks = await sell({ shareBps: 5_000 });
    await submit(asks.body.intentId, signed(asks.body.payload));
    Object.assign(orders()[0], { state: "SIGNING", sourceTxId: null });
    chain.landed!.forEach((l) => (l.final = true));
    chain.height += DAYS;
    await next();
    const b = books();
    say(orders()[0].state === "FILLED" && b.available + b.locked === usd(100) + 12_485_000n - 87_395n && b.faults.length === 0, `a sale nobody followed is booked at their next ${what}`, { b, order: orders()[0] });
  }

  out("\nit was signed, and Jupiter lands it");
  const refusedBy = (code: number, status = 200) => ({ status, body: { status: "Failed", code, error: "Order not found, it might have expired" } });
  for (const [what, ask, w, balance] of [["a purchase", buy, broke(), 100], ["a sale", sell, broke(some), 0]] as const) {
    /** An order, what becomes of it at Jupiter, and what the phone hears. */
    const goes = async (lands: typeof desk.lands, first: () => void = () => {}) => {
      await start(balance, w);
      const asks = await ask();
      const tx = signed(asks.body.payload);
      desk.lands = lands;
      first();
      return { id: asks.body.intentId as string, tx, sent: await submit(asks.body.intentId, tx) };
    };
    const over = async (id: string) => (await call("status", { id })).body.phase;
    const settled = () => orders()[0].state === "FILLED" && books().locked === 0n && books().faults.length === 0;

    let r = await goes("unheard");
    say(r.sent.status === 200 && r.sent.body.txId === chain.landed![0].signature && (await over(r.id)) === "filled" && settled(), `${what} whose answer was lost is found on chain`, r.sent);

    r = await goes("unheard", () => { chain.down = "getEpochInfo"; });
    const [deaf, state] = [r.sent, orders()[0].state];
    chain.down = null;
    desk.lands = "yes";
    const again = await submit(r.id, r.tx);
    say(deaf.status === 502 && deaf.body.error === "BROADCAST_REJECTED" && state === "SIGNING", "the chain could not be asked either: nobody says how it ended", deaf);
    say(again.status === 200 && chain.landed!.length === 1 && (await over(r.id)) === "filled" && settled(), "sent again, it is the same order", again);
    const third = await submit(r.id, r.tx);
    say(third.status === 200 && third.body.txId === again.body.txId && asked.execute.length === 2, "and again: the same answer, and Jupiter is left alone", { third, n: asked.execute.length });

    r = await goes("lost");
    say(r.sent.status === 502 && r.sent.body.error === "BROADCAST_REJECTED" && chain.landed!.length === 0 && orders()[0].state === "SIGNING", `${what} that never got there`, r.sent);
    chain.height += DAYS;
    const late = await call("cancel", { id: r.id });
    say(late.body.cancelled === true && untouched(balance), "is over a minute later", { late, books: books() });

    for (const [code, status] of [[-1, 200], [-1002, 200], [undefined, 401]] as const) {
      r = await goes(refusedBy(code as number, status));
      const early = await call("cancel", { id: r.id });
      const holding = books().locked;
      chain.height += DAYS;
      const then = await call("cancel", { id: r.id });
      say(
        r.sent.status === 502 && r.sent.body.error === "RAIL_REFUSED" && early.body.pending === true && holding === (balance ? usd(25) : 0n) && then.body.cancelled === true && untouched(balance),
        `Jupiter turns it down (${code ?? `HTTP ${status}`}): said so, and given back once it can no longer land`,
        { sent: r.sent, early, then }
      );
    }

    r = await goes({ status: 200, body: { status: "Success", code: 0, signature: "5".repeat(87) } });
    say(r.sent.status === 502 && r.sent.body.error === "BROADCAST_REJECTED" && orders()[0].sourceTxId === null, "an id that is not this transaction's is never written down", { sent: r.sent, row: orders()[0] });

    r = await goes("yes", () => { chain.delivers = (n) => n / 2n; });
    say(r.sent.status === 200 && (await over(r.id)) === "failed" && untouched(balance) && sols() === 0n, `${what} that failed on chain costs nothing`, { r: r.sent, books: books() });

    // Signed and landed, and the page was closed before anybody heard.
    r = await goes("yes");
    Object.assign(orders()[0], { state: "SIGNING", sourceTxId: null });
    chain.landed!.forEach((l) => (l.final = true));
    chain.height += DAYS;
    await buy();
    say(orders()[0].state === "FILLED" && books().faults.length === 0, `${what} nobody followed is closed at their next one`, orders()[0]);

    // A bridge has numbers of its own, and its orders go to the network.
    await start(100, what === "a sale" ? coins : START);
    const theirs = await ask();
    Object.assign(orders()[0], { provider: "RELAY", providerOrderId: "0xabc" });
    const went = await submit(theirs.body.intentId, signed(theirs.body.payload));
    say(went.status === 200 && chain.landed!.length === 1 && asked.execute.length === 0, `${what} with a bridge's number is no order of Jupiter's`, went);

    await start(balance, w);
    const asks = await ask();
    const bare = VersionedTransaction.deserialize(Buffer.from(asks.body.payload.slice(2), "hex"));
    const unsigned = await submit(asks.body.intentId, bare);
    bare.signatures[0] = new Uint8Array(64).fill(7);
    const others = await submit(asks.body.intentId, bare);
    say([unsigned, others].every((s) => s.status === 400 && s.body.error === "TX_NOT_SIGNED") && asked.execute.length === 0, `${what} the user has not signed goes nowhere, whoever else has`, { unsigned, others });
    gone();
    const foreign = await submit(asks.body.intentId, signed(asks.body.payload));
    say(foreign.status === 403 && foreign.body.error === "SIGNER_NOT_A_LINKED_WALLET" && asked.execute.length === 0, "nor one from a wallet that is not theirs", foreign);
  }

  /* ───────────── Sigma's fee, and whose a quarter of it is ───────────── */
  const TREASURY = STRANGER;
  const reached = (w: World = chain.world) => amountOf(w.get(accountOf(USDC, TREASURY).toBase58()));
  const collecting = async (balance = 100, w: World = START) => {
    await start(balance, w);
    process.env.RAIL_FEE_TREASURY_SOLANA = TREASURY.toBase58();
  };
  /** What the treasury has by the books, and what it has by the chain. */
  const collected = async () => (load("@/lib/ledger/accounts") as typeof import("@/lib/ledger/accounts")).platformFeeCollectedTotal();
  /** Every dollar of the books is in the wallet, and every one in the wallet is in the books. */
  const backed = () => -db.balance({ kind: "EXTERNAL_WORLD" }) === holds(USDC);
  const note = (o = orders()[0]) => o.quote.feeLeg;

  out("\nSigma's fee, paid by the trade itself");
  for (const [what, token, extra, total, order, fee] of [
    ["a coin for $25, all in", COIN, {}, 25_000_000n, 24_826_217n, 173_783n],
    ["$25 of a stock, the fee on top", STOCK, { amountIsTotal: undefined }, 25_175_000n, 25_000_000n, 175_000n],
    ["SOL for $25", WSOL, {}, 25_000_000n, 24_826_217n, 173_783n],
  ] as const) {
    await collecting();
    const asks = await buy({ targetToken: token.toBase58(), ...extra });
    const q = asks.body.quote ?? {};
    say(q.notionalMicroUsd === String(order) && q.sigmaFeeMicroUsd === String(fee) && books().locked === total, `${what}: ${order} and a fee of ${fee}, as ever`, asks);
    await through(asks);
    say(holds(USDC) === usd(100) - total && reached() === fee, "the wallet paid both, and the fee is in the treasury", { wallet: holds(USDC), treasury: reached() });
    const [row] = orders();
    const b = books();
    say(row.state === "FILLED" && b.available === usd(100) - total && b.locked === 0n && b.fees === 0n && b.faults.length === 0 && backed(), "the books say so too, and nothing of it is still to come", { b, row });
    say((await collected()) === fee && note().status === "embedded", "and that is what we count as collected", { got: await collected(), note: note() });
  }
  for (const [what, token, w, gross, fee] of [
    ["all of a coin", COIN, coins, 24_970_000n, 174_790n],
    ["a tenth of a stock", STOCK, shares, 14_682_360n, 102_776n],
  ] as const) {
    await collecting(100, w);
    const asks = await sell({ token: token.toBase58() });
    const q = asks.body.quote ?? {};
    say(q.notionalMicroUsd === String(gross) && q.sigmaFeeMicroUsd === String(fee) && q.proceedsMicroUsd === String(gross - fee), `${what}: ${gross} less a fee of ${fee}, as ever`, asks);
    const sent = await submit(asks.body.intentId, signed(asks.body.payload));
    say(sent.status === 200 && holds(USDC) === usd(100) + gross - fee && reached() === fee, "the rest is in the wallet, and the fee in the treasury", { wallet: holds(USDC), treasury: reached() });
    const landed = await call("status", { id: asks.body.intentId });
    say(landed.body.proceeds.microUsd === String(gross - fee) && books().pending === gross - fee, "what is on its way is what will be there", landed);
    chain.landed!.forEach((l) => (l.final = true));
    await call("status", { id: asks.body.intentId });
    const b = books();
    say(b.available === usd(100) + gross - fee && b.pending === 0n && b.fees === 0n && b.faults.length === 0 && backed() && (await collected()) === fee, "and it is charged once", { b, got: await collected() });
    await call("status", { id: asks.body.intentId });
    say(text(books()) === text(b) && (await collected()) === fee, "asked again, nothing is counted twice", books());
  }
  {
    // Their first sale: the account for the dollars is opened by the sale itself.
    await collecting(0, having([accountOf(COIN), held(COIN, 10_000_000_000n)], [accountOf(USDC), null]));
    await through(await sell());
    say(holds(USDC) === 24_970_000n - 174_790n && reached() === 174_790n, "somebody who never had a dollar pays it out of what the sale brings", { wallet: holds(USDC), treasury: reached() });
  }
  for (const [what, ask] of [["into SOL", toSol], ["and back", toDollars]] as const) {
    await collecting();
    invite("a friend");
    await through(await ask());
    const { feeLeg, referral } = orders()[0].quote;
    say(reached() === 0n && feeLeg === undefined && referral === undefined && orders()[0].state === "FILLED", `a step on the way ${what} pays nobody`, orders()[0].quote);
  }

  out("\na fee that cannot go with the trade is written down, and the trade goes ahead");
  const short = having([accountOf(USDC), held(USDC, 24_900_000n)]);
  for (const [why, what, first, w] of [
    ["treasury_invalid", "the setting is no address", () => { process.env.RAIL_FEE_TREASURY_SOLANA = "not an address"; }],
    ["treasury_forbidden", "it is the one that subscriptions are paid to", () => { process.env.SOLANA_TREASURY_ADDRESS = TREASURY.toBase58(); }],
    ["treasury_forbidden", "it is somebody's own wallet here", async () => {
      const { caip2For } = load("@/lib/wallets/chains") as typeof import("@/lib/wallets/chains");
      await client.wallet.create({ data: { userId: "somebody else", caip2: caip2For("solana"), address: TREASURY.toBase58(), provider: "EXTERNAL", isPrimary: false } });
    }],
    ["treasury_account_missing", "it has no account for dollars", undefined, having([accountOf(USDC, TREASURY), null])],
    ["treasury_account_missing", "its account is frozen", undefined, having([accountOf(USDC, TREASURY), frozen(held(USDC, 0n, { owner: TREASURY }))])],
    ["watcher_not_ready", "an older watcher is at work", () => { watchers = ["feeleg1:77-abc", "4711-older"]; }],
    ["payer_short_of_fee", "the wallet has the order's dollars, and the rest of the balance is elsewhere", undefined, short],
    ["bytes_not_ours", "Jupiter pays the network, and nothing can be added", undefined, broke()],
  ] as Array<[string, string, (() => unknown)?, World?]>) {
    await collecting(100, w);
    invite("a friend");
    await first?.();
    const had = holds(USDC);
    await through(await buy());
    delete process.env.SOLANA_TREASURY_ADDRESS;
    const [row] = orders();
    const b = books();
    say(
      row.state === "FILLED" && note().status === "booked" && note().reason === why && reached() === 0n && had - holds(USDC) === row.sellRaw && b.fees === row.feeMicroUsd && b.available === usd(75) && b.faults.length === 0 && (await collected()) === 0n,
      what,
      { note: note(), b, row }
    );
    say(row.quote.referral === undefined, "and nobody is owed a share of what did not come in", row.quote);
  }
  {
    // Dollars leave that wallet some other way once the order is written.
    await collecting();
    chain.asks.push = () => {
      if (orders().length) chain.world = having([accountOf(USDC), held(USDC, 24_900_000n)]);
      return 0;
    };
    const r = await buy();
    say(r.status === 409 && /Nothing was charged/.test(r.body.detail) && orders()[0].state === "FAILED" && untouched(), "a wallet that has the order by then, and not the fee, is not asked to sign both", { r, books: books() });
  }
  {
    await collecting();
    watchers = ["feeleg1:77-abc"];
    await through(await buy());
    say(reached() === 173_783n, "a watcher of today's version is in nobody's way", note());
  }
  {
    await start();
    await through(await buy());
    say(orders()[0].quote.feeLeg === undefined && books().fees === 173_783n, "no treasury is named: as it always was", orders()[0].quote);
  }

  out("\na quarter of it for whoever brought them in");
  for (const [what, ask, w, fee] of [["a purchase", buy, START, 173_783n], ["a sale", sell, coins, 174_790n]] as const) {
    await collecting(100, w);
    invite("a friend");
    const r = await ask();
    say(r.body.quote.sigmaFeeMicroUsd === String(fee), `${what} costs them no more`, r);
    await through(r);
    same("and a quarter is the friend's, with the order", orders()[0].quote.referral, { v: 1, userId: "a friend", microUsd: String(fee / 4n), state: "owed" });
    say(!text(r.body).includes("a friend"), "the trader's phone is told nothing of it", r.body);
  }
  {
    await collecting();
    await through(await buy());
    say(orders()[0].quote.referral === undefined, "nobody brought them: nobody gets any");
    await collecting();
    invite(ME);
    await through(await buy());
    say(orders()[0].quote.referral === undefined, "and nobody brings themselves");
    await collecting();
    invite("a friend", null);
    await through(await buy());
    say(orders()[0].quote.referral === undefined, "nor does a friend whose code was only used to pay a subscription", orders()[0].quote);

    const { invitationOf } = load("@/lib/execution/tradeFee") as typeof import("@/lib/execution/tradeFee");
    const told = async (...a: Parameters<typeof invite>) => (invite(...a), invitationOf(ME));
    same("what they signed up with stands when the friend has left", await told(null, "a-code"), { referred: true, referrerId: null });
    same("and a subscription does not make it", await told("a friend", null), { referred: false, referrerId: null });
    same("both", await told("a friend"), { referred: true, referrerId: "a friend" });
    const day = 24 * 60 * 60_000;
    same("somebody who took days over signing up", await told("a friend", "a-code", 6 * day), { referred: true, referrerId: "a friend" });
    same("a code that led to nobody, and a friend named by a subscription long after", await told("a friend", "a-code", 30 * day), { referred: true, referrerId: null });
  }

  out("\na treasury nobody can say anything about");
  {
    await collecting();
    const { whereTheFeeGoes } = load("@/lib/execution/tradeFee") as typeof import("@/lib/execution/tradeFee");
    type Node = Parameters<typeof whereTheFeeGoes>[0];
    let answer = (_: unknown) => {};
    const silent = { getAccountInfo: () => new Promise((done) => (answer = done)) } as unknown as Node;
    const from = Date.now();
    const to = await whereTheFeeGoes(silent);
    say(to.treasury === null && to.problem === "checks_unavailable" && Date.now() - from < 2_500, "holds no trade for long", { to, ms: Date.now() - from });
    answer(chain.world.get(accountOf(USDC, TREASURY).toBase58()));
    await new Promise((r) => setTimeout(r, 5));
    say((await whereTheFeeGoes(silent)).treasury?.equals(TREASURY) === true, "and what it says later is there for the next one");
  }

  out("\na fee whose order was given back comes off the next one");
  {
    /** They bought for $25, and the dollars came back from the other end. */
    const returned = async () => {
      await collecting();
      await through(await buy());
      Object.assign(orders()[0], { state: "REFUNDED", createdAt: new Date(Date.now() - 60_000) });
    };
    await returned();
    invite("a friend");
    const small = await buy({ amountMicroUsd: "10000000" });
    const big = orders()[1];
    say(small.body.quote.sigmaFeeMicroUsd === "0" && small.body.quote.notionalMicroUsd === "10000000", "$10 more: nothing is taken, all of it is the order", small);
    await through(small);
    same("it says what it was let off", [big.quote.feeCredit, orders()[1].feeMicroUsd], ["70000", 0n]);
    const next = await buy();
    const q = next.body.quote;
    const [order, fee] = [BigInt(q.notionalMicroUsd), BigInt(q.sigmaFeeMicroUsd)];
    say(order + fee === usd(25) && fee === (order * 70n) / 10_000n - (173_783n - 70_000n), "the rest comes off the one after", next);
    await through(next);
    say(orders()[2].quote.referral.microUsd === String(((order * 70n) / 10_000n) / 4n), "the friend's quarter is of the whole fee: it did come in", orders()[2].quote);
    const last = await buy();
    say(last.body.quote.sigmaFeeMicroUsd === "173783", "and then it is used up", last);

    await returned();
    const given = await buy();
    Object.assign(orders()[1], { state: "FAILED" });
    const again = await buy();
    say(given.body.quote.sigmaFeeMicroUsd === again.body.quote.sigmaFeeMicroUsd, "an order that came to nothing has used none of it", { given, again });

    for (const n of [2, 3]) {
      const went: number[] = [];
      for (let i = 0; i < 30; i++) {
        await returned();
        db.turn = () => new Promise((r) => setTimeout(r, Math.random() * 3));
        // The third comes while the first two are being told apart.
        const soon = (k: number) => new Promise((r) => setTimeout(r, Math.random() * (k === 2 ? 60 : 10)));
        const all = await Promise.all(Array.from({ length: n }, (_, k) => soon(k).then(() => buy())));
        db.turn = async () => {};
        const there = orders().slice(1).filter((o) => o.state !== "FAILED");
        const ok = all.filter((r) => r.status === 200);
        const fair =
          ok.length === there.length &&
          books().locked === there.reduce((s, o) => s + o.notionalMicroUsd + o.feeMicroUsd, 0n) &&
          there.filter((o) => o.quote.feeCredit).length <= 1 &&
          ok.every((r) => BigInt(r.body.quote.sigmaFeeMicroUsd) <= 173_783n) &&
          all.every((r) => r.status === 200 || (r.status === 409 && r.body.error === "QUOTE_STALE_RETRY" && /Nothing was charged/.test(r.body.detail)));
        if (fair) went.push(ok.length);
      }
      say(went.length === 30 && went.every((m) => m >= 1), `${n} at once, 30 times over: one of them always goes on, one alone is let off, and nobody pays more than the fee`, went);
    }

    // Nobody has looked at it since it was sent, and the other end gave it back.
    await collecting();
    const sent = await buy();
    await submit(sent.body.intentId, signed(sent.body.payload));
    const { caip2For } = load("@/lib/wallets/chains") as typeof import("@/lib/wallets/chains");
    Object.assign(orders()[0], { provider: "RELAY", providerOrderId: "r1", buyCaip2: caip2For("base"), state: "BRIDGE_PENDING", createdAt: new Date(Date.now() - 3_600_000) });
    const { providerFor } = load("@/lib/execution/router") as typeof import("@/lib/execution/router");
    Object.assign(providerFor("RELAY"), { status: async () => ({ state: "REFUNDED" }) });
    const first = await buy();
    say(orders()[0].state === "REFUNDED" && BigInt(first.body.quote.sigmaFeeMicroUsd) < 10_000n, "one that was given back while nobody looked comes off the very next one", { first, order: orders()[0] });

    // Let off, and never signed. Its bytes are long dead.
    await returned();
    await buy();
    Object.assign(orders()[1], { createdAt: new Date(Date.now() - 50_000), quoteExpiresAt: new Date(Date.now() - 40_000) });
    chain.height += 5_000;
    const after = await buy();
    say(orders()[1].state === "EXPIRED" && BigInt(after.body.quote.sigmaFeeMicroUsd) < 10_000n, "and one that used it up and was never signed leaves it to the next", { after, order: orders()[1] });

    await start();
    await through(await buy());
    Object.assign(orders()[0], { state: "REFUNDED", createdAt: new Date(Date.now() - 60_000) });
    say((await buy()).body.quote.sigmaFeeMicroUsd === "173783", "a fee that was only written down is not owed back: the refund had it in it");

    // One let off and not signed yet, and a node that won't say what became of it.
    await returned();
    await buy();
    const turned = await toSol();
    say(turned.status === 200 && !waited.asks.includes("getEpochInfo"), "a step on the way has no fee for it to come off, and doesn't look", { turned, waited });
    chain.quiet = "getEpochInfo";
    const dear = await buy({ amountMicroUsd: "90000000" });
    say(dear.status === 402 && waited.ms < 4_800, "a purchase waits for that node once, whatever it wants to know", { dear, waited });
  }

  /* ───────────── what is there ───────────── */
  out("\nwhat a wallet has of a coin");
  const has = async (mint: string, w: World = coins) => {
    await start(100, w);
    return call("held", { search: `?token=${mint}` });
  };
  const said = (r: Said, raw: string, sellable: string, decimals: number) => r.status === 200 && r.body.raw === raw && r.body.sellable === sellable && r.body.decimals === decimals;
  say(said(await has(COIN.toBase58()), "10000000000", "10000000000", 6), "all of it");
  say(said(await has(COIN.toBase58(), START), "0", "0", 6), "none of it");
  say(said(await has(COIN.toBase58(), having([accountOf(COIN), frozen(held(COIN, 7n))])), "7", "0", 6), "some, and it is frozen");
  say(said(await has(WSOL.toBase58()), "1000000000", "990000000", 9), "SOL, less what the network's fees will take");
  say((await has("not-a-coin")).status === 400, "something that is no address");
  await start(100, coins);
  chain.down = "getAccountInfo";
  say((await call("held", { search: `?token=${COIN.toBase58()}` })).status === 503, "nobody can say: never a zero");
  await start(100, coins);
  signedIn = null;
  say((await call("held", { search: `?token=${COIN.toBase58()}` })).status === 401, "nobody is signed in");
  /** Whose market it is, and how many of what its price is for one token of it is. */
  const whose = async (mint: PublicKey, w: World, market: string | null, perToken: number, what: string, first: () => void = () => {}) => {
    await start(100, w);
    first();
    const r = await call("held", { search: `?token=${mint.toBase58()}` });
    say(r.status === 200 && r.body.raw === String(holds(mint)) && r.body.market === market && r.body.perToken === perToken, what, r);
  };
  await whose(COIN, coins, "outside", 1, "a coin from outside");
  await whose(COIN, coins, "sigma", 1, "a launch of ours the board took for one", () => { launches.known = [COIN.toBase58()]; });
  await whose(COIN, coins, null, 1, "nobody can say whose: what is held is still told", () => { launches.known = "down"; });
  await whose(STOCK, shares, null, SHARES, "a stock, and the shares a token of it is");

  say(asked.strays.length === 0, "nobody was asked whom the app must never ask", asked.strays);
  say(leaks.length === 0, "and not one sentence of all these says how a trade gets where it goes", leaks);
  out(`\n${passed} passed, ${failed.length} failed`);
  for (const f of failed) out(`  FAILED: ${f}`);
  process.exit(failed.length > 0 ? 1 : 0);
}
void main().catch((e) => {
  out("the check itself broke:", e);
  process.exit(1);
});

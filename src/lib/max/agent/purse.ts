// What is in a model's wallet, what it is worth, and how its day went.
//
// Read from the network the dollars are on, never from a record of ours: the chain is
// what it has. Only what a coin COST is ours to know, from the trades that landed.
//
// ── NOT KNOWN IS NEVER ZERO ──
// A price nobody could tell is null, and so is every sum it is part of: an order is not
// held against a limit by a figure that is missing. Zero is an answer, of a coin that has
// no market any more.
//
// ── A NODE CAN BE A MOMENT BEHIND ──
// Asked right after a trade it can still say what was there before it. That was written down
// when the trade was built, so it is known for what it is, and the trade is added to it: of
// two orders in one breath the second one is held against what the first one bought.
//
// ── WHAT WAITS FOR ITS PRICE IS STILL HIS ──
// It lies in a vault that pays nobody but this wallet (orders.ts). So it counts in the total and
// against the limits, and is not free: what can be spent, sold or sent home is what the wallet has.

import "server-only";
import { Connection, PublicKey, type AccountInfo } from "@solana/web3.js";
import { getAssociatedTokenAddressSync, TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { SOL_KEPT } from "@/lib/execution/solana/holding";
import { USDC_MINT, WSOL_MINT } from "@/lib/execution/solana/venues";
import { fetchNativeUsd } from "@/lib/launchpad/solUsdOracle";
import { rawToMicroUsd } from "@/lib/ledger/assets";
import { realPool, tokenKey, type NormalizedToken } from "@/lib/marketTokens/dexscreener";
import { coinsByAddress } from "@/lib/marketTokens/figures";
import { mainnetRpcUrl } from "@/lib/solana/mainnetRpc";
import { companyFor, companyName, spotEquityForMint } from "@/lib/stocks/spotEquities";
import { stockMarkKey, stockMarks, type StockMark } from "@/lib/stocks/stockPrices";
import { sharesPerToken } from "@/lib/stocks/stockShares";
import { orderListed } from "./orderWords";
import { standing, whyNotBuy, type Fill, type Stands } from "./rules";
import { builtOf, cardOf, movesOf, orderLeft, placedOf, planOf, rulesOf, tradesIn, type AgentAction, type AgentWallet, type Built, type CancelPlan, type OrderPlan } from "./store";
import type { AssetKind, Held, ModelWallet, Waits } from "./types";
import { plainName } from "./words";

const ASK_MS = 6_000;
/** The network the dollars are on. One bounded try at each question: a person is waiting,
 *  and what could not be read is said, not guessed. */
export const mainnet = (): Connection =>
  new Connection(mainnetRpcUrl(), {
    commitment: "confirmed",
    disableRetryOnRateLimit: true,
    fetch: (input, init) => fetch(input, { ...init, signal: AbortSignal.timeout(ASK_MS) }),
  });

/** SOL from here on is a holding of its own. Less of it is what the network is paid with, unless it
 *  was bought: it counts in the total, and nobody is told about it. */
export const SOL_SHOWN = 50_000_000n;
/** Somebody else can send a wallet anything. What it did not buy itself is only shown when
 *  it is worth this much on a market that means something. */
const STRAY_USD = 1;
/** So many coins are asked about. Past that, somebody is filling the wallet up. */
const MOST_COINS = 60;

/** One coin in it. `units` are as a person counts them: shares, where it is a stock. */
export interface InPurse {
  address: string;
  kind: AssetKind;
  symbol: string;
  name: string;
  imageUrl: string | null;
  /** All of it, and what of that is free: the rest waits for its price. */
  raw: bigint;
  free: bigint;
  decimals: number;
  /** Shares one token of a stock stands for; 1 for a coin. */
  perToken: number;
  units: number;
  priceUsd: number | null;
  usd: number | null;
  gainUsd: number | null;
  /** Whoever made it has frozen it here: it can't be moved. */
  frozen: boolean;
}

export interface Purse {
  /** Dollars that are free, in millionths. */
  cash: bigint;
  /** And those that wait for a price. */
  aside: bigint;
  /** What waits for its price, the newest first. */
  orders: AgentAction[];
  /** Something has left the vault, and nobody has asked yet what became of it: the day's trades are not
   *  all in it (asked.ts). */
  behind: boolean;
  /** In the network's own coin, in lamports, and what one costs. */
  sol: bigint;
  solUsd: number | null;
  coins: InPurse[];
  /** All of it together. */
  usd: number | null;
  /** Today's gain or loss. */
  todayUsd: number | null;
}

interface Found {
  address: string;
  raw: bigint;
  decimals: number;
  frozen: boolean;
}

/** Its token accounts, each in the one place a coin is sold from. */
async function accountsOf(connection: Connection, owner: PublicKey): Promise<Found[]> {
  const pages = await Promise.all(
    [TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID].map(async (programId) =>
      (await connection.getParsedTokenAccountsByOwner(owner, { programId })).value.flatMap(({ pubkey, account }) => {
        const info = (account.data as { parsed?: { info?: { mint?: string; state?: string; tokenAmount?: { amount?: string; decimals?: number } } } }).parsed?.info;
        const { amount, decimals } = info?.tokenAmount ?? {};
        if (!info?.mint || !amount || !/^\d+$/.test(amount) || typeof decimals !== "number") return [];
        if (!pubkey.equals(getAssociatedTokenAddressSync(new PublicKey(info.mint), owner, true, programId))) return [];
        return [{ address: info.mint, raw: BigInt(amount), decimals, frozen: info.state === "frozen" }];
      })
    )
  );
  return pages.flat().filter((a) => a.raw > 0n);
}

/** What a node may not have seen yet. */
export const MOMENT_MS = 60_000;
interface Late {
  at: number;
  had: NonNullable<Built["had"]>;
  cash: bigint;
  coin: { address: string; by: bigint; decimals: number } | null;
}
/** What came into the wallet and left it by something that was over a moment ago. */
function lateIn(moves: readonly AgentAction[]): Late[] {
  return moves
    .flatMap((a): Late[] => {
      const [plan, built, at] = [planOf(a), builtOf(a), a.endedAt?.getTime() ?? 0];
      const had = built?.had;
      if (!had || at < Date.now() - MOMENT_MS) return [];
      if ((plan.do === "buy" || plan.do === "sell") && a.state === "done" && a.units) {
        const up = plan.do === "buy" ? 1n : -1n;
        return [{ at, had, cash: -up * (a.usdMicro ?? 0n), coin: { address: plan.coin, by: up * BigInt(a.units), decimals: plan.decimals } }];
      }
      if (plan.do === "order" && a.state === "resting") {
        const gone = -BigInt(plan.raw);
        return [plan.order.then === "buy" ? { at, had, cash: gone, coin: null } : { at, had, cash: 0n, coin: { address: plan.coin, by: gone, decimals: plan.decimals } }];
      }
      if (plan.do !== "cancel" || a.state !== "done") return [];
      const of = moves.find((m) => m.id === plan.order);
      const back = (token: string) => (built.desk?.back ?? []).reduce((n, x) => (x.token === token ? n + BigInt(x.raw) : n), 0n);
      return [{ at, had, cash: back(USDC_MINT), coin: { address: plan.coin, by: back(plan.coin), decimals: of ? (planOf(of) as OrderPlan).decimals : 0 } }];
    })
    .sort((x, y) => x.at - y.at);
}
/** What is there once those are in it: `found` and `sol` as the node has them, which can be what was
 *  there before the last of them (Built.had). */
function caughtUp(found: Found[], sol: bigint, moves: readonly AgentAction[]): { found: Found[]; cash: bigint; sol: bigint } {
  const all = new Map(found.map((f) => [f.address, { ...f }]));
  const raw = (mint: string) => all.get(mint)?.raw ?? 0n;
  const put = (mint: string, n: bigint, decimals: number) => all.set(mint, { address: mint, decimals, frozen: false, ...all.get(mint), raw: n });
  for (const { had, cash, coin } of lateIn(moves)) {
    if (coin?.address === WSOL_MINT) sol = sol === BigInt(had.sol) ? sol + coin.by : sol;
    else if (coin && raw(coin.address) === BigInt(had.coin)) put(coin.address, raw(coin.address) + coin.by, coin.decimals);
    if (raw(USDC_MINT) === BigInt(had.cash)) put(USDC_MINT, raw(USDC_MINT) + cash, 6);
  }
  const cash = raw(USDC_MINT);
  return { found: [...all.values()].filter((f) => f.raw > 0n && f.address !== USDC_MINT), cash: cash > 0n ? cash : 0n, sol };
}

/** What an account of a coin holds. */
const amountIn = (a: AccountInfo<Buffer> | null | undefined): bigint => (a && a.data.length >= 72 ? a.data.readBigUInt64LE(64) : 0n);

/** The dollars, one coin and the network's own in a wallet, as the chain counts them. One question,
 *  and no prices. */
export async function inIt(connection: Connection, wallet: string, coin: string | null): Promise<{ cash: bigint; coin: bigint; sol: bigint }> {
  const owner = new PublicKey(wallet);
  const at = (mint: string, program: PublicKey) => getAssociatedTokenAddressSync(new PublicKey(mint), owner, true, program);
  const its = coin && coin !== WSOL_MINT ? [at(coin, TOKEN_PROGRAM_ID), at(coin, TOKEN_2022_PROGRAM_ID)] : [];
  const [me, cash, ...coins] = await connection.getMultipleAccountsInfo([owner, at(USDC_MINT, TOKEN_PROGRAM_ID), ...its], "confirmed");
  const sol = BigInt(me?.lamports ?? 0);
  return { cash: amountIn(cash), coin: coin === WSOL_MINT ? sol : coins.reduce((n, a) => n + amountIn(a), 0n), sol };
}

/** The same, with what a node may not have seen yet. */
export async function inItNow(connection: Connection, w: AgentWallet, coin: string | null): ReturnType<typeof inIt> {
  const [is, moves] = await Promise.all([inIt(connection, w.solana, coin), movesOf(w.userId, w.model)]);
  const as = (address: string, raw: bigint): Found => ({ address, raw, decimals: 0, frozen: false });
  const up = caughtUp([as(USDC_MINT, is.cash), ...(coin && coin !== WSOL_MINT ? [as(coin, is.coin)] : [])], is.sol, moves);
  return { cash: up.cash, coin: coin === WSOL_MINT ? up.sol : (up.found.find((f) => f.address === coin)?.raw ?? 0n), sol: up.sol };
}

/* ── the vault ──────────────────────────────────────────────────────────── */

/** What lies there for it: as somebody last saw it, or as it was handed in. */
function holdsOf(a: AgentAction): { token: string; raw: string }[] {
  const { token, raw } = builtOf(a)?.desk ?? {};
  return placedOf(a)?.holds ?? (token && raw ? [{ token, raw }] : []);
}

/** How much of their dollars and coins lies in the vault of these orders, as the chain counts it. One
 *  question. */
export async function liesThere(connection: Connection, orders: readonly AgentAction[]): Promise<Map<string, bigint>> {
  const of = new Map<string, string>();
  for (const a of orders) {
    const vault = placedOf(a)?.vault ?? builtOf(a)?.desk?.vault;
    if (!vault) continue;
    const put = (mint: string, program: PublicKey) => of.set(getAssociatedTokenAddressSync(new PublicKey(mint), new PublicKey(vault), true, program).toBase58(), mint);
    put(USDC_MINT, TOKEN_PROGRAM_ID);
    for (const program of [TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID]) put((planOf(a) as OrderPlan).coin, program);
  }
  const out = new Map<string, bigint>();
  if (of.size === 0) return out;
  const mints = [...of.values()];
  const found = await connection.getMultipleAccountsInfo([...of.keys()].map((k) => new PublicKey(k)), "confirmed");
  found.forEach((a, i) => out.set(mints[i], (out.get(mints[i]) ?? 0n) + amountIn(a)));
  return out;
}

/** What lies there for one of them: all there is, without what the others hold. */
export const shareOf =
  (there: ReadonlyMap<string, bigint>, others: readonly { token: string; raw: string | bigint }[]) =>
  (token: string): bigint => {
    const n = (there.get(token) ?? 0n) - others.reduce((sum, h) => (h.token === token ? sum + BigInt(h.raw) : sum), 0n);
    return n > 0n ? n : 0n;
  };

/** What waits there, by coin. One that was set a moment ago counts as it was set, because a node can be
 *  behind. No other counts for more than the chain has: it can have been traded since. What a purchase
 *  has brought stays there until it is sold again, and that the chain alone knows. */
function setAside(orders: readonly AgentAction[], there: ReadonlyMap<string, bigint>): Map<string, bigint> {
  const [fresh, old] = [new Map<string, bigint>(), new Map<string, bigint>()];
  const turning = new Set<string>();
  for (const a of orders) {
    const { coin, order } = planOf(a) as OrderPlan;
    if (order.then === "buy" && order.profit && order.loss) turning.add(coin);
    const to = a.state === "resting" && (a.endedAt?.getTime() ?? 0) > Date.now() - MOMENT_MS ? fresh : old;
    for (const { token, raw } of holdsOf(a)) to.set(token, (to.get(token) ?? 0n) + BigInt(raw));
  }
  const out = new Map<string, bigint>();
  for (const token of new Set([...there.keys(), ...fresh.keys()])) {
    const [has, set] = [there.get(token) ?? 0n, old.get(token) ?? 0n];
    const known = (fresh.get(token) ?? 0n) + (set < has ? set : has);
    const n = turning.has(token) && has > known ? has : known;
    if (n > 0n) out.set(token, n);
  }
  return out;
}

/** Is there less in the vault than these orders say? One that was asked after a moment ago is known, and
 *  the chain can be behind it. One that is being called off is on its way back. */
function isBehind(orders: readonly AgentAction[], moves: readonly AgentAction[], there: ReadonlyMap<string, bigint>): boolean {
  const going = moves.flatMap((a) => (a.kind === "cancel" && a.state === "working" ? [(planOf(a) as CancelPlan).order] : []));
  const [known, old]: { token: string; raw: string }[][] = [[], []];
  for (const a of orders) {
    const placed = placedOf(a);
    if (placed && !going.includes(a.id)) (Date.now() - placed.asked < MOMENT_MS ? known : old).push(...placed.holds);
  }
  const has = shareOf(there, known);
  return [...new Set(old.map((h) => h.token))].some((token) => has(token) * 100n < 99n * old.reduce((n, h) => (h.token === token ? n + BigInt(h.raw) : n), 0n));
}

/* ── what it comes to ───────────────────────────────────────────────────── */

/** What one token of a coin is worth, and no more of it than its market could pay for.
 *  Zero where it has none any more; null where nobody answered. */
function worth(now: NormalizedToken | null | undefined, tokens: number): number | null {
  if (now === undefined) return null;
  if (now === null || now.priceUsd === null) return 0;
  return Math.min(now.priceUsd * tokens, now.liquidityUsd ?? 0);
}

/** What it holds and how it stands. Throws when the chain could not be asked. */
export async function readPurse(w: AgentWallet, connection = mainnet()): Promise<Purse> {
  const owner = new PublicKey(w.solana);
  const written = movesOf(w.userId, w.model);
  // One whose deposit is on its way is there or in the wallet: what the chain has of it counts.
  const waiting = (moves: readonly AgentAction[]) => moves.filter((a) => a.kind === "order" && (a.state === "resting" || (a.state === "working" && a.sentAt !== null && !!builtOf(a)?.desk)));
  const [lamports, read, moves, there, solUsd] = await Promise.all([
    connection.getBalance(owner, "confirmed"),
    accountsOf(connection, owner),
    written,
    written.then((moves) => liesThere(connection, waiting(moves))),
    fetchNativeUsd("solana").catch(() => null),
  ]);
  const { found: inWallet, cash, sol } = caughtUp(read, BigInt(lamports), moves);
  const orders = waiting(moves);
  const aside = setAside(orders, there);
  const trades = tradesIn(moves);
  const fills: Fill[] = trades.map((t) => t.fill);
  const bought = new Set([...fills.map((f) => f.coin), ...aside.keys()]);
  const named = new Map([...orders.map((a) => [(planOf(a) as OrderPlan).coin, a] as const), ...trades.map((t) => [t.fill.coin, t.action] as const)]);
  const found = new Map(inWallet.map((f) => [f.address, { ...f, free: f.raw }]));
  for (const [address, raw] of aside) {
    const is = found.get(address) ?? { address, raw: 0n, free: 0n, decimals: orders.map((a) => planOf(a) as OrderPlan).find((o) => o.coin === address)?.decimals ?? 0, frozen: false };
    if (address !== USDC_MINT) found.set(address, { ...is, raw: is.raw + raw });
  }

  // Its own first: those are always looked up.
  const others = [...found.values()]
    .filter((f) => f.address !== WSOL_MINT)
    .sort((a, b) => Number(bought.has(b.address)) - Number(bought.has(a.address)))
    .slice(0, MOST_COINS);
  const stocks = others.filter((f) => spotEquityForMint(f.address));
  const coins = others.filter((f) => !spotEquityForMint(f.address));
  const [marks, shares, live] = await Promise.all([
    stocks.length ? stockMarks("solana", stocks.map((f) => f.address)).catch((): Map<string, StockMark> => new Map()) : new Map<string, StockMark>(),
    sharesPerToken("solana"),
    coins.length ? coinsByAddress(coins.map((f) => ({ chain: "solana", tokenAddress: f.address }))) : new Map<string, NormalizedToken | null>(),
  ]);

  const stands: Stands[] = [];
  const out: InPurse[] = [];
  for (const f of others) {
    const tokens = Number(f.raw) / 10 ** f.decimals;
    const own = bought.has(f.address);
    const stock = spotEquityForMint(f.address);
    let is: InPurse;
    let dayPct: number | null;
    if (stock) {
      const mark = marks.get(stockMarkKey("solana", f.address)) ?? null;
      const perToken = mark?.sharesPerToken ?? shares(f.address);
      const usd = mark ? tokens * perToken * mark.priceUsd : null;
      const company = companyFor("solana", f.address);
      dayPct = mark?.change24hPct ?? null;
      is = { ...f, kind: "stocks", symbol: company?.ticker ?? stock.symbol, name: companyName(stock), imageUrl: company?.logo ?? null, perToken, units: tokens * perToken, priceUsd: mark?.priceUsd ?? null, usd, gainUsd: null };
    } else {
      const now = live.get(tokenKey({ chain: "solana", tokenAddress: f.address }));
      const usd = worth(now, tokens);
      if (!own && !(now && realPool(now) && usd !== null && usd >= STRAY_USD)) continue;
      // Nobody knows it now: as it was called when it was bought.
      const was = named.get(f.address);
      const plan = was && planOf(was);
      const card = was && cardOf(was).coin;
      const symbol = plainName(now?.symbol ?? card?.symbol ?? "", 16);
      dayPct = now?.change24hPct ?? null;
      is = { ...f, kind: "tokens", symbol, name: plainName(now?.name ?? (plan && "name" in plan ? plan.name : "")) || symbol || "A coin", imageUrl: now?.imageUrl ?? card?.imageUrl ?? null, perToken: 1, units: tokens, priceUsd: now?.priceUsd ?? null, usd, gainUsd: null };
    }
    out.push(is);
    stands.push({ coin: f.address, units: f.raw, usd: is.usd, dayPct });
  }

  // The network's own coin lies in the wallet itself. What was bought of it is a holding however
  // little it is, until all of it was sold.
  const solWorth = solUsd === null ? null : (Number(sol) / 1e9) * solUsd;
  const ownSol = trades.reduce((n, { action, fill }) => {
    if (fill.coin !== WSOL_MINT) return n;
    const plan = planOf(action);
    return fill.side === "buy" ? n + fill.units : plan.do === "sell" && plan.all ? 0n : n - fill.units;
  }, 0n);
  const solShown = sol >= SOL_SHOWN || (ownSol > 0n && sol > SOL_KEPT);
  if (solShown) {
    const now = (await coinsByAddress([{ chain: "solana", tokenAddress: WSOL_MINT }])).get(tokenKey({ chain: "solana", tokenAddress: WSOL_MINT }));
    stands.push({ coin: WSOL_MINT, units: sol, usd: solWorth, dayPct: now?.change24hPct ?? null });
    out.push({ address: WSOL_MINT, kind: "tokens", symbol: "SOL", name: "Solana", imageUrl: now?.imageUrl ?? null, raw: sol, free: sol, decimals: 9, perToken: 1, units: Number(sol) / 1e9, priceUsd: solUsd, usd: solWorth, gainUsd: null, frozen: false });
  }

  const { todayUsd, gainUsd } = standing(fills, stands, Date.now());
  for (const c of out) c.gainUsd = gainUsd.get(c.address) ?? null;
  const cashMicro = rawToMicroUsd(cash, 6);
  const asideMicro = rawToMicroUsd(aside.get(USDC_MINT) ?? 0n, 6);
  // A cent's worth of it is not worth a "not known".
  const rest = [...out.filter((c) => c.address !== WSOL_MINT).map((c) => c.usd), sol > 1_000_000n ? solWorth : 0];
  return {
    cash: cashMicro,
    aside: asideMicro,
    orders: orders.filter((a) => a.state === "resting").reverse(),
    behind: isBehind(orders, moves, there),
    sol,
    solUsd,
    coins: out.sort((a, b) => (b.usd ?? 0) - (a.usd ?? 0)),
    usd: rest.some((usd) => usd === null) ? null : rest.reduce<number>((n, usd) => n + (usd as number), Number(cashMicro + asideMicro) / 1e6),
    todayUsd,
  };
}

/** Of it that can be sold. SOL pays for the sale as well, so a little of that stays. */
export const sellable = (c: Pick<InPurse, "address" | "free">): bigint => (c.address === WSOL_MINT ? (c.free > SOL_KEPT ? c.free - SOL_KEPT : 0n) : c.free);

/** Nothing it holds stays behind, so what the network was to be paid with needn't either. What nobody
 *  can move, or nobody trades any more, holds nothing back. What waits for its price does. */
export const leavesNothing = (all: boolean, purse: Pick<Purse, "coins" | "orders">): boolean => all && purse.orders.length === 0 && purse.coins.every((c) => c.frozen || c.usd === 0);

/** What can be taken out of it, in dollars. */
export const canLeave = (p: Purse): number =>
  p.coins.filter((c) => c.address !== WSOL_MINT && !c.frozen).reduce((n, c) => n + (c.usd ?? 0), Number(p.cash + p.aside) / 1e6) + (Number(p.sol) / 1e9) * (p.solUsd ?? 0);

/** Why `usd` of a coin can't be bought out of it, or null. */
export function whyNot(w: AgentWallet, purse: Purse, coin: { address: string; kind: AssetKind; name: string; symbol: string }, usd: number): string | null {
  // One company is one position, whoever issued its shares.
  const isIt = (c: { address: string; kind: AssetKind; symbol: string }) => c.address === coin.address || (coin.kind === "stocks" && c.kind === "stocks" && c.symbol === coin.symbol);
  const same = purse.coins.filter(isIt);
  const aside = Number(purse.aside) / 1e6;
  const waits = purse.orders.filter((a) => isIt({ address: (planOf(a) as OrderPlan).coin, kind: (planOf(a) as OrderPlan).kind, symbol: cardOf(a).coin?.symbol ?? "" }));
  return whyNotBuy({
    rules: rulesOf(w),
    paused: w.pausedAt !== null,
    kind: coin.kind,
    name: coin.name,
    usd,
    thereUsd: same.reduce<number | null>((n, c) => (n === null || c.usd === null ? null : n + c.usd), 0),
    // What has been bought for since is not there any more, and is counted as the coin.
    waitsUsd: Math.min(aside, waits.reduce((n, a) => n + usdIn(a), 0)),
    purse: { cashUsd: Number(purse.cash) / 1e6, asideUsd: aside, todayUsd: purse.todayUsd },
  });
}
/** The dollars that are set aside for an order. */
export const usdIn = (a: AgentAction): number => holdsOf(a).reduce((n, h) => (h.token === USDC_MINT ? n + Number(h.raw) / 1e6 : n), 0);

/** An order that waits, as it is listed. */
export function waitOn(a: AgentAction): Waits {
  const [plan, usd, coin, placed] = [planOf(a) as OrderPlan, usdIn(a), cardOf(a).coin, placedOf(a)];
  const { what, when } = orderListed(orderLeft(plan, placed));
  return {
    id: a.id,
    coin: { symbol: coin?.symbol ?? "", name: plan.name, imageUrl: coin?.imageUrl ?? null, chain: "solana", address: plan.coin },
    what,
    when: placed?.stopped === "yes" ? "Coming back" : placed?.order === null ? "Not up yet" : when,
    usd: usd > 0 ? usd : null,
  };
}

/** As its card shows it. */
export function walletOn(address: string, purse: Purse | null): ModelWallet {
  return {
    solana: address,
    evm: null,
    usd: purse?.usd ?? null,
    cashUsd: purse ? Number(purse.cash) / 1e6 : null,
    lostTodayUsd: purse?.todayUsd == null ? null : Math.max(0, -purse.todayUsd),
    held: (purse?.coins ?? []).map((c): Held => ({ symbol: c.symbol, name: c.name, imageUrl: c.imageUrl, chain: "solana", address: c.address, units: c.units, usd: c.usd, gainUsd: c.gainUsd })),
    waits: (purse?.orders ?? []).map(waitOn),
  };
}

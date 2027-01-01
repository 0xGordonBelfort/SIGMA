// The trades between the posts of the phone's Home, read from the records: whose they are, for
// which reader, and what is told of them. The reader is the app's own (acts.ts), on a pretend
// database whose rows are written as the indexers and the order routes write them.
//
// npx tsx --tsconfig tsconfig.json src/lib/feed/acts.check.ts

import { createRequire } from "node:module";
import { Prisma } from "@prisma/client";
import type { Act, FeedTrade } from "@/components/feed/phone/feedRows";

let good = 0;
let bad = 0;
const check = (what: string, ok: boolean, said?: unknown) => {
  if (ok) good += 1;
  else bad += 1;
  console.log(`${ok ? "  ok  " : "  FAIL"} ${what}${ok || said === undefined ? "" : ` → ${JSON.stringify(said)}`}`);
};
const same = (got: unknown, want: unknown) => JSON.stringify(got) === JSON.stringify(want);

/* ───────────── the pretend database ───────────── */
type Row = Record<string, unknown>;
type Where = Record<string, unknown>;
const TABLES = ["user", "wallet", "follow", "block", "tokenTrade", "dexSwap", "evmTrade", "crossChainIntent", "perpsFillLedger", "tokenLaunch", "marketToken"] as const;
type Table = (typeof TABLES)[number];
const db = Object.fromEntries(TABLES.map((t) => [t, [] as Row[]])) as Record<Table, Row[]>;
const gone = new Set<Table>();
/** Whether one person follows another cannot be read just now. */
let unsure = false;
let asked: string[] = [];
let atOnce = 0;
let mostAtOnce = 0;

const plain = (v: unknown) => (v instanceof Date ? v.getTime() : v) as never;
const fits = (row: Row, where: Where): boolean =>
  Object.entries(where).every(([key, want]) => {
    if (want === undefined) return true;
    if (key === "OR") return (want as Where[]).some((w) => fits(row, w));
    // A unique pair, by its parts.
    if (key.includes("_")) return fits(row, want as Where);
    const has = plain(row[key]);
    if (want === null || typeof want !== "object" || want instanceof Date) return has === plain(want);
    const { mode, ...of } = want as { mode?: string } & Where;
    return Object.entries(of).every(([op, x]) => {
      if (op === "in") return (x as unknown[]).includes(row[key]);
      if (op === "not") return has !== x;
      if (op === "equals") return mode === "insensitive" ? String(has).toLowerCase() === String(x).toLowerCase() : has === x;
      if (op === "gte") return has >= plain(x);
      if (op === "gt") return has > plain(x);
      if (op === "lte") return has <= plain(x);
      throw new Error(`no such filter: ${op}`);
    });
  });
type Find = { where?: Where; orderBy?: Record<string, "asc" | "desc"> | Record<string, "asc" | "desc">[]; take?: number; select?: Row };
/** One statement: no two of them may be under way together. */
async function statement<T>(table: string, run: () => T): Promise<T> {
  asked.push(table);
  mostAtOnce = Math.max(mostAtOnce, ++atOnce);
  await new Promise((done) => setImmediate(done));
  atOnce -= 1;
  if (gone.has(table as Table)) throw new Prisma.PrismaClientKnownRequestError("no such table", { code: "P2021", clientVersion: "pretend" });
  return run();
}
const model = (table: Table) => {
  const find = ({ where = {}, orderBy = [], take, select }: Find = {}) =>
    statement(table, () => {
      const ways = [orderBy].flat().flatMap((o) => Object.entries(o));
      const rows = db[table]
        .filter((r) => fits(r, where))
        .sort((a, b) => {
          for (const [by, way] of ways) {
            const [x, y] = [plain(a[by]), plain(b[by])];
            if (x !== y) return (x < y ? -1 : 1) * (way === "desc" ? -1 : 1);
          }
          return 0;
        })
        .slice(0, take);
      // What is not picked does not come back, as from the real one.
      return rows.map((r) => (select ? Object.fromEntries(Object.keys(select).map((k) => [k, k === "wallets" ? db.wallet.filter((w) => w.userId === r.id) : r[k]])) : r));
    });
  const one = async (q: Find) => {
    if (unsure) throw new Error("no answer");
    return (await find(q))[0] ?? null;
  };
  return { findMany: find, findUnique: one, findFirst: async (q: Find) => (await find(q))[0] ?? null, count: async (q: Find) => (await find(q)).length };
};
/** What the newest trade of each launch paid for a token (actsHeld newestRates). */
const $queryRaw = (sql: TemplateStringsArray, mints: string[]) => {
  const text = sql.join("?");
  const evm = text.includes('"EvmTrade"');
  if (!evm && !text.includes('"TokenTrade"')) throw new Error("unknown SQL");
  return statement(evm ? "evmTrade" : "tokenTrade", () =>
    mints.flatMap((mint) => {
      const at = (r: Row) => (r.createdAt as Date).getTime();
      const of = evm ? db.evmTrade.filter((r) => r.tokenAddress === mint) : [...db.tokenTrade, ...db.dexSwap].filter((r) => r.mint === mint);
      const newest = [...of].sort((a, b) => at(b) - at(a))[0];
      if (!newest) return [];
      return [{ mint: mint.toLowerCase() === mint || !evm ? mint : mint.toLowerCase(), rate: evm ? Number(newest.quoteAmount) / Number(newest.tokenAmount) : Number(newest.solLamports) / Number(newest.tokensRaw) }];
    })
  );
};
(globalThis as { prisma?: unknown }).prisma = { ...Object.fromEntries(TABLES.map((t) => [t, model(t)])), $queryRaw };

const load = createRequire(__filename);
const stand = (id: string, exports: unknown) => {
  const at = load.resolve(id);
  load.cache[at] = { id: at, filename: at, loaded: true, exports } as unknown as NodeJS.Module;
};
stand("server-only", {});
process.env.NEXT_PUBLIC_SIGMA_PERPS = "1";
const coins = new Map<string, unknown>();
const told: string[] = [];
stand("@/lib/badges", { getBadgesForUsers: async (ids: string[]) => new Map(ids.map((id) => [id, id === "ann" ? [{ kind: "GREEN_MATRIX", orgSlug: "green-matrix", orgName: "Matrix", badgeUrl: null }] : []])) });
let board: { id: string; points: number }[] | null = null;
stand("@/lib/points-leaderboard", {
  getRankedLeaderboard: async () => {
    if (!board) throw new Error("no board");
    return board;
  },
});
stand("@/lib/stocks/stockShares", { sharesPerToken: async () => () => 8 });
stand("@/lib/marketTokens/figures", {
  withFigures: async (rows: Row[]) => rows.map((r) => ({ ...r, live: true })),
  coinsByAddress: async (rows: { chain: string; tokenAddress: string }[]) => {
    told.push(...rows.map((r) => r.tokenAddress));
    return new Map(rows.flatMap((r) => (coins.has(r.tokenAddress) ? [[`${r.chain}:${r.tokenAddress}`, coins.get(r.tokenAddress)]] : [])));
  },
});
let signedIn: { id: string } | null = null;
stand("@/lib/auth", { getCurrentUser: async () => signedIn });
let tooMany = false;
stand("@/lib/rateLimit", { rateLimit: async () => (tooMany ? { ok: false, retryAfterMs: 1 } : { ok: true }), rateLimited: () => Response.json({ error: "RATE_LIMITED" }, { status: 429 }) });
// Everything else of a post's own page that the rule about blocks lives beside.
stand("@/lib/streams/liveParticipantsCache", { listParticipantsCached: async () => [] });
stand("@/lib/thesis/shape", { thesesForPosts: async () => new Map() });

/* ───────────── its rows ───────────── */
const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
let made = 0;
const base58 = () => {
  made += 1;
  return Array.from({ length: 43 }, (_, i) => B58[(made * (i + 7) * 31 + i * i) % 58]).join("") + B58[made % 58];
};
const hex = () => `0x${(++made).toString(16).padStart(40, "a")}`;
const NOW = Date.now();
const MIN = 60_000;
const DAY = 86_400_000;
const ago = (minutes: number) => new Date(NOW - minutes * MIN);

interface Who {
  id: string;
  sol: string;
  evm: string;
}
function person(id: string, more: Row = {}): Who {
  const who = { id, sol: base58(), evm: hex() };
  db.user.push({ id, username: id, displayName: `${id} by name`, avatarUrl: null, isPrivate: false, embeddedWalletAddress: null, walletAddress: null, updatedAt: ago(made), ...more });
  // Spelled as the chain writes it: its owner's rows may have it in any case.
  db.wallet.push({ userId: id, address: who.sol, chainType: "SOLANA" }, { userId: id, address: who.evm.toUpperCase().replace("0X", "0x"), chainType: "EVM" });
  return who;
}
const follows = (follower: string, ...of: string[]) => db.follow.push(...of.map((id, i) => ({ followerId: follower, followingId: id, createdAt: ago(i) })));
const blocks = (blocker: string, blocked: string) => db.block.push({ id: `${blocker}-${blocked}`, blockerId: blocker, blockedId: blocked });

const goat = base58();
const SOL = 1_000_000_000n;
/** One SOL is two hundred dollars: a token is worth 40 cents, and its newest trade paid 0.002. */
const launch = (mint: string, more: Row = {}) =>
  db.tokenLaunch.push({ mint, chain: "solana", evmChainId: null, status: "LIVE", name: "Goat", ticker: "$GOAT", imageUrl: "goat.png", lastPriceUsd: new Prisma.Decimal("0.4"), marketCapUsd: new Prisma.Decimal("400000"), ...more });
const curve = (who: Pick<Who, "sol">, side: "BUY" | "SELL", sol: number, tokens: number, minutes: number, mint = goat) => {
  const txHash = `curve-tx-${++made}`;
  db.tokenTrade.push({ mint, traderAddress: who.sol, side, solLamports: (BigInt(Math.round(sol * 1e6)) * SOL) / 1_000_000n, tokensRaw: BigInt(tokens) * 1_000_000n, txHash, eventIndex: 0, createdAt: ago(minutes) });
};
const pool = (who: Pick<Who, "sol">, solToToken: boolean, sol: number, tokens: number, minutes: number, mint = goat) =>
  db.dexSwap.push({ mint, traderAddress: who.sol, solToToken, solLamports: (BigInt(Math.round(sol * 1e6)) * SOL) / 1_000_000n, tokensRaw: BigInt(tokens) * 1_000_000n, txSig: `pool-tx-${++made}`, eventIndex: 0, createdAt: ago(minutes) });
const evmChain: { id?: number } = {};
const evm = (who: Who, side: "buy" | "sell", eth: number, tokens: number, minutes: number, token: string, more: Row = {}) =>
  db.evmTrade.push({
    chainId: evmChain.id, orphaned: false, tokenAddress: token, trader: who.evm, side, quoteAmount: new Prisma.Decimal(eth).mul("1e18"), tokenAmount: new Prisma.Decimal(tokens).mul("1e18"),
    blockNumber: BigInt(++made), blockTime: ago(minutes), createdAt: ago(minutes), txHash: `evm-tx-${made}`, logIndex: 0, ...more,
  });
const DOLLAR = { caip2: "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp", token: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", decimals: 6 };
const NVDAX = "Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh";
const order = (who: Who, side: "buy" | "sell", usd: number, token: string, decimals: number, raw: bigint, minutes: number, more: Row = {}) => {
  const dollars = BigInt(Math.round(usd * 1e6));
  const coin = { caip2: DOLLAR.caip2, token, decimals };
  const [from, to] = side === "buy" ? [DOLLAR, coin] : [coin, DOLLAR];
  db.crossChainIntent.push({
    id: `order-id-${++made}`, userId: who.id, state: "FILLED", sellCaip2: from.caip2, sellToken: from.token, sellDecimals: from.decimals, sellRaw: side === "buy" ? dollars : raw,
    buyCaip2: to.caip2, buyToken: to.token, buyDecimals: to.decimals, buyFilledRaw: side === "buy" ? raw : dollars, notionalMicroUsd: dollars, feeMicroUsd: 0n,
    sourceTxId: `source-tx-${made}`, destTxId: null, idempotencyKey: `${who.id}:tap-${made}`, createdAt: ago(minutes), ...more,
  });
};
const perp = (who: Who, oid: number, dir: string, sz: number, px: number, start: number, minutes: number, pnl = 0, more: Row = {}) =>
  db.perpsFillLedger.push({
    userId: who.id, role: "TRADER", network: "testnet", account: who.evm, coin: "BTC", oid: BigInt(oid), px: String(px), sz: String(sz), dir, filledAt: ago(minutes),
    venueRow: { startPosition: String(start), closedPnl: String(pnl), fee: "0.5", hash: `perp-tx-${++made}`, leverage: "25", marginUsed: "321", liquidationPx: "99" }, ...more,
  });
const reset = () => {
  for (const t of TABLES) db[t].length = 0;
  gone.clear();
};

async function main() {
  const { ACTIVE_EVM_CHAIN_ID } = load("@/lib/launchpad/evmNetwork") as typeof import("@/lib/launchpad/evmNetwork");
  const { readMark } = load("./actsMath") as typeof import("./actsMath");
  const acts = load("./acts") as typeof import("./acts");
  evmChain.id = ACTIVE_EVM_CHAIN_ID;
  const tradesOf = (list: readonly Act[]): FeedTrade[] => list.flatMap((a) => (a.kind === "trade" ? [a.trade] : []));
  const following = async (reader: string, before: string | null = null) => {
    const page = await acts.followingActs(reader, readMark(before) ?? null);
    return { ...page, trades: tradesOf(page.acts) };
  };
  /** For You keeps what it read for a minute: for a check that wants it read again. */
  let clock = NOW;
  Date.now = () => clock;
  const forYou = async (reader: string, before: string | null = null, again = true) => {
    if (again) clock += 61_000;
    const page = await acts.forYouActs(reader, readMark(before) ?? null);
    return { ...page, trades: tradesOf(page.acts) };
  };
  const line = (t: FeedTrade) => `${t.who.id} ${t.did} ${t.on.ticker}${t.perp ? ` ${t.perp.side}` : ""} ${t.usd === null ? "?" : Math.round(t.usd)}${t.gainUsd === null ? "" : ` made ${Math.round(t.gainUsd)}`}`;
  const lines = (page: { trades: readonly FeedTrade[] }) => page.trades.map(line);

  console.log("\nwhat is on record of one person");
  const me = person("me");
  const ann = person("ann");
  follows("me", "ann");
  launch(goat);
  const robin = hex();
  launch(robin, { chain: "robinhood", evmChainId: ACTIVE_EVM_CHAIN_ID, ticker: "ROBIN", name: "Robin", marketCapUsd: new Prisma.Decimal("50000"), lastPriceUsd: new Prisma.Decimal("3") });
  const WIF = base58();
  coins.set(WIF, { name: "dogwifhat", symbol: "WIF", imageUrl: null, priceUsd: 0.5, marketCapUsd: 500_000 });
  curve(ann, "BUY", 1, 1000, 90);
  pool(ann, false, 2, 1000, 80);
  evm(ann, "buy", 0.5, 500, 70, robin);
  order(ann, "buy", 100, NVDAX, 8, 50_000_000n, 60, { feeMicroUsd: 1_000_000n });
  order(ann, "sell", 120, NVDAX, 8, 50_000_000n, 50);
  order(ann, "buy", 50, WIF, 6, 200_000_000n, 40);
  perp(ann, 1, "Open Long", 1, 400, 0, 30);
  perp(ann, 2, "Close Long", 1, 500, 1, 20, 100);
  // The newest trade of the launch: what one of its tokens cost today.
  curve(ann, "BUY", 0.002, 1, 10);
  const all = await following("me");
  const want = ["ann bought GOAT 0", "ann closed BTC long 500 made 100", "ann opened BTC long 400", "ann bought WIF 50", "ann sold NVDAX 120 made 19", "ann bought NVDAX 101", "ann bought ROBIN 1500", "ann sold GOAT 400 made 200", "ann bought GOAT 200"];
  check("every kind of trade, newest first, in the dollars it was and what it made at the end", same(lines(all), want) && all.next === null, lines(all));
  const [wifRow, nvdaRow, goatRow] = [all.trades[3], all.trades[5], all.trades[8]];
  check("a launch by name, with its picture, network and chart, and the market cap of that moment", same(goatRow.on, { assetClass: "MEME", name: "Goat", ticker: "GOAT", imageUrl: "goat.png", chain: "solana", marketMint: goat }) && Math.round(goatRow.capUsd ?? 0) === 200_000, goatRow);
  check("a stock by the share, and a coin from outside at its market cap", Math.round((nvdaRow.priceUsd ?? 0) * 100) === 2525 && nvdaRow.capUsd === null && nvdaRow.on.assetClass === "STOCK" && Math.round(wifRow.capUsd ?? 0) === 250_000 && wifRow.on.marketMint === `solana:${WIF}`, [nvdaRow, wifRow]);
  check("who it was: name and badges, nothing of what they have, and no place without the board", same(all.trades[0].who, { id: "ann", username: "ann", displayName: "ann by name", avatarUrl: null, badges: [{ kind: "GREEN_MATRIX", orgSlug: "green-matrix", orgName: "Matrix", badgeUrl: null }], place: null, worthUsd: null }), all.trades[0].who);
  check("one statement after another", mostAtOnce === 1, mostAtOnce);
  check("not many of them for a page", asked.length <= 25, asked);
  board = Array.from({ length: 101 }, (_, i) => ({ id: i === 6 ? "ann" : `other-${i}`, points: 500 - i }));
  check("the place they have among the first hundred", (await following("me")).trades[0].who.place === 7);
  board[100].points = 0;
  check("and none while fewer than that have points", (await following("me")).trades[0].who.place === null);

  console.log("\nnothing else gets out");
  const text = JSON.stringify(all.acts);
  const secrets = [ann.sol, ann.evm, ann.evm.toUpperCase().slice(2), "order-id", "-tx-", "tap-", "321", "marginUsed", "liquidation", "leverage", "startPosition", "closedPnl", "fee", "testnet", "percent", "Pct"];
  check("no wallet, order, transaction, margin, leverage or liquidation is in the answer", secrets.every((s) => !text.includes(s)), secrets.filter((s) => text.includes(s)));
  check("a row has the same name in every reading, and no two share one", same((await following("me")).trades.map((t) => t.id), all.trades.map((t) => t.id)) && new Set(all.trades.map((t) => t.id)).size === all.trades.length);

  console.log("\nwhose, in Following");
  const own = await following("ann");
  check("the reader's own are there, perps too", own.trades.length === want.length && own.trades.some((t) => t.perp));
  check("whoever follows nobody and did nothing has none", same(await following("nobody"), { acts: [], next: null, trades: [] }));
  const ben = person("ben");
  const pam = person("pam", { isPrivate: true });
  const cat = person("cat", { isPrivate: true });
  curve(ben, "BUY", 5, 1000, 15);
  curve(pam, "BUY", 5, 1000, 14);
  curve(cat, "BUY", 5, 1000, 13);
  perp(pam, 11, "Open Short", 1, 500, 0, 12);
  perp(cat, 12, "Open Short", 1, 500, 0, 11);
  perp(ben, 13, "Open Short", 1, 500, 0, 9);
  follows("me", "pam");
  const whoIn = (page: { trades: readonly FeedTrade[] }) => [...new Set(page.trades.map((t) => t.who.id))].sort().join();
  check("nobody who is not followed, and a private account that is", whoIn(await following("me")) === "ann,pam", whoIn(await following("me")));
  unsure = true;
  const doubt = await following("me");
  check("where it cannot be told whether a private account is followed, its perps are not there", !doubt.trades.some((t) => t.perp && t.who.id === "pam") && doubt.trades.some((t) => t.who.id === "pam"), lines(doubt));
  unsure = false;
  blocks("me", "ann");
  check("whom the reader blocked is gone", whoIn(await following("me")) === "pam");
  db.block.length = 0;
  blocks("pam", "me");
  check("so is whoever blocked the reader", whoIn(await following("me")) === "ann");
  db.block.length = 0;

  console.log("\nwhose, in For You");
  const strangers = await forYou("me");
  check("the larger trades of anybody else, and nobody's perps", same(lines(strangers), ["ben bought GOAT 1000"]), lines(strangers));
  check("the people the reader follows are on the other tab, and a private account is on neither", !/ann|pam|cat/.test(whoIn(strangers)));
  const asBen = await forYou("ben");
  // Ann's: 1500 on ROBIN and 400 of GOAT. One person once in a stretch, and the newest stands.
  check("one person once in a stretch", same(lines(asBen), ["ann bought ROBIN 1500"]), lines(asBen));
  check("a smaller trade is not brought up before a stranger", !lines(asBen).some((l) => l.includes("WIF")));
  blocks("ann", "ben");
  check("nobody on either side of a block", whoIn(await forYou("ben")) === "" && whoIn(await forYou("ann")) === "");
  db.block.length = 0;
  asked = [];
  await forYou("ben", null, false);
  await forYou("me", null, false);
  check("what is the same for everybody is read once a minute", !asked.includes("tokenTrade") && !asked.includes("crossChainIntent") && asked.length <= 6, asked);
  check("the perps are not even looked at", !asked.includes("perpsFillLedger"));
  asked = [];
  await forYou("ben");
  check("and after it again, without them", asked.includes("tokenTrade") && !asked.includes("perpsFillLedger"), asked);
  db.user.find((u) => u.id === "ann")!.isPrivate = true;
  check("whoever makes their account private in that minute is gone at once", whoIn(await forYou("ben", null, false)) === "");
  db.user.find((u) => u.id === "ann")!.isPrivate = false;

  console.log("\nwhose wallets");
  const whale = { sol: base58() };
  curve(whale, "BUY", 900, 1000, 25);
  db.user.find((u) => u.id === "ben")!.walletAddress = whale.sol;
  check("an address somebody typed in is not theirs", !lines(await forYou("me")).some((l) => l.includes("180000")) && (await forYou("me")).trades.length === 1);
  check("nor is a wallet nobody has", !JSON.stringify(await following("ben")).includes("180000"));
  const embedded = base58();
  db.user.find((u) => u.id === "ben")!.embeddedWalletAddress = embedded;
  curve({ sol: embedded }, "BUY", 20, 1000, 24);
  check("the one Sigma gave them is", lines(await following("ben")).includes("ben bought GOAT 4000"), lines(await following("ben")));

  console.log("\nwhat is not listed");
  reset();
  person("me");
  const dee = person("dee");
  follows("me", "dee");
  launch(goat);
  const hidden = base58();
  launch(hidden, { status: "DELISTED" });
  const elsewhere = hex();
  launch(elsewhere, { chain: "robinhood", evmChainId: 1 });
  curve(dee, "BUY", 1, 500, 30, hidden);
  evm(dee, "buy", 1, 500, 29, elsewhere);
  evm(dee, "buy", 1, 500, 28, elsewhere, { chainId: 1 });
  check("a launch that is not shown, or is on another network", (await following("me")).trades.length === 0, lines(await following("me")));
  launch(robin, { chain: "robinhood", evmChainId: ACTIVE_EVM_CHAIN_ID, ticker: "ROBIN" });
  evm(dee, "buy", 1, 500, 27, robin, { orphaned: true });
  evm(dee, "buy", 1, 500, 27, robin, { chainId: 1 });
  order(dee, "buy", 500, NVDAX, 8, 50_000_000n, 26, { state: "NEEDS_REVIEW" });
  order(dee, "buy", 500, NVDAX, 8, 50_000_000n, 25, { buyFilledRaw: null });
  order(dee, "buy", 60, "So11111111111111111111111111111111111111112", 9, 400_000_000n, 24, { idempotencyKey: "dee:convert:tap" });
  perp(dee, 9, "Open Long", 1, 500, 0, 3, 0, { role: "REFERRER" });
  perp(dee, 10, "Open Long", 1, 500, 0, 3, 0, { network: "mainnet" });
  check("a trade that was undone, an order that is not over, the step before a trade, a fill that only paid a reward, and one of another network", (await following("me")).trades.length === 0, lines(await following("me")));
  curve(dee, "BUY", 1, 500, 200 * 24 * 60);
  check("what is older than the days it looks back", (await following("me")).trades.length === 0);
  const nameless = base58();
  order(dee, "buy", 500, nameless, 6, 1_000_000n, 2);
  check("a coin nobody can name just now waits", (await following("me")).trades.length === 0);
  coins.set(nameless, null);
  check("one the market does not know goes by its address", (await following("me")).trades[0]?.on.ticker.startsWith(nameless.slice(0, 4)) === true, (await following("me")).trades[0]?.on);
  curve(dee, "BUY", 1, 500, 1);
  db.tokenLaunch.find((l) => l.mint === goat)!.lastPriceUsd = null;
  db.tokenLaunch.find((l) => l.mint === goat)!.marketCapUsd = null;
  const unpriced = (await following("me")).trades[0];
  check("a launch without a price has no figures", unpriced.on.ticker === "GOAT" && unpriced.usd === null && unpriced.capUsd === null && unpriced.priceUsd === null, unpriced);
  check("and is never a large one", !lines(await forYou("me")).some((l) => l.includes("GOAT")));
  gone.add("evmTrade").add("perpsFillLedger");
  check("a database without one of the tables still has the others", (await following("me")).trades.length === 2);
  gone.add("dexSwap");
  check("one that cannot be read is no empty answer", await following("me").then(() => false, () => true) && (await forYou("me").then(() => false, () => true)));
  gone.clear();
  check("and it is asked again after that", (await forYou("somebody", null, false)).trades.length === 1);

  console.log("\na perps order, page by page");
  reset();
  person("me");
  const flo = person("flo");
  follows("me", "flo");
  launch(goat);
  // Forty trades, and an order that was filled in pieces from before the thirtieth of them on.
  for (let i = 0; i < 40; i++) curve(flo, "BUY", 1, 500, 100 + i * 10);
  for (let i = 0; i < 4; i++) perp(flo, 77, "Open Long", 1, 100 + i, 3 - i, 105 + i * 100);
  perp(flo, 78, "Long > Short", 6, 110, 4, 371, 30);
  const first = await following("me");
  const second = await following("me", first.next);
  const both = [...first.trades, ...second.trades];
  const filled = both.filter((t) => t.perp && t.did !== "closed" && t.perp.side === "long");
  check("one that went on over two pages is one row, whole, on the first", filled.length === 1 && filled[0].usd === 406 && first.trades.some((t) => t.id === filled[0].id), filled);
  check("a page is never more than thirty rows, and the next goes on inside a turned position", first.trades.length === 30 && first.trades[29].did === "opened" && first.trades[29].perp?.side === "short" && second.trades[0].did === "closed" && second.trades[0].at === first.trades[29].at, [first.trades.length, lines(first).slice(-2), lines(second).slice(0, 2)]);
  check("nothing twice and nothing missed", both.length === 43 && new Set(both.map((t) => t.id)).size === 43 && second.next === null, [both.length, second.next]);

  console.log("\nmuch of it");
  reset();
  person("me");
  const crowd = Array.from({ length: 12 }, (_, i) => person(`p${i}`));
  follows("me", ...crowd.slice(0, 6).map((p) => p.id));
  launch(goat);
  launch(robin, { chain: "robinhood", evmChainId: ACTIVE_EVM_CHAIN_ID, ticker: "ROBIN" });
  let seed = 11;
  const random = () => ((seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647);
  for (let i = 0; i < 900; i++) {
    const who = crowd[Math.floor(random() * crowd.length)];
    // Many of them in the same minute.
    const minutes = 1 + Math.floor(random() * 250) * 7;
    const kind = Math.floor(random() * 5);
    const size = 0.1 + random() * 9;
    if (kind === 0) curve(who, random() < 0.6 ? "BUY" : "SELL", size, 1000, minutes);
    else if (kind === 1) pool(who, random() < 0.6, size, 1000, minutes);
    else if (kind === 2) evm(who, random() < 0.6 ? "buy" : "sell", size / 10, 1000, minutes, robin);
    else if (kind === 3) order(who, "buy", size * 100, NVDAX, 8, 50_000_000n, minutes);
    else perp(who, 1_000 + i, "Open Long", 1, 100, 0, minutes);
  }
  const through = async (read: (before: string | null) => Promise<{ trades: FeedTrade[]; next: string | null }>) => {
    const rows: FeedTrade[] = [];
    let longest = 0;
    let pages = 0;
    for (let before: string | null = null; pages === 0 || (before !== null && pages < 200); pages++) {
      const page = await read(before);
      rows.push(...page.trades);
      longest = Math.max(longest, page.trades.length);
      before = page.next;
    }
    return { rows, longest, pages };
  };
  const ids = new Set(crowd.slice(0, 6).map((p) => p.id));
  const wallets = new Set(crowd.slice(0, 6).flatMap((p) => [p.sol, p.evm]));
  const expected = [...db.tokenTrade, ...db.dexSwap, ...db.evmTrade].filter((r) => wallets.has(String(r.traderAddress ?? r.trader))).length + [...db.crossChainIntent, ...db.perpsFillLedger].filter((r) => ids.has(String(r.userId))).length;
  mostAtOnce = 0;
  const read = await through((before) => following("me", before));
  check(`all ${expected} trades of six people, page after page: nothing twice, nothing missed`, read.rows.length === expected && new Set(read.rows.map((t) => t.id)).size === expected, [read.rows.length, expected, read.pages]);
  check("newest first all the way, thirty at a time", read.rows.every((t, i) => i === 0 || t.at <= read.rows[i - 1].at) && read.longest === 30, read.longest);
  check("of nobody else", read.rows.every((t) => ids.has(t.who.id)));
  check("still one statement after another", mostAtOnce === 1, mostAtOnce);
  const large = await through((before) => forYou("me", before, before === null));
  const gaps = large.rows.map((t, i) => large.rows.findIndex((x, j) => j > i && x.who.id === t.who.id) - i).filter((d) => d > 0);
  check("For You: large ones of the other six, none of them twice in ten rows", large.rows.length >= 6 && large.rows.every((t) => !ids.has(t.who.id) && (t.usd ?? 0) >= 400 && !t.perp) && gaps.every((d) => d >= 10), [large.rows.length, gaps]);
  const mine = db.tokenTrade.find((r) => r.traderAddress === crowd[7].sol)!;
  mine.solLamports = 90n * SOL;
  const before = large.rows[2];
  const after = await forYou("me", `${before.at}:${before.id}`, false);
  check("the page after a place begins under it", after.trades.every((t) => t.at < before.at || (t.at === before.at && t.id < before.id)) && !after.trades.some((t) => t.id === before.id));

  console.log("\nthe address it is asked at");
  const { GET } = load("@/app/api/feed/acts/route") as typeof import("@/app/api/feed/acts/route");
  const warn = console.warn;
  console.warn = () => {};
  const asks = async (query: string, as: { id: string } | null = { id: "me" }) => {
    signedIn = as;
    const res = await GET(new Request(`http://localhost/api/feed/acts${query}`));
    return { status: res.status, kept: res.headers.get("cache-control"), body: (await res.json()) as { acts?: unknown[]; next?: string | null; error?: string } };
  };
  const given = await asks("?tab=following");
  const further = await asks(`?tab=following&before=${encodeURIComponent(given.body.next ?? "")}`);
  check("a page for whoever is signed in, and nobody else may keep it", given.status === 200 && given.body.acts?.length === 30 && given.kept === "private, no-store", [given.status, given.kept]);
  check("the next one goes on behind it", further.status === 200 && further.body.acts?.length === 30 && !JSON.stringify(given.body.acts).includes((further.body.acts[0] as { trade: FeedTrade }).trade.id));
  check("nothing without a sign-in", same(await asks("?tab=foryou", null).then((r) => [r.status, r.body]), [401, { error: "UNAUTHORIZED" }]));
  check("another tab or another place is refused", (await asks("?tab=live")).status === 400 && (await asks("")).status === 400 && (await asks("?tab=following&before=1;x")).status === 400);
  gone.add("dexSwap");
  check("where the records cannot be read, that is all it says", same(await asks("?tab=following").then((r) => [r.status, r.body]), [503, { error: "UNAVAILABLE" }]));
  gone.clear();
  tooMany = true;
  check("nor is it there for somebody who asks too often", (await asks("?tab=following")).status === 429);
  console.warn = warn;

  console.log(`\n${good} ok, ${bad} failed`);
  process.exit(bad > 0 ? 1 : 0);
}

main().catch((err) => {
  console.error("  FAIL it broke:", err);
  process.exit(1);
});

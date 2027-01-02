// What the checks of Max stand on. The app never imports it.
//
// The real routes, records and trade engine on a pretend Jupiter, market and Solana
// (execution/solana/stage.ts) and a pretend database (ledger/imitation.ts). The makers of
// the models and the ear are pretended here. The model's wallet is the stage's trader;
// the person's own is another one, and nothing may ever leave that.
//
// Loading it replaces `fetch`, and makes the app's own waiting short.

import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { Keypair, type PublicKey, VersionedTransaction } from "@solana/web3.js";
import { ImitationDb } from "@/lib/ledger/imitation";
import { amountOf, walletAccount, type Account, type World } from "@/lib/execution/solana/imitation";
import { accountOf, asked, chain, COIN, fresh, having, held, OWNER, raise, SIGNER, STRANGER, tokenLaunch, USDC } from "@/lib/execution/solana/stage";
import { freshTrigger, KEY, secrets } from "@/lib/execution/solana/triggerDesk";
import type { ActionAnswer, ActionCard, Activity, Job, JobDone, MaxState, ModelCard, TurnAnswer } from "./types";

/* ───────────── counting ───────────── */

let passed = 0;
const failed: string[] = [];
export const text = (v: unknown) => JSON.stringify(v, (_, x) => (typeof x === "bigint" ? String(x) : x));
export const out = console.log.bind(console);
export const say = (ok: boolean, what: string, got?: unknown) => {
  if (ok) passed++;
  else failed.push(what);
  out(`${ok ? "  ok  " : "  FAIL"} ${what}${ok ? "" : `: ${text(got)}`}`);
};

/** What the app waits out passes quickly here. What bounds a question to somebody stays. */
const QUICK = new Map([[400, 8], [1_000, 15], [2_000, 15], [3_000, 500], [5_000, 700], [30_000, 1_000]]);
const timeout = globalThis.setTimeout;
globalThis.setTimeout = ((f: () => void, ms?: number, ...rest: unknown[]) => timeout(f, QUICK.get(ms ?? 0) ?? ms, ...rest)) as typeof setTimeout;
export const pause = (ms: number) => new Promise<void>((done) => timeout(done, ms));
const limit = AbortSignal.timeout.bind(AbortSignal);
AbortSignal.timeout = (ms) => limit(ms === 30_000 ? 1_000 : ms === 10_000 ? 3_000 : ms);

/* ───────────── the server ───────────── */

export const ME = "somebody";
/** Their own wallet, which nobody here may ever spend from. */
export const THEIRS = Keypair.generate();
export const MAIN = THEIRS.publicKey;

export type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const usual = () => ({
  signedIn: { id: ME, isAdmin: true, email: "somebody@x.test" } as { id: string; isAdmin: boolean; email: string } | null,
  tables: true as boolean | Error,
  /** What Privy's record says of them. */
  wallets: null as { own: object[]; more: object[] } | null,
  house: "Volume is up everywhere today." as string | Error,
  keys: [] as Row[],
  posts: [] as Row[],
  /** What the boards have: coins, what was launched here, collections (onBoard, launched, drop). */
  board: [] as Row[],
  launched: [] as Row[],
  drops: [] as Row[],
  /** Perps as their exchange lists them: "BTC", and "xyz:NVDA" of somebody else's list on it. */
  perps: [] as { coin: string; px: number; was?: number; traded?: number; open?: number; most?: number }[],
  /** The market's own figures can be had. */
  feed: true,
});
export const app = usual();

export const load = createRequire(__filename);
const stoodIn = new Set<string>();
const stand = (id: string, exports: unknown) => {
  const at = load.resolve(id);
  stoodIn.add(at);
  load.cache[at] = { id: at, filename: at, loaded: true, exports } as unknown as NodeJS.Module;
};
stand("server-only", {});
stand("next/server", { NextResponse: load("next/dist/server/web/spec-extension/response").NextResponse, after: () => {} });
stand("@/lib/auth", { getCurrentUser: async () => app.signedIn, requireUser: async () => app.signedIn ?? Promise.reject(new Error("nobody is signed in")) });
stand("@/lib/pgProbe", {
  pgTableExistsStrict: async () => {
    if (typeof app.tables !== "boolean") throw app.tables;
    return app.tables;
  },
});
stand("@/lib/demoModeServer", { getDemoMode: async () => false });
stand("@/lib/privy/server", { walletsForIdentityToken: async (token: string) => (token === "a good token" ? app.wallets : null) });
/** As the real one counts, and anew for each story. */
export const counted = new Map<string, number>();
stand("@/lib/rateLimit", {
  rateLimit: async (key: string, { max }: { max: number }) => {
    const n = (counted.get(key) ?? 0) + 1;
    counted.set(key, n);
    return { ok: n <= max, retryAfterMs: 1_000 };
  },
  rateLimited: () => Response.json({ error: "RATE_LIMITED" }, { status: 429 }),
  SOCIAL_LIMITS: { postCreate: { max: 30, windowMs: 1 } },
});
stand("@/lib/max/llm", {
  askMax: async () => {
    if (typeof app.house !== "string") throw app.house;
    return { reply: app.house };
  },
});
stand("@/lib/max/router", { routeReply: async () => "I know **one** thing or two." });
stand("@/lib/max/lore", { getActiveLore: async () => [] });

export const db = new ImitationDb();
/* Rows of the boards, as the database has them. */
export const onBoard = (o: Row = {}): Row => ({ chain: "solana", tokenAddress: COIN.toBase58(), pairAddress: null, symbol: "IT", name: "It", imageUrl: null, coingeckoId: null, priceUsd: 0.0025, marketCapUsd: 2.5e6, volume24hUsd: 1e6, liquidityUsd: 5e5, change24hPct: 10, ...o });
export const launched = (o: Row = {}): Row => ({ mint: Keypair.generate().publicKey.toBase58(), chain: "solana", ticker: "OURS", name: "Ours", imageUrl: null, status: "LIVE", lastPriceUsd: 0.004, marketCapUsd: 4e6, volume24hUsd: 9e4, change24hPct: 3, ...o });
export const drop = (o: Row = {}): Row => ({ slug: "cats", name: "Cats", symbol: "CATS", avatarUrl: null, mintPriceMicroUsd: 24_000_000n, supply: 3_333, minted: 2_890, mintStartsAt: null, mintEndsAt: null, onChain: true, createdAt: new Date(0), ...o });
/** Which of them a question is about: the addresses in it, and what comes first. A name is not
 *  looked at, as the app looks at it again. */
function picked(rows: Row[], key: string, { where = {}, orderBy, take }: Row): Row[] {
  const asks = [where, ...(where.AND ?? [])];
  const by = asks.map((w) => w[key]).find((w) => w !== undefined);
  const chainOf = asks.map((w) => w.chain).find((w) => typeof w === "string");
  const names = by === undefined ? null : typeof by === "string" ? [by] : (by.in ?? [by.equals]);
  const [first, way] = Object.entries(orderBy ?? {})[0] ?? [];
  const n = (r: Row) => Number(r[first ?? ""] ?? -Infinity);
  return rows
    .filter((r) => (!names || names.some((a: string) => (by.mode ? a.toLowerCase() === String(r[key]).toLowerCase() : a === r[key]))) && (!chainOf || r.chain === chainOf))
    .sort((a, b) => (first && way ? n(b) - n(a) : 0))
    .slice(0, take);
}
const empty = { findMany: async () => [], findFirst: async () => null, count: async () => 0 };
const client = Object.assign(db.client(), {
  tokenLaunch: { ...empty, ...tokenLaunch, findMany: async (q: Row) => picked(app.launched, "mint", q) },
  collection: { ...empty, findMany: async (q: Row) => picked(app.drops, "slug", q) },
  watcherLease: empty,
  user: { findFirst: async () => null, findUnique: async () => ({ id: ME, embeddedWalletAddress: null, walletAddress: null, createdAt: new Date(0), referredByCode: null, asReferred: null }) },
  marketToken: { ...empty, findMany: async (q: Row) => picked(app.board, "tokenAddress", q) },
  aiProviderKey: {
    findMany: async () => app.keys.filter((k) => !k.revokedAt),
    findUnique: async ({ where }: Row) => app.keys.find((k) => k.provider === where.userId_provider.provider) ?? null,
    upsert: async ({ create }: Row) => void app.keys.push({ revokedAt: null, ...create }),
  },
  post: {
    create: async ({ data }: Row) => {
      const row = { id: `post${app.posts.length + 1}`, createdAt: new Date(), ...data };
      app.posts.push(row);
      return row;
    },
    findFirst: async ({ where }: Row) => app.posts.find((p) => p.authorId === where.authorId && (where.id ? p.id === where.id : p.body === where.body && p.createdAt >= where.createdAt.gte)) ?? null,
  },
});
/** Each server has a connection of its own, which dies with it: what it still had under way
 *  then gets nothing more out of the database. */
let life = 0;
function connect() {
  const mine = ++life;
  const held = (of: object): object =>
    new Proxy(of, {
      get(from, name) {
        const v: unknown = Reflect.get(from, name);
        if (typeof v === "function") return (...args: unknown[]) => (mine === life ? v.apply(from, args) : Promise.reject(new Error("this server is gone")));
        return v && typeof v === "object" ? held(v) : v;
      },
    });
  (globalThis as { prisma?: unknown }).prisma = held(client);
}
connect();
type Table = { create: (q: { data: object }) => Promise<Row>; updateMany: (q: { where: object; data: object }) => Promise<unknown> };
export const make = client as unknown as Record<"wallet" | "agentWallet" | "agentAction" | "post", Table>;

const APP = /\/src\/(app|lib|features)\//;
const STAGE = /(\.check|\/stage|\/imitation|\/triggerDesk)\.ts$/;
/** The server starts anew: what it kept in memory is gone. */
export function restart() {
  connect();
  for (const at of Object.keys(load.cache)) {
    if (APP.test(at) && !STAGE.test(at) && !stoodIn.has(at)) delete load.cache[at];
  }
}

/* ───────────── the makers, and the ear ───────────── */

export type Reply = { status: number; body: object } | "nothing";
type Call = [name: string, input: unknown];
/** What a model says next: words, calls, or whatever its maker answers. */
export type Next = string | Call[] | Reply;
export const maker = { says: [] as Next[], sent: [] as Row[], keys: [] as (string | null)[] };
let made = 0;
const NOTHING: Next = "Sure.";
/** Claude's own way of answering. */
export const claudes = (n: Next, more: object = {}): Reply => {
  if (n === "nothing" || (typeof n === "object" && "status" in n)) return n as Reply;
  const content = typeof n === "string" ? [{ type: "text", text: n }] : (n as Call[]).map(([name, input]) => ({ type: "tool_use", id: `toolu_${++made}`, name, input }));
  return { status: 200, body: { id: "msg", type: "message", role: "assistant", model: "claude-opus-5-6", content, stop_reason: typeof n === "string" ? "end_turn" : "tool_use", stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 }, ...more } };
};
/** Grok's. */
const groks = (n: Next): Reply => {
  if (n === "nothing" || (typeof n === "object" && "status" in n)) return n as Reply;
  const output =
    typeof n === "string"
      ? [{ type: "reasoning", encrypted_content: "x" }, { type: "message", role: "assistant", content: [{ type: "output_text", text: n }] }]
      : [{ type: "reasoning", encrypted_content: "x" }, ...(n as Call[]).map(([name, input]) => ({ type: "function_call", call_id: `call_${++made}`, name, arguments: JSON.stringify(input) }))];
  return { status: 200, body: { status: "completed", output } };
};
export const ear: { says: Reply; asked: number } = { says: "nothing", asked: 0 };
export const heard = (words: string, p = 0.98): Reply => ({ status: 200, body: { text: words, words: words.split(" ").map((w) => ({ type: "word", text: w, logprob: Math.log(p) })) } });

/** The list of perps, as its exchange gives it: one reading for each of its two lists. */
function perpsSaid(asks: { type: string; dex?: string }): object | null {
  if (asks.type === "perpDexs") return [null, { name: "xyz" }];
  if (asks.type === "perpCategories") return [["xyz:NVDA", "stocks"]];
  if (asks.type !== "metaAndAssetCtxs") return null;
  const mine = app.perps.filter((p) => p.coin.includes(":") === !!asks.dex);
  return [
    { universe: mine.map((p) => ({ name: p.coin, szDecimals: 4, maxLeverage: p.most ?? 20 })) },
    mine.map((p) => ({ markPx: String(p.px), prevDayPx: String(p.was ?? p.px), dayNtlVlm: String(p.traded ?? 0), openInterest: String(p.open ?? 0) })),
  ];
}
/** The feed knows what is on the boards, and what was traded of it. */
function withBoard(url: URL, pairs: Row[]): Row[] {
  const [chainId, ids] = url.pathname.split("/").slice(-2);
  const asks = ids.toLowerCase().split(",");
  for (const r of app.board.filter((b) => b.chain === chainId && asks.includes(b.tokenAddress.toLowerCase()))) {
    const more = { volume: { h24: r.volume24hUsd }, priceChange: { h24: r.change24hPct } };
    const has = pairs.find((p) => p.baseToken.address === r.tokenAddress);
    if (has) Object.assign(has, more);
    else pairs.push({ chainId, dexId: "a-dex", url: "https://dexscreener.com/x", pairAddress: `a pair of ${r.tokenAddress}`, baseToken: { address: r.tokenAddress, symbol: r.symbol, name: r.name }, quoteToken: { address: "x", symbol: "USDC", name: "USDC" }, priceUsd: String(r.priceUsd), marketCap: r.marketCapUsd, liquidity: { usd: r.liquidityUsd }, ...more });
  }
  return pairs;
}
const wire = globalThis.fetch;
globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  const answer = (r: Reply) => {
    if (r === "nothing") throw new TypeError("fetch failed");
    return new Response(JSON.stringify(r.body), { status: r.status, headers: { "content-type": "application/json" } });
  };
  const head = new Headers(init?.headers);
  if (url.host === "api.anthropic.com" || url.host === "api.x.ai") {
    maker.sent.push(JSON.parse(String(init?.body)));
    maker.keys.push(head.get("x-api-key") ?? head.get("authorization"));
    const next = maker.says.shift() ?? NOTHING;
    return answer(url.host === "api.x.ai" ? groks(next) : claudes(next));
  }
  if (url.host === "api.dexscreener.com" && !app.feed) return answer("nothing");
  if (url.host === "api.dexscreener.com" && app.board.length) return answer({ status: 200, body: withBoard(url, (await (await wire(input as string, init)).json()) as Row[]) });
  const perps = url.host === "api.hyperliquid.xyz" && perpsSaid(JSON.parse(String(init?.body)));
  if (perps) return app.perps.length ? answer({ status: 200, body: perps }) : answer("nothing");
  if (url.host === "api.coingecko.com" && url.pathname.endsWith("/coins/markets"))
    return answer({ status: 200, body: url.searchParams.get("page") === "1" ? [{ symbol: "btc", name: "Bitcoin", market_cap: 1.2e12, current_price: 60_000, image: "https://x.test/btc.png" }] : [] });
  if (url.host === "api.elevenlabs.io") {
    ear.asked++;
    return answer(ear.says);
  }
  return wire(input as string, init);
}) as typeof fetch;

/* ───────────── the routes ───────────── */

export interface Got<T> {
  status: number;
  body: T & { error?: string; message?: string };
}
/** The server died in the middle of it (ImitationDb.stopBefore), and no answer ever comes. */
const stopped = () => db.statements >= db.stopBefore;
async function death(): Promise<null> {
  while (!stopped()) await pause(3);
  return null;
}

export const SITE = { origin: "https://x.test", "sec-fetch-site": "same-origin" };
export async function call<T>(at: string, method: string, o: { body?: object | FormData; params?: object; search?: string; headers?: Record<string, string> } = {}): Promise<Got<T>> {
  const form = o.body instanceof FormData;
  const req = new Request(`https://x.test/api/max/${at}${o.search ?? ""}`, {
    method,
    headers: { ...(method === "GET" ? {} : SITE), ...(o.body && !form ? { "content-type": "application/json" } : {}), ...o.headers },
    ...(o.body ? { body: form ? (o.body as FormData) : JSON.stringify(o.body) } : {}),
  });
  const res: Response | null = await Promise.race([load(`@/app/api/max/${at}/route`)[method](req, { params: Promise.resolve(o.params ?? {}) }), death()]);
  if (!res || stopped()) return { status: 0, body: {} as Got<T>["body"] };
  const got = { status: res.status, body: await res.json() };
  everything.push(got.body);
  const { action } = got.body as Row;
  if (action?.state === "waiting") phone.waiting = action.id;
  else if (action?.id === phone.waiting) phone.waiting = null;
  for (const s of sentences(got.body)) if (PLUMBING.test(s.replaceAll("Solana", "").replace(/\bSOL\b/g, "")) && !leaks.includes(s)) leaks.push(s);
  return got;
}
/** A session at the desk is worth a wallet's orders: nobody is ever told one, and none is written down
 *  the way it is. */
export const givenAway = () => secrets.filter((x) => JSON.stringify(everything).includes(x) || text(db.rows("agentWallet")).includes(x) || text(db.rows("agentAction")).includes(x));
/** All that any route has answered. */
const everything: unknown[] = [];
/** Every sentence of ours in an answer. What a coin is traded with is a figure like any other. */
const sentences = (body: Row): string[] => {
  const shown: Row[] = [body.show?.of ?? []].flat();
  if (body.news) return body.news.flatMap(sentences);
  return [body.reply, body.message, body.action?.title, body.action?.outcome, ...[...(body.action?.lines ?? []), ...shown.flatMap((s) => s.facts ?? [])].flatMap((l: Row) => [l.name === "Liquidity" ? "" : l.name, l.value])].filter((s) => typeof s === "string");
};
/** What nobody is ever told of: how it gets there. */
const PLUMBING = /\brout|bridg|\bbase\b|jupiter|\brelay|\bsign(?!-?ed in\b|-in\b| in\b)|liquidity|network|blockhash|\bchain\b|convert|\bfuel|\bgas\b|\bfee\b|undefined|\bnull\b|NaN|\d{12}/i;
export const leaks: string[] = [];

/** The screen in their hand: the order that was read back on it last, and waits. */
export const phone = { waiting: null as string | null };
const about = (o: { model?: string | null; waiting?: string | null; said?: object[]; looking?: object } = {}) => ({ model: "claude", waiting: phone.waiting, said: [], looking: {}, ...o });
/** They say something, and Max answers. */
export async function talk(words: string, o: Parameters<typeof about>[0] & { audio?: true; headers?: Record<string, string> } = {}): Promise<Got<TurnAnswer>> {
  const { audio, headers, ...rest } = o;
  const form = new FormData();
  if (audio) form.set("audio", new Blob([new Uint8Array(4_000)], { type: "audio/mp4" }), "held.mp4");
  else form.set("text", words);
  form.set("about", JSON.stringify(about(rest)));
  const got = await call<TurnAnswer>("turn", "POST", { body: form, headers });
  // As the drawer keeps it (components/max/phone/turn talkedOn): after anything else was said, what
  // waits is not the last thing they heard any more. What could not be made out changes nothing.
  const missed = got.status === 200 && audio && !got.body.heard;
  if (!missed && got.body.action?.id !== phone.waiting) phone.waiting = null;
  return got;
}
/** They ask, and the model calls for it. */
export const ask = (name: string, input: unknown, o: Parameters<typeof talk>[1] = {}) => {
  maker.says = [[[name, input]]];
  return talk("do that thing for me please", o);
};
export const buys = (usd = 20, coin = COIN) => ask("propose_buy", { address: coin.toBase58(), usd });
export const sells = (percent: number | null, usd: number | null = null, coin = COIN) => ask("propose_sell", { address: coin.toBase58(), percent, usd });

export const hand = (id: string, what: JobDone) => call<ActionAnswer>("actions/[id]", "POST", { body: what, params: { id } });
/** Handed in, and taken. */
export async function handed(id: string, what: JobDone): Promise<ActionAnswer> {
  const got = await hand(id, what);
  if (got.status !== 200) throw new Error(`${Object.keys(what)} of ${id}: ${text(got)}`);
  return got.body;
}
export const state = async () => (await call<MaxState>("agents", "GET")).body;
export const card = async (model = "claude"): Promise<ModelCard> => (await state()).models.find((m) => m.model === model)!;
export const past = async (model = "claude") => (await call<Activity>("actions", "GET", { search: `?model=${model}` })).body.actions;

/** What the wallet makes of the bytes it is handed. */
export function sign(job: Job | null, by = SIGNER): string {
  if (job?.do !== "sign") throw new Error(`there is nothing to sign: ${text(job)}`);
  const tx = VersionedTransaction.deserialize(Buffer.from(job.transaction, "base64"));
  tx.sign([by]);
  return Buffer.from(tx.serialize()).toString("base64");
}
/** The device does what it is told until there is no more of it, as the drawer does. */
export async function device(first: Pick<ActionAnswer, "job" | "action">): Promise<ActionAnswer & { signed: number; said: string[] }> {
  let now = first as ActionAnswer;
  let signed = 0;
  const said: string[] = [];
  for (let turn = 0; turn < 40 && (now.job || now.action.state === "working"); turn++) {
    const { job } = now;
    if (job?.do === "sign") signed++;
    now = await handed(now.action.id, job?.do === "sign" ? { signed: sign(job) } : { look: true });
    if (now.reply) said.push(now.reply);
  }
  return { ...now, signed, said };
}
/** "Confirm", and everything after it. */
export async function confirm(words = "Confirm.") {
  const yes = await talk(words);
  return { yes: yes.body, end: yes.body.action ? await device(yes.body as ActionAnswer) : null };
}

/* ───────────── a story ───────────── */

export const $ = (n: number) => BigInt(Math.round(n * 1e6));
export const holds = (mint: PublicKey, owner = OWNER, w: World = chain.world) => amountOf(w.get(accountOf(mint, owner).toBase58()));
/** Who paid the network for each that landed. */
export const paidBy = () => chain.landed!.map((l) => l.tx.message.staticAccountKeys[0]);
export const lamports = (k: PublicKey) => chain.world.get(k.toBase58())?.lamports ?? 0n;
export const actions = () => db.rows("agentAction") as Row[];
export const balance = () => ({ available: db.balance({ kind: "USER_AVAILABLE" }), pending: db.balance({ kind: "USER_PENDING" }), faults: db.faults() });
/** Dollars for the model, none of the network's own coin, and their own wallet beside it. */
export const given = (usd: number, ...more: [PublicKey, Account | null][]) =>
  having([OWNER, null], [accountOf(USDC), held(USDC, $(usd))], [MAIN, walletAccount(10_000_000n)], [accountOf(USDC, MAIN), held(USDC, 0n, { owner: MAIN })], ...more);
/** And enough of it for a hundred trades. */
export const fuelled = (usd: number, ...more: [PublicKey, Account | null][]) => given(usd, [OWNER, walletAccount(40_000_000n)], ...more);
export const withCoins = (raw: bigint) => [accountOf(COIN), held(COIN, raw)] as [PublicKey, Account];
export const RULES = { positionUsd: 50, dayLossUsd: 30, can: ["tokens", "stocks"] };

/** Blocks become final shortly after they are made, and time goes on. */
let clock: ReturnType<typeof setInterval> | undefined;
/** `same`: the server has been running all along, and nothing it keeps in memory matters. `orders`: the
 *  app has a key to the desk that keeps the orders which wait. */
export async function start(w: World, o: { rules?: object | null; wallet?: false; key?: false; fee?: true; same?: boolean; orders?: true } = {}) {
  db.reset();
  fresh(w);
  freshTrigger();
  if (o.orders) process.env.JUPITER_API_KEY = KEY;
  else delete process.env.JUPITER_API_KEY;
  // A chain of its own: what an earlier story still has under way is too old for it.
  chain.height += 1_000;
  chain.blockhash = Keypair.generate().publicKey.toBase58();
  chain.given = new Set();
  chain.forgets = false;
  clearInterval(clock);
  clock = setInterval(() => {
    for (const l of chain.landed ?? []) l.final = true;
  }, 20);
  Object.assign(app, usual());
  Object.assign(maker, { says: [], sent: [], keys: [] });
  Object.assign(ear, { says: "nothing", asked: 0 });
  phone.waiting = null;
  process.env.AI_KEY_ENCRYPTION_KEY = "ab".repeat(32);
  process.env.ELEVENLABS_API_KEY = "an ear";
  if (o.fee) process.env.RAIL_FEE_TREASURY_SOLANA = STRANGER.toBase58();
  else delete process.env.RAIL_FEE_TREASURY_SOLANA;
  counted.clear();
  if (!o.same) restart();
  const { caip2For } = load("@/lib/wallets/chains") as typeof import("@/lib/wallets/chains");
  await make.wallet.create({ data: { userId: ME, caip2: caip2For("solana"), address: MAIN.toBase58(), provider: "PRIVY_EMBEDDED", isPrimary: true } });
  if (o.key !== false) {
    const store = load("@/lib/connected-apps/store") as typeof import("@/lib/connected-apps/store");
    for (const p of ["claude", "grok"] as const) await store.saveProviderKey(ME, p, `the key of ${p}`);
  }
  const rules = o.rules === undefined ? RULES : o.rules;
  if (o.wallet !== false) await make.agentWallet.create({ data: { userId: ME, model: "claude", solana: OWNER.toBase58(), can: [], ...rules } });
}
/** Their own wallet has lost nothing. */
export const untouched = () => lamports(MAIN) >= 10_000_000n && holds(USDC, MAIN) >= 0n;

/* ───────────── two at once, and a server that dies ───────────── */

/** Alive again, with nothing in memory. */
export const revive = () => {
  db.stopBefore = Infinity;
  restart();
};
/** One request is held up before its nth line to the database, while another goes as far as
 *  it can. What each came to. Null: the one has no such line, and there was no other. */
export async function heldUp<A, B>(n: number, one: () => Promise<A>, other: () => Promise<B>): Promise<[A, B] | null> {
  const it: { second: Promise<B> | null } = { second: null };
  let lines = 0;
  db.turn = async () => {
    if (it.second || ++lines !== n) return;
    let over = false;
    it.second = other();
    it.second.catch(() => {}).finally(() => (over = true));
    // Where the other one waits for what this one has, this one goes on first.
    while (!over && db.waiting === 0) await pause(1);
  };
  const first = await one();
  const both = it.second && ([first, await it.second] as [A, B]);
  db.turn = async () => {};
  return both;
}
/** At each line in turn, until there is none left. What was wrong at which. */
export async function atEach(time: (n: number) => Promise<{ more: boolean; wrong: string | null }>): Promise<{ bad: string[]; lines: number }> {
  const bad: string[] = [];
  for (let n = 1; ; n++) {
    const was = await time(n);
    if (was.wrong) bad.push(`${n}: ${was.wrong}`);
    if (!was.more) return { bad, lines: n - 1 };
  }
}

/* ───────────── a phone that does not give up ───────────── */

/** What he said to the phones, in the order they heard it. */
export const spoken: string[] = [];
/** See an action through: what was asked for is done, and whatever broke off is looked
 *  after. `meanwhile`: before each question. */
export async function through(id: string, job: Job | null = null, meanwhile: (turn: number) => void = () => {}): Promise<ActionAnswer> {
  for (let turn = 0; turn < 120; turn++) {
    meanwhile(turn);
    // Whoever was making it is gone, and a few seconds have passed.
    const [a] = db.rows("agentAction", { id }) as { built: object | null; updatedAt: Date }[];
    if (!job && !a.built) await make.agentAction.updateMany({ where: { id, state: "working", built: null }, data: { updatedAt: new Date(Date.now() - 6_000) } });
    const got = await hand(id, job?.do === "sign" ? { signed: sign(job) } : { look: true });
    if (got.status !== 200) {
      job = null;
      revive();
      continue;
    }
    ({ job } = got.body);
    if (got.body.reply) spoken.push(got.body.reply);
    if (!job && got.body.action.state !== "working") return got.body;
  }
  throw new Error(`no end to it: ${text(actions().at(-1))}`);
}
/** "Confirm", said again where nothing came of it, and seen through. */
export async function sure(meanwhile?: (turn: number) => void): Promise<ActionAnswer | null> {
  for (let turn = 0; turn < 6; turn++) {
    const got = await talk("confirm");
    if (got.status !== 200) {
      revive();
      continue;
    }
    const { action, job } = got.body;
    if (!action) return null;
    if (action.state === "waiting") continue;
    return through(action.id, job, meanwhile);
  }
  throw new Error("nobody took the yes");
}

/* ───────────── all of them ───────────── */

/** Run the stories of a file, and tell how they went. ONLY=<part of a title> runs those of
 *  them, LOUD=1 shows what the app logs. `hands`: by so many processes side by side. */
export function run(stories: Record<string, () => Promise<void>>, hands = 1) {
  const part = process.env.PART?.split("/").map(Number);
  if (hands > 1 && !part && !process.env.ONLY) {
    const all = Array.from({ length: hands }, (_, i) => {
      const child = spawn(process.execPath, [...process.execArgv, process.argv[1]], { env: { ...process.env, PART: `${i}/${hands}` } });
      const said: Buffer[] = [];
      child.stdout.on("data", (d: Buffer) => said.push(d));
      child.stderr.on("data", (d: Buffer) => said.push(d));
      return new Promise<boolean>((done) =>
        child.on("close", (code) => {
          out(Buffer.concat(said).toString().trimEnd());
          done(code === 0);
        })
      );
    });
    void Promise.all(all).then((ok) => process.exit(ok.every(Boolean) ? 0 : 1));
    return;
  }
  const over = () => {
    clearInterval(clock);
    say(leaks.length === 0, "nobody is told how it gets there", leaks);
    say(asked.strays.length === 0, "nobody was asked who should not be", asked.strays);
    out(`\n${failed.length ? "FAILED" : "ok"} — ${passed} passed, ${failed.length} failed${failed.length ? `:\n  ${failed.join("\n  ")}` : ""}`);
    process.exit(failed.length ? 1 : 0);
  };
  raise()
    .then(() => {
      if (!process.env.LOUD) for (const k of ["log", "warn", "error"] as const) console[k] = () => {}; // the app says why in the log
      return Object.entries(stories)
        .filter(([title], i) => title.includes(process.env.ONLY ?? "") && (!part || i % part[1] === part[0]))
        .reduce(async (before, [title, story]) => {
          await before;
          out(`\n${title}`);
          const began = Date.now();
          await story();
          out(`        (${((Date.now() - began) / 1000).toFixed(1)} s)`);
        }, Promise.resolve());
    })
    .then(over, (e) => {
      out(e);
      process.exit(1);
    });
}


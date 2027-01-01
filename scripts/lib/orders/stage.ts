// The stage of the proofs on local chains (scripts/prove-orders-solana.ts and
// scripts/prove-orders-robinhood.ts): Sigma's server, as many of it as a story needs,
// and the pages of the people in it.
//
// ── WHAT IS THE APP'S OWN ──
// All of it from the two services down: src/lib/orders/server/runtime.ts wires them
// here as it does there, and everything behind them reads and writes a real chain.
//
// ── WHAT STANDS IN ──
//   the database   the orders', the permissions' and the tries' stores in memory, which
//                  the checks hold the ones on the database against; and the few rows
//                  that are only read
//   Privy          their service, imitated (privy.ts), at their own address
//   the dollar     one rate, answered where the app asks for it
//   the swaps      of dollars into a chain's coin, and back: that much of it is simply
//                  there, or gone
// NOTHING LEAVES THE MACHINE, and every key is made here and is gone when it ends.

import { answerWith, nobody, onlyThisMachine, turnedAway } from "./offline";
import { standIn } from "./serverOnly";
import { join } from "node:path";
import type { MemoryOrderStore } from "../../../src/lib/orders/memoryStore";
import type { PermitPage } from "../../../src/lib/orders/permit/browser";
import type { PermitService } from "../../../src/lib/orders/permit/service";
import type { PricedAsset } from "../../../src/lib/orders/ports";
import type { OrderService } from "../../../src/lib/orders/service";
import type { OrderRecord, SpotOrderView } from "../../../src/lib/orders/types";
import { imitatePrivy, type ImitationOfPrivy, type ImitationOwner } from "./privy";

const SRC = join(__dirname, "../../../src");
const PRIVY = "https://api.privy.io";
const RATES = "https://api.coingecko.com/";
const POOLS = "https://api.dexscreener.com/tokens/v1/";

const ELSEWHERE = /^https:\/\/(base\.drpc\.org|[a-z0-9.-]*solana[a-z0-9.-]*)(\/|$)/;

export const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

/** One server of the deployment. */
export interface Server {
  orders: OrderService;
  permits: PermitService;
  /** What the app says that this is worth right now. */
  priceOf(asset: PricedAsset): Promise<number>;
}

/** Somebody with an account, and the two wallets that Privy keep for it. */
export interface Person extends ImitationOwner {
  id: string;
}

/** What befalls a call to the chain's own node. */
export type NodeFate = "drop" | "lose" | null;

export interface Stage {
  privy: ImitationOfPrivy;
  trading: { signerId: string; key: string };
  store: MemoryOrderStore;
  /** A launch, as the app's own table has it. */
  launched(row: { mint: string; chain: "solana" | "robinhood"; evmChainId: number | null; ticker: string; status: "LIVE" | "GRADUATED" }): void;
  /** Another server of the same deployment: its own copy of every file of the app's,
   *  on the same database. */
  server(): Promise<Server>;
  signUp(): Person;
  /** Their page, talking to this server. */
  page(who: Person, at: Server): Promise<PermitPage>;
  /** What the chains' coins are worth by now, as a part of what they were at first. (The
   *  app hears of it within a minute.) */
  rate: number;
  /** What befalls the calls to come. Null: nothing. */
  nodeFate: ((method: string, params: readonly unknown[]) => Promise<NodeFate>) | null;
  /** What this person was told in the bell, by order. */
  bells(who: Person): string[];
  of(who: Person): OrderRecord[];
  views(who: Person, at: Server): Promise<SpotOrderView[]>;
  /** What was asked of anybody that is not on this machine. */
  turnedAway: readonly string[];
  close(): Promise<void>;
}

export async function setStage(usd: { sol: number; eth: number }): Promise<Stage> {
  const privy = await imitatePrivy({ as: PRIVY });
  const trading = privy.newTradingKey();
  Object.assign(process.env, {
    NEXT_PUBLIC_PRIVY_APP_ID: privy.appId,
    PRIVY_APP_SECRET: privy.appSecret,
    SPOT_ORDERS_ENABLED: "1",
    SPOT_ORDERS_WATCH_ENABLED: "1",
    SPOT_ORDERS_AUTOFILL_ENABLED: "1",
    SPOT_ORDERS_SIGNER_ID: trading.signerId,
    SPOT_ORDERS_SIGNER_KEY: trading.key,
  });
  for (const name of ["SPOT_ORDERS_FEE_SOL", "SPOT_ORDERS_FEE_ETH", "SOL_USD_ORACLE_URL", "ETH_USD_ORACLE_URL", "NEXT_PUBLIC_EVM_SPONSOR"]) delete process.env[name];

  const it: Stage = {
    privy,
    trading,
    store: (await import("../../../src/lib/orders/memoryStore")).createMemoryOrderStore(),
    launched: (row) => void launches.set(row.mint, { ...row, quoteAssetKey: null, whitelistBondingCurve: false }),
    server,
    signUp,
    page,
    rate: 1,
    nodeFate: null,
    bells: (who) => it.store.notifications.filter((b) => b.userId === who.id).map((b) => b.orderId),
    of: (who) => it.store.all().filter((o) => o.userId === who.id),
    async views(who, at) {
      const said = await at.orders.list(who.id);
      if (!said.ok) throw new Error(`no list: ${said.refusal.code}`);
      return said.value;
    },
    turnedAway,
    close: () => privy.close(),
  };

  // ── Whoever is asked over the net ──
  answerWith(async (to, init) => {
    const url = String(to instanceof Request ? to.url : to);
    if (url.startsWith(`${PRIVY}/`)) return onlyThisMachine(privy.url + url.slice(PRIVY.length), init);
    // (A page's own question to Sigma before a buy: no coin here has a list of buyers.)
    if (url.startsWith("/api/launchpad/whitelist/proof")) return Response.json({ proof: [] });
    // (And what a page says to Sigma where its buy took a coin's last ones and it opened
    // the pool. The coin's record is this stage's own to move on: see `launched`.)
    if (/^\/api\/launchpad\/[^/]+\/graduation$/.test(url)) return Response.json({ ok: true, status: "GRADUATED", updated: false });
    // Always moving by a hair, as it does: one that stands still for minutes is not
    // believed. And two sources say it, for the one is held against the other
    // (server/pricesDecide.ts `createRateCheck`).
    const now = it.rate * (1 + Math.random() / 5_000);
    if (url.startsWith(RATES)) return Response.json({ solana: { usd: usd.sol * now }, ethereum: { usd: usd.eth * now } });
    if (url.startsWith(POOLS)) {
      const [chain, address] = url.slice(POOLS.length).split("/");
      const dollar = chain === "solana" ? "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v" : "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
      return Response.json([{ baseToken: { address }, quoteToken: { address: dollar }, pairAddress: "a pool", priceUsd: String((chain === "solana" ? usd.sol : usd.eth) * now), liquidity: { usd: 1e9 } }]);
    }
    // (How many shares a stock's token stands for, which it asks with that. There is no
    // stock here.)
    if (ELSEWHERE.test(url)) throw new TypeError("fetch failed");
    const asked = it.nodeFate && typeof init?.body === "string" ? (JSON.parse(init.body) as { method?: string; params?: unknown[] }) : null;
    const fate = asked?.method ? await it.nodeFate!(asked.method, asked.params ?? []) : null;
    if (fate === "drop") throw new TypeError("fetch failed");
    if (!url.startsWith("http")) return nobody(url);
    const said = await onlyThisMachine(to, init);
    if (fate === "lose") throw new TypeError("fetch failed");
    return said;
  });

  // ── The database ──
  const launches = new Map<string, object>();
  const wallets: { userId: string; address: string; chainType: "SOLANA" | "EVM"; provider: string }[] = [];
  const memory = await import("../../../src/lib/orders/permit/memory");
  const [permits, tries] = [memory.createMemoryPermitStore(), memory.createMemoryTryStore()];
  const none = async () => [];
  const database = {
    $queryRaw: async () => [{ ready: true, fills: true }],
    wallet: { findMany: async ({ where: w }: { where: { userId: string; provider?: string } }) => wallets.filter((x) => x.userId === w.userId && (!w.provider || x.provider === w.provider)) },
    user: { findUnique: async ({ where: w }: { where: { id: string } }) => ({ username: w.id, embeddedWalletAddress: null, walletAddress: null }) },
    tokenLaunch: { findUnique: async ({ where: w }: { where: { mint: string } }) => launches.get(w.mint) ?? null },
    // (The tapes are written by others, and may be behind. Here they are, all along.)
    tokenTrade: { findMany: none },
    dexSwap: { findMany: none },
    spotOrder: {
      findMany: async ({ where: w }: { where: { id: { not: string }; fillRef: { in: string[] } } }) =>
        it.store.all().filter((o) => o.id !== w.id.not && o.fillRef !== null && w.fillRef.in.includes(o.fillRef)).map(({ fillRef }) => ({ fillRef })),
    },
  };
  const stands = new Set<string>();
  const stand = (path: string, exports: unknown) => {
    standIn(path, exports);
    stands.add(path);
  };
  stand(require.resolve("../../../src/lib/prisma"), { prisma: database });
  stand(require.resolve("../../../src/lib/notifications"), { broadcastNotification: async () => {} });
  stand(require.resolve("../../../src/lib/orders/server/prismaStore"), { SPOT_ORDER_TABLE: "SpotOrder", createPrismaOrderStore: () => it.store });
  stand(require.resolve("../../../src/lib/orders/server/permitStore"), {
    PERMIT_TABLES: ["SpotOrderPermit", "SpotOrderTry"],
    createPrismaPermitStore: () => permits,
    createPrismaTryStore: () => tries,
  });

  async function server(): Promise<Server> {
    for (const path of Object.keys(require.cache)) if (path.startsWith(SRC) && !stands.has(path)) delete require.cache[path];
    const { ordersReadyStrict } = await import("../../../src/lib/orders/server/ready");
    const { getOrderService, getPermitService } = await import("../../../src/lib/orders/server/runtime");
    const { createPriceReader } = await import("../../../src/lib/orders/server/prices");
    const { assetKey } = await import("../../../src/lib/orders/types");
    // (As the watcher's own route does, before anything else.)
    await ordersReadyStrict();
    const [orders, permits, prices] = [getOrderService(), getPermitService(), createPriceReader()];
    if (!permits) throw new Error("orders do not fill by themselves here");
    return {
      orders,
      permits,
      async priceOf(asset) {
        const said = (await prices.read([asset], { fresh: true })).get(assetKey(asset));
        if (!said?.ok) throw new Error(`no price: ${JSON.stringify(said)}`);
        return said.observation.priceUsd;
      },
    };
  }

  let people = 0;
  function signUp(): Person {
    const its = privy.signUp();
    const id = `person-${(people += 1)}`;
    const provider = "PRIVY_EMBEDDED";
    wallets.push({ userId: id, address: its.address.solana, chainType: "SOLANA", provider }, { userId: id, address: its.address.robinhood, chainType: "EVM", provider });
    return { ...its, id };
  }

  async function page(who: Person, at: Server): Promise<PermitPage> {
    const { createPermitPage } = await import("../../../src/lib/orders/permit/browser");
    const { RULES_VERSION } = await import("../../../src/lib/orders/permit/types");
    return createPermitPage({
      ask: (what) =>
        what.do === "ask"
          ? at.permits.ask(who.id, RULES_VERSION, what.keys)
          : what.do === "on"
            ? at.permits.on(who.id, RULES_VERSION, what.askedAt)
            : at.permits.off(who.id, what.askedAt),
      give: (askId, signature) => at.permits.give(who.id, askId, signature),
      hands: () => who.hands,
      now: Date.now,
      sleep,
      random: Math.random,
      alone: (run) => run(),
    });
  }

  return it;
}

// ─────────────────────────── what is said of it ───────────────────────────

let pass = 0;
let fail = 0;
let last = "nothing yet";
let finished = false;
process.on("exit", () => {
  if (finished) return;
  console.log(`\nFAIL it stopped in the middle, after: ${last}`);
  process.exitCode = 1;
});
const show = (v: unknown) => String(JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? String(x) : x))).slice(0, 700);

export const story = (title: string): void => console.log(`\n${title}`);
export function check(name: string, ok: boolean, got: unknown = ""): boolean {
  last = name;
  if (ok) pass += 1;
  else fail += 1;
  console.log(ok ? `  ok    ${name}` : `  FAIL  ${name}${got === "" ? "" : `: ${show(got)}`}`);
  return ok;
}
export function summary(name: string): never {
  finished = true;
  console.log(`\n${name}: ${pass} passed, ${fail} failed`);
  process.exit(fail > 0 ? 1 : 0);
}

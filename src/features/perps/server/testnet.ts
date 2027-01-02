// Sigma Perps — TESTNET execution, server side: the SHARED test wallet.
// DEV / OPS PATH ONLY. In the UI it is used only by a development build when
// no tester is signed in; production builds are refused below
// (executionBlockedReason) and production trades go through each tester's
// own account (useTesterPerps.ts), signed in their own browser.
//
// What it holds: the AGENT key (HL_TESTNET_AGENT_PRIVATE_KEY). An agent can
// place and cancel orders and cannot withdraw. The test wallet's main key is
// never read here — approvals are signed by scripts/perps-testnet-setup.mjs.
//
// The execution itself (caps, oracle band, rounding, TP/SL, builder field,
// halt checks) lives in ../hl/exec.ts, shared with the tester path; this file
// only builds the shared wallet's context and keeps the exports the six
// /api/perps/testnet routes import. (One of them, fromThisApp, is also taken
// by api/perps/fills/credit, which runs in production builds too: it brings
// no key and reads nothing when the file loads.)
//
// Never log a key, an account object, or a raw SDK error (they can carry
// request bodies). Callers get `message` strings only.
import "server-only";
import { type ExchangeClient, type InfoClient } from "@nktkas/hyperliquid";
import { accountMark } from "../accountMark";
import { accountReads } from "../accountReads";
import {
  BUILDER_ADDRESS,
  PERPS_NETWORK,
  PERPS_TESTNET_EXECUTION,
  PERPS_TRADING_REGION,
  SIGMA_PERPS,
} from "../config";
import * as exec from "../hl/exec";
import { agentExchange, testnetInfo } from "../hl/testnetClients";

export {
  MAX_LEVERAGE,
  MIN_SLIPPAGE_PCT,
  MAX_SLIPPAGE_PCT,
  validSlippagePct,
  errorMessage,
  parseCloseCoin,
  buildOrders,
} from "../hl/exec";
export type {
  OrderInput,
  AttachedResult,
  OrderResult,
  CloseResult,
  PositionTpslInput,
  PositionTpslResult,
} from "../hl/exec";

/** Why execution is unavailable, or null when every switch is on. */
export function executionBlockedReason(): string | null {
  if (!SIGMA_PERPS) return "Perps is switched off.";
  if (PERPS_NETWORK !== "testnet") return "Only the test network is allowed.";
  if (!PERPS_TESTNET_EXECUTION) return "Testnet execution is switched off.";
  // "geo" and "open" both pass here: this path runs in development only (the
  // next line), where the fence has no geo headers to read and lets requests
  // through (eligibility.ts, rule 6). "blocked" refuses as before.
  if (PERPS_TRADING_REGION === "blocked") return "Trading is blocked by the region gate.";
  // One shared test wallet: a developer's machine only. A deployment needs
  // per-user agents first.
  if (process.env.NODE_ENV === "production") return "Testnet execution runs in development only.";
  if (!process.env.HL_TESTNET_AGENT_PRIVATE_KEY) return "No agent key is configured.";
  if (!userAddress()) return "No test wallet address is configured.";
  return null;
}

/** Only this app's own page may call a write route. Several of them take a
 *  constant or guessable body, so without this any other page open in the
 *  same browser could send one blind as a "simple" cross-site POST. Requiring
 *  a JSON content type forces a preflight (which no route answers), and a
 *  browser's Origin, when it sends one, must be this host. Used by all six
 *  write routes of the shared wallet (order, cancel, close, kill, leverage,
 *  tpsl) and by POST /api/perps/fills/credit. In a production build two of
 *  them get as far as this check: the credit route, where the Perps page is
 *  switched on, and kill, which makes it before anything else (its halt and
 *  its resume work where execution is refused). There the other five refuse
 *  first (executionBlockedReason). Who is asking is the next question, for
 *  the seven routes of the shared wallet testnetAccess.ts's. */
export function fromThisApp(req: Request) {
  const type = (req.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
  if (type !== "application/json") return false;
  if (req.headers.get("sec-fetch-site") === "cross-site") return false;
  const origin = req.headers.get("origin");
  if (!origin) return true;
  try {
    return new URL(origin).host === req.headers.get("host");
  } catch {
    return false;
  }
}

export const userAddress = () =>
  (process.env.HL_TESTNET_USER_ADDRESS?.toLowerCase() as `0x${string}` | undefined) ?? null;

/** The shared wallet's account as the routes return it. */
type SharedAccount = ReturnType<typeof exec.mapAccount>["account"];

/** This build of this file. A reader is kept on globalThis, where a hot
 *  reload leaves it: one made by an older build would go on answering with
 *  the old rules until the server restarted or sent something. It carries
 *  the build that made it, and is made again when that is not this one. */
const READER_BUILD = Symbol("perps shared reader");

/** One reader of the shared wallet's account (see accountState below). */
interface SharedReader {
  build: symbol;
  user: `0x${string}`;
  /** One pass: the balance and positions, the lists when they are due. */
  pass: () => Promise<SharedAccount>;
  /** A pass that is out: calls that arrive together share it. */
  pending: Promise<SharedAccount> | null;
}

interface Runtime {
  exchange: ExchangeClient | null;
  info: InfoClient;
  /** App-side kill switch: while true, no order is sent. */
  halted: boolean;
  cache: ReturnType<typeof exec.universeCache>;
  /** Absent on a runtime an older build of this file left behind. */
  reader?: SharedReader | null;
}

// ONE agent client per process (the SDK keeps an atomic millisecond nonce per
// address). Kept on globalThis so dev hot-reload does not create a second.
const g = globalThis as unknown as { __sigmaPerpsTestnet?: Runtime };
function runtime(): Runtime {
  // A runtime left on globalThis by an older build of this file (hot reload)
  // has no `cache`: rebuilt, keeping its halt.
  const prev = g.__sigmaPerpsTestnet as Partial<Runtime> | undefined;
  if (!prev || !prev.cache) {
    const info = testnetInfo();
    g.__sigmaPerpsTestnet = {
      exchange: null,
      info,
      halted: prev?.halted === true,
      cache: exec.universeCache(info),
      reader: null,
    };
  }
  return g.__sigmaPerpsTestnet as Runtime;
}

function exchange(): ExchangeClient {
  const rt = runtime();
  if (!rt.exchange) {
    rt.exchange = agentExchange(process.env.HL_TESTNET_AGENT_PRIVATE_KEY as `0x${string}`);
  }
  return rt.exchange;
}

export const isHalted = () => runtime().halted;
export const setHalted = (on: boolean) => {
  runtime().halted = on;
};

/** The shared wallet's context for the core. */
function ctx(): exec.ExecContext {
  const rt = runtime();
  return {
    exchange,
    info: rt.info,
    user: userAddress,
    isHalted,
    setHalted,
    universe: rt.cache.universe,
    storeUniverse: rt.cache.storeUniverse,
  };
}

/** After anything this server sends, whether it went through or not, the
 *  account is read afresh: the next /state call starts a new reader, which
 *  reads everything at once and the lists again over the following seconds
 *  (accountReads.ts). */
async function sent<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } finally {
    runtime().reader = null;
  }
}

// The same names and signatures the routes have always imported.
export const placeOrder = (input: exec.OrderInput) => sent(() => exec.placeOrder(ctx(), input));
/** Every open position, or with `coin` that market's only. */
export const closeAllPositions = (opts?: { coin?: string | null }) => sent(() => exec.closeAllPositions(ctx(), opts));
export const setPositionTpsl = (input: exec.PositionTpslInput) => sent(() => exec.setPositionTpsl(ctx(), input));
export const accountLeverage = (coin: string) => exec.accountLeverage(ctx(), coin);
export const setLeverage = (input: { coin: string; leverage: number }) => sent(() => exec.setLeverage(ctx(), input));
export const cancelOrder = (coin: string, oid: number) => sent(() => exec.cancelOrder(ctx(), coin, oid));
/** Kill switch, venue side. Revoking the agent needs the test wallet's
 *  signature, so that step is the setup script's `revoke-agent` — the main
 *  key never comes into the app. */
export const killAll = () => sent(() => exec.killAll(ctx()));

// ── The shared wallet's account, as the page polls it ───────────────────────
// GET /state is asked every 3 s by each open dev tab. Until 2026-12-07 every
// call read all five of the venue's lists (exec.readAccount): 82 of its
// weight a call, about 1,640 a minute from ONE open tab. The venue allows a
// whole network address 1,200 (hl/readBudget.ts), so a developer's machine
// with a Perps tab open had every other device on its network refused,
// whatever those devices were looking at.
// It is read as a tester's own account is (accountReads.ts): the balance and
// positions on every call, the open orders and the slow list when the account
// changes, at their own intervals, and afresh after anything this server
// sends (`sent` above). Calls that arrive together share one read.
function sharedReader(info: InfoClient, user: `0x${string}`): SharedReader {
  const held: {
    slow: {
      /** Null when the list could not be read. */
      fills: Awaited<ReturnType<InfoClient["userFills"]>> | null;
      agents: Awaited<ReturnType<InfoClient["extraAgents"]>> | null;
      maxFee: number;
    } | null;
  } = { slow: null };
  const read = accountReads({
    readState: () => info.clearinghouseState({ user }),
    // The front-end list, not the plain one (exec.readAccount says why).
    readOrders: () => info.frontendOpenOrders({ user }),
    readSlow: async () => {
      const [fills, agents, maxFee] = await Promise.all([
        // null, not []: a failed read must not look like "no fills" to the
        // reader, which asks for the list again shortly.
        info.userFills({ user }).catch(() => null),
        // null, not []: a failed read must not look like "no agent".
        info.extraAgents({ user }).catch(() => null),
        BUILDER_ADDRESS
          ? // null, not 0: a failed read must not look like "not approved".
            info.maxBuilderFee({ user, builder: BUILDER_ADDRESS as `0x${string}` }).catch(() => null)
          : Promise.resolve(0),
      ]);
      // A builder approval that could not be read keeps the last one that was.
      held.slow = { fills, agents, maxFee: maxFee === null ? (held.slow?.maxFee ?? 0) : Number(maxFee) };
      // Any of the three unread: the reader asks again before its interval,
      // further apart each time (accountReads.ts).
      return agents !== null && fills !== null && maxFee !== null;
    },
    markOf: accountMark,
    now: Date.now,
  });
  return {
    build: READER_BUILD,
    user,
    pending: null,
    pass: async () => {
      const fast = await read();
      // A reader's first pass reads the slow list before it resolves.
      const slow = held.slow;
      if (!slow) throw new Error("The account's lists were not read.");
      // Fills that could not be read are handed on as null, not as an empty
      // list: mapAccount then says so (`fillsKnown: false`) and the page's
      // fill watcher takes no list until they are read. An empty one, were it
      // the first list a page gets, would be taken for the account's history,
      // and the trades of the next list that could be read would all be
      // announced as new (fillEvents.ts watchFills). They are asked for again
      // after a few seconds, then about twice as long each time they fail
      // again, up to a minute (accountReads.ts, on what readSlow above
      // returns).
      return exec.mapAccount(user, fast.state, fast.orders, slow.fills, slow.agents, slow.maxFee).account;
    },
  };
}

/** The shared wallet's account, or null with no wallet configured. */
export function accountState(): Promise<SharedAccount | null> {
  const rt = runtime();
  const user = userAddress();
  if (!user) return Promise.resolve(null);
  if (!rt.reader || rt.reader.user !== user || rt.reader.build !== READER_BUILD) rt.reader = sharedReader(rt.info, user);
  const reader = rt.reader;
  reader.pending ??= reader.pass().finally(() => {
    reader.pending = null;
  });
  return reader.pending;
}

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
// /api/perps/testnet routes import.
//
// Never log a key, an account object, or a raw SDK error (they can carry
// request bodies). Callers get `message` strings only.
import "server-only";
import { type ExchangeClient, type InfoClient } from "@nktkas/hyperliquid";
import {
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
  // One shared test wallet behind an unauthenticated route: a developer's
  // machine only. A deployment needs per-user agents first.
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
 *  write routes (order, cancel, close, kill, leverage, tpsl). */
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

interface Runtime {
  exchange: ExchangeClient | null;
  info: InfoClient;
  /** App-side kill switch: while true, no order is sent. */
  halted: boolean;
  cache: ReturnType<typeof exec.universeCache>;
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

// The same names and signatures the routes have always imported.
export const placeOrder = (input: exec.OrderInput) => exec.placeOrder(ctx(), input);
/** Every open position, or with `coin` that market's only. */
export const closeAllPositions = (opts?: { coin?: string | null }) => exec.closeAllPositions(ctx(), opts);
export const setPositionTpsl = (input: exec.PositionTpslInput) => exec.setPositionTpsl(ctx(), input);
export const accountLeverage = (coin: string) => exec.accountLeverage(ctx(), coin);
export const setLeverage = (input: { coin: string; leverage: number }) => exec.setLeverage(ctx(), input);
export const cancelOrder = (coin: string, oid: number) => exec.cancelOrder(ctx(), coin, oid);
/** Kill switch, venue side. Revoking the agent needs the test wallet's
 *  signature, so that step is the setup script's `revoke-agent` — the main
 *  key never comes into the app. */
export const killAll = () => exec.killAll(ctx());
export const accountState = () => exec.accountState(ctx());

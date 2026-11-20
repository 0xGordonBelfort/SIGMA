// Sigma Perps — TESTNET execution, server side. This is the only file that
// can place or cancel an order, and it can only do so on Hyperliquid testnet.
//
// What it holds: the AGENT key (HL_TESTNET_AGENT_PRIVATE_KEY). An agent can
// place and cancel orders and cannot withdraw. The test wallet's main key is
// never read here — approvals are signed by scripts/perps-testnet-setup.mjs.
//
// Never log a key, an account object, or a raw SDK error (they can carry
// request bodies). Callers get `message` strings only.
import "server-only";
import { ExchangeClient, HttpTransport, InfoClient } from "@nktkas/hyperliquid";
import { formatPrice, formatSize } from "@nktkas/hyperliquid/utils";
import { privateKeyToAccount } from "viem/accounts";
import {
  BUILDER_ADDRESS,
  BUILDER_FEE_TENTHS_BP,
  PERPS_NETWORK,
  PERPS_TESTNET_EXECUTION,
  PERPS_TRADING_REGION,
  SIGMA_PERPS,
} from "../config";

/** Hard ceiling on one testnet order, whatever the client sends. Per-user
 *  caps are a production item; this is the floor under them. */
export const MAX_ORDER_USD = 1000;
/** A market order is sent as an immediate-or-cancel limit this far through
 *  the mark, which is how Hyperliquid's own front end does it. */
const MARKET_SLIPPAGE = 0.02;

/** Why execution is unavailable, or null when every switch is on. */
export function executionBlockedReason(): string | null {
  if (!SIGMA_PERPS) return "Perps is switched off.";
  if (PERPS_NETWORK !== "testnet") return "Only Hyperliquid testnet is allowed.";
  if (!PERPS_TESTNET_EXECUTION) return "Testnet execution is switched off.";
  if (PERPS_TRADING_REGION !== "open") return "Trading is blocked by the region gate.";
  // One shared test wallet behind an unauthenticated route: a developer's
  // machine only. A deployment needs per-user agents first.
  if (process.env.NODE_ENV === "production") return "Testnet execution runs in development only.";
  if (!process.env.HL_TESTNET_AGENT_PRIVATE_KEY) return "No agent key is configured.";
  if (!userAddress()) return "No test wallet address is configured.";
  return null;
}

export const userAddress = () =>
  (process.env.HL_TESTNET_USER_ADDRESS?.toLowerCase() as `0x${string}` | undefined) ?? null;

interface Runtime {
  exchange: ExchangeClient | null;
  info: InfoClient;
  /** App-side kill switch: while true, no order is sent. */
  halted: boolean;
  meta: { at: number; universe: { name: string; szDecimals: number; maxLeverage: number }[] } | null;
}

// ONE agent client per process (the SDK keeps an atomic millisecond nonce per
// address). Kept on globalThis so dev hot-reload does not create a second.
const g = globalThis as unknown as { __sigmaPerpsTestnet?: Runtime };
function runtime(): Runtime {
  if (!g.__sigmaPerpsTestnet) {
    const transport = new HttpTransport({ isTestnet: true });
    g.__sigmaPerpsTestnet = {
      exchange: null,
      info: new InfoClient({ transport }),
      halted: false,
      meta: null,
    };
  }
  return g.__sigmaPerpsTestnet;
}

function exchange(): ExchangeClient {
  const rt = runtime();
  if (!rt.exchange) {
    const key = process.env.HL_TESTNET_AGENT_PRIVATE_KEY as `0x${string}`;
    rt.exchange = new ExchangeClient({
      transport: new HttpTransport({ isTestnet: true }),
      wallet: privateKeyToAccount(key),
    });
  }
  return rt.exchange;
}

async function universe() {
  const rt = runtime();
  if (!rt.meta || Date.now() - rt.meta.at > 60_000) {
    const meta = await rt.info.meta();
    rt.meta = { at: Date.now(), universe: meta.universe };
  }
  return rt.meta.universe;
}

export const isHalted = () => runtime().halted;
export const setHalted = (on: boolean) => {
  runtime().halted = on;
};

export const errorMessage = (e: unknown) =>
  e instanceof Error ? e.message.slice(0, 300) : "Unknown error";

export interface OrderInput {
  coin: string;
  side: "buy" | "sell";
  type: "limit" | "market";
  price: number | null;
  sizeUsd: number;
  /** Only ever shrinks an open position. Used to close. */
  reduceOnly?: boolean;
}

export interface OrderResult {
  status: "resting" | "filled";
  oid: number;
  price: string;
  size: string;
  avgPx?: string;
}

export async function placeOrder(input: OrderInput): Promise<OrderResult> {
  const rt = runtime();
  if (rt.halted) throw new Error("Trading is halted by the kill switch.");
  if (!(input.sizeUsd > 0) || input.sizeUsd > MAX_ORDER_USD) {
    throw new Error(`Order size must be between $0 and $${MAX_ORDER_USD}.`);
  }
  const uni = await universe();
  const asset = uni.findIndex((u) => u.name === input.coin);
  if (asset < 0) throw new Error("Unknown market.");
  const { szDecimals } = uni[asset];
  const isBuy = input.side === "buy";

  let px: number;
  // Size comes from the reference price, never from the slippage bound.
  let ref: number;
  if (input.type === "limit") {
    if (!(input.price && input.price > 0)) throw new Error("A limit order needs a price.");
    px = input.price;
    ref = px;
  } else {
    const [, ctxs] = await rt.info.metaAndAssetCtxs();
    const mid = Number(ctxs[asset]?.midPx ?? ctxs[asset]?.markPx);
    const oracle = Number(ctxs[asset]?.oraclePx);
    if (!(mid > 0)) throw new Error("No price for this market.");
    px = mid * (isBuy ? 1 + MARKET_SLIPPAGE : 1 - MARKET_SLIPPAGE);
    // The venue refuses any price further than about 1 / maxLeverage from its
    // ORACLE ("Price too far from oracle"). That band is inferred from testnet
    // behaviour, not documented, so the price is held just inside it. On
    // testnet the oracle can sit outside the book, and then a "market" order
    // rests at the band's edge instead of filling.
    if (oracle > 0) {
      const band = (1 / uni[asset].maxLeverage) * 0.98;
      px = isBuy ? Math.min(px, oracle * (1 + band)) : Math.max(px, oracle * (1 - band));
    }
    ref = mid;
  }
  const p = formatPrice(px, szDecimals);
  const s = formatSize(input.sizeUsd / ref, szDecimals);
  if (!(Number(s) > 0)) throw new Error("Size is below this market's minimum.");

  const res = await exchange().order({
    orders: [
      {
        a: asset,
        b: isBuy,
        p,
        s,
        r: input.reduceOnly === true,
        t: { limit: { tif: input.type === "limit" ? "Gtc" : "FrontendMarket" } },
      },
    ],
    grouping: "na",
    // Sigma's builder code rides on every order once a builder is configured.
    // `f` is tenths of a basis point; the address is already lowercase.
    ...(BUILDER_ADDRESS
      ? { builder: { b: BUILDER_ADDRESS as `0x${string}`, f: BUILDER_FEE_TENTHS_BP } }
      : {}),
  });
  const st = res.response.data.statuses[0] as
    | { resting: { oid: number } }
    | { filled: { oid: number; avgPx: string } }
    | { error: string }
    | string;
  if (typeof st === "object" && "resting" in st) {
    return { status: "resting", oid: st.resting.oid, price: p, size: s };
  }
  if (typeof st === "object" && "filled" in st) {
    return { status: "filled", oid: st.filled.oid, price: p, size: s, avgPx: st.filled.avgPx };
  }
  throw new Error(typeof st === "object" && "error" in st ? st.error : "Order was not accepted.");
}

async function openOrders() {
  const user = userAddress();
  if (!user) return [];
  return runtime().info.openOrders({ user });
}

export async function cancelOrder(coin: string, oid: number) {
  const asset = (await universe()).findIndex((u) => u.name === coin);
  if (asset < 0) throw new Error("Unknown market.");
  await exchange().cancel({ cancels: [{ a: asset, o: oid }] });
}

/** Kill switch, venue side: halt the app, cancel everything resting, and ask
 *  Hyperliquid to cancel anything that slips through a few seconds later.
 *  Revoking the agent needs the test wallet's signature, so that step is the
 *  setup script's `revoke-agent` — the main key never comes into the app. */
export async function killAll() {
  setHalted(true);
  const uni = await universe();
  const orders = await openOrders();
  let cancelled = 0;
  let cancelError: string | null = null;
  if (orders.length) {
    try {
      await exchange().cancel({
        cancels: orders.map((o) => ({ a: uni.findIndex((u) => u.name === o.coin), o: o.oid })),
      });
      cancelled = orders.length;
    } catch (e) {
      cancelError = errorMessage(e);
    }
  }
  // scheduleCancel is a dead-man's switch. Hyperliquid only allows it for
  // accounts with enough traded volume, so a refusal here is reported, not fatal.
  let scheduled = false;
  let scheduleError: string | null = null;
  try {
    await exchange().scheduleCancel({ time: Date.now() + 10_000 });
    scheduled = true;
  } catch (e) {
    scheduleError = errorMessage(e);
  }
  return { cancelled, cancelError, scheduled, scheduleError };
}

export async function accountState() {
  const user = userAddress();
  if (!user) return null;
  const rt = runtime();
  const [state, orders, fills, agents, maxFee] = await Promise.all([
    rt.info.clearinghouseState({ user }),
    rt.info.openOrders({ user }),
    rt.info.userFills({ user }).catch(() => []),
    rt.info.extraAgents({ user }).catch(() => []),
    BUILDER_ADDRESS
      ? rt.info.maxBuilderFee({ user, builder: BUILDER_ADDRESS as `0x${string}` }).catch(() => 0)
      : Promise.resolve(0),
  ]);
  return {
    user,
    accountValue: Number(state.marginSummary.accountValue),
    withdrawable: Number(state.withdrawable),
    positions: state.assetPositions
      .map((p) => p.position)
      .filter((p) => Number(p.szi) !== 0)
      .map((p) => ({
        coin: p.coin,
        size: Number(p.szi),
        entryPx: Number(p.entryPx),
        unrealizedPnl: Number(p.unrealizedPnl),
      })),
    orders: orders.map((o) => ({
      coin: o.coin,
      oid: o.oid,
      side: o.side === "B" ? ("buy" as const) : ("sell" as const),
      price: Number(o.limitPx),
      size: Number(o.sz),
      at: o.timestamp,
    })),
    fills: fills.slice(0, 8).map((f) => ({
      coin: f.coin,
      side: f.side === "B" ? ("buy" as const) : ("sell" as const),
      price: Number(f.px),
      size: Number(f.sz),
      at: f.time,
      builderFee: "builderFee" in f && f.builderFee != null ? Number(f.builderFee) : null,
    })),
    agentApproved: agents.length > 0,
    builderFeeApproved: Number(maxFee),
  };
}

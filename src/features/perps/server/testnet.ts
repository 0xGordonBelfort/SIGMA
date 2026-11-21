// Sigma Perps — TESTNET execution, server side. This is the only file that
// can place or cancel an order or set leverage, and it can only do so on
// Hyperliquid testnet.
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
/** The most leverage the app will ever set, whatever a market allows. The
 *  slider's ceiling (useTestnet.ts MAX_LEVERAGE) is the same number; keep the
 *  two in step. */
export const MAX_LEVERAGE = 40;
/** A market order is sent as an immediate-or-cancel limit this far through
 *  the mark, which is how Hyperliquid's own front end does it. This is the
 *  allowance for a caller that names none (and for every close); the ticket
 *  sends its own, see OrderInput.slippagePct. */
const MARKET_SLIPPAGE = 0.02;
/** What a caller may ask for instead, in percent. The ticket's slippage field
 *  clamps to the same range (useTestnet.ts); keep the two in step. */
export const MIN_SLIPPAGE_PCT = 0.05;
export const MAX_SLIPPAGE_PCT = 5;
export const validSlippagePct = (v: unknown): v is number =>
  typeof v === "number" && Number.isFinite(v) && v >= MIN_SLIPPAGE_PCT && v <= MAX_SLIPPAGE_PCT;

/** Why execution is unavailable, or null when every switch is on. */
export function executionBlockedReason(): string | null {
  if (!SIGMA_PERPS) return "Perps is switched off.";
  if (PERPS_NETWORK !== "testnet") return "Only the test network is allowed.";
  if (!PERPS_TESTNET_EXECUTION) return "Testnet execution is switched off.";
  if (PERPS_TRADING_REGION !== "open") return "Trading is blocked by the region gate.";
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
 *  browser's Origin, when it sends one, must be this host. Used by all five
 *  write routes (order, cancel, close, kill, leverage). */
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
  /** MARKET orders only: how far through the mid the order may be priced, in
   *  percent (0.5 = 0.5%). Left out: MARKET_SLIPPAGE. It only ever replaces
   *  that allowance; the oracle band below still caps the price. Ignored for
   *  a limit order. */
  slippagePct?: number | null;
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
    // Checked here as well as in the route: a number outside the range must
    // never widen (or invert) the price, whoever the caller is.
    if (input.slippagePct != null && !validSlippagePct(input.slippagePct)) {
      throw new Error(`Slippage must be between ${MIN_SLIPPAGE_PCT}% and ${MAX_SLIPPAGE_PCT}%.`);
    }
    const slippage = input.slippagePct != null ? input.slippagePct / 100 : MARKET_SLIPPAGE;
    px = mid * (isBuy ? 1 + slippage : 1 - slippage);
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

export interface CloseResult {
  coin: string;
  ok: boolean;
  status?: "filled";
  size?: string;
  price?: string;
  avgPx?: string;
  error?: string;
}

/** Close every open position: one reduce-only immediate-or-cancel order per
 *  position, on the opposite side, for the position's whole size.
 *  NOT STOPPED BY THE KILL SWITCH, on purpose: the halt exists to stop NEW
 *  risk, and a close can only take risk off — a halted user must still be
 *  able to get flat.
 *  NOT HELD TO MAX_ORDER_USD either, and that is why nothing here comes from
 *  the caller: the positions are read from the venue at this moment, the size
 *  is the position's own, and `r: true` means the venue will not let the
 *  order open or grow anything. The cap on ordinary orders (placeOrder) is
 *  untouched.
 *  Priced as placeOrder prices a market order (MARKET_SLIPPAGE through the
 *  mid, held inside the oracle band); keep the two in step. The tif is plain
 *  "Ioc", so a close that cannot match is reported as failed instead of being
 *  left resting at the band's edge. Ioc can also match PART of the size and
 *  cancel the rest; the venue calls that "filled" too, so the filled size is
 *  compared with the size sent and a part close is reported as not done.
 *  One request per position: the SDK throws on any refused order, and a
 *  refusal on one market must not hide what happened on another. */
export async function closeAllPositions(): Promise<CloseResult[]> {
  const user = userAddress();
  if (!user) throw new Error("No test wallet address is configured.");
  const rt = runtime();
  const [uni, state, [, ctxs]] = await Promise.all([
    universe(),
    rt.info.clearinghouseState({ user }),
    rt.info.metaAndAssetCtxs(),
  ]);
  const open = state.assetPositions.map((p) => p.position).filter((p) => Number(p.szi) !== 0);
  const results: CloseResult[] = [];
  for (const pos of open) {
    const coin = pos.coin;
    try {
      const asset = uni.findIndex((u) => u.name === coin);
      if (asset < 0) throw new Error("Unknown market.");
      const { szDecimals, maxLeverage } = uni[asset];
      // A long is closed by selling, a short by buying.
      const isBuy = Number(pos.szi) < 0;
      const mid = Number(ctxs[asset]?.midPx ?? ctxs[asset]?.markPx);
      const oracle = Number(ctxs[asset]?.oraclePx);
      if (!(mid > 0)) throw new Error("No price for this market.");
      let px = mid * (isBuy ? 1 + MARKET_SLIPPAGE : 1 - MARKET_SLIPPAGE);
      if (oracle > 0) {
        const band = (1 / maxLeverage) * 0.98;
        px = isBuy ? Math.min(px, oracle * (1 + band)) : Math.max(px, oracle * (1 - band));
      }
      const p = formatPrice(px, szDecimals);
      // The venue's own size string, sign dropped: no float in between, so
      // the close is for exactly the position and not a rounding of it.
      const s = formatSize(pos.szi.replace(/^-/, ""), szDecimals);
      const res = await exchange().order({
        orders: [{ a: asset, b: isBuy, p, s, r: true, t: { limit: { tif: "Ioc" } } }],
        grouping: "na",
        // Same builder terms as every other order; nothing about the fee is
        // different for a close.
        ...(BUILDER_ADDRESS
          ? { builder: { b: BUILDER_ADDRESS as `0x${string}`, f: BUILDER_FEE_TENTHS_BP } }
          : {}),
      });
      const st = res.response.data.statuses[0] as
        | { resting: { oid: number } }
        | { filled: { oid: number; avgPx: string; totalSz?: string } }
        | { error: string }
        | string;
      if (typeof st === "object" && "filled" in st) {
        const filled = Number(st.filled.totalSz);
        if (filled >= Number(s)) {
          results.push({ coin, ok: true, status: "filled", size: s, price: p, avgPx: st.filled.avgPx });
        } else {
          // Part of the position is still open (or the venue did not say how
          // much filled): never report that as closed.
          results.push({
            coin,
            ok: false,
            size: s,
            price: p,
            avgPx: st.filled.avgPx,
            error: Number.isFinite(filled)
              ? `Partly closed: ${st.filled.totalSz} of ${s}`
              : "The filled size was not reported.",
          });
        }
      } else if (typeof st === "object" && "resting" in st) {
        // Cannot happen with Ioc; if it ever does, the position is still open.
        results.push({ coin, ok: false, size: s, price: p, error: "The close is resting, not filled." });
      } else {
        results.push({
          coin,
          ok: false,
          error: typeof st === "object" && "error" in st ? st.error : "Close was not accepted.",
        });
      }
    } catch (e) {
      results.push({ coin, ok: false, error: errorMessage(e) });
    }
  }
  return results;
}

/** The leverage the test account has set for one market, as the venue holds
 *  it — it exists per market whether or not a position is open, which is why
 *  the position row alone cannot answer for a flat account. Public data read
 *  by address; no key is used. */
export async function accountLeverage(coin: string) {
  const user = userAddress();
  if (!user) throw new Error("No test wallet address is configured.");
  const data = await runtime().info.activeAssetData({ user, coin });
  return { type: data.leverage.type, value: data.leverage.value };
}

/** Set the test account's leverage for one market. CROSS margin only: this
 *  moves the multiple and never the margin mode. The venue's action carries
 *  the mode in the same field as the multiple, so sending it for a market the
 *  account holds on isolated margin would switch that market to cross as a
 *  side effect — the mode is read first and anything but cross is refused
 *  here, before anything is signed.
 *  Signed by the same agent client, and so the same nonce sequence, as an order.
 *  STOPPED BY THE KILL SWITCH, unlike a close: more leverage is more risk, and
 *  a halted account changes nothing but its way out. The halt is checked a
 *  second time right before the send: the reads above it are network round
 *  trips, and a halt can arrive during them.
 *  The ceiling is checked against meta read NOW, not the minute-old copy the
 *  order path keeps: the venue lowers a market's maximum from time to time and
 *  a stale ceiling would send a value it refuses. A refusal from the venue
 *  (for one, an open position that the new margin would not cover) is thrown
 *  with the venue's own words. */
export async function setLeverage(input: { coin: string; leverage: number }) {
  const rt = runtime();
  if (rt.halted) throw new Error("Trading is halted by the kill switch.");
  const meta = await rt.info.meta();
  rt.meta = { at: Date.now(), universe: meta.universe };
  const asset = meta.universe.findIndex((u) => u.name === input.coin);
  if (asset < 0) throw new Error("Unknown market.");
  const max = Math.min(meta.universe[asset].maxLeverage, MAX_LEVERAGE);
  if (!Number.isInteger(input.leverage) || input.leverage < 1 || input.leverage > max) {
    throw new Error(`Leverage must be a whole number from 1 to ${max}.`);
  }
  const current = await accountLeverage(input.coin);
  if (current.type !== "cross") throw new Error("This market is on isolated margin.");
  if (rt.halted) throw new Error("Trading is halted by the kill switch.");
  await exchange().updateLeverage({ asset, isCross: true, leverage: input.leverage });
  return { coin: input.coin, leverage: input.leverage };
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
        // The rest of the venue's position row, for the position strip.
        positionValue: Number(p.positionValue),
        /** Unrealised PNL over the margin in use, as a fraction. */
        returnOnEquity: Number(p.returnOnEquity),
        /** Null when the venue gives none (a position that cannot be liquidated). */
        liquidationPx: p.liquidationPx == null ? null : Number(p.liquidationPx),
        marginUsed: Number(p.marginUsed),
        leverage: { type: p.leverage.type, value: p.leverage.value },
        /** The venue's own sign: what the position has PAID since it opened
         *  (negative when it has received). */
        cumFundingSinceOpen: Number(p.cumFunding.sinceOpen),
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

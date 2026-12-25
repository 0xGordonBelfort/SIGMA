// Self-check for what can be placed on what (capability.ts): every shape an
// asset can have, against every kind of order, and every reason a price can
// be missing.
// Run:
//   npx tsx src/lib/orders/capability.check.ts
// Pure: fetches nothing, stores nothing.
import { CAPABILITY_TABLE, assetRefusal, exitsRefusal, gapRefusal, type Capability } from "./capability";
import { refusal } from "./copy";
import type { ResolvedAsset } from "./ports";
import { ORDER_KINDS, ORDER_SIDE, type OrderKind, type OrderRefusalCode, type PriceGap } from "./types";

let pass = 0;
let fail = 0;
function check(name: string, ok: boolean, detail = "") {
  if (ok) pass += 1;
  else {
    fail += 1;
    console.error(`FAIL ${name}${detail ? `: ${detail}` : ""}`);
  }
}

const show = (v: unknown) => JSON.stringify(v);

type Launch = Extract<ResolvedAsset, { kind: "launch" }>;
type Stock = Extract<ResolvedAsset, { kind: "stock" }>;

const launch = (over: Partial<Launch> = {}): Launch => ({
  kind: "launch",
  chain: "solana",
  address: "Mint1111111111111111111111111111111111111111",
  evmChainId: null,
  cluster: "devnet",
  label: "MEME",
  state: "live",
  paired: false,
  mayBuy: true,
  ...over,
});
const stock = (chain: Stock["chain"], over: Partial<Stock> = {}): Stock => ({
  kind: "stock",
  chain,
  address: chain === "solana" ? "Stock111111111111111111111111111111111111111" : "0xabc0000000000000000000000000000000000001",
  evmChainId: null,
  cluster: null,
  label: "NVDAX",
  mayBuy: true,
  ...over,
});
const STOCK_CHAINS: readonly Stock["chain"][] = ["solana", "base", "robinhood"];

/** The code an order of this kind is refused with on this asset; null: it can be placed. */
const code = (asset: ResolvedAsset, kind: OrderKind): OrderRefusalCode | null => assetRefusal(asset, kind)?.code ?? null;

// ─────────────────────────── A Sigma launch ───────────────────────────
{
  const chains: Pick<Launch, "chain" | "evmChainId" | "cluster">[] = [
    { chain: "solana", evmChainId: null, cluster: "devnet" },
    { chain: "solana", evmChainId: null, cluster: "mainnet-beta" },
    { chain: "robinhood", evmChainId: 46_630, cluster: null },
  ];
  for (const where of chains) {
    const on = `${where.chain}${where.cluster ? ` (${where.cluster})` : ""}`;
    for (const kind of ORDER_KINDS) {
      // The two states that trade.
      for (const state of ["live", "graduated"] as const) {
        check(`a ${state} launch on ${on} takes a ${kind}`, assetRefusal(launch({ ...where, state }), kind) === null, show(assetRefusal(launch({ ...where, state }), kind)));
      }
      // The two that do not.
      for (const state of ["pending", "failed"] as const) {
        check(`a ${state} launch on ${on} takes no ${kind}: the market is not open`, code(launch({ ...where, state }), kind) === "MARKET_NOT_OPEN", String(code(launch({ ...where, state }), kind)));
      }
      // Paired against another token: nothing, whatever its state, and it is
      // said to be the pairing (the truer reason) even where it is also not open.
      for (const state of ["pending", "live", "graduated", "failed"] as const) {
        check(`a paired launch on ${on} that is ${state} takes no ${kind}`, code(launch({ ...where, state, paired: true }), kind) === "PAIRED_MARKET", String(code(launch({ ...where, state, paired: true }), kind)));
      }
    }
  }
  // A launch that sells only to a list of buyers, for someone not on it: a
  // buy would wait for a level and then be refused at the trade, so it is
  // refused at the start. What they hold can be sold like anybody's.
  for (const where of chains) {
    for (const state of ["live", "graduated"] as const) {
      const notListed = launch({ ...where, state, mayBuy: false });
      for (const kind of ORDER_KINDS) {
        const r = assetRefusal(notListed, kind);
        const want = ORDER_SIDE[kind] === "buy" ? "BUYERS_LIST" : null;
        check(`a ${state} launch on ${where.chain} that sells to a list the owner isn't on: a ${kind} is ${want ?? "taken"}`, (r?.code ?? null) === want && (r === null || r.status === 422), show(r));
      }
    }
  }
  check(
    "why a market takes no order at all is said before why this buyer may not buy",
    code(launch({ mayBuy: false, paired: true }), "limit-buy") === "PAIRED_MARKET" && code(launch({ mayBuy: false, state: "pending" }), "limit-buy") === "MARKET_NOT_OPEN"
  );

  // A state the type does not name must never be read as open.
  const odd = launch({ state: "migrating" as Launch["state"] });
  check("a launch in a state nobody named takes no order", ORDER_KINDS.every((kind) => code(odd, kind) === "MARKET_NOT_OPEN"));
}

// ─────────────────────────── A registry stock ───────────────────────────
{
  // Whether a stock can be bought is the deployment's answer (does it move
  // money on that chain?), and not the chain's name.
  for (const chain of STOCK_CHAINS) {
    for (const mayBuy of [true, false]) {
      const on = `on ${chain}, where Sigma ${mayBuy ? "can" : "cannot"} buy it`;
      for (const kind of ORDER_KINDS) {
        const r = assetRefusal(stock(chain, { mayBuy }), kind);
        if (ORDER_SIDE[kind] === "sell") {
          // An armed stop that cannot sell is the worst thing this could show:
          // refused on every chain, and by the stock's own name.
          check(`a ${kind} on a stock ${on} is refused: a stock cannot be sold from here`, r?.code === "STOCK_SELL_NOT_AVAILABLE" && r.status === 422, show(r));
          check(`... and the sentence names the stock (${kind}, ${on})`, !!r && r.message === "Selling NVDAX isn't available from Sigma yet, so a sell order can't be placed.", r?.message);
        } else if (mayBuy) {
          check(`a limit buy on a stock ${on} can be placed`, r === null, show(r));
        } else {
          check(`a limit buy on a stock ${on} is refused`, r?.code === "STOCK_BUY_NOT_AVAILABLE" && r.status === 422, show(r));
          check("... and the sentence names the stock", !!r && r.message === "Buying NVDAX isn't available from Sigma right now, so an order can't be placed.", r?.message);
        }
      }
    }
  }
  check(
    "the stock's own name is the one in the sentence",
    assetRefusal(stock("solana", { label: "TSLAX" }), "stop-loss")?.message.includes("TSLAX") === true && assetRefusal(stock("robinhood", { label: "CRCL", mayBuy: false }), "limit-buy")?.message.includes("CRCL") === true
  );
  // Every stock on Sigma has a price, and nothing says that one has none.
  check("no refusal of a stock speaks of a price", STOCK_CHAINS.every((chain) => ORDER_KINDS.every((kind) => !/pric/i.test(assetRefusal(stock(chain, { mayBuy: false }), kind)?.message ?? ""))));
}

// ─────────────────────────── Neither a launch nor a stock ───────────────────────────
{
  for (const chain of ["solana", "base", "robinhood", "ethereum", "bnb"]) {
    for (const kind of ORDER_KINDS) {
      const r = assetRefusal({ kind: "outside", chain, address: "Outside1" }, kind);
      check(`a token launched outside Sigma on ${chain} takes no ${kind}`, r?.code === "OUTSIDE_TOKEN" && r.status === 422, show(r));
    }
  }
  for (const kind of ORDER_KINDS) {
    const r = assetRefusal({ kind: "wrong-network", chain: "robinhood", address: "0xabc" }, kind);
    check(`a launch recorded on the other network takes no ${kind}`, r?.code === "WRONG_NETWORK" && r.status === 422, show(r));
  }
}

// ─────────────────────────── What a refusal here always is ───────────────────────────
{
  const every: ResolvedAsset[] = [
    launch({ state: "pending" }),
    launch({ state: "failed" }),
    launch({ paired: true }),
    launch({ mayBuy: false }),
    ...STOCK_CHAINS.flatMap((chain) => [stock(chain), stock(chain, { mayBuy: false })]),
    { kind: "outside", chain: "solana", address: "Outside1" },
    { kind: "wrong-network", chain: "robinhood", address: "0xabc" },
  ];
  const refusals = every.flatMap((asset) => ORDER_KINDS.map((kind) => assetRefusal(asset, kind))).filter((r) => r !== null);
  // Trying again changes nothing about what an asset is, so none of these may
  // be an answer that invites a retry.
  check("no refusal about what an asset is invites a retry", refusals.length > 0 && refusals.every((r) => r.status === 422), show(refusals.map((r) => r.status)));
  check("each carries its code's own answer", refusals.every((r) => r.status === refusal(r.code).status));
  check("each has a sentence, and none names a price", refusals.every((r) => r.message.length > 10 && r.priceUsd === undefined));
}

// ─────────────────────────── No price right now, and why ───────────────────────────
{
  const gaps: [PriceGap, OrderRefusalCode, number, string][] = [
    [{ gap: "presale" }, "PRESALE", 422, refusal("PRESALE").message],
    [{ gap: "paired-market" }, "PAIRED_MARKET", 422, refusal("PAIRED_MARKET").message],
    [{ gap: "no-market" }, "MARKET_NOT_OPEN", 422, refusal("MARKET_NOT_OPEN").message],
    [{ gap: "not-open-yet" }, "MARKET_NOT_OPEN", 422, refusal("MARKET_NOT_OPEN").message],
    [{ gap: "wrong-network" }, "WRONG_NETWORK", 422, refusal("WRONG_NETWORK").message],
    [{ gap: "not-listed" }, "UNKNOWN_ASSET", 404, refusal("UNKNOWN_ASSET").message],
    [{ gap: "between-venues" }, "PRICE_UNAVAILABLE", 503, "This market is moving to its pool. Try again when it's live."],
    [{ gap: "unreachable", detail: "node timed out" }, "PRICE_UNAVAILABLE", 503, refusal("PRICE_UNAVAILABLE").message],
    [{ gap: "no-rate", detail: "no SOL rate" }, "PRICE_UNAVAILABLE", 503, refusal("PRICE_UNAVAILABLE").message],
  ];
  for (const [gap, want, status, sentence] of gaps) {
    const r = gapRefusal(gap);
    check(`no price because "${gap.gap}": ${want}`, r.code === want && r.status === status, show(r));
    check(`... in the sentence for it ("${gap.gap}")`, r.message === sentence, r.message);
  }
  // Every gap the type names is in the list above: a new one must be given
  // its refusal here, knowingly.
  const NAMED: PriceGap["gap"][] = ["unreachable", "no-rate", "no-market", "between-venues", "not-open-yet", "presale", "paired-market", "not-listed", "wrong-network"];
  check("every reason a price can be missing is covered", NAMED.every((g) => gaps.some(([gap]) => gap.gap === g)) && gaps.length === NAMED.length);

  // The asset's own state refuses for good; a moment's trouble says try again.
  const moment = new Set<PriceGap["gap"]>(["unreachable", "no-rate", "between-venues"]);
  for (const [gap] of gaps) {
    const r = gapRefusal(gap);
    check(`"${gap.gap}" ${moment.has(gap.gap) ? "invites another try" : "does not invite another try"}`, (r.status === 503) === moment.has(gap.gap), String(r.status));
  }

  // What the plumbing said about why is never what a person is shown: it can
  // name a node or an address.
  const leaky = gapRefusal({ gap: "unreachable", detail: "https://rpc.example/v2/key-abc123 answered 502" });
  const noRate = gapRefusal({ gap: "no-rate", detail: "feed 0xfeed stale by 412s" });
  check("the reason a node gave is not put in front of a person", !/rpc|key-abc123|502/.test(leaky.message) && !/0xfeed|412/.test(noRate.message), `${leaky.message} | ${noRate.message}`);
}

// ─────────────────────────── The table says what the code does ───────────────────────────
{
  // The table is what the design note and the gate print. It is only worth
  // printing if `assetRefusal` really answers that way, for every asset that
  // belongs to each of its rows.
  const rows: Record<keyof typeof CAPABILITY_TABLE, ResolvedAsset[]> = {
    "sigma-launch": [
      launch({ state: "live" }),
      launch({ state: "graduated" }),
      launch({ chain: "robinhood", evmChainId: 46_630, cluster: null, state: "live" }),
      launch({ chain: "robinhood", evmChainId: 46_630, cluster: null, state: "graduated" }),
    ],
    "paired-launch": [launch({ paired: true }), launch({ paired: true, state: "graduated" }), launch({ chain: "robinhood", evmChainId: 46_630, cluster: null, paired: true })],
    stock: STOCK_CHAINS.map((chain) => stock(chain)),
    "outside-token": [
      { kind: "outside", chain: "solana", address: "Outside1" },
      { kind: "outside", chain: "base", address: "0xoutside" },
    ],
  };
  check("the table has its four rows", JSON.stringify(Object.keys(CAPABILITY_TABLE).sort()) === JSON.stringify(Object.keys(rows).sort()), show(Object.keys(CAPABILITY_TABLE)));
  for (const row of Object.keys(rows) as (keyof typeof CAPABILITY_TABLE)[]) {
    check(`${row}: the table names every kind`, JSON.stringify(Object.keys(CAPABILITY_TABLE[row]).sort()) === JSON.stringify([...ORDER_KINDS].sort()));
    for (const kind of ORDER_KINDS) {
      const said: Capability = CAPABILITY_TABLE[row][kind];
      for (const asset of rows[row]) {
        const does: Capability = assetRefusal(asset, kind) === null ? "ready" : "refused";
        check(`${row}, ${kind}: the table says ${said} and that is what happens (${asset.chain})`, does === said, `${does} on ${show(asset)}`);
      }
    }
  }

  // The table, said the long way, so a change to it is a change made twice.
  const ready = (row: keyof typeof CAPABILITY_TABLE) => ORDER_KINDS.filter((kind) => CAPABILITY_TABLE[row][kind] === "ready").join();
  check("a Sigma launch takes all four kinds", ready("sigma-launch") === ORDER_KINDS.join());
  check("a paired launch takes none", ready("paired-launch") === "");
  check("a stock takes a limit buy and nothing that sells", ready("stock") === "limit-buy");
  check("an outside token takes none", ready("outside-token") === "");
  // Nothing that sells is ever "ready" where nothing can sell.
  check("no table row lets a stock be sold", ORDER_KINDS.filter((kind) => ORDER_SIDE[kind] === "sell").every((kind) => CAPABILITY_TABLE.stock[kind] === "refused"));
}

// ─────────────────────────── A take profit and a stop of a buy's own ───────────────────────────
{
  // They sell, so a buy carries them where a sell order is taken, and nowhere
  // else: there must be no buy that shows a stop which could never sell.
  const assets: ResolvedAsset[] = [
    ...(["live", "graduated", "pending", "failed"] as const).flatMap((state) => [true, false].flatMap((paired) => [true, false].map((mayBuy) => launch({ state, paired, mayBuy })))),
    launch({ chain: "robinhood", evmChainId: 46_630, cluster: null }),
    ...STOCK_CHAINS.flatMap((chain) => [stock(chain), stock(chain, { mayBuy: false })]),
  ];
  const apart = assets.filter((asset) => (exitsRefusal(asset) === null) !== (assetRefusal(asset, "stop-loss") === null && assetRefusal(asset, "take-profit") === null));
  check(`a buy may carry its own exits exactly where a sell order is taken (${assets.length} assets)`, apart.length === 0, show(apart[0]));
  check("on an open launch it may", exitsRefusal(launch()) === null);
  check("on a paired one it may not, and is told why", exitsRefusal(launch({ paired: true }))?.code === "PAIRED_MARKET");
  const said = exitsRefusal(stock("solana"));
  check("on a stock it may not, and the words name the stock", said?.code === "STOCK_SELL_NOT_AVAILABLE" && said.status === 422 && /^Selling NVDAX isn't available .* its buy can't carry a take profit or a stop loss\.$/.test(said.message), show(said));
  check("though the stock's buy itself is taken", assetRefusal(stock("solana"), "limit-buy") === null);
}

console.log(`capability: ${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);

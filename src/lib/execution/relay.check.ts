// The Relay rail, on answers Relay really gave (relay.samples.ts), a pretend Relay that
// hands them out and a pretend Solana (solana/stage.ts).
//
// Which door is asked and with what, what an offer comes to, what a wallet is asked to
// sign for a sale on another network, what becomes of a purchase paid for on Solana once
// its bytes are run, and what Relay's word about an order is taken for. Every way an
// answer could be made to take more, or to bring less, has to end with nothing to sign.
//
// Run: npx tsx src/lib/execution/relay.check.ts

import { PublicKey, SystemProgram, VersionedTransaction } from "@solana/web3.js";
import { TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { decodeFunctionData, encodeFunctionData, erc20Abi, maxUint256 } from "viem";
import { BUY_CASHCAT, SELL_CAKE, SELL_CASHCAT } from "@/lib/execution/relay.samples";
import { amountOf, run } from "@/lib/execution/solana/imitation";
import {
  accountOf,
  chain,
  fresh,
  having,
  held,
  key,
  OWNER,
  raise,
  relay,
  STRANGER,
  TABLE,
  tables,
  u64,
  USDC,
} from "@/lib/execution/solana/stage";
import {
  NoRouteError,
  RoutePreflightUnavailableError,
  UnsafeRouteError,
  type BuiltRoute,
  type RouteQuote,
  type TradeIntent,
} from "@/lib/execution/types";

type Offered = {
  requestId: string;
  steps: { id: string; kind: string; requestId: string; items: { status: string; data: Record<string, unknown> }[] }[];
  fees: { app: { amount: string; amountUsd: string } };
  details: { currencyIn: Said; currencyOut: Said } & Record<string, unknown>;
};
type Said = { currency: { chainId: number; address: string; decimals: number }; amount: string; amountUsd: string };
const copy = (offer: unknown) => structuredClone(offer) as Offered;

/** The same offer the way the new door writes it. */
const flat = ({ requestId, steps, fees, details }: Offered) => ({
  requestId,
  steps: steps.flatMap(({ id, kind, items }) => items.map(({ status, data }) => ({ id, action: "Confirm", description: "", kind, status, data }))),
  fees: { app: { usd: fees.app.amountUsd, amount: fees.app.amount, amountFormatted: "0" } },
  details,
});

const TREASURY = "0xf13cc14ec7441e3ae67bc972595a7e5975f076a8";
const RELAY_ONE = "0x5567954cd026cebfe486062cb75848e0f1c12e58";
const RELAY_TWO = "0xccc88a9d1b4ed6b0eaba998850414b24f1c315be";
const NOBODY = "0x1111111111111111111111111111111111111111";
const SOLANA = 792703809;

/** The order an offer was given for: a coin on another network, for dollars on Solana. */
const sale = (offer: Offered): TradeIntent => {
  const { currencyIn: from, currencyOut: to } = offer.details;
  return {
    userId: "somebody",
    sell: { chain: from.currency.chainId === 56 ? "bsc" : "robinhood", token: from.currency.address, decimals: 18, amountRaw: BigInt(from.amount) },
    buy: { chain: "solana", token: to.currency.address, decimals: 6 },
    slippageBps: 100,
    sender: String(offer.steps[1].items[0].data.from),
    recipient: OWNER.toBase58(),
    railFee: { to: TREASURY, bps: 50 },
  };
};

let passed = 0;
const failed: string[] = [];
const say = (ok: boolean, what: string, got: unknown = "") => {
  if (ok) passed++;
  else failed.push(what);
  const shown = got instanceof Error ? `${got.name}: ${got.message}` : JSON.stringify(got, (_, v) => (typeof v === "bigint" ? `${v}n` : v));
  console.log(`${ok ? "  ok  " : "  FAIL"} ${what}${ok ? "" : `: ${shown}`}`);
};
const same = (a: unknown, b: unknown) => {
  const text = (v: unknown) => JSON.stringify(v, (_, x) => (typeof x === "bigint" ? `${x}n` : x));
  return text(a) === text(b);
};
const ok = (body: unknown) => ({ status: 200, body });

async function main() {
  await raise();
  const noted: string[] = [];
  console.error = console.warn = (...a: unknown[]) => void noted.push(a.map(String).join(" "));
  const { RelayProvider } = await import("@/lib/execution/relay");
  const rail = new RelayProvider();
  const CAKE = copy(SELL_CAKE);
  const CASHCAT = copy(SELL_CASHCAT);

  /* ───────────── whom it asks ───────────── */
  console.log("\nwhich door is asked");
  const refused = (status: number, body: unknown = {}) => ({ status, body });
  const through = async (own: string | null, says: typeof relay.says) => {
    fresh();
    noted.length = 0;
    relay.says = says;
    if (own) process.env.RELAY_API_KEY = own;
    else delete process.env.RELAY_API_KEY;
    const got = await rail.quote(sale(CAKE)).catch((e: Error) => e);
    return { got, way: relay.heard.map((h) => h.path + (h.key ? ` with ${h.key}` : "")).join(", ") };
  };
  const byPath = (answers: Record<string, ReturnType<typeof relay.says>>): typeof relay.says => ({ path }) => answers[path] ?? refused(500);
  const offered = (got: unknown) => (got as RouteQuote | null)?.provider === "RELAY";
  const V3 = "/quote/v3 with K";
  const V2 = "/quote/v2 with K";
  const doors: [string, string | null, typeof relay.says, string, (got: unknown) => boolean][] = [
    ["without a key the open one", null, () => ok(CAKE), "/quote", offered],
    ["with a key the new one, and no other", "K", () => ok(flat(CAKE)), V3, offered],
    ["a key with a space behind it is that key", "K ", () => ok(flat(CAKE)), V3, offered],
    ["the one behind it where the new one takes the question in another form", "K", byPath({ "/quote/v3": refused(400, { errorCode: "INVALID_REQUEST_PARAMS", message: "must NOT have additional properties" }), "/quote/v2": ok(CAKE) }), `${V3}, ${V2}`, offered],
    ["and where it answers in a form nobody here knows", "K", byPath({ "/quote/v3": ok({ orders: [] }), "/quote/v2": ok(CAKE) }), `${V3}, ${V2}`, offered],
    ["the open one for a key that is refused", "K", byPath({ "/quote/v3": refused(401), "/quote/v2": refused(403), "/quote": ok(CAKE) }), `${V3}, ${V2}, /quote`, offered],
    ["the next one where one is closed", "K", byPath({ "/quote/v3": refused(404), "/quote/v2": refused(410), "/quote": ok(CAKE) }), `${V3}, ${V2}, /quote`, offered],
    ["all closed: nobody answered", "K", () => refused(404), `${V3}, ${V2}, /quote`, (got) => got === null],
    ["a coin it does not do is an answer, and no other door is asked", "K", () => refused(400, { errorCode: "UNSUPPORTED_CURRENCY", message: "Unsupported currency" }), V3, (got) => got instanceof NoRouteError && got.railMessage === "Unsupported currency"],
    ["so is a coin it doesn't know", null, () => refused(404, { errorCode: "INVALID_INPUT_CURRENCY", message: "Not found" }), "/quote", (got) => got instanceof NoRouteError],
    ["asked too often: nobody answered", null, () => refused(429, { errorCode: "RATE_LIMITED" }), "/quote", (got) => got === null],
    ["out of order: nobody answered", "K", () => refused(502, "<html>"), V3, (got) => got === null],
    ["no line at all: nobody answered", "K", () => "nothing", V3, (got) => got === null],
    ["an answer without a figure is no offer", null, () => ok({ steps: [], details: { currencyOut: {} } }), "/quote", (got) => got === null],
  ];
  for (const [what, own, says, want, right] of doors) {
    const { got, way } = await through(own, says);
    say(way === want && right(got), what, { way, got });
  }
  await through("K", () => refused(404));
  say(noted.length === 3 && noted.every((n) => /is closed$/.test(n)), "a closed door is written down each time", noted);
  await through("SECRET", byPath({ "/quote/v3": refused(401), "/quote/v2": refused(401), "/quote": ok(CAKE) }));
  say(noted.length === 2 && !noted.join().includes("SECRET"), "a refused key is written down without the key", noted);
  delete process.env.RELAY_API_KEY;

  /* ───────────── with what ───────────── */
  console.log("\nwhat it is asked");
  const heard = async (o: TradeIntent, offer: unknown) => {
    fresh();
    relay.says = () => ok(offer);
    await rail.quote(o);
    return relay.heard[0].body;
  };
  const BUY: TradeIntent = {
    userId: "somebody",
    sell: { chain: "solana", token: USDC.toBase58(), decimals: 6, amountRaw: 25_000_000n },
    buy: { chain: "robinhood", token: BUY_CASHCAT.details.currencyOut.currency.address, decimals: 18 },
    slippageBps: 2_000,
    sender: OWNER.toBase58(),
    recipient: NOBODY,
  };
  const sold = sale(CAKE);
  let body = await heard(sold, CAKE);
  say(
    same(body, {
      user: sold.sender, recipient: OWNER.toBase58(), refundTo: sold.sender, originChainId: 56, destinationChainId: SOLANA,
      originCurrency: sold.sell.token, destinationCurrency: USDC.toBase58(), amount: "16000000000000000000", tradeType: "EXACT_INPUT",
      slippageTolerance: "100", appFees: [{ recipient: TREASURY, fee: "50" }],
    }),
    "a sale: so much of this coin, dollars to their wallet on Solana, what fails back to the one that sold, our fee out of it", body
  );
  body = await heard({ ...BUY, topUpMicroUsd: 100_000n }, BUY_CASHCAT);
  say(
    same(body, {
      user: OWNER.toBase58(), recipient: NOBODY, refundTo: OWNER.toBase58(), originChainId: SOLANA, destinationChainId: 4663,
      originCurrency: USDC.toBase58(), destinationCurrency: BUY.buy.token, amount: "25000000", tradeType: "EXACT_INPUT",
      slippageTolerance: "2000", topupGas: true, topupGasAmount: "100000",
    }),
    "a purchase with ten cents of the network's own coin along", body
  );
  body = await heard(BUY, BUY_CASHCAT);
  say(!("appFees" in body) && !("topupGas" in body) && !("topupGasAmount" in body), "one without either asks for neither", body);

  /* ───────────── what an offer comes to ───────────── */
  console.log("\nwhat an offer comes to, in both forms");
  const price = async (o: TradeIntent, offer: unknown) => {
    fresh();
    relay.says = () => ok(offer);
    return rail.quote(o);
  };
  const figures: [string, TradeIntent, Offered, Partial<RouteQuote>][] = [
    ["16 CAKE", sold, CAKE, { estimatedOutRaw: 23_290_057n, outUsdMicro: 23_283_978n, inUsdMicro: 23_578_374n, requiredInRaw: 16n * 10n ** 18n, buyDecimals: 6, railFeeMicroUsd: 117_719n, feesMicroUsd: 176_677n, netMicroUsd: -176_677n, costBps: 74, estLatencyMs: 1_000 }],
    ["500 CASHCAT", sale(CASHCAT), CASHCAT, { estimatedOutRaw: 24_967_864n, outUsdMicro: 24_962_121n, railFeeMicroUsd: 126_081n, feesMicroUsd: 152_890n, costBps: 60 }],
    ["$25 of CASHCAT, its ten cents along", { ...BUY, topUpMicroUsd: 100_000n }, copy(BUY_CASHCAT), { buyDecimals: 18, railFeeMicroUsd: undefined, requiredInRaw: 25_000_000n, costBps: 65 }],
  ];
  for (const [what, o, offer, want] of figures) {
    for (const [form, said] of [["", offer], [", written the new way", flat(offer)]] as const) {
      const got = await price(o, said);
      const off = Object.entries(want).filter(([k, v]) => got?.[k as keyof RouteQuote] !== v).map(([k]) => `${k} ${String(got?.[k as keyof RouteQuote])}`);
      say(off.length === 0, `${what}${form}`, off);
    }
  }
  for (const [what, edit] of [
    ["what goes in", (o: Offered) => delete (o.details.currencyIn as Partial<Said>).amountUsd],
    ["what comes out", (o: Offered) => delete (o.details.currencyOut as Partial<Said>).amountUsd],
  ] as const) {
    const odd = copy(CAKE);
    edit(odd);
    say((await price(sold, odd)) === null, `an offer that does not say what ${what.replace("what ", "")} is worth is none`);
  }

  /* ───────────── a sale on another network ───────────── */
  console.log("\nwhat is signed for a sale on another network");
  const attempt = async (o: TradeIntent, offer: unknown): Promise<BuiltRoute | Error> => {
    const quote = await price(o, offer);
    return quote ? rail.build(o, quote).catch((e: Error) => e) : new Error("no quote");
  };
  for (const [what, offer, chainId] of [["16 CAKE on BNB", CAKE, 56], ["500 CASHCAT on Robinhood", CASHCAT, 4663]] as const) {
    const o = sale(offer);
    for (const said of [offer, flat(offer)]) {
      const r = (await attempt(o, said)) as BuiltRoute;
      const [allow, order] = r.calls ?? [];
      const may = allow && decodeFunctionData({ abi: erc20Abi, data: allow.data });
      say(
        r.calls?.length === 2 &&
          allow.to === o.sell.token && may.functionName === "approve" && same(may.args, [erc20Checksum(RELAY_ONE), o.sell.amountRaw]) &&
          order.to === RELAY_ONE && order.data === offer.steps[1].items[0].data.data && r.payload === order.data &&
          r.calls.every((c) => c.value === "0" && c.chainId === chainId && Number(c.gas) > 21_000),
        `${what}: leave to take exactly that many, and the order${said === offer ? "" : " (written the new way)"}`, r
      );
      say(
        r.kind === "evm-tx" && r.providerOrderId === offer.requestId && r.actualInRaw === o.sell.amountRaw && r.lastValidBlockHeight === null &&
          r.minReceiveRaw === (BigInt(offer.details.currencyOut.amount) * 99n) / 100n && relay.heard.length === 1,
        "  under its number, for what was sold, with its floor, and Relay was asked once", r
      );
    }
  }
  const approve = (spender: string, n: bigint) => encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [spender as `0x${string}`, n] });
  const give = (to: string, n: bigint) => encodeFunctionData({ abi: erc20Abi, functionName: "transfer", args: [to as `0x${string}`, n] });
  const ALL = sold.sell.amountRaw;
  type Edit = (o: Offered, allow: Record<string, unknown>, order: Record<string, unknown>) => unknown;
  const edited = (edit: Edit) => {
    const o = copy(CAKE);
    edit(o, o.steps[0].items[0].data, o.steps[1].items[0].data);
    return o;
  };
  const fine: [string, Edit, number][] = [
    ["leave was given before: the order alone", (o) => o.steps.shift(), 1],
    ["another contract of Relay's, with the leave for it", (_, a, d) => { d.to = RELAY_TWO; a.data = approve(RELAY_TWO, ALL); }, 2],
    ["capital letters in the addresses", (_, a, d) => { a.to = String(a.to).toUpperCase().replace("0X", "0x"); d.to = erc20Checksum(RELAY_ONE); d.from = erc20Checksum(String(d.from)); }, 2],
    ["it does not repeat whose wallet it is", (_, a, d) => { delete a.from; delete d.from; }, 2],
    ["it does not say what it takes", (_, a, d) => { delete a.gas; delete d.gas; }, 2],
  ];
  for (const [what, edit, n] of fine) {
    const r = await attempt(sold, edited(edit));
    say(!(r instanceof Error) && r.calls?.length === n, what, r);
  }
  const taking: [string, Edit][] = [
    ["the order goes to somebody else's contract", (_, a, d) => { d.to = NOBODY; a.data = approve(NOBODY, ALL); }],
    ["the leave is for somebody else", (_, a) => { a.data = approve(NOBODY, ALL); }],
    ["the leave is for another contract of Relay's than the order's", (_, a) => { a.data = approve(RELAY_TWO, ALL); }],
    ["the leave is for one more than is sold", (_, a) => { a.data = approve(RELAY_ONE, ALL + 1n); }],
    ["the leave is for all there will ever be", (_, a) => { a.data = approve(RELAY_ONE, maxUint256); }],
    ["the leave is for another coin", (_, a) => { a.to = CASHCAT.details.currencyIn.currency.address; }],
    ["the coins are simply sent away", (_, a) => { a.data = give(RELAY_ONE, ALL); }],
    ["something hangs behind the leave", (_, a) => { a.data = `${String(a.data)}00`; }],
    ["a third thing is to be signed", (o) => o.steps.unshift(structuredClone(o.steps[0]))],
    ["and one behind the order", (o) => o.steps.push(structuredClone(o.steps[1]))],
    ["the order takes BNB along", (_, _a, d) => { d.value = "1"; }],
    ["the leave takes BNB along", (_, a) => { a.value = "1000000000000000000"; }],
    ["the order is for another network", (_, _a, d) => { d.chainId = 1; }],
    ["the leave is for another network", (_, a) => { a.chainId = 8453; }],
    ["it does not say for which network", (_, _a, d) => { delete d.chainId; }],
    ["it is for somebody else's wallet", (_, _a, d) => { d.from = NOBODY; }],
    ["it wants a signature under something else", (o) => { o.steps[1].kind = "signature"; }],
    ["the order is empty", (_, _a, d) => { d.data = "0x"; }],
    ["the order has no contents", (_, _a, d) => { delete d.data; }],
    ["the order's contents are half a byte short", (_, _a, d) => { d.data = String(d.data).slice(0, -1); }],
    ["only the leave, and no order", (o) => o.steps.pop()],
    ["nothing to sign", (o) => { o.steps = []; }],
    ["it says that more is sold than was ordered", (o) => { o.details.currencyIn.amount = String(ALL + 1n); }],
    ["and has leave given for that", (o, a) => { o.details.currencyIn.amount = String(ALL + 1n); a.data = approve(RELAY_ONE, ALL + 1n); }],
  ];
  for (const [what, edit] of taking) {
    for (const how of [(o: Offered): unknown => o, flat]) {
      const r = await attempt(sold, how(edited(edit)));
      say(r instanceof UnsafeRouteError, `refused: ${what}${how === flat ? " (written the new way)" : ""}`, r);
    }
  }

  /* ───────────── an offer that got old ───────────── */
  console.log("\nan offer that got old");
  const later = async (ms: number, then: typeof relay.says) => {
    const quote = (await price(sold, CAKE))!;
    (quote.payload as { at: number }).at -= ms;
    relay.says = then;
    return rail.build(sold, quote).catch((e: Error) => e);
  };
  const pays = (share: bigint) => () => {
    const o = copy(CAKE);
    o.details.currencyOut.amount = String((BigInt(CAKE.details.currencyOut.amount) * share) / 1_000n);
    o.requestId = "0xnew";
    return ok(o);
  };
  let r = await later(10_000, pays(900n));
  say(!(r instanceof Error) && relay.heard.length === 1 && r.providerOrderId === CAKE.requestId, "ten seconds on it still stands", r);
  r = await later(16_000, pays(995n));
  say(!(r instanceof Error) && relay.heard.length === 2 && r.providerOrderId === "0xnew" && r.minReceiveRaw === (((23_290_057n * 995n) / 1_000n) * 99n) / 100n, "after that it is asked for again, and the new one is signed", r);
  r = await later(16_000, pays(980n));
  say(r instanceof UnsafeRouteError, "not if it brings less than was said", r);
  r = await later(16_000, () => refused(400, { message: "No routes found" }));
  say(r instanceof UnsafeRouteError && /No routes found/.test(r.message), "nor if there is none any more", r);
  r = await later(16_000, () => refused(503));
  say(r instanceof RoutePreflightUnavailableError, "no answer says nothing about the offer", r);

  /* ───────────── a purchase on another network, paid for on Solana ───────────── */
  console.log("\na purchase on another network, with our fee inside");
  const VAULT = key();
  const FEE = 125_000n;
  type Ix = { programId: string; keys: { pubkey: string; isSigner: boolean; isWritable: boolean }[]; data: string };
  const byOwner = (k: PublicKey, flags = "") => ({ pubkey: k.toBase58(), isSigner: flags.includes("s"), isWritable: flags.includes("w") });
  /** What Relay had a wallet sign on 2027-01-01, for this one and this many dollars. */
  const bytesFor = (raw: bigint, edit: (list: Ix[], data: Record<string, unknown>) => unknown = () => {}) => {
    const o = copy(BUY_CASHCAT);
    const { data } = o.steps[0].items[0];
    const list = data.instructions as Ix[];
    const [deposit] = list;
    deposit.keys[1] = byOwner(OWNER, "sw");
    deposit.keys[2] = byOwner(OWNER);
    deposit.keys[5] = byOwner(accountOf(USDC), "w");
    deposit.keys[6] = byOwner(VAULT, "w");
    deposit.data = deposit.data.slice(0, 16) + u64(raw).toString("hex") + deposit.data.slice(32);
    data.addressLookupTableAddresses = [TABLE.toBase58()];
    edit(list, data);
    return o;
  };
  const buys = async (offer: Offered, o: { usd?: bigint; fee?: boolean } = { usd: 200_000_000n }) => {
    const own = having([accountOf(USDC), held(USDC, o.usd ?? 100_000_000n)], [VAULT, held(USDC, 7n, { owner: key() })]);
    const quote = await price(BUY, offer);
    chain.world = own;
    const route = await rail.build(BUY, quote!, o.fee === false ? {} : { fee: { raw: FEE, treasury: STRANGER } }).catch((e: Error) => e);
    if (route instanceof Error) return route;
    const done = run(own, VersionedTransaction.deserialize(Buffer.from(route.payload.slice(2), "hex")), tables());
    const more = (k: PublicKey) => amountOf(done.after.get(k.toBase58())) - amountOf(own.get(k.toBase58()));
    return { route, err: done.err, wallet: more(accountOf(USDC)), relay: more(VAULT), ours: more(accountOf(USDC, STRANGER)) };
  };
  let b = await buys(bytesFor(25_000_000n));
  say(!(b instanceof Error) && b.err === null && b.wallet === -25_125_000n && b.relay === 25_000_000n && b.ours === FEE && !!b.route.fee && "carried" in b.route.fee, "$25 for the order and 12.5 cents for us, in one transaction", b);
  say(!(b instanceof Error) && b.route.kind === "solana-tx" && b.route.actualInRaw === 25_000_000n && b.route.lastValidBlockHeight === 5_150n && b.route.providerOrderId === BUY_CASHCAT.requestId, "  filed under Relay's number, and it lives as long as its block", b);
  b = await buys(bytesFor(25_000_000n), { fee: false });
  say(!(b instanceof Error) && b.err === null && b.wallet === -25_000_000n && b.ours === 0n && b.route.fee === null, "no fee asked for, none taken", b);
  b = await buys(bytesFor(25_000_000n), { usd: 25_050_000n });
  say(!(b instanceof Error) && b.err === null && b.wallet === -25_000_000n && !!b.route.fee && "booked" in b.route.fee && b.route.fee.booked === "payer_short_of_fee", "the dollars cover the order and not the fee: it goes ahead without", b);
  const SPL = TOKEN_PROGRAM_ID.toBase58();
  const fivefold = bytesFor(125_000_000n);
  fivefold.details.currencyIn.amount = "125000000";
  const wrong: [string, Offered][] = [
    ["it makes a bigger order of it, in word and deed", fivefold],
    ["it takes a cent more than the order", bytesFor(25_010_000n)],
    ["it takes our fee's worth more", bytesFor(25_125_000n)],
    ["a second payment hangs behind it", bytesFor(25_000_000n, (list) => list.push({ programId: SPL, keys: [byOwner(accountOf(USDC), "w"), byOwner(VAULT, "w"), byOwner(OWNER, "s")], data: Buffer.concat([Buffer.from([3]), u64(1_000_000n)]).toString("hex") }))],
    ["leave to take the rest later", bytesFor(25_000_000n, (list) => list.push({ programId: SPL, keys: [byOwner(accountOf(USDC), "w"), byOwner(VAULT), byOwner(OWNER, "s")], data: Buffer.concat([Buffer.from([4]), u64(75_000_000n)]).toString("hex") }))],
    ["half a SOL goes along", bytesFor(25_000_000n, (list) => list.push({ programId: SystemProgram.programId.toBase58(), keys: [byOwner(OWNER, "sw"), byOwner(VAULT, "w")], data: Buffer.concat([Buffer.from([2, 0, 0, 0]), u64(500_000_000n)]).toString("hex") }))],
    ["its bytes are written in another way", bytesFor(25_000_000n, (list) => { list[0].data = `0x${list[0].data}`; })],
    ["there is nothing in it", bytesFor(25_000_000n, (list) => list.splice(0))],
    ["it leans on a table that is not there", bytesFor(25_000_000n, (_, data) => { data.addressLookupTableAddresses = [key().toBase58()]; })],
  ];
  for (const [what, offer] of wrong) {
    const got = await buys(offer);
    say(got instanceof UnsafeRouteError, `refused: ${what}`, got);
  }

  /* ───────────── what became of an order ───────────── */
  console.log("\nwhat became of an order");
  const now = Date.now();
  const words: [string, ReturnType<typeof relay.tells>, Record<string, unknown>][] = [
    ["nobody has paid for it yet", ok({ status: "waiting", quoteCreatedAt: now, revertReason: null }), { state: "BRIDGE_PENDING" }],
    ["the payment is being looked at", ok({ status: "depositing" }), { state: "BRIDGE_PENDING" }],
    ["it is being carried out", ok({ status: "pending", inTxHashes: ["in"] }), { state: "BRIDGE_PENDING" }],
    ["it has been handed in", ok({ status: "submitted", txHashes: ["out"] }), { state: "BRIDGE_PENDING" }],
    ["paid out", ok({ status: "success", inTxHashes: ["in"], txHashes: ["a", "b"], updatedAt: now }), { state: "FILLED", destTxId: "b", destTxIds: ["a", "b"], filledRaw: null }],
    ["paid out a moment ago, and not named yet", ok({ status: "success", txHashes: [], updatedAt: now - 5_000 }), { state: "DEST_PENDING" }],
    ["paid out, and a minute later still not named", ok({ status: "success", updatedAt: now - 61_000 }), { state: "FILLED", destTxId: null }],
    ["given back", ok({ status: "refund", failReason: "SLIPPAGE", txHashes: ["back"] }), { state: "REFUNDED" }],
    ["it failed, and nothing is said about the money", ok({ status: "failure", failReason: "SLIPPAGE", refundFailReason: null }), { state: "BRIDGE_PENDING" }],
    ["it failed, and that is not a reason", ok({ status: "failure", refundFailReason: "N/A" }), { state: "BRIDGE_PENDING" }],
    ["it failed, and could not be given back", ok({ status: "failure", refundFailReason: "INSUFFICIENT_FUNDS" }), { state: "FAILED" }],
    ["a word nobody here knows", ok({ status: "teleported" }), { state: "BRIDGE_PENDING" }],
    ["no word", ok({}), { state: "BRIDGE_PENDING" }],
    ["the office is closed", refused(503), { state: "BRIDGE_PENDING" }],
    ["it is not even an answer", ok("<html>"), { state: "BRIDGE_PENDING" }],
    ["no line", "nothing", { state: "BRIDGE_PENDING" }],
  ];
  for (const [what, said, want] of words) {
    const about: string[] = [];
    relay.tells = (order) => (about.push(order), said);
    const got = (await rail.status("0xorder&x=1")) as Record<string, unknown>;
    say(Object.entries(want).every(([k, v]) => same(got[k], v)) && same(about, ["0xorder&x=1"]), `${what}: ${want.state}`, { got, about });
  }

  console.log(`\n${passed} passed, ${failed.length} failed`);
  for (const f of failed) console.log(`  FAILED: ${f}`);
  process.exit(failed.length ? 1 : 0);
}

/** An address the way a wallet shows it, with its capitals. */
function erc20Checksum(address: string): `0x${string}` {
  return decodeFunctionData({ abi: erc20Abi, data: encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [address as `0x${string}`, 0n] }) }).args[0] as `0x${string}`;
}

main().catch((e) => {
  console.log(e);
  process.exit(1);
});

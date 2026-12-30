// Self-check for the judges that decide whether a trade is an order's fill
// (evidenceMatch.ts), and for the readers that bring them their trades
// (evidence.ts, evidenceSolana.ts, evidenceEvm.ts, evidenceStock.ts).
// Run:
//   npx tsx src/lib/orders/server/evidenceMatch.check.ts
// NO NETWORK, NO DATABASE, NO KEY. Every transaction, receipt and rail record
// below is built by hand.
//
// ── A. THE JUDGES, called directly ──
// The order of each part is the order of the judge it checks: what is known
// not to be a fill first, then the real fills, then what is NOT THIS ORDER'S
// FILL: another account's trade, another token's, one from before the slide,
// or something that is no trade at all. Then how much each trade was, and a
// search's walk over the trades it found.
//
// ── B. WHAT THE JUDGES ASSUME, held against its source ──
// Files of this repository read as text: the programs' built interface files,
// the token contracts, the rail's list of states, and the readers' own code.
//
// ── C. THE READERS THEMSELVES ──
// Loaded with the database, the two chains and the coins' rates swapped for
// stand-ins kept in this file's memory (the house pattern: prismaStore.check.ts).
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import bs58 from "bs58";
import { orderWithin } from "@/lib/execution/allIn";
import { BPS_DENOMINATOR, FEE_TIERS, computeCrossChainFeeMicroUsd } from "@/lib/launchpad/fees";
import {
  FILL_DISCOVER_SKEW_MS,
  FILL_EVIDENCE_SKEW_MS,
  FILL_SHOWN_WITHIN_MS,
  FOUND_BUY_MAX_RATIO,
  FOUND_BUY_MIN_RATIO,
  FOUND_TRADE_SHARE_PART,
  FOUND_TRADE_SHARE_POINTS,
  MAX_ORDER_USD,
  MIN_ORDER_USD,
  TRANSFER_CUT_MOST,
} from "../constants";
import type { EvidenceOrder, EvidenceResult, MetTrade, TradeVerdict } from "../ports";
import { sellsAll } from "../exits";
import { robinhoodCurveSpotEth } from "../spot";
import type { TradeSize } from "../types";
import {
  NOT_RULED_OUT,
  SWAP_EVENT_NAME,
  TRADE_EVENT_NAME,
  firstTaken,
  forSearch,
  isBehind,
  judgeEvmLaunchReceipt,
  judgeSolanaLaunchTx,
  judgeStockCandidates,
  judgeStockIntent,
  ownRecorded,
  quoteInUsd,
  stockIntentNames,
  type AcceptTrade,
  type EvmCurveTradeLog,
  type EvmLaunchJudgeArgs,
  type EvmPoolSwapLog,
  type EvmTransferLog,
  type SolanaLaunchJudgeArgs,
  type SolanaTokenBalanceLike,
  type SolanaTransactionLike,
  type StockIntentLike,
} from "./evidenceMatch";

let pass = 0;
let fail = 0;
/** A scene that waits for something that never comes would end this file in the
 *  middle, with nothing said and no error. */
let last = "nothing";
let finished = false;
process.on("exit", () => {
  if (finished) return;
  console.error(`FAIL the check stopped in the middle, after: ${last}`);
  process.exitCode = 1;
});
function check(name: string, ok: boolean, detail = "") {
  last = name;
  if (ok) pass += 1;
  else {
    fail += 1;
    console.error(`FAIL ${name}${detail ? `: ${detail}` : ""}`);
  }
}

/** An answer as text, for a failure's detail (JSON has no word for a bigint). */
const show = (v: unknown) => JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? `${x}n` : x));
const whyOf = (r: EvidenceResult): string => (r.state === "rejected" || r.state === "unavailable" ? r.why : "");

/** The answer is this state, and (when asked) says why in these words. */
function is(name: string, r: EvidenceResult, state: EvidenceResult["state"], why?: RegExp) {
  check(name, r.state === state && (why === undefined || why.test(whyOf(r))), show(r));
}
/** The answer is a fill, and says exactly this much was traded. What was left
 *  is the rest of what was sold, unless the scene says otherwise. */
function sized(name: string, r: EvidenceResult, want: Omit<TradeSize, "shareLeft">, left = want.shareSold === null ? null : 1 - want.shareSold) {
  const got = r.state === "confirmed" ? r.size : null;
  const rest = got?.shareLeft ?? null;
  check(
    name,
    !!got &&
      got.usd === want.usd &&
      got.tokens === want.tokens &&
      got.shareSold === want.shareSold &&
      (want.coins === undefined || got.coins === want.coins) &&
      (left === null ? rest === null : rest !== null && Math.abs(rest - left) < 1e-12),
    show([r, left])
  );
}
/** The answer turns the trade down, and says whether one went through all the
 *  same (the owner is warned before a second slide only then). */
function turnedDown(name: string, r: EvidenceResult, traded: boolean, why: RegExp) {
  check(name, r.state === "rejected" && why.test(r.why) && (r.traded === true) === traded, show(r));
}
/** All of it was read, trades went through, and none is this order's size: the
 *  order is let go, and its owner is warned. */
const passedOver = (name: string, r: EvidenceResult) => turnedDown(name, r, true, /another size, or fits another order better/);
/** Nothing is concluded, and nobody slides on top of it: a trade is there. */
const heldUp = (name: string, r: EvidenceResult, why = /./) =>
  check(name, r.state === "unavailable" && r.maybe === true && why.test(r.why), show(r));

// The service's own two tests of a found trade's size (service.ts `fitOf`):
// a buy that spent this many dollars, or a sale of this percent of a holding.
type Figures = Omit<TradeSize, "shareLeft">;
const fitsUsd = (usd: number) => (size: Figures | null) =>
  size !== null && size.usd !== null && size.usd >= usd * FOUND_BUY_MIN_RATIO && size.usd <= usd * FOUND_BUY_MAX_RATIO;
const fitsPct = (pct: number) => (size: Figures | null) =>
  size !== null &&
  size.shareSold !== null &&
  Math.abs(size.shareSold * 100 - pct) <= Math.min(FOUND_TRADE_SHARE_POINTS, pct * FOUND_TRADE_SHARE_PART);
// And as a search is handed them, for an owner with this one order: a size
// nobody could read is not "another size".
const asked =
  (fits: (size: TradeSize | null) => boolean, known: (size: TradeSize) => boolean): AcceptTrade =>
  async ({ size }) =>
    size === null || !known(size) ? "unclear" : fits(size) ? "take" : "unlikely";
const worth = (usd: number): AcceptTrade => asked(fitsUsd(usd), (size) => size.usd !== null);
const share = (pct: number): AcceptTrade => asked(fitsPct(pct), (size) => size.shareSold !== null);

/** When the slide was accepted, and the earliest a trade may be and still be
 *  its trade. Milliseconds. */
const SLID = 1_800_000_000_000;
const EARLIEST = SLID - FILL_EVIDENCE_SKEW_MS;

// ═════════════════════════════ a Sigma launch on Solana ═════════════════════════════

/** A made-up address: thirty-two bytes of one value, spelled as Solana spells
 *  a key. Zero would be the System Program's own address, so it is not used. */
const key = (n: number): string => bs58.encode(Buffer.alloc(32, n));
const SYSTEM = "11111111111111111111111111111111";
const LAUNCHPAD = key(1);
const DEX = key(2);
const TOKEN_PROGRAM = key(3);
const BUDGET_PROGRAM = key(4);
const ANOTHER_PROGRAM = key(5);
const HOOK_PROGRAM = key(6);
const ROUTER_PROGRAM = key(7);
const MINT = key(10);
const OTHER_MINT = key(11);
const POOL = key(12);
const OTHER_POOL = key(13);
const CURVE_VAULT = key(14);
const OWNER = key(20);
const OWNER_2 = key(21);
const STRANGER = key(30);
const STRANGER_2 = key(31);

const solOrder = (side: "buy" | "sell", over: Partial<EvidenceOrder> = {}): EvidenceOrder => ({
  id: "order-1",
  userId: "user-1",
  assetKind: "launch",
  chain: "solana",
  evmChainId: null,
  cluster: "devnet",
  address: MINT,
  side,
  fillStartedAt: SLID,
  ...over,
});

// ── Building a log as the chain writes one ──
/** One call of a program: the chain's own two brackets around what it said. */
function call(program: string, inside: string[] = [], depth = 1): string[] {
  return [
    `Program ${program} invoke [${depth}]`,
    ...inside,
    `Program ${program} consumed 4242 of 200000 compute units`,
    `Program ${program} success`,
  ];
}
/** What a trade moved: lamports on one side, tokens on the other. */
type Moved = { lamports: bigint; tokens: bigint };
const FIVE_FOR_ONE_SOL: Moved = { lamports: 1_000_000_000n, tokens: 5_000_000n };
const THREE_FOR_HALF_A_SOL: Moved = { lamports: 500_000_000n, tokens: 3_000_000n };
/** A venue's event as it is logged: the event's name, the asset, the trader,
 *  the side, then the figures that follow in the program's own layout. */
function eventLine(name: readonly number[], asset: string, trader: string, buy: boolean | number, amounts: readonly bigint[]): string {
  const bytes = Buffer.alloc(8 + 32 + 32 + 1 + 8 * 6);
  Buffer.from(name).copy(bytes, 0);
  Buffer.from(bs58.decode(asset)).copy(bytes, 8);
  Buffer.from(bs58.decode(trader)).copy(bytes, 40);
  bytes[72] = typeof buy === "number" ? buy : buy ? 1 : 0;
  amounts.forEach((a, i) => bytes.writeBigUInt64LE(a, 73 + 8 * i));
  return `Program data: ${bytes.toString("base64")}`;
}
/** The launchpad writes the SOL side first, whichever way the trade went. */
const tradeEvent = (mint: string, trader: string, buy: boolean | number, m: Moved = FIVE_FOR_ONE_SOL) =>
  eventLine(TRADE_EVENT_NAME, mint, trader, buy, [m.lamports, m.tokens]);
/** The pool writes what went in, then what came out. */
const swapEvent = (pool: string, trader: string, buy: boolean | number, m: Moved = FIVE_FOR_ONE_SOL) =>
  eventLine(SWAP_EVENT_NAME, pool, trader, buy, buy ? [m.lamports, m.tokens] : [m.tokens, m.lamports]);

/** The launchpad's buy or sell as it logs: the token program moves the
 *  tokens from inside it, then the launchpad records the trade. */
const curveTradeLog = (mint: string, trader: string, buy: boolean, m?: Moved): string[] => [
  ...call(BUDGET_PROGRAM),
  ...call(LAUNCHPAD, [
    `Program log: Instruction: ${buy ? "Buy" : "Sell"}`,
    ...call(TOKEN_PROGRAM, ["Program log: Instruction: TransferChecked"], 2),
    tradeEvent(mint, trader, buy, m),
  ]),
];
/** ... whose record ends before its amounts. */
const bareLog = (buy: boolean): string[] => {
  const said = Buffer.from(tradeEvent(MINT, OWNER, buy).slice("Program data: ".length), "base64").subarray(0, 73);
  return call(LAUNCHPAD, [`Program data: ${said.toString("base64")}`]);
};
const poolSwapLog = (pool: string, trader: string, buy: boolean, m?: Moved): string[] => [
  ...call(BUDGET_PROGRAM),
  ...call(DEX, [
    "Program log: Instruction: Swap",
    ...call(TOKEN_PROGRAM, ["Program log: Instruction: TransferChecked"], 2),
    swapEvent(pool, trader, buy, m),
  ]),
];

// ── Building a transaction as the chain returns one ──
interface TokenMove {
  mint: string;
  owner?: string;
  /** Raw amounts before and after; null is "no such account then". */
  pre: string | null;
  post: string | null;
  /** Six unless said; null is a node that left them out. */
  decimals?: number | null;
}
interface TxSpec {
  /** Seconds; null is "no time yet". */
  blockTime?: number | null;
  err?: unknown;
  /** The accounts that signed. The first pays the network fee. */
  signers?: string[];
  /** Lamports before and after, by account. */
  lamports?: Record<string, [number, number]>;
  fee?: number;
  /** The programs called at the top, and from inside those. */
  programs?: string[];
  inner?: string[];
  logs?: string[] | null;
  tokens?: TokenMove[];
  noMeta?: boolean;
  /** Hand the keys over as the chain library does: objects, not text. */
  keyObjects?: boolean;
}

function tx(spec: TxSpec): SolanaTransactionLike {
  const signers = spec.signers ?? [OWNER];
  const lamports = spec.lamports ?? {};
  const fee = spec.fee ?? 5_000;
  const others = Object.keys(lamports).filter((k) => !signers.includes(k));
  const accounts = [...signers, ...others];
  const wrap = (k: string) => (spec.keyObjects ? { toBase58: () => k } : k);
  const balances = (list: TokenMove[], which: "pre" | "post"): SolanaTokenBalanceLike[] =>
    list
      .filter((t) => t[which] !== null)
      .map((t) => ({
        mint: t.mint,
        ...(t.owner === undefined ? {} : { owner: t.owner }),
        uiTokenAmount: { amount: t[which] as string, ...(t.decimals === null ? {} : { decimals: t.decimals ?? 6 }) },
      }));
  const tokens = spec.tokens ?? [];
  return {
    blockTime: spec.blockTime === undefined ? SLID / 1000 + 5 : spec.blockTime,
    transaction: {
      message: {
        accountKeys: accounts.map((k) => ({ pubkey: wrap(k), signer: signers.includes(k) })),
        instructions: (spec.programs ?? [BUDGET_PROGRAM, LAUNCHPAD]).map((p) => ({ programId: wrap(p) })),
      },
    },
    meta: spec.noMeta
      ? null
      : {
          err: spec.err ?? null,
          fee,
          preBalances: accounts.map((k) => lamports[k]?.[0] ?? 1_000_000_000),
          postBalances: accounts.map((k) => lamports[k]?.[1] ?? 1_000_000_000),
          preTokenBalances: balances(tokens, "pre"),
          postTokenBalances: balances(tokens, "post"),
          innerInstructions: spec.inner ? [{ instructions: spec.inner.map((p) => ({ programId: wrap(p) })) }] : [],
          logMessages: spec.logs === undefined ? [] : spec.logs,
        },
  };
}

/** The owner buys five tokens' worth on the curve for one SOL: its first buy,
 *  so its token account is opened by the trade. */
const curveBuy = (over: TxSpec = {}): SolanaTransactionLike =>
  tx({
    lamports: { [OWNER]: [5_000_000_000, 3_999_995_000] },
    inner: [TOKEN_PROGRAM],
    logs: curveTradeLog(MINT, OWNER, true),
    tokens: [
      { mint: MINT, owner: OWNER, pre: null, post: "5000000" },
      { mint: MINT, owner: CURVE_VAULT, pre: "900000000", post: "895000000" },
    ],
    ...over,
  });
/** The owner sells three of the five back to the curve for half a SOL. */
const curveSell = (over: TxSpec = {}): SolanaTransactionLike =>
  tx({
    lamports: { [OWNER]: [1_000_000_000, 1_499_995_000] },
    inner: [TOKEN_PROGRAM],
    logs: curveTradeLog(MINT, OWNER, false, THREE_FOR_HALF_A_SOL),
    tokens: [
      { mint: MINT, owner: OWNER, pre: "5000000", post: "2000000" },
      { mint: MINT, owner: CURVE_VAULT, pre: "895000000", post: "898000000" },
    ],
    ...over,
  });
const poolBuy = (over: TxSpec = {}): SolanaTransactionLike =>
  curveBuy({ programs: [BUDGET_PROGRAM, DEX], logs: poolSwapLog(POOL, OWNER, true), ...over });
const poolSell = (over: TxSpec = {}): SolanaTransactionLike =>
  curveSell({ programs: [BUDGET_PROGRAM, DEX], logs: poolSwapLog(POOL, OWNER, false, THREE_FOR_HALF_A_SOL), ...over });

const SIG_REF = "sig:5VERv8NMvzbJMEkV8xnrLkEaWRtSz9CosKDYjCJjBRnbJLgp8uirBgmQpjKhoR4tjF3ZpRzrFmBV6UjKdiSZkQUW";
function sol(side: "buy" | "sell", t: SolanaTransactionLike | null, over: Partial<SolanaLaunchJudgeArgs> = {}): EvidenceResult {
  return judgeSolanaLaunchTx({
    tx: t,
    order: solOrder(side),
    owners: [OWNER, OWNER_2],
    launchpadProgram: LAUNCHPAD,
    dexProgram: DEX,
    dexPool: POOL,
    ref: SIG_REF,
    ...over,
  });
}

// ── What is known before anything is weighed ──
is("solana: no such transaction on the chain is not found (yet)", sol("buy", null), "not-found");
is("solana: a transaction without its outcome decides nothing", sol("buy", curveBuy({ noMeta: true })), "unavailable");
is("solana: a trade that failed on chain is not a fill", sol("buy", curveBuy({ err: { InstructionError: [1, { Custom: 6001 }] } })), "rejected", /failed on chain/);
is("solana: a transaction with no time yet is not found (yet)", sol("buy", curveBuy({ blockTime: null })), "not-found");
is("solana: a slide with no time judges nothing", sol("buy", curveBuy(), { order: solOrder("buy", { fillStartedAt: Number.NaN }) }), "unavailable");

// ── The real fills ──
{
  const r = sol("buy", curveBuy());
  check(
    "solana: a curve buy by the owner, after the slide, is the fill",
    r.state === "confirmed" && r.ref === SIG_REF && r.at === SLID + 5_000 && r.tokensRaw === 5_000_000n && r.quoteRaw === 1_000_000_000n,
    show(r)
  );
  const s = sol("sell", curveSell());
  check(
    "solana: a curve sell by the owner is the fill; what it paid leaves the network fee out",
    s.state === "confirmed" && s.tokensRaw === 3_000_000n && s.quoteRaw === 500_000_000n,
    show(s)
  );
  is("solana: a pool buy in this token's own pool is the fill", sol("buy", poolBuy()), "confirmed");
  is("solana: a pool sell in this token's own pool is the fill", sol("sell", poolSell()), "confirmed");
  is("solana: the keys may come as the chain library's objects", sol("buy", curveBuy({ keyObjects: true })), "confirmed");
  is(
    "solana: a trade by ANY of the account's wallets is the account's",
    sol(
      "buy",
      curveBuy({
        signers: [OWNER_2],
        lamports: { [OWNER_2]: [5_000_000_000, 3_999_995_000] },
        logs: curveTradeLog(MINT, OWNER_2, true),
        tokens: [{ mint: MINT, owner: OWNER_2, pre: null, post: "5000000" }],
      })
    ),
    "confirmed"
  );
  is(
    "solana: Sigma called from inside another program is still Sigma's trade",
    sol(
      "buy",
      curveBuy({
        programs: [BUDGET_PROGRAM, ROUTER_PROGRAM],
        inner: [LAUNCHPAD, TOKEN_PROGRAM],
        logs: call(ROUTER_PROGRAM, [
          ...call(LAUNCHPAD, [...call(TOKEN_PROGRAM, [], 3), tradeEvent(MINT, OWNER, true)], 2),
        ]),
      })
    ),
    "confirmed"
  );
  const closed = sol(
    "sell",
    curveSell({ tokens: [{ mint: MINT, owner: OWNER, pre: "5000000", post: null }] })
  );
  check("solana: a sale of everything that closes the token account counts from what was held", closed.state === "confirmed" && closed.tokensRaw === 5_000_000n, show(closed));
  const edge = sol("buy", curveBuy({ blockTime: EARLIEST / 1000 }));
  is("solana: a trade exactly as old as the skew allows is still the slide's", edge, "confirmed");
  const noFlow = sol("sell", curveSell({ lamports: { [OWNER]: [1_000_000_000, 1_000_000_000 - 5_000] } }));
  check("solana: what a sale brought in is left empty when the wallet's change is the wrong way round", noFlow.state === "confirmed" && noFlow.quoteRaw === null, show(noFlow));
  const sponsored = sol(
    "sell",
    curveSell({ signers: [STRANGER, OWNER], lamports: { [STRANGER]: [9_000_000, 8_000_000], [OWNER]: [1_000_000_000, 1_500_000_000] } })
  );
  check("solana: when another account pays the network fee, only the owner's own change is what came in", sponsored.state === "confirmed" && sponsored.quoteRaw === 500_000_000n, show(sponsored));
  // (It closes the account that the tokens were in, and has its rent back.)
  const all = sol("sell", curveSell({ lamports: { [OWNER]: [1_000_000_000, 1_502_034_280] }, tokens: [{ mint: MINT, owner: OWNER, pre: "3000000", post: null }] }));
  check("solana: a sale's is all that it has added to the wallet", all.state === "confirmed" && all.quoteRaw === 502_039_280n, show(all));
}

// ── NOT THIS ORDER'S FILL ──
is(
  "not its fill, solana: someone else's successful trade of the same token",
  sol(
    "buy",
    curveBuy({
      signers: [STRANGER],
      lamports: { [STRANGER]: [5_000_000_000, 3_999_995_000] },
      logs: curveTradeLog(MINT, STRANGER, true),
      tokens: [{ mint: MINT, owner: STRANGER, pre: null, post: "5000000" }],
    })
  ),
  "rejected",
  /not signed by/
);
is(
  "not its fill, solana: someone else's trade that the owner co-signs, with the tokens then handed to the owner",
  sol(
    "buy",
    curveBuy({
      signers: [STRANGER, OWNER],
      inner: [TOKEN_PROGRAM],
      programs: [BUDGET_PROGRAM, LAUNCHPAD, TOKEN_PROGRAM],
      logs: [...curveTradeLog(MINT, STRANGER, true), ...call(TOKEN_PROGRAM, ["Program log: Instruction: Transfer"])],
      tokens: [
        { mint: MINT, owner: STRANGER, pre: "0", post: "0" },
        { mint: MINT, owner: OWNER, pre: null, post: "5000000" },
      ],
    })
  ),
  "rejected",
  /another account/
);
is(
  "not its fill, solana: someone else's swap in this token's pool that the owner co-signs, with the tokens then handed to the owner",
  sol(
    "buy",
    poolBuy({
      signers: [STRANGER, OWNER],
      programs: [BUDGET_PROGRAM, DEX, TOKEN_PROGRAM],
      logs: [...poolSwapLog(POOL, STRANGER, true), ...call(TOKEN_PROGRAM, ["Program log: Instruction: Transfer"])],
      tokens: [{ mint: MINT, owner: OWNER, pre: null, post: "5000000" }],
    })
  ),
  "rejected",
  /another account/
);
is("not its fill, solana: the owner's own trade from BEFORE the slide", sol("buy", curveBuy({ blockTime: EARLIEST / 1000 - 1 })), "rejected", /older than the slide/);
is(
  "not its fill, solana: the owner's plain transfer out, no Sigma program, offered as a sell",
  sol(
    "sell",
    tx({
      programs: [BUDGET_PROGRAM, TOKEN_PROGRAM],
      logs: [...call(BUDGET_PROGRAM), ...call(TOKEN_PROGRAM, ["Program log: Instruction: Transfer"])],
      tokens: [
        { mint: MINT, owner: OWNER, pre: "5000000", post: "2000000" },
        { mint: MINT, owner: STRANGER, pre: "0", post: "3000000" },
      ],
    })
  ),
  "rejected",
  /not a Sigma trade/
);
is(
  "not its fill, solana: tokens sent to the owner, no Sigma program, offered as a buy",
  sol(
    "buy",
    tx({
      signers: [STRANGER, OWNER],
      programs: [TOKEN_PROGRAM],
      logs: call(TOKEN_PROGRAM),
      tokens: [{ mint: MINT, owner: OWNER, pre: "0", post: "5000000" }],
    })
  ),
  "rejected",
  /not a Sigma trade/
);
is(
  "not its fill, solana: the owner's real trade of a DIFFERENT token",
  sol(
    "buy",
    curveBuy({ logs: curveTradeLog(OTHER_MINT, OWNER, true), tokens: [{ mint: OTHER_MINT, owner: OWNER, pre: null, post: "5000000" }] })
  ),
  "rejected",
  /did not go up/
);
is(
  "not its fill, solana: the owner's real buy of a DIFFERENT token, with this token sent to the owner beside it",
  sol(
    "buy",
    curveBuy({
      signers: [OWNER, STRANGER_2],
      programs: [BUDGET_PROGRAM, LAUNCHPAD, TOKEN_PROGRAM],
      logs: [...curveTradeLog(OTHER_MINT, OWNER, true), ...call(TOKEN_PROGRAM, ["Program log: Instruction: Transfer"])],
      tokens: [
        { mint: OTHER_MINT, owner: OWNER, pre: null, post: "9000000" },
        { mint: MINT, owner: OWNER, pre: null, post: "5000000" },
        { mint: MINT, owner: STRANGER_2, pre: "5000000", post: "0" },
      ],
    })
  ),
  "rejected",
  /holds no buy of this token/
);
is("not its fill, solana: a buy offered for a sell order", sol("sell", curveBuy()), "rejected", /did not go down/);
is("not its fill, solana: a sell offered for a buy order", sol("buy", curveSell()), "rejected", /did not go up/);
is(
  "not its fill, solana: a real BUY with a larger transfer out beside it, offered as a sell",
  sol(
    "sell",
    curveBuy({
      programs: [BUDGET_PROGRAM, LAUNCHPAD, TOKEN_PROGRAM],
      logs: [...curveTradeLog(MINT, OWNER, true), ...call(TOKEN_PROGRAM)],
      tokens: [
        { mint: MINT, owner: OWNER, pre: "9000000", post: "2000000" },
        { mint: MINT, owner: STRANGER, pre: "0", post: "12000000" },
      ],
    })
  ),
  "rejected",
  /is a buy, not a sell/
);
is(
  "not its fill, solana: claiming tokens from Sigma (a presale's, an airdrop's) offered as a buy",
  sol(
    "buy",
    tx({
      inner: [TOKEN_PROGRAM],
      logs: call(LAUNCHPAD, ["Program log: Instruction: ClaimPresale", ...call(TOKEN_PROGRAM, [], 2)]),
      tokens: [{ mint: MINT, owner: OWNER, pre: null, post: "5000000" }],
    })
  ),
  "rejected",
  /holds no buy of this token/
);
is(
  "not its fill, solana: adding liquidity to the pool, which takes tokens and sells nothing, offered as a sell",
  sol(
    "sell",
    tx({
      programs: [BUDGET_PROGRAM, DEX],
      inner: [TOKEN_PROGRAM],
      logs: call(DEX, ["Program log: Instruction: AddLiquidity", ...call(TOKEN_PROGRAM, [], 2)]),
      tokens: [
        { mint: MINT, owner: OWNER, pre: "5000000", post: "2000000" },
        { mint: MINT, owner: POOL, pre: "100000000", post: "103000000" },
      ],
    })
  ),
  "rejected",
  /holds no sell of this token/
);
is(
  "not its fill, solana: taking liquidity back out of the pool offered as a buy",
  sol(
    "buy",
    tx({
      programs: [DEX],
      inner: [TOKEN_PROGRAM],
      logs: call(DEX, ["Program log: Instruction: RemoveLiquidity", ...call(TOKEN_PROGRAM, [], 2)]),
      tokens: [{ mint: MINT, owner: OWNER, pre: "2000000", post: "5000000" }],
    })
  ),
  "rejected",
  /holds no buy of this token/
);
is(
  "not its fill, solana: a trade record written by another program, beside a call of Sigma",
  sol(
    "buy",
    tx({
      programs: [LAUNCHPAD, ANOTHER_PROGRAM, TOKEN_PROGRAM],
      logs: [
        ...call(LAUNCHPAD, ["Program log: Instruction: ClaimFeeVault"]),
        ...call(ANOTHER_PROGRAM, [tradeEvent(MINT, OWNER, true)]),
        ...call(TOKEN_PROGRAM),
      ],
      tokens: [{ mint: MINT, owner: OWNER, pre: "0", post: "5000000" }],
    })
  ),
  "rejected",
  /holds no buy of this token/
);
is(
  "not its fill, solana: a trade record written by a program Sigma itself calls into",
  sol(
    "buy",
    tx({
      inner: [HOOK_PROGRAM, TOKEN_PROGRAM],
      logs: call(LAUNCHPAD, [
        "Program log: Instruction: ClaimMarketingV2",
        ...call(TOKEN_PROGRAM, [...call(HOOK_PROGRAM, [tradeEvent(MINT, OWNER, true)], 3)], 2),
      ]),
      tokens: [{ mint: MINT, owner: OWNER, pre: "0", post: "5000000" }],
    })
  ),
  "rejected",
  /holds no buy of this token/
);
is(
  "not its fill, solana: a record written as a program's ordinary words",
  sol(
    "buy",
    tx({
      logs: call(LAUNCHPAD, [
        "Program log: Instruction: ClaimPresale",
        `Program log: ${tradeEvent(MINT, OWNER, true)}`,
        `Program log: x\n${tradeEvent(MINT, OWNER, true)}`,
      ]),
      tokens: [{ mint: MINT, owner: OWNER, pre: "0", post: "5000000" }],
    })
  ),
  "rejected",
  /holds no buy of this token/
);
is(
  "not its fill, solana: a swap in ANOTHER pool, with this token moved beside it",
  sol(
    "sell",
    tx({
      programs: [DEX, TOKEN_PROGRAM],
      logs: [...poolSwapLog(OTHER_POOL, OWNER, false), ...call(TOKEN_PROGRAM)],
      tokens: [{ mint: MINT, owner: OWNER, pre: "5000000", post: "2000000" }],
    })
  ),
  "rejected",
  /holds no sell of this token/
);
is(
  "not its fill, solana: tokens moved between two of the owner's OWN wallets, beside a call of Sigma",
  sol(
    "sell",
    tx({
      programs: [LAUNCHPAD, TOKEN_PROGRAM],
      logs: [...call(LAUNCHPAD, ["Program log: Instruction: ClaimFeeVault"]), ...call(TOKEN_PROGRAM)],
      tokens: [
        { mint: MINT, owner: OWNER, pre: "5000000", post: "2000000" },
        { mint: MINT, owner: OWNER_2, pre: "0", post: "3000000" },
      ],
    })
  ),
  "rejected",
  /did not go down/
);
is(
  "not its fill, solana: a program id that was never set is the System Program, which every transaction calls",
  sol(
    "sell",
    tx({
      programs: [SYSTEM, TOKEN_PROGRAM],
      logs: [...call(SYSTEM, [tradeEvent(MINT, OWNER, false)]), ...call(TOKEN_PROGRAM)],
      tokens: [{ mint: MINT, owner: OWNER, pre: "5000000", post: "2000000" }],
    }),
    { launchpadProgram: SYSTEM, dexProgram: SYSTEM }
  ),
  "rejected",
  /not a Sigma trade/
);
is(
  "not its fill, solana: the owner named as the trader of a trade the owner did not sign",
  sol("buy", curveBuy({ signers: [STRANGER], lamports: { [STRANGER]: [5_000_000_000, 3_999_995_000] } })),
  "rejected",
  /not signed by/
);
is(
  "not its fill, solana: a wallet that differs from the owner's only in its letters' case is another wallet",
  sol("buy", curveBuy(), { owners: [OWNER.toLowerCase(), OWNER.toUpperCase()] }),
  "rejected",
  /not signed by/
);
is(
  "not its fill, solana: a record whose side is neither buy nor sell is no record",
  sol("buy", curveBuy({ logs: call(LAUNCHPAD, [tradeEvent(MINT, OWNER, 2)]) })),
  "rejected",
  /holds no buy of this token/
);

// ── Turned down, and did a trade go through all the same? ──
// The owner is warned before a second slide off this, so it is said when, and
// only when, the venue recorded a trade of this token on this side (or its
// record is missing). It used to be said of ANY transaction the owner had not
// signed, and never of one a linked wallet signed for one that is not linked.
{
  const byStranger = { signers: [STRANGER], lamports: { [STRANGER]: [5_000_000_000, 3_999_995_000] as [number, number] } };
  const theirs = [{ mint: MINT, owner: STRANGER, pre: null, post: "5000000" }];
  turnedDown("solana, a trade went through: this token, this side, by a wallet that is not on record", sol("buy", curveBuy({ ...byStranger, logs: curveTradeLog(MINT, STRANGER, true), tokens: theirs })), true, /not signed by/);
  turnedDown(
    "solana, a trade went through: a linked wallet signed and paid for one that is not linked",
    sol("buy", curveBuy({ signers: [OWNER, STRANGER], logs: curveTradeLog(MINT, STRANGER, true), tokens: theirs })),
    true,
    /did not go up/
  );
  turnedDown(
    "solana, a trade went through: the owner co-signs another's trade and is handed the tokens",
    sol("buy", curveBuy({ signers: [STRANGER, OWNER], logs: curveTradeLog(MINT, STRANGER, true), tokens: [{ mint: MINT, owner: OWNER, pre: null, post: "5000000" }] })),
    true,
    /another account/
  );
  turnedDown("solana, a trade may have gone through: not the owner's signature, and the log is cut short", sol("buy", curveBuy({ ...byStranger, logs: [`Program ${LAUNCHPAD} invoke [1]`, "Log truncated"], tokens: theirs })), true, /not signed by/);
  turnedDown("solana, nothing this slide asked for: the trade is the other way", sol("sell", curveBuy({ ...byStranger, logs: curveTradeLog(MINT, STRANGER, true), tokens: theirs })), false, /not signed by/);
  turnedDown("solana, nothing this slide asked for: a trade of another token", sol("buy", curveBuy({ ...byStranger, logs: curveTradeLog(OTHER_MINT, STRANGER, true), tokens: theirs })), false, /not signed by/);
  turnedDown("solana, nothing this slide asked for: Sigma was called and nothing was traded", sol("buy", curveBuy({ ...byStranger, logs: call(LAUNCHPAD, ["Program log: Instruction: ClaimPresale"]), tokens: theirs })), false, /not signed by/);
  turnedDown("solana, nothing this slide asked for: a stranger's transaction that is no trade at all", sol("buy", tx({ signers: [STRANGER], programs: [TOKEN_PROGRAM], logs: call(TOKEN_PROGRAM) })), false, /not a Sigma trade/);
  turnedDown("solana, nothing this slide asked for: the owner's own trade the other way", sol("sell", curveBuy()), false, /did not go down/);
  turnedDown("solana, nothing went through: it failed on chain", sol("buy", curveBuy({ err: { InstructionError: [1, { Custom: 6001 }] } })), false, /failed on chain/);
  turnedDown("solana, nothing since the slide: it is older", sol("buy", curveBuy({ blockTime: EARLIEST / 1000 - 1 })), false, /older than the slide/);
}

// ── How much was traded ──
{
  sized("solana size: a curve buy is what arrived, in whole tokens; the dollars are the reader's to add", sol("buy", curveBuy()), { usd: null, tokens: 5, shareSold: null });
  const came = (post: string, recorded: bigint) =>
    sol("buy", curveBuy({ logs: curveTradeLog(MINT, OWNER, true, { lamports: 1_000_000_000n, tokens: recorded }), tokens: [{ mint: MINT, owner: OWNER, pre: "10000000", post }] }));
  sized("solana size: of a token that keeps a cut, a buy is what ARRIVED, which is what can be sold again", came("980000000", 1_000_000_000n), { usd: null, tokens: 970, shareSold: null });
  sized("solana size: what came in beside a buy, for another reason, is none of it", came("1015000000", 5_000_000n), { usd: null, tokens: 5, shareSold: null });
  sized("solana size: a buy has no share, whatever was held before it", sol("buy", curveBuy({ tokens: [{ mint: MINT, owner: OWNER, pre: "10000000", post: "15000000" }] })), { usd: null, tokens: 5, shareSold: null });
  sized("solana size: a curve sell of three of the five held", sol("sell", curveSell()), { usd: null, tokens: 3, shareSold: 0.6 });
  sized("solana size: a pool buy", sol("buy", poolBuy()), { usd: null, tokens: 5, shareSold: null });
  sized("solana size: a pool sell", sol("sell", poolSell()), { usd: null, tokens: 3, shareSold: 0.6 });

  /** The owner sells this many of what is held, in the token's smallest unit. */
  const sale = (held: bigint, sold: bigint, over: TxSpec = {}, decimals?: number | null) =>
    curveSell({
      logs: curveTradeLog(MINT, OWNER, false, { lamports: 500_000_000n, tokens: sold }),
      tokens: [{ mint: MINT, owner: OWNER, pre: String(held), post: String(held - sold), decimals }],
      ...over,
    });
  sized("solana size: a tenth sold by hand is a share of 0.1", sol("sell", sale(10_000_000n, 1_000_000n)), { usd: null, tokens: 1, shareSold: 0.1 });
  sized("solana size: all of it is 1", sol("sell", sale(10_000_000n, 10_000_000n)), { usd: null, tokens: 10, shareSold: 1 });
  sized(
    "solana size: all of it, with the token account closed by the sale, is 1",
    sol("sell", curveSell({ logs: curveTradeLog(MINT, OWNER, false), tokens: [{ mint: MINT, owner: OWNER, pre: "5000000", post: null }] })),
    { usd: null, tokens: 5, shareSold: 1 }
  );
  sized("solana size: a third is as near to a third as a number can be", sol("sell", sale(3_000_000_000n, 1_000_000_000n)), { usd: null, tokens: 1000, shareSold: 1 / 3 });
  sized("solana size: the decimals are the token's own (nine)", sol("sell", sale(10_000_000_000n, 2_500_000_000n, {}, 9)), { usd: null, tokens: 2.5, shareSold: 0.25 });
  sized("solana size: the decimals are the token's own (none)", sol("sell", sale(40n, 10n, {}, 0)), { usd: null, tokens: 10, shareSold: 0.25 });
  sized("solana size: a node that left the decimals out: the tokens are not known, the share still is", sol("sell", sale(40n, 10n, {}, null)), { usd: null, tokens: null, shareSold: 0.25 });
  sized(
    "solana size: two figures for one token's decimals is no figure",
    sol("sell", sale(40n, 10n, { tokens: [{ mint: MINT, owner: OWNER, pre: "40", post: "30", decimals: 6 }, { mint: MINT, owner: CURVE_VAULT, pre: "0", post: "10", decimals: 9 }] })),
    { usd: null, tokens: null, shareSold: 0.25 }
  );
  sized(
    "solana size: the share is of every account of the owner's that the transaction names",
    sol("sell", sale(10_000_000n, 1_000_000n, { tokens: [{ mint: MINT, owner: OWNER, pre: "2000000", post: "1000000" }, { mint: MINT, owner: OWNER_2, pre: "8000000", post: "8000000" }] })),
    { usd: null, tokens: 1, shareSold: 0.1 }
  );
  // The wallet that claimed a launch's airdrop pays a tax out of the same
  // balance in the same transaction when it sells too soon.
  const taxed = sol("sell", curveSell({ logs: curveTradeLog(MINT, OWNER, false, { lamports: 1n, tokens: 70_000_000n }), tokens: [{ mint: MINT, owner: OWNER, pre: "100000000", post: "13500000" }] }));
  sized("solana size: seven tenths sold is 0.7, whatever tax the same balance paid beside it, and what is left is what is left", taxed, { usd: null, tokens: 70, shareSold: 0.7 }, 0.135);
  check("... while what left the wallet stays what left the wallet", taxed.state === "confirmed" && taxed.tokensRaw === 86_500_000n, show(taxed));
  // A token that keeps a cut of every transfer: the owner sends one amount and
  // the curve writes the smaller one that reached it. These are the figures of
  // a real sale on the test network.
  sized(
    "solana size: of a token that keeps a cut of each transfer, the share is of what reached the curve",
    sol(
      "sell",
      curveSell({
        logs: curveTradeLog(MINT, OWNER, false, { lamports: 94_679_189n, tokens: 3_335_506_191_154n }),
        tokens: [{ mint: MINT, owner: OWNER, pre: "16337173181169", post: "12933595435093" }],
      })
    ),
    { usd: null, tokens: 3_335_506.191154, shareSold: 3_335_506_191_154 / 16_337_173_181_169 },
    12_933_595_435_093 / 16_337_173_181_169
  );
  sized(
    "solana size: a record that ends before its amounts leaves what the balance lost",
    sol("sell", curveSell({ logs: bareLog(false) })),
    { usd: null, tokens: 3, shareSold: 0.6 }
  );

  // Without the balances from before, a sale cannot be told from a gift.
  const noBefore = curveSell();
  noBefore.meta!.preTokenBalances = null;
  is("solana: with the balances from before missing, nothing is concluded (a sale is not called a gift)", sol("sell", noBefore), "unavailable", /did not say whose/);
}

// ── What it came to in SOL, and in dollars ──
{
  const judged = (side: "buy" | "sell", t: SolanaTransactionLike): SolanaLaunchJudgeArgs => ({
    tx: t,
    order: solOrder(side),
    owners: [OWNER, OWNER_2],
    launchpadProgram: LAUNCHPAD,
    dexProgram: DEX,
    dexPool: POOL,
    ref: SIG_REF,
  });
  check("solana: a curve buy's lamports are the venue's own figure", ownRecorded(judged("buy", curveBuy())).lamports === 1_000_000_000n);
  check("solana: a pool buy's lamports are what went in", ownRecorded(judged("buy", poolBuy())).lamports === 1_000_000_000n);
  check("solana: a pool sell's lamports are what came out, and its tokens what went in", show(ownRecorded(judged("sell", poolSell()))) === show({ lamports: 500_000_000n, tokens: 3_000_000n }), show(ownRecorded(judged("sell", poolSell()))));
  check("solana: another account's trade is none of it", show(ownRecorded(judged("buy", curveBuy({ logs: curveTradeLog(MINT, STRANGER, true) })))) === show({ lamports: null, tokens: null }));
  check("solana: a trade the other way is none of it", ownRecorded(judged("sell", curveBuy())).lamports === null);
  const twice = curveBuy({ logs: [...curveTradeLog(MINT, OWNER, true), ...curveTradeLog(MINT, OWNER, true, { lamports: 7n, tokens: 9n })] });
  check("solana: two buys in one transaction are their sum", show(ownRecorded(judged("buy", twice))) === show({ lamports: 1_000_000_007n, tokens: 5_000_009n }), show(ownRecorded(judged("buy", twice))));

  // A one-dollar first buy at $200 a SOL. The wallet also pays the rent of the
  // accounts it opens and a tip: its whole change is no longer one dollar.
  const lamports = { [OWNER]: [5_000_000_000, 5_000_000_000 - 5_000_000 - 4_600_000 - 5_000] as [number, number] };
  const small = curveBuy({ lamports, logs: curveTradeLog(MINT, OWNER, true, { lamports: 5_000_000n, tokens: 5_000_000n }) });
  const paid = (r: EvidenceResult) => (r.state === "confirmed" ? r.quoteRaw : null);
  check("solana: what a buy paid is what its venue took, and no rent nor tip", paid(sol("buy", small)) === 5_000_000n, show(sol("buy", small)));
  const unsaid = paid(sol("buy", curveBuy({ lamports, logs: bareLog(true) })));
  check("... and where the venue does not say, all that the wallet paid but for the network's fee", unsaid === 9_600_000n, show(unsaid));
  const whole = quoteInUsd(unsaid, 9, 200);
  const traded = quoteInUsd(ownRecorded(judged("buy", small)).lamports, 9, 200);
  check("solana: a one-dollar first buy is worth one dollar, not what the wallet paid in all", traded === 1 && fitsUsd(1)({ usd: traded, tokens: null, shareSold: null }), show([traded, whole]));
  check("... which by the wallet's whole change would not have fitted its own order", whole !== null && !fitsUsd(1)({ usd: whole, tokens: null, shareSold: null }), show(whole));

  check("dollars: lamports at the rate", quoteInUsd(2_500_000_000n, 9, 180) === 450);
  check("dollars: wei at the rate", quoteInUsd(1_500_000_000_000_000_000n, 18, 3_000) === 4_500);
  check("dollars: none without a rate, a quote, or a rate that is a price", [quoteInUsd(1n, 9, null), quoteInUsd(null, 9, 200), quoteInUsd(0n, 9, 200), quoteInUsd(1n, 9, 0), quoteInUsd(1n, 9, Number.NaN), quoteInUsd(1n, 9, Number.POSITIVE_INFINITY)].every((x) => x === null));

  // WHY the dollars are the quote's and not the tokens' at their price. A
  // curve of 30 SOL and a buy of 25: the buy itself moves the price.
  const [solSide, tokenSide, spent] = [30, 1_000_000, 25];
  const bought = tokenSide - (solSide * tokenSide) / (solSide + spent);
  const priceAfter = (solSide + spent) / (tokenSide - bought);
  const byTokens = bought * priceAfter * 200;
  check("a large buy on a small curve fits its own order by what was spent", fitsUsd(spent * 200)({ usd: quoteInUsd(BigInt(spent) * 1_000_000_000n, 9, 200), tokens: bought, shareSold: null }));
  check("... and would not by its tokens at the price it left behind", byTokens > spent * 200 * FOUND_BUY_MAX_RATIO, String(byTokens));
}

// ── What cannot be judged either way ──
is(
  "solana: a log cut short before the trade's record decides nothing (not 'no trade')",
  sol("buy", curveBuy({ logs: [`Program ${LAUNCHPAD} invoke [1]`, "Program log: Instruction: Buy", "Log truncated"] })),
  "unavailable"
);
is("solana: a log the chain did not return decides nothing", sol("buy", curveBuy({ logs: null })), "unavailable");
is("solana: a log cut short AFTER the trade's record still proves", sol("buy", curveBuy({ logs: [...curveTradeLog(MINT, OWNER, true), "Log truncated"] })), "confirmed");
is(
  "solana: a token account whose holder the chain did not name decides nothing",
  sol("buy", curveBuy({ tokens: [{ mint: MINT, pre: null, post: "5000000" }] })),
  "unavailable"
);
is(
  "solana: with no pool program here, a swap is not a Sigma trade this code can read",
  sol("buy", poolBuy(), { dexProgram: "", dexPool: null }),
  "rejected",
  /not a Sigma trade/
);

// ═════════════════════════════ a Sigma launch on Robinhood ═════════════════════════════

const CURVE = "0xC1c1c1c1c1C1c1C1c1c1c1c1c1c1C1c1c1c1c1c1";
const TOKEN = "0x7070707070707070707070707070707070707070";
const OTHER_TOKEN = "0x7171717171717171717171717171717171717171";
const MARKET_POOL = "0xAbAbABaBaBabABabaBabABabABAbabABAbAbAbab";
const FAKE_POOL = "0xfafafafafafafafafafafafafafafafafafafafa";
const ANOTHER_CONTRACT = "0xfcfcfcfcfcfcfcfcfcfcfcfcfcfcfcfcfcfcfcfc";
const E_OWNER = "0x0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a";
const E_OWNER_SHOUTED = "0x0A0A0A0A0A0A0A0A0A0A0A0A0A0A0A0A0A0A0A0A";
const E_STRANGER = "0x5555555555555555555555555555555555555555";
const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";
const COLLECTOR = "0xcccccccccccccccccccccccccccccccccccccccc";
const TX_REF = "tx:0x1111111111111111111111111111111111111111111111111111111111111111";

const evmOrder = (side: "buy" | "sell", over: Partial<EvidenceOrder> = {}): EvidenceOrder => ({
  id: "order-2",
  userId: "user-1",
  assetKind: "launch",
  chain: "robinhood",
  evmChainId: 46630,
  cluster: null,
  address: TOKEN,
  side,
  fillStartedAt: SLID,
  ...over,
});
const trade = (over: Partial<EvmCurveTradeLog> = {}): EvmCurveTradeLog => ({
  emitter: CURVE,
  token: TOKEN,
  trader: E_OWNER_SHOUTED,
  isBuy: true,
  quoteAmount: 2_000_000_000_000_000n,
  tokenAmount: 7_000_000_000_000_000_000n,
  ...over,
});
const swap = (over: Partial<EvmPoolSwapLog> = {}): EvmPoolSwapLog => ({
  emitter: MARKET_POOL,
  trader: E_OWNER,
  quoteIn: true,
  amountIn: 3_000_000_000_000_000n,
  amountOut: 9_000_000_000_000_000_000n,
  ...over,
});
/** What a trade moves, as the token itself writes it down: between the trader
 *  and the venue, and the cut that the token keeps (in hundredths of a
 *  percent) to the one that collects it. */
function movesOf(trades: readonly EvmCurveTradeLog[], swaps: readonly EvmPoolSwapLog[], cutBps = 0n): EvmTransferLog[] {
  const all = [
    ...trades.map((t) => ({ venue: t.emitter, trader: t.trader, buy: t.isBuy, tokens: t.tokenAmount })),
    ...swaps.map((w) => ({ venue: w.emitter, trader: w.trader, buy: w.quoteIn, tokens: w.quoteIn ? w.amountOut : w.amountIn })),
  ];
  return all.flatMap(({ venue, trader, buy, tokens }) => {
    // The venue writes what it sent on a buy, and what reached it on a sell.
    const sent = buy ? tokens : (tokens * 10_000n) / (10_000n - cutBps);
    const cut = (sent * cutBps) / 10_000n;
    const [from, to] = buy ? [venue, trader] : [trader, venue];
    const rows = [{ emitter: TOKEN, from, to, value: sent - cut }];
    return cut > 0n ? [...rows, { emitter: TOKEN, from, to: COLLECTOR, value: cut }] : rows;
  });
}
function evm(side: "buy" | "sell", over: Partial<EvmLaunchJudgeArgs> = {}): EvidenceResult {
  return judgeEvmLaunchReceipt({
    transfers: movesOf(over.curveTrades ?? [], over.poolSwaps ?? []),
    receipt: { status: "success" },
    blockTimestamp: BigInt(SLID / 1000 + 3),
    launchpad: CURVE,
    pool: null,
    curveTrades: [],
    poolSwaps: [],
    order: evmOrder(side),
    owners: [E_OWNER],
    ref: TX_REF,
    ...over,
  });
}

is("robinhood: no receipt on the chain is not found (yet)", evm("buy", { receipt: null, blockTimestamp: null }), "not-found");
is("robinhood: a reverted transaction is not a fill", evm("buy", { receipt: { status: "reverted" }, curveTrades: [trade()] }), "rejected", /failed on chain/);
is("robinhood: a block time that was not read decides nothing", evm("buy", { blockTimestamp: null, curveTrades: [trade()] }), "unavailable");
is("robinhood: a slide with no time judges nothing", evm("buy", { curveTrades: [trade()], order: evmOrder("buy", { fillStartedAt: Number.NaN }) }), "unavailable");
is("robinhood: with no launchpad address, no log can be told from a copy", evm("buy", { launchpad: "", curveTrades: [trade({ emitter: "" })] }), "unavailable");
{
  const r = evm("buy", { curveTrades: [trade()] });
  check(
    "robinhood: a curve buy by the owner is the fill, with the event's own amounts (addresses match in any case)",
    r.state === "confirmed" && r.ref === TX_REF && r.at === SLID + 3_000 && r.tokensRaw === 7_000_000_000_000_000_000n && r.quoteRaw === 2_000_000_000_000_000n,
    show(r)
  );
  is("robinhood: a curve sell by the owner is the fill", evm("sell", { curveTrades: [trade({ isBuy: false })] }), "confirmed");
  const b = evm("buy", { pool: MARKET_POOL, poolSwaps: [swap()] });
  check("robinhood: a buy in the market's own pool: quote in, tokens out", b.state === "confirmed" && b.tokensRaw === 9_000_000_000_000_000_000n && b.quoteRaw === 3_000_000_000_000_000n, show(b));
  const s = evm("sell", { pool: MARKET_POOL, poolSwaps: [swap({ quoteIn: false, amountIn: 4n, amountOut: 6n })] });
  check("robinhood: a sell in the market's own pool: tokens in, quote out", s.state === "confirmed" && s.tokensRaw === 4n && s.quoteRaw === 6n, show(s));
  const two = evm("buy", { curveTrades: [trade({ tokenAmount: 1n, quoteAmount: 10n }), trade({ tokenAmount: 2n, quoteAmount: 20n })] });
  check("robinhood: two buys by the owner in one transaction are one fill of their sum", two.state === "confirmed" && two.tokensRaw === 3n && two.quoteRaw === 30n, show(two));
  is("robinhood: a trade exactly as old as the skew allows is still the slide's", evm("buy", { blockTimestamp: EARLIEST / 1000, curveTrades: [trade()] }), "confirmed");
  is(
    "robinhood: the account's own addresses match in any case too",
    evm("buy", { owners: [E_OWNER_SHOUTED], pool: MARKET_POOL.toLowerCase(), poolSwaps: [swap({ emitter: MARKET_POOL.toUpperCase().replace("0X", "0x") })] }),
    "confirmed"
  );
  is(
    "robinhood: a sponsored send, carried by another account, is the owner's by the EVENT's trader",
    evm("buy", { receipt: { status: "success", from: E_STRANGER } as { status: string }, curveTrades: [trade()] }),
    "confirmed"
  );
}

is("not its fill, robinhood: someone else's successful trade of the same token", evm("buy", { curveTrades: [trade({ trader: E_STRANGER })] }), "rejected", /another account/);
is(
  "not its fill, robinhood: someone else's swap in the market's own pool",
  evm("buy", { pool: MARKET_POOL, poolSwaps: [swap({ trader: E_STRANGER })] }),
  "rejected",
  /another account/
);
is("not its fill, robinhood: the owner's own trade from BEFORE the slide", evm("buy", { blockTimestamp: EARLIEST / 1000 - 1, curveTrades: [trade()] }), "rejected", /older than the slide/);
is("not its fill, robinhood: the owner's trade of a DIFFERENT token", evm("buy", { curveTrades: [trade({ token: OTHER_TOKEN })] }), "rejected", /holds no buy of this token/);
is("not its fill, robinhood: a buy offered for a sell order", evm("sell", { curveTrades: [trade()] }), "rejected", /is a buy, not a sell/);
is("not its fill, robinhood: a sell offered for a buy order", evm("buy", { curveTrades: [trade({ isBuy: false })] }), "rejected", /is a sell, not a buy/);
is("not its fill, robinhood: a pool sell offered for a buy order", evm("buy", { pool: MARKET_POOL, poolSwaps: [swap({ quoteIn: false })] }), "rejected", /is a sell, not a buy/);
is(
  "not its fill, robinhood: a Trade log naming the owner, emitted by a contract that is not the launchpad",
  evm("buy", { curveTrades: [trade({ emitter: ANOTHER_CONTRACT })] }),
  "rejected",
  /holds no buy of this token/
);
is(
  "not its fill, robinhood: a Swap log from a pool that is not the market's own",
  evm("buy", { pool: MARKET_POOL, poolSwaps: [swap({ emitter: FAKE_POOL })] }),
  "rejected",
  /holds no buy of this token/
);
is(
  "not its fill, robinhood: a Swap log when the launchpad recorded NO pool for the token",
  evm("buy", { pool: null, poolSwaps: [swap()] }),
  "rejected",
  /holds no buy of this token/
);
is(
  "not its fill, robinhood: a Swap log 'from' the zero address when the market's pool is unset",
  evm("buy", { pool: ZERO_ADDRESS, poolSwaps: [swap({ emitter: ZERO_ADDRESS })] }),
  "rejected",
  /holds no buy of this token/
);
is(
  "not its fill, robinhood: a transfer of the token with no trade at all",
  evm("sell", { pool: MARKET_POOL }),
  "rejected",
  /holds no sell of this token/
);

// ── Turned down, and did a trade go through all the same? (as on Solana) ──
turnedDown("robinhood, a trade went through: this token, this side, by an address that is not on record", evm("buy", { curveTrades: [trade({ trader: E_STRANGER })] }), true, /another account/);
turnedDown("robinhood, a trade went through: the same in the market's own pool", evm("sell", { pool: MARKET_POOL, poolSwaps: [swap({ trader: E_STRANGER, quoteIn: false })] }), true, /another account/);
turnedDown("robinhood, a trade went through: another's beside the owner's own the other way", evm("buy", { curveTrades: [trade({ isBuy: false }), trade({ trader: E_STRANGER })] }), true, /is a sell, not a buy/);
turnedDown("robinhood, nothing this slide asked for: another's trade the other way", evm("sell", { curveTrades: [trade({ trader: E_STRANGER })] }), false, /another account/);
turnedDown("robinhood, nothing this slide asked for: the owner's own trade the other way", evm("sell", { curveTrades: [trade()] }), false, /is a buy, not a sell/);
turnedDown("robinhood, nothing this slide asked for: another contract's log of such a trade", evm("buy", { curveTrades: [trade({ emitter: ANOTHER_CONTRACT, trader: E_STRANGER })] }), false, /holds no buy of this token/);
turnedDown("robinhood, nothing went through: it was reverted", evm("buy", { receipt: { status: "reverted" }, curveTrades: [trade({ trader: E_STRANGER })] }), false, /failed on chain/);

// ── How much was traded ──
{
  const TOKENS = 1_000_000_000_000_000_000n;
  const held = (...rows: [string, bigint][]) => new Map(rows.map(([a, n]) => [a.toLowerCase(), n]));
  const sale = (tokens: bigint, over: Partial<EvmCurveTradeLog> = {}) => trade({ isBuy: false, tokenAmount: tokens, ...over });
  sized("robinhood size: a buy, in whole tokens of eighteen decimals, and no share", evm("buy", { curveTrades: [trade()], heldBefore: held([E_OWNER, 100n * TOKENS]) }), { usd: null, tokens: 7, shareSold: null });
  sized("robinhood size: a pool buy is what came out", evm("buy", { pool: MARKET_POOL, poolSwaps: [swap()] }), { usd: null, tokens: 9, shareSold: null });
  sized("robinhood size: a tenth of what was held just before", evm("sell", { curveTrades: [sale(TOKENS)], heldBefore: held([E_OWNER, 10n * TOKENS]) }), { usd: null, tokens: 1, shareSold: 0.1 });
  sized("robinhood size: all of it is 1", evm("sell", { curveTrades: [sale(10n * TOKENS)], heldBefore: held([E_OWNER, 10n * TOKENS]) }), { usd: null, tokens: 10, shareSold: 1 });
  sized("robinhood size: a pool sell is what went in", evm("sell", { pool: MARKET_POOL, poolSwaps: [swap({ quoteIn: false, amountIn: 4n * TOKENS, amountOut: 1n })], heldBefore: held([E_OWNER, 8n * TOKENS]) }), { usd: null, tokens: 4, shareSold: 0.5 });
  sized("robinhood size: with the holding from before not read, the share is not known", evm("sell", { curveTrades: [sale(TOKENS)], heldBefore: held() }), { usd: null, tokens: 1, shareSold: null });
  sized("robinhood size: and not when it was never asked for", evm("sell", { curveTrades: [sale(TOKENS)] }), { usd: null, tokens: 1, shareSold: null });
  sized("robinhood size: nor when more was sold than was held then (it came in just before)", evm("sell", { curveTrades: [sale(5n * TOKENS)], heldBefore: held([E_OWNER, 2n * TOKENS]) }), { usd: null, tokens: 5, shareSold: null });
  sized("robinhood size: nor when nothing was held then", evm("sell", { curveTrades: [sale(5n * TOKENS)], heldBefore: held([E_OWNER, 0n]) }), { usd: null, tokens: 5, shareSold: null });
  const pair = { owners: [E_OWNER, E_STRANGER], curveTrades: [sale(TOKENS), sale(2n * TOKENS, { trader: E_STRANGER })] };
  sized("robinhood size: two of the owner's wallets selling are one share of what both held", evm("sell", { ...pair, heldBefore: held([E_OWNER, 4n * TOKENS], [E_STRANGER, 8n * TOKENS]) }), { usd: null, tokens: 3, shareSold: 0.25 });
  sized("robinhood size: one of the two not read leaves the share unknown", evm("sell", { ...pair, heldBefore: held([E_OWNER, 4n * TOKENS]) }), { usd: null, tokens: 3, shareSold: null });

  // A token that keeps a cut of every transfer. The venue writes what it sent
  // on a buy, and what reached it on a sell; the token writes both parts.
  const cut = (trades: EvmCurveTradeLog[], swaps: EvmPoolSwapLog[] = []) => ({ curveTrades: trades, poolSwaps: swaps, pool: MARKET_POOL, transfers: movesOf(trades, swaps, 300n) });
  const bought = evm("buy", cut([trade({ tokenAmount: 1_000n * TOKENS })]));
  sized("robinhood size: of a token that keeps a cut, a buy is what ARRIVED, which is what can be sold again", bought, { usd: null, tokens: 970, shareSold: null });
  check("... in its smallest unit too", bought.state === "confirmed" && bought.tokensRaw === 970n * TOKENS, show(bought));
  sized("robinhood size: ... and so in its pool", evm("buy", cut([], [swap({ amountOut: 1_000n * TOKENS })])), { usd: null, tokens: 970, shareSold: null });
  const beside = { emitter: TOKEN, from: E_STRANGER, to: E_OWNER, value: 1_000n * TOKENS };
  sized("robinhood size: what came in beside a buy, for another reason, is none of it", evm("buy", { curveTrades: [trade()], transfers: [...movesOf([trade()], []), beside] }), { usd: null, tokens: 7, shareSold: null });
  const whole = { heldBefore: held([E_OWNER, 1_000n * TOKENS]) };
  sized("robinhood size: ... a sale of all of it left nothing, though the venue took in less than was held", evm("sell", { ...cut([sale(970n * TOKENS)]), ...whole }), { usd: null, tokens: 970, shareSold: 0.97 }, 0);
  sized("robinhood size: ... and so in its pool", evm("sell", { ...cut([], [swap({ quoteIn: false, amountIn: 970n * TOKENS })]), ...whole }), { usd: null, tokens: 970, shareSold: 0.97 }, 0);
  sized("robinhood size: ... a sale of half of it left half", evm("sell", { ...cut([sale(485n * TOKENS)]), ...whole }), { usd: null, tokens: 485, shareSold: 0.485 }, 0.5);
  sized("robinhood size: with nothing of the token's own record, a buy is what the venue wrote", evm("buy", { curveTrades: [trade()], transfers: [] }), { usd: null, tokens: 7, shareSold: null });
  sized("robinhood size: ... and of a sale nobody can say what was left", evm("sell", { curveTrades: [sale(TOKENS)], transfers: [], heldBefore: held([E_OWNER, 10n * TOKENS]) }), { usd: null, tokens: 1, shareSold: 0.1 }, null);
  const theirs = [...movesOf([sale(TOKENS)], []), { emitter: OTHER_TOKEN, from: E_OWNER, to: CURVE, value: 9n * TOKENS }];
  sized("robinhood size: another contract's record of the token's movements is none of it", evm("sell", { curveTrades: [sale(TOKENS)], transfers: theirs, heldBefore: held([E_OWNER, 10n * TOKENS]) }), { usd: null, tokens: 1, shareSold: 0.1 });
  sized("robinhood size: what strangers moved beside it is none of it", evm("sell", { curveTrades: [sale(TOKENS)], transfers: [...movesOf([sale(TOKENS)], []), { emitter: TOKEN, from: E_STRANGER, to: CURVE, value: 5n * TOKENS }], heldBefore: held([E_OWNER, 10n * TOKENS]) }), { usd: null, tokens: 1, shareSold: 0.1 });
  sized("robinhood size: what one of the owner's selling wallets sent the other is still theirs", evm("sell", { ...pair, transfers: [...movesOf(pair.curveTrades, []), { emitter: TOKEN, from: E_OWNER, to: E_STRANGER, value: TOKENS }], heldBefore: held([E_OWNER, 4n * TOKENS], [E_STRANGER, 8n * TOKENS]) }), { usd: null, tokens: 3, shareSold: 0.25 });
}

// ── Which of the owner's wallets it was ──
// A sale of everything ends what was bought into the SAME wallet (exits.ts).
{
  const walletOf = (r: EvidenceResult) => (r.state === "confirmed" ? r.wallet : "not a fill");
  check("solana: the wallet its venue names", walletOf(sol("buy", curveBuy())) === OWNER && walletOf(sol("sell", curveSell())) === OWNER && walletOf(sol("buy", poolBuy())) === OWNER && walletOf(sol("sell", poolSell())) === OWNER);
  const byBoth = curveSell({
    signers: [OWNER, OWNER_2],
    logs: [...curveTradeLog(MINT, OWNER, false, { lamports: 1n, tokens: 1_000_000n }), ...curveTradeLog(MINT, OWNER_2, false, { lamports: 1n, tokens: 1_000_000n })],
    tokens: [{ mint: MINT, owner: OWNER, pre: "2000000", post: "1000000" }, { mint: MINT, owner: OWNER_2, pre: "2000000", post: "1000000" }],
  });
  check("solana: none, where two of the owner's sold in one transaction", walletOf(sol("sell", byBoth)) === null, show(sol("sell", byBoth)));
  check("robinhood: the wallet its venue names, in small letters", walletOf(evm("buy", { curveTrades: [trade()] })) === E_OWNER && walletOf(evm("sell", { pool: MARKET_POOL, poolSwaps: [swap({ quoteIn: false })] })) === E_OWNER);
  check("robinhood: none, where two of the owner's sold in one transaction", walletOf(evm("sell", { owners: [E_OWNER, E_STRANGER], curveTrades: [trade({ isBuy: false }), trade({ isBuy: false, trader: E_STRANGER })] })) === null);
}

// ═════════════════════════════ a registry stock ═════════════════════════════

const STOCK_MINT = "Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh";
const OTHER_STOCK = "XsDoVfqeBukxuZHWhdvWHBhgEHjGNst4MLodqsJHzoB";
const SOLANA_MAIN = "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp";
const BASE = "eip155:8453";
const BASE_STOCK = "0xb20000000000000000000078ee7ce2fE4908108C";
const BUY_SIGNATURE = "3AsdoALgZFuq2oUVWrDYhg2pNeaLJKPLf8hU2mQ6U8qJxeJ6hsrPVpMn9ma39DtfYCrDQSvngWRP8NnTpEhezJpE";
const DEST_HASH = "0xABCDEF1111111111111111111111111111111111111111111111111111111111";

const stockOrder = (over: Partial<EvidenceOrder> = {}): EvidenceOrder => ({
  id: "order-3",
  userId: "user-1",
  assetKind: "stock",
  chain: "solana",
  evmChainId: null,
  cluster: null,
  address: STOCK_MINT,
  side: "buy",
  fillStartedAt: SLID,
  ...over,
});
const intent = (over: Partial<StockIntentLike> = {}): StockIntentLike => ({
  id: "cmintent0000000000000001",
  userId: "user-1",
  state: "FILLED",
  buyCaip2: SOLANA_MAIN,
  buyToken: STOCK_MINT,
  buyFilledRaw: 12_345_678n,
  buyDecimals: 8,
  notionalMicroUsd: 25_000_000n,
  feeMicroUsd: 175_000n,
  sourceTxId: BUY_SIGNATURE,
  destTxId: BUY_SIGNATURE,
  createdAt: new Date(SLID + 2_000),
  updatedAt: new Date(SLID + 9_000),
  terminalAt: new Date(SLID + 8_000),
  failureCode: null,
  ...over,
});
function stock(i: StockIntentLike | null, over: { order?: EvidenceOrder; buyCaip2?: string | null; held?: boolean } = {}): EvidenceResult {
  return judgeStockIntent({
    intent: i,
    order: over.order ?? stockOrder(),
    buyCaip2: over.buyCaip2 === undefined ? SOLANA_MAIN : over.buyCaip2,
    heldByAnotherOrder: over.held ?? false,
  });
}

is("stock: no record of a buy is not found (yet)", stock(null), "not-found");
{
  const r = stock(intent());
  check(
    "stock: this account's buy of this stock, made after the slide and settled, is the fill",
    r.state === "confirmed" && r.ref === "intent:cmintent0000000000000001" && r.at === SLID + 8_000 && r.tokensRaw === 12_345_678n && r.quoteRaw === 25_175_000n,
    show(r)
  );
  const noEnd = stock(intent({ terminalAt: null }));
  check("stock: with no settled time, the record's last change is when", noEnd.state === "confirmed" && noEnd.at === SLID + 9_000, show(noEnd));
  check("stock: a settled buy was MADE when it was begun, whenever it settled: that is what tells whose slide it was", r.state === "confirmed" && r.madeAt === SLID + 2_000 && noEnd.state === "confirmed" && noEnd.madeAt === SLID + 2_000, show([r, noEnd]));
  const unmeasured = stock(intent({ buyFilledRaw: null }));
  check("stock: what was delivered is left empty when the rail did not record it", unmeasured.state === "confirmed" && unmeasured.tokensRaw === null, show(unmeasured));
  sized("stock size: the dollars that went into the stock, without Sigma's charge; the tokens by the rail's own decimals", r, { usd: 25, tokens: 0.12345678, shareSold: null });
  sized("stock size: another number of decimals", stock(intent({ buyDecimals: 18, buyFilledRaw: 1_500_000_000_000_000_000n })), { usd: 25, tokens: 1.5, shareSold: null });
  sized("stock size: with nothing measured the dollars still stand", unmeasured, { usd: 25, tokens: null, shareSold: null });
  // An order's dollars are all that its buy takes: what goes into the stock is that much
  // less Sigma's fee, by the rail's two schedules (the intents' route, `feeOn`).
  const schedules: Record<string, (order: bigint) => bigint> = {
    "on Solana": (order) => (order * BigInt(FEE_TIERS.nonplatform_solana.totalBps)) / BigInt(BPS_DENOMINATOR),
    "on another chain": (order) => computeCrossChainFeeMicroUsd(order),
  };
  const sizes = [MIN_ORDER_USD, 2.5, 4.99, 5, 5.1, 20, 47.5, 48.45, 50, 190, 191, 1_000, MAX_ORDER_USD];
  const least: number[] = [];
  for (const [on, feeOn] of Object.entries(schedules)) {
    const goesIn = sizes.map((usd) => Number(orderWithin(BigInt(Math.round(usd * 1e6)), feeOn)) / 1e6);
    least.push(...goesIn.map((usd, i) => usd / sizes[i]));
    const apart = sizes.filter((usd, i) => !(goesIn[i] < usd) || !fitsUsd(usd)({ usd: goesIn[i], tokens: null, shareSold: null }));
    check(`stock size: with Sigma's fee taken out of its dollars, every order's own buy fits it (${on})`, apart.length === 0, show(apart));
  }
  check("... and a twentieth is the most that is taken out", Math.min(...least) >= 0.95 && Math.min(...least) < 0.96, show(Math.min(...least)));
  check("... a page that puts the fee on top has bought for the order's dollars", fitsUsd(2)({ usd: 2, tokens: null, shareSold: null }));
  is("stock: a buy made exactly as early as the skew allows is still the slide's", stock(intent({ createdAt: new Date(EARLIEST) })), "confirmed");
  is(
    "stock: an EVM stock's address is the same address in any case",
    stock(intent({ buyCaip2: BASE, buyToken: BASE_STOCK }), { order: stockOrder({ chain: "base", address: BASE_STOCK.toLowerCase() }), buyCaip2: BASE }),
    "confirmed"
  );
}
for (const state of ["REFUNDED", "EXPIRED", "FAILED"]) {
  is(`stock: a buy that ended ${state} is not a fill, and the order is ready again`, stock(intent({ state })), "rejected", /did not go through/);
}
is("stock: a buy that was only QUOTED has sent nothing: not found (yet)", stock(intent({ state: "QUOTED" })), "not-found");
// What a buy that cannot be judged says of itself: enough to ask whose it is,
// and whether it will settle by itself.
const saysOfItself = (r: EvidenceResult) => (r.state === "unavailable" && r.met ? { settling: r.settling === true, ref: r.met.ref, madeAt: r.met.madeAt, usd: r.met.size?.usd, named: r.met.names?.includes(`sig:${BUY_SIGNATURE}`) } : null);
const itself = (settling: boolean) => show({ settling, ref: "intent:cmintent0000000000000001", madeAt: SLID + 2_000, usd: 25, named: true });
// SIGNING is one of them: the row changes when the browser hands back what was
// signed, and that answer can be lost with the buy live on the chain.
for (const state of ["SIGNING", "SOURCE_SUBMITTED", "SOURCE_CONFIRMED", "BRIDGE_PENDING", "DEST_PENDING"]) {
  const r = stock(intent({ state }));
  is(`stock: a buy still ${state} is on its way: never "no such trade", never a fill`, r, "unavailable", /on its way/);
  check(`... and says what it is, and that it settles by itself (${state})`, show(saysOfItself(r)) === itself(true), show(r));
}
for (const state of ["PARTIAL", "NEEDS_REVIEW"]) {
  const r = stock(intent({ state }));
  is(`stock: a buy left ${state} is never a fill and not safely "not a fill"`, r, "unavailable", /only a person/);
  check(`... and says what it is, and that nothing will settle it by itself (${state})`, show(saysOfItself(r)) === itself(false), show(r));
}
for (const state of ["REFUNDED", "EXPIRED", "FAILED"]) {
  const r = stock(intent({ state, failureCode: "BROADCAST_AFTER_RESOLVE" }));
  is(`stock: a buy closed as ${state} whose trade went out all the same is not "nothing was bought"`, r, "unavailable", /only a person/);
  check(`... and says what it is (${state})`, show(saysOfItself(r)) === itself(false), show(r));
}
is("stock: any other reason a buy ended for leaves it ended", stock(intent({ state: "FAILED", failureCode: "SOURCE_FAILED" })), "rejected", /did not go through/);
is("stock: a settled buy is a fill whatever else its row says", stock(intent({ failureCode: "BROADCAST_AFTER_RESOLVE" })), "confirmed");
is("stock: a state this code has never heard of is not guessed at", stock(intent({ state: "SOMETHING_NEW" })), "unavailable");
is("stock: an order on a chain with no stock rail judges nothing", stock(intent(), { buyCaip2: null }), "unavailable");
is("stock: a slide with no time judges nothing", stock(intent(), { order: stockOrder({ fillStartedAt: Number.NaN }) }), "unavailable");

is("not its fill, stock: a settled buy of ANOTHER account", stock(intent({ userId: "user-2" })), "rejected", /another account/);
is("not its fill, stock: this account's settled buy of ANOTHER stock", stock(intent({ buyToken: OTHER_STOCK })), "rejected", /another asset/);
is("not its fill, stock: the same address on ANOTHER network", stock(intent({ buyCaip2: BASE })), "rejected", /another asset/);
is("not its fill, stock: a Solana mint that differs only in its letters' case is another mint", stock(intent({ buyToken: STOCK_MINT.toLowerCase() })), "rejected", /another asset/);
is("not its fill, stock: this account's settled buy from BEFORE the slide", stock(intent({ createdAt: new Date(EARLIEST - 1) })), "rejected", /older than the slide/);
is("not its fill, stock: a settled buy that already filled another order", stock(intent(), { held: true }), "rejected", /already filled another order/);
is("not its fill, stock: a settled buy offered for a sell order", stock(intent(), { order: stockOrder({ side: "sell" }) }), "rejected", /can only be bought/);
// The rail's rows are one account's by their own column, so none of these can
// be the owner's trade from a wallet nobody linked: no warning off any of them.
for (const [what, r] of [
  ["another account's", stock(intent({ userId: "user-2" }))],
  ["another stock's", stock(intent({ buyToken: OTHER_STOCK }))],
  ["one from before the slide", stock(intent({ createdAt: new Date(EARLIEST - 1) }))],
  ["one that already filled another order", stock(intent(), { held: true })],
  ["one that did not go through", stock(intent({ state: "REFUNDED" }))],
] as const) {
  turnedDown(`stock, no warning: ${what}`, r, false, /./);
}

// ── One buy, several names ──
{
  const names = stockIntentNames({ id: "cmintent0000000000000001", sourceTxId: BUY_SIGNATURE, destTxId: DEST_HASH });
  check(
    "stock: a buy is known by its record and by either transaction, a hash in lower case",
    names.length === 3 && names.includes("intent:cmintent0000000000000001") && names.includes(`sig:${BUY_SIGNATURE}`) && names.includes(`tx:${DEST_HASH.toLowerCase()}`),
    show(names)
  );
  check("stock: a buy with no transaction yet has its record's name only", show(stockIntentNames({ id: "cmintent0000000000000001", sourceTxId: null, destTxId: null })) === show(["intent:cmintent0000000000000001"]));
  const viaSig = stock(intent());
  check("stock: however a browser named the buy, the proof is kept under the record's own name", viaSig.state === "confirmed" && viaSig.ref.startsWith("intent:"), show(viaSig));
  // Another slide's own buy is told by the name ITS browser gave, so the proof
  // carries them all: without them two equal buys of one stock, made
  // together, could each be taken for the other's.
  const settled = stock(intent({ sourceTxId: BUY_SIGNATURE, destTxId: DEST_HASH }));
  check(
    "stock: the proof says every name the buy goes by, its own among them",
    settled.state === "confirmed" && show(settled.names) === show(names) && settled.names?.includes(settled.ref) === true,
    show(settled)
  );
}

// ═════════════════════════════ a trade that was FOUND, not named ═════════════════════════════

// ── How close to the slide it must be ──
{
  const second = 1000;
  const solAt = (order: EvidenceOrder, at: number) => sol("buy", curveBuy({ blockTime: at / 1000 }), { order });
  const evmAt = (order: EvidenceOrder, at: number) => evm("buy", { curveTrades: [trade()], blockTimestamp: at / 1000, order });
  const stockAt = (order: EvidenceOrder, at: number) => stock(intent({ createdAt: new Date(at) }), { order });
  for (const [venue, order, at] of [
    ["solana", solOrder("buy"), solAt],
    ["robinhood", evmOrder("buy"), evmAt],
    ["stock", stockOrder(), stockAt],
  ] as const) {
    is(`${venue}: a NAMED trade may be the whole allowance before the slide`, at(order, SLID - FILL_EVIDENCE_SKEW_MS), "confirmed");
    is(`${venue}: ... and not a second more`, at(order, SLID - FILL_EVIDENCE_SKEW_MS - second), "rejected", /older than the slide/);
    is(`${venue}: a FOUND trade may be only this close before it`, at(forSearch(order), SLID - FILL_DISCOVER_SKEW_MS), "confirmed");
    is(`${venue}: ... and not a second more`, at(forSearch(order), SLID - FILL_DISCOVER_SKEW_MS - second), "rejected", /older than the slide/);
    is(`${venue}: a trade a minute before the slide is the slide's when named ...`, at(order, SLID - 60 * second), "confirmed");
    is(`${venue}: ... and a trade made by hand when found`, at(forSearch(order), SLID - 60 * second), "rejected", /older than the slide/);
    is(`${venue}: a FOUND trade half an hour after the slide is still looked at`, at(forSearch(order), SLID + 1800 * second), "confirmed");
    const over = { ...order, notAfter: SLID + 240 * second };
    is(`${venue}: a trade as late as the search was told to look is still the slide's`, at(forSearch(over), SLID + 240 * second), "confirmed");
    is(`${venue}: ... and one a second later is what its owner did by hand since`, at(forSearch(over), SLID + 241 * second), "rejected", /later than the slide/);
  }
  const before = solOrder("sell");
  const after = forSearch(before);
  check("a search is handed the same order in everything but the slide's time", show({ ...after, fillStartedAt: SLID }) === show(before) && before.fillStartedAt === SLID);
  check("a slide with no time still has none", Number.isNaN(forSearch(solOrder("buy", { fillStartedAt: Number.NaN })).fillStartedAt));
}

/** Everything below waits for an answer, so it runs after what is above. */
async function searches(): Promise<void> {
  // ── A search's walk: oldest first, and past what does not fit ──
  {
    /** A trade as a search meets it: judged, with its dollars, as a reader
     *  answers with it. A SOL is $200 here. */
    const found = (side: "buy" | "sell", t: SolanaTransactionLike, name: string): EvidenceResult => {
      const args = { tx: t, order: solOrder(side), owners: [OWNER], launchpadProgram: LAUNCHPAD, dexProgram: DEX, dexPool: POOL, ref: name };
      const r = judgeSolanaLaunchTx(args);
      return r.state === "confirmed" && r.size ? { ...r, size: { ...r.size, usd: quoteInUsd(ownRecorded(args).lamports, 9, 200) } } : r;
    };
    const buyOf = (usd: number, name: string) =>
      found("buy", curveBuy({ logs: curveTradeLog(MINT, OWNER, true, { lamports: BigInt(usd) * 5_000_000n, tokens: 5_000_000n }) }), name);
    const saleOf = (pct: bigint, name: string) =>
      found("sell", curveSell({ logs: curveTradeLog(MINT, OWNER, false, { lamports: 1n, tokens: pct * 10_000n }), tokens: [{ mint: MINT, owner: OWNER, pre: "1000000", post: String(1_000_000n - pct * 10_000n) }] }), name);

    let reads = 0;
    const walk = (
      candidates: EvidenceResult[],
      over: { accept?: AcceptTrade; limit?: number; atOnce?: number; partial?: boolean; failed?: boolean; behind?: boolean; notReached?: boolean; outOfTime?: () => boolean } = {}
    ) => {
      reads = 0;
      return firstTaken({ candidates, judge: async (r) => ((reads += 1), r), limit: 10, ...over });
    };
    const answers = (name: string, r: EvidenceResult, ref: string) => check(name, r.state === "confirmed" && r.ref === ref, show(r));

    answers("search: a $20 buy by hand before the slide's own $500: the slide's is answered with", await walk([buyOf(20, "hand"), buyOf(500, "slide")], { accept: worth(500) }), "slide");
    answers("search: a tenth sold by hand before a stop's own sale of everything: the stop's is", await walk([saleOf(10n, "hand"), saleOf(100n, "stop")], { accept: share(100) }), "stop");
    answers("search: the first of two that fit, which is the one nearest the slide", await walk([buyOf(490, "first"), buyOf(510, "second")], { accept: worth(500) }), "first");
    check("... and nothing is read after it", reads === 1, String(reads));
    answers("search: with nobody to ask whose it is, the first that proves", await walk([buyOf(20, "hand"), buyOf(500, "slide")]), "hand");
    passedOver("search: two trades and neither fits: the order is let go, and its owner is warned", await walk([buyOf(20, "a"), buyOf(5_000, "b")], { accept: worth(500) }));
    is("search: nothing found: no such trade", await walk([], { accept: worth(500) }), "not-found");

    const many = [...Array.from({ length: 10 }, (_x, i) => buyOf(20, `hand-${i}`)), buyOf(500, "slide")];
    is("search: the limit is reached before the one that fits: nothing is concluded", await walk(many, { accept: worth(500) }), "unavailable", /could not be ruled out/);
    check("... after exactly as many reads as are allowed", reads === 10, String(reads));
    answers("search: with room for one more, it is found", await walk(many, { accept: worth(500), limit: 11 }), "slide");
    passedOver("search: ten that do not fit and nothing after them: all of it was read", await walk(many.slice(0, 10), { accept: worth(500) }));
    is("search: no time left for another read: nothing is concluded", await walk(many, { accept: worth(500), outOfTime: () => reads >= 3 }), "unavailable");
    check("... and none was begun after it", reads === 3, String(reads));
    is("search: a list that may not be all of it: nothing is concluded", await walk([buyOf(20, "hand")], { accept: worth(500), partial: true }), "unavailable");
    answers("search: ... unless what fits is on it", await walk([buyOf(500, "slide")], { accept: worth(500), partial: true }), "slide");

    // SEVERAL READ AT ONCE, AND STILL GONE THROUGH IN THEIR ORDER.
    {
      const landed: string[] = [];
      const later = (name: string, ms: number) => ({ name, ms });
      const inTime = async (c: { name: string; ms: number }) => {
        reads += 1;
        await new Promise((resolve) => setTimeout(resolve, c.ms));
        landed.push(c.name);
        return buyOf(500, c.name);
      };
      reads = 0;
      const slowFirst = await firstTaken({ candidates: [later("first", 30), later("second", 1), later("third", 1)], judge: inTime, accept: worth(500), limit: 10, atOnce: 3 });
      answers("search, three at once: the first is the first, though it was the last to be read", slowFirst, "first");
      check("... and it was the last to be read", landed.at(-1) === "first" && landed.length === 3, show(landed));
      is("search, four at once: the limit is held to the read", await walk(many, { accept: worth(500), atOnce: 4 }), "unavailable");
      check("... which is ten, not twelve", reads === 10, String(reads));
      is("search, four at once: no time left stops it between two lots", await walk(many, { accept: worth(500), atOnce: 4, outOfTime: () => reads >= 3 }), "unavailable");
      check("... after the first four", reads === 4, String(reads));
      const words: string[] = [];
      await walk([buyOf(20, "a"), buyOf(20, "b"), buyOf(20, "c")], { atOnce: 3, accept: async (met) => (words.push(met.ref), "theirs") });
      check("search, three at once: whose each is, is asked one after another in their order", show(words) === show(["a", "b", "c"]), show(words));
    }

    // What stays when nothing is taken.
    const warned = found("buy", curveBuy({ signers: [STRANGER, OWNER], logs: curveTradeLog(MINT, STRANGER, true) }), "theirs");
    const plain = found("buy", curveSell(), "other way");
    is("search: a trade that went through and is not provably the owner's is not lost under 'not found'", await walk([plain, warned, buyOf(20, "hand")], { accept: worth(500) }), "rejected", /another account/);
    check("... and still says that it traded", warned.state === "rejected" && warned.traded === true, show(warned));
    is("search: a plain refusal is nothing to keep", await walk([plain, plain], { accept: worth(500) }), "not-found");
    is("search: what could not be read outranks it: nothing is concluded", await walk([warned, NOT_RULED_OUT], { accept: worth(500) }), "unavailable");
    answers("search: and what fits outranks both", await walk([warned, NOT_RULED_OUT, buyOf(500, "slide")], { accept: worth(500) }), "slide");

    // THE TWO KINDS OF "CANNOT TELL". A trade that is there and cannot be
    // judged yet is one nobody may slide on top of; a list that was not read
    // to its end says nothing of what is on it, and must not hold up a wallet
    // that trades a lot, or that strangers send things to.
    const maybe = (r: EvidenceResult) => r.state === "unavailable" && r.maybe === true;
    const plainly = (r: EvidenceResult) => r.state === "unavailable" && r.maybe === undefined;
    const slow: EvidenceResult = { state: "unavailable", why: "the chain could not be read" };
    const fit = { accept: worth(500) };
    const kinds: [string, EvidenceResult, (r: EvidenceResult) => boolean][] = [
      ["a listed trade that cannot be shown: there may be one", await walk([NOT_RULED_OUT], fit), maybe],
      ["a listed trade whose read failed: there may be one", await walk([buyOf(20, "hand"), slow], fit), maybe],
      ["the limit reached with trades unread: only not read", await walk(many, fit), plainly],
      ["no time to read the rest: only not read", await walk(many, { ...fit, outOfTime: () => reads >= 3 }), plainly],
      ["a list that may not be all of it: only not read", await walk([], { ...fit, partial: true }), plainly],
      ["both kinds, the one that could not be judged first: there may be one", await walk([slow, ...many], fit), maybe],
      ["both kinds, and it is the last one read before the limit: there may be one", await walk([...many.slice(0, 9), slow, buyOf(500, "slide")], fit), maybe],
      ["a partial list with one that could not be judged: there may be one", await walk([slow], { ...fit, partial: true }), maybe],
      ["one that could not be judged beside a trade not provably the owner's: there may be one", await walk([warned, slow], fit), maybe],
      ["a list not read to its end outranks a trade not provably the owner's, and is still only not read", await walk([warned], { ...fit, partial: true }), plainly],
      ["... and one of another size", await walk([buyOf(20, "hand")], { ...fit, partial: true }), plainly],
    ];
    for (const [name, r, says] of kinds) check(`search: ${name}`, says(r), show(r));

    // A SOURCE THAT DID NOT ANSWER for the rest is one that is down, and is
    // said as one: an order at its end date waits for it, and one whose list
    // was merely too long to finish does not.
    const isDown = (r: EvidenceResult) => r.state === "unavailable" && r.unread === true;
    const isShort = (r: EvidenceResult) => r.state === "unavailable" && r.notReached === true;
    const down: [string, EvidenceResult, (r: EvidenceResult) => boolean][] = [
      ["a source that would not give the list is down", await walk([], { ...fit, failed: true }), (r) => isDown(r) && plainly(r)],
      ["... though what it did give was all gone through", await walk([buyOf(20, "hand")], { ...fit, partial: true, failed: true }), (r) => isDown(r) && plainly(r)],
      ["... or was more than one search may read", await walk(many, { ...fit, failed: true }), (r) => isDown(r) && plainly(r)],
      ["... or took more time than there was", await walk(many, { ...fit, failed: true, outOfTime: () => reads >= 3 }), (r) => isDown(r) && plainly(r)],
      ["... and it outranks a trade not provably the owner's", await walk([warned], { ...fit, failed: true }), isDown],
      ["one that could not be judged on what it did give: there may be one", await walk([NOT_RULED_OUT], { ...fit, failed: true }), (r) => maybe(r) && !isDown(r)],
      ["a list that was only too long is not a source that is down", await walk([], { ...fit, partial: true }), (r) => !isDown(r)],
      ["... nor is one that nobody had time to finish", await walk(many, { ...fit, outOfTime: () => reads >= 3 }), (r) => !isDown(r)],
      ["a source that is behind and lists nothing is as good as down", await walk([], { ...fit, behind: true }), (r) => isDown(r) && plainly(r)],
      ["... and so it is with a trade of another size on its list", await walk([buyOf(20, "hand")], { ...fit, behind: true }), (r) => isDown(r) && plainly(r)],
      ["... or one not provably the owner's", await walk([warned], { ...fit, behind: true }), isDown],
      ["... but one on it that could not be judged is there", await walk([NOT_RULED_OUT], { ...fit, behind: true }), (r) => maybe(r) && !isDown(r)],
      ["one that is short of where it has to get to has not answered either, and says which it is", await walk([], { ...fit, notReached: true }), (r) => isShort(r) && isDown(r) && plainly(r)],
      ["... whatever else it lists", await walk([buyOf(20, "hand"), warned], { ...fit, notReached: true }), isShort],
      ["... but one on it that could not be judged is there", await walk([NOT_RULED_OUT], { ...fit, notReached: true }), (r) => maybe(r) && !isShort(r)],
      ["... and one that is down or far behind is not said to be short", await walk([], { ...fit, notReached: true, behind: true }), (r) => isDown(r) && !isShort(r)],
    ];
    for (const [name, r, says] of down) check(`search: ${name}`, says(r), show(r));
    check("search: the reader's own answer is not written on", !("maybe" in slow) && !("maybe" in NOT_RULED_OUT), show([slow, NOT_RULED_OUT]));
    check("search: and the reason is the one the reader gave", whyOf(await walk([slow], fit)) === "the chain could not be read");
    check("search: what fits is answered with, whatever could not be judged before it", (await walk([slow, NOT_RULED_OUT, buyOf(500, "slide")], fit)).state === "confirmed");

    // A size that could not be told is not "another size".
    const put: (TradeSize | null)[] = [];
    const noSize = { ...buyOf(500, "unsized"), size: undefined } as EvidenceResult;
    heldUp("search: a trade whose size nobody could read may be this order's: nothing is concluded", await walk([noSize], { accept: async (met) => (put.push(met.size), worth(500)(met)) }), /may be this order's/);
    check("... and it was asked about, with no size", put.length === 1 && put[0] === null, show(put));

    // WHOSE IT IS, in the service's four words.
    const say = (words: Record<string, TradeVerdict>): AcceptTrade => async ({ ref }) => words[ref] ?? "take";
    const [a, b] = [buyOf(500, "a"), buyOf(500, "b")];
    answers("whose: theirs is passed over", await walk([a, b], { accept: say({ a: "theirs" }) }), "b");
    is("whose: ... and leaves nothing behind", await walk([a, b], { accept: say({ a: "theirs", b: "theirs" }) }), "not-found");
    answers("whose: an unlikely one is passed over", await walk([a, b], { accept: say({ a: "unlikely" }) }), "b");
    passedOver("whose: ... and warns when nothing better turns up", await walk([a, b], { accept: say({ a: "unlikely", b: "theirs" }) }));
    heldUp("whose: one that somebody may still name holds the order up", await walk([a, b], { accept: say({ a: "unclear", b: "theirs" }) }));
    heldUp("whose: ... and outranks an unlikely one", await walk([a, b], { accept: say({ a: "unlikely", b: "unclear" }) }));
    const asks: MetTrade[] = [];
    await walk([plain, warned, slow, { ...a, names: ["a", "also a"], madeAt: SLID + 7_000 } as EvidenceResult], { accept: async (met) => (asks.push(met), "take") });
    check("whose: only what proves is asked about, with its names, its time and its size", asks.length === 1 && show(asks[0].names) === show(["a", "also a"]) && asks[0].madeAt === SLID + 7_000 && asks[0].size?.usd === 500, show(asks));

    // AN OLDER ONE COULD NOT BE JUDGED, and a younger one is taken. The answer
    // says so, and the service decides whether the younger can be anybody
    // else's.
    const doubts = (r: EvidenceResult) => r.state === "confirmed" && r.pastDoubt === true;
    const sure = (r: EvidenceResult) => r.state === "confirmed" && r.pastDoubt === undefined;
    const past: [string, EvidenceResult, (r: EvidenceResult) => boolean][] = [
      ["nothing older: there is no doubt", await walk([a]), sure],
      ["an older one of another size is no doubt", await walk([buyOf(20, "hand"), a], fit), sure],
      ["an older one that is another order's is no doubt", await walk([a, b], { accept: say({ a: "theirs" }) }), sure],
      ["an older one that could not be read is a doubt", await walk([slow, a], fit), doubts],
      ["an older one that somebody may still name is a doubt", await walk([a, b], { accept: say({ a: "unclear" }) }), doubts],
      ["an older one whose size nobody could read is a doubt", await walk([noSize, a], fit), doubts],
      ["a list that may not be all of it is a doubt", await walk([a], { ...fit, partial: true }), doubts],
      ["a list that its source did not give all of is a doubt", await walk([a], { ...fit, failed: true }), doubts],
      ["a list that is not from the present is none: what is not on it is younger", await walk([a], { ...fit, behind: true }), sure],
      ["a younger one is not looked at, and is no doubt", await walk([a, slow], fit), sure],
    ];
    for (const [name, r, says] of past) check(`past a doubt: ${name}`, says(r), show(r));

    // HOW FAR BEHIND a node may be and still say that a trade is not there: as
    // far as the service waits for one that landed to be shown.
    const NOW = SLID + 600_000;
    const behindBy = (ms: number) => isBehind(NOW, (NOW - ms) / 1000);
    check("behind: a node as far behind as the service allows for has got to the last moment a trade can have landed", !behindBy(0) && !behindBy(FILL_SHOWN_WITHIN_MS), String(FILL_SHOWN_WITHIN_MS));
    check("behind: ... and one a second further has not", behindBy(FILL_SHOWN_WITHIN_MS + 1_000));
    check("behind: a chain whose clock runs ahead of ours is not behind", !behindBy(-30_000));
    check("behind: a node that gave no time, or none that is one, cannot say", isBehind(NOW, null) && isBehind(NOW, Number.NaN));

    // AN OLDER ONE STILL SETTLING stands in front of a younger that is taken.
    const met = (usd: number, ref: string): MetTrade => ({ ref, names: [ref], madeAt: SLID + 1_000, size: { usd, tokens: null, shareSold: null, shareLeft: null } });
    const onItsWay = (usd: number): EvidenceResult => ({ state: "unavailable", why: "still on its way", met: met(usd, "older"), settling: true });
    const stuck = (usd: number): EvidenceResult => ({ state: "unavailable", why: "only a person can tell", met: met(usd, "older") });
    heldUp("settling: an older one that may be this order's is waited for", await walk([onItsWay(500), a], fit), /still on its way/);
    const told: MetTrade[] = [];
    await walk([onItsWay(500), stuck(500), a], { accept: async (m) => (told.push(m), "unlikely") });
    check("settling: whose it is, is asked with the word that it settles by itself, and only of that one", show(told.map((m) => m.settling === true)) === show([true, false, false]), show(told));
    check("settling: ... unless it is another size", sure(await walk([onItsWay(20), a], fit)));
    check("settling: ... or another order's", sure(await walk([onItsWay(500), a], { accept: say({ older: "theirs" }) })));
    heldUp("settling: with nothing after it, it is waited for all the same", await walk([onItsWay(500)], fit), /still on its way/);
    passedOver("settling: one of another size and nothing else: a warning", await walk([onItsWay(20)], fit));
    check("settling: a younger one stands in front of nothing", sure(await walk([a, onItsWay(500)], fit)));
    check("settling: one that nothing will settle by itself is passed, with a doubt", doubts(await walk([stuck(500), a], fit)));
    heldUp("settling: ... and holds the order up with nothing after it", await walk([stuck(500)], fit), /only a person/);
  }

  // ── Which of an account's stock buys since the slide ──
  {
    const find = (intents: StockIntentLike[], held: string[] = [], over: { accept?: AcceptTrade; partial?: boolean } = {}) =>
      judgeStockCandidates({ intents, held: new Set(held), order: stockOrder(), buyCaip2: SOLANA_MAIN, ...over });
    is("stock search: no buy since the slide is no such trade", await find([]), "not-found");
    const first = await find([intent({ id: "cmintent000000000000000a" }), intent({ id: "cmintent000000000000000b" })]);
    check("stock search: the earliest settled buy is the fill", first.state === "confirmed" && first.ref === "intent:cmintent000000000000000a", show(first));
    const second = await find([intent({ id: "cmintent000000000000000a" }), intent({ id: "cmintent000000000000000b" })], ["cmintent000000000000000a"]);
    check("stock search: a buy that already fills another order is passed over for the next", second.state === "confirmed" && second.ref === "intent:cmintent000000000000000b", show(second));
    is("stock search: the only buy is another order's: no such trade", await find([intent()], ["cmintent0000000000000001"]), "not-found");
    is("stock search: a buy still on its way means nothing is concluded yet", await find([intent({ state: "SOURCE_SUBMITTED" })]), "unavailable", /on its way/);
    for (const [state, held] of [
      ["SIGNING", true],
      ["SOURCE_SUBMITTED", true],
      ["BRIDGE_PENDING", true],
      ["DEST_PENDING", true],
      ["PARTIAL", true],
      ["NEEDS_REVIEW", true],
      ["A_STATE_NOBODY_KNOWS", true],
      ["QUOTED", false],
      ["EXPIRED", false],
      ["REFUNDED", false],
      ["FAILED", false],
    ] as const) {
      const r = await find([intent({ state })]);
      check(`stock search: a buy that is ${state} ${held ? "holds a new slide back" : "holds nobody up"}`, held ? r.state === "unavailable" && r.maybe === true : r.state === "not-found", show(r));
    }
    heldUp("stock search: a buy closed as FAILED whose trade went out all the same holds a new slide back", await find([intent({ state: "FAILED", failureCode: "BROADCAST_AFTER_RESOLVE" })]));
    // Two equal buys slid seconds apart, the second settled first.
    const early = (state: string) => intent({ id: "cmintent000000000000000a", state });
    const late = intent({ id: "cmintent000000000000000b", createdAt: new Date(SLID + 8_000) });
    is("stock search: an earlier buy still on its way is waited for, though a later one has settled", await find([early("BRIDGE_PENDING"), late]), "unavailable", /on its way/);
    const over = await find([early("NEEDS_REVIEW"), late]);
    check("stock search: ... and one only a person can settle is not, and the answer says that it was passed", over.state === "confirmed" && over.ref === "intent:cmintent000000000000000b" && over.pastDoubt === true, show(over));
    is("stock search: only buys that never went out or did not go through: no such trade", await find([intent({ state: "EXPIRED" }), intent({ state: "QUOTED" }), intent({ state: "REFUNDED" })]), "not-found");
    is("stock search: a chain with no stock rail judges nothing, candidates or none", await judgeStockCandidates({ intents: [], held: new Set(), order: stockOrder(), buyCaip2: null }), "unavailable");
    const byHand = intent({ id: "cmintent000000000000000a", notionalMicroUsd: 5_000_000n });
    const slides = intent({ id: "cmintent000000000000000b", notionalMicroUsd: 100_000_000n });
    const fitted = await find([byHand, slides], [], { accept: worth(100) });
    check("stock search: a $5 buy by hand before the order's own $100: the order's is the fill", fitted.state === "confirmed" && fitted.ref === "intent:cmintent000000000000000b", show(fitted));
    const passing = await find([{ ...byHand, state: "BRIDGE_PENDING" }, slides], [], { accept: worth(100) });
    check("stock search: a $5 buy by hand still on its way holds up nothing", passing.state === "confirmed" && passing.ref === "intent:cmintent000000000000000b" && !passing.pastDoubt, show(passing));
    is("stock search: a $5 buy by hand, and the order's own still on its way: nothing is concluded yet", await find([byHand, { ...slides, state: "BRIDGE_PENDING" }], [], { accept: worth(100) }), "unavailable", /on its way/);
    passedOver("stock search: a $5 buy by hand and nothing else", await find([byHand], [], { accept: worth(100) }));
    is("stock search: more buys than were read, and none that fits: nothing is concluded", await find([byHand], [], { accept: worth(100), partial: true }), "unavailable");
  }
}

// ═════════════════════════════ what the judges assume, held against its source ═════════════════════════════

const ROOT = join(__dirname, "../../../..");
const eight = (text: string): number[] => [...createHash("sha256").update(text).digest().subarray(0, 8)];

// The two events' names are what Anchor derives them to be.
check("the launchpad's trade event is named as Anchor names it", show(eight("event:TradeEvent")) === show(TRADE_EVENT_NAME), show(eight("event:TradeEvent")));
check("the pool program's swap event is named as Anchor names it", show(eight("event:SwapEvent")) === show(SWAP_EVENT_NAME), show(eight("event:SwapEvent")));

// The layouts the judges read are the programs' own, from the interface files
// the programs build to. A checkout without them (they are build output) is
// told so and is not failed for it.
interface Idl {
  events?: { name: string; discriminator?: number[] }[];
  types?: { name: string; type?: { fields?: { name: string; type: unknown }[] } }[];
}
function layoutOf(file: string, event: string): { name: number[] | null; head: string } | null {
  const path = join(ROOT, "target/idl", file);
  if (!existsSync(path)) return null;
  const idl = JSON.parse(readFileSync(path, "utf8")) as Idl;
  const fields = idl.types?.find((t) => t.name === event)?.type?.fields ?? [];
  return {
    name: idl.events?.find((e) => e.name === event)?.discriminator ?? null,
    head: fields
      .slice(0, 5)
      .map((f) => `${f.name}:${String(f.type)}`)
      .join(" "),
  };
}
for (const [file, event, name, head] of [
  ["sigma_launchpad.json", "TradeEvent", TRADE_EVENT_NAME, "mint:pubkey trader:pubkey is_buy:bool sol_amount:u64 token_amount:u64"],
  ["sigma_dex.json", "SwapEvent", SWAP_EVENT_NAME, "pool:pubkey trader:pubkey sol_to_token:bool amount_in:u64 amount_out:u64"],
] as const) {
  const built = layoutOf(file, event);
  if (!built) {
    console.log(`note: target/idl/${file} is not in this checkout; ${event}'s layout was not held against it`);
    continue;
  }
  check(`${event} carries the name the judge looks for (target/idl/${file})`, show(built.name) === show(name), show(built.name));
  check(`${event} opens with the asset, the trader, the side and the two amounts, in that order`, built.head === head, built.head);
}

// Every state the rail can put a buy in has an answer of its own here: a new
// one must be given its meaning, not fall through to "unknown to this code".
{
  const schema = readFileSync(join(ROOT, "prisma/schema.prisma"), "utf8");
  const body = /enum IntentState \{([\s\S]*?)\n\}/.exec(schema)?.[1] ?? "";
  const states = body
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => /^[A-Z_]+$/.test(l));
  check("the rail's states were read from the schema", states.length >= 12 && states.includes("FILLED"), show(states));
  const unknown = states.filter((s) => /does not know/.test(whyOf(stock(intent({ state: s })))));
  check("every state of the rail has its own answer", unknown.length === 0, unknown.join(", "));
  const fills = states.filter((s) => stock(intent({ state: s })).state === "confirmed");
  check("and exactly one of them is a fill", show(fills) === show(["FILLED"]), show(fills));
}

// A Robinhood launch's token has the decimals the judge counts it in: every
// contract the launchpad mints one from takes the library's ERC-20 as it is.
{
  const source = (path: string): string | null => {
    const full = join(ROOT, path);
    return existsSync(full) ? readFileSync(full, "utf8") : null;
  };
  for (const name of ["SigmaLaunchToken", "SigmaGoldToken", "SigmaBagworkToken"]) {
    const text = source(`contracts/evm/${name}.sol`) ?? "";
    check(`${name} is the library's ERC-20 and says nothing of its own about decimals`, new RegExp(`contract ${name} is ERC20 \\{`).test(text) && !/function decimals/.test(text));
  }
  const library = source("node_modules/@openzeppelin/contracts/token/ERC20/ERC20.sol");
  if (library === null) console.log("note: the contracts' library is not in this checkout; its eighteen decimals were not read");
  else check("the library's ERC-20 has eighteen", /function decimals\(\) public view virtual returns \(uint8\) \{\s*return 18;/.test(library));
  const one = evm("buy", { curveTrades: [trade({ tokenAmount: 10n ** 18n })] });
  check("the judge counts them, and so do the prices", one.state === "confirmed" && one.size?.tokens === 1 && robinhoodCurveSpotEth(10n ** 18n, 10n ** 18n) === 1);
}

// Some launch tokens keep a cut of every transfer, and the share a sale is
// then given is of what reached the venue (evidenceMatch.ts `shareOf`). With
// the largest cut the contracts let a token have, a sale of everything must
// still pass the service's test for one: past that, the server could never
// find such a sale by itself.
{
  for (const [file, cap] of [
    ["programs/sigma-launchpad/src/constants.rs", /^pub const BAGWORK_MAX_TAX_BPS: u16 = ([\d_]+);$/m],
    ["programs/sigma-dex/src/constants.rs", /^pub const BAGWORK_MAX_TAX_BPS: u16 = ([\d_]+);$/m],
    ["contracts/evm/SigmaBagworkToken.sol", /^\s*uint16 public constant MAX_TAX_BPS = ([\d_]+);$/m],
  ] as const) {
    const full = join(ROOT, file);
    // Not there, or worded otherwise: no cap is known, and the check says so.
    const largest = BigInt((cap.exec(existsSync(full) ? readFileSync(full, "utf8") : "")?.[1] ?? "0").replace(/_/g, ""));
    const had = 10_000n * 10n ** 18n;
    const reached = had - (had * largest) / 10_000n;
    const onSolana = sol("sell", curveSell({ logs: curveTradeLog(MINT, OWNER, false, { lamports: 1n, tokens: 1_000_000n - 100n * largest }), tokens: [{ mint: MINT, owner: OWNER, pre: "1000000", post: "0" }] }));
    const sold = [trade({ isBuy: false, tokenAmount: reached })];
    const onRobinhood = evm("sell", { curveTrades: sold, transfers: movesOf(sold, [], largest), heldBefore: new Map([[E_OWNER.toLowerCase(), had]]) });
    for (const [chain, r] of [["solana", onSolana], ["robinhood", onRobinhood]] as const) {
      const size = r.state === "confirmed" ? (r.size ?? null) : null;
      check(`${file}: a ${chain} sale of everything, at the largest cut a token can keep, still passes for one`, largest > 0n && size !== null && (size.shareSold ?? 1) < 1 && fitsPct(100)(size), show([largest, size]));
      check(`${file}: ... and is known to have left nothing, whatever the order asked for`, [100, 25, null].every((sizePct) => sellsAll({ kind: "stop-loss", sizePct, fillTokens: null }, size)), show(size));
    }
    // (And an order that was handed a count is held against what LEFT the wallet:
    // up to this much more than reached the venue is such a cut.)
    check(`${file}: ... which is as much as the service takes for one`, Number(largest) / 10_000 <= TRANSFER_CUT_MOST && TRANSFER_CUT_MOST - Number(largest) / 10_000 < 0.001, show([largest, TRANSFER_CUT_MOST]));
  }
}

// What the readers' own code says, where a run could pass by luck.
{
  const code = (name: string) => readFileSync(join(__dirname, name), "utf8").replace(/^\s*\/\/.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "");
  const files = ["evidence.ts", "evidenceSolana.ts", "evidenceEvm.ts", "evidenceStock.ts", "evidenceMatch.ts", "wallets.ts"];
  const named = files.filter((f) => /fillReported/.test(code(f)));
  check("no reader looks at what a browser merely reported of a slide", named.length === 0, named.join(", "));
  const asks = files.flatMap((f) => [...code(f).matchAll(/spotOrder\.findMany\(\{\s*where: \{([^}]*\}[^}]*)\}/g)].map((m) => m[1].replace(/\s+/g, " ").trim()));
  check("each of the three asks the orders table once, and only whether ANOTHER order is filled by these trades", asks.length === 3 && asks.every((w) => /^id: \{ not: order\.id \}, fillRef: \{ in: /.test(w)), show(asks));
  // A trade is bounded by the slide's own time and by nothing else. A reader
  // reads the clock to know when to stop reading, and how old the chain's own
  // time is by it.
  const clocks = files.flatMap((f) => [...code(f).matchAll(/[^\n]*(?:Date\.now\(\)|new Date\(\))[^\n]*/g)].map((m) => `${f}: ${m[0].trim()}`));
  const stops = clocks.filter((c) => /^evidence(Solana|Evm)\.ts: outOfTime: \(\) => Date\.now\(\) >= stopAt,$/.test(c));
  const ages = clocks.filter((c) => /^evidence(Solana|Evm)\.ts: const askedAt = Date\.now\(\);$/.test(c));
  const spoken = files.flatMap((f) => [...code(f).matchAll(/[^\n]*\baskedAt\b[^\n]*/g)].map((m) => m[0].trim())).filter((l) => l !== "const askedAt = Date.now();");
  check(
    "no reader holds a trade against the clock",
    stops.length === 2 && ages.length === 2 && clocks.every((c) => stops.includes(c) || ages.includes(c) || c.startsWith("evidence.ts: ")) && spoken.length === 2 && spoken.every((l) => /behind: isBehind\(askedAt, /.test(l)),
    show([clocks, spoken])
  );
  // The one bound, whether there is a time at all, and the search's own move
  // of it. With those taken out the slide's time is not spoken of again.
  const rest = files.filter((f) =>
    /fillStartedAt/.test(
      code(f)
        .replace(/Number\.isFinite\(order\.fillStartedAt\)/g, "")
        .replace(/order\.fillStartedAt - FILL_EVIDENCE_SKEW_MS/g, "")
        .replace("fillStartedAt: order.fillStartedAt + (FILL_EVIDENCE_SKEW_MS - FILL_DISCOVER_SKEW_MS)", "")
    )
  );
  check("a trade is held against the slide's time less the one allowance, and against no other time", rest.length === 0, rest.join(", "));
}

// ═════════════════════════════ C. the readers themselves ═════════════════════════════

async function readers(): Promise<void> {
  type Row = Record<string, unknown>;

  // ── The stand-ins ──
  // Nothing below may reach a network; anything that tried would be counted.
  let reached = 0;
  globalThis.fetch = (() => {
    reached += 1;
    return Promise.reject(new Error("there is no network here"));
  }) as typeof fetch;
  // What the readers' modules read when they are loaded: made-up addresses on
  // the two test networks.
  Object.assign(process.env, {
    NEXT_PUBLIC_SOLANA_NETWORK: "devnet",
    NEXT_PUBLIC_SIGMA_PROGRAM_ID: LAUNCHPAD,
    NEXT_PUBLIC_SIGMA_DEX_PROGRAM_ID: DEX,
    NEXT_PUBLIC_PLATFORM_TREASURY: key(9),
    // Read by the same module and used by nothing here; it says so aloud when
    // they are missing.
    NEXT_PUBLIC_SIGMA_PREDICTIONS_PROGRAM_ID: key(8),
    NEXT_PUBLIC_PREDICTION_ADMIN: key(8),
    NEXT_PUBLIC_ROBINHOOD_NETWORK: "testnet",
    NEXT_PUBLIC_SIGMA_LAUNCHPAD_EVM: CURVE,
  });
  /* eslint-disable @typescript-eslint/no-require-imports */
  const viem = require("viem") as typeof import("viem");
  const spl = require("@solana/spl-token") as typeof import("@solana/spl-token");
  const { PublicKey } = require("@solana/web3.js") as typeof import("@solana/web3.js");
  const solanaConfig = require("@/lib/solanaConfig") as Record<string, unknown>;
  const { CURVE_EVENTS_ABI, POOL_EVENTS_ABI } = require("@/lib/evm/tradeAbi") as typeof import("@/lib/evm/tradeAbi");
  /* eslint-enable @typescript-eslint/no-require-imports */

  const up = { database: false, tape: false, solana: false, silent: false, lists: false, secondPage: false, clock: false, rate: false, receipts: false, logs: false, asOf: false, newest: false };
  const down = { ...up };
  const table = (rows: () => Row[], onAsk?: (where: Row) => void) => {
    const holds = (row: Row, where: Row): boolean =>
      Object.entries(where).every(([column, want]) => {
        if (column === "OR") return (want as Row[]).some((w) => holds(row, w));
        const have = row[column];
        if (want === null || typeof want !== "object") return have === want;
        const w = want as { in?: unknown[]; not?: unknown; gte?: Date; lte?: Date; equals?: string };
        if (w.in) return w.in.includes(have);
        if (w.not !== undefined) return have !== w.not;
        if (w.gte || w.lte) {
          if ([w.gte, w.lte].some((d) => d && Number.isNaN(d.getTime()))) throw new Error("that is no date");
          const at = (have as Date).getTime();
          return (!w.gte || at >= w.gte.getTime()) && (!w.lte || at <= w.lte.getTime());
        }
        if (w.equals !== undefined) return typeof have === "string" && have.toLowerCase() === w.equals.toLowerCase();
        throw new Error(`the stand-in does not know what is asked of ${column}`);
      });
    const findMany = async (q: { where: Row; select?: Row; orderBy?: { createdAt: "asc" | "desc" }; take?: number }): Promise<Row[]> => {
      if (down.database) throw new Error("the database is down");
      onAsk?.(q.where);
      const time = (r: Row) => (r.createdAt as Date).getTime();
      const found = rows().filter((r) => holds(r, q.where));
      if (q.orderBy) found.sort((a, b) => (q.orderBy!.createdAt === "asc" ? time(a) - time(b) : time(b) - time(a)));
      // Only what was asked for comes back, as from the real one.
      return found.slice(0, q.take ?? found.length).map((r) => Object.fromEntries(Object.keys(q.select ?? r).map((k) => [k, r[k]])));
    };
    return { findMany, findUnique: async (q: { where: Row; select?: Row }) => (await findMany(q))[0] ?? null };
  };
  let moreWallets: Row[] = [];
  let tapes: Row[] = [];
  let intents: Row[] = [];
  let orders: { id: string; fillRef: string | null; fillReportedRef: string | null }[] = [];
  let columnsAsked: string[] = [];
  const prisma = {
    wallet: table(() => [
      { userId: "user-1", address: OWNER, chainType: "SOLANA" },
      { userId: "user-1", address: E_OWNER, chainType: "EVM" },
      { userId: "user-2", address: STRANGER, chainType: "SOLANA" },
      ...moreWallets,
    ]),
    user: table(() => ["user-1", "user-2", "user-3"].map((id) => ({ id, embeddedWalletAddress: null, walletAddress: null }))),
    tokenTrade: table(() => {
      if (down.tape) throw new Error("the tape is down");
      return tapes;
    }),
    dexSwap: table(() => []),
    crossChainIntent: table(() => intents),
    spotOrder: table(
      () => orders,
      (where) => columnsAsked.push(...Object.keys(where))
    ),
  };

  // Solana: the transactions there are, and for each account the ones that
  // name it, newest first.
  const sig = (n: number) => {
    const bytes = Buffer.alloc(64, (n % 255) + 1);
    bytes.writeUInt32BE(n, 60);
    return bs58.encode(bytes);
  };
  let onChain = new Map<string, SolanaTransactionLike>();
  let naming = new Map<string, { signature: string; err: unknown; blockTime: number | null }[]>();
  let read: string[] = [];
  let listed: string[] = [];
  /** How sure of itself the chain was asked to be, and of what version. */
  const asking = new Set<string>();
  /** Transactions in a newer form than was asked for. */
  let newer = new Set<string>();
  /** How long each read of a transaction seems to take, by the clock. */
  let slowness = 0;
  let clock = 0;
  // Where the node that gives the chain's clock has got to, how many seconds
  // its time is behind the present, and how many slots further back the node
  // is that gives the lists.
  const SLOT = 480_000_000;
  let solanaBehind = 0;
  let listsShort = 0;
  const CLOCK_OWNER = "Sysvar1111111111111111111111111111111111111";
  let clockOwner = CLOCK_OWNER;
  const clocksAsked: string[] = [];
  const solana = {
    getAccountInfoAndContext: async (account: { toBase58(): string }, how: unknown) => {
      clocksAsked.push(account.toBase58());
      asking.add(show(how));
      if (down.clock) throw new Error("https://node.invalid/?api-key=not-for-an-order's-history");
      const data = Buffer.alloc(40);
      data.writeBigInt64LE(BigInt(Math.floor(Date.now() / 1000) - solanaBehind), 32);
      return { context: { slot: SLOT }, value: { owner: new PublicKey(clockOwner), data } };
    },
    getParsedTransaction: async (signature: string, how: unknown) => {
      read.push(signature);
      asking.add(show(how));
      clock += slowness;
      if (down.silent) return new Promise<never>(() => {});
      if (down.solana) throw new Error("https://node.invalid/?api-key=not-for-an-order's-history");
      if (newer.has(signature)) throw Object.assign(new Error("Transaction version (1) is not supported"), { code: -32015 });
      return onChain.get(signature) ?? null;
    },
    /** The newest first, a page at a time, as the chain gives them. A node
     *  that has not got to the slot it is asked for gives none. */
    getSignaturesForAddress: async (account: { toBase58(): string }, o: { limit: number; before?: string; minContextSlot?: number }, how: unknown) => {
      listed.push(account.toBase58());
      asking.add(show(how));
      if (SLOT - listsShort < (o.minContextSlot ?? 0)) throw Object.assign(new Error("Minimum context slot has not been reached"), { code: -32016 });
      if (down.lists || (down.secondPage && o.before !== undefined)) throw new Error("the node will not list");
      const all = naming.get(account.toBase58()) ?? [];
      const from = o.before === undefined ? 0 : all.findIndex((x) => x.signature === o.before) + 1;
      return all.slice(from, from + Math.min(o.limit, 1_000));
    },
  };
  const keeps = (wallet: string, program = spl.TOKEN_2022_PROGRAM_ID) =>
    spl.getAssociatedTokenAddressSync(new PublicKey(MINT), new PublicKey(wallet), true, program).toBase58();
  /** Put a transaction on the chain, on the list of every account it names. */
  const land = (n: number, t: SolanaTransactionLike, names: string[] = [OWNER, keeps(OWNER)]) => {
    onChain.set(sig(n), t);
    for (const account of names) naming.set(account, [{ signature: sig(n), err: null, blockTime: t.blockTime ?? null }, ...(naming.get(account) ?? [])]);
  };
  const buys = (usd: number, afterMs: number) =>
    curveBuy({ blockTime: (SLID + afterMs) / 1000, logs: curveTradeLog(MINT, OWNER, true, { lamports: BigInt(usd) * 5_000_000n, tokens: 5_000_000n }) });

  // Robinhood: one trade to a transaction, one transaction to a block.
  let head = 9_000n;
  let headAsked = 0;
  /** How many seconds the newest block is from before the present, and how many
   *  blocks further back the node is that searches the logs. */
  let evmBehind = 0;
  let logsShort = 0n;
  interface EvmTrade { n: number; at: number; buy: boolean; tokens: bigint; wei: bigint; trader: string; block: bigint; inPool: boolean }
  let evmTrades: EvmTrade[] = [];
  /** Where the launchpad says the token trades once it has left the curve. */
  let marketPool = ZERO_ADDRESS;
  /** ... and what it says of that as of a trade's own block, where the node
   *  that is asked for the newest is behind. */
  let poolByBlock: string | null = null;
  /** The market has left its curve. */
  let leftCurve = false;
  /** What the owner held from each block on, and the oldest block the node
   *  still has the state of. */
  let holding: [bigint, bigint][] = [];
  let stateFrom = 0n;
  /** The token's own record of what moved. */
  let moves: { n: number; block: bigint; from: string; to: string; value: bigint }[] = [];
  /** Trades the node lists and has no receipt for. */
  let unshown = new Set<number>();
  /** ... and ones that failed: a receipt, and nothing in any list. */
  let reverted = new Set<number>();
  let evmReads: string[] = [];
  const hashOf = (n: number) => `0x${n.toString(16).padStart(64, "0")}` as `0x${string}`;
  const logOf = (t: EvmTrade) => ({
    address: (t.inPool ? MARKET_POOL : CURVE) as `0x${string}`,
    transactionHash: hashOf(t.n),
    blockHash: hashOf(100_000 + t.n),
    blockNumber: t.block,
    logIndex: 0,
    transactionIndex: 0,
    removed: false,
    topics: (t.inPool
      ? viem.encodeEventTopics({ abi: POOL_EVENTS_ABI, eventName: "Swap", args: { trader: t.trader as `0x${string}` } })
      : viem.encodeEventTopics({ abi: CURVE_EVENTS_ABI, eventName: "Trade", args: { token: TOKEN as `0x${string}`, trader: t.trader as `0x${string}` } })) as [`0x${string}`, ...`0x${string}`[]],
    // The side, then the figures: the curve writes the quote first, the pool
    // what went in first.
    data: viem.encodeAbiParameters(
      [{ type: "bool" }, ...Array.from({ length: t.inPool ? 3 : 7 }, () => ({ type: "uint256" }) as const)],
      (t.inPool ? [t.buy, ...(t.buy ? [t.wei, t.tokens] : [t.tokens, t.wei]), 0n] : [t.buy, t.wei, t.tokens, 0n, 0n, 1n, 1n, 1n]) as never
    ),
  });
  /** The token's own lines in the receipt: what moved between the trader and
   *  the venue, and the cut that the token keeps of it. */
  let cutBps = 0n;
  const movedOf = (t: EvmTrade) => {
    const event = { trader: t.trader, tokenAmount: t.tokens, isBuy: t.buy, emitter: t.inPool ? MARKET_POOL : CURVE, token: TOKEN, quoteAmount: t.wei };
    return movesOf([event], [], cutBps).map((m) => ({
      ...logOf(t),
      address: m.emitter as `0x${string}`,
      topics: viem.encodeEventTopics({ abi: viem.erc20Abi, eventName: "Transfer", args: { from: m.from.toLowerCase() as `0x${string}`, to: m.to.toLowerCase() as `0x${string}` } }) as [`0x${string}`, ...`0x${string}`[]],
      data: viem.encodeAbiParameters([{ type: "uint256" }], [m.value]),
    }));
  };
  const node = {
    getBlockNumber: async () => {
      throw new Error("a number says nothing of its block's age");
    },
    getTransactionReceipt: async ({ hash }: { hash: `0x${string}` }) => {
      evmReads.push("receipt");
      if (down.receipts) throw new Error("https://node.invalid/a-key-that-is-not-for-an-order's-history");
      const t = evmTrades.find((x) => hashOf(x.n) === hash);
      if (!t || unshown.has(t.n)) throw new viem.TransactionReceiptNotFoundError({ hash });
      if (reverted.has(t.n)) return { status: "reverted", transactionHash: hashOf(t.n), blockHash: hashOf(100_000 + t.n), blockNumber: t.block, logs: [] };
      return { status: "success", transactionHash: hashOf(t.n), blockHash: hashOf(100_000 + t.n), blockNumber: t.block, logs: [...movedOf(t), logOf(t)] };
    },
    getBlock: async (q: { blockHash?: string; blockNumber?: bigint; blockTag?: string }) => {
      if (q.blockTag === "latest") {
        headAsked += 1;
        if (down.newest) throw new Error("https://node.invalid/a-key-that-is-not-for-an-order's-history");
        return { number: head, timestamp: BigInt(Math.floor(Date.now() / 1000) - evmBehind) };
      }
      evmReads.push("block");
      const t = evmTrades.find((x) => (q.blockHash ? hashOf(100_000 + x.n) === q.blockHash : x.block === q.blockNumber));
      if (!t) throw new Error("no such block");
      return { timestamp: BigInt(t.at / 1000) };
    },
    readContract: async (q: { functionName: string; args: string[]; blockNumber?: bigint }) => {
      evmReads.push(q.functionName);
      if (q.functionName === "markets") {
        // Asked as of a block, and asked for what is newest: a node that is
        // behind says of the second what was true some blocks ago.
        if (q.blockNumber !== undefined && down.asOf) throw new Error("the node does not have that block yet");
        const known = q.blockNumber === undefined ? marketPool : (poolByBlock ?? marketPool);
        return [q.args[0], ZERO_ADDRESS, ...Array(9).fill(0n), ZERO_ADDRESS, leftCurve, false, false, 0n, known, 0n];
      }
      if (q.functionName !== "balanceOf" || q.blockNumber === undefined) throw new Error(`the stand-in was not told of ${q.functionName}`);
      if (q.blockNumber < stateFrom) throw new Error("historical state is not available");
      return holding.filter(([from]) => from <= q.blockNumber!).at(-1)?.[1] ?? 0n;
    },
    getLogs: async (q: { address: string; event: { name: string }; args: { trader?: string[]; to?: string; from?: string }; fromBlock: bigint; toBlock: bigint }) => {
      if (down.logs) throw new Error("the node will not search");
      if (q.toBlock > head - logsShort) throw new Error("block range extends beyond current head block");
      const within = (block: bigint) => block >= q.fromBlock && block <= q.toBlock;
      if (q.event.name === "Transfer") {
        const same = (a: string, b?: string) => a.toLowerCase() === b?.toLowerCase();
        return moves
          .filter((m) => same(q.address, TOKEN) && within(m.block) && (q.args.to ? same(m.to, q.args.to) : same(m.from, q.args.from)))
          .map((m) => ({ transactionHash: hashOf(m.n), args: { value: m.value } }));
      }
      return evmTrades
        .filter((t) => !reverted.has(t.n) && logOf(t).address === q.address && q.args.trader?.includes(t.trader.toLowerCase()) && within(t.block))
        .map((t) => ({ ...logOf(t), args: { isBuy: t.buy, quoteIn: t.buy } }));
    },
  };
  const ONE = 10n ** 18n;
  const evmTrade = (n: number, afterMs: number, over: Partial<EvmTrade> = {}) =>
    evmTrades.push({ n, at: SLID + afterMs, buy: true, tokens: ONE, wei: ONE / 10n, trader: E_OWNER, block: BigInt(1_000 + n), inPool: false, ...over });

  // The coins' rates, as the price readers give them (pricesDecide.ts `RateRead`).
  const rate = (usd: number) => async () => (down.rate ? { ok: false, detail: "no rate" } : { ok: true, usd });

  const stub = (request: string, exports: Record<string, unknown>): void => {
    const path = require.resolve(request);
    require.cache[path] = { id: path, filename: path, loaded: true, exports } as unknown as NodeJS.Module;
  };
  stub("server-only", {});
  stub("@/lib/prisma", { prisma });
  delete process.env.SOLANA_RPC_URL;
  stub("@/lib/solanaConfig", { ...solanaConfig, getConnection: () => solana });
  stub("./pricesSolana", { solRate: rate(200) });
  stub("./pricesEvm", { ethRate: rate(3_000) });
  stub("viem", { ...viem, createPublicClient: () => node });
  // The rail's own settlement: what it is asked about, and what it does with it.
  // Which states it takes for open is its own word (OPEN_STATES), so the rest of it stays.
  type Node = import("@solana/web3.js").Connection;
  let railAsked: { buy: Row; node: string }[] = [];
  let railDoes: (buy: Row, node: Node) => unknown = () => undefined;
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const rail = require("@/lib/execution/advanceIntent") as typeof import("@/lib/execution/advanceIntent");
  stub("@/lib/execution/advanceIntent", {
    ...rail,
    bringUpToDate: async (buy: Row, chain: Node) => {
      railAsked.push({ buy, node: chain.rpcEndpoint });
      await railDoes(buy, chain);
    },
  });
  // What the function that asks is told to wait for before it ends. (Outside of anybody's
  // request there is none to tell, and the framework says so.)
  const itsFunction = { waitsFor: [] as Promise<unknown>[], is: true };
  stub("next/server", {
    after: (work: Promise<unknown>) => {
      if (!itsFunction.is) throw new Error("nobody's request");
      itsFunction.waitsFor.push(work);
    },
  });
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { createFillEvidence } = require("./evidence") as typeof import("./evidence");
  const evidence = createFillEvidence();
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const loaded = (request: string): unknown => require(request);

  const realNow = Date.now;
  Date.now = () => realNow() + clock;
  const reset = () => {
    Object.assign(down, up);
    moreWallets = [];
    tapes = [];
    intents = [];
    orders = [];
    columnsAsked = [];
    onChain = new Map();
    naming = new Map();
    read = [];
    listed = [];
    newer = new Set();
    slowness = 0;
    solanaBehind = 0;
    listsShort = 0;
    clockOwner = CLOCK_OWNER;
    head = 9_000n;
    evmBehind = 0;
    logsShort = 0n;
    moves = [];
    unshown = new Set();
    reverted = new Set();
    evmTrades = [];
    marketPool = ZERO_ADDRESS;
    poolByBlock = null;
    leftCurve = false;
    cutBps = 0n;
    holding = [];
    stateFrom = 0n;
    evmReads = [];
    railAsked = [];
    railDoes = () => undefined;
  };
  const answers = (name: string, r: EvidenceResult, ref: string, pastDoubt = false) =>
    check(name, r.state === "confirmed" && r.ref === ref && (r.pastDoubt === true) === pastDoubt, show(r));

  // ── Solana ──
  const [BUY, SELL] = [solOrder("buy"), solOrder("sell")];
  reset();
  land(1, curveBuy());
  sized("reader, solana: a named buy, with its dollars at what a SOL is worth, and the SOL", await evidence.check(BUY, `sig:${sig(1)}`), { usd: 200, coins: 1, tokens: 5, shareSold: null });
  land(2, curveSell());
  sized("reader, solana: a named sell, with its share too", await evidence.check(SELL, `sig:${sig(2)}`), { usd: 100, coins: 0.5, tokens: 3, shareSold: 0.6 });
  sized("reader, solana: the same buy when it is found", await evidence.discover(BUY), { usd: 200, coins: 1, tokens: 5, shareSold: null });
  down.rate = true;
  sized("reader, solana: with no rate the dollars are empty and the proof stands", await evidence.check(BUY, `sig:${sig(1)}`), { usd: null, coins: 1, tokens: 5, shareSold: null });
  sized("reader, solana: ... and so it does for a trade that was found", await evidence.discover(BUY), { usd: null, tokens: 5, shareSold: null });

  const { deriveDexPool } = loaded("@/lib/solana/dexPrograms") as typeof import("@/lib/solana/dexPrograms");
  land(3, poolSell({ logs: poolSwapLog(deriveDexPool(new PublicKey(MINT))[0].toBase58(), OWNER, false, THREE_FOR_HALF_A_SOL) }));
  down.rate = false;
  sized("reader, solana: a sell in the one pool the token's address gives", await evidence.check(SELL, `sig:${sig(3)}`), { usd: 100, tokens: 3, shareSold: 0.6 });
  land(4, poolSell({ logs: poolSwapLog(OTHER_POOL, OWNER, false, THREE_FOR_HALF_A_SOL) }));
  is("reader, solana: ... and in no other", await evidence.check(SELL, `sig:${sig(4)}`), "rejected");
  is("reader, solana: an order of another Solana network is not judged here", await evidence.check(solOrder("buy", { cluster: "mainnet-beta" }), `sig:${sig(1)}`), "unavailable");
  is("reader, solana: an account with no wallet on record is not told the trade is someone else's", await evidence.check(solOrder("buy", { userId: "user-3" }), `sig:${sig(1)}`), "unavailable");
  down.solana = true;
  const unread = await evidence.check(BUY, `sig:${sig(1)}`);
  is("reader, solana: a node that fails concludes nothing", unread, "unavailable");
  check("... and its own words, which can carry a key, go no further", !/http|key/.test(whyOf(unread)), whyOf(unread));

  // The clock of a trade nobody named is the tight one, and only that one's.
  reset();
  land(1, buys(500, -16_000));
  is("reader, solana: a buy 16 seconds before the slide is the slide's when named", await evidence.check(BUY, `sig:${sig(1)}`), "confirmed");
  is("reader, solana: ... and is not when it is found", await evidence.discover(BUY), "not-found");
  tapes = [{ mint: MINT, traderAddress: OWNER, side: "BUY", txHash: sig(1), createdAt: new Date(SLID + 5_000) }];
  is("reader, solana: ... though the tape wrote its row after the slide", await evidence.discover(BUY), "not-found");
  land(2, buys(500, -15_000));
  answers("reader, solana: a buy 15 seconds before the slide is found", await evidence.discover(BUY), `sig:${sig(2)}`);

  // The twenty dollars made by hand, and the slide's own five hundred.
  reset();
  land(1, buys(20, -10_000));
  land(2, buys(500, 4_000));
  answers("reader, solana: a $20 buy ten seconds before the slide does not hide the slide's own $500", await evidence.discover(BUY, worth(500)), `sig:${sig(2)}`);
  passedOver("reader, solana: two that do not fit: the order is let go, and its owner is warned", await evidence.discover(BUY, worth(5_000)));
  land(3, buys(500, 25 * 60_000));
  answers("reader, solana: the slide's own is still the one half an hour later, with another like it since", await evidence.discover(BUY, worth(500)), `sig:${sig(2)}`);
  // Taped a minute late, and still the first by the chain's own time.
  tapes = [{ mint: MINT, traderAddress: OWNER, side: "BUY", txHash: sig(2), createdAt: new Date(SLID + 26 * 60_000) }];
  answers("reader, solana: a row the tape wrote late does not put its trade after a later one", await evidence.discover(BUY, worth(500)), `sig:${sig(2)}`);
  // Found by the tape alone, before the chain's own list has it.
  naming = new Map();
  tapes = [{ mint: MINT, traderAddress: OWNER, side: "BUY", txHash: sig(2), createdAt: new Date(SLID + 6_000) }];
  answers("reader, solana: a trade only the tape names is read back from the chain and found", await evidence.discover(BUY, worth(500)), `sig:${sig(2)}`);

  // A stranger reads the owner's trade off the chain and says it is theirs.
  reset();
  land(1, buys(500, 4_000));
  orders = [{ id: "strangers", fillRef: null, fillReportedRef: `sig:${sig(1)}` }];
  answers("reader, solana: a stranger's order was told of the owner's trade first: the owner's search still finds it", await evidence.discover(BUY, worth(500)), `sig:${sig(1)}`);
  answers("reader, solana: ... and it is still the owner's when the owner names it", await evidence.check(BUY, `sig:${sig(1)}`), `sig:${sig(1)}`);
  check("reader, solana: the orders table was asked for its id and its proof and nothing else", show([...new Set(columnsAsked)].sort()) === show(["fillRef", "id"]), show(columnsAsked));
  orders = [{ id: "another", fillRef: `sig:${sig(1)}`, fillReportedRef: null }];
  is("reader, solana: a trade that already FILLS another order is not offered again", await evidence.discover(BUY, worth(500)), "not-found");
  orders = [{ id: BUY.id, fillRef: `sig:${sig(1)}`, fillReportedRef: null }];
  answers("reader, solana: the order's own name on a trade does not hide it", await evidence.discover(BUY, worth(500)), `sig:${sig(1)}`);

  // Everybody else's transactions that so much as name the wallet.
  reset();
  for (let n = 100; n < 160; n += 1) land(n, curveBuy({ blockTime: (SLID - 5_000 + n * 50) / 1000, signers: [STRANGER], logs: curveTradeLog(OTHER_MINT, STRANGER, true) }), [OWNER]);
  land(1, buys(500, 4_000));
  answers("reader, solana: sixty transactions that name the wallet do not use up the search", await evidence.discover(BUY, worth(500)), `sig:${sig(1)}`);
  check("... because the lists asked for are the token's own accounts, under either token program", show([...listed].sort()) === show([keeps(OWNER), keeps(OWNER, spl.TOKEN_PROGRAM_ID)].sort()), show(listed));
  check("... and one transaction was read", read.length === 1, String(read.length));

  // What a slide's owner did by hand after it was over.
  reset();
  land(1, buys(500, 240_000));
  land(2, buys(500, 241_000));
  answers("reader, solana: a trade as late as the search was told to look is found", await evidence.discover(solOrder("buy", { notAfter: SLID + 240_000 }), worth(500)), `sig:${sig(1)}`);
  is("reader, solana: ... and one after it is not", await evidence.discover(solOrder("buy", { notAfter: SLID + 239_000 }), worth(500)), "not-found");
  tapes = [{ mint: MINT, traderAddress: OWNER, side: "BUY", txHash: sig(1), createdAt: new Date(SLID + 60_000) }];
  is("reader, solana: ... whatever time the tape gives it", await evidence.discover(solOrder("buy", { notAfter: SLID + 239_000 }), worth(500)), "not-found");

  // What stops a search from saying "no such trade".
  reset();
  for (let n = 1; n <= 30; n += 1) land(n, buys(20, n * 1_000));
  passedOver("reader, solana: thirty small buys since the slide, all read: no trade of this order's size", await evidence.discover(BUY, worth(500)));
  check("... which is every one of them", read.length === 30, String(read.length));
  land(31, buys(500, 40_000));
  is("reader, solana: the limit is reached before the one that fits: nothing is concluded", await evidence.discover(BUY, worth(500)), "unavailable", /could not be ruled out/);
  reset();
  down.lists = true;
  const isDown = (name: string, r: EvidenceResult) => check(name, r.state === "unavailable" && r.unread === true && r.maybe === undefined, show(r));
  const cutShort = (name: string, r: EvidenceResult) => check(name, r.state === "unavailable" && r.unread === undefined && r.maybe === undefined && /could not be ruled out/.test(r.why), show(r));
  isDown("reader, solana: a list the node would not give: its chain is down, and is said to be", await evidence.discover(BUY));
  land(1, buys(500, 4_000));
  tapes = [{ mint: MINT, traderAddress: OWNER, side: "BUY", txHash: sig(1), createdAt: new Date(SLID + 5_000) }];
  answers("reader, solana: ... and what the app's own tape names is found all the same", await evidence.discover(BUY, worth(500)), `sig:${sig(1)}`, true);
  reset();
  naming.set(keeps(OWNER), [{ signature: sig(1), err: null, blockTime: (SLID + 1_000) / 1000 }]);
  heldUp("reader, solana: a trade the list has and the chain cannot show yet: nothing is concluded", await evidence.discover(BUY));
  // The same list, for a slide whose browser has named its trade.
  is("reader, solana: ... unless the search is for another that was named: that one is not there", await evidence.discover(solOrder("buy", { named: `sig:${sig(2)}` })), "not-found");
  heldUp("reader, solana: ... and where that is the one it is for, nothing is concluded", await evidence.discover(solOrder("buy", { named: `sig:${sig(1)}` })));
  land(2, buys(500, 4_000));
  land(3, buys(500, 5_000));
  answers("reader, solana: a named one is found among others like it, with no doubt of it", await evidence.discover(solOrder("buy", { named: `sig:${sig(3)}` })), `sig:${sig(3)}`);
  land(4, buys(500, -100_000));
  answers("reader, solana: ... a minute and a half before the slide too, by a clock that is off", await evidence.discover(solOrder("buy", { named: `sig:${sig(4)}` })), `sig:${sig(4)}`);
  reset();
  down.database = true;
  is("reader, solana: with no database nothing is concluded", await evidence.discover(BUY), "unavailable", /database/);
  reset();
  down.tape = true;
  is("reader, solana: with the app's tape unread nothing is concluded, though the chain's own list is empty", await evidence.discover(BUY), "unavailable", /database/);
  reset();
  land(1, buys(500, 4_000));
  is("reader: a word on whose a trade is that fails leaves nothing concluded, and nothing thrown", await evidence.discover(BUY, async () => { throw new Error("no"); }), "unavailable");

  // A NODE THAT IS BEHIND. One address is many of them, and a stuck one goes on
  // answering. (Its "nothing there", taken for one, put a buy that had gone
  // through up for a second one.)
  reset();
  solanaBehind = 58;
  is("reader, solana: a node not quite a minute behind is believed when it lists nothing", await evidence.discover(BUY, worth(500)), "not-found");
  is("reader, solana: ... and when it has no such trade as was named", await evidence.check(BUY, `sig:${sig(9)}`), "not-found");
  solanaBehind = 61;
  isDown("reader, solana: one more than a minute behind may not have got to the trade: nothing is concluded", await evidence.discover(BUY, worth(500)));
  isDown("reader, solana: ... nor of one that was named", await evidence.check(BUY, `sig:${sig(9)}`));
  land(1, buys(20, 2_000));
  isDown("reader, solana: ... whatever else it lists", await evidence.discover(BUY, worth(500)));
  land(2, buys(500, 4_000));
  answers("reader, solana: ... and what it does list is there: the slide's own is found, with no doubt of it", await evidence.discover(BUY, worth(500)), `sig:${sig(2)}`);
  is("reader, solana: ... and proved when it is named", await evidence.check(BUY, `sig:${sig(2)}`), "confirmed");
  reset();
  down.clock = true;
  isDown("reader, solana: a node that will not give the chain's clock cannot say how old its list is", await evidence.discover(BUY));
  isDown("reader, solana: ... nor how old its answer is", await evidence.check(BUY, `sig:${sig(9)}`));
  land(1, buys(500, 4_000));
  answers("reader, solana: ... and what it lists is found", await evidence.discover(BUY, worth(500)), `sig:${sig(1)}`);
  reset();
  clockOwner = key(77);
  isDown("reader, solana: a clock that is not the chain's own is none", await evidence.discover(BUY));
  reset();
  listsShort = 25;
  is("reader, solana: a list from a node a few slots short of the one that gave the clock is one", await evidence.discover(BUY), "not-found");
  listsShort = 26;
  isDown("reader, solana: ... and from one much further back it is refused", await evidence.discover(BUY));
  check("reader, solana: the clock is asked of the chain's own account for it", clocksAsked.length > 5 && clocksAsked.every((a) => a === "SysvarC1ock11111111111111111111111111111111"), show([...new Set(clocksAsked)]));

  // A LONG LIST, a thousand to a page, the newest first.
  const failed = (howMany: number, afterMs = 60_000) =>
    Array.from({ length: howMany }, (_x, i) => ({ signature: sig(10_000 + i), err: { failed: true }, blockTime: (SLID + afterMs) / 1000 }));
  const theSlides = { signature: sig(1), err: null, blockTime: (SLID + 4_000) / 1000 };
  const manyPages = (rows: number) => {
    reset();
    onChain.set(sig(1), buys(500, 4_000));
    naming.set(keeps(OWNER), [...failed(rows), theSlides]);
  };
  manyPages(1_000);
  answers("reader, solana: a whole page since the slide: the slide's own is on the next", await evidence.discover(BUY, worth(500)), `sig:${sig(1)}`);
  check("... and one page more was asked for", listed.length === 3, show(listed));
  down.secondPage = true;
  isDown("reader, solana: ... and with that one not given, its chain is down", await evidence.discover(BUY, worth(500)));
  naming.set(keeps(OWNER), [...failed(999), theSlides, ...failed(1, 1_000)]);
  answers("reader, solana: ... but one on the page that was given is found", await evidence.discover(BUY, worth(500)), `sig:${sig(1)}`, true);
  manyPages(2_999);
  answers("reader, solana: the slide's own is the last of the third page", await evidence.discover(BUY, worth(500)), `sig:${sig(1)}`, true);
  manyPages(3_000);
  cutShort("reader, solana: three pages since the slide may not be all of it: nothing is concluded, and that is no chain that is down", await evidence.discover(BUY, worth(500)));
  reset();
  naming.set(keeps(OWNER), [...failed(999), ...failed(1, -300_000)]);
  is("reader, solana: a whole page that reaches back past the slide is all of it", await evidence.discover(BUY), "not-found");
  check("... and no more is asked for", listed.length === 2, show(listed));
  reset();
  naming.set(keeps(OWNER), [...failed(999), { ...failed(1)[0], blockTime: null as unknown as number }]);
  await evidence.discover(BUY);
  check("reader, solana: a page whose last has no time yet does not say how far back it reaches", listed.length === 3, show(listed));

  // WHAT STRANGERS PUT ON THE LIST of the account the owner keeps the token in.
  const crumbs = (from: number, howMany: number) => {
    for (let n = from; n < from + howMany; n += 1) land(n, tx({ programs: [BUDGET_PROGRAM, TOKEN_PROGRAM], signers: [STRANGER], blockTime: SLID / 1000 + 1 }), [keeps(OWNER)]);
  };
  reset();
  crumbs(1_001, 40);
  land(1, buys(500, 60_000));
  is("reader, solana: forty crumbs from a stranger before the slide's own: one search may not reach it", await evidence.discover(BUY, worth(500)), "unavailable", /could not be ruled out/);
  check("... having read thirty of them", read.length === 30, String(read.length));
  read = [];
  answers("reader, solana: the next search goes on where that one stopped, and does", await evidence.discover(BUY, worth(500)), `sig:${sig(1)}`);
  check("... having read the ten that were left, and it", read.length === 11 && read.at(-1) === sig(1), String(read.length));
  // A stranger's own buy that names the owner's account.
  const strangersBuy = (afterMs: number) =>
    curveBuy({ blockTime: (SLID + afterMs) / 1000, signers: [STRANGER], lamports: { [STRANGER]: [5_000_000_000, 3_999_995_000] }, logs: curveTradeLog(MINT, STRANGER, true), tokens: [{ mint: MINT, owner: STRANGER, pre: null, post: "5000000" }] });
  reset();
  land(1_100, strangersBuy(3_000), [keeps(OWNER), keeps(STRANGER)]);
  is("reader, solana: a stranger's own buy that names the owner's account warns nobody", await evidence.discover(BUY, worth(500)), "not-found");
  is("reader, solana: ... the next time as well", await evidence.discover(BUY, worth(500)), "not-found");
  check("... without being read again", read.length === 1, String(read.length));
  tapes = [{ mint: MINT, traderAddress: OWNER, side: "BUY", txHash: sig(1_100), createdAt: new Date(SLID + 5_000) }];
  turnedDown("reader, solana: ... and one that the app's own tape gives the owner is read again, and is not lost", await evidence.discover(BUY, worth(500)), true, /not signed by/);
  tapes = [];
  answers("reader, solana: ... nor is it lost to the account that did sign it", await evidence.discover(solOrder("buy", { id: "order-8", userId: "user-2" })), `sig:${sig(1_100)}`);
  moreWallets = [{ userId: "user-1", address: STRANGER, chainType: "SOLANA" }];
  read = [];
  answers("reader, solana: ... nor to this one, once the wallet that signed it is linked", await evidence.discover(BUY, worth(200)), `sig:${sig(1_100)}`);
  // More of those than one search may read, all older than the owner's own.
  reset();
  for (let n = 1_101; n <= 1_140; n += 1) land(n, strangersBuy(n - 1_100), [keeps(OWNER)]);
  land(1, buys(500, 60_000));
  is("reader, solana: forty of those before the slide's own: one search may not reach it", await evidence.discover(BUY, worth(500)), "unavailable", /could not be ruled out/);
  read = [];
  answers("reader, solana: ... and the next goes on where that one stopped, and does", await evidence.discover(BUY, worth(500)), `sig:${sig(1)}`);
  check("... having read the ten that were left, and it", read.length === 11 && read.at(-1) === sig(1), String(read.length));
  reset();
  for (let n = 1_141; n <= 1_180; n += 1) land(n, strangersBuy(n - 1_140), [keeps(OWNER)]);
  land(1, buys(500, 60_000));
  tapes = [{ mint: MINT, traderAddress: OWNER, side: "BUY", txHash: sig(1), createdAt: new Date(SLID + 61_000) }];
  answers("reader, solana: ... unless the app's own tape names it: that is read before the rest", await evidence.discover(BUY, worth(500)), `sig:${sig(1)}`, true);
  // The tape decides what is READ, and time decides what is taken.
  reset();
  land(1, buys(500, 4_000));
  land(2, buys(510, 30_000));
  tapes = [{ mint: MINT, traderAddress: OWNER, side: "BUY", txHash: sig(2), createdAt: new Date(SLID + 31_000) }];
  answers("reader, solana: of two that fit the older is answered with, though the tape names only the other", await evidence.discover(BUY, worth(500)), `sig:${sig(1)}`);
  // One the node does not show at that moment, though it has it.
  reset();
  land(1_181, buys(500, 4_000));
  down.solana = true;
  is("reader, solana: a listed one whose reading failed may be the slide's: nothing is concluded", await evidence.discover(BUY, worth(500)), "unavailable", /could not be read/);
  down.solana = false;
  answers("reader, solana: ... and it is read again the next time, and found", await evidence.discover(BUY, worth(500)), `sig:${sig(1_181)}`);
  // One the list has no time for yet.
  reset();
  land(1_182, buys(500, 4_000));
  naming.get(keeps(OWNER))![0].blockTime = null;
  answers("reader, solana: one that is listed without its time is read, and judged by its own", await evidence.discover(solOrder("buy", { notAfter: SLID + 60_000 }), worth(500)), `sig:${sig(1_182)}`);
  onChain.delete(sig(1_182));
  heldUp("reader, solana: ... and while the chain does not show it, nothing is concluded", await evidence.discover(solOrder("buy", { notAfter: SLID + 60_000 }), worth(500)));
  // What came in after the slide's last moment is not gone through at all.
  reset();
  for (let n = 1_301; n <= 1_340; n += 1) land(n, buys(20, 60_000 + n), [keeps(OWNER)]);
  is("reader, solana: forty trades from after the slide's last moment leave no doubt", await evidence.discover(solOrder("buy", { notAfter: SLID + 60_000 }), worth(500)), "not-found");
  check("... and none of them is read", read.length === 0, String(read.length));
  // One in a form that the app does not write.
  reset();
  naming.set(keeps(OWNER), [{ signature: sig(1_201), err: null, blockTime: (SLID + 1_000) / 1000 }]);
  newer = new Set([sig(1_201), sig(1_202)]);
  is("reader, solana: one in a newer form than the app writes, that only the list names, is not one of ours", await evidence.discover(BUY), "not-found");
  tapes = [{ mint: MINT, traderAddress: OWNER, side: "BUY", txHash: sig(1_202), createdAt: new Date(SLID + 1_000) }];
  heldUp("reader, solana: ... but one that the app's own tape names is not passed over", await evidence.discover(BUY));
  is("reader, solana: ... nor one that the browser named", await evidence.check(BUY, `sig:${sig(1_202)}`), "unavailable", /could not be read/);

  // An account with many wallets.
  reset();
  moreWallets = Array.from({ length: 9 }, (_x, i) => ({ userId: "user-1", address: key(40 + i), chainType: "SOLANA" }));
  land(1, buys(500, 4_000), [keeps(key(48))]);
  answers("reader, solana: ten wallets, and what the tenth's account lists is found", await evidence.discover(BUY, worth(500)), `sig:${sig(1)}`);
  moreWallets.push({ userId: "user-1", address: key(60), chainType: "SOLANA" });
  naming = new Map();
  is("reader, solana: past ten wallets the list may not be all of it: nothing is concluded", await evidence.discover(BUY), "unavailable", /could not be ruled out/);

  // A search that is only long. The clock says three seconds a read and five
  // are begun together: by the end of those its time to begin more is up.
  reset();
  for (let n = 1; n <= 9; n += 1) land(n, buys(20, n * 1_000));
  slowness = 3_000;
  is("reader, solana: a long search ends by itself and concludes nothing", await evidence.discover(BUY, worth(500)), "unavailable", /could not be ruled out/);
  check("... having begun no read after its time was up", read.length === 5, String(read.length));
  slowness = 0;
  land(20, strangersBuy(5_000));
  is("reader: ... and the next account's proof is read at once, not put off with it", await evidence.check(solOrder("buy", { id: "order-9", userId: "user-2" }), `sig:${sig(20)}`), "confirmed");
  check("reader, solana: nothing was asked for before the chain was sure of it, nor in a form the app does not write", show([...asking].sort()) === show([show({ commitment: "confirmed", maxSupportedTransactionVersion: 0 }), show("confirmed")].sort()), show([...asking]));

  // ── Robinhood ──
  const [E_BUY, E_SELL] = [evmOrder("buy"), evmOrder("sell")];
  const sale = (n: number, afterMs: number, tokens: bigint, over: Partial<EvmTrade> = {}) => evmTrade(n, afterMs, { buy: false, tokens, ...over });
  reset();
  evmTrade(1, 3_000);
  sized("reader, robinhood: a named buy, with its dollars at what an ETH is worth, and the ETH", await evidence.check(E_BUY, `tx:${hashOf(1)}`), { usd: 300, coins: 0.1, tokens: 1, shareSold: null });
  check("... asks for no balance: a buy has no share", !evmReads.includes("balanceOf"), show(evmReads));
  reset();
  sale(1, 3_000, ONE);
  holding = [[0n, 10n * ONE], [1_001n, 9n * ONE]];
  sized("reader, robinhood: a sell is a share of what was held before its block", await evidence.check(E_SELL, `tx:${hashOf(1)}`), { usd: 300, tokens: 1, shareSold: 0.1 });
  // A tenth sold by hand and the rest in the very same block.
  sale(2, 3_000, 9n * ONE, { block: 1_001n });
  holding = [[0n, 10n * ONE], [1_001n, 0n]];
  sized("reader, robinhood: ... whatever else was sold in the same block", await evidence.check(E_SELL, `tx:${hashOf(1)}`), { usd: 300, tokens: 1, shareSold: 0.1 });
  stateFrom = 1_001n;
  const gone = await evidence.check(E_SELL, `tx:${hashOf(1)}`);
  sized("reader, robinhood: a node that no longer has that block's state: the share is not known and a named sale is proved all the same", gone, { usd: 300, tokens: 1, shareSold: null });
  heldUp("reader, robinhood: ... and a found one is neither taken for a sale of everything nor called another size", await evidence.discover(E_SELL, share(100)));
  down.rate = true;
  sized("reader, robinhood: with no rate the dollars are empty and the proof stands", await evidence.check(E_SELL, `tx:${hashOf(1)}`), { usd: null, tokens: 1, shareSold: null });

  // THE SAME SHARE WORKED OUT BACKWARDS, where the node has forgotten that
  // block: from what the wallet holds now and all that has moved since.
  reset();
  sale(1, 3_000, ONE);
  holding = [[0n, 10n * ONE], [1_001n, 9n * ONE], [2_000n, 4n * ONE], [3_000n, 6n * ONE]];
  stateFrom = 8_000n;
  moves = [
    { n: 91, block: 900n, from: E_OWNER, to: CURVE, value: 7n * ONE },
    { n: 1, block: 1_001n, from: E_OWNER, to: CURVE, value: ONE },
    { n: 92, block: 2_000n, from: E_OWNER, to: E_STRANGER, value: 5n * ONE },
    { n: 93, block: 2_500n, from: CURVE, to: E_STRANGER, value: 3n * ONE },
    { n: 94, block: 3_000n, from: CURVE, to: E_OWNER, value: 2n * ONE },
  ];
  sized("reader, robinhood: past what the node keeps, the share is worked out from what has moved since", await evidence.check(E_SELL, `tx:${hashOf(1)}`), { usd: 300, tokens: 1, shareSold: 0.1 });
  answers("reader, robinhood: ... so a found one still fits its order", await evidence.discover(E_SELL, share(10)), `tx:${hashOf(1)}`);
  moves = moves.filter((m) => m.n !== 1);
  sized("reader, robinhood: logs without the sale itself are not all the logs: the share is not known", await evidence.check(E_SELL, `tx:${hashOf(1)}`), { usd: 300, tokens: 1, shareSold: null });

  // What the node does not say.
  reset();
  evmTrade(1, 3_000);
  down.receipts = true;
  const unreadToo = await evidence.check(E_BUY, `tx:${hashOf(1)}`);
  is("reader, robinhood: a node that fails concludes nothing", unreadToo, "unavailable", /could not be read/);
  check("... and its own words, which can carry a key, go no further", !/http|key/.test(whyOf(unreadToo)), whyOf(unreadToo));
  heldUp("reader, robinhood: ... and in a search it is a trade that nobody could judge", await evidence.discover(E_BUY));
  down.receipts = false;
  unshown = new Set([1]);
  is("reader, robinhood: a hash the node has no receipt for is not found (yet)", await evidence.check(E_BUY, `tx:${hashOf(1)}`), "not-found");
  heldUp("reader, robinhood: ... and in a search, a trade it listed a moment ago and cannot show: nothing is concluded", await evidence.discover(E_BUY));
  is("reader, robinhood: ... unless the search is for another that was named: that one is not there", await evidence.discover(evmOrder("buy", { named: `tx:${hashOf(2)}` })), "not-found");
  heldUp("reader, robinhood: ... and where that is the one it is for, nothing is concluded", await evidence.discover(evmOrder("buy", { named: `tx:${hashOf(1)}` })));
  evmTrade(2, 4_000);
  evmTrade(3, 5_000);
  answers("reader, robinhood: a named one is found among others like it, with no doubt of it", await evidence.discover(evmOrder("buy", { named: `tx:${hashOf(3)}` })), `tx:${hashOf(3)}`);
  unshown = new Set();
  down.logs = true;
  is("reader, robinhood: a search the node would not make is not an empty one", await evidence.discover(E_BUY), "unavailable", /could not be read/);
  down.logs = false;
  down.database = true;
  is("reader, robinhood: with no database nothing is concluded", await evidence.discover(E_BUY), "unavailable", /database/);

  // A node that is behind, as above. Here the search ends at a block, and that
  // block has a time.
  reset();
  evmBehind = 58;
  is("reader, robinhood: a node not quite a minute behind is believed when it lists nothing", await evidence.discover(E_BUY, worth(300)), "not-found");
  is("reader, robinhood: ... and when it has no such trade as was named", await evidence.check(E_BUY, `tx:${hashOf(9)}`), "not-found");
  evmBehind = 61;
  isDown("reader, robinhood: one more than a minute behind may not have got to the trade: nothing is concluded", await evidence.discover(E_BUY, worth(300)));
  isDown("reader, robinhood: ... nor of one that was named", await evidence.check(E_BUY, `tx:${hashOf(9)}`));
  evmTrade(1, 2_000, { wei: ONE / 100n });
  isDown("reader, robinhood: ... whatever else it lists", await evidence.discover(E_BUY, worth(300)));
  evmTrade(2, 4_000);
  answers("reader, robinhood: ... and what it does list is there: the slide's own is found, with no doubt of it", await evidence.discover(E_BUY, worth(300)), `tx:${hashOf(2)}`);
  is("reader, robinhood: ... and proved when it is named", await evidence.check(E_BUY, `tx:${hashOf(2)}`), "confirmed");
  reset();
  logsShort = 1n;
  isDown("reader, robinhood: the logs are asked of no node that has not got to the block the search ends at", await evidence.discover(E_BUY));
  reset();
  down.newest = true;
  isDown("reader, robinhood: a node that will not give its newest block cannot say what is not there", await evidence.discover(E_BUY));
  isDown("reader, robinhood: ... nor that a named trade is not", await evidence.check(E_BUY, `tx:${hashOf(9)}`));

  // One that failed says in which block, and a search can be told to have got
  // there. A node short of it calls itself up to date all the same.
  reset();
  evmTrade(5, 5_000);
  reverted = new Set([5]);
  const itFailed = await evidence.check(E_BUY, `tx:${hashOf(5)}`);
  check("reader, robinhood: one that failed names its block", itFailed.state === "rejected" && itFailed.block === 1_005n && itFailed.traded !== true, show(itFailed));
  // (One that a sponsor carried can have failed inside a transaction that did not.)
  evmTrade(6, 6_000, { buy: false });
  const noSuch = await evidence.check(E_BUY, `tx:${hashOf(6)}`);
  check("reader, robinhood: ... and so does one that went through and holds no such trade", noSuch.state === "rejected" && noSuch.block === 1_006n, show(noSuch));
  const upTo = evmOrder("buy", { reaches: 1_005n });
  head = 1_004n;
  const oneShort = await evidence.discover(upTo, worth(300));
  isDown("reader, robinhood: a node one block short of where a search has to get to cannot say what is not there", oneShort);
  check("reader, robinhood: ... and is said to be short of it", oneShort.state === "unavailable" && oneShort.notReached === true, show(oneShort));
  evmBehind = 61;
  const farBehind = await evidence.discover(upTo, worth(300));
  check("reader, robinhood: ... unless it is more than a minute behind: that one is as good as down", farBehind.state === "unavailable" && farBehind.unread === true && farBehind.notReached === undefined, show(farBehind));
  evmBehind = 0;
  head = 1_005n;
  is("reader, robinhood: ... and one that has got there can", await evidence.discover(upTo, worth(300)), "not-found");
  evmTrade(4, 4_000);
  answers("reader, robinhood: ... and shows the one from the block before", await evidence.discover(upTo, worth(300)), `tx:${hashOf(4)}`);
  head = 1_004n;
  answers("reader, robinhood: ... which the other shows as well", await evidence.discover(upTo, worth(300)), `tx:${hashOf(4)}`);

  reset();
  marketPool = MARKET_POOL;
  sale(1, 3_000, 2n * ONE, { inPool: true });
  holding = [[0n, 8n * ONE], [1_001n, 6n * ONE]];
  sized("reader, robinhood: a sell in the pool the launchpad recorded, named", await evidence.check(E_SELL, `tx:${hashOf(1)}`), { usd: 300, tokens: 2, shareSold: 0.25 });
  sized("reader, robinhood: ... and found", await evidence.discover(E_SELL, share(25)), { usd: 300, tokens: 2, shareSold: 0.25 });
  marketPool = ZERO_ADDRESS;
  is("reader, robinhood: a swap when the launchpad recorded no pool is nothing of ours", await evidence.check(E_SELL, `tx:${hashOf(1)}`), "rejected", /holds no sell of this token/);

  // The node that says where the market is now can be behind the one that gave
  // the receipt. A token that has only just moved to its pool.
  poolByBlock = MARKET_POOL;
  sized("reader, robinhood: ... unless it had recorded one by the trade's own block", await evidence.check(E_SELL, `tx:${hashOf(1)}`), { usd: 300, tokens: 2, shareSold: 0.25 });
  down.asOf = true;
  is("reader, robinhood: ... and where that cannot be read, nothing is concluded", await evidence.check(E_SELL, `tx:${hashOf(1)}`), "unavailable", /could not be read/);
  down.asOf = false;
  poolByBlock = FAKE_POOL;
  is("not its fill, robinhood: a swap in a pool that is not the one recorded by then", await evidence.check(E_SELL, `tx:${hashOf(1)}`), "rejected", /holds no sell of this token/);
  poolByBlock = null;
  sale(2, 4_000, ONE, { inPool: true, trader: E_STRANGER });
  evmReads = [];
  is("reader, robinhood: a stranger's swap is asked about no further", await evidence.check(E_SELL, `tx:${hashOf(2)}`), "rejected");
  check("... than once", evmReads.filter((r) => r === "markets").length === 1, show(evmReads));

  // A market that has left its curve stands without a pool until somebody moves
  // it there, and nothing can trade it meanwhile: that is an answer and not a
  // doubt. (Taken for one, a slide that sent nothing ended its order.) But a
  // node that is behind says the same of one that HAS been moved, or that it is
  // on its curve still, so the pool is asked for as of the block that the search
  // ends at.
  poolByBlock = MARKET_POOL;
  sized("reader, robinhood: a market that the newest answer still had on its curve, and that had a pool by the block the search ends at: its trades are gone through", await evidence.discover(E_SELL, share(25)), { usd: 300, tokens: 2, shareSold: 0.25 });
  poolByBlock = null;
  leftCurve = true;
  is("reader, robinhood: a market that has left its curve and has no pool yet: there is no such trade", await evidence.discover(E_SELL, share(25)), "not-found");
  poolByBlock = MARKET_POOL;
  sized("reader, robinhood: ... one that had a pool by the block the search ends at, whatever the newest answer said: its trades are gone through", await evidence.discover(E_SELL, share(25)), { usd: 300, tokens: 2, shareSold: 0.25 });
  down.asOf = true;
  is("reader, robinhood: ... and where that block cannot be read, nothing is concluded", await evidence.discover(E_SELL, share(25)), "unavailable", /could not be read/);
  down.asOf = false;
  poolByBlock = null;
  leftCurve = false;
  evmReads = [];
  is("reader, robinhood: ... and one still on its curve has none", await evidence.discover(E_SELL, share(25)), "not-found");
  check("... which is asked once", evmReads.filter((r) => r === "markets").length === 1, show(evmReads));

  // A token that keeps a cut of every transfer.
  reset();
  cutBps = 300n;
  evmTrade(1, 3_000, { tokens: 1_000n * ONE });
  sized("reader, robinhood: a buy of a token that keeps a cut is what arrived", await evidence.check(E_BUY, `tx:${hashOf(1)}`), { usd: 300, tokens: 970, shareSold: null });
  sale(2, 6_000, 970n * ONE);
  holding = [[0n, 1_000n * ONE], [1_002n, 0n]];
  sized("reader, robinhood: ... and a sale of all of it left nothing", await evidence.check(E_SELL, `tx:${hashOf(2)}`), { usd: 300, tokens: 970, shareSold: 0.97 }, 0);
  is("reader, robinhood: an order of the other Robinhood network is not judged here", await evidence.check(evmOrder("sell", { evmChainId: 4663 }), `tx:${hashOf(1)}`), "unavailable");
  is("reader, robinhood: an account with no wallet on record is not told the trade is someone else's", await evidence.check(evmOrder("sell", { userId: "user-3" }), `tx:${hashOf(1)}`), "unavailable");

  reset();
  evmTrade(1, -16_000);
  is("reader, robinhood: a buy 16 seconds before the slide is the slide's when named", await evidence.check(E_BUY, `tx:${hashOf(1)}`), "confirmed");
  is("reader, robinhood: ... and is not when it is found", await evidence.discover(E_BUY), "not-found");
  evmTrade(2, -15_000);
  answers("reader, robinhood: a buy 15 seconds before the slide is found", await evidence.discover(E_BUY), `tx:${hashOf(2)}`);

  reset();
  sale(1, -10_000, ONE);
  sale(2, 4_000, 9n * ONE);
  holding = [[0n, 10n * ONE], [1_001n, 9n * ONE], [1_002n, 0n]];
  answers("reader, robinhood: a tenth sold by hand does not hide a stop's own sale of everything", await evidence.discover(E_SELL, share(100)), `tx:${hashOf(2)}`);
  passedOver("reader, robinhood: two that do not fit: the order is let go, and its owner is warned", await evidence.discover(E_SELL, share(50)));
  orders = [{ id: "strangers", fillRef: null, fillReportedRef: `tx:${hashOf(2)}` }];
  answers("reader, robinhood: a stranger's order was told of the owner's trade first: the owner's search still finds it", await evidence.discover(E_SELL, share(100)), `tx:${hashOf(2)}`);
  check("reader, robinhood: the orders table was asked for its id and its proof and nothing else", show([...new Set(columnsAsked)].sort()) === show(["fillRef", "id"]), show(columnsAsked));
  orders = [{ id: "another", fillRef: `tx:${hashOf(2)}`, fillReportedRef: null }];
  passedOver("reader, robinhood: a trade that already FILLS another order is not offered again", await evidence.discover(E_SELL, share(100)));

  // A day of trading the same token.
  reset();
  for (let n = 1; n <= 7; n += 1) {
    evmTrade(n, -3_600_000 + n * 1_000);
    orders.push({ id: `filled-${n}`, fillRef: `tx:${hashOf(n)}`, fillReportedRef: null });
  }
  is("reader, robinhood: seven orders filled this morning and nothing since the slide: no such trade", await evidence.discover(E_BUY), "not-found");
  check("... said without reading one of them back", !evmReads.includes("receipt"), show(evmReads));
  reset();
  for (let n = 1; n <= 40; n += 1) evmTrade(n, -3_600_000 + n * 1_000);
  is("reader, robinhood: forty trades from before the slide: no such trade", await evidence.discover(E_BUY), "not-found");
  check("... found in a handful of reads", evmReads.length <= 8 && !evmReads.includes("receipt"), show(evmReads));
  evmTrade(41, 4_000);
  for (let n = 42; n <= 50; n += 1) evmTrade(n, 60_000 + n * 1_000, { wei: ONE / 100n });
  answers("reader, robinhood: the slide's own is the first since the slide, however many came after it", await evidence.discover(E_BUY, worth(300)), `tx:${hashOf(41)}`);
  passedOver("reader, robinhood: ten since the slide, all read, none that fits", await evidence.discover(E_BUY, worth(50_000)));
  evmTrade(51, 120_000, { wei: 20n * ONE });
  is("reader, robinhood: the limit is reached before the one that fits: nothing is concluded", await evidence.discover(E_BUY, worth(50_000)), "unavailable", /could not be ruled out/);

  evmReads = [];
  answers("reader, robinhood: what the owner did after the slide was over is not read", await evidence.discover(evmOrder("buy", { notAfter: SLID + 5_000 }), worth(300)), `tx:${hashOf(41)}`);
  passedOver("reader, robinhood: ... nor counted against what one search may read", await evidence.discover(evmOrder("buy", { notAfter: SLID + 103_000 }), worth(50_000)));
  is("reader, robinhood: a trade as late as the search was told to look is found", await evidence.discover(evmOrder("buy", { notAfter: SLID + 4_000 }), worth(300)), "confirmed");
  is("reader, robinhood: ... and one a second later is not", await evidence.discover(evmOrder("buy", { notAfter: SLID + 3_000 }), worth(300)), "not-found");

  // How far back, and up to when.
  reset();
  head = 1_000_000n;
  evmTrade(1, 4_000, { block: 520_000n });
  answers("reader, robinhood: a trade half a day of blocks ago is found", await evidence.discover(E_BUY, worth(300)), `tx:${hashOf(1)}`);
  const askedSoFar = headAsked;
  await evidence.discover(E_BUY, worth(300));
  await evidence.discover(E_BUY, worth(300));
  check("reader, robinhood: the newest block itself is asked for, by every search", headAsked === askedSoFar + 2, show([askedSoFar, headAsked]));

  // ── A stock ──
  const S_BUY = stockOrder();
  reset();
  intents = [{ ...intent({ id: "cmintent000000000000000a", notionalMicroUsd: 5_000_000n }) }, { ...intent({ id: "cmintent000000000000000b", notionalMicroUsd: 100_000_000n, sourceTxId: sig(7), destTxId: sig(7), createdAt: new Date(SLID + 3_000) }) }];
  sized("reader, stock: a named buy, with what the rail's own record says of it", await evidence.check(S_BUY, `sig:${sig(7)}`), { usd: 100, tokens: 0.12345678, shareSold: null });
  answers("reader, stock: a $5 buy by hand does not hide the order's own $100", await evidence.discover(S_BUY, worth(100)), "intent:cmintent000000000000000b");
  passedOver("reader, stock: two that do not fit: the order is let go, and its owner is warned", await evidence.discover(S_BUY, worth(1_000)));
  orders = [{ id: "strangers", fillRef: null, fillReportedRef: `sig:${sig(7)}` }];
  answers("reader, stock: a stranger's order was told of the owner's buy first: the owner's search still finds it", await evidence.discover(S_BUY, worth(100)), "intent:cmintent000000000000000b");
  check("reader, stock: the orders table was asked for its id and its proof and nothing else", show([...new Set(columnsAsked)].sort()) === show(["fillRef", "id"]), show(columnsAsked));
  orders = [{ id: "another", fillRef: "intent:cmintent000000000000000b", fillReportedRef: null }];
  passedOver("reader, stock: a buy that already FILLS another order is not offered again", await evidence.discover(S_BUY, worth(100)));
  is("reader, stock: ... nor proved by its transaction's name", await evidence.check(S_BUY, `sig:${sig(7)}`), "rejected", /already filled another order/);
  orders = [{ id: "another", fillRef: `sig:${sig(7)}`, fillReportedRef: null }];
  passedOver("reader, stock: ... whichever of its names it fills that order under", await evidence.discover(S_BUY, worth(100)));
  orders = [];
  intents = [{ ...intent({ state: "FAILED", failureCode: "BROADCAST_AFTER_RESOLVE" }) }];
  heldUp("reader, stock: why a buy ended is read with it: one that went out all the same holds a new slide back", await evidence.discover(S_BUY));
  intents.push({ ...intent({ id: "cmintent000000000000000c", sourceTxId: sig(9), destTxId: sig(9), createdAt: new Date(SLID + 3_000) }) });
  is("reader, stock: ... but not a search for another that was named: that one is not there", await evidence.discover(stockOrder({ named: `sig:${sig(8)}` })), "not-found");
  answers("reader, stock: a named one is found beside it, whichever of its names it was called by", await evidence.discover(stockOrder({ named: `sig:${sig(9)}` })), "intent:cmintent000000000000000c");
  intents = [{ ...intent({ createdAt: new Date(SLID - 16_000) }) }];
  is("reader, stock: a buy 16 seconds before the slide is the slide's when named", await evidence.check(S_BUY, `sig:${BUY_SIGNATURE}`), "confirmed");
  is("reader, stock: ... and is not when it is found", await evidence.discover(S_BUY), "not-found");
  intents = Array.from({ length: 21 }, (_x, i) => ({ ...intent({ id: `cmintent0000000000000${100 + i}`, notionalMicroUsd: 5_000_000n, createdAt: new Date(SLID + 1_000 * (i + 1)) }) }));
  is("reader, stock: more buys since the slide than are read, none that fits: nothing is concluded", await evidence.discover(S_BUY, worth(100)), "unavailable");
  intents.length = 20;
  passedOver("reader, stock: as many as are read, none that fits", await evidence.discover(S_BUY, worth(100)));
  // The slide's own, and then a busy afternoon.
  intents = [
    { ...intent({ id: "cmintent0000000000000099", notionalMicroUsd: 100_000_000n, state: "NEEDS_REVIEW" }) },
    ...Array.from({ length: 30 }, (_x, i) => ({ ...intent({ id: `cmintent0000000000000${100 + i}`, notionalMicroUsd: 5_000_000n, createdAt: new Date(SLID + 600_000 + i) }) })),
  ];
  heldUp("reader, stock: what the owner did after the slide was over does not hide the slide's own", await evidence.discover(stockOrder({ notAfter: SLID + 60_000 }), worth(100)), /only a person/);
  intents = intents.slice(1);
  is("reader, stock: ... and leaves no doubt where there is none of the slide's own, however many there are", await evidence.discover(stockOrder({ notAfter: SLID + 60_000 }), worth(100)), "not-found");
  intents = [{ ...intent({ createdAt: new Date(SLID + 60_000) }) }];
  is("reader, stock: a buy begun as late as the search was told to look is found", await evidence.discover(stockOrder({ notAfter: SLID + 60_000 })), "confirmed");
  is("reader, stock: ... and one begun later is not", await evidence.discover(stockOrder({ notAfter: SLID + 59_999 })), "not-found");

  // Its owner slid and closed the app: nobody else asks the rail what became of the buy.
  const onItsWay = (over: Partial<StockIntentLike> = {}): Row => ({ ...intent({ state: "SOURCE_SUBMITTED", buyFilledRaw: null, destTxId: null, terminalAt: null, ...over }) });
  const settles = (over: Row) => (buy: Row) => void Object.assign(intents.find((i) => i.id === buy.id) ?? {}, over);
  const LANDED: Row = { state: "FILLED", buyFilledRaw: 12_345_678n, destTxId: BUY_SIGNATURE, terminalAt: new Date(SLID + 8_000) };
  for (const [how, ask] of [
    ["named by its record", () => evidence.check(S_BUY, "intent:cmintent0000000000000001")],
    ["named by its transaction", () => evidence.check(S_BUY, `sig:${BUY_SIGNATURE}`)],
    ["that nobody named", () => evidence.discover(S_BUY, worth(25))],
  ] as const) {
    reset();
    intents = [onItsWay()];
    railDoes = settles(LANDED);
    answers(`reader, stock: a buy ${how}, that landed and that nobody has settled, is settled and then read`, await ask(), "intent:cmintent0000000000000001");
    check(`reader, stock: ... which took one question to the rail, with all that it keeps of that buy (${how})`, railAsked.length === 1 && show(Object.keys(railAsked[0].buy).sort()) === show(Object.keys(intent()).sort()), show(railAsked.length));
    railAsked = [];
    await ask();
    check(`reader, stock: ... and none once it is settled (${how})`, railAsked.length === 0, show(railAsked.length));
    reset();
    intents = [onItsWay()];
    is(`reader, stock: one that has not landed yet is still waited for (${how})`, await ask(), "unavailable", /on its way/);
    railDoes = settles({ state: "FAILED", failureCode: "SOURCE_TX_REVERTED" });
    const over = await ask();
    check(`reader, stock: one that the rail closes was no buy (${how})`, over.state === "rejected" || over.state === "not-found", show(over));
    reset();
    intents = [onItsWay()];
    railDoes = () => Promise.reject(new Error("https://node.invalid/?api-key=not-for-an-order's-history"));
    const unheard = await ask();
    is(`reader, stock: where the rail cannot say, it is still on its way (${how})`, unheard, "unavailable", /on its way/);
    check(`reader, stock: ... and what the node said goes no further (${how})`, !/http|key/.test(whyOf(unheard)), whyOf(unheard));
  }
  // Signed and sent, and the app was closed before the rail was told by which transaction.
  reset();
  intents = [onItsWay({ state: "SIGNING", sourceTxId: null })];
  railDoes = settles({ ...LANDED, sourceTxId: BUY_SIGNATURE });
  answers("reader, stock: one that was sent without the rail being told is found under the name its browser gave", await evidence.check(S_BUY, `sig:${BUY_SIGNATURE}`), "intent:cmintent0000000000000001");
  // What the rail is asked about, and what it is not.
  reset();
  const everyState = Object.values((loaded("@prisma/client") as typeof import("@prisma/client")).IntentState);
  const letters = "abcdefghijklmnopqrstuvwxyz";
  for (const state of everyState) {
    reset();
    intents = [onItsWay({ state })];
    await evidence.discover(S_BUY);
    const waits = /on its way/.test(whyOf(stock(intent({ state }))));
    check(`reader, stock: the rail is ${waits ? "" : "not "}asked about a buy that is ${state}`, railAsked.length === (waits ? 1 : 0), show(railAsked.length));
  }
  reset();
  const notAsked: Partial<StockIntentLike>[] = [
    { userId: "user-2" },
    { buyToken: OTHER_STOCK },
    { buyCaip2: BASE },
    { createdAt: new Date(SLID - 60_001) },
    { createdAt: new Date(SLID + 60_001) },
  ];
  intents = notAsked.map((over, i) => onItsWay({ id: `cmintent000000000000000${letters[i]}`, ...over }));
  await evidence.discover(stockOrder({ notAfter: SLID + 60_000 }));
  check("reader, stock: the rail is not asked about another account's buy, another stock's, another network's, an older one, or one its owner made afterwards", railAsked.length === 0, show(railAsked.map((a) => a.buy.id)));
  await evidence.check(S_BUY, "intent:cmintent000000000000000a");
  check("reader, stock: ... nor about another account's by a browser that names it", railAsked.every((a) => a.buy.userId === "user-1"), show(railAsked.map((a) => a.buy.id)));
  // With no time of a slide there is nothing to ask by.
  reset();
  intents = [onItsWay()];
  for (const [how, ask] of [
    ["check", () => evidence.check(stockOrder({ fillStartedAt: Number.NaN }), "intent:cmintent0000000000000001")],
    ["search", () => evidence.discover(stockOrder({ fillStartedAt: Number.NaN }))],
  ] as const) {
    is(`reader, stock: a ${how} for a slide whose time is not known says so`, await ask(), "unavailable", /slide's own time/);
    check(`reader, stock: ... and asks the rail nothing (${how})`, railAsked.length === 0, show(railAsked.length));
  }
  // Several at once: each by itself, the oldest first, and no more than a handful.
  reset();
  intents = Array.from({ length: 7 }, (_x, i) => onItsWay({ id: `cmintent000000000000000${letters[6 - i]}`, notionalMicroUsd: i === 6 ? 100_000_000n : 5_000_000n, createdAt: new Date(SLID + 1_000 * (7 - i)) }));
  railDoes = (buy) => (buy.id === "cmintent000000000000000a" ? settles(LANDED)(buy) : Promise.reject(new Error("not this one")));
  answers("reader, stock: one that the rail does not answer for holds up none of the others", await evidence.discover(S_BUY, worth(100)), "intent:cmintent000000000000000a");
  check("reader, stock: five at the most are asked about, the oldest", show(railAsked.map((a) => a.buy.id)) === show([..."abcde"].map((l) => `cmintent000000000000000${l}`)), show(railAsked.map((a) => a.buy.id)));
  check("reader, stock: and it is asked by way of the node that the rail itself uses, where the dollars are", railAsked.every((a) => a.node === (loaded("@/lib/solana/mainnetRpc") as typeof import("@/lib/solana/mainnetRpc")).mainnetRpcUrl()), show(railAsked[0]?.node.length));
  // ... all of them at once, and each to its end: another's bad answer cuts none of them short.
  reset();
  intents = [..."ab"].map((l, i) => onItsWay({ id: `cmintent000000000000000${l}`, notionalMicroUsd: i === 0 ? 5_000_000n : 100_000_000n, createdAt: new Date(SLID + 1_000 * (i + 1)) }));
  railDoes = async (buy) => {
    if (buy.id === "cmintent000000000000000a") throw new Error("not this one");
    for (let i = 0; i < 50; i += 1) await null;
    settles(LANDED)(buy);
  };
  answers("reader, stock: one that takes a little longer than another's bad answer is read as it ended", await evidence.discover(S_BUY, worth(100)), "intent:cmintent000000000000000b");
  // An EVM address is the same one however it is written.
  for (const [how, ask] of [
    ["named", (o: EvidenceOrder) => evidence.check(o, "intent:cmintent0000000000000001")],
    ["that nobody named", (o: EvidenceOrder) => evidence.discover(o)],
  ] as const) {
    reset();
    intents = [onItsWay({ buyCaip2: BASE, buyToken: BASE_STOCK })];
    railDoes = settles(LANDED);
    answers(`reader, stock: a buy ${how} on another network, whose address is written in another case, is settled and read`, await ask(stockOrder({ chain: "base", address: BASE_STOCK.toLowerCase() })), "intent:cmintent0000000000000001");
  }
  // How that node is asked: about what is confirmed, once where it is busy, and for no
  // longer than anybody waits for the answer.
  reset();
  intents = [onItsWay()];
  const nodeAsked = { times: 0, limits: [] as number[], commitment: "" as string | undefined };
  const [noNetwork, realLimit] = [globalThis.fetch, AbortSignal.timeout];
  globalThis.fetch = (async (_to: unknown, how?: RequestInit) => {
    nodeAsked.times += 1;
    if (!how?.signal) nodeAsked.limits.push(Number.POSITIVE_INFINITY);
    return new Response("busy", { status: 429, statusText: "Too Many Requests" });
  }) as typeof fetch;
  AbortSignal.timeout = (ms: number) => {
    nodeAsked.limits.push(ms);
    return realLimit.call(AbortSignal, ms);
  };
  railDoes = async (_buy, node) => {
    nodeAsked.commitment = node.commitment;
    await node.getSlot();
  };
  try {
    is("reader, stock: a node that is too busy to say leaves the buy on its way", await evidence.discover(S_BUY), "unavailable", /on its way/);
  } finally {
    globalThis.fetch = noNetwork;
    AbortSignal.timeout = realLimit;
  }
  check("reader, stock: ... it is asked once, about what is confirmed, with a time limit of its own", show(nodeAsked) === show({ times: 1, limits: [10_000], commitment: "confirmed" }), show(nodeAsked));

  // ── A source that never answers ──
  // Its time is real time. What would be waited for is cut short here, and a
  // reader that is waited for longer than that is caught by a clock of ours.
  const realTimeout = globalThis.setTimeout;
  const inTime = (asked: Promise<EvidenceResult>) =>
    Promise.race([asked, new Promise<EvidenceResult>((resolve) => realTimeout(() => resolve({ state: "unavailable", why: "still waiting" }), 1_500))]);
  globalThis.setTimeout = ((f: () => void, ms?: number, ...rest: unknown[]) => realTimeout(f, (ms ?? 0) >= 5_000 ? 20 : ms, ...rest)) as typeof setTimeout;
  try {
    reset();
    evmTrade(1, 3_000);
    down.silent = true;
    is("reader: a source that never answers is given up on", await inTime(evidence.check(BUY, `sig:${sig(1)}`)), "unavailable", /did not answer in time/);
    read = [];
    is("reader: ... and is left alone for a moment, a search as much as a check", await inTime(evidence.discover(BUY)), "unavailable", /did not answer a moment ago/);
    check("... without being asked anything", read.length === 0 && listed.length === 0, show([read, listed]));
    is("reader: ... while another source is asked as before", await inTime(evidence.check(E_BUY, `tx:${hashOf(1)}`)), "confirmed");
    down.silent = false;
    land(1, buys(500, 4_000));
    clock += 29_000;
    is("reader: ... still, twenty-nine seconds later", await inTime(evidence.check(BUY, `sig:${sig(1)}`)), "unavailable", /a moment ago/);
    clock += 1_100;
    is("reader: ... and is asked again after thirty", await inTime(evidence.check(BUY, `sig:${sig(1)}`)), "confirmed");
    // The rail, asked about a stock's buy, never answers. That buy is still on its way,
    // and the orders' own books, where it was read, have not run out of time.
    globalThis.setTimeout = ((f: () => void, ms?: number, ...rest: unknown[]) => realTimeout(f, (ms ?? 0) >= 5_000 ? 200 : (ms ?? 0) >= 1_000 ? 20 : ms, ...rest)) as typeof setTimeout;
    for (const [how, ask] of [
      ["check", (n = 1) => evidence.check(S_BUY, `intent:cmintent000000000000000${n}`)],
      ["search", () => evidence.discover(S_BUY)],
    ] as const) {
      reset();
      intents = [onItsWay()];
      const kept: (() => void)[] = [];
      const hangs = () => new Promise<void>((resolve) => kept.push(resolve));
      /** What hangs is over. */
      const goOn = async () => {
        kept.splice(0).forEach((go) => go());
        await new Promise((resolve) => realTimeout(resolve, 0));
      };
      railDoes = hangs;
      is(`reader, stock: a rail that never answers is waited for no longer than there is time to read the buy after it (${how})`, await inTime(ask()), "unavailable", /on its way/);
      // Everybody's slides are looked into one after another. What nobody waits for costs
      // the ones after it nothing: here its time is not cut short, and it never ends.
      const forAWait = globalThis.setTimeout;
      const waits = { begun: 0, forGood: false };
      globalThis.setTimeout = ((f: () => void, ms?: number, ...rest: unknown[]) => {
        if (ms === 4_000) waits.begun += 1;
        return ms === 4_000 || (waits.forGood && ms === 30_000) ? realTimeout(() => {}, 0) : forAWait(f, ms, ...rest);
      }) as typeof setTimeout;
      railAsked = [];
      intents = [onItsWay({ id: "cmintent0000000000000002" })];
      const [LONGER, NOBODY] = [/still waiting|in time/, /on its way/];
      is(`reader, stock: ... once: the next slide's is read as it is, at once (${how})`, await inTime(ask(2)), "unavailable", NOBODY);
      check(`reader, stock: ... though the rail is asked about it all the same (${how})`, railAsked.length === 1 && waits.begun === 1, show([railAsked.length, waits.begun]));
      await inTime(ask(2));
      check(`reader, stock: ... and is not asked a second time while it has not answered (${how})`, railAsked.length === 1, show(railAsked.length));
      await goOn();
      railDoes = async (buy) => {
        await hangs();
        settles(LANDED)(buy);
      };
      await inTime(ask(2));
      check(`reader, stock: ... but is once it has (${how})`, railAsked.length === 2, show(railAsked.length));
      await goOn();
      railDoes = hangs;
      is(`reader, stock: ... and what came of that is read by the next look (${how})`, await inTime(ask(2)), "confirmed");
      // One that never answers at all is asked about again in the end. (Half a minute is a
      // fifth of a second here.)
      reset();
      railDoes = hangs;
      intents = [onItsWay()];
      await inTime(ask());
      await new Promise((resolve) => realTimeout(resolve, 300));
      await inTime(ask());
      check(`reader, stock: one that never answers has its place for half a minute, and no longer (${how})`, railAsked.length === 2, show(railAsked.length));
      await goOn();
      // The page has its answer, and the rail is still writing.
      const isOver = async (work: Promise<unknown> | undefined) => {
        const nothing = Symbol();
        const is = await Promise.race([work, new Promise((resolve) => realTimeout(() => resolve(nothing), 5))]).catch(() => "failed");
        return is === nothing ? "going on" : is === "failed" ? "failed" : "over";
      };
      reset();
      railDoes = hangs;
      intents = [onItsWay()];
      itsFunction.waitsFor = [];
      await inTime(ask());
      check(`reader, stock: what the rail has begun is waited for by the function that has answered (${how})`, itsFunction.waitsFor.length === 1 && (await isOver(itsFunction.waitsFor[0])) === "going on");
      await goOn();
      check(`reader, stock: ... until it is over (${how})`, (await isOver(itsFunction.waitsFor[0])) === "over");
      railDoes = () => Promise.reject(new Error("the rail fails"));
      await inTime(ask());
      check(`reader, stock: ... or has failed, which is no failure of that function's (${how})`, itsFunction.waitsFor.length === 2 && (await isOver(itsFunction.waitsFor[1])) === "over");
      itsFunction.is = false;
      railDoes = settles(LANDED);
      await inTime(ask());
      is(`reader, stock: where there is none, it is settled all the same (${how})`, await inTime(ask()), "confirmed");
      itsFunction.is = true;
      // What nobody waits for adds up, and there is an end to it.
      reset();
      railDoes = hangs;
      const fiveOf = (whose: number) => Array.from({ length: 5 }, (_x, i) => onItsWay({ id: `cmintent00000000000000${whose}${letters[i]}`, createdAt: new Date(SLID + 1_000 * (i + 1)) }));
      const most: number[] = [];
      for (let i = 0; i < 6; i += 1) {
        intents = fiveOf(i);
        // (Somebody who looks again and again takes no more places by it.)
        for (let again = 0; again < 3; again += 1) await inTime(evidence.discover(S_BUY));
        most.push(railAsked.length);
      }
      check(`reader, stock: no more than twenty are asked about at any one time, each of them once, whoever asks (${how})`, show(most) === show([5, 10, 15, 20, 20, 20]) && new Set(railAsked).size === 20, show(most));
      await goOn();
      await inTime(evidence.discover(S_BUY));
      check(`reader, stock: ... and the next ones once those are over (${how})`, railAsked.length === 25, show(railAsked.length));
      await goOn();
      // Thirty seconds after the one that took too long, it is waited for as before.
      reset();
      waits.forGood = true;
      intents = [onItsWay()];
      railDoes = hangs;
      clock += 29_000;
      is(`reader, stock: twenty-nine seconds after it, nobody waits yet (${how})`, await inTime(ask()), "unavailable", NOBODY);
      clock += 1_100;
      is(`reader, stock: ... after thirty somebody does (${how})`, await inTime(ask()), "unavailable", LONGER);
      await goOn();
      globalThis.setTimeout = forAWait;
      reset();
      clock += 30_100;
      intents = [onItsWay()];
      railDoes = async (buy) => {
        await null;
        settles(LANDED)(buy);
      };
      is(`reader, stock: ... and one that answers in time is read as it ended (${how})`, await inTime(ask()), "confirmed");
      intents = [onItsWay()];
      is(`reader, stock: ... which makes no pause for the next (${how})`, await inTime(ask()), "confirmed");
    }
  } finally {
    globalThis.setTimeout = realTimeout;
  }

  Date.now = realNow;
  check("nothing here asked a network for anything", reached === 0, String(reached));
}

searches()
  .then(readers)
  .catch((e) => check("the check ran to its end", false, e instanceof Error ? (e.stack ?? e.message) : String(e)))
  .then(() => {
    finished = true;
    console.log(`evidenceMatch: ${pass} passed, ${fail} failed`);
    if (fail > 0) process.exit(1);
  });

// NOTE: deliberately NOT `import "server-only"` — the router is shared with the
// plain Node sidecars in scripts/.

// Jupiter as a rail: any coin on Solana against the user's own dollars there,
// one transaction, both ways.
//
// ══════════════════════════════════════════════════════════════════════════
//  WHY A RAIL OF ITS OWN, WHEN RELAY ALREADY ROUTES THROUGH JUPITER
// ══════════════════════════════════════════════════════════════════════════
// Relay served same-chain Solana swaps by wrapping Jupiter's. On 2026-12-29 it
// refused every tokenized stock asked (11 of 11, "Unsupported currency"), while
// Jupiter itself quoted them both ways, at a median 0.17% from the market for
// $25. Asked directly, it also costs nothing: /build takes no fee.
//
// A coin launched on Sigma never comes here. Its market is Sigma's own curve or
// pool, and router.ts keeps it there.
//
// ── WHAT JUPITER GIVES, AND WHAT IS OURS ──
// Its builder answers with a quote and the raw instructions. The transaction is
// put together here: our blockhash, our compute limit, and lookup tables read
// from the chain, never the copy that comes with the answer. Then it is read
// (jupiterRouteV2.ts), every instruction around the swap is held against a short
// list (solana/jupiterChecks.ts), and the finished bytes are run against the
// user's wallet (spendBound.ts). Only then may anybody sign them.
//
// Sigma's fee is the last thing in it (feeLeg.ts): one transfer more, after
// everything Jupiter asked for.
//
// ── AND SOMEBODY WITHOUT ANY SOL ──
// The user pays the network for these. A wallet that cannot is sent the other way
// (jupiterPaid.ts), where Jupiter does.

import { randomInt } from "node:crypto";
import {
  ComputeBudgetProgram,
  type Connection,
  PublicKey,
  TransactionInstruction,
  TransactionMessage,
  VersionedTransaction,
} from "@solana/web3.js";
import type { SigmaChain } from "@/lib/wallets/chains";
import {
  NoRouteError,
  RoutePreflightUnavailableError,
  UnsafeRouteError,
  type BuildOptions,
  type BuiltRoute,
  type IntentStatus,
  type RouteProvider,
  type RouteQuote,
  type TradeIntent,
} from "@/lib/execution/types";
import { withFee, type FeeLeg, type FeeLegRequest } from "@/lib/execution/feeLeg";
import { buildPaid, quotePaid } from "@/lib/execution/jupiterPaid";
import { solToReceive } from "@/lib/execution/solana/holding";
import {
  amount,
  askJupiter,
  type Asked,
  buildFrom,
  checkSurroundings,
  node,
  priced,
  readSwap,
  readTables,
  theFirst,
} from "@/lib/execution/solana/jupiterChecks";
import { withFloor } from "@/lib/execution/solana/jupiterRouteV2";
import { readMints } from "@/lib/execution/solana/mints";
import { assertSpendBounded, RouteWouldFailError } from "@/lib/execution/solana/spendBound";
import { WSOL_MINT } from "@/lib/execution/solana/venues";

/** What a transaction may ask for at most, and what the trial run is given. */
const MAX_UNITS = 1_400_000;
/** What the trial run PAYS for: about what a swap takes. Charged for all it is
 *  given, it would turn away a wallet that the finished order fits into. */
const USUAL_UNITS = 300_000;
/** The most the priority fee may come to. Jupiter names a price per unit from
 *  what is landing now; in a crush this keeps it at a few cents. */
const MAX_PRIORITY_LAMPORTS = 1_000_000;
const MAX_TX_BYTES = 1_232;

type Instruction = {
  programId: string;
  accounts: Array<{ pubkey: string; isSigner: boolean; isWritable: boolean }>;
  /** base64 */
  data: string;
};

/** The parts of the builder's answer that are used. */
type Answer = {
  inAmount?: string;
  outAmount?: string;
  /** What it put into the swap: asked for "rtse", what it finds this pair needs
   *  right now. */
  slippageBps?: number;
  /** A fraction: 0.01 is one percent. */
  priceImpactPct?: string | number;
  routePlan?: Array<{ swapInfo?: { label?: string } }>;
  computeBudgetInstructions?: Instruction[];
  setupInstructions?: Instruction[];
  swapInstruction?: Instruction;
  cleanupInstruction?: Instruction | null;
  otherInstructions?: Instruction[] | null;
  tipInstruction?: Instruction | null;
  addressesByLookupTableAddress?: Record<string, unknown> | null;
};

const instruction = (ix: Instruction): TransactionInstruction =>
  new TransactionInstruction({
    programId: new PublicKey(ix.programId),
    keys: ix.accounts.map((a) => ({ ...a, pubkey: new PublicKey(a.pubkey) })),
    data: Buffer.from(ix.data, "base64"),
  });

/** Ask for a quote with everything needed to build it. */
async function ask(intent: TradeIntent, without: string[] = []): Promise<Asked<Answer> | null> {
  const answer = await askJupiter<Answer>("build", {
    inputMint: intent.sell.token,
    outputMint: intent.buy.token,
    amount: intent.sell.amountRaw.toString(),
    taker: intent.sender,
    // Its own estimate for this pair at this moment: 0.2% for SOL, 1 to 6% for a
    // coin minutes old (measured 2026-12-29). The order's setting is the most
    // anybody will accept, not what a good fill needs, and all the room above
    // that is what somebody watching the network can take.
    slippageBps: "rtse",
    transactionVersion: "0",
    // A Dynamic step picks its venue when the transaction LANDS, so a check made
    // before that says nothing about it.
    dynamicSwap: "false",
    ...(without.length > 0 ? { excludeDexes: without.join(",") } : {}),
  });
  return answer?.swapInstruction ? { answer, at: Date.now() } : null;
}

/** A question to our own node. Its silence is not Jupiter's, and the router must
 *  not count it as such. */
const ours = <T>(question: Promise<T>): Promise<T> =>
  question.catch((e: unknown) => {
    throw new RoutePreflightUnavailableError(e instanceof Error ? e.message : String(e));
  });

/** Its estimate, never more than the order allows. */
const slippageOf = (a: Answer, intent: TradeIntent): number => {
  const own = a.slippageBps;
  return typeof own === "number" && Number.isInteger(own) && own >= 0
    ? Math.min(own, intent.slippageBps)
    : intent.slippageBps;
};

/** Jupiter's price per compute unit, in micro-lamports. */
function unitPrice(instructions: Instruction[]): bigint {
  let price = 0n;
  for (const ix of instructions) {
    const d = Buffer.from(ix.data, "base64");
    if (ix.programId !== ComputeBudgetProgram.programId.toBase58() || d[0] !== 3 || d.length !== 9) {
      throw new UnsafeRouteError("Jupiter's compute budget is not the price per unit we expect");
    }
    price = d.readBigUInt64LE(1);
  }
  return price;
}

export class JupiterProvider implements RouteProvider {
  readonly id = "SIGMA_SOLANA" as const;

  supports(from: SigmaChain, to: SigmaChain): boolean {
    return from === "solana" && to === "solana";
  }

  async quote(intent: TradeIntent): Promise<RouteQuote | null> {
    const connection = node();
    const [asked, sol] = await Promise.all([
      ask(intent),
      ours(solToReceive(connection, intent.buy.token, intent.sender)),
    ]);
    if (!asked) return null;
    const inRaw = amount(asked.answer.inAmount);
    const outRaw = amount(asked.answer.outAmount);
    const impact = Number(asked.answer.priceImpactPct ?? NaN);
    if (inRaw === null || outRaw === null || outRaw <= 0n || !Number.isFinite(impact)) return null;
    // Less is as wrong as more: Sigma's fee is on the whole order.
    if (inRaw !== intent.sell.amountRaw) return null;
    const [bought] = await ours(readMints(connection, [intent.buy.token]));
    if (!bought) throw new NoRouteError("the bought coin is not on chain");

    // Whoever sells SOL has some, and keeps some (holding.ts).
    if (sol.have < sol.need && intent.sell.token !== WSOL_MINT) {
      const paid = await quotePaid(intent, bought.decimals);
      if (paid) return paid;
    }
    return priced(intent, 1 - impact, {
      estimatedOutRaw: outRaw,
      buyDecimals: bought.decimals,
      slippageBps: slippageOf(asked.answer, intent),
      sol,
      payload: asked,
    });
  }

  async build(intent: TradeIntent, quote: RouteQuote, { fee }: BuildOptions = {}): Promise<BuiltRoute> {
    // The least the user was shown they would get, and what the chain will be
    // told to insist on. The order may have been held tighter since the quote
    // (a stock's price check does that).
    const leastAt = (slippageBps: number) => (quote.estimatedOutRaw * BigInt(10_000 - slippageBps)) / 10_000n;
    const minOut = leastAt(Math.min(intent.slippageBps, quote.slippageBps ?? intent.slippageBps));
    if (!quote.sol) return buildPaid(intent, quote, minOut);
    try {
      return await buildFrom(
        quote.payload as Asked<Answer>,
        (without) => ask(intent, without),
        (answer) => this.assemble(intent, answer, minOut, fee)
      );
    } catch (e) {
      // ── ENOUGH SOL FOR AN ORDER, NOT FOR THIS ONE ──
      // It opens an account on the way, or the network is dear just now, and the
      // trial run found the wallet short. With Jupiter paying it brings a little
      // less: as much less as the order allows, and no more.
      const short = e instanceof RouteWouldFailError && e.why === "sol";
      const paid = short ? await quotePaid(intent, quote.buyDecimals) : null;
      if (!paid) throw e;
      return buildPaid(intent, paid, leastAt(intent.slippageBps)).catch(theFirst(e));
    }
  }

  /** The finished, checked transaction for one answer. */
  private async assemble(
    intent: TradeIntent,
    answer: Answer,
    minOut: bigint,
    asked?: FeeLegRequest
  ): Promise<BuiltRoute> {
    const connection = node();
    if (!answer.swapInstruction) throw new UnsafeRouteError("Jupiter's answer has no swap in it");
    const quoted = amount(answer.outAmount);
    if (quoted !== null && quoted < minOut) {
      throw new RouteWouldFailError("price", `Jupiter quotes ${quoted} now, less than the order's ${minOut}`);
    }
    if ((answer.otherInstructions ?? []).length > 0 || answer.tipInstruction) {
      throw new UnsafeRouteError("Jupiter's answer carries instructions nobody asked for");
    }

    let surroundings: { setup: TransactionInstruction[]; cleanup: TransactionInstruction[] };
    let swap: TransactionInstruction;
    let price: bigint;
    try {
      surroundings = {
        setup: (answer.setupInstructions ?? []).map(instruction),
        cleanup: answer.cleanupInstruction ? [instruction(answer.cleanupInstruction)] : [],
      };
      swap = instruction(answer.swapInstruction);
      swap.data = withFloor(swap.data, minOut, slippageOf(answer, intent));
      price = unitPrice(answer.computeBudgetInstructions ?? []);
    } catch (e) {
      if (e instanceof UnsafeRouteError) throw e;
      throw new UnsafeRouteError(`Jupiter's answer could not be read (${e instanceof Error ? e.message : String(e)})`);
    }
    checkSurroundings([...surroundings.setup, ...surroundings.cleanup], swap, intent);

    // Read from the chain by us, in case the answer lies about either.
    let coins: Awaited<ReturnType<typeof readMints>>;
    let tables: Awaited<ReturnType<typeof readTables>>;
    let blockhash: Awaited<ReturnType<Connection["getLatestBlockhash"]>>;
    try {
      [coins, tables, blockhash] = await Promise.all([
        readMints(connection, [intent.sell.token, intent.buy.token]),
        readTables(
          connection,
          // The answer lists what is in each table. That is not believed, but a
          // list longer than our copy of one means that it has grown.
          Object.entries(answer.addressesByLookupTableAddress ?? {}).map(([address, listed]) => ({
            address,
            needs: Array.isArray(listed) ? listed.length : 0,
          }))
        ),
        connection.getLatestBlockhash("confirmed"),
      ]);
    } catch (e) {
      if (e instanceof UnsafeRouteError) throw e;
      throw new RoutePreflightUnavailableError(e instanceof Error ? e.message : String(e));
    }
    const [sold, bought] = coins;
    if (!sold || !bought) throw new UnsafeRouteError("one of the two coins is not on chain");

    const route = readSwap(swap, intent, { sold, bought }, minOut);

    const owner = new PublicKey(intent.sender);
    /** `pays` is how many units the priority fee is reckoned on. */
    const finish = (units: number, pays: number, perUnit: bigint, leg: FeeLeg | null): VersionedTransaction => {
      const most = (BigInt(MAX_PRIORITY_LAMPORTS) * 1_000_000n) / BigInt(pays);
      const message = new TransactionMessage({
        payerKey: owner,
        recentBlockhash: blockhash.blockhash,
        instructions: [
          ComputeBudgetProgram.setComputeUnitLimit({ units }),
          ComputeBudgetProgram.setComputeUnitPrice({
            microLamports: ((perUnit < most ? perUnit : most) * BigInt(pays)) / BigInt(units),
          }),
          ...surroundings.setup,
          swap,
          ...surroundings.cleanup,
          ...(leg?.instructions ?? []),
        ],
      }).compileToV0Message(tables);
      if (message.header.numRequiredSignatures !== 1) {
        throw new UnsafeRouteError("Jupiter's transaction wants somebody else's signature too");
      }
      const tx = new VersionedTransaction(message);
      let length = Infinity; // web3.js cannot even write down more than one packet holds
      try {
        length = tx.serialize().length;
      } catch {}
      if (length > MAX_TX_BYTES) throw new UnsafeRouteError("Jupiter's transaction is too long to send");
      return tx;
    };

    // Run with all the room there is, then ask for what it took and a quarter
    // more: a limit far above the need makes a transaction slower to land.
    const {
      built: { unitsConsumed, leg },
      fee,
    } = await withFee(owner, asked, async (leg) => ({
      leg,
      ...(await assertSpendBounded(
        connection,
        finish(MAX_UNITS, USUAL_UNITS, price, leg),
        {
          owner: intent.sender,
          sell: { token: intent.sell.token, raw: route.inAmount },
          buy: { token: intent.buy.token, raw: minOut, recipient: intent.recipient },
          fee: leg?.raw,
        },
        tables
      )),
    }));
    const needs = unitsConsumed ? Math.ceil(unitsConsumed * 1.25) + 10_000 : MAX_UNITS;
    // ── EVERY ORDER'S BYTES ARE ITS OWN ──
    // An order is found on chain again by its bytes, and two for the same amount
    // on the same blockhash would otherwise be the same transaction: one purchase
    // would close both. A few odd units and a price a hair higher (never a tenth
    // of a cent) make that five million to one.
    const units = Math.min(MAX_UNITS, needs) - randomInt(0, 5_000);
    const tx = finish(units, units, price + BigInt(randomInt(0, 1_000)), leg);

    return {
      provider: this.id,
      kind: "solana-tx",
      payload: `0x${Buffer.from(tx.serialize()).toString("hex")}`,
      providerOrderId: null,
      minReceiveRaw: route.onChainFloor,
      actualInRaw: route.inAmount,
      lastValidBlockHeight: BigInt(blockhash.lastValidBlockHeight),
      fee,
    };
  }

  /** Never asked: a swap on one chain is closed from its own transaction
   *  (advanceIntent.ts), not from what a rail says about it. */
  async status(): Promise<IntentStatus> {
    return { state: "BRIDGE_PENDING" };
  }
}

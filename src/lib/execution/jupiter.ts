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
// list (checkSurroundings), and the finished bytes are run against the user's
// wallet (spendBound.ts). Only then may anybody sign them.

import { randomInt } from "node:crypto";
import {
  type AddressLookupTableAccount,
  ComputeBudgetProgram,
  Connection,
  PublicKey,
  SystemProgram,
  TransactionInstruction,
  TransactionMessage,
  VersionedTransaction,
} from "@solana/web3.js";
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  getAssociatedTokenAddressSync,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
} from "@solana/spl-token";
import type { SigmaChain } from "@/lib/wallets/chains";
import { solanaRpcUrl } from "@/lib/execution/debridge";
import {
  NoRouteError,
  RoutePreflightUnavailableError,
  UnsafeRouteError,
  type BuiltRoute,
  type IntentStatus,
  type RouteProvider,
  type RouteQuote,
  type TradeIntent,
} from "@/lib/execution/types";
import {
  assertJupiterRouteV2,
  withFloor,
  type JupiterRouteV2,
} from "@/lib/execution/solana/jupiterRouteV2";
import { accountFor, readMints, type MintFacts } from "@/lib/execution/solana/mints";
import { assertSpendBounded, RouteWouldFailError } from "@/lib/execution/solana/spendBound";
import { USDC_MINT, WSOL_MINT } from "@/lib/execution/solana/venues";

const BUILD_URL = "https://api.jup.ag/swap/v2/build";
const TIMEOUT_MS = 8_000;

/** How old an answer may be and still be built from. It carries a floor of its
 *  own, so an older one can fail but never fill worse. */
const FRESH_MS = 10_000;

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
type Asked = { answer: Answer; at: number };

const node = () =>
  new Connection(solanaRpcUrl(), {
    commitment: "confirmed",
    disableRetryOnRateLimit: true, // web3.js waits 7 seconds on a refusal
  });

const amount = (v: unknown): bigint | null =>
  typeof v === "string" && /^[0-9]{1,20}$/.test(v) ? BigInt(v) : null;

const instruction = (ix: Instruction): TransactionInstruction =>
  new TransactionInstruction({
    programId: new PublicKey(ix.programId),
    keys: ix.accounts.map((a) => ({ ...a, pubkey: new PublicKey(a.pubkey) })),
    data: Buffer.from(ix.data, "base64"),
  });

/** Ask for a quote with everything needed to build it. Null when Jupiter did
 *  not answer; NoRouteError when it answered that there is no way. */
async function ask(intent: TradeIntent, without: string[] = []): Promise<Asked | null> {
  const url = new URL(BUILD_URL);
  const question: Record<string, string> = {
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
  };
  for (const [k, v] of Object.entries(question)) url.searchParams.set(k, v);
  const key = process.env.JUPITER_API_KEY;

  let res: Response;
  try {
    res = await fetch(url, {
      headers: key ? { "x-api-key": key } : {},
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    return null;
  }
  const answer = (await res.json().catch(() => null)) as (Answer & { error?: unknown }) | null;
  if (!res.ok) {
    // 400 is its way of saying no: "No routes found", "Not tradable". Anything
    // else (our key, the rate limit, a fault) is no answer at all.
    if (res.status === 400) {
      throw new NoRouteError(typeof answer?.error === "string" ? answer.error.slice(0, 200) : "HTTP 400");
    }
    return null;
  }
  return answer?.swapInstruction ? { answer, at: Date.now() } : null;
}

/** Its estimate, never more than the order allows. */
const slippageOf = (a: Answer, intent: TradeIntent): number => {
  const own = a.slippageBps;
  return typeof own === "number" && Number.isInteger(own) && own >= 0
    ? Math.min(own, intent.slippageBps)
    : intent.slippageBps;
};

const venuesOf = (a: Answer): string[] => [
  ...new Set((a.routePlan ?? []).map((s) => s.swapInfo?.label).filter((l): l is string => !!l)),
];

/**
 * Everything around the swap itself, held against the little there is reason
 * for: open one of the user's own token accounts that the swap goes through,
 * wrap exactly the SOL being sold, and unwrap what is left. An Approve, a
 * transfer to anybody, a program nobody named: refused.
 */
function checkSurroundings(
  instructions: TransactionInstruction[],
  swap: TransactionInstruction,
  intent: TradeIntent
): void {
  const owner = new PublicKey(intent.sender);
  const wrapped = getAssociatedTokenAddressSync(new PublicKey(WSOL_MINT), owner, true);
  const sellsSol = intent.sell.token === WSOL_MINT;
  const refuse = (why: string): never => {
    throw new UnsafeRouteError(`Jupiter's transaction ${why}`);
  };

  for (const ix of instructions) {
    const at = (i: number) => ix.keys[i]?.pubkey;
    const op = ix.data[0];
    if (ix.programId.equals(ASSOCIATED_TOKEN_PROGRAM_ID)) {
      const [payer, account, holder, mint, , program] = [0, 1, 2, 3, 4, 5].map(at);
      const known = [TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID].some((p) => program?.equals(p));
      if (
        op !== 1 ||
        ix.data.length !== 1 ||
        !known ||
        !payer?.equals(owner) ||
        !holder?.equals(owner) ||
        !account?.equals(getAssociatedTokenAddressSync(mint, owner, true, program))
      ) {
        refuse("opens an account that is not the user's own");
      }
      // Each one costs the user its rent, and stays open.
      if (!swap.keys.some((k) => k.pubkey.equals(account!))) {
        refuse("opens an account the swap never uses");
      }
      continue;
    }
    if (ix.programId.equals(SystemProgram.programId)) {
      if (
        !sellsSol ||
        ix.data.length !== 12 ||
        ix.data.readUInt32LE(0) !== 2 ||
        !at(0)?.equals(owner) ||
        !at(1)?.equals(wrapped) ||
        ix.data.readBigUInt64LE(4) !== intent.sell.amountRaw
      ) {
        refuse("sends SOL somewhere the order does not");
      }
      continue;
    }
    if (ix.programId.equals(TOKEN_PROGRAM_ID) && ix.data.length === 1 && at(0)?.equals(wrapped)) {
      // SyncNative, after the wrap · CloseAccount, back into the wallet.
      if (op === 17) continue;
      if (op === 9 && at(1)?.equals(owner) && at(2)?.equals(owner)) continue;
    }
    refuse(`carries an instruction we do not sign (program ${ix.programId.toBase58()}, op ${op ?? "none"})`);
  }
}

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

/** An entry of a lookup table never moves, so a copy never becomes wrong. But the
 *  table grows, and accounts that are not in the copy make the transaction longer,
 *  now and then too long. The answer lists what is in each table: that is not
 *  believed, but one that is longer than the copy means a new copy. */
const TABLES = new Map<string, AddressLookupTableAccount>();
async function readTables(
  connection: Connection,
  named: Record<string, unknown>
): Promise<AddressLookupTableAccount[]> {
  return Promise.all(
    Object.entries(named).map(async ([address, listed]) => {
      const known = TABLES.get(address);
      const grown = Array.isArray(listed) && listed.length > (known?.state.addresses.length ?? 0);
      if (known && !grown) return known;
      const { value } = await connection.getAddressLookupTable(new PublicKey(address));
      if (!value) throw new UnsafeRouteError(`lookup table ${address} is not on chain`);
      TABLES.set(address, value);
      return value;
    })
  );
}

export class JupiterProvider implements RouteProvider {
  readonly id = "SIGMA_SOLANA" as const;

  supports(from: SigmaChain, to: SigmaChain): boolean {
    return from === "solana" && to === "solana";
  }

  async quote(intent: TradeIntent): Promise<RouteQuote | null> {
    const asked = await ask(intent);
    if (!asked) return null;
    const inRaw = amount(asked.answer.inAmount);
    const outRaw = amount(asked.answer.outAmount);
    const impact = Number(asked.answer.priceImpactPct ?? NaN);
    if (inRaw === null || outRaw === null || outRaw <= 0n || !Number.isFinite(impact)) return null;
    // Less is as wrong as more: Sigma's fee is on the whole order.
    if (inRaw !== intent.sell.amountRaw) return null;

    const [bought] = await readMints(node(), [intent.buy.token]).catch((e: unknown) => {
      // Our node's silence, not Jupiter's: the router must not count it.
      throw new RoutePreflightUnavailableError(e instanceof Error ? e.message : String(e));
    });
    if (!bought) throw new NoRouteError("the bought coin is not on chain");

    // ── WHAT EACH SIDE IS WORTH ──
    // One side is always the user's dollars, so its value is its amount. The
    // other is worth what Jupiter says the trade loses against its venues' own
    // price. That is Jupiter's word and nobody else's: whoever builds an order
    // from it holds it against a price from somewhere else (priceCheck.ts).
    const kept = BigInt(Math.max(0, Math.round((1 - impact) * 1_000_000)));
    let inUsdMicro: bigint;
    let outUsdMicro: bigint;
    if (intent.sell.token === USDC_MINT) {
      inUsdMicro = inRaw;
      outUsdMicro = (inRaw * kept) / 1_000_000n;
    } else if (intent.buy.token === USDC_MINT && kept > 0n) {
      outUsdMicro = outRaw;
      inUsdMicro = (outRaw * 1_000_000n) / kept;
    } else {
      throw new NoRouteError("neither side of the order is dollars, or the trade keeps nothing");
    }

    return {
      provider: this.id,
      estimatedOutRaw: outRaw,
      netMicroUsd: outUsdMicro - inUsdMicro,
      feesMicroUsd: inUsdMicro > outUsdMicro ? inUsdMicro - outUsdMicro : 0n,
      requiredInRaw: inRaw,
      buyDecimals: bought.decimals,
      outUsdMicro,
      inUsdMicro,
      costBps: inUsdMicro > 0n ? Number(((inUsdMicro - outUsdMicro) * 10_000n) / inUsdMicro) : 0,
      slippageBps: slippageOf(asked.answer, intent),
      estLatencyMs: 1_000,
      expiresAt: new Date(Date.now() + 60_000),
      payload: asked,
    };
  }

  async build(intent: TradeIntent, quote: RouteQuote): Promise<BuiltRoute> {
    // The least the user was shown they would get, and what the chain will be
    // told to insist on. The order may have been held tighter since the quote
    // (a stock's price check does that).
    const slippageBps = Math.min(intent.slippageBps, quote.slippageBps ?? intent.slippageBps);
    const minOut = (quote.estimatedOutRaw * BigInt(10_000 - slippageBps)) / 10_000n;
    const again = async (without: string[] = []): Promise<Answer> => {
      const asked = await ask(intent, without).catch((e: unknown) => {
        if (!(e instanceof NoRouteError)) throw e;
        // It had a way a moment ago.
        throw new RouteWouldFailError("price", `Jupiter has no way any more (${e.railMessage})`);
      });
      if (!asked) throw new RoutePreflightUnavailableError("Jupiter did not answer the second question");
      return asked.answer;
    };

    const { answer: quoted, at } = quote.payload as Asked;
    const first = Date.now() - at < FRESH_MS ? quoted : await again();
    try {
      return await this.assemble(intent, first, minOut);
    } catch (e) {
      // ── ONE BAD ROUTE IS NOT A COIN THAT CANNOT BE BOUGHT ──
      // Asked once more, unless what is missing is SOL in the wallet: another
      // route does not bring that. When a run failed the venue has moved on, and
      // is asked for as it stands now: most small coins trade in one place only
      // (16 of 24, 2026-12-29), and left out there would be no way at all. When
      // the route could not be read, its venues ARE left out, or the same step
      // comes back. If that is no better, the first refusal is the one told.
      if (!(e instanceof UnsafeRouteError)) throw e;
      const failed = e instanceof RouteWouldFailError;
      const venues = venuesOf(first);
      if (failed ? e.why === "sol" : venues.length === 0) throw e;
      console.warn(`[jupiter] ${venues.join(" > ")} refused, asking once more: ${e.message}`);
      try {
        return await this.assemble(intent, await again(failed ? [] : venues), minOut);
      } catch (second) {
        if (second instanceof UnsafeRouteError || second instanceof RoutePreflightUnavailableError) throw e;
        throw second;
      }
    }
  }

  /** The finished, checked transaction for one answer. */
  private async assemble(intent: TradeIntent, answer: Answer, minOut: bigint): Promise<BuiltRoute> {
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
    let coins: Array<MintFacts | null>;
    let tables: AddressLookupTableAccount[];
    let blockhash: Awaited<ReturnType<Connection["getLatestBlockhash"]>>;
    try {
      [coins, tables, blockhash] = await Promise.all([
        readMints(connection, [intent.sell.token, intent.buy.token]),
        readTables(connection, answer.addressesByLookupTableAddress ?? {}),
        connection.getLatestBlockhash("confirmed"),
      ]);
    } catch (e) {
      if (e instanceof UnsafeRouteError) throw e;
      throw new RoutePreflightUnavailableError(e instanceof Error ? e.message : String(e));
    }
    const [sold, bought] = coins;
    if (!sold || !bought) throw new UnsafeRouteError("one of the two coins is not on chain");

    const route = this.read(swap, intent, sold, bought, minOut);

    const owner = new PublicKey(intent.sender);
    /** `pays` is how many units the priority fee is reckoned on. */
    const finish = (units: number, pays: number, perUnit: bigint): VersionedTransaction => {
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
    const { unitsConsumed } = await assertSpendBounded(
      connection,
      finish(MAX_UNITS, USUAL_UNITS, price),
      {
        owner: intent.sender,
        sell: { token: intent.sell.token, raw: route.inAmount },
        buy: { token: intent.buy.token, raw: minOut, recipient: intent.recipient },
      },
      tables
    );
    const needs = unitsConsumed ? Math.ceil(unitsConsumed * 1.25) + 10_000 : MAX_UNITS;
    // ── EVERY ORDER'S BYTES ARE ITS OWN ──
    // An order is found on chain again by its bytes, and two for the same amount
    // on the same blockhash would otherwise be the same transaction: one purchase
    // would close both. A few odd units and a price a hair higher (never a tenth
    // of a cent) make that five million to one.
    const units = Math.min(MAX_UNITS, needs) - randomInt(0, 5_000);
    const tx = finish(units, units, price + BigInt(randomInt(0, 1_000)));

    return {
      provider: this.id,
      kind: "solana-tx",
      payload: `0x${Buffer.from(tx.serialize()).toString("hex")}`,
      providerOrderId: null,
      minReceiveRaw: route.onChainFloor,
      actualInRaw: route.inAmount,
      lastValidBlockHeight: BigInt(blockhash.lastValidBlockHeight),
    };
  }

  private read(
    swap: TransactionInstruction,
    intent: TradeIntent,
    sold: MintFacts,
    bought: MintFacts,
    minOut: bigint
  ): JupiterRouteV2 {
    const owner = new PublicKey(intent.sender);
    try {
      const route = assertJupiterRouteV2(
        {
          programId: swap.programId.toBase58(),
          accounts: swap.keys.map((k) => ({ ...k, pubkey: k.pubkey.toBase58() })),
          data: swap.data,
        },
        {
          owner: intent.sender,
          source: accountFor(sold, owner).toBase58(),
          destination: accountFor(bought, new PublicKey(intent.recipient)).toBase58(),
          sourceMint: intent.sell.token,
          destinationMint: intent.buy.token,
          sourceTokenProgram: sold.program.toBase58(),
          destinationTokenProgram: bought.program.toBase58(),
          maxIn: intent.sell.amountRaw,
          minOut,
          maxSlippageBps: intent.slippageBps,
          destinationHasNoTransferFee: !bought.transferFee,
        }
      );
      if (route.inAmount !== intent.sell.amountRaw) {
        throw new Error(`Jupiter's bytes sell ${route.inAmount}, the order ${intent.sell.amountRaw}`);
      }
      return route;
    } catch (e) {
      throw new UnsafeRouteError(e instanceof Error ? e.message : String(e));
    }
  }

  /** Never asked: a swap on one chain is closed from its own transaction
   *  (advanceIntent.ts), not from what a rail says about it. */
  async status(): Promise<IntentStatus> {
    return { state: "BRIDGE_PENDING" };
  }
}

// Relay Protocol (Uneven Labs) as a cross-chain route provider.
//
// ══════════════════════════════════════════════════════════════════════════
//  WHY A SECOND RAIL, MEASURED RATHER THAN ASSUMED
// ══════════════════════════════════════════════════════════════════════════
// deBridge DLN charges a FIXED native-token protocol fee per order. That fee
// does not shrink with the trade, so it dominates small ones. Measured live on
// the route this app actually executes — Solana USDC to Base USDC:
//
//     size     deBridge DLN            Relay            ratio
//     $2       (below our minimum)     $0.0214  1.07%
//     $5       $1.0781  17.75%         $0.0221  0.44%     40x
//     $25      $1.0938   4.20%         $0.0266  0.11%     39x
//     $100     $1.1538   1.14%         $0.0435  0.04%     26x
//     $500     $1.4738   0.29%         $0.1335  0.03%     11x
//
// Relay is an escrow-and-solver intent system: the user's funds sit in on-chain
// escrow on the origin chain and a solver fronts destination liquidity, so
// there is no lock-and-mint message and no fixed per-message protocol charge.
// Quoted settlement was 3 seconds.
//
// This does NOT delete the deBridge provider. The router scores every eligible
// provider by netMicroUsd and picks the best, with a per-provider circuit
// breaker; keeping both means an outage or a repricing on either rail degrades
// to the other instead of taking cross-chain buys down. Relay should simply
// win on price nearly always.
//
// ── WHAT IS DELIBERATELY NOT DONE HERE ──
// Relay exposes an `app` fee slot in its quote (fees.app, currently 0), which
// could collect Sigma's cut inside the same transfer. That is left alone on
// purpose: the platform fee belongs in ONE place, decided by the fee tier and
// posted to the ledger, not split across a rail-specific mechanism. Relay's
// app fees accrue to a balance on Relay's side, claimed later, outside the
// ledger's accounting and outside the transaction the user signs.
//
// ── HOW THE FEE IS COLLECTED INSTEAD (2026-12-11) ──
// When the caller asks (BuildOptions.feeLeg — today only POST
// /api/intents/quote, for a Solana same-chain stock buy), Sigma's OWN
// instruction is appended last to the Solana bytes compiled here: one USDC
// TransferChecked of exactly the booked fee, buyer → fee treasury (feeLeg.ts).
// It is therefore simulated and spend-bounded below, hash-bound at /submit,
// by the watcher and by the sweeper, and lands atomically with the swap. A leg
// that cannot ride an order is dropped and the fee is booked, as it always
// was; this function never refuses a buy because of the fee.

import {
  AddressLookupTableAccount,
  Connection,
  PublicKey,
  TransactionInstruction,
  TransactionMessage,
  VersionedTransaction,
} from "@solana/web3.js";
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
} from "@solana/spl-token";
import { CHAINS, type SigmaChain } from "@/lib/wallets/chains";
import { readJupiterRouteArgs } from "@/lib/execution/solana/jupiterRoute";
import { solanaRpcUrl } from "@/lib/execution/debridge";
import {
  FeeLegInputError,
  bookedFeeLegRecord,
  buildSolanaFeeLeg,
  embeddedFeeLegRecord,
  feeLegMint,
  solanaFeeLegProblem,
  treasuryTokenAccountProblem,
  type FeeLegBookedReason,
  type FeeLegRecord,
  type FeeLegRequest,
  type SolanaFeeLeg,
} from "@/lib/execution/feeLeg";
import { PACKET_DATA_SIZE_BYTES, wireSize } from "@/lib/solana/txSize";
import {
  InsufficientSellBalanceError,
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

const RELAY_API = "https://api.relay.link";

/** Legacy SPL-Token and Token-2022 program ids — the sell mint is owned by one.
 *
 *  ⚠️ FROM THE LIBRARY, NEVER TYPED. Two of these three were hand-typed literals
 *  that were WRONG (da4ef431): an "ATokenGPvbd…b6hRvQoHN5…" and a
 *  "TokenzQd…VvEQ3cB8…" lookalike (scripts/verify-stock-spot-buy.ts §4 pins
 *  them out). Both are valid 32-byte
 *  keys, so nothing threw — the ATA below was simply derived under a program
 *  that does not exist, read as an empty account, and EVERY Relay build from
 *  Solana was refused as INSUFFICIENT_CUSTODY_ON_CHAIN ("that wallet holds
 *  $0.00"). The canonical ids are ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL
 *  and TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb, which is what Relay's own
 *  instructions name. */
const SPL_TOKEN_PROGRAM_ID = TOKEN_PROGRAM_ID;
const TOKEN_2022_PROGRAM = TOKEN_2022_PROGRAM_ID;
const ASSOCIATED_TOKEN_PROGRAM = ASSOCIATED_TOKEN_PROGRAM_ID;

/** The most SOL a Relay-built Solana transaction may take from the wallet:
 *  network and priority fees plus rent for every token account the route
 *  opens. MEASURED 2026-11-24 on same-chain swaps: the stock's own Token-2022
 *  account is 179 bytes (1,559,560 lamports); 13 of 65 stocks route through
 *  wSOL (a 165-byte account, 2,039,280) and four route through ANOTHER stock
 *  (BRKX via GLDx, MU via SKHY, …), whose accounts the route opens and never
 *  closes. Three new accounts plus fees is ≈0.0052 SOL, so the cap is 0.01
 *  SOL: room for any route Relay was seen to build, and still a hard ceiling
 *  on what a bad response could take. A cross-chain deposit spends only fees. */
const MAX_WALLET_LAMPORTS_SPENT = 10_000_000n;

const JUPITER_V6_PROGRAM = "JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4";
/** Jupiter v6 `route` — the ONLY Jupiter instruction a same-chain build may
 *  carry. Every one of the 194 measured routes used it (exact-in); the
 *  exact-out and token-ledger variants decide their spend at execution time,
 *  which a build-time simulation cannot bound. */
const JUPITER_ROUTE_DISCRIMINATOR = "e517cb977ae3ad2a";
const MEMO_PROGRAM = "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr";
const COMPUTE_BUDGET_PROGRAM = "ComputeBudget111111111111111111111111111111";
const SYSTEM_PROGRAM = "11111111111111111111111111111111";

/**
 * Same-chain swaps only: refuse any top-level instruction outside the shape
 * Relay actually builds for a Solana swap.
 *
 * MEASURED, not assumed: across 194 live same-chain quotes (65 stocks, two
 * sizes, 2026-11-24) every transaction was exactly — Associated Token
 * Create / CreateIdempotent, an SPL Token Transfer (Relay's fee, from the
 * user's USDC), a Jupiter v6 `route`, a System Transfer (0 lamports) and a
 * Memo carrying the request id. Anything else — an Approve that would hand a
 * delegate the user's tokens, a SetAuthority, an unknown program, a Jupiter
 * variant whose spend is set at execution time — is refused before the user
 * is asked to sign. Refusing is the safe direction: the cost is a
 * ROUTE_REFUSED on a route Relay reshaped, never a signature over bytes
 * nobody inspected.
 *
 * The route's own arguments are checked too, because they are what the chain
 * enforces after the simulation is long gone: `route` ends in a fixed tail —
 * in_amount u64, quoted_out_amount u64, slippage_bps u16, platform_fee_bps u8
 * — and the tail must not take a platform fee, must not widen the slippage
 * past the order's, must not spend more than the order, and must not quote an
 * output below the order's own floor (a quoted_out of 1 would make the
 * on-chain minimum worthless).
 */
function assertSameChainSwapShape(
  instructions: TransactionInstruction[],
  intent: TradeIntent,
  floorOutRaw: bigint
): void {
  for (const ix of instructions) {
    const program = ix.programId.toBase58();
    const op = ix.data.length > 0 ? ix.data[0] : null;
    if (program === MEMO_PROGRAM || program === COMPUTE_BUDGET_PROGRAM) continue;
    if (program === JUPITER_V6_PROGRAM) {
      const d = ix.data;
      if (d.length < 8 + 19 || d.subarray(0, 8).toString("hex") !== JUPITER_ROUTE_DISCRIMINATOR) {
        throw new UnsafeRouteError(
          "same-chain Relay route uses a Jupiter instruction other than `route` — refused"
        );
      }
      // The arguments are read WHERE ANCHOR READS THEM — after the walked
      // route_plan — and nothing may follow them. Reading the last 19 bytes
      // instead let real zero-floor arguments hide behind an appended
      // harmless copy (see jupiterRoute.ts).
      let args: ReturnType<typeof readJupiterRouteArgs>;
      try {
        args = readJupiterRouteArgs(d);
      } catch (e) {
        throw new UnsafeRouteError(
          `Jupiter route could not be read exactly (${e instanceof Error ? e.message : String(e)})`
        );
      }
      // platform_fee_account is Anchor's "None" (the program id itself) on
      // every route Relay builds; anything else is a fee leg nobody agreed to.
      const feeAccount = ix.keys[6]?.pubkey.toBase58();
      if (feeAccount !== JUPITER_V6_PROGRAM) {
        throw new UnsafeRouteError("Jupiter route names a platform-fee account — refused");
      }
      const inAmount = args.inAmount;
      const quotedOut = args.quotedOutAmount;
      const slippageBps = args.slippageBps;
      const platformFeeBps = args.platformFeeBps;
      if (platformFeeBps !== 0) {
        throw new UnsafeRouteError(`Jupiter route takes a ${platformFeeBps} bps platform fee`);
      }
      if (slippageBps > intent.slippageBps) {
        throw new UnsafeRouteError(
          `Jupiter route allows ${slippageBps} bps slippage, more than the order's ${intent.slippageBps}`
        );
      }
      if (inAmount > intent.sell.amountRaw) {
        throw new UnsafeRouteError(
          `Jupiter route spends ${inAmount}, more than the order's ${intent.sell.amountRaw}`
        );
      }
      if (quotedOut < floorOutRaw) {
        throw new UnsafeRouteError(
          `Jupiter route quotes ${quotedOut} out, below the order's floor of ${floorOutRaw}`
        );
      }
      continue;
    }
    if (program === ASSOCIATED_TOKEN_PROGRAM.toBase58()) {
      // Create (empty data or 0) and CreateIdempotent (1).
      if (op === null || op === 0 || op === 1) continue;
    }
    if (
      program === SPL_TOKEN_PROGRAM_ID.toBase58() ||
      program === TOKEN_2022_PROGRAM.toBase58()
    ) {
      // Transfer (3) and TransferChecked (12) only — never Approve (4/13),
      // SetAuthority (6), CloseAccount (9) or anything else.
      if (op === 3 || op === 12) continue;
    }
    if (program === SYSTEM_PROGRAM) {
      // System instructions are a u32 LE discriminant; Transfer is 2.
      if (ix.data.length >= 4 && ix.data.readUInt32LE(0) === 2) continue;
    }
    throw new UnsafeRouteError(
      `same-chain Relay route carries an instruction we do not sign ` +
        `(program ${program}, op ${op ?? "none"})`
    );
  }
}

/** Token account layout (the first 165 bytes are the same under Token-2022):
 *  mint 0..32 · owner 32..64 · amount 64..72 · delegate COption 72..108 ·
 *  state 108 · is_native COption 109..121 · delegated_amount 121..129 ·
 *  close_authority COption 129..165. These are the fields a CPI Approve,
 *  SetAuthority or Close would change without moving a single token. */
const AUTHORITY_SPANS: ReadonlyArray<[number, number, string]> = [
  [32, 64, "owner"],
  [72, 108, "delegate"],
  [121, 129, "delegated amount"],
  [129, 165, "close authority"],
];

function authorityDrift(pre: Buffer, post: Buffer): string | null {
  if (pre.length < 165 || post.length < 165) return null;
  for (const [a, b, name] of AUTHORITY_SPANS) {
    if (!pre.subarray(a, b).equals(post.subarray(a, b))) return name;
  }
  return null;
}

/** The Solana reads a build makes: a Connection in production, a recorded
 *  stand-in in the gate (scripts/verify-stock-spot-buy.ts). */
export type SolanaBuildReads = Pick<
  Connection,
  | "getAccountInfo"
  | "getMultipleAccountsInfo"
  | "simulateTransaction"
  | "getAddressLookupTable"
  | "getLatestBlockhash"
>;

/**
 * The fee leg cannot ride THIS order — book the fee instead. Thrown only by
 * the spend bound and only when a leg is present: for a cause that exists only
 * with the leg (its account, its amount, its treasury), and for ANY simulation
 * failure of the leg-carrying bytes. build() catches it, recompiles Relay's
 * exact bytes without the leg and re-runs the whole bound — so a failure that
 * is Relay's own is still refused there. Never a refusal of the buy itself.
 */
class FeeLegUnavailable extends Error {
  constructor(readonly reason: FeeLegBookedReason) {
    super(`fee leg unavailable: ${reason}`);
    this.name = "FeeLegUnavailable";
  }
}

/**
 * Refuse a Relay-built Solana transaction that moves, or hands control of,
 * anything of the user's beyond what the order spends.
 *
 * Simulates the compiled message (no signatures, fresh blockhash) and reads
 * the user's accounts before and after:
 *   • the sell-token (USDC) account may fall by at most `inRaw` — what the
 *     ledger is about to lock;
 *   • every OTHER token account of the user that the bytes name as writable
 *     must not fall at all, and must not be closed;
 *   • no such account — the USDC one included — may change owner, delegate,
 *     delegated amount or close authority (a CPI Approve / SetAuthority moves
 *     nothing now and drains everything later);
 *   • the wallet's own SOL may fall only by fees plus new-account rent
 *     (MAX_WALLET_LAMPORTS_SPENT);
 *   • for a same-chain swap, the user's account of the BOUGHT token must rise
 *     by at least the order's floor — "nothing left the wallet that should
 *     not" says nothing about whether the stock arrived.
 * A failed simulation is refused too: those bytes would fail on chain anyway,
 * and an unverifiable spend is not one to hand to a user to sign.
 *
 * This used to bound only the USDC account, on the reasoning that a
 * cross-chain deposit only ever moves the sell token into an escrow. That was
 * a claim about Relay's response, and the response is exactly what this
 * function exists to distrust — so every Solana-source build now gets the
 * whole check.
 *
 * ── WITH SIGMA'S FEE LEG (feeLeg.ts) ──
 * The leg is the LAST instruction and moves exactly `feeRaw` of the same USDC
 * account, so the sell-account bound becomes inRaw + feeRaw — raised ONLY
 * when the leg is present, so a Relay response can never use the headroom.
 * The leg is TransferChecked of a fixed amount, so if the bytes land it took
 * exactly feeRaw and Relay's instructions together took at most inRaw. Four
 * causes throw FeeLegUnavailable (book the fee, never refuse the buy): the
 * leg would spend from an account other than the one bounded here
 * (unsupported_sell_token); the wallet covers inRaw but not inRaw + feeRaw
 * plus what the payer's other open orders can still spend (reserveRaw); the
 * treasury's USDC account is missing or not a live USDC account of the
 * treasury; the leg-carrying bytes failed simulation AT ALL — inside the leg,
 * or at the transaction level (the leg adds an account, so it can tip a route
 * over the runtime's account-lock or loaded-data limits, which come back as a
 * bare TransactionError string, not an InstructionError). build() then
 * re-runs this whole bound on Relay's exact bytes without the leg, so a
 * failure that is Relay's own is still refused there, exactly as before.
 *
 * Deliberately NOT checked: the treasury account's simulated post-balance.
 * Its pre-balance comes from a separate RPC read and every buyer writes the
 * same account, so an exact equality would refuse good buys under load. The
 * leg's bytes are checked exactly instead (build()), and the landed
 * transaction's own meta is checked after landing (intent-watcher.ts).
 */
async function assertRelaySpendBounded(
  connection: SolanaBuildReads,
  tx: VersionedTransaction,
  intent: TradeIntent,
  inRaw: bigint,
  /** The lookup tables the message was compiled with, so every account it
   *  touches can be resolved. */
  lookupTables: AddressLookupTableAccount[],
  /** Same-chain swaps: the least the user must receive of the bought token. */
  sameChain: { floorOutRaw: bigint } | null,
  /** Sigma's fee leg, when the message carries one (always its last
   *  instruction), and what the payer's other open orders can still spend. */
  fee: { leg: SolanaFeeLeg; reserveRaw: bigint } | null = null
): Promise<void> {
  const sender = new PublicKey(intent.sender);
  const mint = new PublicKey(intent.sell.token);
  // RPC failures are transient and reported as such (503 upstream), never as
  // an unsafe route.
  const unavailable = (what: string, e: unknown): never => {
    throw new RoutePreflightUnavailableError(
      `${what}: ${e instanceof Error ? e.message : String(e)}`
    );
  };
  let mintAcct: Awaited<ReturnType<Connection["getAccountInfo"]>> = null;
  try {
    mintAcct = await connection.getAccountInfo(mint, "confirmed");
  } catch (e) {
    unavailable("could not read the sell mint", e);
  }
  if (!mintAcct) {
    throw new UnsafeRouteError("Relay route: the sell mint is not on chain");
  }
  const tokenProgram = mintAcct.owner.equals(TOKEN_2022_PROGRAM)
    ? TOKEN_2022_PROGRAM
    : SPL_TOKEN_PROGRAM_ID;
  const [ata] = PublicKey.findProgramAddressSync(
    [sender.toBuffer(), tokenProgram.toBuffer(), mint.toBuffer()],
    ASSOCIATED_TOKEN_PROGRAM
  );

  let ataAcct: Awaited<ReturnType<Connection["getAccountInfo"]>> = null;
  try {
    ataAcct = await connection.getAccountInfo(ata, "confirmed");
  } catch (e) {
    unavailable("could not read the sender's sell-token account", e);
  }
  // No account, or one too short to be a token account, holds nothing: the
  // wallet is short, which is a balance refusal, not an unsafe route.
  // SPL token account layout: mint(32) owner(32) amount(u64 LE) — the same
  // first 165 bytes under Token-2022.
  const pre =
    ataAcct && ataAcct.data.length >= 72 ? ataAcct.data.readBigUInt64LE(64) : 0n;
  if (pre < inRaw) {
    throw new InsufficientSellBalanceError(pre, inRaw);
  }
  if (fee) {
    // The leg must spend from the very account bounded below, in its mint —
    // anything else would move money this function does not watch.
    if (!fee.leg.payerAta.equals(ata) || !fee.leg.mint.equals(mint)) {
      throw new FeeLegUnavailable("unsupported_sell_token");
    }
    // Enough for the order but not the fee — the rest of the user's USD
    // balance is backed on another chain, or their other open orders will
    // spend it first (reserveRaw). Book the fee (today's behaviour) rather
    // than hand over bytes that could fail at landing.
    if (pre < inRaw + fee.leg.feeRaw + fee.reserveRaw) {
      throw new FeeLegUnavailable("payer_short_of_fee");
    }
  }

  // ── EVERYTHING OF THE USER'S THAT THE BYTES TOUCH ──
  // Every WRITABLE account the message names is resolved (through its lookup
  // tables); each one that is a token account OWNED BY THE SENDER is read now
  // and re-read from the simulation. See the docblock for what each may do.
  let keys: PublicKey[];
  try {
    const all = tx.message.getAccountKeys({ addressLookupTableAccounts: lookupTables });
    keys = [];
    for (let i = 0; i < all.length; i++) {
      if (!tx.message.isAccountWritable(i)) continue;
      const k = all.get(i);
      if (!k || k.equals(ata) || k.equals(sender)) continue;
      keys.push(k);
    }
  } catch (e) {
    // The compiled message did not resolve against its own tables — the
    // bytes would not land either. Refuse rather than sign blind.
    throw new UnsafeRouteError(
      `Relay route: could not resolve the accounts it touches (${e instanceof Error ? e.message : String(e)})`
    );
  }

  // ── SAME CHAIN: WHERE THE BOUGHT TOKEN MUST LAND ──
  // The recipient's associated account for the bought mint, under the mint's
  // own token program (Token-2022 for every registry stock). Relay creates it
  // idempotently inside the swap; if it did not exist it starts at zero.
  let destAta: PublicKey | null = null;
  if (sameChain) {
    const buyMint = new PublicKey(intent.buy.token);
    let buyMintAcct: Awaited<ReturnType<Connection["getAccountInfo"]>> = null;
    try {
      buyMintAcct = await connection.getAccountInfo(buyMint, "confirmed");
    } catch (e) {
      return unavailable("could not read the bought mint", e);
    }
    if (!buyMintAcct) {
      throw new UnsafeRouteError("Relay route: the bought mint is not on chain");
    }
    const buyProgram = buyMintAcct.owner.equals(TOKEN_2022_PROGRAM)
      ? TOKEN_2022_PROGRAM
      : SPL_TOKEN_PROGRAM_ID;
    [destAta] = PublicKey.findProgramAddressSync(
      [new PublicKey(intent.recipient).toBuffer(), buyProgram.toBuffer(), buyMint.toBuffer()],
      ASSOCIATED_TOKEN_PROGRAM
    );
    const dest = destAta;
    keys = keys.filter((k) => !k.equals(dest));
  }

  type Watched = { address: PublicKey; pre: bigint; preData: Buffer };
  const watched: Watched[] = [];
  let infos: Awaited<ReturnType<Connection["getMultipleAccountsInfo"]>>;
  let senderInfo: Awaited<ReturnType<Connection["getAccountInfo"]>>;
  let destInfo: Awaited<ReturnType<Connection["getAccountInfo"]>> = null;
  try {
    [infos, senderInfo, destInfo] = await Promise.all([
      keys.length > 0
        ? connection.getMultipleAccountsInfo(keys, "confirmed")
        : Promise.resolve([]),
      connection.getAccountInfo(sender, "confirmed"),
      destAta ? connection.getAccountInfo(destAta, "confirmed") : Promise.resolve(null),
    ]);
  } catch (e) {
    return unavailable("could not read the accounts the route touches", e);
  }
  // ── THE TREASURY ACCOUNT MUST ALREADY BE A LIVE USDC ACCOUNT ──
  // The leg never creates it (that would charge this buyer the rent): a
  // missing, wrong-mint, foreign-owned, uninitialized or frozen account books
  // the fee instead of failing every stock buy at simulation. Read from the
  // batch above, not by a request of its own: the leg's destination is
  // writable, so it is already one of `keys` — and a read only the leg needs
  // must never be the one that turns a buy into a 503.
  if (fee) {
    const at = keys.findIndex((k) => k.equals(fee.leg.treasuryAta));
    const problem = treasuryTokenAccountProblem(at >= 0 ? (infos[at] ?? null) : null, fee.leg);
    if (problem) throw new FeeLegUnavailable(problem);
  }
  const senderLamportsPre = BigInt(senderInfo?.lamports ?? 0);
  infos.forEach((info, i) => {
    // Created inside the transaction (an intermediate wSOL / stock account):
    // it starts empty, so there is nothing of the user's in it to lose.
    if (!info) return;
    const isTokenProgram =
      info.owner.equals(SPL_TOKEN_PROGRAM_ID) || info.owner.equals(TOKEN_2022_PROGRAM);
    if (!isTokenProgram || info.data.length < 165) return;
    if (!new PublicKey(info.data.subarray(32, 64)).equals(sender)) return;
    watched.push({
      address: keys[i],
      pre: info.data.readBigUInt64LE(64),
      preData: Buffer.from(info.data),
    });
  });
  const destPre =
    destInfo && destInfo.data.length >= 72 ? destInfo.data.readBigUInt64LE(64) : 0n;

  // Simulation read-back, in a FIXED order the checks below index into:
  //   [0] the sell (USDC) account · [1] the wallet · [2] the bought token's
  //   account (same-chain only) · then every watched token account.
  const addresses = [
    ata.toBase58(),
    sender.toBase58(),
    ...(destAta ? [destAta.toBase58()] : []),
    ...watched.map((w) => w.address.toBase58()),
  ];
  const watchedOffset = destAta ? 3 : 2;

  let sim: Awaited<ReturnType<Connection["simulateTransaction"]>>;
  try {
    sim = await connection.simulateTransaction(tx, {
      sigVerify: false,
      replaceRecentBlockhash: true,
      commitment: "confirmed",
      accounts: { encoding: "base64", addresses },
    });
  } catch (e) {
    return unavailable("could not simulate the Relay transaction", e);
  }
  if (sim.value.err) {
    // With Sigma's leg in the bytes, ANY failure books the fee instead: the
    // leg can fail inside itself (a compute limit the route sized for its own
    // instructions) or at the transaction level (its extra account can tip
    // the route past the account-lock or loaded-data limits — a bare string
    // error, not an InstructionError). build() re-runs this bound on Relay's
    // exact bytes without the leg, and a failure that is Relay's own is
    // refused THERE, as it always was. Cost: one extra simulation on a route
    // that was going to be refused anyway.
    if (fee) throw new FeeLegUnavailable("leg_failed_simulation");
    throw new UnsafeRouteError(
      `Relay transaction failed simulation: ${JSON.stringify(sim.value.err)}`
    );
  }
  const postBytes = (i: number): Buffer | null => {
    const a = sim.value.accounts?.[i] ?? null;
    if (!a || !Array.isArray(a.data) || !a.data[0]) return null;
    return Buffer.from(a.data[0], "base64");
  };

  // ── THE WALLET'S SOL ──
  // The fee payer cannot cease to exist inside its own transaction; a missing
  // post-state means the simulation did not answer, and an unanswered bound
  // is not one to sign past.
  const postSender = sim.value.accounts?.[1] ?? null;
  if (!postSender) {
    throw new UnsafeRouteError("Relay route: the simulation did not report the wallet's SOL");
  }
  const postLamports = BigInt(postSender.lamports);
  const lamportsSpent =
    senderLamportsPre > postLamports ? senderLamportsPre - postLamports : 0n;
  if (lamportsSpent > MAX_WALLET_LAMPORTS_SPENT) {
    throw new UnsafeRouteError(
      `Relay route would take ${lamportsSpent} lamports from the wallet, more than ` +
        `fees plus new token accounts (${MAX_WALLET_LAMPORTS_SPENT})`
    );
  }

  // ── EVERY OTHER TOKEN ACCOUNT OF THE USER'S ──
  watched.forEach((w, i) => {
    const bytes = postBytes(watchedOffset + i);
    if (!bytes || bytes.length < 72) {
      throw new UnsafeRouteError(
        `Relay route would close token account ${w.address.toBase58()}, which the order never touches`
      );
    }
    const postAmount = bytes.readBigUInt64LE(64);
    if (postAmount < w.pre) {
      throw new UnsafeRouteError(
        `Relay route would reduce token account ${w.address.toBase58()} ` +
          `(${w.pre} -> ${postAmount}), which the order never spends`
      );
    }
    const drift = authorityDrift(w.preData, bytes);
    if (drift) {
      throw new UnsafeRouteError(
        `Relay route would change the ${drift} of token account ${w.address.toBase58()}`
      );
    }
  });

  // ── SAME CHAIN: THE STOCK ACTUALLY ARRIVES ──
  // "Nothing left the wallet that should not" says nothing about whether the
  // bought token arrived: a route could pay someone else's account, or move
  // the new stock straight back out of the user's freshly created one (which
  // did not exist before, so the watched set cannot see it). The user's
  // account must end OWNED by the recipient, with the same authorities it
  // started with, holding at least the order's floor more than before.
  if (sameChain && destAta) {
    const bytes = postBytes(2);
    const destPost = bytes && bytes.length >= 72 ? bytes.readBigUInt64LE(64) : 0n;
    const received = destPost > destPre ? destPost - destPre : 0n;
    if (received < sameChain.floorOutRaw) {
      throw new UnsafeRouteError(
        `Relay swap delivers ${received} of the bought token to the user, below the ` +
          `order's floor of ${sameChain.floorOutRaw}`
      );
    }
    if (!bytes || bytes.length < 165 || !new PublicKey(bytes.subarray(32, 64)).equals(new PublicKey(intent.recipient))) {
      throw new UnsafeRouteError("Relay swap: the bought token's account is not the user's");
    }
    if (destInfo && destInfo.data.length >= 165) {
      const drift = authorityDrift(Buffer.from(destInfo.data), bytes);
      if (drift) {
        throw new UnsafeRouteError(`Relay swap would change the ${drift} of the user's stock account`);
      }
    } else {
      // Freshly created: it must start clean — no delegate, no close authority.
      const clean = Buffer.alloc(165);
      bytes.copy(clean, 0, 0, 72); // mint, owner, amount are the account's own
      clean.fill(0, 72, 108); // delegate: None
      clean.fill(0, 121, 165); // delegated amount 0, close authority: None
      const drift = authorityDrift(clean, bytes);
      if (drift) {
        throw new UnsafeRouteError(`Relay swap opens the user's stock account with a ${drift} set`);
      }
    }
  }

  // ── THE SELL (USDC) ACCOUNT ──
  const after = postBytes(0);
  if (!after || after.length < 72) {
    throw new UnsafeRouteError("Relay route would close the account it spends from");
  }
  const post = after.readBigUInt64LE(64);
  const spent = pre > post ? pre - post : 0n;
  // inRaw is the route; feeRaw is Sigma's leg, counted ONLY when the leg is in
  // these bytes. The leg moves exactly feeRaw, so Relay's own instructions are
  // still held to inRaw.
  const bound = inRaw + (fee ? fee.leg.feeRaw : 0n);
  if (spent > bound) {
    throw new UnsafeRouteError(
      fee
        ? `Relay transaction spends ${spent} of the sell token, more than the ${inRaw} quoted plus the ${fee.leg.feeRaw} fee`
        : `Relay transaction spends ${spent} of the sell token, more than the ${inRaw} quoted`
    );
  }
  if (ataAcct && ataAcct.data.length >= 165) {
    const drift = authorityDrift(Buffer.from(ataAcct.data), after);
    if (drift) {
      throw new UnsafeRouteError(`Relay route would change the ${drift} of the account it spends from`);
    }
  }
}

/**
 * Relay's own chain ids. Solana's is 792703809 — NOT the EVM-style id, and NOT
 * deBridge's 7565164 for the same chain. Every id below was read from
 * GET /chains rather than transcribed.
 */
const RELAY_CHAIN_ID: Record<SigmaChain, number> = {
  solana: 792703809,
  base: 8453,
  bsc: 56,
  robinhood: 4663,
  ethereum: 1,
  // ⚠️⚠️ 999, NOT 1337. Relay serves TWO Hyperliquid chains and the wrong
  // one is a fund-loss trap. Read live from GET /chains on 2026-08-28:
  //     id 999   name "hyperevm"     vmType evm     currency HYPE  18dp
  //     id 1337  name "hyperliquid"  vmType hypevm  currency USDC   8dp
  // 1337 is HyperCore's PERPS venue — different chain, different asset,
  // different decimals. Our SigmaChain slug is deliberately "hyperevm" so
  // nobody reaches for the name Relay attaches to 1337. Nothing downstream
  // would catch the mistake: supports() below tests key PRESENCE, there is
  // no Relay assertChainIds(), and settlement never compares the rail's
  // echoed destination against the intent's buyCaip2.
  hyperevm: 999,
};

type RelayCurrency = {
  amount?: string;
  amountUsd?: string | number;
  currency?: { decimals?: number; symbol?: string };
};
type RelayQuoteResponse = {
  requestId?: string;
  steps?: Array<{
    id?: string;
    kind?: string;
    items?: Array<{ data?: RelayStepData }>;
  }>;
  fees?: Record<string, { amountUsd?: string | number }>;
  details?: {
    currencyIn?: RelayCurrency;
    currencyOut?: RelayCurrency;
    totalImpact?: { usd?: string | number };
    timeEstimate?: number;
  };
  message?: string;
};
type RelayStepData = {
  /** SVM: raw instructions, NOT a serialized transaction. */
  instructions?: Array<{
    programId: string;
    keys: Array<{ pubkey: string; isSigner: boolean; isWritable: boolean }>;
    /** HEX, without a 0x prefix. */
    data: string;
  }>;
  addressLookupTableAddresses?: string[];
  /** EVM: a normal transaction request. */
  to?: string;
  value?: string;
  data?: string;
  chainId?: number;
};

/**
 * Relay's USD figure in micro-USD, or null when the rail did not price it.
 *
 * This used to be `BigInt(Math.round(Number(v ?? 0) * 1_000_000))`, which
 * turned "the rail told us nothing" into "the rail told us zero" — a
 * fabricated valuation, indistinguishable downstream from a measured one.
 * It also threw on a present-but-non-numeric value, since BigInt(NaN) throws.
 *
 * Both now return null, and quote() refuses. That matches deBridge, which
 * already gets this right (debridge.ts:251-255): "Refuse rather than guess:
 * without a value for the destination we cannot tell a fair fill from a
 * catastrophic one." Two rails, the same question, opposite answers — and the
 * one that guessed was the one that won the comparison.
 */
const usdToMicro = (v: string | number | undefined): bigint | null => {
  if (v === undefined || v === null) return null;
  const n = Number(v);
  if (!Number.isFinite(n)) return null;
  return BigInt(Math.round(n * 1_000_000));
};

/**
 * Decode Relay's bare-hex instruction data, refusing anything that is not hex.
 *
 * Separate from useSignAndSubmit's hexToBytes on purpose: that one governs the
 * BuiltRoute.payload contract (0x-prefixed), this one governs Relay's own wire
 * format (no prefix). Conflating them is how a prefix convention drifts.
 */
function relayHexToBytes(hex: unknown): Buffer {
  if (typeof hex !== "string" || hex.length === 0 || hex.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(hex)) {
    throw new UnsafeRouteError(
      `Relay instruction data is not bare hex (got ${
        typeof hex === "string" ? `${hex.length} chars` : typeof hex
      }) — refusing to build an instruction from bytes we cannot decode`
    );
  }
  return Buffer.from(hex, "hex");
}


/* ── UPSTREAM TIMEOUTS ────────────────────────────────────────────
 * Every HTTP fetch this file makes ITSELF is a money path with a user
 * or the intent watcher waiting behind it. Without a signal, a hung
 * TCP connection holds the request until the platform's own limit —
 * an unbounded wait on a third party we do not control.
 *
 * ⚠️ "Every fetch on this rail" would be too strong, and this header
 * used to say it. build() also makes Solana RPC calls through
 * @solana/web3.js — getAddressLookupTable, once per entry in
 * `addressLookupTableAddresses`, and getLatestBlockhash — and those
 * carry no signal, because the bound would have to be threaded
 * through the Connection rather than a fetch call. They are still
 * unbounded. See the note on BUILD_TIMEOUT_MS below.
 *
 * Sizing is from the in-repo precedents, NOT from estLatencyMs:
 * that value is `(timeEstimate ?? 30) * 1000`, the BRIDGE FILL time,
 * which is minutes and has nothing to do with an HTTP round trip.
 * Precedents: settlement's stillLandable 8s, pool discovery 12s,
 * dexscreener 15s. Interactive quote/build are kept tight; the
 * watcher's status polls get the longer budget, since a slow answer
 * there is better than a retry storm.
 *
 * A timeout makes fetch REJECT. That is not a new failure mode —
 * fetch already rejects on DNS failure, connection refused and TLS
 * errors, so every one of these sites could already throw today.
 * It is a new trigger for a path that already exists and is already
 * handled: advance() is wrapped by its caller (intent-watcher.ts:195)
 * precisely so one broken row cannot block the queue, and a thrown
 * quote is now attributed to the right provider and counted by its
 * breaker (see router.ts).
 */
const QUOTE_TIMEOUT_MS = 8_000;
/**
 * ⚠️ NOT WIRED TO ANYTHING. Declared with its siblings, never referenced.
 *
 * The only HTTP fetch inside build() is `this.fetchQuote(intent)`, which
 * already carries QUOTE_TIMEOUT_MS. What build() does that nothing bounds is
 * its @solana/web3.js traffic: `connection.getAddressLookupTable` once per
 * lookup-table address, then `connection.getLatestBlockhash`. Binding those
 * means giving the Connection a custom `fetch`, not adding a signal at a call
 * site, so it is a real change rather than a one-liner and has not been made.
 *
 * Kept, rather than deleted, so the value survives with the reasoning: 12s is
 * the pool-discovery precedent named above. Do not read its presence as proof
 * build() is covered — it is not.
 */
const BUILD_TIMEOUT_MS = 12_000;
const STATUS_TIMEOUT_MS = 15_000;

export class RelayProvider implements RouteProvider {
  readonly id = "RELAY" as const;

  supports(from: SigmaChain, to: SigmaChain): boolean {
    // ── SAME CHAIN IS A SWAP, NOT A BRIDGE — AND ONLY SOLANA IS OPENED ──
    // Relay serves same-chain requests as operation "swap": one transaction
    // step, the user signs it, no solver, no escrow. Verified 2026-11-24
    // against the live API (USDC -> NVDAx on Solana: create-ATA, a Jupiter
    // route, a relayer fee leg and a memo carrying the request id), and its
    // /intents/status answers "success" for such requests with
    // originChainId === destinationChainId. The dispatcher only ever sends one
    // same-chain case here — a registry tokenized stock on Solana
    // (router.ts dispatchFor) — so that is the only one this opens.
    if (from === to) return from === "solana";
    return from in RELAY_CHAIN_ID && to in RELAY_CHAIN_ID;
  }

  private async fetchQuote(intent: TradeIntent): Promise<RelayQuoteResponse | null> {
    // Only the TRANSPORT is caught here, not the body parsing below: a
    // timeout or a dead socket is a MISSING quote, which is what this
    // function's `| null` contract already means and what the router's
    // breaker counts. A malformed body is a different thing and still
    // throws, so it reaches the router labelled with the right provider.
    let res: Response;
    try {
      res = await fetch(`${RELAY_API}/quote`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      cache: "no-store",
      signal: AbortSignal.timeout(QUOTE_TIMEOUT_MS),
      body: JSON.stringify({
        user: intent.sender,
        recipient: intent.recipient,
        originChainId: RELAY_CHAIN_ID[intent.sell.chain],
        destinationChainId: RELAY_CHAIN_ID[intent.buy.chain],
        originCurrency: intent.sell.token,
        destinationCurrency: intent.buy.token,
        amount: intent.sell.amountRaw.toString(),
        // EXACT_INPUT: we are spending a known number of dollars. The output is
        // whatever the route delivers, which is what minReceiveRaw then floors.
        tradeType: "EXACT_INPUT",
        // ── TELL THE RAIL OUR TOLERANCE, OR IT PICKS ITS OWN ──
        // This was omitted, so intent.slippageBps never reached Relay and
        // buyMinRaw was a floor only Sigma computed. types.ts calls that field
        // "Floor enforced ON CHAIN, not merely advertised"; for this provider
        // it was merely advertised.
        //
        // MEASURED against the live API on a Base->BSC USDC quote: with the
        // field omitted Relay returns slippageTolerance.total = "200" (2.00%);
        // sending "100" returns exactly "100" (1.00%). So a trade quoted at 1%
        // was executable by the solver anywhere inside 2%, and every fill in
        // that band is "success" to Relay — settled here as clean revenue with
        // buyFilledRaw null and no PARTIAL row anywhere.
        slippageTolerance: String(intent.slippageBps),
      }),
      });
    } catch {
      return null;
    }
    if (!res.ok) {
      // ── A 4xx IS RELAY ANSWERING, NOT RELAY BEING DOWN ──
      // Measured 2026-11-24: an unsupported token comes back 400 with
      // {"message":"Unsupported currency"}; thin or unroutable sizes answer
      // the same way with their own message. That is a "no route", and it
      // must not feed the breaker (see NoRouteError). 429 and 5xx stay `null`
      // — those ARE the rail failing to answer, which is what the breaker is
      // for.
      if (res.status >= 400 && res.status < 500 && res.status !== 429) {
        let message = `HTTP ${res.status}`;
        try {
          const err = (await res.json()) as { message?: unknown };
          if (typeof err?.message === "string" && err.message) message = err.message;
        } catch {
          /* a body we cannot read is still an answer of "no" */
        }
        throw new NoRouteError(message.slice(0, 200));
      }
      return null;
    }
    const body = (await res.json()) as RelayQuoteResponse;
    if (!body.details?.currencyOut?.amount) return null;
    return body;
  }

  async quote(intent: TradeIntent): Promise<RouteQuote | null> {
    const body = await this.fetchQuote(intent);
    if (!body) return null;

    const inC = body.details!.currencyIn ?? {};
    const outC = body.details!.currencyOut ?? {};
    const outRaw = BigInt(outC.amount ?? "0");
    const inRaw = BigInt(inC.amount ?? intent.sell.amountRaw.toString());
    if (outRaw <= 0n) return null;

    // The rail's OWN decimals for the destination token. Never a client-supplied
    // value: minReceiveRaw is derived from it, so a wrong figure is a
    // power-of-ten error in the on-chain floor — an unprotected swap that looks
    // protected.
    const buyDecimals = outC.currency?.decimals;
    if (typeof buyDecimals !== "number") return null;

    // ── AN UNPRICED LEG IS NOT A ZERO-VALUE LEG ──
    // netMicroUsd is `out - in`, and routeIntent sorts on it descending, so a
    // fabricated zero does not merely lose information — it moves this rail up
    // the ranking. Measured against a realistic competing quote ($100 in,
    // $99.10 out, net -$0.90):
    //   both legs absent      net 0        beats it (0 > -0.90)
    //   input leg absent      net +$99.30  beats it overwhelmingly — the route
    //                                      appears to CREATE value out of thin
    //                                      air, and wins every comparison
    //   output leg absent     net -$100    loses
    // So two of the three partial cases select the rail that knows least.
    // Refusing costs one route on a quote the rail could not price anyway.
    const outUsdMicro = usdToMicro(outC.amountUsd);
    const inUsdMicro = usdToMicro(inC.amountUsd);
    if (outUsdMicro === null || inUsdMicro === null) return null;

    // Relay deducts its fee from the OUTPUT rather than inflating the input, so
    // inRaw equals what was asked for. netMicroUsd is still (value out) minus
    // (value spent) so it stays comparable with deBridge, which does the
    // opposite — see RouteQuote.netMicroUsd.
    const costBps =
      inUsdMicro > 0n
        ? Number(((inUsdMicro - outUsdMicro) * 10_000n) / inUsdMicro)
        : 0;

    const slippageDen = 10_000n;
    const minReceiveRaw =
      (outRaw * (slippageDen - BigInt(intent.slippageBps))) / slippageDen;

    return {
      provider: this.id,
      estimatedOutRaw: outRaw,
      netMicroUsd: outUsdMicro - inUsdMicro, // negative = the route costs value
      feesMicroUsd: inUsdMicro > outUsdMicro ? inUsdMicro - outUsdMicro : 0n,
      requiredInRaw: inRaw,
      buyDecimals,
      outUsdMicro,
      inUsdMicro,
      costBps,
      estLatencyMs: (body.details?.timeEstimate ?? 30) * 1000,
      // Relay quotes are short-lived; the intent layer's own TTL is what the
      // user actually sees, and it re-quotes on build.
      expiresAt: new Date(Date.now() + 60_000),
      payload: { requestId: body.requestId, minReceiveRaw: minReceiveRaw.toString() },
    };
  }

  async build(intent: TradeIntent, quote: RouteQuote, opts?: BuildOptions): Promise<BuiltRoute> {
    // Re-quote rather than reuse the scoring quote's steps. A solver's offer is
    // live, and the bytes the user signs must come from the same response that
    // produced the amounts we lock against — the deBridge path learned this as
    // actualInRaw vs requiredInRaw drift.
    // A "no route" on the re-quote keeps the shape build() has always had for
    // a re-quote that failed (UnsafeRouteError -> ROUTE_REFUSED, nothing
    // locked); NoRouteError is a quote()-time signal for the router only.
    let body: RelayQuoteResponse | null;
    try {
      body = await this.fetchQuote(intent);
    } catch (e) {
      if (e instanceof NoRouteError) {
        throw new UnsafeRouteError(`Relay would not re-quote this route (${e.railMessage})`);
      }
      throw e;
    }
    if (!body) throw new UnsafeRouteError("Relay would not re-quote this route");

    const step = (body.steps ?? []).find((s) => s.kind === "transaction");
    const data = step?.items?.[0]?.data;
    if (!data) throw new UnsafeRouteError("Relay returned no transaction step");

    const outRaw = BigInt(body.details?.currencyOut?.amount ?? "0");
    const inRaw = BigInt(
      body.details?.currencyIn?.amount ?? intent.sell.amountRaw.toString()
    );
    // ── THE RESPONSE MAY NOT SIZE THE ORDER ──
    // inRaw sizes BOTH the spend bound below and the ledger lock
    // (actualInRaw). An EXACT_INPUT order spends exactly what was asked, so a
    // response claiming MORE — say $500 in for a $5 order, with a matching
    // transfer out of the user's USDC — would pass a bound it set itself.
    // It is refused, never believed. (Measured: Relay echoes the requested
    // amount exactly, on both same-chain and cross-chain routes.)
    if (inRaw > intent.sell.amountRaw) {
      throw new UnsafeRouteError(
        `Relay re-quote spends ${inRaw}, more than the ${intent.sell.amountRaw} ordered`
      );
    }
    const slippageDen = 10_000n;
    const minReceiveRaw =
      (outRaw * (slippageDen - BigInt(intent.slippageBps))) / slippageDen;

    const isSolanaSource = CHAINS[intent.sell.chain].chainType === "SOLANA";
    const feeRequest = opts?.feeLeg ?? null;

    if (!isSolanaSource) {
      if (!data.to) throw new UnsafeRouteError("Relay EVM step has no `to`");
      return {
        provider: this.id,
        kind: "evm-tx",
        payload: data.data ?? "0x",
        providerOrderId: body.requestId ?? null,
        minReceiveRaw,
        actualInRaw: inRaw,
        lastValidBlockHeight: null,
        // An EOA sends one call per transaction: no paired leg on this path.
        ...(feeRequest
          ? { feeLeg: bookedFeeLegRecord("provider_cannot_pair", feeRequest.feeRaw) }
          : {}),
      };
    }

    return assembleSolanaRelayBuild({
      intent,
      quote,
      data,
      inRaw,
      minReceiveRaw,
      requestId: body.requestId ?? null,
      connection: new Connection(solanaRpcUrl(), "confirmed"),
      feeLeg: feeRequest,
    });
  }

  /**
   * What landed, and where. Best-effort by design — a read failure must never
   * turn a genuine fill into a failure, so every path degrades to nulls.
   *
   * Reads /requests/v2?id=, which carries the destination transaction. Verified
   * against the live API: a successful request returns outTxs[0].hash, and
   * SOMETIMES outTxs[0].stateChanges with per-address balance diffs — the
   * "sometimes" is why filledRaw stays null rather than being inferred.
   */
  private async fulfilmentDetail(
    orderId: string,
    sameChain = false
  ): Promise<{
    filledRaw: bigint | null;
    destTxId: string | null;
  }> {
    const none = { filledRaw: null, destTxId: null };
    try {
      const res = await fetch(
        `${RELAY_API}/requests/v2?id=${encodeURIComponent(orderId)}`,
        { cache: "no-store", signal: AbortSignal.timeout(STATUS_TIMEOUT_MS) }
      );
      if (!res.ok) return none;
      type StateChange = {
        address?: string;
        change?: {
          kind?: string;
          balanceDiff?: string;
          data?: { tokenAddress?: string };
        };
      };
      const body = (await res.json()) as {
        requests?: Array<{
          recipient?: string;
          data?: {
            outTxs?: Array<{ hash?: string }>;
            inTxs?: Array<{ hash?: string; stateChanges?: StateChange[] }>;
            metadata?: { currencyOut?: { currency?: { address?: string } } };
          };
        }>;
      };
      const req = body.requests?.[0];
      const out = req?.data?.outTxs?.[0];
      if (!sameChain) {
        return {
          filledRaw: null,
          destTxId: typeof out?.hash === "string" ? out.hash : null,
        };
      }

      // ── SAME CHAIN: THE SOURCE TRANSACTION IS THE FILL ──
      // There is no destination transaction (outTxs carries no hash), so the
      // fill lives in the user's own transaction. Relay records its balance
      // diffs as inTxs[0].stateChanges — verified on live same-chain Solana
      // requests, where the recipient's positive diff on the out currency
      // equals metadata.currencyOut.amount exactly. Summed only for (recipient,
      // out currency); anything missing or unparseable stays null rather than
      // being inferred, exactly as the cross-chain branch above does.
      const inTx = req?.data?.inTxs?.[0];
      const destTxId = typeof inTx?.hash === "string" ? inTx.hash : null;
      const recipient = req?.recipient;
      const outMint = req?.data?.metadata?.currencyOut?.currency?.address;
      let filledRaw: bigint | null = null;
      if (recipient && outMint && Array.isArray(inTx?.stateChanges)) {
        let sum = 0n;
        let matched = false;
        for (const sc of inTx.stateChanges) {
          if (sc.address !== recipient) continue;
          if (sc.change?.data?.tokenAddress !== outMint) continue;
          const diff = sc.change?.balanceDiff;
          if (typeof diff !== "string" || !/^-?[0-9]+$/.test(diff)) {
            matched = false;
            sum = 0n;
            break;
          }
          matched = true;
          sum += BigInt(diff);
        }
        if (matched && sum > 0n) filledRaw = sum;
      }
      return { filledRaw, destTxId };
    } catch {
      return none;
    }
  }

  async status(providerOrderId: string, sourceTxId?: string): Promise<IntentStatus> {
    try {
      const res = await fetch(
        `${RELAY_API}/intents/status?requestId=${encodeURIComponent(providerOrderId)}`,
        { cache: "no-store", signal: AbortSignal.timeout(STATUS_TIMEOUT_MS) }
      );
      if (!res.ok) return { state: "BRIDGE_PENDING" };
      const body = (await res.json()) as {
        status?: string;
        details?: unknown;
        originChainId?: number;
        destinationChainId?: number;
        inTxHashes?: string[];
      };
      const s = (body.status ?? "").toLowerCase();

      if (s === "success") {
        // A same-chain swap (a Solana stock buy) reports both chain ids equal
        // and no destination hash — its fill IS the source transaction.
        const sameChain =
          typeof body.originChainId === "number" &&
          body.originChainId === body.destinationChainId;
        const fetched = await this.fulfilmentDetail(providerOrderId, sameChain);
        const detail = sameChain
          ? {
              filledRaw: fetched.filledRaw,
              destTxId:
                fetched.destTxId ??
                (sourceTxId ? sourceTxId : null) ??
                (typeof body.inTxHashes?.[0] === "string" ? body.inTxHashes[0] : null),
            }
          : fetched;
        if (detail.filledRaw === null) {
          // ⚠️ THE SHORTFALL TEST IS INERT WHENEVER THIS FIRES.
          // intent-watcher's only min-out guard is
          // `filled !== null && filled < intent.buyMinRaw`, so a null fill
          // amount books the trade as clean no matter how short it landed.
          // Relay's /requests/v2 does not always carry the destination
          // stateChanges, and guessing a delivered amount from a partial
          // payload would be worse than admitting we do not know it — a wrong
          // figure here either fabricates a PARTIAL or hides a real one.
          //
          // The floor is now enforced by the RAIL instead (slippageTolerance
          // is sent with the quote, see fetchQuote), which is stronger than
          // detecting a shortfall after the fact. This log exists so the
          // remaining detection gap stays visible rather than silent.
          console.warn(
            `[relay] ${providerOrderId} FILLED with no readable delivered ` +
              `amount — the watcher's min-out shortfall test cannot run for it.`
          );
        }
        return {
          state: "FILLED",
          filledRaw: detail.filledRaw,
          destTxId: detail.destTxId,
          raw: body,
        };
      }
      if (s === "refund") return { state: "REFUNDED", raw: body };
      if (s === "failure") return { state: "FAILED", raw: body };
      // "pending", "delayed", "waiting", and "unknown" all mean "not terminal".
      // Treating an unrecognised status as terminal would settle a trade that
      // has not happened, so anything unfamiliar stays pending and is logged.
      if (s && !["pending", "delayed", "waiting", "unknown"].includes(s)) {
        console.warn(`[relay] unrecognised status ${JSON.stringify(body.status)} on ${providerOrderId}`);
      }
      return { state: "BRIDGE_PENDING", raw: body };
    } catch {
      // Could not ask. Not an answer, and specifically not a failure.
      return { state: "BRIDGE_PENDING" };
    }
  }
}

/**
 * The Solana half of RelayProvider.build(): Relay's instructions, compiled
 * into the message the user signs, guarded, and — when asked — carrying
 * Sigma's fee leg. Exported so the CI gate can drive it against a RECORDED
 * Relay response and recorded chain reads (scripts/fixtures/), with no
 * network; production passes a live Connection.
 */
export async function assembleSolanaRelayBuild(args: {
  intent: TradeIntent;
  quote: RouteQuote;
  data: RelayStepData;
  /** Relay's echoed input, already refused if above the order. */
  inRaw: bigint;
  minReceiveRaw: bigint;
  requestId: string | null;
  connection: SolanaBuildReads;
  feeLeg: FeeLegRequest | null;
}): Promise<BuiltRoute> {
  const { intent, quote, data, inRaw, minReceiveRaw, requestId, connection } = args;
  {
    // ── SVM: Relay hands back INSTRUCTIONS, not a transaction ──
    // So the message is compiled here, against a blockhash fetched now. The
    // deBridge path had the mirror-image problem (a placeholder blockhash that
    // had to be replaced); here there is simply none to begin with, which is
    // the more honest shape.
    const instructions = (data.instructions ?? []).map(
      (ix) =>
        new TransactionInstruction({
          programId: new PublicKey(ix.programId),
          keys: ix.keys.map((k) => ({
            pubkey: new PublicKey(k.pubkey),
            isSigner: k.isSigner,
            isWritable: k.isWritable,
          })),
          // Relay encodes instruction data as HEX with no 0x prefix.
          //
          // VALIDATED, not assumed. Buffer.from(x, "hex") decodes the leading
          // valid pairs and silently stops — it never throws. So if Relay ever
          // changed encoding, added a 0x prefix, or returned an odd-length
          // string, this would quietly build an instruction with TRUNCATED OR
          // EMPTY data, compile it into a transaction, and hand it to the user
          // to sign. Truncated instruction data usually just fails on chain,
          // but "usually" is not a property to rely on for bytes someone signs
          // with their own key. The sibling bug — this provider emitting
          // base64 where every decoder expected hex — went unnoticed for
          // exactly this reason.
          data: relayHexToBytes(ix.data),
        })
    );
    if (instructions.length === 0) {
      throw new UnsafeRouteError("Relay returned an empty instruction set");
    }

    const lookupTables: AddressLookupTableAccount[] = [];
    for (const addr of data.addressLookupTableAddresses ?? []) {
      const acc = await connection.getAddressLookupTable(new PublicKey(addr));
      // A missing table means the compiled message would reference accounts it
      // cannot resolve. Refuse rather than emit bytes that fail at broadcast.
      if (!acc.value) {
        throw new UnsafeRouteError(`Relay lookup table ${addr} not found on chain`);
      }
      lookupTables.push(acc.value);
    }

    const { blockhash, lastValidBlockHeight } =
      await connection.getLatestBlockhash("confirmed");
    const payer = new PublicKey(intent.sender);
    const compile = (withLeg: SolanaFeeLeg | null) =>
      new VersionedTransaction(
        new TransactionMessage({
          payerKey: payer,
          recentBlockhash: blockhash,
          instructions: withLeg ? [...instructions, withLeg.instruction] : instructions,
        }).compileToV0Message(lookupTables)
      );

    // The user signs these bytes as their Quick Buy, and the ledger debits
    // `inRaw`. Relay's instructions were never inspected, so a bad or
    // compromised response could move more of the user's funds than the
    // lock covers — or hand control of them away. Simulate and bound
    // everything of the user's the bytes touch before handing them over
    // (assertRelaySpendBounded); a same-chain swap (a Solana stock buy) is
    // also held to the instruction shape Relay is measured to build, and must
    // deliver the stock.
    const sameChain = intent.sell.chain === intent.buy.chain;
    // The floor the user was SHOWN — from the scored quote, never the
    // re-quote a response could shade down.
    const floorOutRaw =
      (quote.estimatedOutRaw * (10_000n - BigInt(intent.slippageBps))) / 10_000n;
    // RELAY'S instructions only. The allowlist judges what Relay built — it
    // admits token transfers because Relay's own fee is one — and Sigma's leg
    // is held to its exact bytes separately, below. Neither loosened nor
    // narrowed by the leg.
    if (sameChain) assertSameChainSwapShape(instructions, intent, floorOutRaw);

    // ── SIGMA'S FEE LEG, WHEN ASKED (feeLeg.ts) ──
    // Appended LAST, so Relay's instruction indexes are untouched and a
    // simulation failure inside the leg is attributable to it. Every reason it
    // cannot ride this order books the fee instead; none refuses the buy.
    let leg: SolanaFeeLeg | null = null;
    let feeLegRecord: FeeLegRecord | null = null;
    if (args.feeLeg) {
      const req = args.feeLeg;
      const usdc = feeLegMint();
      if (intent.sell.token !== usdc.mint.toBase58() || intent.sell.decimals !== usdc.decimals) {
        feeLegRecord = bookedFeeLegRecord("unsupported_sell_token", req.feeRaw);
      } else {
        try {
          leg = buildSolanaFeeLeg({ payer, treasuryOwner: req.treasuryOwner, feeRaw: req.feeRaw });
        } catch (e) {
          if (!(e instanceof FeeLegInputError)) throw e;
          feeLegRecord = bookedFeeLegRecord(e.reason, req.feeRaw);
        }
      }
      // Measured on recorded routes: a $5 NVDAX swap is 658 bytes and 707
      // with the leg; the cap is the packet, checked exactly before compiling
      // (web3's serialize would throw past it, and that surfaced as a
      // misleading "try again" 503).
      if (leg && wireSize(payer, [...instructions, leg.instruction], lookupTables) > PACKET_DATA_SIZE_BYTES) {
        feeLegRecord = bookedFeeLegRecord("tx_too_large", req.feeRaw);
        leg = null;
      }
    }

    let tx = compile(leg);
    try {
      await assertRelaySpendBounded(
        connection,
        tx,
        intent,
        inRaw,
        lookupTables,
        sameChain ? { floorOutRaw } : null,
        leg ? { leg, reserveRaw: args.feeLeg?.reserveRaw ?? 0n } : null
      );
    } catch (e) {
      if (!(e instanceof FeeLegUnavailable) || !leg) throw e;
      // The leg cannot ride THIS order: the exact bytes Relay built, with no
      // leg, guarded exactly as they always were. The fee is booked.
      feeLegRecord = bookedFeeLegRecord(e.reason, leg.feeRaw);
      leg = null;
      tx = compile(null);
      await assertRelaySpendBounded(
        connection,
        tx,
        intent,
        inRaw,
        lookupTables,
        sameChain ? { floorOutRaw } : null
      );
    }

    if (leg) {
      // ── THE SIGNED BYTES CARRY EXACTLY THE LEG, LAST ──
      // Read back from the COMPILED message (what the user signs and what
      // every hash binding covers), not from the instruction we handed in.
      const compiled = TransactionMessage.decompile(tx.message, {
        addressLookupTableAccounts: lookupTables,
      }).instructions;
      const last = compiled[compiled.length - 1];
      const problem =
        compiled.length !== instructions.length + 1
          ? `the compiled message has ${compiled.length} instructions, not ${instructions.length + 1}`
          : solanaFeeLegProblem(last, leg);
      if (problem) {
        throw new UnsafeRouteError(`fee leg did not compile as built: ${problem}`);
      }
      feeLegRecord = embeddedFeeLegRecord(leg);
    }

    return {
      provider: "RELAY",
      kind: "solana-tx",
      // 0x-HEX, NOT base64.
      //
      // Every consumer of this field parses hex: the quote route
      // (quote/route.ts strips an optional 0x then Buffer.from(_, "hex")),
      // the client (useSignAndSubmit's hexToBytes), and the submit route
      // (same helper). deBridge already emits `0x${hex}` (debridge.ts:377).
      // This provider was the lone outlier emitting base64, and nothing
      // caught it because BOTH decoders fail silently rather than throwing:
      // Buffer.from(<base64>, "hex") truncates at the first non-hex character,
      // and hexToBytes' parseInt returns NaN which a Uint8Array stores as 0.
      // So a Relay-built Solana transaction became a short or zero-filled
      // buffer and died at deserialize with no hint of the real cause.
      //
      // types.ts used to document base64 for this field; the docstring was
      // wrong about its own pipeline and has been corrected rather than
      // preserved. Do not "restore" base64 here without changing all three
      // decoders in the same commit.
      payload: `0x${Buffer.from(tx.serialize()).toString("hex")}`,
      providerOrderId: requestId,
      minReceiveRaw,
      // The route's spend only — the leg is reserved on top of it by the lock
      // (see BuiltRoute.actualInRaw).
      actualInRaw: inRaw,
      lastValidBlockHeight: BigInt(lastValidBlockHeight),
      ...(args.feeLeg ? { feeLeg: feeLegRecord } : {}),
    };
  }
}

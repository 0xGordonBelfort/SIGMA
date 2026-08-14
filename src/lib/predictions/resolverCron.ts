// resolverCron — the scheduled janitor AND crank for parimutuel prediction
// markets.
//
// Until this existed, a market only ever settled if its creator personally came
// back to the page with the same wallet they created it with. Nothing swept up
// markets whose host never returned, and nothing repaired a market whose
// client-side DB mirror failed after the on-chain tx had already landed (which
// stranded it: the resolve control hides because the chain says Resolved, while
// the claim button never renders because the DB says otherwise).
//
// The program has since replaced creator-only resolution with an optimistic
// oracle, and THIS is what makes it automatic:
//
//   Open --propose(outcome)--> Proposed --4h window--> finalize() --> Resolved
//                                   \--dispute()--> Disputed --adjudicate()-->
//
// What this CAN do, and what it deliberately cannot:
//
//   • SYNC     — re-read the Market PDA for every un-terminal escrow market and
//                mirror whatever the chain says (Proposed/Disputed/Resolved/
//                Voided) that the client failed to persist. The stranded-market
//                fix, now covering the oracle's two new states as well.
//   • CLOSE    — flip OPEN → CLOSED in Postgres once closesAt passes, so expired
//                markets stop presenting as live. CLOSED is an off-chain-only
//                interim state ("no new bets, awaiting resolution"); it never
//                contradicts the chain.
//   • PROPOSE  — assert an outcome for an optimistic (HOST/COMMUNITY) market
//                past its resolve time, posting the cron's own bond. ONLY when a
//                registered outcome source hands it one — see the PROPOSE POLICY
//                block below, which is the most important thing in this file.
//   • FINALIZE — settle a proposal nobody challenged once the 4h window closes.
//                Permissionless, reads no outcome, cannot pick a winner: pure
//                upside, so it always runs.
//   • VOID     — call `void_expired` on markets abandoned past the on-chain
//                grace (still Open 72h after resolve, or Disputed and never
//                adjudicated) so bettors can pull refunds. Permissionless
//                on-chain, so the cron keypair needs no authority — only
//                lamports for fees.
//   • PYTH     — settle PRICE_PYTH markets past their resolve time by POSTING a
//                fresh Hermes price update through the Pyth receiver program
//                and consuming it with `resolve` in the same crank, inside the
//                program's 90s freshness guard. The cron delivers the price;
//                the PROGRAM reads it and picks the winner. Counted as
//                `pythResolved`; anything it could not settle this tick stays
//                in `awaitingPyth` with the reason recorded in `failures`.
//                See src/lib/predictions/pythResolver.ts.
//
//   • It CANNOT adjudicate a dispute. That takes the Config authority (a
//     multisig), by design — a disputed market is exactly the case where no
//     unattended key should decide who gets paid. Disputes are counted as
//     `awaitingAdjudication`; if the authority never rules, the VOID path
//     refunds everyone after the grace window.
//   • It CANNOT settle a PRICE_PYTH market whose feed is down, stale or
//     low-confidence, and it never substitutes another price source or guesses
//     a side when that happens. Those markets keep waiting; if the feed never
//     recovers, the VOID path refunds everyone at 72h. That degradation is the
//     designed one — see the no-fallback rule in pythResolver.ts.

import { Keypair, PublicKey, Transaction } from "@solana/web3.js";
import type { Connection, TransactionInstruction } from "@solana/web3.js";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";

import { prisma } from "@/lib/prisma";
import { getConnection } from "@/lib/solanaConfig";
import {
  CHALLENGE_WINDOW_SECS,
  Currency,
  decodeMarket,
  ESCROW_USDC_MINT,
  fetchConfig,
  isEscrowConfigured,
  ixFinalize,
  ixPropose,
  ixResolve,
  ixVoidExpired,
  MarketStatus,
  PROPOSAL_BOND_LAMPORTS,
  Resolution,
  WinningSide,
  type ConfigAccount,
  type CurrencyStr,
  type MarketAccount,
  type SideStr,
} from "@/lib/escrow/programs";
import {
  createPythCrank,
  pythCrankAvailable,
  type PythCrank,
} from "@/lib/predictions/pythResolver";

/** MUST stay in sync with ABANDON_GRACE_SECS in
 *  programs/prediction-escrow/src/constants.rs. Sending `void_expired` before
 *  the on-chain deadline just fails with NotAbandoned, so drift is safe but
 *  wasteful. */
const ABANDON_GRACE_SECS = 259_200; // 72h

/** MUST stay in sync with ADJUDICATION_GRACE_SECS in constants.rs. How long the
 *  Config authority gets to rule on a dispute before ANYONE may void the market
 *  and return both bonds. The on-chain deadline is measured from the end of the
 *  challenge window, not from the dispute. */
const ADJUDICATION_GRACE_SECS = 259_200; // 72h

// CHALLENGE_WINDOW_SECS is imported from programs.ts rather than redefined —
// one mirror of the Rust constant per layer is already one too many.

/** Bound the work per invocation so one tick can never run long enough to be
 *  killed mid-flight and leave a partial sweep. */
const MAX_MARKETS_PER_RUN = 50;

/** Separate, much tighter bound on SIGNED transactions per run. Each one costs
 *  a blockhash fetch, a send and a confirm, so a backlog of 50 voidable markets
 *  would otherwise blow past the function timeout and get killed mid-sweep.
 *  Anything left over is picked up on the next tick. */
const MAX_CHAIN_TX_PER_RUN = 12;

/** What ONE Pyth resolution costs against the budget above.
 *
 *  Every other path here is a single small instruction. A Pyth resolution is
 *  not: posting a fully-verified update means creating an encoded-VAA account,
 *  writing the VAA into it, verifying the guardian signatures, posting the
 *  price, running `resolve`, then closing both ephemeral accounts — which the
 *  receiver's builder packs into two transactions in practice. Charging 3
 *  keeps a backlog of price markets from eating a whole tick's budget on the
 *  strength of a per-market count that was never measuring the same thing. */
const PYTH_RESOLVE_TX_COST = 3;

/** Lamports the cron keeps on hand beyond the bond, for fees. */
const PROPOSE_FEE_HEADROOM_LAMPORTS = 10_000_000; // 0.01 SOL

/* ── PROPOSE POLICY ──────────────────────────────────────────────────────────
 *
 * The cron proposes an outcome if and ONLY IF a registered outcome source
 * returns one for that specific market. There is no fallback, no default side,
 * no "whichever pool is bigger" tiebreak, and no inference from the question
 * text. No source registered, or the source returns null → the market is
 * counted as `needsOutcome` and left alone; if it stays that way the abandon
 * path voids it after 72h and every bettor is refunded in full.
 *
 * Why the strictness. A proposal is a financial assertion backed by a bond, and
 * an UNCHALLENGED proposal finalizes into real payouts — a wrong one hands the
 * entire pot to the losing side and burns the cron's bond on the way. A
 * heuristic that is right 90% of the time is therefore a mechanism for stealing
 * pots 10% of the time. Refunding everyone is always the better failure, and it
 * is what happens automatically when this code does nothing.
 *
 * Note what `OutcomeQuery` does NOT carry: the pools. That is deliberate. Pool
 * sizes are the one signal that must never reach an outcome decision — "the
 * money says YES" is a description of who stands to profit, not evidence about
 * the world, and a source that saw it could be gamed by whoever bets last.
 *
 * A source is only trustworthy if the people who would dispute it can check it:
 * a host/operator attestation recorded against the market, a settled sports or
 * price feed the question names, a governance vote that already concluded. It
 * MUST be able to answer "I don't know" — that is what the null return is for.
 * There is deliberately no default source; register one with
 * `setPredictionOutcomeSource` from wherever that ground truth actually lives.
 * ────────────────────────────────────────────────────────────────────────── */

/** What a source is told about a market it is asked to settle. Chain-derived
 *  identity (`escrowAddress`) plus the human question — never the pools. */
export interface OutcomeQuery {
  /** PredictionMarket.id in Postgres. */
  marketId: string;
  /** The Market PDA — the on-chain identity, for sources that watch events. */
  escrowAddress: string;
  question: string;
  /** PredictionResolutionKind on the row (HOST / COMMUNITY / LIVE_SOCIAL). */
  resolutionKind: string | null;
  /** When the market said it would be decidable. */
  resolvesAt: Date;
}

/** A source's answer. `source` is recorded in failure/telemetry strings so an
 *  incorrect proposal can be traced back to whatever asserted it. */
export interface OutcomeSignal {
  side: SideStr;
  source: string;
}

export type OutcomeSource = (q: OutcomeQuery) => Promise<OutcomeSignal | null>;

let outcomeSource: OutcomeSource | null = null;

/** Register (or clear, with null) the ground truth the cron is allowed to
 *  assert. Read the PROPOSE POLICY above before wiring anything in here. */
export function setPredictionOutcomeSource(src: OutcomeSource | null): void {
  outcomeSource = src;
}

export function predictionOutcomeSourceConfigured(): boolean {
  return outcomeSource !== null;
}

export interface ResolverSummary {
  scanned: number;
  /** DB rows flipped OPEN → CLOSED past closesAt. */
  closed: number;
  /** DB rows repaired from on-chain state — terminal or optimistic-oracle. */
  synced: number;
  /** Abandoned markets voided on-chain by this run. */
  voided: number;
  /** Outcomes asserted on-chain by this run (bond posted). */
  proposed: number;
  /** Unchallenged proposals settled on-chain by this run. */
  finalized: number;
  /** PRICE_PYTH markets settled on-chain by this run — the outcome was read by
   *  the program from a price update this cron posted, never asserted here. */
  pythResolved: number;
  /** Past resolvesAt with NO trustworthy outcome available — NOT guessed. */
  needsOutcome: number;
  /** Proposed on-chain, challenge window still running. */
  awaitingChallenge: number;
  /** Disputed, still inside the authority's adjudication grace. */
  awaitingAdjudication: number;
  /** PRICE_PYTH markets past resolve that this tick could NOT settle — no tx
   *  budget left, or the feed was unreachable/stale/low-confidence. They are
   *  simply retried next tick; a `failures` entry carries the reason whenever
   *  it was the feed rather than the budget. */
  awaitingPyth: number;
  /** Markets we could not process; each entry is safe to log. */
  failures: { escrowAddress: string; reason: string }[];
  /** Set when the cron keypair is missing — every on-chain write is skipped,
   *  the Postgres-only work still runs. */
  chainWritesSkippedReason?: string;
  /** Set when PROPOSE specifically could not run (no outcome source, or the
   *  keypair cannot cover the bond). Finalize/void are unaffected. */
  proposeSkippedReason?: string;
}

/** The cron's fee-payer. Signs `void_expired`, `finalize` and `propose`. The
 *  first two move no funds it chooses and carry no authority on-chain; `propose`
 *  risks only its own PROPOSAL_BOND_LAMPORTS bond. It can never touch a pot, so
 *  a leak costs fees plus at most the bonds. Kept separate from the diamonds
 *  dispenser key for exactly that reason. */
let cachedSigner: Keypair | null | undefined;
export function getResolverKeypair(): Keypair | null {
  if (cachedSigner !== undefined) return cachedSigner;
  const raw = process.env.PREDICTION_RESOLVER_SECRET_KEY;
  if (!raw) {
    cachedSigner = null;
    return null;
  }
  try {
    cachedSigner = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(raw) as number[]));
  } catch {
    cachedSigner = null;
  }
  return cachedSigner;
}

/** Whether this deployment can actually settle PRICE_PYTH markets.
 *
 *  The crank itself needs nothing configured — the Pyth receiver program id is
 *  a fixed constant on devnet and mainnet, and Hermes is public HTTP. What it
 *  needs is the escrow program to exist on this cluster and a keypair willing
 *  to pay for the post/resolve transactions, so those are what this reports. */
export function pythAutoResolveConfigured(): boolean {
  return isEscrowConfigured() && pythCrankAvailable() && !!getResolverKeypair();
}

export async function runPredictionResolver(): Promise<ResolverSummary> {
  const summary: ResolverSummary = {
    scanned: 0,
    closed: 0,
    synced: 0,
    voided: 0,
    proposed: 0,
    finalized: 0,
    pythResolved: 0,
    needsOutcome: 0,
    awaitingChallenge: 0,
    awaitingAdjudication: 0,
    awaitingPyth: 0,
    failures: [],
  };
  const now = new Date();

  // ── 1. OPEN → CLOSED once betting has ended ────────────────────────────
  // Pure Postgres, runs even when escrow is not configured, and applies to
  // paper (AMM) markets too — they were the ones sitting in the feed forever.
  const closed = await prisma.predictionMarket.updateMany({
    where: { status: "OPEN", closesAt: { lt: now } },
    data: { status: "CLOSED" },
  });
  summary.closed = closed.count;

  if (!isEscrowConfigured()) return summary;

  // ── 2. On-chain sweep ──────────────────────────────────────────────────
  // Anything un-terminal on an escrow market is a candidate: the chain has
  // moved on and our mirror missed it, or the lifecycle needs a crank.
  // PROPOSED/DISPUTED are in the filter because those rows are mid-oracle —
  // dropping them would strand exactly the markets that need finalizing.
  const candidates = await prisma.predictionMarket.findMany({
    where: {
      engine: "PARIMUTUEL",
      escrowAddress: { not: null },
      status: { in: ["OPEN", "CLOSED", "PROPOSED", "DISPUTED"] },
    },
    select: {
      id: true,
      escrowAddress: true,
      question: true,
      resolutionKind: true,
      resolvesAt: true,
      platformFeeBps: true,
      creatorFeeBps: true,
      // Mirror-state columns, read so a run that changes nothing writes nothing.
      status: true,
      proposerAddress: true,
      disputerAddress: true,
    },
    orderBy: { resolvesAt: "asc" },
    take: MAX_MARKETS_PER_RUN,
  });
  summary.scanned = candidates.length;
  if (candidates.length === 0) return summary;

  const connection = getConnection();
  const signer = getResolverKeypair();
  if (!signer) {
    summary.chainWritesSkippedReason =
      "PREDICTION_RESOLVER_SECRET_KEY is not set — nothing can be proposed, finalized or voided on-chain.";
  }
  if (!outcomeSource) {
    summary.proposeSkippedReason =
      "No outcome source registered (setPredictionOutcomeSource) — the cron will never guess an outcome.";
  }

  // Config carries the platform wallet every fee-taking path needs. One read
  // per run, and only once something actually needs it.
  let configCache: ConfigAccount | null | undefined;
  const loadConfig = async (): Promise<ConfigAccount | null> => {
    if (configCache === undefined) configCache = await fetchConfig(connection);
    return configCache;
  };

  // Bond affordability, checked once and then decremented locally per proposal
  // so a run cannot walk the keypair below the bond mid-sweep.
  let bondBudgetLamports: number | undefined;
  const canAffordBond = async (): Promise<boolean> => {
    if (!signer) return false;
    if (bondBudgetLamports === undefined) {
      bondBudgetLamports = await connection.getBalance(signer.publicKey, "confirmed");
    }
    return (
      bondBudgetLamports >= PROPOSAL_BOND_LAMPORTS + PROPOSE_FEE_HEADROOM_LAMPORTS
    );
  };

  let txBudget = MAX_CHAIN_TX_PER_RUN;
  const canWrite = (): boolean => !!signer && txBudget > 0;

  // Built lazily and shared across the sweep: the crank instance is what
  // remembers which price feeds have already failed this run, so ten markets on
  // one dead feed cost one Hermes call rather than ten.
  let pythCrank: PythCrank | null = null;

  for (const row of candidates) {
    const escrowAddress = row.escrowAddress!;
    try {
      const pda = new PublicKey(escrowAddress);
      const m = await readMarket(connection, pda);
      if (!m) {
        summary.failures.push({ escrowAddress, reason: "MARKET_DECODE_FAILED" });
        continue;
      }
      const nowSecs = Math.floor(Date.now() / 1000);

      // 2a. Chain already terminal → repair the mirror. This is the stranded
      //     -market fix; every financial value is taken from chain, never
      //     recomputed from request input.
      if (
        m.status === MarketStatus.RESOLVED ||
        m.status === MarketStatus.VOIDED
      ) {
        await mirrorTerminalState(row.id, m, row);
        summary.synced += 1;
        continue;
      }

      // 2b. Proposed → mirror the live proposal, then finalize once the window
      //     closes. Finalize asserts nothing and picks no winner (the outcome
      //     is already on-chain), so it is always safe to automate.
      if (m.status === MarketStatus.PROPOSED) {
        if (await mirrorOptimisticState(row, m)) summary.synced += 1;
        if (nowSecs < challengeEndsAt(m)) {
          summary.awaitingChallenge += 1;
          continue;
        }
        if (!canWrite()) continue;
        const config = await loadConfig();
        if (!config) {
          summary.failures.push({ escrowAddress, reason: "NO_CONFIG" });
          continue;
        }
        const currency = currencyOf(m);
        txBudget -= 1;
        const sig = await sendCronTx(
          connection,
          signer!,
          ixFinalize({
            signer: signer!.publicKey,
            market: pda,
            currency,
            // Must equal the on-chain proposer or the program rejects it — so
            // it comes off the decoded account, never off our mirror.
            proposer: m.proposer,
            ...feeRecipients(currency, config, m),
          })
        );
        // Re-read rather than assuming: finalize RESOLVES normally but VOIDS a
        // one-sided market, and only the chain knows which happened. Anything
        // else (a dispute that raced us in) is NOT terminal — mirroring it as
        // resolved would publish a winner the chain never declared.
        const after = await readMarket(connection, pda);
        if (
          after &&
          (after.status === MarketStatus.RESOLVED ||
            after.status === MarketStatus.VOIDED)
        ) {
          await mirrorTerminalState(row.id, after, row, sig);
          summary.finalized += 1;
        } else {
          summary.failures.push({ escrowAddress, reason: "FINALIZE_NOT_REFLECTED" });
        }
        continue;
      }

      // 2c. Disputed → mirror it; the authority owns the outcome from here. If
      //     they never rule, void once the grace lapses so the pot stops being
      //     held hostage by an unresponsive multisig.
      if (m.status === MarketStatus.DISPUTED) {
        if (await mirrorOptimisticState(row, m)) summary.synced += 1;
        const deadline = challengeEndsAt(m) + ADJUDICATION_GRACE_SECS;
        if (nowSecs < deadline) {
          summary.awaitingAdjudication += 1;
          continue;
        }
        if (!canWrite()) continue;
        txBudget -= 1;
        const sig = await sendCronTx(
          connection,
          signer!,
          // Both bond holders MUST be passed on the Disputed path — the program
          // returns their bonds and checks the keys against the account.
          ixVoidExpired({
            signer: signer!.publicKey,
            market: pda,
            proposer: m.proposer,
            disputer: m.disputer,
          })
        );
        const after = await readMarket(connection, pda);
        if (after && after.status === MarketStatus.VOIDED) {
          await mirrorTerminalState(row.id, after, row, sig);
          summary.voided += 1;
        } else {
          summary.failures.push({ escrowAddress, reason: "VOID_NOT_REFLECTED" });
        }
        continue;
      }

      // 2d. Still Open on-chain. `resolves_at` is read from the account, not
      //     from the mirror row — the deadline that matters is the one the
      //     program enforces.
      const resolvesAtSecs = Number(m.resolvesAt);
      if (nowSecs < resolvesAtSecs) continue; // not due yet

      // Abandoned: nobody ever proposed. Void for full refunds.
      if (nowSecs >= resolvesAtSecs + ABANDON_GRACE_SECS) {
        if (!canWrite()) continue;
        txBudget -= 1;
        const sig = await sendCronTx(
          connection,
          signer!,
          ixVoidExpired({ signer: signer!.publicKey, market: pda })
        );
        // Re-read rather than assuming: the tx may have raced another resolver.
        const after = await readMarket(connection, pda);
        if (after && after.status === MarketStatus.VOIDED) {
          await mirrorTerminalState(row.id, after, row, sig);
          summary.voided += 1;
        } else {
          summary.failures.push({ escrowAddress, reason: "VOID_NOT_REFLECTED" });
        }
        continue;
      }

      // Inside the grace window. PRICE_PYTH markets are still not ours to
      // ASSERT — but they are ours to CRANK. `resolve` is permissionless for
      // them precisely because the program reads the price itself and applies
      // the market's own comparator/threshold; all this branch does is put a
      // fresh, guardian-verified Pyth update on-chain in the same transaction
      // so that read can succeed. No outcome is computed here, and none is
      // passed to the chain — `ixResolve` carries no side.
      if (m.resolution === Resolution.PRICE_PYTH) {
        // Charged as PYTH_RESOLVE_TX_COST because posting a fully-verified
        // update is a multi-transaction sequence, not one instruction. Out of
        // budget is not a failure: the market waits for the next tick.
        if (!canWrite() || txBudget < PYTH_RESOLVE_TX_COST) {
          summary.awaitingPyth += 1;
          continue;
        }
        const config = await loadConfig();
        if (!config) {
          summary.awaitingPyth += 1;
          summary.failures.push({ escrowAddress, reason: "NO_CONFIG" });
          continue;
        }
        const currency = currencyOf(m);
        pythCrank ??= createPythCrank(connection, signer!);
        // Debited before the attempt, not after: a failed send costs the
        // cluster round-trips whether or not it lands.
        txBudget -= PYTH_RESOLVE_TX_COST;
        const attempt = await pythCrank.resolve({
          // Straight off the decoded account — the feed the PROGRAM will check
          // is the one stored on-chain, never our DB mirror's copy of it.
          feedId: m.feedId,
          buildConsumerIx: (priceUpdate) =>
            ixResolve({
              signer: signer!.publicKey,
              market: pda,
              currency,
              priceUpdate,
              ...feeRecipients(currency, config, m),
            }),
        });
        if (!attempt.ok) {
          // Nothing was written. No other price source is consulted, no side is
          // inferred, and the market is NOT voided — it just waits, and the
          // abandon path refunds everyone at 72h if the feed never recovers.
          summary.awaitingPyth += 1;
          summary.failures.push({ escrowAddress, reason: attempt.reason });
          continue;
        }
        // Re-read rather than assuming: `resolve` RESOLVES normally but VOIDS a
        // one-sided market (no losers to pay the winners), and only the chain
        // knows which of the two happened.
        const after = await readMarket(connection, pda);
        if (
          after &&
          (after.status === MarketStatus.RESOLVED ||
            after.status === MarketStatus.VOIDED)
        ) {
          await mirrorTerminalState(row.id, after, row, attempt.signature);
          summary.pythResolved += 1;
        } else {
          summary.awaitingPyth += 1;
          summary.failures.push({
            escrowAddress,
            reason: "PYTH_RESOLVE_NOT_REFLECTED",
          });
        }
        continue;
      }

      // Optimistic (HOST/COMMUNITY): propose, but ONLY with a real signal.
      // See PROPOSE POLICY at the top of this file.
      //
      // Counted BEFORE the keypair checks so `needsOutcome` stays an honest
      // measure of "markets with no ground truth" even in an environment that
      // could not have written anyway.
      if (!outcomeSource) {
        summary.needsOutcome += 1; // proposeSkippedReason already says why
        continue;
      }
      if (!canWrite()) continue;
      if (!(await canAffordBond())) {
        summary.proposeSkippedReason ??=
          "Resolver keypair cannot cover PROPOSAL_BOND_LAMPORTS — top it up or proposals stall.";
        continue;
      }
      let signal: OutcomeSignal | null;
      try {
        signal = await outcomeSource({
          marketId: row.id,
          escrowAddress,
          question: row.question,
          resolutionKind: row.resolutionKind,
          resolvesAt: row.resolvesAt,
        });
      } catch (err) {
        summary.failures.push({
          escrowAddress,
          reason: `OUTCOME_SOURCE_FAILED: ${
            err instanceof Error ? err.message : "unknown"
          }`,
        });
        continue;
      }
      // "I don't know" is a valid, expected answer — never a reason to invent
      // one. The market simply waits; the abandon path refunds it at 72h.
      if (!signal) {
        summary.needsOutcome += 1;
        continue;
      }
      if (signal.side !== "YES" && signal.side !== "NO") {
        summary.failures.push({
          escrowAddress,
          reason: `BAD_OUTCOME_SIGNAL from ${signal.source}`,
        });
        continue;
      }

      txBudget -= 1;
      bondBudgetLamports = (bondBudgetLamports ?? 0) - PROPOSAL_BOND_LAMPORTS;
      await sendCronTx(
        connection,
        signer!,
        ixPropose({
          proposer: signer!.publicKey,
          market: pda,
          outcome: signal.side,
        })
      );
      const after = await readMarket(connection, pda);
      if (after && after.status === MarketStatus.PROPOSED) {
        await mirrorOptimisticState(row, after);
        summary.proposed += 1;
      } else {
        summary.failures.push({ escrowAddress, reason: "PROPOSE_NOT_REFLECTED" });
      }
    } catch (err) {
      summary.failures.push({
        escrowAddress,
        reason: err instanceof Error ? err.message : "unknown",
      });
    }
  }

  return summary;
}

/* ── chain helpers ──────────────────────────────────────────────────────── */

async function readMarket(
  connection: Connection,
  pda: PublicKey
): Promise<MarketAccount | null> {
  const acc = await connection.getAccountInfo(pda, "confirmed");
  return acc ? decodeMarket(acc.data) : null;
}

/** The challenge deadline, derived from the account's own `proposed_at` so it
 *  always matches what the program will enforce. */
function challengeEndsAt(m: MarketAccount): number {
  return Number(m.proposedAt) + CHALLENGE_WINDOW_SECS;
}

function currencyOf(m: MarketAccount): CurrencyStr {
  return m.currency === Currency.USDC ? "USDC" : "SOL";
}

/** Fee recipients for `finalize`. Same shape as the client hook's helper (it
 *  lives in a "use client" module, so it cannot be imported here): both keys
 *  come from CHAIN — Config's platform wallet and the Market's creator — since
 *  the program fences them with `require_keys_eq!`. */
function feeRecipients(
  currency: CurrencyStr,
  config: ConfigAccount,
  market: MarketAccount
): {
  platformWallet?: PublicKey;
  creator?: PublicKey;
  platformToken?: PublicKey;
  creatorToken?: PublicKey;
} {
  if (currency === "USDC") {
    return {
      platformToken: getAssociatedTokenAddressSync(
        ESCROW_USDC_MINT,
        config.platformWallet
      ),
      creatorToken: getAssociatedTokenAddressSync(
        ESCROW_USDC_MINT,
        market.creator
      ),
    };
  }
  return { platformWallet: config.platformWallet, creator: market.creator };
}

/** Sign + send + confirm one cron instruction. */
async function sendCronTx(
  connection: Connection,
  signer: Keypair,
  ix: TransactionInstruction
): Promise<string> {
  const tx = new Transaction().add(ix);
  const { blockhash, lastValidBlockHeight } =
    await connection.getLatestBlockhash("confirmed");
  tx.recentBlockhash = blockhash;
  tx.feePayer = signer.publicKey;
  tx.sign(signer);
  const sig = await connection.sendRawTransaction(tx.serialize(), {
    skipPreflight: false,
    maxRetries: 3,
  });
  await connection.confirmTransaction(
    { signature: sig, blockhash, lastValidBlockHeight },
    "confirmed"
  );
  return sig;
}

/* ── mirror writers ─────────────────────────────────────────────────────── */

/** The candidate shape the mirrors need. Declared once so the loop, the
 *  terminal mirror and the optimistic mirror cannot drift apart. */
interface CandidateRow {
  id: string;
  status: string;
  platformFeeBps: number;
  creatorFeeBps: number;
  proposerAddress: string | null;
  disputerAddress: string | null;
}

function sideFromWinning(v: number): "YES" | "NO" | null {
  if (v === WinningSide.YES) return "YES";
  if (v === WinningSide.NO) return "NO";
  return null;
}

/** Mirror a live proposal / dispute. Returns false (writing nothing) when the
 *  row already says exactly this — the sweep re-reads every market every tick,
 *  and re-writing an unchanged row would churn `updatedAt` on every one of
 *  them, which is what feeds sort on. */
async function mirrorOptimisticState(
  row: CandidateRow,
  m: MarketAccount
): Promise<boolean> {
  const disputed = m.status === MarketStatus.DISPUTED;
  const status = disputed ? "DISPUTED" : "PROPOSED";
  const proposerAddress = m.proposer.toBase58();
  const disputerAddress = disputed ? m.disputer.toBase58() : null;
  if (
    row.status === status &&
    row.proposerAddress === proposerAddress &&
    row.disputerAddress === disputerAddress
  ) {
    return false;
  }
  const proposedAt = new Date(Number(m.proposedAt) * 1000);
  await prisma.predictionMarket.update({
    where: { id: row.id },
    data: {
      status,
      proposedSide: sideFromWinning(m.proposedSide) ?? undefined,
      proposerAddress,
      proposedAt,
      // Derived from the account's own proposed_at + the mirrored window
      // constant, so the countdown the UI renders is the one the program will
      // actually enforce at finalize.
      challengeEndsAt: new Date(challengeEndsAt(m) * 1000),
      ...(disputed ? { disputerAddress } : {}),
      // Pools are frozen by now (betting closed), but they are the chain's
      // numbers and this may be the first mirror that ever ran for this row.
      poolYesRaw: m.poolYes,
      poolNoRaw: m.poolNo,
      // No tx hash is stored here on purpose: `resolveTxHash` means the tx that
      // SETTLED the market, and a proposal is not a settlement. Finalize (or
      // the void path) stamps it via mirrorTerminalState.
    },
  });
  return true;
}

/** Apportion the chain's combined `fee_total` across the platform/creator
 *  columns using the market's snapshot bps ratio. The creator side takes the
 *  rounding remainder so the two columns always re-sum to the authoritative
 *  total rather than silently losing a base unit. */
function splitFee(
  feeTotal: bigint,
  bps: { platformFeeBps: number; creatorFeeBps: number }
): { platform: bigint; creator: bigint } {
  const total = BigInt(bps.platformFeeBps) + BigInt(bps.creatorFeeBps);
  if (total <= 0n) return { platform: feeTotal, creator: 0n };
  const platform = (feeTotal * BigInt(bps.platformFeeBps)) / total;
  return { platform, creator: feeTotal - platform };
}

/** Write chain-derived terminal state into the mirror row. Mirrors the shape
 *  POST /api/predictions/escrow/resolve persists, so a market repaired here is
 *  indistinguishable from one the client mirrored successfully. */
async function mirrorTerminalState(
  marketId: string,
  m: NonNullable<ReturnType<typeof decodeMarket>>,
  bps: { platformFeeBps: number; creatorFeeBps: number },
  txHash?: string
): Promise<void> {
  const voided = m.status === MarketStatus.VOIDED;
  const winningSide = sideFromWinning(m.winningSide);
  const pot = m.poolYes + m.poolNo;

  await prisma.$transaction([
    prisma.predictionMarket.update({
      where: { id: marketId },
      data: {
        // No VOIDED status in the DB enum — voided markets are CANCELLED
        // (refunds) plus the `voided` flag, matching the resolve mirror.
        status: voided ? "CANCELLED" : "RESOLVED",
        voided,
        winningSide: winningSide ?? undefined,
        poolYesRaw: m.poolYes,
        poolNoRaw: m.poolNo,
        totalPotRaw: pot,
        // `fee_total` is authoritative: it is what the program actually
        // charged, using the Config bps read live at resolve time. Never
        // recompute the total from the row's snapshot bps — an update_config
        // mid-market makes that wrong. The chain stores only the COMBINED
        // total, so the platform/creator split below is derived from the
        // snapshot ratio; the sum is exact even when the split is approximate.
        feePlatformRaw: voided ? 0n : splitFee(m.feeTotal, bps).platform,
        feeCreatorRaw: voided ? 0n : splitFee(m.feeTotal, bps).creator,
        resolvedAt: new Date(),
        ...(txHash ? { resolveTxHash: txHash } : {}),
      },
    }),
    // Losing bets settle now; winners stay OPEN until their own on-chain claim
    // is mirrored. Voided markets leave every bet OPEN for per-side refunds.
    ...(!voided && winningSide
      ? [
          prisma.predictionBet.updateMany({
            where: {
              marketId,
              side: winningSide === "YES" ? "NO" : "YES",
              status: "OPEN",
            },
            data: { status: "LOST", payoutRaw: 0n, settledAt: new Date() },
          }),
        ]
      : []),
  ]);
}

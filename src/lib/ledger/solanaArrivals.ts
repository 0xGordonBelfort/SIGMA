// NOTE: deliberately NOT `import "server-only"` — shared with the plain Node
// sidecar in scripts/usdc-deposit-watcher.ts, same as deposits.ts.

// Which dollars did one landed Solana transaction leave in a user's wallet?
//
// ── ONE READING FOR EVERY CALLER ──
// The deposit watcher finds a transaction by walking a wallet's history. A sale
// already knows its transaction and credits it the moment it lands. Both must
// arrive at the SAME ledger key for the same money, or it is credited twice: the
// key is the signature plus the index of the token account that rose
// (depositNaturalKey), so both read it from here.

import {
  PublicKey,
  type Connection,
  type TokenBalance,
  type VersionedTransactionResponse,
} from "@solana/web3.js";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import { prisma } from "@/lib/prisma";
import { isOtherFormat, messageHashOf } from "@/lib/execution/landedScan";
import { rawToMicroUsd } from "@/lib/ledger/assets";
import {
  creditDepositPending,
  finalizeDeposit,
  type CreditOutcome,
} from "@/lib/ledger/deposits";
import { caip2For } from "@/lib/wallets/chains";

export type SolanaArrival = {
  /** Index of the credited account in the transaction. The ledger key's tail. */
  index: number;
  rawAmount: bigint;
};

/** What a landed transaction did to token balances, in whatever format it was. */
export type LandedBalances = {
  slot: number;
  /** Every account it names, in the order the balances count them. Null when
   *  that order is not certain. */
  accounts: string[] | null;
  pre: TokenBalance[];
  post: TokenBalance[];
  /** The same accounts' lamports. */
  sol: { pre: number[]; post: number[] };
  /** Hash of its message, in the one format Sigma builds. Null in any other. */
  messageHash: string | null;
};

export function balancesOf(tx: VersionedTransactionResponse): LandedBalances {
  let accounts: string[] | null = null;
  try {
    accounts = tx.transaction.message
      .getAccountKeys({ accountKeysFromLookups: tx.meta?.loadedAddresses })
      .keySegments()
      .flat()
      .map((k) => k.toBase58());
  } catch (e) {
    console.warn(`[solana] ${tx.transaction.signatures[0]}: cannot resolve account keys`, e);
  }
  return {
    slot: tx.slot,
    accounts,
    pre: tx.meta?.preTokenBalances ?? [],
    post: tx.meta?.postTokenBalances ?? [],
    sol: { pre: tx.meta?.preBalances ?? [], post: tx.meta?.postBalances ?? [] },
    messageHash: messageHashOf(tx),
  };
}

const READ_TIMEOUT_MS = 15_000;

/**
 * Read a landed transaction that anybody may have built. Null: the endpoint
 * does not have it yet, which is not the same as "nothing in it".
 *
 * ── THE LIBRARY STOPS AT VERSION 0, THE NETWORK DOES NOT ──
 * See isOtherFormat. Dollars sent in a version 1 transaction are ordinary
 * dollars, and the deposit watcher never steps over what it could not read: one
 * such payment would have kept it, and every later one to that wallet, from ever
 * being credited. Balances are written the same way in every version, so for the
 * formats web3.js cannot parse the node's plain JSON says all that is needed. It
 * is asked for any version there may ever be.
 */
export async function readLanded(
  connection: Connection,
  signature: string,
  timeoutMs = READ_TIMEOUT_MS
): Promise<{ failed: boolean; balances: LandedBalances } | null> {
  try {
    const tx = await connection.getTransaction(signature, {
      commitment: "confirmed",
      maxSupportedTransactionVersion: 0,
    });
    return tx?.meta ? { failed: tx.meta.err !== null, balances: balancesOf(tx) } : null;
  } catch (e) {
    if (!isOtherFormat(e)) throw e;
  }

  const res = await fetch(connection.rpcEndpoint, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "getTransaction",
      params: [signature, { commitment: "confirmed", encoding: "json", maxSupportedTransactionVersion: 255 }],
    }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const { result: tx, error } = (await res.json()) as {
    error?: { message?: string };
    result?: {
      slot: number;
      transaction: { message: { accountKeys: string[] } };
      meta: {
        err: unknown;
        preBalances: number[];
        postBalances: number[];
        preTokenBalances?: TokenBalance[] | null;
        postTokenBalances?: TokenBalance[] | null;
        loadedAddresses?: { writable: string[]; readonly: string[] } | null;
      } | null;
    } | null;
  };
  if (error) throw new Error(`cannot read ${signature}: ${error.message}`);
  if (!tx?.meta) return null;
  const { writable = [], readonly = [] } = tx.meta.loadedAddresses ?? {};
  const accounts = [...tx.transaction.message.accountKeys, ...writable, ...readonly];
  return {
    failed: tx.meta.err !== null,
    balances: {
      slot: tx.slot,
      accounts: accounts.length === tx.meta.preBalances.length ? accounts : null,
      pre: tx.meta.preTokenBalances ?? [],
      post: tx.meta.postTokenBalances ?? [],
      sol: { pre: tx.meta.preBalances, post: tx.meta.postBalances },
      messageHash: null,
    },
  };
}

/** The one token account of this owner that counts as their balance. A Sigma
 *  address may be off the curve, and the strict form throws on those. */
export function ledgerAccountOf(mint: string, owner: string): string {
  return getAssociatedTokenAddressSync(
    new PublicKey(mint),
    new PublicKey(owner),
    true
  ).toBase58();
}

/**
 * Every rise of `mint` in `owner`'s ledger account in this transaction.
 *
 * ── IT MUST BE THE ATA, NOT MERELY AN ACCOUNT THIS OWNER CONTROLS ──
 * Going by the owner alone credited ANY token account the wallet owns, but the
 * two systems that answer for that money read only the ATA: custodyReader reads
 * that one account, and the withdrawal builder spends from exactly that one. A
 * deposit swept into a secondary account was therefore credited as dollars the
 * platform can neither see in custody nor move on a withdrawal: a permanent
 * shortfall in the reconciler, and a balance the user can spend elsewhere.
 *
 * Failure direction, chosen deliberately: if the account keys cannot be resolved
 * the rise is credited anyway, loudly, because failing to credit a real deposit
 * is money the user sent and cannot see.
 */
export function solanaArrivals(
  tx: LandedBalances,
  args: { signature: string; mint: string; owner: string; ata: string }
): SolanaArrival[] {
  const { signature, mint, owner, ata } = args;
  const out: SolanaArrival[] = [];

  for (const p of tx.post) {
    if (p.mint !== mint) continue;
    if (p.owner === undefined) {
      // The RPC has returned `owner` since 1.9; without it we cannot attribute
      // the balance and must not guess.
      console.warn(`[solana] ${signature}: token balance with no owner field — skipped`);
      continue;
    }
    if (p.owner !== owner) continue;

    const before = tx.pre.find((b) => b.accountIndex === p.accountIndex);
    const rose = BigInt(p.uiTokenAmount.amount) - BigInt(before?.uiTokenAmount.amount ?? "0");

    const account = tx.accounts?.[p.accountIndex] ?? null;
    if (account === null) {
      console.warn(
        `[solana] ${signature}: cannot check that ${rose} raw landed in the ATA; ` +
          `crediting on owner match alone`
      );
    }
    if (account !== null && account !== ata) {
      console.warn(
        `[solana] ${signature}: ${rose} raw landed in ${account}, which is owned by ` +
          `${owner} but is NOT its ATA (${ata}). Not credited: custody cannot see it ` +
          `and a withdrawal cannot spend it. Move it to the ATA to have it credited.`
      );
      continue;
    }

    if (rose > 0n) out.push({ index: p.accountIndex, rawAmount: rose });
  }
  return out;
}

/** Credit those arrivals as pending dollars. Safe to repeat: one key per rise. */
export async function creditSolanaArrivals(
  tx: LandedBalances,
  args: { signature: string; mint: string; owner: string; ata: string; userId: string }
): Promise<{ arrivals: SolanaArrival[]; credits: CreditOutcome[] }> {
  const arrivals = solanaArrivals(tx, args);
  const credits: CreditOutcome[] = [];
  for (const [i, a] of arrivals.entries()) {
    const res = await creditDepositPending({
      chain: "solana",
      userId: args.userId,
      txId: args.signature,
      index: a.index,
      rawAmount: a.rawAmount,
      blockNumber: BigInt(tx.slot),
      // On the first one only: a transaction is one sale, and pays its fee once.
      messageHash: i === 0 ? tx.messageHash : null,
    });
    if (res.status === "credited") {
      console.log(`[solana] +${res.microUsd} µUSD -> ${args.userId} (${args.signature})`);
    }
    credits.push(res);
  }
  return { arrivals, credits };
}

/** getSignatureStatuses takes 256 at most. */
const STATUSES_AT_ONCE = 250;

/**
 * Make one user's credited Solana dollars spendable, wherever the cluster has
 * finalized them. That takes about 13 seconds after a transaction lands.
 *
 * The deposit watcher does this for everybody on its own rounds. This is for the
 * person who has just sold something and wants to use the money.
 *
 * "waiting": some of it is credited but not final yet. Ask again.
 */
export async function finalizePendingSolana(
  userId: string,
  connection: Connection
): Promise<"nothing-pending" | "finalized" | "waiting"> {
  const pending = await prisma.ledgerAccount.findUnique({
    where: {
      ownerType_ownerId_kind_currency_caip2: {
        ownerType: "USER",
        ownerId: userId,
        kind: "USER_PENDING",
        currency: "USD",
        caip2: caip2For("solana"),
      },
    },
    select: { id: true, balanceMicroUsd: true },
  });
  if (!pending || pending.balanceMicroUsd <= 0n) return "nothing-pending";

  // The pending balance is exactly the credits that are not promoted yet, so
  // look back until they explain it. A fixed number of the newest ones would let
  // twenty finished deposits hide the one that is waiting.
  const open: Array<Record<string, unknown>> = [];
  let unexplained = pending.balanceMicroUsd;
  for (let page = 0; unexplained > 0n && page < 20; page++) {
    const credits = await prisma.ledgerTransfer.findMany({
      where: {
        kind: "DEPOSIT_PENDING",
        status: "POSTED",
        entries: { some: { accountId: pending.id, direction: "DEBIT" } },
      },
      orderBy: { createdAt: "desc" },
      skip: page * 50,
      take: 50,
      select: { naturalKey: true, metadata: true },
    });
    if (credits.length === 0) break;
    const promoted = await prisma.ledgerTransfer.findMany({
      where: {
        status: "POSTED",
        naturalKey: { in: credits.map((c) => `fin:${c.naturalKey}`) },
      },
      select: { naturalKey: true },
    });
    const done = new Set(promoted.map((p) => p.naturalKey));
    for (const c of credits) {
      if (!c.naturalKey || done.has(`fin:${c.naturalKey}`)) continue;
      const m = c.metadata as Record<string, unknown>;
      open.push(m);
      unexplained -= rawToMicroUsd(BigInt(String(m.rawAmount)), Number(m.decimals));
    }
  }
  if (open.length === 0) return "nothing-pending";
  open.splice(STATUSES_AT_ONCE);

  const { value } = await connection.getSignatureStatuses(
    open.map((m) => String(m.txId)),
    { searchTransactionHistory: true }
  );
  let waiting = false;
  for (const [i, m] of open.entries()) {
    const st = value[i];
    if (!st || st.err || st.confirmationStatus !== "finalized") {
      waiting = true;
      continue;
    }
    await finalizeDeposit({
      chain: "solana",
      userId,
      txId: String(m.txId),
      index: Number(m.index),
      rawAmount: BigInt(String(m.rawAmount)),
      blockNumber: BigInt(String(m.blockNumber)),
    });
  }
  return waiting ? "waiting" : "finalized";
}

import { NextResponse } from "next/server";
import { z } from "zod";
import { createHash } from "node:crypto";
import {
  Connection,
  PublicKey,
  TransactionMessage,
  VersionedTransaction,
} from "@solana/web3.js";
import {
  createAssociatedTokenAccountIdempotentInstruction,
  createTransferCheckedInstruction,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { assetFor, microUsdToRaw } from "@/lib/ledger/assets";
import { availableBalance } from "@/lib/ledger/accounts";
import { resolveWallet } from "@/lib/wallets/resolve";
import { canonicalAddress, caip2For } from "@/lib/wallets/chains";
import { lockForWithdrawal } from "@/lib/execution/withdrawalSettlement";

// POST /api/withdrawals — build a withdrawal and reserve the balance.
//
// ══════════════════════════════════════════════════════════════════════════
//  THE EXIT. THE BACKEND NEVER SIGNS — IT BUILDS AND LATER BROADCASTS.
// ══════════════════════════════════════════════════════════════════════════
// Same security model as the cross-chain buy: the user's own Privy embedded
// wallet signs, this route only authors the bytes and binds them with
// `builtMessageHash` so /submit can refuse anything else.
//
// ── WHY THE APP OFFERS AN EXIT AT ALL, WHEN THE USER ALREADY HOLDS THE KEYS ──
// Custody is the user's OWN wallet, so they can move this USDC with any wallet
// UI. What they cannot do that way is keep the ledger honest: the deposit
// watcher observes only INBOUND transfers, so an outbound one leaves the
// ledger claiming dollars custody no longer holds. Routing the exit through
// here is what turns an invisible drift into a recorded settlement.

const QUOTE_TTL_MS = 90_000; // matches the intent path — see quote/route.ts
/** Refuse dust: below this the network fee and ATA rent dominate the transfer. */
const MIN_WITHDRAWAL_MICRO_USD = 1_000_000n; // $1.00

const BodySchema = z.object({
  /** Micro-USD to withdraw. Integer string — never a float. */
  amountMicroUsd: z.string().regex(/^[0-9]+$/),
  /** Solana OWNER address to send to. The ATA is derived here, never supplied. */
  destination: z.string().min(32).max(44),
  idempotencyKey: z.string().min(8).max(128),
});

function solanaRpcUrl(): string {
  return (
    process.env.SOLANA_RPC_URL ??
    process.env.NEXT_PUBLIC_SOLANA_RPC_URL ??
    "https://api.mainnet-beta.solana.com"
  );
}

export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  }

  let body: z.infer<typeof BodySchema>;
  try {
    body = BodySchema.parse(await req.json());
  } catch {
    return NextResponse.json({ error: "INVALID_BODY" }, { status: 400 });
  }

  // Scope the client's key to the USER, server-side. Withdrawal.idempotencyKey
  // is globally unique, so an unscoped client key would let one user's retry
  // collide with another's row. Same reasoning as the quote route.
  const scopedKey = `${user.id}:${body.idempotencyKey}`;
  const existing = await prisma.withdrawal.findUnique({
    where: { idempotencyKey: scopedKey },
  });
  if (existing) {
    // A replay is only useful while the original is still signable.
    if (
      existing.state !== "SIGNING" ||
      existing.quoteExpiresAt.getTime() < Date.now()
    ) {
      return NextResponse.json(
        { error: "WITHDRAWAL_STALE_RETRY", state: existing.state },
        { status: 409 }
      );
    }
    // Hand back the ORIGINAL bytes, never a rebuild. A rebuild would pick a
    // fresh blockhash, so its message would not match the stored
    // builtMessageHash and /submit would reject the user's own signature.
    if (!existing.payload) {
      return NextResponse.json(
        { error: "WITHDRAWAL_STALE_RETRY", state: existing.state },
        { status: 409 }
      );
    }
    return NextResponse.json({
      withdrawalId: existing.id,
      chain: "solana" as const,
      kind: "solana-tx" as const,
      payload: existing.payload,
      expiresAt: existing.quoteExpiresAt.toISOString(),
      replayed: true,
    });
  }

  const amountMicroUsd = BigInt(body.amountMicroUsd);
  if (amountMicroUsd < MIN_WITHDRAWAL_MICRO_USD) {
    return NextResponse.json(
      { error: "AMOUNT_TOO_SMALL", minMicroUsd: MIN_WITHDRAWAL_MICRO_USD.toString() },
      { status: 400 }
    );
  }

  // ── Can they afford it, per the ledger? ──
  // Advisory only — two concurrent withdrawals both pass this read. The lock
  // below is the enforcement.
  const available = await availableBalance(user.id);
  if (available < amountMicroUsd) {
    return NextResponse.json(
      {
        error: "INSUFFICIENT_BALANCE",
        availableMicroUsd: available.toString(),
        requiredMicroUsd: amountMicroUsd.toString(),
      },
      { status: 402 }
    );
  }

  const chain = "solana" as const;
  const asset = assetFor(chain);
  const amountRaw = microUsdToRaw(amountMicroUsd, asset.decimals);

  const sender = await resolveWallet(user.id, chain);
  if (!sender) {
    return NextResponse.json({ error: "NO_SOLANA_WALLET" }, { status: 409 });
  }

  let destOwner: PublicKey;
  try {
    destOwner = new PublicKey(body.destination);
  } catch {
    return NextResponse.json({ error: "INVALID_DESTINATION" }, { status: 400 });
  }
  // A withdrawal to an off-curve address (a PDA) would build fine and then be
  // unspendable by anyone. Refuse rather than burn the user's money.
  if (!PublicKey.isOnCurve(destOwner.toBytes())) {
    return NextResponse.json(
      { error: "DESTINATION_NOT_A_WALLET", detail: "address is off-curve (a program account)" },
      { status: 400 }
    );
  }

  // ══════════════════════════════════════════════════════════════════════
  //  A WITHDRAWAL TO YOUR OWN DEPOSIT ADDRESS IS NOT A WITHDRAWAL.
  // ══════════════════════════════════════════════════════════════════════
  // Every wallet we have linked for this user on this chain is an address the
  // deposit watcher polls, and sending there produces one of two bad outcomes
  // — verified live, not theorised:
  //
  //   SAME wallet: the token account's pre and post balances are identical, so
  //     the watcher's net-inflow rule (`delta <= 0n` → skip) correctly credits
  //     nothing. The ledger has still recorded the dollar as gone. Result: the
  //     balance drops permanently while the USDC sits in a wallet the system
  //     counts as custody, stranded outside the ledger with no path back —
  //     re-depositing cannot recover it, because net inflow is still zero. It
  //     also trips the §5.7 "ledger vs custody drift" alarm as a false
  //     positive.
  //
  //   ANOTHER linked wallet: the watcher DOES see a positive delta and
  //     re-credits, so the ledger nets to zero — but the user has paid a
  //     network fee and rent to move money between two of their own accounts,
  //     and the ledger carries a withdrawal and a deposit that describe
  //     nothing that economically happened.
  //
  // Neither is what anyone means by "withdraw". Refuse, and say why.
  const ownWallet = await prisma.wallet.findFirst({
    where: {
      userId: user.id,
      caip2: caip2For(chain),
      address: canonicalAddress(chain, destOwner.toBase58()),
    },
    select: { id: true, isPrimary: true },
  });
  if (ownWallet) {
    return NextResponse.json(
      {
        error: "DESTINATION_IS_YOUR_OWN_WALLET",
        detail:
          "That address is already your Sigma wallet on this chain, so the " +
          "funds are not leaving. Withdraw to an address outside Sigma.",
      },
      { status: 400 }
    );
  }

  const mint = new PublicKey(asset.address);
  const senderOwner = new PublicKey(sender.address);
  const senderAta = getAssociatedTokenAddressSync(mint, senderOwner, true);
  const destAta = getAssociatedTokenAddressSync(mint, destOwner, true);

  const connection = new Connection(solanaRpcUrl(), "confirmed");

  // ══════════════════════════════════════════════════════════════════════
  //  CHECK CUSTODY ON THE CHAIN WE ARE ACTUALLY SPENDING FROM.
  // ══════════════════════════════════════════════════════════════════════
  // USER_AVAILABLE is ONE unscoped account — a deliberately unified balance
  // across every chain. The exit is not unified: it spends Solana USDC
  // specifically. So a user whose custody sits on Base (deposits there now
  // credit, since the BNB/Base deposit watcher was fixed) can hold a ledger
  // balance this wallet cannot fund.
  //
  // Without this check that mismatch surfaces as a broadcast failure AFTER the
  // ledger has locked — recoverable, but opaque. Checking here turns it into a
  // precise, actionable error before anything moves. It does NOT replace the
  // ledger check above: the ledger governs entitlement, this governs
  // feasibility, and a withdrawal needs both.
  let onChainRaw = 0n;
  try {
    const bal = await connection.getTokenAccountBalance(senderAta, "confirmed");
    onChainRaw = BigInt(bal.value.amount);
  } catch {
    // No token account at all means no USDC has ever landed here.
    onChainRaw = 0n;
  }
  if (onChainRaw < amountRaw) {
    return NextResponse.json(
      {
        error: "INSUFFICIENT_CUSTODY_ON_CHAIN",
        detail:
          "Your balance is spendable, but the USDC backing it is not on Solana. " +
          "Withdrawals settle from the Solana wallet; rebalancing is not yet automatic.",
        chain,
        onChainRaw: onChainRaw.toString(),
        requiredRaw: amountRaw.toString(),
      },
      { status: 409 }
    );
  }

  // ── Build the transfer ──
  // Idempotent ATA creation: if the destination has never held USDC it has no
  // token account, and a bare transferChecked to a missing account fails. The
  // idempotent variant is a no-op when it already exists, so one build works
  // for both cases without a second RPC round-trip to find out which.
  //
  // The SENDER pays that account's rent (~0.00204 SOL) when it is created.
  // That is disclosed to the client rather than silently deducted.
  const latest = await connection.getLatestBlockhash("confirmed");
  const instructions = [
    createAssociatedTokenAccountIdempotentInstruction(
      senderOwner, // payer
      destAta,
      destOwner,
      mint
    ),
    createTransferCheckedInstruction(
      senderAta,
      mint,
      destAta,
      senderOwner,
      amountRaw,
      asset.decimals
    ),
  ];

  const message = new TransactionMessage({
    payerKey: senderOwner,
    recentBlockhash: latest.blockhash,
    instructions,
  }).compileToV0Message();
  const tx = new VersionedTransaction(message);
  const payload = `0x${Buffer.from(tx.serialize()).toString("hex")}`;

  // Bind the bytes. /submit re-derives this and refuses a mismatch, which is
  // what makes accepting a submission safe when the backend does not sign.
  const builtMessageHash = createHash("sha256")
    .update(Buffer.from(tx.message.serialize()))
    .digest("hex");

  const expiresAt = new Date(Date.now() + QUOTE_TTL_MS);
  const row = await prisma.withdrawal.create({
    data: {
      userId: user.id,
      state: "SIGNING",
      caip2: caip2For(chain),
      asset: asset.address,
      decimals: asset.decimals,
      amountRaw,
      amountMicroUsd,
      destination: destOwner.toBase58(),
      destinationAta: destAta.toBase58(),
      payload,
      builtMessageHash,
      lastValidBlockHeight: BigInt(latest.lastValidBlockHeight),
      quoteExpiresAt: expiresAt,
      idempotencyKey: scopedKey,
    },
    select: { id: true },
  });

  // ── RESERVE BEFORE THEY CAN SIGN ──
  const lock = await lockForWithdrawal({
    id: row.id,
    userId: user.id,
    amountMicroUsd,
  });
  if (!lock.ok) {
    // Roll forward to terminal rather than leaving a signable row behind. No
    // lock was taken, so there is nothing to release.
    await prisma.withdrawal.updateMany({
      where: { id: row.id, state: "SIGNING" },
      data: {
        state: "FAILED",
        failureCode: "INSUFFICIENT_BALANCE_AT_LOCK",
        terminalAt: new Date(),
      },
    });
    return NextResponse.json({ error: "INSUFFICIENT_BALANCE" }, { status: 402 });
  }

  return NextResponse.json({
    withdrawalId: row.id,
    chain,
    kind: "solana-tx" as const,
    payload,
    expiresAt: expiresAt.toISOString(),
    detail: {
      amountMicroUsd: amountMicroUsd.toString(),
      amountRaw: amountRaw.toString(),
      asset: asset.symbol,
      destination: destOwner.toBase58(),
      destinationAta: destAta.toBase58(),
      /** True when the destination has no USDC account yet and the sender pays
       *  its rent. Surfaced so the UI can say so before the user signs. */
      createsDestinationAccount: true,
    },
  });
}

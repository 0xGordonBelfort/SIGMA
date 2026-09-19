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
import { assetFor, microUsdToRaw, rawToMicroUsd } from "@/lib/ledger/assets";
import { availableBalance } from "@/lib/ledger/accounts";
import { resolveWallet } from "@/lib/wallets/resolve";
import {
  CHAINS,
  canonicalAddress,
  caip2For,
  isValidAddressFor,
  MONEY_CHAINS,
  SIGMA_CHAINS,
  type SigmaChain,
  chainForCaip2,
} from "@/lib/wallets/chains";
import { evmRpcUrl } from "@/lib/wallets/evmRpc";
import { createPublicClient, http } from "viem";
import {
  lockForWithdrawal,
  withdrawalLockExists,
} from "@/lib/execution/withdrawalSettlement";
import { solvencyBlock } from "@/lib/ledger/reconcile";
import { mainnetRpcUrl } from "@/lib/solana/mainnetRpc";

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
  /**
   * WHICH CHAIN THE VALUE LEAVES ON. Defaults to Solana for backwards
   * compatibility with the first callers.
   *
   * ── WHY THIS IS A PARAMETER AND NOT A BRIDGE ──
   * The USD balance is unified, but the stablecoin backing it sits on whichever
   * chain it was deposited to. Bridging it to one canonical chain before an
   * exit costs, measured live against deBridge DLN, a FLAT $2.37 on Base and
   * $3.35 on BNB — charged in the source chain's NATIVE token as msg.value,
   * which no paymaster can sponsor (paymasters cover gas, not value). That is
   * 47% of a $5 withdrawal.
   *
   * Withdrawing on the chain the value already sits on costs ~$0.00093 in Base
   * gas — about 2,500x less — and that IS sponsorable. So the exit is
   * per-chain by design.
   */
  chain: z.enum(SIGMA_CHAINS as unknown as [SigmaChain, ...SigmaChain[]]).default("solana"),
  /** Micro-USD to withdraw. Integer string — never a float. */
  amountMicroUsd: z.string().regex(/^[0-9]+$/),
  /** Destination OWNER address. Solana base58, or an EVM 0x address. */
  destination: z.string().min(20).max(64),
  idempotencyKey: z.string().min(8).max(128),
});

const ERC20_BALANCE_ABI = [
  {
    type: "function",
    name: "balanceOf",
    stateMutability: "view",
    inputs: [{ name: "account", type: "address" }],
    outputs: [{ name: "", type: "uint256" }],
  },
] as const;

/** ERC20 `transfer(address,uint256)`. */
const ERC20_TRANSFER_SELECTOR = "0xa9059cbb";

function encodeErc20Transfer(to: string, amountRaw: bigint): `0x${string}` {
  const addr = to.toLowerCase().replace(/^0x/, "").padStart(64, "0");
  const amt = amountRaw.toString(16).padStart(64, "0");
  return `${ERC20_TRANSFER_SELECTOR}${addr}${amt}` as `0x${string}`;
}

// Mainnet RPC comes from @/lib/solana/mainnetRpc — see the import.
//
// This file used to carry its own resolver that ended
// `?? SOLANA_RPC_URL ?? NEXT_PUBLIC_SOLANA_RPC_URL ?? <public mainnet>`.
// That trailing devnet pair is precisely what mainnetRpc.ts exists to forbid:
// .env pins SOLANA_RPC_URL to DEVNET for the app's own launchpad and DEX, so
// on any host where it is set, this money path silently resolved to the wrong
// cluster. Four copies of that resolver had drifted apart; this is one of them.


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

  // ══════════════════════════════════════════════════════════════════════
  //  THE MONEY GATE IS ENFORCED HERE, NOT ONLY IN THE PICKER.
  // ══════════════════════════════════════════════════════════════════════
  // ChainMeta.moneyEnabled is documented as the kill-switch for a chain whose
  // rails are not proven end-to-end, and /api/ledger/custody honours it with a
  // comment explaining that enumerating the whole registry "means adding any
  // chain instantly offers a withdrawal on it, with no second edit and no
  // review step". But that route only feeds the PICKER. This one — the one
  // that locks the ledger and authors the transfer — validated against
  // SIGMA_CHAINS, so the switch was advisory: a direct POST naming a
  // money-disabled chain was accepted.
  //
  // NO LIVE EXPOSURE TODAY: all six chains are moneyEnabled as of 2026-08-28,
  // so this currently rejects nothing. It exists so that flipping the switch
  // off — the documented circuit breaker, one line in chains.ts — actually
  // closes the exit rather than only hiding the button.
  if (!(MONEY_CHAINS as readonly SigmaChain[]).includes(body.chain)) {
    return NextResponse.json(
      {
        error: "CHAIN_NOT_MONEY_ENABLED",
        chain: body.chain,
        detail:
          `Withdrawals on ${CHAINS[body.chain].label} are turned off right now. ` +
          `Your balance is unaffected — withdraw on another chain, or try again later.`,
      },
      { status: 400 }
    );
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
    // ── AND ONLY IF THE MONEY WAS ACTUALLY RESERVED ──
    // The row is created BEFORE lockForWithdrawal runs, and only a lock that
    // RETURNS {ok:false} rolls it forward to FAILED — a lock that THROWS (a
    // transaction timeout, a dropped pooled connection, write-conflict
    // exhaustion) leaves a SIGNING row with a payload and no lock. Replaying
    // those bytes hands out a signable transfer for a withdrawal nothing
    // reserved: /submit has no lock gate either, so it would broadcast, and
    // resolveWithdrawal returns {ok:true, transferId:null} on settle — real
    // USDC leaves custody while USER_AVAILABLE is never debited, and the
    // sidecar logs it as a successful settlement.
    //
    // This file's own comment further down already named that hazard and closed
    // only the key-conflict arm of it. This is the same check the intent submit
    // route makes (`lockExists` -> NOT_RESERVED), on the branch that was left
    // open. Reading the LEDGER, not lockTransferId, for the reason
    // withdrawalLockExists documents.
    if (!(await withdrawalLockExists(existing.id))) {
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
    // ── DERIVE THE CHAIN FROM THE STORED ROW, NEVER ASSUME SOLANA ──
    // These were hardcoded, while the fresh-build path a few hundred lines
    // below correctly picks `chain === "solana" ? "solana-tx" : "evm-tx"`. The
    // row is fetched by idempotencyKey alone, so it is just as likely to be an
    // EVM withdrawal.
    //
    // What that cost: a $20 Base withdrawal builds and locks, the client fails
    // fast before /submit (an unhydrated Privy snapshot gives NO_EVM_WALLET),
    // and the user clicks Send again two seconds later — same 10s idempotency
    // bucket, so this branch answers. It returned kind "solana-tx" alongside
    // the EVM JSON payload, the client fed that to hexToBytes, and it threw
    // MALFORMED_HEX in the user's face. Retry stayed dead for the rest of the
    // bucket while their balance stayed locked.
    const replayChain = chainForCaip2(existing.caip2);
    if (!replayChain) {
      return NextResponse.json(
        { error: "WITHDRAWAL_STALE_RETRY", state: existing.state },
        { status: 409 }
      );
    }
    return NextResponse.json({
      withdrawalId: existing.id,
      chain: replayChain,
      kind: replayChain === "solana" ? ("solana-tx" as const) : ("evm-tx" as const),
      payload: existing.payload,
      expiresAt: existing.quoteExpiresAt.toISOString(),
      replayed: true,
    });
  }

  // ══════════════════════════════════════════════════════════════════════
  //  SOLVENCY GATE. §5.7: a broken trial balance HALTS WITHDRAWALS.
  // ══════════════════════════════════════════════════════════════════════
  // Reporting an alarm is not the same as acting on one. If the double-entry
  // invariant is broken, the ledger has lost track of money and its balances
  // cannot be trusted to authorise anything leaving — so this refuses before
  // the balance is even read. Two indexed queries; the RPC-backed custody
  // check is deliberately NOT here (see solvencyBlock).
  const blocked = await solvencyBlock();
  if (blocked) {
    console.error(`[withdrawals] REFUSED — ${blocked.check}: ${blocked.detail}`);
    return NextResponse.json(
      {
        error: "LEDGER_UNHEALTHY",
        detail:
          "Withdrawals are paused: the ledger failed an internal consistency " +
          "check. This is deliberate — funds are not at risk, but nothing " +
          "leaves until it is explained.",
        check: blocked.check,
      },
      { status: 503 }
    );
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

  const chain = body.chain;
  const asset = assetFor(chain);
  const amountRaw = microUsdToRaw(amountMicroUsd, asset.decimals);

  const sender = await resolveWallet(user.id, chain);
  if (!sender) {
    return NextResponse.json(
      { error: "NO_WALLET_ON_CHAIN", chain },
      { status: 409 }
    );
  }

  // Format check first, so an EVM address typed into a Solana withdrawal (or
  // the reverse) fails with a clear message instead of deep inside a decoder.
  if (!isValidAddressFor(chain, body.destination)) {
    return NextResponse.json(
      { error: "INVALID_DESTINATION", chain },
      { status: 400 }
    );
  }

  // Solana only: an off-curve address is a program account (a PDA). A transfer
  // there would build fine and then be unspendable by anyone. EVM has no
  // equivalent check — any 20-byte address is potentially a valid recipient,
  // including a contract.
  let destOwner: PublicKey | null = null;
  if (chain === "solana") {
    destOwner = new PublicKey(body.destination);
    if (!PublicKey.isOnCurve(destOwner.toBytes())) {
      return NextResponse.json(
        {
          error: "DESTINATION_NOT_A_WALLET",
          detail: "address is off-curve (a program account)",
        },
        { status: 400 }
      );
    }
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
      address: canonicalAddress(chain, body.destination),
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

  // ══════════════════════════════════════════════════════════════════════
  //  CHECK CUSTODY ON THE CHAIN WE ARE ACTUALLY SPENDING FROM.
  // ══════════════════════════════════════════════════════════════════════
  // USER_AVAILABLE is ONE unscoped account — a deliberately unified balance
  // across every chain. The exit is NOT unified: it spends the stablecoin on
  // ONE chain. So a user whose custody sits on Base can hold a ledger balance
  // their Solana wallet cannot fund, and vice versa.
  //
  // Without this check that mismatch surfaces as a broadcast failure AFTER the
  // ledger has locked — recoverable, but opaque. Checking here turns it into a
  // precise, actionable error before anything moves. It does NOT replace the
  // ledger check above: the ledger governs entitlement, this governs
  // feasibility, and a withdrawal needs both.
  let onChainRaw = 0n;
  // ── "COULD NOT ASK" IS NOT "ZERO" ──
  // Both custody reads below used to collapse an RPC failure into 0n, and the
  // handler then told the user, with total confidence, that $0.00 of their
  // money was on this chain and the rest was "on a different chain". That is
  // a false statement about where their funds are, produced by a timeout.
  // The USD-first rule is to fail closed: block the action and say we could
  // not check, never invent a figure. custodyReader.ts draws exactly this
  // distinction; this route did not.
  let custodyUnreadable = false;
  let payload: string;
  let builtMessageHash: string;
  let lastValidBlockHeight: bigint | null = null;
  let destinationAta: string | null = null;

  if (chain === "solana") {
    const mint = new PublicKey(asset.address);
    const senderOwner = new PublicKey(sender.address);
    const senderAta = getAssociatedTokenAddressSync(mint, senderOwner, true);
    const destAta = getAssociatedTokenAddressSync(mint, destOwner!, true);
    destinationAta = destAta.toBase58();

    const connection = new Connection(mainnetRpcUrl(), "confirmed");
    try {
      // getTokenAccountBalance throws BOTH when the ATA does not exist and when
      // the RPC cannot answer, which is why the two were indistinguishable.
      // getAccountInfo returns null for the first and throws only for the
      // second, so the real zero and the unknown separate cleanly.
      const info = await connection.getAccountInfo(senderAta, "confirmed");
      if (info === null) {
        onChainRaw = 0n; // no token account means nothing has ever landed here
      } else {
        const bal = await connection.getTokenAccountBalance(senderAta, "confirmed");
        onChainRaw = BigInt(bal.value.amount);
      }
    } catch {
      custodyUnreadable = true;
    }
    if (custodyUnreadable) {
      return NextResponse.json(
        {
          error: "CUSTODY_UNREADABLE",
          detail:
            `We couldn't reach ${CHAINS[chain].label} to check your balance ` +
            `just now, so this withdrawal wasn't started. Nothing has been ` +
            `taken from your balance — please try again in a moment.`,
        },
        { status: 503 }
      );
    }
    if (onChainRaw < amountRaw) {
      // ── SAY WHERE THE MONEY ACTUALLY IS ──
      // "not on Solana" is true and useless. The balance is deliberately
      // presented as one unified figure, so when the exit cannot honour it the
      // user is owed the specific reason: how much is here, and how much is
      // elsewhere. Without this the unified balance looks broken rather than
      // partially located.
      const availableHere = rawToMicroUsd(onChainRaw, asset.decimals);
      const elsewhere = available > availableHere ? available - availableHere : 0n;
      const money = (m: bigint) => `$${(Number(m) / 1e6).toFixed(2)}`;
      return NextResponse.json(
        {
          error: "INSUFFICIENT_CUSTODY_ON_CHAIN",
          detail:
            `You have ${money(available)} available, but only ` +
            `${money(availableHere)} of it is on ${CHAINS[chain].label} right ` +
            `now — the other ${money(elsewhere)} is on a different chain. ` +
            `Moving it across is not automatic yet, so withdraw up to ` +
            `${money(availableHere)} here, or withdraw the rest from the chain ` +
            `it is on.`,
          chain,
          availableMicroUsd: available.toString(),
          availableOnChainMicroUsd: availableHere.toString(),
          elsewhereMicroUsd: elsewhere.toString(),
          requiredRaw: amountRaw.toString(),
        },
        { status: 409 }
      );
    }

    // ══════════════════════════════════════════════════════════════════
    //  CAN THE SENDER PAY THE NETWORK FEE — AND THE RECIPIENT'S RENT?
    // ══════════════════════════════════════════════════════════════════
    // Checked HERE, on the server, because only the server can see the right
    // network. The client's wallet.solBalance comes from solanaConfig.ts,
    // which is network-aware and DEFAULTS TO DEVNET — so it reads 0 for a user
    // holding real mainnet SOL and blocked the withdrawal with "you need SOL
    // in this wallet" while they had plenty. Two client gates did this; both
    // are gone in favour of this one.
    //
    // An SPL transfer costs ~5000 lamports. If the destination has never held
    // this token the transfer also CREATES their token account, and the SENDER
    // pays its rent (~0.00204 SOL). Refuse with a readable message rather than
    // letting preflight reject with "Attempt to debit an account…" AFTER the
    // ledger has locked.
    const destAtaExists =
      (await connection.getAccountInfo(destAta, "confirmed")) !== null;
    const requiredLamports =
      10_000n + (destAtaExists ? 0n : 2_039_280n); // fee + rent-exempt minimum
    const senderLamports = BigInt(
      await connection.getBalance(senderOwner, "confirmed")
    );
    if (senderLamports < requiredLamports) {
      return NextResponse.json(
        {
          error: "INSUFFICIENT_SOL_FOR_FEE",
          detail: destAtaExists
            ? "You need a small amount of SOL in this wallet to pay the network fee."
            : "The recipient doesn't hold USDC yet, so this withdrawal must also create their USDC account (~0.002 SOL rent, paid by you). Top up this wallet with a little SOL and try again.",
          haveLamports: senderLamports.toString(),
          needLamports: requiredLamports.toString(),
          createsDestinationAccount: !destAtaExists,
        },
        { status: 409 }
      );
    }

    // Idempotent ATA creation: a destination that has never held this token has
    // no token account, and a bare transferChecked to a missing one fails. The
    // idempotent variant is a no-op when it exists, so ONE build serves both
    // cases without a second round-trip to find out which. The SENDER pays that
    // account's rent (~0.00204 SOL) when it is created.
    const latest = await connection.getLatestBlockhash("confirmed");
    const message = new TransactionMessage({
      payerKey: senderOwner,
      recentBlockhash: latest.blockhash,
      instructions: [
        createAssociatedTokenAccountIdempotentInstruction(
          senderOwner,
          destAta,
          destOwner!,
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
      ],
    }).compileToV0Message();
    const tx = new VersionedTransaction(message);
    payload = `0x${Buffer.from(tx.serialize()).toString("hex")}`;
    builtMessageHash = createHash("sha256")
      .update(Buffer.from(tx.message.serialize()))
      .digest("hex");
    lastValidBlockHeight = BigInt(latest.lastValidBlockHeight);
  } else {
    // ── EVM: a plain ERC20 transfer. No bridge, no native fee. ──
    //
    // ~$0.00093 of Base gas versus a FLAT $2.37 to route the same dollars
    // through deBridge — and unlike deBridge's fee, which is msg.value, this
    // is gas and a paymaster can actually sponsor it. `value` is 0: nothing
    // native leaves the wallet.
    const evmChainId = CHAINS[chain].evmChainId;
    if (evmChainId === null) {
      return NextResponse.json({ error: "NOT_AN_EVM_CHAIN", chain }, { status: 400 });
    }
    const client = createPublicClient({ transport: http(evmRpcUrl(chain)) });
    try {
      onChainRaw = (await client.readContract({
        address: asset.address as `0x${string}`,
        abi: ERC20_BALANCE_ABI,
        functionName: "balanceOf",
        args: [sender.address as `0x${string}`],
      })) as bigint;
    } catch {
      custodyUnreadable = true;
    }
    if (custodyUnreadable) {
      return NextResponse.json(
        {
          error: "CUSTODY_UNREADABLE",
          detail:
            `We couldn't reach ${CHAINS[chain].label} to check your balance ` +
            `just now, so this withdrawal wasn't started. Nothing has been ` +
            `taken from your balance — please try again in a moment.`,
        },
        { status: 503 }
      );
    }
    if (onChainRaw < amountRaw) {
      // ── SAY WHERE THE MONEY ACTUALLY IS ──
      // "not on Solana" is true and useless. The balance is deliberately
      // presented as one unified figure, so when the exit cannot honour it the
      // user is owed the specific reason: how much is here, and how much is
      // elsewhere. Without this the unified balance looks broken rather than
      // partially located.
      const availableHere = rawToMicroUsd(onChainRaw, asset.decimals);
      const elsewhere = available > availableHere ? available - availableHere : 0n;
      const money = (m: bigint) => `$${(Number(m) / 1e6).toFixed(2)}`;
      return NextResponse.json(
        {
          error: "INSUFFICIENT_CUSTODY_ON_CHAIN",
          detail:
            `You have ${money(available)} available, but only ` +
            `${money(availableHere)} of it is on ${CHAINS[chain].label} right ` +
            `now — the other ${money(elsewhere)} is on a different chain. ` +
            `Moving it across is not automatic yet, so withdraw up to ` +
            `${money(availableHere)} here, or withdraw the rest from the chain ` +
            `it is on.`,
          chain,
          availableMicroUsd: available.toString(),
          availableOnChainMicroUsd: availableHere.toString(),
          elsewhereMicroUsd: elsewhere.toString(),
          requiredRaw: amountRaw.toString(),
        },
        { status: 409 }
      );
    }

    const data = encodeErc20Transfer(body.destination, amountRaw);
    // Privy BROADCASTS EVM sends and returns only a hash — we never see signed
    // bytes, so the pre-broadcast binding used on Solana is impossible here.
    // Store the exact call we authored; the watcher compares the LANDED
    // transaction's to/input/value against it before settling anything.
    payload = JSON.stringify({
      to: asset.address,
      data,
      value: "0",
      chainId: evmChainId,
    });
    builtMessageHash = createHash("sha256").update(payload).digest("hex");
    // EVM has no blockhash deadline. quoteExpiresAt is the only clock. The
    // watcher's TX_DROPPED rule is Solana-only (it is gated on exactly this
    // column being non-null); an EVM row that never gets a receipt is released
    // by the no-receipt branch instead, on a log scan + pending-nonce + age
    // proof rather than a height.
    lastValidBlockHeight = null;
  }

  // ── TWO SENDS, ONE KEY: THE LOSER MUST NOT 500 ──
  // The same TOCTOU as /api/intents/quote: the replay findUnique above and this
  // create are two statements, and the work between them (a Solana RPC round
  // trip, an ATA derivation, an ERC20 balance read) is long enough for a second
  // request on the same key to pass the replay check. The loser hit P2002 on
  // idempotencyKey and became an opaque 500.
  //
  // ⚠️ THIS ANSWERS 409 AND NEVER HANDS BACK THE WINNER'S PAYLOAD, and that
  // stays even though the replay branch above now DOES ask
  // withdrawalLockExists() before replaying (an earlier round added it; this
  // note used to claim neither path checked, which stopped being true three
  // lines away). /api/withdrawals/[id]/submit still gates on
  // state === "SIGNING" alone. The reason to keep refusing here is narrower
  // than the old one: this handler selects only { state }, so it holds none of
  // the payload, caip2 or quoteExpiresAt a replay would have to return, and the
  // row is created BEFORE lockForWithdrawal runs — so a replay from inside that
  // window would hand out a signable transfer for a withdrawal with no ledger
  // lock. A 409 costs a retry; that costs custody.
  const withdrawalKeyConflict = async (
    e: unknown
  ): Promise<{ conflict: NextResponse }> => {
    if ((e as { code?: string } | null)?.code !== "P2002") throw e;
    const winner = await prisma.withdrawal.findUnique({
      where: { idempotencyKey: scopedKey },
      select: { state: true },
    });
    // idempotencyKey is the only @unique on Withdrawal (schema.prisma), so a
    // P2002 with no row under this key is a different constraint — rethrow.
    if (!winner) throw e;
    return {
      conflict: NextResponse.json(
        { error: "WITHDRAWAL_STALE_RETRY", state: winner.state },
        { status: 409 }
      ),
    };
  };

  const expiresAt = new Date(Date.now() + QUOTE_TTL_MS);
  const created = await prisma.withdrawal.create({
    data: {
      userId: user.id,
      state: "SIGNING",
      caip2: caip2For(chain),
      asset: asset.address,
      decimals: asset.decimals,
      amountRaw,
      amountMicroUsd,
      destination: canonicalAddress(chain, body.destination),
      destinationAta,
      payload,
      builtMessageHash,
      lastValidBlockHeight,
      quoteExpiresAt: expiresAt,
      idempotencyKey: scopedKey,
    },
    select: { id: true },
  }).catch(withdrawalKeyConflict);
  if ("conflict" in created) return created.conflict;
  const row = created;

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
    // The client branches on this: "solana-tx" is hex bytes to SIGN, "evm-tx"
    // is a call to SEND. They are not interchangeable — see useWithdraw.
    kind: chain === "solana" ? ("solana-tx" as const) : ("evm-tx" as const),
    payload,
    expiresAt: expiresAt.toISOString(),
    detail: {
      amountMicroUsd: amountMicroUsd.toString(),
      amountRaw: amountRaw.toString(),
      asset: asset.symbol,
      assetDecimals: asset.decimals,
      chainLabel: CHAINS[chain].label,
      destination: canonicalAddress(chain, body.destination),
      destinationAta,
      /** Solana only: the sender pays ~0.00204 SOL of rent if the destination
       *  has no token account yet. Surfaced so the UI can say so before they
       *  sign. EVM has no equivalent cost. */
      mayCreateDestinationAccount: chain === "solana",
    },
  });
}

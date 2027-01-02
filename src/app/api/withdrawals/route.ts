import { after, NextResponse } from "next/server";
import { z } from "zod";
import { createHash } from "node:crypto";
import {
  Connection,
  PublicKey,
  SystemProgram,
  TransactionMessage,
  VersionedTransaction,
} from "@solana/web3.js";
import {
  ACCOUNT_SIZE,
  AccountType,
  createAssociatedTokenAccountIdempotentInstruction,
  createTransferCheckedInstruction,
  getAssociatedTokenAddressSync,
  MINT_SIZE,
} from "@solana/spl-token";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { assetFor, microUsdToRaw, rawToMicroUsd } from "@/lib/ledger/assets";
import { availableBalance } from "@/lib/ledger/accounts";
import { isValidEthereum } from "@/lib/wallets";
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
import { createPublicClient, getAddress, http } from "viem";
import type { Withdrawal } from "@prisma/client";
import { wrongAddress } from "@/lib/execution/cashOutAddress";
import { answerFor, catchUpOwn, earlierOnes } from "@/lib/execution/ownCashOuts";
import {
  amountRawToStore,
  closeUnreserved,
  lockForWithdrawal,
  rawAmountOf,
  withdrawalLockExists,
} from "@/lib/execution/withdrawalSettlement";
import { solvencyBlock } from "@/lib/ledger/reconcile";
import { mainnetRpcUrl } from "@/lib/solana/mainnetRpc";

// POST /api/withdrawals — build a withdrawal.
//
// The balance is reserved when its signed bytes are handed in (/submit), in the step that
// writes them down before they are sent. So one that is built and goes no further holds
// nobody's dollars. Only where the bytes never come through here (Privy pays the network
// and sends them itself, and pages from before 2027) is it reserved in this route.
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

/** The answer takes a second or two. What runs on behind it may take longer. */
export const maxDuration = 60;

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
  /**
   * The signed bytes will be handed in, so nothing is reserved yet. False: somebody else
   * sends them, and the balance is reserved here. Absent: a page from before 2027, which
   * also knows no answer but a payload or a refusal.
   */
  signFirst: z.boolean().optional(),
  /** The ones of theirs that this page has told them about. The same again is a new one
   *  then, and otherwise they are told of the first. */
  known: z.array(z.string().max(64)).max(50).default([]),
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

/** A coin from our board, or one that was launched here. The ones that everybody knows are
 *  wrongAddress's. */
async function isCoinOfOurs(address: string): Promise<boolean> {
  const is = { in: isValidEthereum(address) ? [address.toLowerCase(), getAddress(address.toLowerCase())] : [address] };
  const [listed, launched] = await Promise.all([
    prisma.marketToken.findFirst({ where: { tokenAddress: is }, select: { id: true } }),
    prisma.tokenLaunch.findFirst({ where: { mint: is }, select: { id: true } }),
  ]);
  return listed !== null || launched !== null;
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
  if (existing) return replay(existing, body.signFirst);

  const chain = body.chain;
  const asset = assetFor(chain);
  const amountMicroUsd = BigInt(body.amountMicroUsd);
  const amountRaw = microUsdToRaw(amountMicroUsd, asset.decimals);

  // ── IS IT GOING ALREADY, OR JUST GONE? ──
  // A slide whose answer got lost is made again, and not always by the page that knows
  // about the first. While one is on its way, the same amount to the same address is that
  // one, whoever asks. Once it has arrived, whoever hasn't heard of it is told, and the
  // next slide goes.
  if (body.signFirst !== undefined && isValidAddressFor(chain, body.destination)) {
    const wish = {
      userId: user.id,
      caip2: caip2For(chain),
      asset: asset.address,
      destination: canonicalAddress(chain, body.destination),
      amountMicroUsd,
    };
    const earlier = await earlierOnes(wish, body.known);
    if (earlier?.is === "open") return NextResponse.json(answerFor(earlier.it));
    if (earlier?.is === "unclear") return NextResponse.json({ error: "EARLIER_ONE_UNCLEAR" }, { status: 503 });
    if (earlier) {
      const { them } = earlier;
      return NextResponse.json({ error: "SENT_ALREADY", earlier: { ids: them.map((w) => w.id), at: them[0].createdAt.toISOString() } }, { status: 409 });
    }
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

  if (amountMicroUsd < MIN_WITHDRAWAL_MICRO_USD) {
    return NextResponse.json(
      { error: "AMOUNT_TOO_SMALL", minMicroUsd: MIN_WITHDRAWAL_MICRO_USD.toString() },
      { status: 400 }
    );
  }

  // ── Can they afford it, per the ledger? ──
  // Advisory only — two concurrent withdrawals both pass this read. The lock is the
  // enforcement.
  //
  // An earlier one that came to nothing may still hold dollars that are theirs to send by
  // now, so a balance that falls short is brought up to date and read once more. One that
  // doesn't is brought up to date after the answer.
  let available = await availableBalance(user.id);
  if (available < amountMicroUsd) {
    await catchUpOwn(user.id, 4_000);
    available = await availableBalance(user.id);
  } else {
    after(() => catchUpOwn(user.id));
  }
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

  const wrong = wrongAddress(body.destination) ?? ((await isCoinOfOurs(body.destination)) ? "DESTINATION_IS_A_COIN" : null);
  if (wrong) return NextResponse.json({ error: wrong, chain }, { status: 400 });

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
  const unreadable = () =>
    NextResponse.json(
      {
        error: "CUSTODY_UNREADABLE",
        detail:
          `We couldn't reach ${CHAINS[chain].label} to check your balance ` +
          `just now, so this withdrawal wasn't started. Nothing has been ` +
          `taken from your balance — please try again in a moment.`,
      },
      { status: 503 }
    );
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
      // getMultipleAccountsInfo returns null for the first and throws only for
      // the second, so the real zero and the unknown separate cleanly.
      const [info, there] = await connection.getMultipleAccountsInfo([senderAta, destOwner!], "confirmed");
      // On the curve, and some program's own even so: a coin, a token account that was made
      // with a key of its own, or a program. Only what the System Program owns is a wallet.
      if (there && !there.owner.equals(SystemProgram.programId)) {
        const isCoin = there.data.length === MINT_SIZE || there.data[ACCOUNT_SIZE] === AccountType.Mint;
        return NextResponse.json({ error: isCoin ? "DESTINATION_IS_A_COIN" : "DESTINATION_NOT_A_WALLET", chain }, { status: 400 });
      }
      if (info === null) {
        onChainRaw = 0n; // no token account means nothing has ever landed here
      } else {
        const bal = await connection.getTokenAccountBalance(senderAta, "confirmed");
        onChainRaw = BigInt(bal.value.amount);
      }
    } catch {
      return unreadable();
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
    let destAtaExists: boolean;
    let senderLamports: bigint;
    let latest: Awaited<ReturnType<Connection["getLatestBlockhash"]>>;
    try {
      destAtaExists =
        (await connection.getAccountInfo(destAta, "confirmed")) !== null;
      senderLamports = BigInt(
        await connection.getBalance(senderOwner, "confirmed")
      );
      latest = await connection.getLatestBlockhash("confirmed");
    } catch {
      return unreadable();
    }
    const requiredLamports =
      10_000n + (destAtaExists ? 0n : 2_039_280n); // fee + rent-exempt minimum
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
      return unreadable();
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
    // The exact call we authored. What is handed in signed has to be this one, and
    // stands beside it from then on (OwnBytes, advanceWithdrawal.ts).
    payload = JSON.stringify({
      to: asset.address,
      data,
      value: "0",
      chainId: evmChainId,
    });
    builtMessageHash = createHash("sha256").update(payload).digest("hex");
    // EVM has no blockhash deadline. quoteExpiresAt is the only clock.
    lastValidBlockHeight = null;
  }

  // ── TWO ON ONE KEY: THE LOSER GETS THE WINNER'S ──
  // The look for an earlier one above and this create are two statements, and the work
  // between them (a few RPC round trips) is long enough for the same request, sent again,
  // to pass that look as well. The second one is a replay that came a moment early.
  const withdrawalKeyConflict = async (
    e: unknown
  ): Promise<{ conflict: NextResponse }> => {
    if ((e as { code?: string } | null)?.code !== "P2002") throw e;
    const winner = await prisma.withdrawal.findUnique({
      where: { idempotencyKey: scopedKey },
    });
    // idempotencyKey is the only @unique on Withdrawal (schema.prisma), so a
    // P2002 with no row under this key is a different constraint — rethrow.
    if (!winner) throw e;
    return { conflict: await replay(winner, body.signFirst) };
  };

  const expiresAt = new Date(Date.now() + QUOTE_TTL_MS);
  const data = {
    userId: user.id,
    state: "SIGNING" as const,
    caip2: caip2For(chain),
    asset: asset.address,
    decimals: asset.decimals,
    amountRaw: amountRawToStore(amountMicroUsd, asset.decimals),
    amountMicroUsd,
    destination: canonicalAddress(chain, body.destination),
    destinationAta,
    payload,
    builtMessageHash,
    lastValidBlockHeight,
    quoteExpiresAt: expiresAt,
    idempotencyKey: scopedKey,
  };
  if (rawAmountOf(data) === null) throw new Error("what was built doesn't move the row's dollars");
  const created = await prisma.withdrawal.create({ data }).catch(withdrawalKeyConflict);
  if ("conflict" in created) return created.conflict;
  const row = created;

  // ── RESERVE BEFORE SOMEBODY ELSE CAN SEND IT ──
  // Where the bytes come back to us, that is /submit's, just before it sends them.
  if (!body.signFirst) {
    const lock = await lockForWithdrawal(row);
    if (!lock.ok) {
      // No lock was taken, so there is nothing to release. Roll forward to terminal
      // rather than leaving a signable row behind.
      const going = lock.reason === "ALREADY_ON_ITS_WAY";
      await closeUnreserved(row.id, "FAILED", going ? "ALREADY_ON_ITS_WAY" : "INSUFFICIENT_BALANCE_AT_LOCK");
      if (!going) return NextResponse.json({ error: "INSUFFICIENT_BALANCE" }, { status: 402 });
      // An older page shows these words, and nobody knows yet whether that one went.
      return body.signFirst === undefined
        ? NextResponse.json({ error: "ALREADY_ON_ITS_WAY", detail: "An earlier one isn't settled yet. Try again in 15 minutes." }, { status: 409 })
        : NextResponse.json(answerFor(lock.as));
    }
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

/**
 * The same request again: its answer got lost, or it was sent twice.
 *
 * Signable, it hands back the ORIGINAL bytes, never a rebuild. A rebuild would pick a
 * fresh blockhash, so its message would not match the stored builtMessageHash and /submit
 * would reject the user's own signature. Handed in, it says where that one is. Over, it
 * says so, and the page starts afresh under a new key.
 */
async function replay(w: Withdrawal, signFirst: boolean | undefined): Promise<NextResponse> {
  const stale = (row: Withdrawal) =>
    NextResponse.json({ error: "WITHDRAWAL_STALE_RETRY", ...answerFor(row) }, { status: 409 });

  if (w.state === "SUBMITTED" || w.state === "CONFIRMED") {
    return signFirst === undefined ? stale(w) : NextResponse.json(answerFor(w));
  }
  if (w.state !== "SIGNING") return stale(w);
  if (w.quoteExpiresAt.getTime() < Date.now()) {
    const over = await closeUnreserved(w.id, "EXPIRED", "ABANDONED_BEFORE_SIGNING");
    return stale(over ? { ...w, state: "EXPIRED" } : ((await prisma.withdrawal.findUnique({ where: { id: w.id } })) ?? w));
  }
  // ── AND ONLY IF THE MONEY WAS ACTUALLY RESERVED, WHERE IT HAS TO BE BY NOW ──
  // The row is created BEFORE lockForWithdrawal runs, so one whose reservation broke off
  // stands there with a payload and no lock. Somebody else sends these bytes without
  // another word to us, so they are not handed out then. Reading the LEDGER, not
  // lockTransferId, for the reason withdrawalLockExists documents.
  const chain = chainForCaip2(w.caip2);
  if (!w.payload || !chain || rawAmountOf(w) === null || (!signFirst && !(await withdrawalLockExists(w.id)))) return stale(w);
  return NextResponse.json({
    withdrawalId: w.id,
    chain,
    // From the stored row, never assumed: it was found by its key alone.
    kind: chain === "solana" ? ("solana-tx" as const) : ("evm-tx" as const),
    payload: w.payload,
    expiresAt: w.quoteExpiresAt.toISOString(),
    replayed: true,
  });
}

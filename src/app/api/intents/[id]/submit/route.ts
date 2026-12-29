import { NextResponse } from "next/server";
import { z } from "zod";
import { createHash } from "node:crypto";
import { Connection, VersionedTransaction } from "@solana/web3.js";
import bs58 from "bs58";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { landPaid } from "@/lib/execution/jupiterPaid";
import { chainHead, findLandedByMessageHash } from "@/lib/execution/landedScan";
import { abandonIntent, lockExists } from "@/lib/execution/settlement";
import { orderSide } from "@/lib/execution/orderSide";
import { mainnetRpcUrl } from "@/lib/solana/mainnetRpc";
import { signatureOf } from "@/lib/solana/landSigned";
import { chainForCaip2 } from "@/lib/wallets/chains";

// POST /api/intents/[id]/submit — BROADCAST ONLY. This route never signs.
//
// ══════════════════════════════════════════════════════════════════════════
//  THERE IS NO SIGNING KEY IN THIS FILE, AND THERE MUST NEVER BE ONE.
//  If a future change needs the server to sign, that is a design change to
//  argue for explicitly — not a helper to quietly import here.
// ══════════════════════════════════════════════════════════════════════════
//
// ── "SUBMIT ONLY" IS NOT THE SAME AS "RELAY ANYTHING" ──
// Not signing removes the drain vector on OUR keys. It does not remove the
// need to verify, because accepting a submission MOVES THE LEDGER: it locks
// the user's USD balance against this intent. A route that broadcast whatever
// it was handed would happily lock a balance against a transaction that has
// nothing to do with the quoted trade.
//
// So the binding check is: re-derive the message hash from the submitted bytes
// and require it to equal the hash recorded when the server BUILT the route.
// The message excludes signatures, so it is stable across signing — the client
// can add a signature, and cannot change a single lamport, account or
// instruction without the hash diverging.
//
// Four things are checked before anything is broadcast or the ledger moves:
//   1. the intent belongs to the caller
//   2. the intent is in a state where a submission is meaningful
//   3. the quote has not expired
//   4. the signed bytes carry the SAME message the server built, and carry a
//      real signature from the user's own recorded wallet

/** Jupiter lands the orders it pays for itself, and answers once it knows. */
export const maxDuration = 60;

const BodySchema = z.union([
  /** User-pays path: we broadcast, so we verify the bytes first. */
  z.object({ signedTx: z.string().min(2).max(400_000) }),
  /** Sponsored path: Privy already broadcast. Base58 signature. */
  z.object({ solanaSignature: z.string().min(64).max(96) }),
  /** EVM: the bundler already broadcast. */
  z.object({ evmTxHash: z.string().regex(/^0x[a-fA-F0-9]{64}$/) }),
]);

function hexToBytes(hex: string): Uint8Array {
  const h = hex.startsWith("0x") ? hex.slice(2) : hex;
  if (h.length % 2 !== 0 || /[^0-9a-fA-F]/.test(h)) {
    throw new Error("MALFORMED_HEX");
  }
  const out = new Uint8Array(h.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(h.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

// Module-local on purpose: Next 15's typed-routes check rejects any VALUE
// export from a route.ts that isn't a handler/config field — an exported
// helper here failed every Vercel build with "sha256Hex is not a valid
// Route export field". Type-only exports are fine; value exports are not.
function sha256Hex(bytes: Uint8Array): string {
  return createHash("sha256").update(Buffer.from(bytes)).digest("hex");
}

/** The transaction this submission is about, whichever way it names it. */
function transactionNamed(body: z.infer<typeof BodySchema>): string | undefined {
  if ("solanaSignature" in body) return body.solanaSignature;
  if ("evmTxHash" in body) return body.evmTxHash;
  try {
    return signatureOf(hexToBytes(body.signedTx));
  } catch {
    return undefined;
  }
}

export async function POST(
  req: Request,
  ctx: { params: Promise<{ id: string }> }
) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "UNAUTHENTICATED",
        detail:
          "You need to be signed in to trade." }, { status: 401 });
  }
  const { id } = await ctx.params;

  let parsed: z.infer<typeof BodySchema>;
  try {
    parsed = BodySchema.parse(await req.json());
  } catch {
    return NextResponse.json({ error: "INVALID_BODY",
        detail:
          "That order was malformed and wasn't placed. Nothing was charged." }, { status: 400 });
  }

  const intent = await prisma.crossChainIntent.findUnique({ where: { id } });
  if (!intent || intent.userId !== user.id) {
    // Same answer for "does not exist" and "not yours" — never confirm the
    // existence of another user's intent.
    return NextResponse.json({ error: "NOT_FOUND",
        detail:
          "That order doesn't exist, or isn't yours." }, { status: 404 });
  }
  /** Jupiter's own number for an order it pays the network for. It wrote that
   *  transaction and signs it last, so what comes in here has no id yet. */
  const paidFor = intent.provider === "SIGMA_SOLANA" ? intent.providerOrderId : null;

  // ── ASKED TWICE IS NOT AN ERROR ──
  // The first answer can be lost on its way back. The same transaction for the
  // same order is then the same request, and its answer is the same too.
  if (intent.sourceTxId && (intent.sourceTxId === transactionNamed(parsed) || (paidFor && "signedTx" in parsed))) {
    return NextResponse.json({ txId: intent.sourceTxId });
  }
  if (intent.state !== "SIGNING") {
    return NextResponse.json({ error: "WRONG_STATE",
        detail:
          "That order isn't waiting to be submitted — it may already have been sent, cancelled, or expired.", state: intent.state },
      { status: 409 }
    );
  }
  if (intent.quoteExpiresAt.getTime() < Date.now()) {
    // MUST release the lock. An earlier version wrote EXPIRED directly, which
    // moved the row out of SIGNING — the only state the sweeper selects — so
    // the user's funds stayed committed with no code path able to return them.
    // The message must match what actually happened. abandonIntent refuses
    // while the signed transaction can still land — the quote TTL (90s) and a
    // Solana blockhash (~60-90s) overlap by design, so this is the common
    // case, not a corner. Claiming "your balance was released" when it was not
    // sends the user to look for money that is still correctly locked.
    const released = await abandonIntent(intent, ["SIGNING"], "EXPIRED", "QUOTE_EXPIRED");
    return NextResponse.json({ error: "QUOTE_EXPIRED",
        detail:
          released.ok
            ? "The price expired before this was submitted, so your balance was released. Get a new price to try again."
            : "The price expired before this was submitted. Your balance frees up automatically in about a minute, once the transaction you signed can no longer go through." }, { status: 409 });
  }

  // ── IS THE MONEY ACTUALLY RESERVED? ──
  // Everything above establishes that the CALLER is entitled to submit this
  // intent. None of it establishes that the platform ever took the money.
  // The quote route creates this row before it posts the lock, and its custody
  // preflight can bail out in between; a row that reaches here with no lock
  // would be broadcast, spend real custody, and then settle to nothing, because
  // resolveIntent posts nothing when no lock exists.
  //
  // A SALE reserves nothing, and needs nothing reserved: it spends a coin the
  // user holds in their own wallet, which the ledger never counted.
  //
  // Read the ledger rather than intent.lockTransferId — that column is a
  // denormalised mirror and can be null while the lock is genuinely committed.
  //
  // Safe to refuse — but not by the route this comment used to claim. It said
  // "the row keeps lastValidBlockHeight === null (only the broadcast below
  // stamps it)". This route never writes that column at all, and the cited
  // line range pointed into the EVM branch of advanceWithdrawals rather than
  // sweepAbandoned.
  //
  // The column is stamped ONCE, at row create (intents/quote/route.ts, from
  // `built.lastValidBlockHeight`). An EVM-source build sets it null (relay.ts),
  // so those rows do hit sweepAbandoned's
  // `lastValidBlockHeight === null && !lockExists` branch and close at once as
  // ABANDONED_BEFORE_SIGNING. A SOLANA-source build always stamps a real height
  // (debridge.ts, relay.ts), so that branch never fires for one: the row waits
  // out the height gate, is scanned for a source transaction that landed
  // anyway, and is then released with the same ABANDONED_BEFORE_SIGNING code.
  // Slower, still terminal — provided the landed scan can read the chain, since
  // it defers rather than releasing when it cannot (landedScan.ts).
  //
  // `detail` follows the shape of every sibling refusal in this file, but be
  // aware it is NOT what the user reads today: all three submit paths in
  // useSignAndSubmit.ts (:288, :303, :317) throw `body?.error`, so the string
  // that reaches the UI is the CODE. That is true of QUOTE_EXPIRED and
  // WRONG_STATE too — a pre-existing gap on this route, not something this
  // change introduces, and not something to "fix" here by smuggling prose into
  // the error field.
  if (orderSide(intent) === "buy" && !(await lockExists(intent.id))) {
    return NextResponse.json({ error: "NOT_RESERVED",
        detail:
          "We couldn't confirm your balance was reserved for this order, so it wasn't sent. Nothing was charged — get a new price and try again." },
      { status: 409 }
    );
  }

  // ── Branch on the INTENT'S SELL CHAIN, never on the request body's shape ──
  // An earlier version chose the EVM path with `if ("evmTxHash" in parsed)`,
  // so a caller could POST {evmTxHash:"0x00…"} against a Solana intent and skip
  // the message-hash binding, the signature check and the signer-ownership
  // check entirely — moving the row out of SIGNING (stranding the lock) and
  // poisoning the watcher, which would then feed a non-base58 string to
  // getSignatureStatuses on every tick forever.
  const sellChain = chainForCaip2(intent.sellCaip2);
  const wantsEvm = "evmTxHash" in parsed;
  if (wantsEvm !== (sellChain !== "solana")) {
    return NextResponse.json({ error: "SUBMIT_KIND_MISMATCH",
        detail:
          "That signature is for a different chain than this order. Nothing was broadcast.", sellChain },
      { status: 400 }
    );
  }

  // ── SPONSORED SOLANA: Privy broadcast it; we only record the signature ──
  //
  // ⚠︎ THE PRE-BROADCAST BINDING DOES NOT EXIST ON THIS PATH. We never see the
  // signed bytes, so a client could report a signature belonging to any
  // transaction at all — including someone else's.
  //
  // What makes that safe is that recording a signature settles NOTHING. The
  // watcher re-fetches the landed transaction and compares ITS message hash to
  // `builtMessageHash` before advancing the intent; a mismatch goes to
  // NEEDS_REVIEW rather than FILLED. So the binding is enforced after the
  // fact instead of before, and the lock stays held until it passes.
  if ("solanaSignature" in parsed) {
    // ── REJECT A SIGNATURE THAT CANNOT BE ONE, AT THE DOOR ──
    // The schema only bounds the LENGTH (64..96 chars), so any string in that
    // range was written to sourceTxId. The watcher then failed to base58-decode
    // it and parked the row in NEEDS_REVIEW — an absorbing state with no exit,
    // which holds the user's whole reservation (notional + fee) in USER_LOCKED
    // permanently. That made a self-inflicted, one-request denial of the
    // caller's OWN balance, with nothing to undo it.
    //
    // Deciding it here costs one decode and leaves the row in SIGNING, where
    // the sweeper still releases the lock the moment the blockhash dies. This
    // does NOT make the signature trustworthy — it is still a client claim,
    // still unbound, and the watcher's message-hash binding is still the thing
    // that settles anything.
    let wellFormed = false;
    try {
      wellFormed = bs58.decode(parsed.solanaSignature).length === 64;
    } catch {
      wellFormed = false;
    }
    if (!wellFormed) {
      return NextResponse.json(
        {
          error: "MALFORMED_SIGNATURE",
          detail:
            "That is not a Solana transaction signature. Nothing was recorded " +
            "and the order is still waiting to be submitted.",
        },
        { status: 400 }
      );
    }
    const claimed = await prisma.crossChainIntent.updateMany({
      where: { id, state: "SIGNING" },
      data: {
        state: "SOURCE_SUBMITTED",
        sourceTxId: parsed.solanaSignature,
        failureCode: null,
      },
    });
    if (claimed.count === 0) {
      return NextResponse.json({ error: "WRONG_STATE",
        detail:
          "That order isn't waiting to be submitted — it may already have been sent, cancelled, or expired." }, { status: 409 });
    }
    return NextResponse.json({ txId: parsed.solanaSignature });
  }

  // ── EVM: the bundler already broadcast it. Record the hash. ──
  // There is nothing to verify cryptographically here — the smart wallet and
  // its paymaster submitted the UserOperation, and we were never in that path.
  // The status watcher confirms the operation on chain before any settlement,
  // so a wrong or invented hash cannot settle anything; it only fails to
  // resolve and the intent times out.
  if ("evmTxHash" in parsed) {
    const claimed = await prisma.crossChainIntent.updateMany({
      where: { id, state: "SIGNING" },
      data: { state: "SOURCE_SUBMITTED", sourceTxId: parsed.evmTxHash },
    });
    if (claimed.count === 0) {
      return NextResponse.json({ error: "WRONG_STATE",
        detail:
          "That order isn't waiting to be submitted — it may already have been sent, cancelled, or expired." }, { status: 409 });
    }
    return NextResponse.json({ txId: parsed.evmTxHash });
  }

  // ── SOLANA: verify, then broadcast. Never sign. ──
  let tx: VersionedTransaction;
  try {
    tx = VersionedTransaction.deserialize(hexToBytes(parsed.signedTx));
  } catch {
    return NextResponse.json({ error: "UNPARSEABLE_TX",
        detail:
          "The signed transaction couldn't be read. Nothing was broadcast." }, { status: 400 });
  }

  // (4a) The message must be byte-identical to what we built. `message.serialize()`
  // excludes signatures, so signing does not perturb it.
  const submittedHash = sha256Hex(tx.message.serialize());
  if (!intent.builtMessageHash || submittedHash !== intent.builtMessageHash) {
    console.warn(
      `[intents] ${id}: submitted message hash ${submittedHash.slice(0, 16)} ` +
        `does not match built ${String(intent.builtMessageHash).slice(0, 16)} — refusing`
    );
    return NextResponse.json({ error: "TX_DOES_NOT_MATCH_INTENT",
        detail:
          "The signed transaction doesn't match the order it was quoted for. Nothing was broadcast." }, { status: 400 });
  }

  // (4b) A real signature must be present, from the account the transaction
  // itself designates as the required signer. deBridge builds these with
  // numRequiredSignatures = 1 and the user as both signer and fee payer, so
  // this is the user's own signature over their own funds. Where Jupiter pays,
  // it stands first and has not signed yet, and the user's is the last.
  const required = tx.message.header.numRequiredSignatures;
  const from = paidFor ? required - 1 : 0;
  const signerKeys = tx.message.staticAccountKeys.slice(from, required);
  const signed = tx.signatures
    .slice(from, required)
    .every((sig) => sig.some((b) => b !== 0));
  if (!signed) {
    return NextResponse.json({ error: "TX_NOT_SIGNED",
        detail:
          "That transaction wasn't signed, so there was nothing to broadcast." }, { status: 400 });
  }

  // (4c) The signer must be a wallet WE know belongs to this user. Without
  // this a caller could submit a validly-signed transaction from someone
  // else's wallet and have it settle against their own ledger balance.
  const signerAddresses = signerKeys.map((k) => k.toBase58());
  const owned = await prisma.wallet.findFirst({
    where: {
      userId: user.id,
      caip2: intent.sellCaip2,
      address: { in: signerAddresses },
    },
    select: { id: true },
  });
  if (!owned) {
    return NextResponse.json({ error: "SIGNER_NOT_A_LINKED_WALLET",
        detail:
          "That transaction was signed by a wallet that isn't linked to your account." },
      { status: 403 }
    );
  }

  // Broadcast. `skipPreflight: false` so an obviously-doomed transaction fails
  // here with a useful error instead of silently never landing.
  // ⚠️ MAINNET FIRST. This broadcasts a REAL cross-chain intent, and the
  // ledger's Solana dollar is mainnet USDC (assets.ts) — but `.env` pins
  // SOLANA_RPC_URL at DEVNET for the app's own DEX. Reading that variable
  // first, as this did, sends a live money transaction to the wrong cluster:
  // it either fails confusingly or lands somewhere the ledger cannot see.
  //
  // debridge.ts:65-77 and custodyReader.ts:68-78 already prefer
  // SOLANA_MAINNET_RPC_URL for exactly this reason, each with the reason
  // written out. This route was the one money path that did not, so the
  // preference is now identical across all three.
  // Mainnet only — see @/lib/solana/mainnetRpc. The inline resolver that used
  // to sit here ended `?? SOLANA_RPC_URL ?? NEXT_PUBLIC_SOLANA_RPC_URL`, and
  // .env pins SOLANA_RPC_URL to DEVNET for the app's own DEX. Broadcasting a
  // mainnet-destined transaction there fails on "Blockhash not found" at best.
  const connection = new Connection(mainnetRpcUrl(), "confirmed");

  let signature: string;
  try {
    if (paidFor) {
      const sent = await landPaid(tx, paidFor);
      // No answer, or a no to a second try: it may have landed all the same, and
      // then the wallet's own history has it.
      const out =
        sent && "signature" in sent
          ? sent
          : await chainHead(connection)
              .then((head) => findLandedByMessageHash(connection, signerAddresses, intent, head))
              .catch(() => null);
      if (!out) {
        // Its dollars stay reserved until these bytes can no longer land, like
        // those of every order that was not sent.
        const refused = sent && "refused" in sent ? sent.refused : null;
        console.error(`[intents] ${id} was not landed by Jupiter: ${refused ?? "no answer"}`);
        return NextResponse.json(
          {
            // The second is asked again with the same bytes (postSignedOrder.ts).
            error: refused ? "RAIL_REFUSED" : "BROADCAST_REJECTED",
            detail: refused ?? "The order was handed on and no answer came back.",
            balanceReleased: false,
          },
          { status: 502 }
        );
      }
      signature = out.signature;
    } else {
      signature = await connection.sendRawTransaction(tx.serialize(), {
        skipPreflight: false,
        maxRetries: 3,
      });
    }
  } catch (e) {
    // LOG IT. The detail goes back in the response body, but a 502 in the
    // browser console shows only the status — so the one string that says WHY
    // the chain refused ("Blockhash not found", an InstructionError, a
    // preflight failure) was visible nowhere on the server. Diagnosing the
    // first real broadcast failure meant re-simulating the stored payload by
    // hand; this makes the next one readable straight from the log.
    console.error(`[intents] ${id} broadcast rejected:`, e);
    // MUST release the lock. This is the NORMAL failure for a new user: their
    // Privy wallet holds no SOL, deBridge makes them the fee payer, preflight
    // rejects, and without this their balance stayed committed forever — and
    // every retry committed more of it until the account was unusable.
    // Gated too, and for a reason that is easy to miss: a rejection is not
    // proof the transaction is dead. A lagging node, a transient RPC error or
    // a "Blockhash not found" all leave bytes the user already holds and can
    // simply re-broadcast. Only positive on-chain evidence of failure (see the
    // SOURCE_TX_REVERTED bypass in intent-watcher.ts) justifies releasing
    // early. If it refuses, the row stays SIGNING and the sweeper releases it
    // once the quote lapses AND the height passes, so nothing is stranded.
    const released = await abandonIntent(intent, ["SIGNING"], "FAILED", "BROADCAST_REJECTED");
    return NextResponse.json(
      {
        error: "BROADCAST_REJECTED",
        detail: String(e).slice(0, 300),
        balanceReleased: released.ok,
      },
      { status: 502 }
    );
  }

  // Guarded: the sweeper may have expired this row during the seconds the
  // broadcast took. Overwriting EXPIRED with SOURCE_SUBMITTED would resurrect
  // an intent whose lock had already been released — a live on-chain trade
  // backed by nothing.
  const claimed = await prisma.crossChainIntent.updateMany({
    where: { id, state: "SIGNING" },
    data: { state: "SOURCE_SUBMITTED", sourceTxId: signature },
  });
  if (claimed.count === 0) {
    // Its owner can ask about the order while this broadcast is still out
    // (POST /api/intents/[id]), and that records the very same transaction.
    const now = await prisma.crossChainIntent.findUnique({ where: { id }, select: { sourceTxId: true } });
    if (now?.sourceTxId === signature) return NextResponse.json({ txId: signature });
    console.error(
      `[intents] ${id} was broadcast as ${signature} but the row is no longer ` +
        `SIGNING — it was resolved concurrently. The trade IS live on chain ` +
        `with no lock held. Needs operator reconciliation.`
    );
    await prisma.crossChainIntent.updateMany({
      where: { id },
      data: { sourceTxId: signature, failureCode: "BROADCAST_AFTER_RESOLVE" },
    });
    return NextResponse.json({ error: "RESOLVED_CONCURRENTLY",
        detail:
          "That order was already resolved. Nothing further was charged.", txId: signature },
      { status: 409 }
    );
  }

  return NextResponse.json({ txId: signature });
}

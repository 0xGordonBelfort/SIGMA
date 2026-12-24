import { NextResponse } from "next/server";
import type { IntentState } from "@prisma/client";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { CHAINS, chainForCaip2 } from "@/lib/wallets/chains";
import { Connection } from "@solana/web3.js";
import bs58 from "bs58";
import { mainnetRpcUrl } from "@/lib/solana/mainnetRpc";
import { askChain } from "@/lib/solana/landSigned";

// GET /api/intents/[id] — what happened to my order?
//
// ══════════════════════════════════════════════════════════════════════════
//  WHY A UI CANNOT USE THE RAW STATE
// ══════════════════════════════════════════════════════════════════════════
// /submit returns a txId at BROADCAST time and leaves the row in
// SOURCE_SUBMITTED. Everything after that — the bridge filling, the tokens
// landing, a partial, a refund — is resolved minutes later by a Node sidecar
// (scripts/intent-watcher.ts). Without this endpoint the UI's last word on a
// trade is "sent", and a user never learns whether they got what they paid for.
//
// The twelve internal states exist for the settlement machine, not for people.
// Several are indistinguishable to a user (SOURCE_SUBMITTED vs SOURCE_CONFIRMED
// vs BRIDGE_PENDING are all "it's on its way"), and a UI that switched on them
// would have to be updated every time the state machine grows. So this maps them
// to a small phase vocabulary and — more importantly — answers the only question
// a poller actually has: should I ask again?

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** What a person would say is happening. */
type Phase =
  | "awaiting_signature"
  | "sent"
  | "bridging"
  | "filled"
  | "stuck"
  | "refunded"
  | "cancelled"
  | "failed"
  | "under_review";

const PHASE: Record<IntentState, Phase> = {
  QUOTED: "awaiting_signature",
  SIGNING: "awaiting_signature",
  SOURCE_SUBMITTED: "sent",
  SOURCE_CONFIRMED: "sent",
  BRIDGE_PENDING: "bridging",
  DEST_PENDING: "bridging",
  FILLED: "filled",
  PARTIAL: "stuck",
  REFUNDED: "refunded",
  EXPIRED: "cancelled",
  FAILED: "failed",
  NEEDS_REVIEW: "under_review",
};

/** Nothing further will change on its own. The poller can stop. */
const TERMINAL: ReadonlySet<Phase> = new Set<Phase>([
  "filled",
  "stuck",
  "refunded",
  "cancelled",
  "failed",
  "under_review",
]);

/** One sentence for the user, per phase. Written here rather than in the UI so
 *  every surface says the same thing about the same state. */
function say(phase: Phase, chainLabel: string): string {
  switch (phase) {
    case "awaiting_signature":
      return "Waiting for you to confirm. Your balance is reserved until you do, or until the quote expires.";
    case "sent":
      return "Sent. Waiting for the network to confirm it.";
    case "bridging":
      return `On its way to ${chainLabel}. This usually takes seconds.`;
    case "filled":
      return `Done — your tokens are on ${chainLabel}.`;
    case "stuck":
      return `It bridged, but the final swap didn't run, so you're holding something else on ${chainLabel}. You can sell it back to your balance.`;
    case "refunded":
      return "The order was returned and your balance is back to where it was.";
    case "cancelled":
      return "Cancelled. Your balance was released and nothing was charged.";
    case "failed":
      return "This order didn't go through. Nothing further is charged.";
    case "under_review":
      return "This one failed in a way we're still investigating. Nothing further is charged.";
  }
}

/** A Solana transaction id, or null for anything that cannot be one. */
function asSignature(v: string | null): string | null {
  try {
    return v && bs58.decode(v).length === 64 ? v : null;
  } catch {
    return null;
  }
}

export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "UNAUTHENTICATED", detail: "You need to be signed in." }, { status: 401 });
  }
  const { id } = await params;

  const intent = await prisma.crossChainIntent.findUnique({
    where: { id },
    select: {
      id: true, userId: true, state: true, createdAt: true, terminalAt: true,
      quoteExpiresAt: true, failureCode: true,
      sellCaip2: true,
      buyCaip2: true, buyToken: true, buyDecimals: true, buyFilledRaw: true,
      notionalMicroUsd: true, feeMicroUsd: true,
      sourceTxId: true, destTxId: true, lastValidBlockHeight: true,
      strandedCaip2: true, strandedToken: true, strandedRaw: true,
    },
  });

  // Ownership before anything else. A guessed id must not reveal that an intent
  // exists, let alone its amount — same reasoning as the cancel route.
  if (!intent || intent.userId !== user.id) {
    return NextResponse.json({ error: "NOT_FOUND", detail: "That order doesn't exist, or isn't yours." }, { status: 404 });
  }

  let phase = PHASE[intent.state];
  const buyChain = chainForCaip2(intent.buyCaip2);
  const chainLabel = buyChain ? CHAINS[buyChain].label : "the destination chain";

  // ── A SAME-CHAIN SWAP IS DONE WHEN ITS TRANSACTION IS ──
  // A Solana stock buy (USDC -> xStock on Solana) is ONE atomic transaction:
  // once it is confirmed without error the user holds the stock, whatever the
  // ledger sidecar has or has not caught up to (it settles the books on its
  // own tick, from Relay's status, and owns every state change). So while the
  // row still reads "sent"/"bridging", ask the chain directly — READ-ONLY,
  // nothing here writes — and tell the person what is true: done, or did not
  // go through. "On its way to Solana" would be false for a swap that never
  // left it.
  //
  // DID NOT GO THROUGH INCLUDES NEVER LANDED. The network can drop a
  // transaction. Once the chain is past the last block it could be in, it
  // cannot arrive any more, and that is an answer too (askChain).
  //
  // While the row is still waiting for a transaction, the one its owner signed
  // is asked about: they know its id from the signed bytes, and name it here
  // when the answer to /submit was lost on the way. Reading by it settles
  // nothing and moves nothing; the row's own states stay the watcher's.
  const sameChainSolana =
    intent.sellCaip2 === intent.buyCaip2 && buyChain === "solana";
  const sourceTx =
    phase === "sent" || phase === "bridging"
      ? intent.sourceTxId
      : phase === "awaiting_signature"
        ? asSignature(new URL(req.url).searchParams.get("signature"))
        : null;
  let onChain: "confirmed" | "failed" | "never_landed" | null = null;
  if (sameChainSolana && sourceTx) {
    try {
      const conn = new Connection(mainnetRpcUrl(), "confirmed");
      const lastBlock = intent.lastValidBlockHeight;
      const told = await askChain(conn, sourceTx, lastBlock === null ? Infinity : Number(lastBlock));
      if (told) onChain = !told.landed ? "never_landed" : told.err ? "failed" : "confirmed";
    } catch {
      // Could not ask. Not an answer — the phase stays what the row says.
    }
    if (onChain === "confirmed") phase = "filled";
    if (onChain === "failed" || onChain === "never_landed") phase = "failed";
  }
  const terminal = TERMINAL.has(phase);

  // ── A POLLING HINT, SO THE UI DOES NOT HAVE TO GUESS ──
  // The bridge settles in seconds but the watcher ticks on its own schedule, so
  // a fixed interval is either wasteful or slow. Terminal rows never need
  // another request at all, and saying so is what stops a UI polling forever.
  const pollAfterMs = terminal
    ? null
    : phase === "awaiting_signature"
      ? 2_000
      : phase === "sent"
        ? 2_000
        : 3_000;

  return NextResponse.json({
    id: intent.id,
    phase,
    terminal,
    detail: say(phase, chainLabel),
    /** The raw state, for logs and support — a UI should switch on `phase`. */
    state: intent.state,
    /** Same-chain swaps only: what the chain itself said about the source
     *  transaction when `phase` was derived from it rather than from the row
     *  (the books settle on the sidecar's tick). Null everywhere else. */
    onChain,
    failureCode: intent.failureCode,
    pollAfterMs,

    spentMicroUsd: intent.notionalMicroUsd.toString(),
    feeMicroUsd: intent.feeMicroUsd.toString(),

    buy: {
      chain: buyChain,
      chainLabel,
      token: intent.buyToken,
      decimals: intent.buyDecimals,
      /** What actually landed. Null until the watcher resolves the fill — NOT
       *  zero, which would read as "you received nothing". */
      filledRaw: intent.buyFilledRaw?.toString() ?? null,
    },

    /** Present only on a PARTIAL: what the user is holding instead, and where. */
    stranded:
      intent.state === "PARTIAL"
        ? {
            chain: intent.strandedCaip2 ? chainForCaip2(intent.strandedCaip2) : null,
            token: intent.strandedToken,
            raw: intent.strandedRaw?.toString() ?? null,
          }
        : null,

    tx: { source: intent.sourceTxId, destination: intent.destTxId },

    createdAt: intent.createdAt.toISOString(),
    /** Only meaningful while awaiting a signature — after that the lock is gone. */
    expiresAt:
      phase === "awaiting_signature" ? intent.quoteExpiresAt.toISOString() : null,
    terminalAt: intent.terminalAt?.toISOString() ?? null,
  });
}

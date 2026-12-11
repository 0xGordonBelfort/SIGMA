import { NextResponse } from "next/server";
import { z } from "zod";
import { Connection, VersionedTransaction } from "@solana/web3.js";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { rateLimit, rateLimited } from "@/lib/rateLimit";
import { caip2For } from "@/lib/wallets/chains";
import { mainnetRpcUrl } from "@/lib/solana/mainnetRpc";
import {
  linkedBuyKey,
  linkedSignatureProblem,
  messageHashHex,
  readLinkedBuyBinding,
} from "@/lib/wallets/linkedBuy";

// POST /api/wallets/linked-buy/submit — relay a linked wallet's signed stock
// buy, and nothing else.
//
// The ledger rail's /api/intents/[id]/submit binds to a CrossChainIntent row
// and refuses without a ledger lock (NOT_RESERVED); a linked wallet's buy has
// neither. Its binding is the MAC'd token the quote handed back
// (src/lib/wallets/linkedBuy.ts): this route broadcasts only a transaction
// whose message hashes to the one Sigma built — Sigma's fee leg included —
// signed by the wallet the binding names, for the user it names, before it
// expires. Nothing is locked, posted or stored.

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const BodySchema = z.object({
  /** The signed VersionedTransaction, hex (an optional 0x prefix). */
  signedTx: z.string().min(2).max(4096),
  binding: z.string().min(10).max(2048),
});

export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "UNAUTHENTICATED", detail: "You need to be signed in to trade." }, { status: 401 });
  }
  const rl = rateLimit(`linked-buy:submit:${user.id}`, { max: 20, windowMs: 60_000 });
  if (!rl.ok) return rateLimited(rl.retryAfterMs);

  let body: z.infer<typeof BodySchema>;
  try {
    body = BodySchema.parse(await req.json());
  } catch {
    return NextResponse.json({ error: "INVALID_BODY", detail: "That order was malformed. Nothing was sent." }, { status: 400 });
  }
  const key = linkedBuyKey();
  if (!key) {
    return NextResponse.json(
      { error: "LINKED_BUY_UNAVAILABLE", detail: "Couldn't verify that order just now. Nothing was sent." },
      { status: 503 }
    );
  }
  const b = readLinkedBuyBinding(body.binding, key);
  if (!b || b.u !== user.id) {
    return NextResponse.json(
      { error: "BINDING_INVALID", detail: "That order couldn't be verified. Nothing was sent — try again." },
      { status: 403 }
    );
  }
  if (Date.now() > b.x) {
    return NextResponse.json(
      { error: "QUOTE_EXPIRED", detail: "That price expired before the order was signed. Nothing was sent — try again." },
      { status: 409 }
    );
  }

  const hex = body.signedTx.startsWith("0x") ? body.signedTx.slice(2) : body.signedTx;
  let tx: VersionedTransaction;
  try {
    // Validate before decoding: Buffer.from(_, "hex") stops silently at the
    // first non-hex character instead of throwing.
    if (hex.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(hex)) throw new Error("not hex");
    tx = VersionedTransaction.deserialize(new Uint8Array(Buffer.from(hex, "hex")));
  } catch {
    return NextResponse.json({ error: "UNPARSEABLE_TX", detail: "The signed transaction couldn't be read. Nothing was sent." }, { status: 400 });
  }

  // The exact message Sigma built — fee leg included. Signing does not change
  // the message, so any other bytes (the leg stripped, an amount changed, a
  // different route) hash differently and are refused.
  if (messageHashHex(tx.message.serialize()) !== b.h) {
    console.warn(`[linked-buy] submit for ${b.a.slice(0, 4)}…: message does not match the binding — refused`);
    return NextResponse.json(
      { error: "TX_DOES_NOT_MATCH", detail: "The signed transaction isn't the order that was priced. Nothing was sent." },
      { status: 400 }
    );
  }
  const sigProblem = linkedSignatureProblem(tx, b.a);
  if (sigProblem) {
    return NextResponse.json(
      { error: "TX_NOT_SIGNED", detail: "That transaction isn't signed by the connected wallet. Nothing was sent.", reason: sigProblem },
      { status: 400 }
    );
  }
  // Still this user's linked wallet (the binding is minutes old at most).
  const linked = await prisma.wallet.findFirst({
    where: { userId: user.id, provider: "EXTERNAL", caip2: caip2For("solana"), address: b.a },
    select: { id: true },
  });
  if (!linked) {
    return NextResponse.json(
      { error: "NOT_A_LINKED_WALLET", detail: "That wallet isn't connected to your account. Nothing was sent." },
      { status: 403 }
    );
  }

  // Mainnet only (@/lib/solana/mainnetRpc): the stock rail is mainnet USDC.
  const connection = new Connection(mainnetRpcUrl(), "confirmed");
  let signature: string;
  try {
    signature = await connection.sendRawTransaction(tx.serialize(), { skipPreflight: false, maxRetries: 3 });
  } catch (e) {
    console.error(`[linked-buy] broadcast rejected for ${b.a.slice(0, 4)}…:`, e);
    return NextResponse.json(
      { error: "BROADCAST_REJECTED", detail: "The network refused that order, so nothing was sent.", reason: String(e).slice(0, 300) },
      { status: 502 }
    );
  }
  console.info(
    `[linked-buy] sent ${signature} from ${b.a.slice(0, 4)}…${b.a.slice(-4)}: mint ${b.m} notional ${b.n} fee ${b.f} (on chain)`
  );
  return NextResponse.json({ txId: signature }, { headers: { "cache-control": "no-store" } });
}

import { NextResponse } from "next/server";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { getCurrentUser } from "@/lib/auth";
import { rateLimit, rateLimited } from "@/lib/rateLimit";
import {
  buildLinkMessage,
  isLinkChainId,
  linkExpiresAt,
  normalizeLinkAddress,
} from "@/lib/wallets/externalLink";

// POST /api/wallets/link/challenge: the message an external wallet signs to
// be linked to the signed-in account (Phantom and Backpack on Solana,
// MetaMask on EVM).
//
// Nothing is stored. The message is built from this session (user id and
// handle), this request's origin and this server's clock, and
// POST /api/wallets/link REBUILDS it the same way when the signature comes
// back. So the client cannot alter any field it does not also get signed,
// and the server never has to trust a message the client returns. See
// src/lib/wallets/externalLink.ts.

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const BodySchema = z.object({
  chainType: z.enum(["solana", "ethereum"]),
  address: z.string().min(32).max(64),
  /** EIP-155 chain id the EVM wallet reported. Required for EVM. */
  chainId: z.number().optional(),
});

export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  }

  const limited = rateLimit(`wallet-link-challenge:${user.id}`, {
    max: 20,
    windowMs: 60_000,
  });
  if (!limited.ok) return rateLimited(limited.retryAfterMs);

  let body: z.infer<typeof BodySchema>;
  try {
    body = BodySchema.parse(await req.json());
  } catch {
    return NextResponse.json({ error: "INVALID_BODY" }, { status: 400 });
  }

  const address = normalizeLinkAddress(body.chainType, body.address);
  if (!address) {
    return NextResponse.json({ error: "INVALID_ADDRESS" }, { status: 400 });
  }
  const chainId = body.chainType === "ethereum" ? body.chainId : 1;
  if (!isLinkChainId(chainId)) {
    return NextResponse.json({ error: "INVALID_CHAIN_ID" }, { status: 400 });
  }

  const origin = new URL(req.url);
  const nonce = randomBytes(16).toString("hex");
  const issuedAt = new Date().toISOString();
  const message = buildLinkMessage({
    chainType: body.chainType,
    address,
    chainId,
    domain: origin.host,
    uri: origin.origin,
    userId: user.id,
    handle: user.username,
    nonce,
    issuedAt,
  });

  return NextResponse.json(
    { message, nonce, issuedAt, expiresAt: linkExpiresAt(issuedAt) },
    { headers: { "cache-control": "no-store" } }
  );
}

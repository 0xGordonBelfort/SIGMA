import { NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import {
  buildSellToStable,
  NoDexError,
  NoPoolError,
} from "@/lib/execution/sameChainSwap";
import {
  caip2For,
  isNativeEvmToken,
  isValidAddressFor,
  SIGMA_CHAINS,
  type SigmaChain,
} from "@/lib/wallets/chains";

// POST /api/positions/sell — price and build a same-chain sell into the USD
// balance. Returns CALLDATA ONLY. Nothing is signed and nothing is broadcast.
//
// ══════════════════════════════════════════════════════════════════════════
//  THIS ROUTE DOES NOT TOUCH THE LEDGER, AND MUST NOT.
// ══════════════════════════════════════════════════════════════════════════
// The user is selling a token they hold ON CHAIN. Nothing is being spent from
// their USD balance, so there is nothing to lock and nothing to settle. The
// proceeds arrive as the chain's stablecoin in their own wallet, and the
// deposit watcher credits them exactly as it credits any other deposit — the
// same path that credited $5.104766 unprompted after a manual swap.
//
// That is deliberate, not a shortcut: a lock here would have to be released by
// something, and there is no ledger event to hang it on. Letting the existing,
// proven deposit path do the crediting keeps ONE way money enters the ledger.
//
// The consequence, which the UI must state: proceeds are not instant. They
// appear when the watcher sees them, and on an EVM chain that means after
// finality (USER_PENDING first, then USER_AVAILABLE).

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const BodySchema = z.object({
  chain: z.enum(SIGMA_CHAINS as unknown as [SigmaChain, ...SigmaChain[]]),
  token: z.string().min(4).max(64),
  /** Raw units. Omit to sell the whole position. */
  amountInRaw: z.string().regex(/^[0-9]+$/).optional(),
  /** Basis points. Clamped server-side — a client may request, not decide. */
  slippageBps: z.number().int().min(10).max(1000).optional(),
});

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

  if (!isValidAddressFor(body.chain, body.token)) {
    return NextResponse.json({ error: "INVALID_TOKEN_ADDRESS" }, { status: 400 });
  }

  // Refuse the gas token here as well as in the UI. The client already hides
  // the button, but a route that only trusts its own UI is not a guard — and
  // the failure this prevents is the user having no way to move anything.
  if (isNativeEvmToken(body.token)) {
    return NextResponse.json(
      {
        error: "NATIVE_NOT_SELLABLE",
        detail: "That is the gas token — selling it would leave nothing to pay fees with.",
      },
      { status: 409 }
    );
  }

  // The seller is the user's own wallet on that chain. Never taken from the
  // request: an attacker-supplied owner would let someone build a swap that
  // drains a wallet they do not control, if they could get it signed.
  const wallet = await prisma.wallet.findFirst({
    where: { userId: user.id, caip2: caip2For(body.chain), isPrimary: true },
    select: { address: true },
  });
  if (!wallet) {
    return NextResponse.json(
      { error: "NO_WALLET_ON_CHAIN", chain: body.chain },
      { status: 409 }
    );
  }

  try {
    const quote = await buildSellToStable({
      chain: body.chain,
      owner: wallet.address as `0x${string}`,
      token: body.token.toLowerCase() as `0x${string}`,
      amountInRaw: body.amountInRaw ? BigInt(body.amountInRaw) : undefined,
      slippageBps: body.slippageBps,
    });
    return NextResponse.json({ ...quote, owner: wallet.address });
  } catch (e) {
    if (e instanceof NoDexError) {
      return NextResponse.json(
        { error: "NO_DEX_ON_CHAIN", detail: e.message },
        { status: 409 }
      );
    }
    if (e instanceof NoPoolError) {
      return NextResponse.json(
        { error: "NO_POOL", detail: e.message },
        { status: 409 }
      );
    }
    console.error("[positions/sell] quote failed:", e);
    return NextResponse.json(
      { error: "QUOTE_FAILED", detail: String(e).slice(0, 300) },
      { status: 502 }
    );
  }
}

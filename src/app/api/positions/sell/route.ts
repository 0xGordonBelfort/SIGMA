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
  CHAINS,
  isNativeEvmToken,
  isValidAddressFor,
  SIGMA_CHAINS,
  type SigmaChain,
} from "@/lib/wallets/chains";
import { MAX_SLIPPAGE_BPS } from "@/lib/trading/slippage";
import { crossChainTradingRefusal } from "@/lib/execution/crossChainGate";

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
  slippageBps: z.number().int().min(10).max(MAX_SLIPPAGE_BPS).optional(),
});

export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  }

  const gated = crossChainTradingRefusal();
  if (gated) return gated;

  let body: z.infer<typeof BodySchema>;
  try {
    body = BodySchema.parse(await req.json());
  } catch {
    return NextResponse.json({ error: "INVALID_BODY" }, { status: 400 });
  }

  // ══════════════════════════════════════════════════════════════════════
  //  A SELL IS ONLY AN EXIT IF SOMETHING CREDITS THE PROCEEDS.
  // ══════════════════════════════════════════════════════════════════════
  // This route deliberately never touches the ledger (see the header): the
  // stablecoin lands in the user's own wallet and the DEPOSIT WATCHER credits
  // it. That second half does not exist on a chain the watcher does not scan.
  // hyperevm is moneyEnabled — buyable, and positions on it are real — but is
  // deliberately outside DEPOSIT_CHAINS, so this swap would convert a visible
  // token into dollars the balance never learns about. The watcher cold-starts
  // 1,000 blocks back (~16 min on 999), so enabling the chain later does not
  // credit them retroactively either.
  //
  // Failure direction, stated: refusing costs a WAIT — the position is
  // untouched and sellable the moment the chain is watched. Allowing it costs
  // the money. The registry flag, not this route, is the place to change it.
  if (!CHAINS[body.chain].depositsWatched) {
    return NextResponse.json(
      {
        error: "CHAIN_NOT_DEPOSIT_WATCHED",
        chain: body.chain,
        detail:
          `Selling on ${CHAINS[body.chain].label} is paused: proceeds there ` +
          `can't be credited to your balance yet, so the swap would leave the ` +
          `dollars stranded. Your position is untouched.`,
      },
      { status: 409 }
    );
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
  //
  // PRIMARY ONLY — and that disagrees with GET /api/positions, which falls back
  // to any wallet on the chain (`onChain.find(w => w.isPrimary) ?? onChain[0]`)
  // so a holding is disclosed rather than dropped. In the one state where they
  // differ — wallets on the chain but none primary, reachable when
  // api/wallets/link's create commits and its separate promote UPDATE does not —
  // the list offers Sell and this route refuses it.
  //
  // The refusal stays: nothing is built and nothing is signed. But NOT for the
  // reason this comment used to give. It said a fallback "would not even help,
  // because the client signs from its own first linked EVM wallet rather than
  // the owner this route returns" — and the same change that wrote that
  // sentence rewrote the client to do the opposite. useSellPosition now matches
  // `q.owner` against the linked wallets and refuses to sign when none matches
  // (see "SIGN FROM THE WALLET THE SERVER BUILT FOR" in
  // src/lib/execution/usePositions.ts). The `owner` this route returns IS the
  // address that signs, so a fallback here would in fact be signable.
  //
  // Keeping the refusal is therefore a CHOICE, not a consequence: it is the
  // conservative half of the divergence, and it costs the user a relink rather
  // than a signature. Closing the divergence means making both sides pick the
  // same wallet — change this query and the `find(isPrimary) ?? onChain[0]` in
  // api/positions/route.ts in one commit, or neither.
  //
  // What was actually broken is the message — the client renders
  // `detail ?? error` verbatim, and "NO_WALLET_ON_CHAIN" is not something to
  // show a person.
  const wallet = await prisma.wallet.findFirst({
    where: { userId: user.id, caip2: caip2For(body.chain), isPrimary: true },
    select: { address: true },
  });
  if (!wallet) {
    return NextResponse.json(
      {
        error: "NO_WALLET_ON_CHAIN",
        chain: body.chain,
        detail:
          `No ${CHAINS[body.chain].label} wallet is set as your primary one, so ` +
          `there is nothing to build this sell from. Your position is untouched — ` +
          `relink your wallet and try again.`,
      },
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

// POST /api/predictions/escrow/resolve
//
// Mirrors an on-chain lifecycle step of a parimutuel market. Somebody lands a
// `propose` / `dispute` / `finalize` / `adjudicate` / `resolve` / `void_expired`
// in their wallet, then calls this with { escrowAddress, signature }. We re-read
// the Market PDA (source of truth) and mirror the state it reports into the DB
// so the card reflects it. Nothing financial is trusted from the request body:
// status, proposal block, winner, pools and the fee total are decoded from the
// Market account, and the signature is REQUIRED and has to reference a
// successful escrow instruction consistent with that state, on THIS market.
//
// Since the optimistic oracle, "not Open" no longer means "settled": the chain
// walks Open → Proposed → (Disputed) → Resolved | Voided, and only the last two
// are terminal. See the status table below.

import { NextResponse } from "next/server";
import { Connection, PublicKey } from "@solana/web3.js";
import { requireUser } from "@/lib/auth";
import { isAdminUser } from "@/lib/admin";
import { prisma } from "@/lib/prisma";
import {
  CHALLENGE_WINDOW_SECS,
  decodeMarket,
  fetchConfig,
  MarketStatus,
  WinningSide,
} from "@/lib/escrow/programs";
import { verifyEscrowTxTouches } from "@/lib/escrow/verifyTx";
import { rateLimit, rateLimited } from "@/lib/rateLimit";
import { SOLANA_RPC_URL } from "@/lib/solanaConfig";

// Server-only override first, else the centralized network-aware endpoint.
// NOT a hardcoded cluster: a deployment that sets only the NEXT_PUBLIC_* vars
// would otherwise have hosts resolving on the configured cluster while this
// route read the Market PDA (and verified their signature) on public devnet.
const RPC = process.env.SOLANA_RPC_URL || SOLANA_RPC_URL;

export async function POST(req: Request) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  // Each accepted POST costs two RPC round-trips (Market + Config) plus a tx
  // fetch, and settles every losing bet on the market. A host resolves a
  // handful of markets an hour — requireUser alone is NOT a rate limit. This
  // matters more now that the route is open to any authenticated caller (see
  // the gate note below): the rate limit is what bounds that.
  const gate = rateLimit(`escrow:resolve:${user.id}`, {
    max: 30,
    windowMs: 10 * 60 * 1000,
  });
  if (!gate.ok) return rateLimited(gate.retryAfterMs);

  let body: Record<string, unknown>;
  try {
    body = ((await req.json()) ?? {}) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "INVALID_JSON" }, { status: 400 });
  }

  const escrowAddress =
    typeof body.escrowAddress === "string" ? body.escrowAddress : "";
  const signature = typeof body.signature === "string" ? body.signature : null;
  let marketPda: PublicKey;
  try {
    marketPda = new PublicKey(escrowAddress);
  } catch {
    return NextResponse.json({ error: "BAD_ESCROW_ADDRESS" }, { status: 400 });
  }
  // Required, not optional: an omitted signature used to skip verification
  // entirely (see the check below), so the resolveTxHash column could be left
  // blank by anyone able to reach a resolved market. Mirrors the bets route.
  if (!signature) {
    return NextResponse.json({ error: "SIGNATURE_REQUIRED" }, { status: 400 });
  }

  const market = await prisma.predictionMarket.findUnique({
    where: { escrowAddress },
    select: { id: true, platformFeeBps: true, creatorFeeBps: true },
  });
  if (!market) {
    return NextResponse.json({ error: "MARKET_NOT_FOUND" }, { status: 404 });
  }

  // Re-read on-chain (authoritative) — only mirror once the program says so.
  // Config comes along for the fee split below. Fail closed on RPC errors.
  const connection = new Connection(RPC, "confirmed");
  let acc, config;
  try {
    [acc, config] = await Promise.all([
      connection.getAccountInfo(marketPda, "confirmed"),
      fetchConfig(connection),
    ]);
  } catch {
    return NextResponse.json(
      { error: "VERIFICATION_UNAVAILABLE" },
      { status: 502 }
    );
  }
  const m = acc ? decodeMarket(acc.data) : null;
  if (!m) {
    return NextResponse.json({ error: "MARKET_DECODE_FAILED" }, { status: 502 });
  }

  // NO on-chain-resolver gate. It used to demand that the caller's wallets
  // match m.resolver / m.creator (admins excepted), which the optimistic
  // oracle makes wrong: `propose`, `dispute` and `finalize` are permissionless
  // on-chain, so the wallets whose transactions are now worth mirroring are
  // precisely the ones that gate rejected — every third-party proposal or
  // challenge 403'd and the market sat stale until the cron swept it.
  //
  // Dropping it does not reopen the hole, because the gate was never what made
  // this safe. Those two things are kept exactly as they were:
  //   • the Market PDA is re-read above and EVERY value written below is
  //     decoded from it — a caller can only ask us to copy what the chain
  //     already says, never to assert something it doesn't;
  //   • `signature` is mandatory and must reference a successful escrow
  //     instruction CONSISTENT with that state, on THIS market.
  // Plus requireUser + the rate limit to bound the RPC cost.
  //
  // The one genuinely caller-specific write — `resolverId`, the "who settled
  // this" audit stamp — stays gated below: a stranger mirroring someone else's
  // crank must not be credited as the resolver.
  const myWallets = [user.embeddedWalletAddress, user.walletAddress].filter(
    (w): w is string => typeof w === "string" && w.length > 0
  );
  const isSettlementParty =
    myWallets.includes(m.resolver.toBase58()) ||
    myWallets.includes(m.creator.toBase58()) ||
    myWallets.includes(m.proposer.toBase58()) ||
    isAdminUser(user);

  // Chain status → mirror. The u8 values MOVED when the optimistic oracle
  // landed (1/2 are now Proposed/Disputed; Resolved/Voided shifted to 3/4), so
  // the old "anything that isn't OPEN is settled" shortcut would mark a market
  // that has merely been ASSERTED as RESOLVED — banking fees that were never
  // charged and marking the losing side's bets LOST hours before anyone could
  // dispute the claim.
  //
  //   chain              DB status    settles bets?  writes
  //   ─────────────────  ───────────  ─────────────  ────────────────────────
  //   0 OPEN             (409)        no             nothing
  //   1 PROPOSED         PROPOSED     no             proposal block + pools
  //   2 DISPUTED         DISPUTED     no             + disputerAddress
  //   3 RESOLVED         RESOLVED     yes (losers)   winner + fees + resolvedAt
  //   4 VOIDED           CANCELLED    no (refunds)   voided + resolvedAt
  if (m.status === MarketStatus.OPEN) {
    return NextResponse.json(
      {
        error: "NOT_RESOLVED_ONCHAIN",
        message: "Market is still open on-chain — no outcome proposed yet.",
      },
      { status: 409 }
    );
  }
  if (
    m.status !== MarketStatus.PROPOSED &&
    m.status !== MarketStatus.DISPUTED &&
    m.status !== MarketStatus.RESOLVED &&
    m.status !== MarketStatus.VOIDED
  ) {
    // A status this build doesn't know = the program moved ahead of the app.
    // Refuse rather than guess at a mapping that could settle bets.
    return NextResponse.json(
      {
        error: "UNKNOWN_ONCHAIN_STATUS",
        message: `Market reports on-chain status ${m.status}, which this build cannot mirror.`,
      },
      { status: 502 }
    );
  }

  const proposed = m.status === MarketStatus.PROPOSED;
  const disputed = m.status === MarketStatus.DISPUTED;
  const voided = m.status === MarketStatus.VOIDED;
  const resolved = m.status === MarketStatus.RESOLVED;
  const terminal = resolved || voided;

  // The signature is proof-of-touch (and, for terminal states, the Solscan
  // link stored in resolveTxHash) — it must not be forgeable, so it has to
  // reference an escrow instruction that could actually have produced the
  // state we just read. Terminal states require a SETTLING instruction: a
  // `propose` signature must never end up stored as the resolve tx hash.
  const expectedIx = proposed
    ? (["propose"] as const)
    : disputed
      ? // A mirror can lag a step behind (propose landed, dispute followed
        // before this call); nothing from the tx is stored for this state.
        (["dispute", "propose"] as const)
      : resolved
        ? (["finalize", "adjudicate", "resolve"] as const)
        : (["finalize", "adjudicate", "resolve", "void_expired"] as const);
  const check = await verifyEscrowTxTouches(
    connection,
    signature,
    [...expectedIx],
    [marketPda]
  );
  if (!check.ok) {
    return NextResponse.json(
      { error: check.error, message: check.message },
      { status: check.status }
    );
  }

  // `winningSide` is the SETTLED winner and stays null until the market is
  // terminal — `proposedSide` below is the (still challengeable) assertion.
  // The program leaves winning_side = None on a voided market.
  const winningSide =
    m.winningSide === WinningSide.YES
      ? "YES"
      : m.winningSide === WinningSide.NO
        ? "NO"
        : null;

  // ── Proposal block, straight off the PDA ───────────────────────────────
  // The program keeps these set after settlement, so they are mirrored in
  // every state as the audit trail of how the market was decided. Unset
  // pubkeys are the default key, not null.
  const proposedSide =
    m.proposedSide === WinningSide.YES
      ? "YES"
      : m.proposedSide === WinningSide.NO
        ? "NO"
        : null;
  const proposerAddress = m.proposer.equals(PublicKey.default)
    ? null
    : m.proposer.toBase58();
  const disputerAddress = m.disputer.equals(PublicKey.default)
    ? null
    : m.disputer.toBase58();
  const proposedAt =
    m.proposedAt > 0n ? new Date(Number(m.proposedAt) * 1000) : null;
  // Derived, never taken from the caller: the program computes the deadline as
  // proposed_at + CHALLENGE_WINDOW_SECS (4h) and enforces it on-chain.
  const challengeEndsAt = proposedAt
    ? new Date(proposedAt.getTime() + CHALLENGE_WINDOW_SECS * 1000)
    : null;

  const pot = m.poolYes + m.poolNo;
  // Fees are chain truth. The program charges config.platform_fee_bps +
  // creator_fee_bps read LIVE at resolve time and banks the SUM in
  // market.fee_total — so recomputing the cut from the row's SNAPSHOTTED bps
  // columns is wrong the moment update_config moved them mid-market. Take the
  // total from the Market account and split it by the live Config ratio
  // (snapshot only as a fallback when the Config read came back empty), with
  // the creator side taking the rounding remainder so the two columns always
  // re-add to the on-chain total. Voided → the program charges nothing
  // (fee_total stays 0), kept explicit here.
  const platformBps = config?.platformFeeBps ?? market.platformFeeBps;
  const creatorBps = config?.creatorFeeBps ?? market.creatorFeeBps;
  const totalBps = platformBps + creatorBps;
  const feeTotal = voided ? 0n : m.feeTotal;
  const feePlatformRaw =
    totalBps > 0 ? (feeTotal * BigInt(platformBps)) / BigInt(totalBps) : 0n;
  const feeCreatorRaw = feeTotal - feePlatformRaw;
  // Both mark_resolved and void_market stamp resolved_at, so this is chain
  // truth on every terminal path; `now` only covers a pre-oracle row whose
  // account somehow reports 0.
  const resolvedAt =
    m.resolvedAt > 0n ? new Date(Number(m.resolvedAt) * 1000) : new Date();

  const status = voided
    ? // No VOIDED status enum — voided markets use CANCELLED (refunds) + the
      // `voided` boolean column.
      "CANCELLED"
    : resolved
      ? "RESOLVED"
      : disputed
        ? "DISPUTED"
        : "PROPOSED";

  try {
    await prisma.$transaction([
      prisma.predictionMarket.update({
        where: { id: market.id },
        data: {
          status,
          poolYesRaw: m.poolYes,
          poolNoRaw: m.poolNo,
          totalPotRaw: pot,
          // Proposal block — mirrored in every state (see above).
          proposedSide: proposedSide ?? undefined,
          proposerAddress: proposerAddress ?? undefined,
          proposedAt: proposedAt ?? undefined,
          disputerAddress: disputerAddress ?? undefined,
          challengeEndsAt: challengeEndsAt ?? undefined,
          // ── Settlement columns: TERMINAL STATES ONLY ──────────────────
          // A Proposed/Disputed market has charged no fee, has no winner and
          // has not resolved. Writing these before `finalize`/`adjudicate`
          // would present an unchallenged assertion as a settled outcome —
          // and, via the claim mirror, pay out on it.
          ...(terminal
            ? {
                voided,
                winningSide: winningSide ?? undefined,
                feePlatformRaw,
                feeCreatorRaw,
                // Refresh the snapshot to the bps the program ACTUALLY
                // charged, so the claim mirror's fallback path (and the
                // cards) stop showing the create-time values after an
                // update_config.
                ...(config
                  ? {
                      platformFeeBps: config.platformFeeBps,
                      creatorFeeBps: config.creatorFeeBps,
                    }
                  : {}),
                // Settlement audit: when it landed, and the Solscan link to
                // the settling tx (verified above to be one).
                resolvedAt,
                resolveTxHash: signature,
                // Credit a resolver only when the caller actually is one of
                // the market's on-chain parties (or an admin). The route is
                // open to any authenticated caller now, so an ungated stamp
                // would let a passer-by claim someone else's settlement.
                ...(isSettlementParty ? { resolverId: user.id } : {}),
              }
            : {}),
        },
      }),
      // Losing-side bets settle as LOST only once the market is genuinely
      // RESOLVED on-chain; winners stay OPEN until the claim mirror verifies
      // their on-chain claim. Voided markets leave bets OPEN for per-side
      // refund claims, and Proposed/Disputed markets settle nothing at all —
      // the assertion can still be overturned.
      ...(resolved && winningSide
        ? [
            prisma.predictionBet.updateMany({
              where: {
                marketId: market.id,
                side: winningSide === "YES" ? "NO" : "YES",
                status: "OPEN",
              },
              data: { status: "LOST", payoutRaw: 0n, settledAt: new Date() },
            }),
          ]
        : []),
    ]);
  } catch (err) {
    return NextResponse.json(
      {
        error: "PERSIST_FAILED",
        message: err instanceof Error ? err.message : "unknown",
      },
      { status: 500 }
    );
  }

  // `status` lets the caller tell "your proposal is mirrored, window running"
  // from "settled" without re-reading the row; `voided`/`winningSide` keep the
  // original shape for existing callers.
  return NextResponse.json({
    ok: true,
    status,
    voided,
    winningSide: terminal ? winningSide : null,
    proposedSide,
    challengeEndsAt: challengeEndsAt?.toISOString() ?? null,
  });
}

// PATCH /api/launchpad/[mint]/gold-hour — mirror the creator's Gold hour into
// TokenLaunch.goldHourUtc after `set_gold_hour` confirms on chain
// (docs/TOKEN_CONTRACTS_SPEC.md §1.2, §6.3).
//
// THE CHAIN IS THE AUTHORITY, THIS COLUMN IS A MIRROR. The dashboard's "Save
// window" signs `set_gold_hour` with the creator's wallet and, once that
// confirms, calls this route with the same hour. So this route does not take
// the request's word for it: when the Gold program is configured it reads the
// market's GoldConfig and refuses to record an hour the chain does not hold
// (HOUR_MISMATCH, with the chain's hour in the body so the client can show
// it). A column that could disagree with the program would be a second
// source of truth about when the creator leg drops, and every surface that
// reads this column instead of the chain would then be wrong.
//
// HANDED-OVER COINS NEED NO GUARD HERE (2026-11-16, D4). On Solana the Gold
// program freezes the hour when the creator fees are handed over
// (`HourFrozenAtHandover`), so the chain's hour can no longer move — and this
// route only ever records the hour the chain holds. Re-mirroring that frozen
// hour (the dashboard's "Sync to Sigma" after a failed mirror) is still
// correct and must keep working; a request for any other hour is already a
// HOUR_MISMATCH. Refusing handed-over mints here would add nothing the chain
// does not enforce and would strand a stale column.
//
// Only the launch's creator (TokenLaunch.createdById) may write it: the chain
// already refuses a stranger's `set_gold_hour`, and this keeps the mirror to
// the same signer.
//
// Responses:
//   200 { ok: true, goldHourUtc }
//   400 BAD_MINT · BAD_HOUR          401 UNAUTHORIZED    403 NOT_CREATOR
//   404 NOT_FOUND                    409 NOT_GOLD · NO_GOLD_CONFIG · HOUR_MISMATCH
//   503 CHAIN_UNREADABLE             (the RPC read failed — try again)

import { NextResponse } from "next/server";
import { PublicKey } from "@solana/web3.js";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { isValidMintParam, isEvmMintParam } from "@/lib/launchpad/mintParam";
import { getConnection } from "@/lib/solanaConfig";
import { MAX_HOUR_UTC } from "@/lib/gold/encode";
import { isGoldProgramConfigured } from "@/lib/gold/pda";
import { readGoldConfig } from "@/lib/gold/read";
import { robinhoodChain } from "@/lib/wallets/robinhoodChain";

/** SigmaGoldToken's live hour — the one mutable thing on it (setGoldHour). */
const GOLD_TOKEN_HOUR_ABI = [
  { type: "function", name: "goldHourUtc", stateMutability: "view", inputs: [], outputs: [{ type: "uint8" }] },
] as const;

export const dynamic = "force-dynamic";

export async function PATCH(req: Request, ctx: { params: Promise<{ mint: string }> }) {
  let user: Awaited<ReturnType<typeof requireUser>>;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  const { mint } = await ctx.params;
  if (!mint || !isValidMintParam(mint)) {
    return NextResponse.json(
      { error: "BAD_MINT", message: "Path param must be a base58 Solana mint or a 0x EVM address." },
      { status: 400 }
    );
  }

  let hourUtc: unknown;
  try {
    hourUtc = ((await req.json()) as { hourUtc?: unknown } | null)?.hourUtc;
  } catch {
    hourUtc = undefined;
  }
  if (typeof hourUtc !== "number" || !Number.isInteger(hourUtc) || hourUtc < 0 || hourUtc > MAX_HOUR_UTC) {
    return NextResponse.json(
      { error: "BAD_HOUR", message: `hourUtc must be an integer 0..${MAX_HOUR_UTC}.` },
      { status: 400 }
    );
  }

  const row = await prisma.tokenLaunch.findUnique({
    where: { mint },
    select: { id: true, createdById: true, gold: true, goldenHour: true, chain: true },
  });
  if (!row) return NextResponse.json({ error: "NOT_FOUND", message: "No launch for this mint." }, { status: 404 });
  if (row.createdById !== user.id) {
    return NextResponse.json(
      { error: "NOT_CREATOR", message: "Only the launch's creator can change its Gold hour." },
      { status: 403 }
    );
  }
  if (!row.gold && !row.goldenHour) {
    return NextResponse.json(
      { error: "NOT_GOLD", message: "This launch is not a Gold launch; it has no hour to set." },
      { status: 409 }
    );
  }

  // A Robinhood launch's hour lives on its SigmaGoldToken (`goldHourUtc`,
  // moved only by the creator's setGoldHour). Read it back and refuse any
  // other hour — the creator's authority alone let the page display an hour
  // the contract does not waive.
  if (row.chain === "robinhood") {
    if (!isEvmMintParam(mint)) {
      return NextResponse.json({ error: "BAD_MINT", message: "A Robinhood launch is keyed by its 0x token address." }, { status: 400 });
    }
    // The dashboard calls this the moment ITS receipt lands; this route's
    // RPC node can be a block behind. Read up to 3 times, 1.5 s apart (the
    // same lag allowance verifyMarketOnChain gives a fresh market), and only
    // refuse once the chain still disagrees — or still can't be read — after
    // the last try.
    let chainHour: number | null = null;
    let readError: string | null = null;
    const { createPublicClient, http } = await import("viem");
    const client = createPublicClient({ chain: robinhoodChain, transport: http() });
    for (let attempt = 0; attempt < 3; attempt++) {
      if (attempt > 0) await new Promise((r) => setTimeout(r, 1500));
      try {
        chainHour = Number(
          await client.readContract({
            address: mint as `0x${string}`,
            abi: GOLD_TOKEN_HOUR_ABI,
            functionName: "goldHourUtc",
          })
        );
        readError = null;
        if (chainHour === hourUtc) break;
      } catch (e) {
        readError = (e as Error).message;
      }
    }
    if (chainHour === null) {
      return NextResponse.json(
        { error: "CHAIN_UNREADABLE", message: `Could not read the Gold token's hour: ${readError ?? "unknown error"}` },
        { status: 503 }
      );
    }
    if (chainHour !== hourUtc) {
      return NextResponse.json(
        {
          error: "HOUR_MISMATCH",
          message: `The chain holds hour ${chainHour}; sign setGoldHour first, then record it.`,
          chainHourUtc: chainHour,
        },
        { status: 409 }
      );
    }
  }

  // Solana markets are verified against the program when it is configured.
  if (row.chain === "solana" && !isEvmMintParam(mint) && isGoldProgramConfigured()) {
    let chainHour: number | null;
    try {
      const cfg = await readGoldConfig(getConnection(), new PublicKey(mint));
      if (!cfg) {
        return NextResponse.json(
          {
            error: "NO_GOLD_CONFIG",
            message: "No Gold config exists on chain for this mint yet — set the hour on chain first.",
          },
          { status: 409 }
        );
      }
      chainHour = cfg.hourUtc;
    } catch (e) {
      return NextResponse.json(
        { error: "CHAIN_UNREADABLE", message: `Could not read the Gold config: ${(e as Error).message}` },
        { status: 503 }
      );
    }
    if (chainHour !== hourUtc) {
      return NextResponse.json(
        {
          error: "HOUR_MISMATCH",
          message: `The chain holds hour ${chainHour}; sign set_gold_hour first, then record it.`,
          chainHourUtc: chainHour,
        },
        { status: 409 }
      );
    }
  }

  await prisma.tokenLaunch.update({ where: { id: row.id }, data: { goldHourUtc: hourUtc } });
  return NextResponse.json({ ok: true, goldHourUtc: hourUtc });
}

import { NextResponse } from "next/server";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import {
  caip2For,
  canonicalAddress,
  chainTypeFor,
  chainsForPrivyChainType,
  isValidAddressFor,
  type SigmaChain,
} from "@/lib/wallets/chains";
import {
  embeddedWalletsForIdentityToken,
  PrivyTransportError,
} from "@/lib/privy/server";

// POST /api/wallets/link — persist the caller's Privy wallets as Wallet rows.
//
// ── THE CLIENT DOES NOT GET TO SAY WHICH ADDRESSES ARE ITS OWN ──
// An earlier version of this route accepted an address array from the browser
// and persisted it. Uniqueness is only (caip2, address), so any address no
// other Sigma user had claimed was accepted — and paired with the deposit
// watcher's per-address history scan that was a LIVE MONEY-FABRICATION PATH:
// link an unclaimed Solana address that already holds USDC history, and the
// watcher would credit its entire inbound past as spendable balance. Funds
// Sigma never custodied.
//
// The body now carries a Privy IDENTITY TOKEN and nothing else. The server
// hands it to Privy, Privy says which wallets belong to that user, and those
// are what get persisted. There is no address input to forge.
//
// ── AND NOT EVERY WALLET OF THEIRS IS THEIR WALLET ──
// Each model somebody connects to Max has one of its own, which Privy lists like
// any other (selectWallet.ts, ownWallets). None gets a row here: a row is what
// makes an address the person's, for deposits, payouts and trades alike.
//
// Two failure modes are kept distinct on purpose:
//   401 — the token is bad or expired. The caller's problem.
//   503 — Privy could not be reached. OURS. Must NOT be read as "this user has
//         no wallets", which would otherwise invite a reconciler to delete rows.

const BodySchema = z.object({
  /** Privy identity token, from useIdentityToken() on the client. */
  identityToken: z.string().min(16).max(8192),
});

/** True only for a unique violation naming the given index/column.
 *  Prisma reports `meta.target` as a string[] on most connectors and a raw
 *  constraint name on others — match across both shapes. */
function violatedIndexIncludes(
  err: Prisma.PrismaClientKnownRequestError,
  name: string
): boolean {
  const target = err.meta?.target;
  if (Array.isArray(target)) return target.some((t) => String(t).includes(name));
  if (typeof target === "string") return target.includes(name);
  return false;
}

/**
 * The primary-slot race, however Prisma reports it. A unique violation inside
 * a typed query is P2002 with `meta.target`; inside `$executeRaw` (the step-2
 * promotion below) Prisma 5 reports P2010 with `meta.code: "23505"` and the
 * index name only in the Postgres message — no `target` at all.
 */
function isPrimarySlotRace(err: unknown): boolean {
  if (!(err instanceof Prisma.PrismaClientKnownRequestError)) return false;
  if (err.code === "P2002") return violatedIndexIncludes(err, PRIMARY_INDEX);
  if (err.code === "P2010") {
    const meta = (err.meta ?? {}) as { code?: unknown; message?: unknown };
    return (
      String(meta.code ?? "") === "23505" &&
      (String(meta.message ?? "").includes(PRIMARY_INDEX) ||
        err.message.includes(PRIMARY_INDEX))
    );
  }
  return false;
}

// Must match the index name created in prisma/sql/001-wallet.sql. Renaming one
// without the other turns a benign primary-slot race into a user-visible 500.
const PRIMARY_INDEX = "Wallet_one_primary_per_user_chain";

export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  }

  let parsed: z.infer<typeof BodySchema>;
  try {
    parsed = BodySchema.parse(await req.json());
  } catch {
    return NextResponse.json({ error: "INVALID_BODY" }, { status: 400 });
  }

  // ── Ask Privy who this is. The body's token is the ONLY input. ──
  const known = await prisma.wallet.findMany({
    where: { userId: user.id, provider: "PRIVY_EMBEDDED" },
    select: { address: true, chainType: true },
  });
  let privyWallets;
  try {
    privyWallets = await embeddedWalletsForIdentityToken(
      parsed.identityToken,
      known.map((w) => ({ address: w.address, chainType: w.chainType === "SOLANA" ? "solana" : "ethereum" }))
    );
  } catch (e) {
    if (e instanceof PrivyTransportError) {
      // Ours, not theirs. 503 so the client retries rather than treating the
      // session as broken.
      console.error("[wallets/link] privy unreachable", e);
      return NextResponse.json({ error: "PRIVY_UNAVAILABLE" }, { status: 503 });
    }
    throw e;
  }
  if (privyWallets === null) {
    return NextResponse.json({ error: "INVALID_IDENTITY_TOKEN" }, { status: 401 });
  }
  if (privyWallets.length === 0) {
    // Privy has not provisioned yet. Not an error — the client retries as
    // wallets appear.
    return NextResponse.json({ linked: [], conflicted: [], pending: true });
  }

  // Fan out: one Privy wallet → one row per Sigma chain it serves.
  const desired: Array<{
    chain: SigmaChain;
    address: string;
    privyWalletId: string | null;
  }> = [];

  for (const w of privyWallets) {
    for (const chain of chainsForPrivyChainType(w.chainType)) {
      const address = canonicalAddress(chain, w.address);
      // Per-chain format gate. Rejects a base58 address posted for Base, and
      // a 0x address posted for Solana — the exact mix-up that put an EVM
      // address into a Solana column historically.
      if (!isValidAddressFor(chain, address)) continue;
      desired.push({
        chain,
        address,
        privyWalletId: w.privyWalletId ?? null,
      });
    }
  }

  if (desired.length === 0) {
    return NextResponse.json({ error: "NO_VALID_WALLETS" }, { status: 400 });
  }

  const linked: string[] = [];
  const conflicted: string[] = [];

  for (const d of desired) {
    const caip2 = caip2For(d.chain);
    try {
      // Step 1 — create or refresh the row. Scoped to this user: the `update`
      // branch carries a userId predicate via the preceding findUnique guard,
      // so another user's row is never mutated.
      const existing = await prisma.wallet.findUnique({
        where: { caip2_address: { caip2, address: d.address } },
        select: { id: true, userId: true },
      });

      if (existing && existing.userId !== user.id) {
        // Someone else already holds this address on this chain. Never steal
        // it; surface it so the caller can tell the user.
        conflicted.push(`${d.chain}:${d.address}`);
        continue;
      }

      if (existing) {
        await prisma.wallet.update({
          where: { id: existing.id },
          data: { privyWalletId: d.privyWalletId ?? undefined },
        });
      } else {
        try {
          await prisma.wallet.create({
            data: {
              userId: user.id,
              caip2,
              chainType: chainTypeFor(d.chain),
              address: d.address,
              provider: "PRIVY_EMBEDDED",
              privyWalletId: d.privyWalletId,
              // Never claim primary on create — step 2 does that only when the
              // slot is genuinely free, so a second wallet on a chain cannot
              // silently repoint payouts away from the established one.
              isPrimary: false,
            },
          });
        } catch (createErr) {
          // Two concurrent first-links of the same address (two tabs, a
          // remount): the other request created the row between our read and
          // this write. If it is THIS user's row, that is the end state we
          // wanted — carry on to step 2. Anyone else's row is a conflict.
          if (
            createErr instanceof Prisma.PrismaClientKnownRequestError &&
            createErr.code === "P2002"
          ) {
            const raced = await prisma.wallet.findUnique({
              where: { caip2_address: { caip2, address: d.address } },
              select: { userId: true },
            });
            if (raced && raced.userId !== user.id) {
              conflicted.push(`${d.chain}:${d.address}`);
              continue;
            }
            if (!raced) throw createErr;
          } else {
            throw createErr;
          }
        }
      }

      // Step 2 — claim the primary slot if it is free. The partial unique
      // index is the arbiter: two concurrent linkers race here and exactly
      // one wins.
      await prisma.$executeRaw`
        UPDATE "Wallet"
           SET "isPrimary" = TRUE, "updatedAt" = NOW()
         WHERE "userId" = ${user.id}
           AND "caip2" = ${caip2}
           AND "address" = ${d.address}
           AND NOT EXISTS (
             SELECT 1 FROM "Wallet" p
              WHERE p."userId" = ${user.id}
                AND p."caip2" = ${caip2}
                AND p."isPrimary"
           );`;

      linked.push(`${d.chain}:${d.address}`);
    } catch (err) {
      if (isPrimarySlotRace(err)) {
        // A concurrent linker claimed the primary slot first. Both wanted the
        // same end state, so this is genuinely benign — the row exists and a
        // primary is set. Narrowed to THIS index on purpose (P2002 from a typed
        // write, P2010/23505 from the raw promotion): any other P2002
        // (notably the mirror write onto User.embeddedWalletAddress, which is
        // @unique) is a real problem and must not be reported as success.
        linked.push(`${d.chain}:${d.address}`);
        continue;
      }
      throw err;
    }
  }

  return NextResponse.json({ linked, conflicted });
}

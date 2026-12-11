import { NextResponse } from "next/server";
import { z } from "zod";
import { getAddress } from "viem";
import { Prisma } from "@prisma/client";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { rateLimit, rateLimited } from "@/lib/rateLimit";
import {
  caip2For,
  canonicalAddress,
  chainForCaip2,
  chainTypeFor,
  chainsForPrivyChainType,
  isValidAddressFor,
  type SigmaChain,
} from "@/lib/wallets/chains";
import {
  buildLinkMessage,
  isLinkChainId,
  isLinkNonce,
  linkWindow,
  normalizeLinkAddress,
  verifyLinkSignature,
  type LinkChainType,
} from "@/lib/wallets/externalLink";
import {
  DEPOSIT_WATCHER_LEASE_NAME,
  unfencedWatcherIsLive,
} from "@/lib/wallets/custody";
import {
  embeddedWalletsForIdentityToken,
  PrivyTransportError,
} from "@/lib/privy/server";

// POST /api/wallets/link — persist the caller's wallets as Wallet rows.
//
// Two bodies, two kinds of proof:
//   { identityToken }  the caller's Privy EMBEDDED wallets, read from Privy
//                      (below, unchanged).
//   { external }       ONE wallet the caller connected from outside (Phantom,
//                      Backpack, MetaMask), proven by its signature over the
//                      message /api/wallets/link/challenge issued. See
//                      linkExternal() at the bottom of this file.
// GET lists the caller's linked wallets for the wallet modal.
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
// Two failure modes are kept distinct on purpose:
//   401 — the token is bad or expired. The caller's problem.
//   503 — Privy could not be reached. OURS. Must NOT be read as "this user has
//         no wallets", which would otherwise invite a reconciler to delete rows.

const BodySchema = z.object({
  /** Privy identity token, from useIdentityToken() on the client. */
  identityToken: z.string().min(16).max(8192),
});

/** An external wallet's proof. Only the fields the server cannot know: which
 *  wallet, which challenge (nonce + issuedAt) and the signature. The message
 *  itself is rebuilt here, never read from the body. */
const ExternalBodySchema = z.object({
  external: z.object({
    chainType: z.enum(["solana", "ethereum"]),
    address: z.string().min(32).max(64),
    chainId: z.number().optional(),
    nonce: z.string().max(64),
    issuedAt: z.string().max(40),
    signature: z.string().min(16).max(256),
  }),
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

  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return NextResponse.json({ error: "INVALID_BODY" }, { status: 400 });
  }

  const external = ExternalBodySchema.safeParse(raw);
  if (external.success) {
    return linkExternal(req, { id: user.id, username: user.username }, external.data.external);
  }

  const identity = BodySchema.safeParse(raw);
  if (!identity.success) {
    return NextResponse.json({ error: "INVALID_BODY" }, { status: 400 });
  }
  const parsed = identity.data;

  // ── Ask Privy who this is. The body's token is the ONLY input. ──
  let privyWallets;
  try {
    privyWallets = await embeddedWalletsForIdentityToken(parsed.identityToken);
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

/* ─────────── External wallets: Phantom, Backpack (Solana), MetaMask (EVM) ─────────── */

/** Distinct external addresses one account may link. An EVM link writes one
 *  row per EVM chain, so this also bounds the rows a single account can add. */
const MAX_LINKED_EXTERNAL = 10;

type ExternalProof = z.infer<typeof ExternalBodySchema>["external"];

function fail(status: number, error: string): Response {
  return NextResponse.json({ error }, { status });
}

/**
 * Link ONE external wallet to the caller on the strength of its own signature.
 *
 * Nothing is read from or written to the Wallet table until a signature over a
 * message THIS server rebuilt, from THIS session and THIS request's origin,
 * verifies against the address (src/lib/wallets/externalLink.ts). The body
 * names the wallet and the challenge; it never supplies the text that was
 * signed.
 *
 * What a row written here is, and is not:
 *   • provider EXTERNAL, isPrimary FALSE, always. The step-2 promotion the
 *     embedded path runs above is never run here, so a linked wallet can never
 *     take the primary slot that withdrawals, intents and payouts read.
 *   • Fenced out of every money path by LEDGER_WALLET_WHERE
 *     (src/lib/wallets/custody.ts): the deposit watcher never credits it,
 *     reconcile and custody never count it, resolveWallet never picks it.
 *   • And it is refused outright (503 LINKING_PAUSED) while the live deposit
 *     watcher is a build WITHOUT that fence, because that watcher credits
 *     every Wallet row it sees.
 */
async function linkExternal(
  req: Request,
  user: { id: string; username: string },
  proof: ExternalProof
): Promise<Response> {
  const limited = rateLimit(`wallet-link-external:${user.id}`, {
    max: 10,
    windowMs: 60_000,
  });
  if (!limited.ok) return rateLimited(limited.retryAfterMs);

  const chainType: LinkChainType = proof.chainType;
  const address = normalizeLinkAddress(chainType, proof.address);
  if (!address) return fail(400, "INVALID_ADDRESS");
  if (!isLinkNonce(proof.nonce)) return fail(400, "INVALID_CHALLENGE");
  const chainId = chainType === "ethereum" ? proof.chainId : 1;
  if (!isLinkChainId(chainId)) return fail(400, "INVALID_CHAIN_ID");
  const window = linkWindow(proof.issuedAt, Date.now());
  if (window === "expired") return fail(400, "CHALLENGE_EXPIRED");
  if (window !== "ok") return fail(400, "INVALID_CHALLENGE");

  // The same inputs /api/wallets/link/challenge used: this session's user id
  // and handle, this request's origin, and the challenge's own nonce and time.
  const origin = new URL(req.url);
  const message = buildLinkMessage({
    chainType,
    address,
    chainId,
    domain: origin.host,
    uri: origin.origin,
    userId: user.id,
    handle: user.username,
    nonce: proof.nonce,
    issuedAt: proof.issuedAt,
  });
  const signed = await verifyLinkSignature({
    chainType,
    address,
    message,
    signature: proof.signature,
  });
  if (!signed) return fail(400, "SIGNATURE_INVALID");

  // ── The deposit-watcher fence (src/lib/wallets/custody.ts) ──
  const lease = await prisma.watcherLease.findUnique({
    where: { name: DEPOSIT_WATCHER_LEASE_NAME },
    select: { holder: true, expiresAt: true },
  });
  if (unfencedWatcherIsLive(lease, new Date())) {
    console.warn(
      "[wallets/link] external link refused: the live deposit watcher has no " +
        "EXTERNAL fence; restart it from a build that has one",
      { holder: lease?.holder }
    );
    return fail(503, "LINKING_PAUSED");
  }

  const chains: SigmaChain[] = chainsForPrivyChainType(chainType);
  const caip2s = chains.map(caip2For);

  // Somebody else's already? Never steal: the address stays where it is.
  const existing = await prisma.wallet.findMany({
    where: { address, caip2: { in: caip2s } },
    select: { userId: true, caip2: true, provider: true },
  });
  if (existing.some((r) => r.userId !== user.id)) return fail(409, "WALLET_TAKEN");
  if (chainType === "solana") {
    // The legacy columns still resolve a person by address (payouts, gates),
    // so an address another account holds there is taken too.
    const legacyOwner = await prisma.user.findFirst({
      where: {
        id: { not: user.id },
        OR: [{ embeddedWalletAddress: address }, { walletAddress: address }],
      },
      select: { id: true },
    });
    if (legacyOwner) return fail(409, "WALLET_TAKEN");
  }

  if (existing.length === 0) {
    const linkedAddresses = await prisma.wallet.findMany({
      where: { userId: user.id, provider: "EXTERNAL" },
      select: { address: true },
      distinct: ["address"],
    });
    if (linkedAddresses.length >= MAX_LINKED_EXTERNAL) return fail(409, "LINK_LIMIT");
  }

  // One row per chain this address serves, all or nothing. A row this user
  // already has (an earlier link, or their own embedded wallet imported into
  // an extension) is left exactly as it is.
  for (let attempt = 0; attempt < 2; attempt++) {
    const rows = await prisma.wallet.findMany({
      where: { address, caip2: { in: caip2s } },
      select: { userId: true, caip2: true },
    });
    if (rows.some((r) => r.userId !== user.id)) return fail(409, "WALLET_TAKEN");
    const have = new Set(rows.map((r) => r.caip2));
    const missing = chains.filter((c) => !have.has(caip2For(c)));
    if (missing.length === 0) break;
    try {
      await prisma.$transaction(
        missing.map((chain) =>
          prisma.wallet.create({
            data: {
              userId: user.id,
              caip2: caip2For(chain),
              chainType: chainTypeFor(chain),
              address,
              provider: "EXTERNAL",
              privyWalletId: null,
              isPrimary: false,
            },
          })
        )
      );
      break;
    } catch (err) {
      // A concurrent link of the same address (two tabs) created a row
      // between the read and the write; the batch rolled back. Re-read once:
      // the loop's own ownership check decides whose it is.
      if (
        attempt === 0 &&
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === "P2002"
      ) {
        continue;
      }
      throw err;
    }
  }

  const provider = existing.find((r) => r.provider !== "EXTERNAL")?.provider ?? "EXTERNAL";
  return NextResponse.json({
    linked: {
      chainType,
      address: chainType === "ethereum" ? getAddress(address) : address,
      provider,
      chains,
    },
  });
}

/** One entry per wallet, however many chains it serves. */
type LinkedWalletEntry = {
  chainType: LinkChainType;
  /** Display form: EIP-55 for EVM, base58 for Solana. */
  address: string;
  provider: string;
  isPrimary: boolean;
  chains: SigmaChain[];
  linkedAt: string;
};

/** GET /api/wallets/link — the caller's wallets, for the wallet modal. Reads
 *  only; the switch between them is a client preference. */
export async function GET() {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  }
  const rows = await prisma.wallet.findMany({
    where: { userId: user.id },
    select: { caip2: true, chainType: true, address: true, provider: true, isPrimary: true, createdAt: true },
    orderBy: { createdAt: "asc" },
  });

  const byWallet = new Map<string, LinkedWalletEntry>();
  for (const r of rows) {
    const chain = chainForCaip2(r.caip2);
    if (!chain) continue;
    const chainType: LinkChainType = r.chainType === "EVM" ? "ethereum" : "solana";
    const key = `${chainType}:${r.address}`;
    const prev = byWallet.get(key);
    if (prev) {
      prev.chains.push(chain);
      prev.isPrimary ||= r.isPrimary;
      if (r.provider !== "EXTERNAL") prev.provider = r.provider;
      continue;
    }
    let display = r.address;
    if (chainType === "ethereum") {
      try {
        display = getAddress(r.address);
      } catch {
        /* keep the stored form */
      }
    }
    byWallet.set(key, {
      chainType,
      address: display,
      provider: r.provider,
      isPrimary: r.isPrimary,
      chains: [chain],
      linkedAt: r.createdAt.toISOString(),
    });
  }

  return NextResponse.json(
    { wallets: [...byWallet.values()] },
    { headers: { "cache-control": "no-store" } }
  );
}

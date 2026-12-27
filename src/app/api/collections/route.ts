import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUser, getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { rateLimit, rateLimited } from "@/lib/rateLimit";
import {
  getCollections,
  countCollections,
  toRawUnits,
  COLLECTIONS_PAGE_SIZE,
} from "@/lib/collections/getCollections";
import { getDemoMode } from "@/lib/demoModeServer";
import type { MintChain } from "@/lib/mint/chains";
import { adapterFor, logReadinessRefusal } from "@/lib/mint/adapter";
import type { CollectionCurrency, CollectionVM } from "@/lib/collections/types";
import { classifyCollection, type ConcreteCategory } from "@/lib/marketplace/category";
import {
  buildEvmDeployOffer,
  priceWeiFromMicroUsd,
  resolveEvmCreator,
  type EvmDeployOffer,
} from "@/lib/evm/nft/evmNftServer";

export const dynamic = "force-dynamic";

/** Each row with what kind of collection it is (lib/marketplace/category: the table has no
 *  such column). One read of the layer names for all of them, as in
 *  /api/marketplace/collections. */
async function withKinds(rows: CollectionVM[]): Promise<(CollectionVM & { category: ConcreteCategory })[]> {
  const layers = await prisma.traitLayer
    .findMany({ where: { collectionId: { in: rows.map((r) => r.id) } }, select: { collectionId: true, name: true } })
    .catch(() => [] as { collectionId: string; name: string }[]);
  return rows.map((r) => ({
    ...r,
    category: classifyCollection({
      name: r.name,
      symbol: r.symbol,
      description: r.description,
      supply: r.supply,
      layerNames: layers.filter((l) => l.collectionId === r.id).map((l) => l.name),
      pegged: false,
    }),
  }));
}

// GET /api/collections — the Collections board, PAGED.
//
// `?skip=&take=` rather than the whole table. The board previously returned a
// hardcoded first 60 with no way to ask for the rest, so a 61st collection was
// unreachable. Paged responses carry `nextSkip` (null at the end) so a caller
// never has to infer whether there is more. `?kinds=1` adds each one's kind.
export async function GET(req: Request) {
  const [user, demo] = await Promise.all([getCurrentUser(), getDemoMode()]);
  const { searchParams } = new URL(req.url);
  const skip = Math.max(0, Number(searchParams.get("skip") ?? 0) || 0);
  const take = Math.min(
    200,
    Math.max(1, Number(searchParams.get("take") ?? COLLECTIONS_PAGE_SIZE) || COLLECTIONS_PAGE_SIZE)
  );

  const [collections, total] = await Promise.all([
    getCollections(user?.id ?? null, demo, { skip, take }),
    // COUNT, not the length of a list nobody loaded — under the same
    // harness exclusion as the rows, so `total` never counts [TEST] /
    // render-verify / scale-verify rows the board does not list (e2e M2).
    countCollections(),
  ]);
  return NextResponse.json({
    collections: searchParams.get("kinds") === "1" ? await withKinds(collections) : collections,
    total,
    skip,
    take,
    nextSkip: collections.length === take ? skip + take : null,
  });
}

// Ceiling mirrors the auctions create route: JS number precision (≪ 2^53)
// plus sanity, not an Int32 guard — mintPrice is BigInt in the column.
const MAX_AMOUNT = 1e15;

// Supply ceiling. 100k is well above the Diamonds cohort's published 20k and
// keeps `supply` inside Int32 with room for the minted counter to chase it.
const MAX_SUPPLY = 100_000;

const CreateSchema = z.object({
  name: z.string().trim().min(3).max(48),
  // Uppercased before validation so a lowercase submission is corrected, not
  // rejected — the modal already uppercases on change, but a direct API call
  // shouldn't 400 on a cosmetic difference.
  symbol: z
    .string()
    .trim()
    .transform((s) => s.toUpperCase())
    .pipe(z.string().regex(/^[A-Z0-9]{2,10}$/, "symbol must be 2-10 letters or digits")),
  description: z.string().trim().max(2000).optional(),
  // BOTH REQUIRED. A collection ships with a community + profile page, and a
  // page with no art is not a page — "no collection without its page" is only
  // enforceable if the art cannot be omitted. avatarUrl is the graphic that
  // fronts the collection wherever it is browsed; bannerUrl is the page hero.
  //
  // Note these were optional until now, so this DOES tighten the contract for
  // any direct API caller. That is intended: the alternative is collections
  // that exist with no page to send anyone to.
  bannerUrl: z.string().url().max(600),
  avatarUrl: z.string().url().max(600),
  // .min(1) matters: a zod .default() only fires when the key is UNDEFINED, so
  // an explicit "" would sail through and store an empty glyph — which is the
  // card's fallback art when there is no banner.
  glyph: z.string().trim().min(1).max(8).default("◆"),
  // The creator\'s royalty in whole bps, 0..500 — programs/sigma-nft-royalty
  // MAX_ROYALTY_BPS. Persisted so the chain leg (/confirm) can check that what
  // the creator signed `initialize(royalty_bps)` with is what they saw.
  royaltyBps: z.number().int().min(0).max(500).default(0),
  tier: z.enum(["gold", "blue", "green"]).nullable().default(null),
  currency: z.enum(["SOL", "DIAMONDS"]),
  mintPrice: z.number().nonnegative().finite().max(MAX_AMOUNT),
  /** Which chain the collection's contract lives on. Optional: omitted means
   *  a DB-only collection, which is what every collection was before
   *  multi-chain minting and remains a valid thing to create. */
  chain: z.enum(["ETHEREUM", "ROBINHOOD", "SOLANA"]).optional(),
  /** EVM only: which of the caller's Privy EMBEDDED EVM wallets deploys the
   *  contract and becomes its immutable `creator`. Checked against the Wallet
   *  table; omitted = the user's only embedded EVM wallet. Ignored on Solana. */
  creatorAddress: z.string().regex(/^0x[0-9a-fA-F]{40}$/).optional(),
  /** THE price, in whole USD. Chain-agnostic and authoritative — stored as
   *  micro-USD. When present, `currency`/`mintPrice` are not used for pricing.
   *
   *  This is the field a USD-denominated product should be sending. The
   *  lamports pair is kept only so pre-existing callers keep working. */
  priceUsd: z.number().nonnegative().finite().max(MAX_AMOUNT).optional(),
  supply: z.number().int().positive().max(MAX_SUPPLY),
  compressed: z.boolean().default(true),
  /** Minutes from now until the mint opens. 0 = open immediately (LIVE). */
  startsInMins: z.number().int().min(0).max(60 * 24 * 90).default(0),
  /** Mint window length in minutes. */
  durationMins: z.number().int().min(15).max(60 * 24 * 90).default(60 * 24 * 7),
  // `verified` is deliberately NOT accepted — it is the platform's curation
  // check. Accepting it from the client would let any caller mint the trust
  // mark, which is exactly the mistake Auction.assetId documents.
  // `minted`, `onChain`, `collectionMint`, `merkleTree` and `createTxSig` are
  // likewise server/confirm-owned and are not part of the create contract.
});

/** URL-safe slug base. Falls back to "collection" when a name is entirely
 *  non-latin, so the uniquifier below always has something to append to. */
function slugify(name: string): string {
  const base = name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return base || "collection";
}

export async function POST(req: Request) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  let body: z.infer<typeof CreateSchema>;
  try {
    body = CreateSchema.parse(await req.json());
  } catch {
    return NextResponse.json({ error: "INVALID_BODY" }, { status: 400 });
  }

  const currency = body.currency as CollectionCurrency;

  // A SOL mint price must be at least one lamport once converted, or the
  // price rounds to 0 and the drop is silently free. Zero is allowed
  // explicitly (a free mint is a real thing) — this only rejects a value
  // that is positive on screen but zero in base units.
  const mintPriceRaw = toRawUnits(body.mintPrice, currency);
  if (body.mintPrice > 0 && mintPriceRaw <= 0n) {
    return NextResponse.json(
      { error: "PRICE_TOO_LOW", message: "That mint price rounds to zero." },
      { status: 400 }
    );
  }

  // An ON-CHAIN collection is paid for in SOL at its USD price; there is no
  // diamonds mint leg. A DIAMONDS-priced chain collection stored no USD price
  // and the paid mint read that as free — every piece went for the network
  // fee alone (audit F011). Refused until a diamonds mint leg exists.
  if (currency === "DIAMONDS" && body.chain) {
    return NextResponse.json(
      {
        error: "DIAMONDS_NOT_ON_CHAIN",
        message: "An on-chain collection is priced in USD and paid in SOL — diamonds pricing is for off-chain drops only.",
      },
      { status: 400 }
    );
  }

  // ⚠️ COMPRESSION IS A SOLANA PRIMITIVE. cNFTs are state compression plus a
  // Bubblegum merkle tree; there is no equivalent on Ethereum or on Robinhood
  // Chain (an Arbitrum Orbit EVM L2), where the standard is ERC-721.
  //
  // Enforced HERE and not only in the modal: the modal hides the control and
  // resets the flag, but a direct API caller has neither, and a persisted
  // `compressed: true` on an EVM row would tell every downstream reader — the
  // adapter, the catalog, the marketplace — that a compressed asset exists on
  // a chain that cannot hold one. A matching CHECK backs this in the database.
  if (body.compressed && body.chain && body.chain !== "SOLANA") {
    return NextResponse.json(
      {
        error: "COMPRESSION_UNSUPPORTED",
        chain: body.chain,
        message:
          "Compressed NFTs are Solana-only. Items on this chain mint as standard NFTs.",
      },
      { status: 400 }
    );
  }

  // A chain we cannot act on is refused at CREATE rather than discovered at
  // mint time (EVM: no deployer key, no built mint path). Solana is the
  // exception by design: its collection is created CLIENT-SIDE through
  // mpl-core and the server only needs an RPC to verify it (/confirm), so a
  // deployment without SOLANA_RPC_URL still saves the row — as a DB-only
  // collection, with `onchain.status: "OFF"` and the reason, instead of
  // killing every NFT create on that deployment.
  let chainToStore: MintChain | null = (body.chain as MintChain | undefined) ?? null;
  let solanaOffReason: string | null = null;
  if (chainToStore) {
    const ready = adapterFor(chainToStore).readiness();
    if (!ready.ready) {
      // `ready.reason` is viewer copy (adapter.ts); the operator detail — which
      // env var or deployer key is missing — goes to the server log only.
      logReadinessRefusal("collections", chainToStore, ready);
      if (chainToStore === "SOLANA") {
        solanaOffReason = ready.reason;
        chainToStore = null;
      } else {
        return NextResponse.json(
          { error: "CHAIN_NOT_READY", chain: body.chain, message: ready.reason },
          { status: 409 }
        );
      }
    }
  }

  // ── EVM (Robinhood / Ethereum): the creator's wallet and the price ──
  // Both resolved BEFORE the row is written, so a refusal leaves nothing
  // behind. The creator must be one of the caller's own Privy embedded EVM
  // wallets (the contract pins it immutably, and the app signs from it); the
  // price must be convertible at the live ETH/USD rate (fail closed — an
  // immutable mint price cannot be invented when the oracle is down).
  const usdMicro = body.priceUsd != null ? BigInt(Math.round(body.priceUsd * 1_000_000)) : null;
  let evmCreator: `0x${string}` | null = null;
  if (chainToStore === "ROBINHOOD" || chainToStore === "ETHEREUM") {
    // The USD price is the ONLY price an EVM collection has (the contract's
    // wei is computed from it and can never be changed), so it must be SAID.
    // A missing one used to be read as 0 and offered as an immutable free
    // mint; an explicit 0 is still a free mint, because that is a choice.
    if (usdMicro === null) {
      return NextResponse.json(
        { error: "PRICE_REQUIRED", message: "Set a mint price in USD for this collection — enter 0 for a free mint." },
        { status: 400 }
      );
    }
    evmCreator = await resolveEvmCreator(user.id, body.creatorAddress ?? null);
    if (!evmCreator) {
      return NextResponse.json(
        {
          error: "EVM_WALLET_REQUIRED",
          message:
            "An EVM collection is deployed from your Sigma embedded wallet, and none of your linked embedded EVM wallets matches. Sign in again so your Sigma wallet is linked.",
        },
        { status: 409 }
      );
    }
    try {
      await priceWeiFromMicroUsd(usdMicro);
    } catch {
      return NextResponse.json(
        { error: "PRICE_UNAVAILABLE", message: "The ETH price feed isn't answering, so the mint price can't be set. Try again in a minute." },
        { status: 503 }
      );
    }
  }

  const limit = await rateLimit(`collections:create:${user.id}`, {
    max: 10,
    windowMs: 10 * 60 * 1000,
  });
  if (!limit.ok) return rateLimited(limit.retryAfterMs);

  const now = Date.now();
  const mintStartsAt = new Date(now + body.startsInMins * 60_000);
  const mintEndsAt = new Date(mintStartsAt.getTime() + body.durationMins * 60_000);
  const status = body.startsInMins === 0 ? "LIVE" : "UPCOMING";

  // Slug uniqueness: retry on the unique violation rather than SELECT-then-
  // INSERT. The check-then-write form is a TOCTOU race against the unique
  // index — the same race /api/orgs still has, which surfaces as an unhandled
  // P2002 500. Here a collision just takes the next suffix.
  const base = slugify(body.name);
  let created: { id: string; slug: string } | null = null;
  let lastErr: unknown = null;
  for (let attempt = 0; attempt < 5; attempt++) {
    const slug = attempt === 0 ? base : `${base}-${Math.random().toString(36).slice(2, 7)}`;
    try {
      created = await prisma.collection.create({
        data: {
          slug,
          name: body.name,
          symbol: body.symbol,
          description: body.description ?? null,
          bannerUrl: body.bannerUrl,
          avatarUrl: body.avatarUrl,
          glyph: body.glyph,
          tier: body.tier,
          royaltyBps: body.royaltyBps,
          currency,
          mintPrice: mintPriceRaw,
          // Whole USD → micro-USD. Authoritative when present; the lamports
          // column above stays for legacy readers.
          mintPriceMicroUsd: usdMicro,
          chain: chainToStore,
          supply: body.supply,
          minted: 0,
          status,
          mintStartsAt,
          mintEndsAt,
          compressed: body.compressed,
          // The chain leg has not run. Both stay at their defaults until
          // /api/collections/[id]/confirm verifies a signature, and every
          // consumer reads `onChain` rather than inferring from a mint
          // address that is still null here.
          onChain: false,
          mintAuthority: null,
          createdById: user.id,
        },
        select: { id: true, slug: true },
      });
      // EVM rows keep deployStatus at its default, NOT_DEPLOYED, until
      // /api/collections/[id]/evm/confirm verifies the creator's deploy.
      // (The enum has no PENDING; NOT_DEPLOYED + chain set IS "pending".)
      break;
    } catch (err) {
      lastErr = err;
      const code = (err as { code?: string })?.code;
      if (code === "P2002") continue; // slug collision — try the next suffix
      console.error(
        "[collections] create failed:",
        err instanceof Error ? err.message : err
      );
      // Old wording: "Collections aren't provisioned yet." The code stays.
      return NextResponse.json(
        { error: "DB_NOT_READY", message: "Couldn't create the collection right now — try again shortly." },
        { status: 503 }
      );
    }
  }

  if (!created) {
    console.error("[collections] slug collision exhausted:", lastErr);
    return NextResponse.json(
      { error: "SLUG_COLLISION", message: "Couldn't find a free URL for that name. Try a different one." },
      { status: 409 }
    );
  }

  // The EVM chain leg: the exact constructor arguments, computed HERE (the
  // treasury, the oracle price, the supply, the royalty, the metadata root)
  // for the creator's wallet to sign as a contract creation. /evm/confirm
  // re-reads every one of them from the chain. If the offer cannot be built
  // now (the oracle dropped between the check above and here), the row is
  // saved and the collection page's "Deploy" retry asks /evm/deploy-args.
  let evmOffer: EvmDeployOffer | null = null;
  let evmOfferError: string | null = null;
  if (evmCreator && (chainToStore === "ROBINHOOD" || chainToStore === "ETHEREUM")) {
    try {
      evmOffer = await buildEvmDeployOffer(
        {
          id: created.id,
          name: body.name,
          symbol: body.symbol,
          supply: body.supply,
          royaltyBps: body.royaltyBps,
          mintPriceMicroUsd: usdMicro,
        },
        chainToStore,
        evmCreator
      );
    } catch (e) {
      // Logged, not returned: the oracle/RPC error text can carry an operator
      // URL with an API key in it (review 2026-11-11).
      console.error("[collections] EVM deploy offer failed:", e instanceof Error ? e.message : e);
      evmOfferError = "the ETH price feed or the chain didn't answer";
    }
  }
  if (evmOffer || evmOfferError) {
    return NextResponse.json({
      ok: true,
      collectionId: created.id,
      slug: created.slug,
      onchain: evmOffer
        ? { enabled: true, ...evmOffer }
        : { enabled: true, status: "OFF", reason: `Saved; deploy it from the collection page (${evmOfferError}).` },
    });
  }

  return NextResponse.json({
    ok: true,
    collectionId: created.id,
    slug: created.slug,
    // The chain leg, as the SERVER decided it: a Solana row answers
    // SIGNATURE_REQUIRED and the client runs createCollectionOnChain
    // (mpl-core collection + royalty initialize, one signature, recorded by
    // /confirm). Anything else is a DB-only row. Read from what was STORED,
    // so the client cannot opt itself into a chain leg this deployment
    // could not verify. (COLLECTIONS_ONCHAIN, the old Bubblegum flag, no
    // longer gates this — see onchainConfig.ts.)
    onchain: {
      enabled: chainToStore === "SOLANA",
      status: chainToStore === "SOLANA" ? "SIGNATURE_REQUIRED" : "OFF",
      ...(solanaOffReason ? { reason: solanaOffReason } : {}),
    },
  });
}

import "server-only";

// The server half of the EVM NFT path (Robinhood Chain + Ethereum), shared by
// POST /api/collections, /api/collections/[id]/evm/{deploy-args,confirm,mints}
// and the mint adapter's readiness.
//
// ── WHAT THE SERVER DECIDES, AND WHAT IT ONLY CHECKS ──
// The creator's browser signs the deploy and the buyer's browser signs the
// mint (Privy embedded EOA, useEvmNftCollection.ts); the server never holds a
// key. What the server OWNS is the constructor's arguments — treasury, price,
// supply, royalty, the metadata root — computed here from the row and the
// oracle, and then RE-READ from the chain at /confirm. A client that deploys
// anything else is refused at /confirm, and the row never goes on chain.
//
// The chain verification itself is in evmNftVerify.ts (no server-only) so the
// testnet proof (scripts/evm/nft-e2e.ts) runs the same functions.

import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { createPublicClient, getAddress, http, isAddress, type PublicClient } from "viem";

import { prisma } from "@/lib/prisma";
import { fetchEthUsd } from "@/lib/launchpad/solUsdOracle";
import { toSigmaChain } from "@/lib/mint/chains";
import { evmChainForMintChain, type EvmMintChain } from "@/lib/wallets/evmChains";
import { evmRpcUrl } from "@/lib/wallets/evmRpc";
import { deployArgsToWire, type EvmDeployArgs, type EvmDeployArgsWire } from "./evmNftVerify";

export * from "./evmNftVerify";
export * from "./evmNftReadiness";
import { EVM_APP_URL_ENV, EVM_TREASURY_ENV, evmNftCanonicalOrigin, expectedEvmTreasury } from "./evmNftReadiness";
export type { EvmMintChain } from "@/lib/wallets/evmChains";

/** A viem public client on the chain's ACTIVE network (registry-driven:
 *  Robinhood mainnet/testnet, Ethereum mainnet/Sepolia), over the server's
 *  RPC (operator env first, public fallback). */
export function evmNftPublicClient(chain: EvmMintChain): PublicClient {
  return createPublicClient({
    chain: evmChainForMintChain(chain),
    transport: http(evmRpcUrl(toSigmaChain(chain))),
  }) as PublicClient;
}

/** How far a deployed mint price may sit from the live USD quote, in bps.
 *  The price is computed here at create time and baked in by the creator's
 *  signature seconds later; this absorbs that drift and refuses anything
 *  else (a client that edited the price before signing). */
export const EVM_PRICE_TOLERANCE_BPS = 300;

/** USD (micro) → wei at the live ETH/USD oracle, ROUNDED UP so the creator
 *  never receives less than the USD they asked for. Throws when the oracle is
 *  down — a price cannot be invented, and an immutable one least of all. */
export async function priceWeiFromMicroUsd(microUsd: bigint): Promise<{ wei: bigint; ethUsd: number; ethUsdMicro: bigint }> {
  if (microUsd < 0n) throw new Error("negative price");
  const ethUsd = await fetchEthUsd();
  if (!Number.isFinite(ethUsd) || ethUsd <= 0) throw new Error("ETH/USD oracle returned no usable price");
  const ethUsdMicro = BigInt(Math.round(ethUsd * 1_000_000));
  if (ethUsdMicro <= 0n) throw new Error("ETH/USD oracle returned no usable price");
  return { wei: weiAtRate(microUsd, ethUsdMicro), ethUsd, ethUsdMicro };
}

/** The pure conversion: micro-USD at a micro-USD-per-ETH rate, rounded UP. */
export function weiAtRate(microUsd: bigint, ethUsdMicro: bigint): bigint {
  if (microUsd === 0n) return 0n;
  return (microUsd * 10n ** 18n + ethUsdMicro - 1n) / ethUsdMicro;
}

/* ── the signed offer ────────────────────────────────────────────────────
 * Review 2026-11-11: /confirm used to judge the deployed mintPriceWei ONLY
 * against a quote at the ETH/USD rate of CONFIRM time. A deploy built from
 * the server's own offer became permanently unrecordable once ETH moved more
 * than 3% before the confirm landed (tab closed, a 502, a retry two days
 * later) — an immutable, live, orphaned contract. Collection has no column
 * for the offered wei (the docs propose one), so the offer now carries an
 * HMAC over exactly what the server computed: the row, the chain, the
 * creator, the rate and the wei. /confirm accepts that exact wei however
 * LATE the confirm arrives; without a valid token it falls back to the live
 * 3% tolerance.
 *
 * ⚠️ CHANGED DELIBERATELY 2026-11-15 — THE OFFER HAS A MAX AGE. "At any age"
 * had no bound at all, so a creator could keep an offer from a low-ETH day
 * (deploy-args hands out 30 per 10 minutes) and deploy with it later; the
 * signed price was then recorded however far it sat from the row's USD. An
 * offer is now good for EVM_OFFER_MAX_AGE_MS, measured at the DEPLOY — the
 * block the contract was created in — not at the confirm. That keeps the
 * 2026-11-11 fix whole (a deploy made promptly from the server's own offer is
 * still recordable two days later, when ETH has moved) while a stale offer is
 * never accepted blindly: past the age, or when the block's time cannot be
 * read, the deploy is judged by the live tolerance like any tokenless one.
 *
 * KEY: no new secret (CLAUDE.md "No Secrets"). Derived, domain-separated,
 * from the server-only PRIVY_APP_SECRET the auth layer already requires —
 * the pattern src/lib/marketing/x/oauth.ts uses for its cookie. Unset key =
 * no token issued and none accepted (the tolerance path only). Rotating that
 * secret only voids outstanding tokens, which fall back to the tolerance.
 */
const OFFER_DOMAIN = "sigma:evm-nft-offer:v1:";

/** How long after it was issued an offer's signed price may be DEPLOYED. */
export const EVM_OFFER_MAX_AGE_MS = 15 * 60 * 1000;
/** Slack for a block timestamp that runs slightly behind the server's clock
 *  (the offer cannot really have been deployed before it was issued). */
const EVM_OFFER_CLOCK_SKEW_MS = 2 * 60 * 1000;

/** Was the contract deployed while the offer was still fresh? `deployedAtMs`
 *  is the creating block's timestamp; null (unreadable) is never fresh. */
export function evmOfferFreshAt(offer: Pick<EvmOfferPayload, "t">, deployedAtMs: number | null): boolean {
  if (deployedAtMs === null || !Number.isFinite(deployedAtMs)) return false;
  if (typeof offer.t !== "number" || !Number.isFinite(offer.t)) return false;
  const age = deployedAtMs - offer.t;
  return age >= -EVM_OFFER_CLOCK_SKEW_MS && age <= EVM_OFFER_MAX_AGE_MS;
}

export type EvmOfferPayload = {
  v: 1;
  /** collection id */
  c: string;
  /** chain id the offer is for */
  ch: number;
  /** creator address, lowercase */
  cr: string;
  /** the row's price, micro-USD */
  p: string;
  /** micro-USD per ETH the price was converted at */
  m: string;
  /** the wei written into the constructor */
  w: string;
  /** issued at, ms */
  t: number;
};

function offerKey(): Buffer | null {
  const secret = process.env.PRIVY_APP_SECRET?.trim();
  if (!secret) return null;
  return createHash("sha256").update(`${OFFER_DOMAIN}${secret}`).digest();
}

export function signEvmOffer(payload: EvmOfferPayload): string | null {
  const key = offerKey();
  if (!key) return null;
  const body = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  return `${body}.${createHmac("sha256", key).update(body).digest("base64url")}`;
}

/** Null on a missing key, a malformed token or a bad MAC. A valid MAC says
 *  only that the server issued it — the caller must still check its age
 *  against the deploy (evmOfferFreshAt). */
export function verifyEvmOffer(token: string | null | undefined): EvmOfferPayload | null {
  const key = offerKey();
  if (!key || !token || token.length > 2048) return null;
  const dot = token.indexOf(".");
  if (dot <= 0) return null;
  const body = token.slice(0, dot);
  const mac = Buffer.from(token.slice(dot + 1), "base64url");
  const want = createHmac("sha256", key).update(body).digest();
  if (mac.length !== want.length || !timingSafeEqual(mac, want)) return null;
  try {
    const p = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as EvmOfferPayload;
    if (p?.v !== 1 || typeof p.c !== "string" || typeof p.w !== "string" || typeof p.m !== "string" || typeof p.p !== "string" || typeof p.t !== "number") return null;
    return p;
  } catch {
    return null;
  }
}

/** Is `onChainWei` within the tolerance of `quoteWei`? Zero must be zero. */
export function weiWithinTolerance(onChainWei: bigint, quoteWei: bigint, toleranceBps = EVM_PRICE_TOLERANCE_BPS): boolean {
  if (quoteWei === 0n) return onChainWei === 0n;
  const diff = onChainWei > quoteWei ? onChainWei - quoteWei : quoteWei - onChainWei;
  return diff * 10_000n <= quoteWei * BigInt(toleranceBps);
}

/** tokenURI(id) = baseURI + id. This root serves /token/<id> (1-based).
 *  `origin` is ALWAYS evmNftCanonicalOrigin() (evmNftReadiness.ts) — the
 *  configured public origin, never a request's. /evm/confirm compares the
 *  deployed baseURI() to this exact string. */
export function baseUriFor(origin: string, collectionId: string): string {
  return `${origin}/api/collections/${collectionId}/token/`;
}

/** Every EVM address the user has linked (lowercase). The EOA is the same
 *  address on every EVM chain, so this reads by chainType, not caip2 — which
 *  also keeps it working on a testnet-pointed deployment whose caip2 no
 *  provisioned row carries. `embeddedOnly` restricts it to Privy's embedded
 *  wallet: the one the app signs with, and the one a collection's immutable
 *  `creator` must be. */
export async function userEvmAddresses(userId: string, opts: { embeddedOnly?: boolean } = {}): Promise<Set<string>> {
  const rows = await prisma.wallet.findMany({
    where: { userId, chainType: "EVM", ...(opts.embeddedOnly ? { provider: "PRIVY_EMBEDDED" as const } : {}) },
    select: { address: true },
  });
  return new Set(rows.map((r) => r.address.toLowerCase()));
}

/** The row fields a deploy offer is built from. */
export type DeployRow = {
  id: string;
  name: string;
  symbol: string;
  supply: number;
  royaltyBps: number;
  mintPriceMicroUsd: bigint | null;
};

/** The exact constructor arguments for this row — computed SERVER-side. The
 *  client encodes and signs them; /confirm re-reads every one from the chain. */
export async function buildDeployArgs(
  row: DeployRow,
  creator: `0x${string}`
): Promise<{ args: EvmDeployArgs; wire: EvmDeployArgsWire; ethUsd: number; ethUsdMicro: bigint }> {
  const treasury = expectedEvmTreasury();
  if (!treasury) throw new Error(`${EVM_TREASURY_ENV} is not set`);
  // Read HERE rather than taken as an argument, so no caller can hand in a
  // request's origin: the metadata root is fixed in the contract for good.
  const origin = evmNftCanonicalOrigin();
  if (!origin) throw new Error(`${EVM_APP_URL_ENV} is not a usable public https origin`);
  const { wei, ethUsd, ethUsdMicro } = await priceWeiFromMicroUsd(row.mintPriceMicroUsd ?? 0n);
  const args: EvmDeployArgs = {
    name: row.name,
    symbol: row.symbol,
    baseURI: baseUriFor(origin, row.id),
    creator: getAddress(creator),
    treasury,
    maxSupply: BigInt(row.supply),
    mintPriceWei: wei,
    // No per-wallet cap: the create form collects none today.
    maxPerWallet: 0n,
    royaltyBps: row.royaltyBps,
  };
  return { args, wire: deployArgsToWire(args), ethUsd, ethUsdMicro };
}

/** The deploy offer every surface returns (POST /api/collections and
 *  /evm/deploy-args): the chain the creator signs on and the arguments. */
export type EvmDeployOffer = {
  status: "SIGNATURE_REQUIRED";
  kind: "evm-deploy";
  chain: EvmMintChain;
  chainId: number;
  args: EvmDeployArgsWire;
  /** The ETH/USD rate the price was converted at, for the confirmation copy. */
  ethUsd: number;
  /** HMAC'd record of this offer (signEvmOffer) — the client hands it back to
   *  /evm/confirm so the exact offered wei is accepted however far ETH has
   *  moved by the time the confirm arrives, provided the deploy itself was
   *  made within EVM_OFFER_MAX_AGE_MS of the offer. Null when the server has
   *  no key to sign with. */
  offerToken: string | null;
};

/** Pick the creator: the body's address if it is one of the user's embedded
 *  EVM wallets, else the user's only embedded EVM wallet. Null = refuse. */
export async function resolveEvmCreator(userId: string, requested?: string | null): Promise<`0x${string}` | null> {
  const mine = await userEvmAddresses(userId, { embeddedOnly: true });
  if (requested) {
    if (!isAddress(requested) || !mine.has(requested.toLowerCase())) return null;
    return getAddress(requested);
  }
  if (mine.size !== 1) return null;
  return getAddress([...mine][0]);
}

export async function buildEvmDeployOffer(
  row: DeployRow,
  chain: EvmMintChain,
  creator: `0x${string}`
): Promise<EvmDeployOffer> {
  const { args, wire, ethUsd, ethUsdMicro } = await buildDeployArgs(row, creator);
  const chainId = evmChainForMintChain(chain).id;
  const offerToken = signEvmOffer({
    v: 1,
    c: row.id,
    ch: chainId,
    cr: args.creator.toLowerCase(),
    p: (row.mintPriceMicroUsd ?? 0n).toString(),
    m: ethUsdMicro.toString(),
    w: args.mintPriceWei.toString(),
    t: Date.now(),
  });
  return { status: "SIGNATURE_REQUIRED", kind: "evm-deploy", chain, chainId, args: wire, ethUsd, offerToken };
}

"use client";

// The browser half of the NFT mint path: sign the mpl-core transactions
// nftCore.ts builds through the SAME wallet bridge trades use
// (readWindowSigner — src/lib/solana/useSigma.ts), then hand the result to the
// server to verify and record.
//
// Two steps, both resumable from the collection page:
//   createCollectionOnChain  — collection + royalty initialize, then POST
//                              /api/collections/[id]/confirm
//   mintNextAsset            — one asset into the collection, then POST
//                              /api/collections/[id]/mints
//
// ── IDEMPOTENT, BECAUSE THE CHAIN LANDS BEFORE THE SERVER HEARS OF IT ──
// A transaction that confirmed through the browser's RPC may not be visible
// yet to the server's node (TX_NOT_FOUND), or the POST may simply fail. If
// the retry rebuilt the transaction it would create a SECOND collection (rent
// paid, config initialised, no row) or a second asset at the same index. So
// every landed-but-unrecorded step is remembered in localStorage and the next
// call re-posts it instead of signing again; TX_NOT_FOUND is retried with a
// pause before anything is given up on.
//
// Nothing here is trusted by the server: both routes re-read the chain.

import { ViewerError, responseErrorCopy } from "@/lib/mint/viewerError";
import { Connection, PublicKey, Transaction, type Keypair } from "@solana/web3.js";
import bs58 from "bs58";
import { SOLANA_RPC_URL } from "@/lib/solanaConfig";
import { PLATFORM_TREASURY, deriveSigmaConfig } from "@/lib/solana/programs";
import { decodeConfigAccount } from "@/lib/solana/marketDecode";
import { readWindowSigner } from "@/lib/solana/useSigma";
import {
  ROYALTY_CONFIG_ACCOUNT_SIZE,
  SIGMA_NFT_ROYALTY_PROGRAM_ID,
  buildCreateCollectionTx,
  buildEnablePublicMintTx,
  buildMintAssetTx,
  buildPaidMintTx,
  buildRoyaltyClaimInstruction,
  buildRoyaltySplitInstruction,
  decodeRoyaltyConfig,
  isNftRoyaltyConfigured,
  royaltyConfigPda,
  unattributedRoyaltyLamports,
} from "@/lib/solana/nftCore";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** `message` is VIEWER COPY at every construction site (components print it
 *  through thrownErrorCopy); `code` is the machine value branched on, never
 *  shown. Raw exception text goes to the console, not into the message. */
export class NftPathError extends ViewerError {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

/** The origin baked into on-chain metadata uris — permanent, so never the
 *  host the creator happened to be on (a preview URL, localhost). The app's
 *  canonical URL when configured, the current origin otherwise. The server
 *  binds on the PATH only, so a non-canonical origin is still recorded. */
function canonicalOrigin(): string {
  const configured = process.env.NEXT_PUBLIC_APP_URL?.trim().replace(/\/+$/, "") ?? "";
  // Only a real public https origin may override the page's own. The first
  // beta collection (2026-11-10) was created from a deployment whose
  // NEXT_PUBLIC_APP_URL still read http://localhost:3000, and that is now its
  // permanent on-chain uri — a dev value must never win over a real origin.
  const usable = /^https:\/\/[^/]+$/.test(configured) && !/localhost|127\.0\.0\.1|\[::1\]/.test(configured);
  return usable ? configured : window.location.origin;
}

function requireSigner() {
  const signer = readWindowSigner();
  if (!signer) throw new NftPathError("NO_WALLET", "Your Sigma wallet is still being set up. Try again in a moment.");
  return signer;
}

/** Sigma's treasury — the destination of the royalty's 1% leg, RECORDED by
 *  `initialize` forever. Read from the launchpad's on-chain Config
 *  (`platform_treasury`), the same source every buy/sell is constrained to
 *  and the same one /confirm checks against. Env fallback for a cluster with
 *  no launchpad Config; the System Program's address (the env default) is
 *  refused. */
async function requireTreasury(connection: Connection): Promise<PublicKey> {
  try {
    const [configPda] = deriveSigmaConfig();
    const info = await connection.getAccountInfo(configPda, "confirmed");
    const cfg = info ? decodeConfigAccount(info.data) : null;
    if (cfg?.platformTreasury) {
      const pk = new PublicKey(cfg.platformTreasury);
      if (!pk.equals(PublicKey.default)) return pk;
    }
  } catch {
    // fall through to the env value
  }
  if (PLATFORM_TREASURY.equals(PublicKey.default)) {
    // Old wording: "Sigma's treasury isn't readable on this cluster (no
    // launchpad Config and no NEXT_PUBLIC_PLATFORM_TREASURY)."
    console.error("[nftCoreClient] treasury unreadable: no launchpad Config and no NEXT_PUBLIC_PLATFORM_TREASURY");
    throw new NftPathError("TREASURY_NOT_CONFIGURED", "Minting isn't available right now — try again shortly.");
  }
  return PLATFORM_TREASURY;
}

/** Is this send failure the public RPC's "Blockhash not found" (or the
 *  blockhash expiring under a slow wallet prompt)? Either means: rebuild with
 *  a fresh blockhash and ask the wallet again — the message itself is fine. */
function isStaleBlockhash(e: unknown): boolean {
  const m = (e as Error)?.message ?? "";
  return /Blockhash not found|block height exceeded|has expired/i.test(m);
}

/** `beforeSend` runs once per attempt, after the wallet signed and before the
 *  bytes go out, with the signature that attempt will land under and the
 *  exact signed bytes. A throw from it aborts with nothing sent. */
async function signSendConfirm(
  connection: Connection,
  tx: Transaction,
  coSigners: Keypair[],
  beforeSend?: (sig: string, signed: Uint8Array) => Promise<void>
): Promise<string> {
  const signer = requireSigner();
  const feePayer = new PublicKey(signer.address);
  // The instructions are the transaction; a fresh Transaction is assembled
  // per attempt so a retry never re-sends a message built on a blockhash the
  // cluster has already dropped (the public devnet RPC answers "Blockhash not
  // found" in simulation for that, and a wallet prompt can outlive one).
  const instructions = [...tx.instructions];
  let lastErr: unknown = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    const fresh = new Transaction();
    for (const ix of instructions) fresh.add(ix);
    const bh = await connection.getLatestBlockhash("confirmed");
    fresh.recentBlockhash = bh.blockhash;
    fresh.feePayer = feePayer;
    // Co-signers first; the wallet's signature is applied last so it covers
    // the final message (the same order useSigma uses for the mint keypair).
    if (coSigners.length) fresh.partialSign(...coSigners);
    let signed: Transaction;
    try {
      signed = await signer.signTransaction(fresh);
    } catch (e) {
      // Old: `Wallet refused to sign: ${raw}` — the wallet's raw text.
      console.warn("[nftCoreClient] wallet refused to sign:", e);
      throw new NftPathError("SIGN_REJECTED", "That didn't go through. Nothing was charged. Try again.");
    }
    if (beforeSend) {
      const own = signed.signature;
      if (!own) throw new NftPathError("SIGN_REJECTED", "That didn't go through. Nothing was charged. Try again.");
      await beforeSend(bs58.encode(own), signed.serialize());
    }
    let sig: string;
    try {
      sig = await connection.sendRawTransaction(signed.serialize(), {
        // The public devnet RPC is load-balanced: the node that simulates
        // may not have the blockhash the node that issued it has, and
        // answers "Blockhash not found" for a hash that is valid cluster-wide
        // (observed 2 of 3 sends on beta, 2026-11-10). The first attempt keeps
        // preflight so a doomed transaction fails here; a retry of THAT error
        // skips it and lets the cluster judge — confirmTransaction below still
        // surfaces a real failure.
        skipPreflight: attempt > 0,
        preflightCommitment: "confirmed",
        maxRetries: 3,
      });
    } catch (e) {
      lastErr = e;
      if (isStaleBlockhash(e) && attempt < 2) {
        await sleep(1500);
        continue;
      }
      // Old: `Send failed: ${raw}` — the RPC's raw text.
      console.error("[nftCoreClient] send failed:", e);
      throw new NftPathError("SEND_FAILED", "This transaction couldn't be sent — try again shortly.");
    }
    const conf = await connection.confirmTransaction(
      { signature: sig, blockhash: bh.blockhash, lastValidBlockHeight: bh.lastValidBlockHeight },
      "confirmed"
    );
    if (conf.value.err) {
      // Old: `Transaction ${sig} failed on chain.`
      console.error("[nftCoreClient] transaction failed on chain:", sig, conf.value.err);
      throw new NftPathError("TX_FAILED", "That transaction failed on chain. Nothing was recorded — try again.");
    }
    return sig;
  }
  // Old: `Send failed: ${raw ?? "stale blockhash"}`
  console.error("[nftCoreClient] send failed after retries:", lastErr ?? "stale blockhash");
  throw new NftPathError("SEND_FAILED", "This transaction couldn't be sent — try again shortly.");
}


/** POST, retrying TX_NOT_FOUND (the server's node has not seen the tx yet)
 *  a few times before surfacing it. Every other refusal is immediate. */
async function postRecorded<T>(url: string, body: unknown): Promise<T> {
  let lastErr: NftPathError | null = null;
  for (let attempt = 0; attempt < 6; attempt++) {
    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify(body),
    });
    const data = (await res.json().catch(() => null)) as (T & { error?: string; message?: string }) | null;
    if (res.ok && data) return data;
    // Old: `data.message ?? data.reasons.join("; ") ?? data.error ?? "HTTP <status>"`
    // — printed bare codes, the developer `reasons` list and status numbers.
    const why = responseErrorCopy(data, "The server couldn't confirm that — try again shortly.");
    if (!data?.message) console.error("[nftCoreClient]", url, res.status, data?.error ?? "");
    lastErr = new NftPathError(data?.error ?? "SERVER", why);
    if (lastErr.code !== "TX_NOT_FOUND") throw lastErr;
    await sleep(2000 + attempt * 1000);
  }
  throw lastErr ?? new NftPathError("SERVER", "The server couldn't confirm that — try again shortly.");
}

/** POST once: a reservation refusal is final (nothing was sent), so there is
 *  nothing to retry here — the viewer presses Mint again. */
async function postReservation(url: string, body: unknown): Promise<void> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    credentials: "same-origin",
    body: JSON.stringify(body),
  });
  const data = (await res.json().catch(() => null)) as { error?: string; message?: string } | null;
  if (res.ok) return;
  if (!data?.message) console.error("[nftCoreClient]", url, res.status, data?.error ?? "");
  throw new NftPathError(data?.error ?? "SERVER", responseErrorCopy(data, "Couldn't hold that piece for you — nothing was sent. Try again."));
}

/* ── pending-step memory ─────────────────────────────────────────────── */

type PendingCreate = { collectionMint: string; createTxSig: string; royaltyBps: number };
type PendingMint = { asset: string; txSig: string; itemIndex: number };

const createKey = (id: string) => `sigma:nft:pending-create:${id}`;
const mintKey = (id: string) => `sigma:nft:pending-mint:${id}`;

function readPending<T>(key: string): T | null {
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}
function writePending(key: string, value: unknown) {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage unavailable: the step is simply not resumable */
  }
}
function clearPending(key: string) {
  try {
    window.localStorage.removeItem(key);
  } catch {
    /* ignore */
  }
}

/* ── step 1 ──────────────────────────────────────────────────────────── */

export type CreateOnChainResult = { collectionMint: string; createTxSig: string; royaltyConfig: string; totalBps: number };

/** The creator signs the collection create + royalty initialize and the
 *  server records the verified result on the Collection row. Resumes a
 *  landed-but-unrecorded create instead of signing a second one. */
export async function createCollectionOnChain(args: {
  collectionId: string;
  name: string;
  royaltyBps: number;
}): Promise<CreateOnChainResult> {
  const signer = requireSigner();
  const connection = new Connection(SOLANA_RPC_URL, "confirmed");
  const creator = new PublicKey(signer.address);

  const pending = readPending<PendingCreate>(createKey(args.collectionId));
  let collectionMint: string;
  let createTxSig: string;
  if (pending && pending.royaltyBps === args.royaltyBps) {
    ({ collectionMint, createTxSig } = pending);
  } else {
    if (!isNftRoyaltyConfigured()) {
      // Audit #9: no sigma-nft-royalty id for this cluster (mainnet without
      // the _MAINNET env). Refuse before the wallet prompt instead of creating
      // a collection whose royalty creator is a PDA of a program that is not
      // there. A landed-but-unrecorded create (above) may still be recorded.
      console.error("[nftCoreClient] sigma-nft-royalty program not configured on this cluster");
      throw new NftPathError("ROYALTY_NOT_CONFIGURED", "Creating on chain isn't available right now — try again shortly.");
    }
    const treasury = await requireTreasury(connection);
    const uri = `${canonicalOrigin()}/api/collections/${args.collectionId}/metadata.json`;
    const built = await buildCreateCollectionTx({
      connection,
      creator,
      name: args.name,
      uri,
      royaltyBps: args.royaltyBps,
      treasury,
    });
    createTxSig = await signSendConfirm(connection, built.tx, [built.collectionKeypair]);
    collectionMint = built.collection.toBase58();
    // Landed. From here on a failure to record must NOT rebuild.
    writePending(createKey(args.collectionId), { collectionMint, createTxSig, royaltyBps: args.royaltyBps } satisfies PendingCreate);
  }

  const confirmed = await postRecorded<{ ok: true; collectionMint: string; royaltyConfig?: string; totalBps?: number }>(
    `/api/collections/${args.collectionId}/confirm`,
    { collectionMint, createTxSig, royaltyBps: args.royaltyBps }
  );
  clearPending(createKey(args.collectionId));
  return {
    collectionMint: confirmed.collectionMint,
    createTxSig,
    royaltyConfig: confirmed.royaltyConfig ?? "",
    totalBps: confirmed.totalBps ?? 100 + args.royaltyBps,
  };
}

/* ── step 2 ──────────────────────────────────────────────────────────── */

export type MintResult = { asset: string; txSig: string; itemIndex: number; minted: number; supply: number };

/** One asset into the collection, owned by the signer (the creator — the
 *  collection's update authority is the only key that can mint into it
 *  today), then recorded. A landed-but-unrecorded asset is recorded first,
 *  and returned, before any new one is signed. */
export async function mintNextAsset(args: {
  collectionId: string;
  collectionMint: string;
  name: string;
  itemIndex: number;
}): Promise<MintResult> {
  const signer = requireSigner();
  const connection = new Connection(SOLANA_RPC_URL, "confirmed");
  const authority = new PublicKey(signer.address);

  const pending = readPending<PendingMint>(mintKey(args.collectionId));
  if (pending) {
    const rec = await recordCreatorMint(args.collectionId, pending);
    return { asset: pending.asset, txSig: pending.txSig, itemIndex: rec.itemIndex, minted: rec.minted, supply: rec.supply };
  }

  // The NEXT index from the server, read right before building (audit F074):
  // `args.itemIndex` is a server-rendered prop that a public buyer's
  // reservation may already have moved past, and an asset minted at a taken
  // index is a duplicate on chain that /mints can only refuse.
  const itemIndex = await nextItemIndex(args.collectionId, args.itemIndex);
  const uri = `${canonicalOrigin()}/api/collections/${args.collectionId}/items/${itemIndex}/metadata.json`;
  const built = await buildMintAssetTx({
    connection,
    authority,
    owner: authority,
    collection: new PublicKey(args.collectionMint),
    name: `${args.name} #${itemIndex}`,
    uri,
  });
  const asset = built.asset.toBase58();
  // RESERVE BEFORE SENDING (audit F073 wave 2), as the paid path does: the
  // index moves under the counter and a PENDING row names this asset, so its
  // metadata.json serves the real traits and art the moment an indexer reads
  // it, and a landed asset whose record below never arrives is still settled
  // by the reconcile cron. Re-posted per signing attempt (a stale-blockhash
  // retry signs again under a new signature).
  // The attempt the server currently holds the index for, if any.
  let held: { sig: string; signed: Uint8Array } | null = null;
  let txSig: string;
  try {
    txSig = await signSendConfirm(connection, built.tx, [built.assetKeypair], async (sig, signed) => {
      await postReservation(`/api/collections/${args.collectionId}/mints`, {
        reserve: true,
        mintAddress: asset,
        txSig: sig,
        itemIndex,
        owner: authority.toBase58(),
      });
      held = { sig, signed };
    });
  } catch (e) {
    // The send failed AFTER a reservation (preflight rejection, on-chain
    // error, expiry, or a send/confirm error): ask for the index back now
    // (audit F073 wave 3). Left to the reconcile cron, the index stayed held
    // for 5 minutes; a second Mint inside that window took N+1 and the
    // cron's later release of N left a permanent hole. The server releases
    // only on proof the transaction did not and cannot land, so asking on
    // every failure is safe.
    const h = held as { sig: string; signed: Uint8Array } | null;
    if (h) await releaseCreatorReservation(args.collectionId, asset, h.sig, h.signed);
    throw e;
  }
  const landed = { asset, txSig, itemIndex } satisfies PendingMint;
  writePending(mintKey(args.collectionId), landed);

  const rec = await recordCreatorMint(args.collectionId, landed);
  return { asset, txSig, itemIndex: rec.itemIndex, minted: rec.minted, supply: rec.supply };
}

/** POSTs the release of a reserved creator mint whose send failed (see
 *  releaseCreatorMint in /api/collections/[id]/mints). The first ask is
 *  awaited, so a provable failure (preflight rejection, on-chain error) frees
 *  the index before the viewer can press Mint again. NOT_SETTLED means the
 *  transaction could still land (its blockhash is live and it simulates
 *  clean); the ask repeats in the background until the blockhash has
 *  expired. Never throws — the reconcile cron is the backstop for a closed
 *  tab or a server that could not read the chain. */
async function releaseCreatorReservation(collectionId: string, asset: string, sig: string, signed: Uint8Array): Promise<void> {
  const body = JSON.stringify({
    release: true,
    mintAddress: asset,
    txSig: sig,
    tx: Buffer.from(signed).toString("base64"),
  });
  const ask = async (): Promise<"done" | "again"> => {
    try {
      const res = await fetch(`/api/collections/${collectionId}/mints`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "same-origin",
        body,
      });
      if (res.ok) return "done";
      const data = (await res.json().catch(() => null)) as { error?: string } | null;
      // NOT_SETTLED: could still land. 5xx / 429: the server could not judge.
      if (data?.error === "NOT_SETTLED" || res.status >= 500 || res.status === 429) return "again";
      console.warn("[nftCoreClient] reservation release refused:", res.status, data?.error ?? "");
      return "done";
    } catch {
      return "again";
    }
  };
  if ((await ask()) === "done") return;
  // A blockhash lives ~60–90 s; asking for ~2 minutes covers it.
  void (async () => {
    for (let i = 0; i < 8; i++) {
      await sleep(15_000);
      if ((await ask()) === "done") return;
    }
  })();
}

/** The live `minted` counter, which IS the next index. Falls back to the
 *  caller's figure only when the read itself fails (the server re-checks the
 *  index on record either way). */
async function nextItemIndex(collectionId: string, fallback: number): Promise<number> {
  try {
    const res = await fetch(`/api/collections/${collectionId}/mints`, { cache: "no-store", credentials: "same-origin" });
    const data = (await res.json().catch(() => null)) as { minted?: number; supply?: number } | null;
    if (res.ok && typeof data?.minted === "number") {
      if (typeof data.supply === "number" && data.minted >= data.supply) {
        throw new NftPathError("SOLD_OUT", "Every item in this drop is minted.");
      }
      return data.minted;
    }
  } catch (e) {
    if (e instanceof NftPathError) throw e;
  }
  return fallback;
}

/** Codes /mints answers that a re-post of the SAME asset can never turn into
 *  a success. The pending record is dropped on them, or every later tap would
 *  re-post it and the creator's Mint button would be stuck on that error in
 *  this browser for good (audit F074). */
const TERMINAL_RECORD_CODES = /^(ALREADY_RECORDED|SOLD_OUT|URI_MISMATCH|INDEX_BEYOND_SUPPLY|INDEX_MISMATCH|WRONG_COLLECTION|NOT_AN_ASSET|TX_MISMATCH|TX_FAILED)$/;

async function recordCreatorMint(collectionId: string, p: PendingMint): Promise<{ itemIndex: number; minted: number; supply: number }> {
  try {
    const rec = await postRecorded<{ ok: true; itemIndex: number; minted: number; supply: number }>(
      `/api/collections/${collectionId}/mints`,
      { mintAddress: p.asset, txSig: p.txSig, itemIndex: p.itemIndex }
    );
    clearPending(mintKey(collectionId));
    return rec;
  } catch (e) {
    if (e instanceof NftPathError && TERMINAL_RECORD_CODES.test(e.code)) {
      clearPending(mintKey(collectionId));
      if (e.code === "ALREADY_RECORDED") {
        // Either the first record landed and its answer was lost, or another
        // mint took this index first. Both leave nothing to retry here.
        throw new NftPathError("ALREADY_RECORDED", "That mint is already recorded, or its piece was taken first. Refresh the page and mint again.");
      }
    }
    throw e;
  }
}

/* ── public (buyer-paid) minting ─────────────────────────────────────── */

async function mintAuthorityAddress(): Promise<PublicKey> {
  const res = await fetch("/api/nft/mint-authority", { cache: "no-store", credentials: "same-origin" });
  const data = (await res.json().catch(() => null)) as { address?: string | null } | null;
  // Old wording: "Public minting is not configured on this deployment."
  if (!data?.address) throw new NftPathError("PUBLIC_MINT_UNAVAILABLE", "Public minting isn't available right now — try again shortly.");
  return new PublicKey(data.address);
}

/** The creator's one signature that opens the collection to buyers: Sigma's
 *  mint authority becomes an UpdateDelegate additional delegate, then the
 *  server verifies it on chain and records it. */
export async function enablePublicMint(args: { collectionId: string; collectionMint: string }): Promise<{ mintDelegate: string }> {
  const signer = requireSigner();
  const connection = new Connection(SOLANA_RPC_URL, "confirmed");
  const creator = new PublicKey(signer.address);
  const delegate = await mintAuthorityAddress();
  const built = await buildEnablePublicMintTx({
    connection,
    creator,
    collection: new PublicKey(args.collectionMint),
    mintDelegate: delegate,
  });
  await signSendConfirm(connection, built.tx, []);
  const rec = await postRecorded<{ ok: true; mintDelegate: string }>(`/api/collections/${args.collectionId}/public-mint/confirm`, {});
  return { mintDelegate: rec.mintDelegate };
}

export type MintQuoteView = {
  priceMicroUsd: bigint;
  priceLamports: bigint;
  feeLamports: bigint;
  feeMicroUsd: bigint;
  solUsd: number;
  itemIndex: number;
};

/** Price a buyer's mint now — what the Mint button shows before the prompt. */
export async function quoteBuyMint(collectionId: string): Promise<MintQuoteView> {
  const q = await postRecorded<{
    ok: true;
    priceMicroUsd: string;
    priceLamports: string;
    feeLamports: string;
    feeMicroUsd: string;
    solUsd: number;
    itemIndex: number;
  }>(`/api/collections/${collectionId}/mint/quote`, {});
  return {
    priceMicroUsd: BigInt(q.priceMicroUsd),
    priceLamports: BigInt(q.priceLamports),
    feeLamports: BigInt(q.feeLamports),
    feeMicroUsd: BigInt(q.feeMicroUsd),
    solUsd: q.solUsd,
    itemIndex: q.itemIndex,
  };
}

export type BuyMintResult = { asset: string; txSig: string; itemIndex: number; minted: number; supply: number; paidLamports: bigint; feeLamports: bigint };

const buyKey = (id: string) => `sigma:nft:pending-buy:${id}`;

/** What became of a mint this browser signed and heard nothing definite about, by the
 *  same bytes, so it is never paid for twice. Null when it has none. */
export async function resumeBuy(collectionId: string): Promise<BuyMintResult | null> {
  const pending = readPending<{ tx: string }>(buyKey(collectionId));
  if (!pending) return null;
  try {
    const r = await submitBuy(collectionId, pending.tx);
    clearPending(buyKey(collectionId));
    return r;
  } catch (e) {
    // A transaction the server will never accept (index taken, price moved,
    // definitively not landed, drop closed before it was reserved) is
    // dropped so the buyer can build a fresh one; anything else is kept —
    // MINT_PENDING above all: that tx may still land, and building another
    // would charge the buyer twice.
    if (e instanceof NftPathError && /INDEX_STALE|PRICE_MOVED|SEND_FAILED|TX_SHAPE|UNSIGNED|SOLD_OUT|NOT_LIVE|MINT_ENDED|NOT_USD_PRICED/.test(e.code)) {
      clearPending(buyKey(collectionId));
    }
    throw e;
  }
}

/**
 * The buyer's mint, one wallet prompt: quote → build (price → creator, 1% →
 * treasury, createV1 with Sigma's mint authority as authority) → the buyer
 * signs → the server verifies every instruction, co-signs and sends.
 *
 * The signed bytes are remembered until the server has answered, so a failed
 * POST re-posts the SAME transaction (idempotent on its id) rather than
 * asking the buyer to pay again.
 */
export async function buyMint(args: { collectionId: string; name: string }): Promise<BuyMintResult> {
  const signer = requireSigner();
  const connection = new Connection(SOLANA_RPC_URL, "confirmed");
  const buyer = new PublicKey(signer.address);

  try {
    const resumed = await resumeBuy(args.collectionId);
    if (resumed) return resumed;
  } catch (e) {
    // Dropped: this one is built fresh. Still kept: it surfaces.
    if (readPending(buyKey(args.collectionId))) throw e;
  }

  const q = await postRecorded<{
    ok: true;
    collectionMint: string;
    creator: string;
    treasury: string;
    mintDelegate: string;
    itemIndex: number;
    priceLamports: string;
  }>(`/api/collections/${args.collectionId}/mint/quote`, {});
  const uri = `${canonicalOrigin()}/api/collections/${args.collectionId}/items/${q.itemIndex}/metadata.json`;
  const built = await buildPaidMintTx({
    connection,
    buyer,
    creator: new PublicKey(q.creator),
    treasury: new PublicKey(q.treasury),
    mintDelegate: new PublicKey(q.mintDelegate),
    collection: new PublicKey(q.collectionMint),
    priceLamports: BigInt(q.priceLamports),
    name: `${args.name} #${q.itemIndex}`,
    uri,
  });
  const bh = await connection.getLatestBlockhash("confirmed");
  built.tx.recentBlockhash = bh.blockhash;
  built.tx.feePayer = buyer;
  built.tx.partialSign(built.assetKeypair);
  let signed: Transaction;
  try {
    signed = await signer.signTransaction(built.tx);
  } catch (e) {
    // Old: `Wallet refused to sign: ${raw}` — the wallet's raw text.
    console.warn("[nftCoreClient] wallet refused to sign:", e);
    throw new NftPathError("SIGN_REJECTED", "That didn't go through. Nothing was charged. Try again.");
  }
  // Partial: the mint authority's slot is the server's to fill.
  const bytes = Buffer.from(signed.serialize({ requireAllSignatures: false, verifySignatures: false })).toString("base64");
  writePending(buyKey(args.collectionId), { tx: bytes });
  const r = await submitBuy(args.collectionId, bytes);
  clearPending(buyKey(args.collectionId));
  return r;
}

type SubmitBuyResponse =
  | { pending: true; txSig: string; message?: string }
  | {
      pending?: undefined;
      ok: true;
      asset: string;
      txSig: string;
      itemIndex: number;
      minted: number;
      supply: number;
      paidLamports?: string;
      feeLamports?: string;
    };

/** POST the signed mint. A 202 { pending: true } means the server sent it but
 *  could not yet show whether it landed (audit #14): that is NOT a failure.
 *  Re-post the SAME bytes a few times — the server resolves a PENDING row by
 *  its signature status before re-sending — and if it is still unsettled,
 *  throw MINT_PENDING with the signed bytes kept in localStorage, so the next
 *  Mint tap resumes this transaction instead of building (and charging) a
 *  second one. */
async function submitBuy(collectionId: string, txBase64: string): Promise<BuyMintResult> {
  let r: SubmitBuyResponse | null = null;
  // Two posts at most: each can block up to the server's ~30 s confirm
  // budget, so more would leave the buyer on a spinner for minutes.
  for (let attempt = 0; attempt < 2; attempt++) {
    if (attempt > 0) await sleep(4000);
    r = await postRecorded<SubmitBuyResponse>(`/api/collections/${collectionId}/mint/submit`, { tx: txBase64 });
    if (!r.pending) break;
  }
  if (!r || r.pending) {
    throw new NftPathError("MINT_PENDING", "Your mint was sent and is still confirming. Tap Mint again in a minute to check — you won't be charged twice.");
  }
  return {
    asset: r.asset,
    txSig: r.txSig,
    itemIndex: r.itemIndex,
    minted: r.minted,
    supply: r.supply,
    paidLamports: BigInt(r.paidLamports ?? "0"),
    feeLamports: BigInt(r.feeLamports ?? "0"),
  };
}


/* ── Resale royalties: read the splitter, split, claim ─────────────────── */

/** What the connected wallet can collect from a collection's royalty
 *  splitter. Every resale royalty lands on the RoyaltyConfig PDA (the sole
 *  creator on the mpl-core Royalties plugin); `split` attributes it to the
 *  two ledgers and `claim` pays the signer theirs. `role` is null when the
 *  wallet is neither the recorded creator nor the recorded treasury — the
 *  program refuses anyone else (NotAParty). */
export type RoyaltyView = {
  role: "creator" | "treasury" | null;
  /** Already on this wallet's ledger. */
  claimableLamports: bigint;
  /** Arrived on the PDA, not yet split — this wallet's share of it. */
  pendingShareLamports: bigint;
  royaltyBps: number;
};

async function readRoyaltyState(connection: Connection, collection: PublicKey) {
  if (!isNftRoyaltyConfigured()) {
    throw new NftPathError("ROYALTY_NOT_CONFIGURED", "Royalties aren't available on this network yet.");
  }
  const info = await connection.getAccountInfo(royaltyConfigPda(collection), "confirmed");
  const config = info && info.owner.equals(SIGMA_NFT_ROYALTY_PROGRAM_ID) ? decodeRoyaltyConfig(info.data) : null;
  if (!info || !config) {
    throw new NftPathError("NO_ROYALTY_CONFIG", "This collection has no royalty splitter on chain.");
  }
  const rent = BigInt(await connection.getMinimumBalanceForRentExemption(ROYALTY_CONFIG_ACCOUNT_SIZE, "confirmed"));
  const unattributed = unattributedRoyaltyLamports(config, BigInt(info.lamports), rent);
  return { config, unattributed };
}

/** Read the splitter for the connected wallet. The pending share mirrors the
 *  program's split_amount: the treasury takes 100 / (100 + royalty_bps) of
 *  what arrived (floor) and the creator the rest. */
export async function readRoyalties(collectionMint: string): Promise<RoyaltyView> {
  const signer = requireSigner();
  const connection = new Connection(SOLANA_RPC_URL, "confirmed");
  const me = new PublicKey(signer.address);
  const { config, unattributed } = await readRoyaltyState(connection, new PublicKey(collectionMint));
  const role = me.equals(config.creator) ? "creator" : me.equals(config.treasury) ? "treasury" : null;
  const total = BigInt(100 + config.royaltyBps);
  const toSigma = (unattributed * 100n) / total;
  const toCreator = unattributed - toSigma;
  return {
    role,
    claimableLamports: role === "creator" ? config.claimableCreator : role === "treasury" ? config.claimableTreasury : 0n,
    pendingShareLamports: role === "creator" ? toCreator : role === "treasury" ? toSigma : 0n,
    royaltyBps: config.royaltyBps,
  };
}

/** One signature: `split` (only when something new arrived — the program
 *  refuses an empty split) then `claim`, paying the connected wallet its own
 *  ledger. The chain is re-read afterwards so the caller shows what is left,
 *  not what it assumed. */
export async function claimRoyalties(args: { collectionMint: string }): Promise<{ txSig: string; after: RoyaltyView }> {
  const signer = requireSigner();
  const connection = new Connection(SOLANA_RPC_URL, "confirmed");
  const me = new PublicKey(signer.address);
  const collection = new PublicKey(args.collectionMint);
  const { config, unattributed } = await readRoyaltyState(connection, collection);
  if (!me.equals(config.creator) && !me.equals(config.treasury)) {
    throw new NftPathError("NOT_A_PARTY", "Only the collection's creator wallet or Sigma's treasury can claim these royalties.");
  }
  const tx = new Transaction();
  if (unattributed > 0n) tx.add(buildRoyaltySplitInstruction({ cranker: me, collection }));
  tx.add(buildRoyaltyClaimInstruction({ claimant: me, collection }));
  const txSig = await signSendConfirm(connection, tx, []);
  return { txSig, after: await readRoyalties(args.collectionMint) };
}

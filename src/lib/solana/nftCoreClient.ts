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

import { Connection, PublicKey, Transaction, type Keypair } from "@solana/web3.js";
import { SOLANA_RPC_URL } from "@/lib/solanaConfig";
import { PLATFORM_TREASURY, deriveSigmaConfig } from "@/lib/solana/programs";
import { decodeConfigAccount } from "@/lib/solana/marketDecode";
import { readWindowSigner } from "@/lib/solana/useSigma";
import { buildCreateCollectionTx, buildMintAssetTx } from "@/lib/solana/nftCore";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class NftPathError extends Error {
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
  if (!signer) throw new NftPathError("NO_WALLET", "Connect your Sigma wallet to sign this.");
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
    throw new NftPathError(
      "TREASURY_NOT_CONFIGURED",
      "Sigma's treasury isn't readable on this cluster (no launchpad Config and no NEXT_PUBLIC_PLATFORM_TREASURY)."
    );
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

async function signSendConfirm(connection: Connection, tx: Transaction, coSigners: Keypair[]): Promise<string> {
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
      throw new NftPathError("SIGN_REJECTED", `Wallet refused to sign: ${(e as Error).message}`);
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
      throw new NftPathError("SEND_FAILED", `Send failed: ${(e as Error).message}`);
    }
    const conf = await connection.confirmTransaction(
      { signature: sig, blockhash: bh.blockhash, lastValidBlockHeight: bh.lastValidBlockHeight },
      "confirmed"
    );
    if (conf.value.err) throw new NftPathError("TX_FAILED", `Transaction ${sig} failed on chain.`);
    return sig;
  }
  throw new NftPathError("SEND_FAILED", `Send failed: ${(lastErr as Error)?.message ?? "stale blockhash"}`);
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
    const data = (await res.json().catch(() => null)) as (T & { error?: string; message?: string; reasons?: string[] }) | null;
    if (res.ok && data) return data;
    const why = data?.message ?? (data?.reasons ? data.reasons.join("; ") : data?.error) ?? `HTTP ${res.status}`;
    lastErr = new NftPathError(data?.error ?? "SERVER", why);
    if (lastErr.code !== "TX_NOT_FOUND") throw lastErr;
    await sleep(2000 + attempt * 1000);
  }
  throw lastErr ?? new NftPathError("SERVER", "The server could not confirm the transaction.");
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
    const rec = await postRecorded<{ ok: true; itemIndex: number; minted: number; supply: number }>(
      `/api/collections/${args.collectionId}/mints`,
      { mintAddress: pending.asset, txSig: pending.txSig, itemIndex: pending.itemIndex }
    );
    clearPending(mintKey(args.collectionId));
    return { asset: pending.asset, txSig: pending.txSig, itemIndex: rec.itemIndex, minted: rec.minted, supply: rec.supply };
  }

  const uri = `${canonicalOrigin()}/api/collections/${args.collectionId}/items/${args.itemIndex}/metadata.json`;
  const built = await buildMintAssetTx({
    connection,
    authority,
    owner: authority,
    collection: new PublicKey(args.collectionMint),
    name: `${args.name} #${args.itemIndex}`,
    uri,
  });
  const txSig = await signSendConfirm(connection, built.tx, [built.assetKeypair]);
  const asset = built.asset.toBase58();
  writePending(mintKey(args.collectionId), { asset, txSig, itemIndex: args.itemIndex } satisfies PendingMint);

  const rec = await postRecorded<{ ok: true; itemIndex: number; minted: number; supply: number }>(
    `/api/collections/${args.collectionId}/mints`,
    { mintAddress: asset, txSig, itemIndex: args.itemIndex }
  );
  clearPending(mintKey(args.collectionId));
  return { asset, txSig, itemIndex: rec.itemIndex, minted: rec.minted, supply: rec.supply };
}

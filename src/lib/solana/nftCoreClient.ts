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
// Nothing here is trusted by the server: both routes re-read the chain.

import { Connection, PublicKey, type Keypair, type Transaction } from "@solana/web3.js";
import { SOLANA_RPC_URL } from "@/lib/solanaConfig";
import { PLATFORM_TREASURY, deriveSigmaConfig } from "@/lib/solana/programs";
import { decodeConfigAccount } from "@/lib/solana/marketDecode";
import { readWindowSigner } from "@/lib/solana/useSigma";
import { buildCreateCollectionTx, buildMintAssetTx } from "@/lib/solana/nftCore";

export class NftPathError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

function requireSigner() {
  const signer = readWindowSigner();
  if (!signer) throw new NftPathError("NO_WALLET", "Connect your Sigma wallet to sign this.");
  return signer;
}

/** Sigma's treasury — the destination of the royalty's 1% leg, RECORDED by
 *  `initialize` forever. Read from the launchpad's on-chain Config
 *  (`platform_treasury`), the same source every buy/sell is constrained to,
 *  so the NFT leg and the token leg can never name two treasuries. The env
 *  value is only a fallback for a cluster without the launchpad Config; the
 *  System Program's address (the env default when unset) is refused — a
 *  config naming it could never pay Sigma out. */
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

async function signSendConfirm(connection: Connection, tx: Transaction, coSigners: Keypair[]): Promise<string> {
  const signer = requireSigner();
  const bh = await connection.getLatestBlockhash("confirmed");
  tx.recentBlockhash = bh.blockhash;
  tx.feePayer = new PublicKey(signer.address);
  // Co-signers first; the wallet's signature is applied last so it covers
  // the final message (the same order useSigma uses for the mint keypair).
  if (coSigners.length) tx.partialSign(...coSigners);
  let signed: Transaction;
  try {
    signed = await signer.signTransaction(tx);
  } catch (e) {
    throw new NftPathError("SIGN_REJECTED", `Wallet refused to sign: ${(e as Error).message}`);
  }
  const sig = await connection.sendRawTransaction(signed.serialize(), { skipPreflight: false, maxRetries: 3 });
  const conf = await connection.confirmTransaction(
    { signature: sig, blockhash: bh.blockhash, lastValidBlockHeight: bh.lastValidBlockHeight },
    "confirmed"
  );
  if (conf.value.err) throw new NftPathError("TX_FAILED", `Transaction ${sig} failed on chain.`);
  return sig;
}

async function postJson<T>(url: string, body: unknown): Promise<T> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    credentials: "same-origin",
    body: JSON.stringify(body),
  });
  const data = (await res.json().catch(() => null)) as (T & { error?: string; message?: string; reasons?: string[] }) | null;
  if (!res.ok || !data) {
    const why = data?.message ?? (data?.reasons ? data.reasons.join("; ") : data?.error) ?? `HTTP ${res.status}`;
    throw new NftPathError(data?.error ?? "SERVER", why);
  }
  return data;
}

export type CreateOnChainResult = { collectionMint: string; createTxSig: string; royaltyConfig: string; totalBps: number };

/** Step 1. The creator signs the collection create + royalty initialize and
 *  the server records the verified result on the Collection row. */
export async function createCollectionOnChain(args: {
  collectionId: string;
  name: string;
  royaltyBps: number;
}): Promise<CreateOnChainResult> {
  const signer = requireSigner();
  const connection = new Connection(SOLANA_RPC_URL, "confirmed");
  const treasury = await requireTreasury(connection);
  const creator = new PublicKey(signer.address);
  const uri = `${window.location.origin}/api/collections/${args.collectionId}/metadata.json`;
  const built = await buildCreateCollectionTx({
    connection,
    creator,
    name: args.name.slice(0, 32),
    uri,
    royaltyBps: args.royaltyBps,
    treasury,
  });
  const createTxSig = await signSendConfirm(connection, built.tx, [built.collectionKeypair]);
  const confirmed = await postJson<{ ok: true; collectionMint: string; royaltyConfig: string; totalBps: number }>(
    `/api/collections/${args.collectionId}/confirm`,
    { collectionMint: built.collection.toBase58(), createTxSig, royaltyBps: args.royaltyBps, creatorWallet: creator.toBase58() }
  );
  return { collectionMint: confirmed.collectionMint, createTxSig, royaltyConfig: confirmed.royaltyConfig, totalBps: confirmed.totalBps };
}

export type MintResult = { asset: string; txSig: string; minted: number; supply: number };

/** Step 2. One asset into the collection, owned by the signer (the creator —
 *  the collection's update authority is the only key that can mint into it
 *  today), then recorded. `itemIndex` names the piece's metadata. */
export async function mintNextAsset(args: {
  collectionId: string;
  collectionMint: string;
  name: string;
  itemIndex: number;
}): Promise<MintResult> {
  const signer = requireSigner();
  const connection = new Connection(SOLANA_RPC_URL, "confirmed");
  const authority = new PublicKey(signer.address);
  const uri = `${window.location.origin}/api/collections/${args.collectionId}/items/${args.itemIndex}/metadata.json`;
  const built = await buildMintAssetTx({
    connection,
    authority,
    owner: authority,
    collection: new PublicKey(args.collectionMint),
    name: `${args.name} #${args.itemIndex}`.slice(0, 32),
    uri,
  });
  const txSig = await signSendConfirm(connection, built.tx, [built.assetKeypair]);
  const rec = await postJson<{ ok: true; minted: number; supply: number }>(`/api/collections/${args.collectionId}/mints`, {
    mintAddress: built.asset.toBase58(),
    txSig,
    itemIndex: args.itemIndex,
  });
  return { asset: built.asset.toBase58(), txSig, minted: rec.minted, supply: rec.supply };
}

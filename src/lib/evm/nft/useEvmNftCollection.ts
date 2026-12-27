"use client";

// The browser half of the EVM NFT path (Robinhood Chain + Ethereum): deploy a
// SigmaBasicNFT from the creator's Privy EMBEDDED EVM wallet, mint from the
// buyer's, claim proceeds — each one recorded by a server route that re-reads
// the chain.
//
// ── THE useEvmLaunch / useEvmBigRed SHAPE, ON PURPOSE ──
// viem + Privy's sendEvmEoaTransaction (no wagmi — the app mounts no
// WagmiProvider), the EMBEDDED wallet explicitly (findEmbeddedWallet — never
// "the first ethereum wallet": a collection's `creator` is immutable), the
// same receipt wait.
//
// ── THE DEPLOY AND THE MINT ARE NEVER SPONSORED (2026-11-15) ──
// Both go out as plain transactions from the embedded wallet, whatever the
// app-wide sponsorship switch says. The server only records a deploy that is
// a plain contract creation sent BY the creator (evmNftVerify.ts: `to` null,
// the input starting with the creation bytecode, creator() == the sender),
// and a sponsored send is relayed — not that shape — so with the switch on,
// every deploy would be refused as permanent and its contract orphaned. The
// panel already tells the creator they pay the network fee. Pinned by
// scripts/verify-robinhood-nft.ts. Claiming proceeds is a plain call nothing
// re-verifies, so it still follows the switch.
//
// ── WHAT THE VIEWER IS TOLD (founder 2026-11-12) ──
// EvmNftError is a ViewerError: every message is a fixed sentence written
// for the person pressing the button. Hashes, addresses, chain ids, the
// wallet's or the node's own error text and a route's bare code go to the
// console, never into a message. Pinned by scripts/verify-viewer-copy.ts §I.
//
// ── IDEMPOTENT, BECAUSE THE CHAIN LANDS BEFORE THE SERVER HEARS OF IT ──
// Like nftCoreClient.ts: a deploy (or mint) is remembered in localStorage the
// moment the wallet returns its hash — BEFORE the receipt wait, which can time
// out (viem: 180 s) or hit an RPC error while the tx still lands — and the next
// call resumes it instead of signing again: a second deploy would be a second
// contract with no row, a second mint a second payment. TX_NOT_FOUND (the
// server's node is behind the browser's) is retried with a pause.
//
// The memory is DROPPED (review 2026-11-11) when it can never succeed, so it
// cannot jam the browser: on a server refusal that is permanent for that tx
// (PERMANENT_* below), on a reverted receipt, and when the hash is unknown to
// the chain for longer than DROPPED_AFTER_MS (dropped/replaced in the mempool).
//
// The creation bytecode (≈9 KB) is loaded by DYNAMIC import inside
// deployCollection only, so no page pays for it until someone deploys.

import { useCallback, useMemo } from "react";
import { createPublicClient, encodeFunctionData, getAddress, http, isAddress, type Chain, type PublicClient } from "viem";

import { usePrivySnapshot } from "@/lib/privy/PrivyAppProvider";
import { findEmbeddedWallet } from "@/lib/privy/selectWallet";
import { evmSponsorshipEnabled } from "@/lib/gas/policy";
import { responseErrorCopy, ViewerError } from "@/lib/mint/viewerError";
import { ethereumChain } from "@/lib/wallets/evmChains";
import { robinhoodChain } from "@/lib/wallets/robinhoodChain";
// TYPE-only: evmNftVerify imports the artifact module (creation + runtime
// bytecode), so its values are loaded by dynamic import where they are used.
import type { EvmDeployArgsWire } from "./evmNftVerify";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** A failure of this path. `message` is viewer copy by construction (it is a
 *  ViewerError); `code` is what callers branch on and is never displayed. */
export class EvmNftError extends ViewerError {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
    this.name = "EvmNftError";
  }
}

/** The slice of SigmaBasicNFT the browser calls on an already-deployed
 *  contract. Hand-written (the full ABI lives in the generated module, which
 *  is loaded only for the deploy); each entry must match the .sol exactly —
 *  `npm run verify:evm-nft-artifact` checks every name, input list and
 *  mutability here against the freshly compiled ABI. */
const NFT_CALL_ABI = [
  { type: "function", name: "mintPriceWei", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] },
  { type: "function", name: "totalMinted", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] },
  { type: "function", name: "maxSupply", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] },
  { type: "function", name: "mintingOpen", stateMutability: "view", inputs: [], outputs: [{ type: "bool" }] },
  { type: "function", name: "claimable", stateMutability: "view", inputs: [{ name: "", type: "address" }], outputs: [{ type: "uint256" }] },
  { type: "function", name: "unsplitRoyalty", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] },
  { type: "function", name: "mint", stateMutability: "payable", inputs: [{ name: "quantity", type: "uint256" }], outputs: [] },
  { type: "function", name: "claim", stateMutability: "nonpayable", inputs: [], outputs: [] },
  { type: "function", name: "splitRoyalty", stateMutability: "nonpayable", inputs: [], outputs: [] },
] as const;

/** The viem chain for a chain id THIS deployment serves (registry-driven). */
export function evmNftChainById(chainId: number): Chain | null {
  if (chainId === robinhoodChain.id) return robinhoodChain;
  if (chainId === ethereumChain.id) return ethereumChain;
  return null;
}

function clientFor(chainId: number): PublicClient {
  const chain = evmNftChainById(chainId);
  if (!chain) {
    console.warn(`[evm-nft] chain ${chainId} is not served here (Robinhood ${robinhoodChain.id}, Ethereum ${ethereumChain.id}).`);
    throw new EvmNftError("WRONG_NETWORK", "This collection is on a network this app isn't set up for.");
  }
  return createPublicClient({ chain, transport: http(chain.rpcUrls.default.http[0]) }) as PublicClient;
}

/** /evm/confirm refusals that no retry of the SAME tx can turn into a 200. */
const PERMANENT_DEPLOY_REFUSALS = new Set([
  "PRICE_MISMATCH",
  "MISMATCH",
  "WRONG_BYTECODE",
  "NOT_A_CREATE",
  "TX_FAILED",
  "CONTRACT_TAKEN",
  "DEPLOY_TX_TAKEN",
  "ALREADY_DEPLOYED",
  "WRONG_CHAIN",
  "FORBIDDEN",
  "NOT_FOUND",
  "INVALID_BODY",
]);
/** /evm/mints refusals that no retry of the SAME tx can turn into a 200. */
const PERMANENT_MINT_REFUSALS = new Set([
  "NOT_YOUR_MINT",
  "TX_FAILED",
  "NO_MINTS",
  // The route no longer answers this one: it records every token of a
  // transaction (M3). Listed for an answer from a build that still does.
  "MULTI_MINT_UNRECORDABLE",
  "TX_TAKEN",
  "TOKEN_BEYOND_SUPPLY",
  "ALREADY_RECORDED",
  "NOT_SIGMA_COLLECTION",
  "NOT_ON_CHAIN",
  "NOT_FOUND",
  "INVALID_BODY",
]);
/** A remembered hash the chain has never heard of, this long after it was
 *  sent, was dropped or replaced — forget it and sign afresh. */
const DROPPED_AFTER_MS = 15 * 60 * 1000;

/** Wait for a successful receipt. A wait that times out or loses the RPC is
 *  NOT a failed tx — it says so, and the remembered hash resumes it. */
async function waitLanded(client: PublicClient, hash: `0x${string}`) {
  let receipt;
  try {
    receipt = await client.waitForTransactionReceipt({ hash });
  } catch (e) {
    console.warn(`[evm-nft] waiting for ${hash} did not finish:`, e);
    throw new EvmNftError(
      "TX_PENDING",
      "Your transaction was sent but hasn't confirmed yet. Don't sign again — press the same button in a minute and it picks this one up."
    );
  }
  if (receipt.status !== "success") {
    console.warn(`[evm-nft] ${hash} reverted on chain.`);
    throw new EvmNftError("TX_REVERTED", "That transaction failed on chain, so nothing was recorded. You can try again.");
  }
  return { hash, receipt, client };
}

/** POST, retrying TX_NOT_FOUND a few times; every other refusal is immediate. */
async function postRecorded<T>(url: string, body: unknown): Promise<T> {
  let lastErr: EvmNftError | null = null;
  for (let attempt = 0; attempt < 6; attempt++) {
    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify(body),
    });
    const data = (await res.json().catch(() => null)) as (T & { error?: string; message?: string }) | null;
    if (res.ok && data) return data;
    // The route's `message` is viewer copy; its `error` is a machine code and
    // is kept ONLY as the code this file branches on. Old: the shown text fell
    // back to the bare code, then to "HTTP <status>".
    const why = responseErrorCopy(data, "Couldn't confirm that — try again shortly.");
    const code = typeof data?.error === "string" ? data.error : "SERVER";
    console.warn(`[evm-nft] ${url} answered ${res.status} ${code}`);
    lastErr = new EvmNftError(code, why);
    if (lastErr.code !== "TX_NOT_FOUND") throw lastErr;
    await sleep(2000 + attempt * 1000);
  }
  throw lastErr ?? new EvmNftError("SERVER", "Couldn't confirm that — try again shortly.");
}

/* ── pending-step memory ─────────────────────────────────────────────── */

const deployKey = (id: string) => `sigma:evm-nft:pending-deploy:${id}`;
const mintKey = (id: string) => `sigma:evm-nft:pending-mint:${id}`;
type Pending = {
  txHash: `0x${string}`;
  chainId: number;
  /** When the wallet returned the hash (ms). */
  at?: number;
  /** The deploy offer's signed record, re-sent to /evm/confirm. */
  offerToken?: string | null;
  /** How many tokens a mint asked for; one where it does not say. */
  quantity?: number;
};

function readPending(key: string): Pending | null {
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as Pending) : null;
  } catch {
    return null;
  }
}
function writePending(key: string, value: Pending) {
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

/** Is a landed-but-unrecorded deploy remembered for this collection? */
export function hasPendingEvmDeploy(collectionId: string): boolean {
  return typeof window !== "undefined" && readPending(deployKey(collectionId)) !== null;
}

export type DeployResult = { contractAddress: `0x${string}`; deployTx: `0x${string}` };
/** `tokenId`: the lowest of the `count` tokens the transaction minted, and
 *  `pricePaidWei` what that one cost. */
export type MintResult = { txHash: `0x${string}`; tokenId: string; count: number; minted: number; supply: number; pricePaidWei: bigint };

export function useEvmNftCollection() {
  const { sendEvmEoaTransaction, linkedWallets, ready, authenticated } = usePrivySnapshot();
  const embedded = findEmbeddedWallet(linkedWallets, "ethereum");
  const walletAddress = (embedded?.address as `0x${string}` | undefined) ?? null;

  const requireWallet = useCallback((): `0x${string}` => {
    if (walletAddress) return walletAddress;
    if (ready && authenticated) {
      throw new EvmNftError("NO_EVM_WALLET", "Your Sigma wallet isn't set up on this account yet. Sign out and back in, then try again.");
    }
    throw new EvmNftError("NO_EVM_WALLET", "Sign in to Sigma to do this — your Sigma wallet signs it.");
  }, [walletAddress, ready, authenticated]);

  /** Send from the embedded EOA and wait for a successful receipt. `onSent`
   *  runs the moment the wallet returns the hash, before any waiting.
   *  `sponsor` is stated by every caller: the deploy and the mint pass a
   *  literal `false` (see the header), the claim passes the app's switch. */
  const sendAndWait = useCallback(
    async (
      chainId: number,
      tx: { to?: `0x${string}`; data: `0x${string}`; value: bigint },
      sponsor: boolean,
      onSent?: (hash: `0x${string}`) => void
    ) => {
      const from = requireWallet();
      const client = clientFor(chainId);
      let hash: `0x${string}`;
      try {
        hash = await sendEvmEoaTransaction({
          evmChainId: chainId,
          address: from,
          ...(tx.to ? { to: tx.to } : {}),
          data: tx.data,
          value: tx.value,
          sponsor,
        });
      } catch (e) {
        // The wallet's own text (a rejection, a provider error) is for the
        // console; the viewer is told what happened and that nothing was sent.
        console.warn("[evm-nft] the wallet did not send the transaction:", e);
        throw new EvmNftError("SEND_FAILED", "Your wallet didn't send that transaction. Try again.");
      }
      onSent?.(hash);
      return waitLanded(client, hash);
    },
    [requireWallet, sendEvmEoaTransaction]
  );

  /**
   * A remembered hash: is it still worth recording? "landed" = confirmed and
   * succeeded; "gone" = reverted, or unknown to the chain past
   * DROPPED_AFTER_MS (the caller forgets it and signs afresh); a hash still
   * in flight is waited on.
   *
   * ⚠️ "UNKNOWN TO THE CHAIN" MEANS THE CHAIN SAID SO (2026-11-15). Any thrown
   * error from either read used to count as unknown. These reads go to the
   * public endpoint, which rate-limits: a creator returning twenty minutes
   * after a deploy that landed but was not recorded, while the endpoint was
   * answering 429, had the deploy forgotten and was walked straight into
   * deploying a SECOND contract; a buyer in the same spot paid twice. Only a
   * definite not-found from BOTH reads (the server's own test,
   * evmNftVerify.ts isNotFound) forgets the hash. Any other failure keeps it
   * and says to try again.
   */
  const settlePending = useCallback(async (p: Pending): Promise<"landed" | "gone"> => {
    const client = clientFor(p.chainId);
    const { isNotFound } = await import("./evmNftVerify");
    const couldNotCheck = (e: unknown) => {
      console.warn(`[evm-nft] could not check the remembered transaction ${p.txHash}:`, e);
      return new EvmNftError(
        "TX_PENDING",
        "Couldn't check your earlier transaction just now. Don't sign again — press the same button in a minute."
      );
    };
    try {
      const r = await client.getTransactionReceipt({ hash: p.txHash });
      return r.status === "success" ? "landed" : "gone";
    } catch (e) {
      if (!isNotFound(e)) throw couldNotCheck(e);
      /* definitely no receipt yet — is the tx known at all? */
    }
    let known = true;
    try {
      await client.getTransaction({ hash: p.txHash });
    } catch (e) {
      if (!isNotFound(e)) throw couldNotCheck(e);
      known = false;
    }
    if (!known && Date.now() - (p.at ?? 0) > DROPPED_AFTER_MS) return "gone";
    try {
      await waitLanded(client, p.txHash);
      return "landed";
    } catch (e) {
      if (e instanceof EvmNftError && e.code === "TX_REVERTED") return "gone";
      throw e;
    }
  }, []);

  /**
   * Deploy the collection with the SERVER's constructor arguments (from POST
   * /api/collections or /evm/deploy-args), then record it at /evm/confirm.
   * Resumes a landed-but-unrecorded deploy instead of deploying twice.
   */
  const deployCollection = useCallback(
    async (args: {
      collectionId: string;
      chainId: number;
      /** The server's offer. May be omitted ONLY to resume a remembered deploy. */
      args?: EvmDeployArgsWire;
      offerToken?: string | null;
    }): Promise<DeployResult> => {
      const key = deployKey(args.collectionId);
      let pending = readPending(key);
      if (pending && pending.chainId === args.chainId && (await settlePending(pending)) === "gone") {
        clearPending(key);
        pending = null;
      }
      let deployTx: `0x${string}`;
      let offerToken: string | null = args.offerToken ?? null;
      if (pending && pending.chainId === args.chainId) {
        deployTx = pending.txHash;
        offerToken = pending.offerToken ?? offerToken;
      } else {
        if (!args.args) throw new EvmNftError("NO_OFFER", "There's no earlier deploy to pick up — press Deploy to start a new one.");
        const from = requireWallet();
        const { deployArgsFromWire } = await import("./evmNftVerify");
        const a = deployArgsFromWire(args.args);
        if (a.creator.toLowerCase() !== from.toLowerCase()) {
          console.warn(`[evm-nft] the deploy was prepared for ${a.creator}, but the embedded wallet is ${from}.`);
          throw new EvmNftError(
            "CREATOR_MISMATCH",
            "This deploy was prepared for a different wallet than the one you're signed in with. Reload the page and try again."
          );
        }
        const [{ encodeDeployData }, art, { constructorArgs }] = await Promise.all([
          import("viem"),
          import("./sigmaBasicNftArtifact"),
          import("./evmNftVerify"),
        ]);
        const data = encodeDeployData({
          abi: art.SIGMA_BASIC_NFT_ABI,
          bytecode: art.SIGMA_BASIC_NFT_BYTECODE,
          args: constructorArgs(a),
        });
        const chainId = args.chainId;
        try {
          const { hash } = await sendAndWait(chainId, { data, value: 0n }, false, (h) =>
            // Sent. From here a failure to wait or to record must NOT redeploy.
            writePending(key, { txHash: h, chainId, at: Date.now(), offerToken })
          );
          deployTx = hash;
        } catch (e) {
          if (e instanceof EvmNftError && e.code === "TX_REVERTED") clearPending(key);
          throw e;
        }
      }
      let rec: { ok: true; contractAddress: `0x${string}`; deployTx: `0x${string}` };
      try {
        rec = await postRecorded(`/api/collections/${args.collectionId}/evm/confirm`, {
          txHash: deployTx,
          ...(offerToken ? { offerToken } : {}),
        });
      } catch (e) {
        if (e instanceof EvmNftError && PERMANENT_DEPLOY_REFUSALS.has(e.code)) clearPending(key);
        throw e;
      }
      clearPending(key);
      return { contractAddress: rec.contractAddress, deployTx };
    },
    [requireWallet, sendAndWait, settlePending]
  );

  /** Ask the server for a fresh deploy offer (the page's retry). */
  const fetchDeployOffer = useCallback(
    async (collectionId: string): Promise<{ chainId: number; args: EvmDeployArgsWire; ethUsd: number; offerToken: string | null }> => {
      const r = await postRecorded<{
        ok: true;
        onchain: { chainId: number; args: EvmDeployArgsWire; ethUsd: number; offerToken: string | null };
      }>(
        `/api/collections/${collectionId}/evm/deploy-args`,
        walletAddress ? { creatorAddress: walletAddress } : {}
      );
      return r.onchain;
    },
    [walletAddress]
  );

  /** On-chain read of the price and progress, for the Mint button. */
  const readMintState = useCallback(async (chainId: number, contract: `0x${string}`) => {
    const client = clientFor(chainId);
    const [mintPriceWei, totalMinted, maxSupply, mintingOpen] = await Promise.all([
      client.readContract({ address: contract, abi: NFT_CALL_ABI, functionName: "mintPriceWei" }),
      client.readContract({ address: contract, abi: NFT_CALL_ABI, functionName: "totalMinted" }),
      client.readContract({ address: contract, abi: NFT_CALL_ABI, functionName: "maxSupply" }),
      client.readContract({ address: contract, abi: NFT_CALL_ABI, functionName: "mintingOpen" }),
    ]);
    return { mintPriceWei, totalMinted, maxSupply, mintingOpen };
  }, []);

  /**
   * Mint `quantity` tokens, one unless told otherwise, in ONE transaction: the
   * price is read from the contract (exact payment — mint() reverts on
   * anything else), the buyer signs mint(n) with n times that value, and
   * /evm/mints records every token of it from the Minted events. With fewer
   * left than were asked for it mints those that are left, and pays for those.
   */
  const mint = useCallback(
    async (args: { collectionId: string; chainId: number; contract: `0x${string}`; quantity?: number }): Promise<MintResult> => {
      const key = mintKey(args.collectionId);
      let pending = readPending(key);
      if (pending && pending.chainId === args.chainId && (await settlePending(pending)) === "gone") {
        clearPending(key);
        pending = null;
      }
      let txHash: `0x${string}`;
      let count = 1;
      if (pending && pending.chainId === args.chainId) {
        txHash = pending.txHash;
        count = pending.quantity ?? 1;
      } else {
        const client = clientFor(args.chainId);
        // ⚠️ PROVE WHAT IS BEING PAID, ON THIS NETWORK (review 2026-11-11).
        // Rows carry no network and the environments share one DB, so the
        // recorded address may hold other code here (a testnet-confirmed row
        // read by the mainnet app). Refuse unless the code is SigmaBasicNFT's
        // runtime with Sigma's treasury — then mintPriceWei() and the 1% are
        // the contract's immutables, not a look-alike's say-so.
        const treasury = process.env.NEXT_PUBLIC_PLATFORM_TREASURY_EVM?.trim();
        if (!treasury || !isAddress(treasury)) {
          console.warn("[evm-nft] NEXT_PUBLIC_PLATFORM_TREASURY_EVM is not set in this build, so the contract cannot be checked before paying it.");
          throw new EvmNftError("NOT_CONFIGURED", "Minting isn't available here yet.");
        }
        const { checkDeployedCollection } = await import("./evmNftVerify");
        const live = await checkDeployedCollection(client, args.contract, { treasury: getAddress(treasury) });
        if (!live.ok) {
          // What did not match (addresses, bytecode) is operator detail.
          console.error(`[evm-nft] not minting from ${args.contract} — ${live.code}:`, live.reasons.join(" "), live.detail ?? "");
          if (live.code === "READ_FAILED") {
            throw new EvmNftError("READ_FAILED", "Couldn't read this collection from the chain just now. Try again.");
          }
          throw new EvmNftError(
            "NOT_SIGMA_COLLECTION",
            "This collection's contract doesn't match what Sigma has on file, so minting is off. Nothing was paid."
          );
        }
        const price = live.onChain.mintPriceWei;
        count = Math.min(args.quantity ?? 1, Number(live.onChain.maxSupply - live.onChain.totalMinted));
        if (count < 1) throw new EvmNftError("SOLD_OUT", "They're all minted. Nothing was paid.");
        const data = encodeFunctionData({ abi: NFT_CALL_ABI, functionName: "mint", args: [BigInt(count)] });
        const chainId = args.chainId;
        try {
          const { hash } = await sendAndWait(chainId, { to: args.contract, data, value: price * BigInt(count) }, false, (h) =>
            // Sent: a failure to wait or to record must NOT pay again.
            writePending(key, { txHash: h, chainId, at: Date.now(), quantity: count })
          );
          txHash = hash;
        } catch (e) {
          if (e instanceof EvmNftError && e.code === "TX_REVERTED") clearPending(key);
          throw e;
        }
      }
      let rec: { ok: true; tokenId: string; tokenCount?: number; minted: number; supply: number; pricePaidWei?: string };
      try {
        rec = await postRecorded(`/api/collections/${args.collectionId}/evm/mints`, { txHash });
      } catch (e) {
        if (e instanceof EvmNftError && PERMANENT_MINT_REFUSALS.has(e.code)) clearPending(key);
        throw e;
      }
      clearPending(key);
      return { txHash, tokenId: rec.tokenId, count: rec.tokenCount ?? count, minted: rec.minted, supply: rec.supply, pricePaidWei: BigInt(rec.pricePaidWei ?? "0") };
    },
    [sendAndWait, settlePending]
  );

  /** What `who` (default: the embedded wallet) can claim, plus unsplit royalty. */
  const readProceeds = useCallback(
    async (chainId: number, contract: `0x${string}`, who?: `0x${string}`) => {
      const client = clientFor(chainId);
      const addr = who ?? walletAddress;
      const [claimable, unsplitRoyalty] = await Promise.all([
        addr
          ? client.readContract({ address: contract, abi: NFT_CALL_ABI, functionName: "claimable", args: [addr] })
          : Promise.resolve(0n),
        client.readContract({ address: contract, abi: NFT_CALL_ABI, functionName: "unsplitRoyalty" }),
      ]);
      return { claimable, unsplitRoyalty };
    },
    [walletAddress]
  );

  /** claim() — pull the caller's proceeds (99% of mints + the creator's
   *  royalty leg). Splits any received royalty first so it is included. */
  const claimProceeds = useCallback(
    async (args: { chainId: number; contract: `0x${string}` }): Promise<{ txHash: `0x${string}`; splitTx: `0x${string}` | null }> => {
      const client = clientFor(args.chainId);
      const unsplit = await client.readContract({ address: args.contract, abi: NFT_CALL_ABI, functionName: "unsplitRoyalty" });
      let splitTx: `0x${string}` | null = null;
      if (unsplit > 0n) {
        const s = await sendAndWait(
          args.chainId,
          { to: args.contract, data: encodeFunctionData({ abi: NFT_CALL_ABI, functionName: "splitRoyalty" }), value: 0n },
          evmSponsorshipEnabled()
        );
        splitTx = s.hash;
      }
      const { hash } = await sendAndWait(
        args.chainId,
        { to: args.contract, data: encodeFunctionData({ abi: NFT_CALL_ABI, functionName: "claim" }), value: 0n },
        evmSponsorshipEnabled()
      );
      return { txHash: hash, splitTx };
    },
    [sendAndWait]
  );

  return useMemo(
    () => ({ walletAddress, deployCollection, fetchDeployOffer, readMintState, mint, readProceeds, claimProceeds }),
    [walletAddress, deployCollection, fetchDeployOffer, readMintState, mint, readProceeds, claimProceeds]
  );
}

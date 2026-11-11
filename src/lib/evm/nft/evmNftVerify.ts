// The EVM NFT path's chain verification — PURE, no server-only, no Prisma.
//
// Shared by the app's routes (re-exported from evmNftServer.ts) and by the
// testnet/fork proof (scripts/evm/nft-e2e.ts), so the proof exercises the
// exact functions the server trusts rather than a look-alike. Everything here
// takes a viem PublicClient and answers from the CHAIN — never from a client
// body.
//
// Contract: contracts/evm/SigmaBasicNFT.sol, used as-is. Its bytecode and ABI
// come from the generated module (sigmaBasicNftArtifact.ts), pinned to the
// source by `npm run verify:evm-nft-artifact`.

import {
  getAddress,
  isAddress,
  parseEventLogs,
  type Hash,
  type PublicClient,
} from "viem";

import { SIGMA_BASIC_NFT_ABI, SIGMA_BASIC_NFT_BYTECODE, SIGMA_BASIC_NFT_RUNTIME } from "./sigmaBasicNftArtifact";

// ⚠️ NO RAW RPC ERROR TEXT IN `reasons`. The routes return `reasons` to the
// browser, and viem's request errors embed `URL: <rpc url>` (the operator's
// ROBINHOOD_RPC_URL / ETHEREUM_RPC_URL, which carry provider API keys in the
// path) plus the request body. Every reason below is a fixed sentence; the
// underlying error goes in `detail`, which the routes LOG server-side and
// never return (review 2026-11-11 — the same class of leak as the Helius key).
function errDetail(e: unknown): string {
  return e instanceof Error ? `${e.name}: ${e.message}` : String(e);
}

/** Sigma's share of a mint, in bps — SigmaBasicNFT.PLATFORM_MINT_FEE_BPS.
 *  Re-read on chain by the verifier; stated here for the client's quote. */
export const EVM_NFT_PLATFORM_MINT_FEE_BPS = 100;
/** Sigma's leg of the declared ERC-2981 royalty — SIGMA_TRADE_FEE_BPS. */
export const EVM_NFT_SIGMA_TRADE_FEE_BPS = 100;
/** The creator's royalty ceiling — MAX_ROYALTY_BPS. */
export const EVM_NFT_MAX_ROYALTY_BPS = 500;

/** The nine constructor arguments, in order. */
export type EvmDeployArgs = {
  name: string;
  symbol: string;
  baseURI: string;
  creator: `0x${string}`;
  treasury: `0x${string}`;
  maxSupply: bigint;
  mintPriceWei: bigint;
  maxPerWallet: bigint;
  royaltyBps: number;
};

/** The same over JSON: bigints as decimal strings. */
export type EvmDeployArgsWire = Omit<EvmDeployArgs, "maxSupply" | "mintPriceWei" | "maxPerWallet"> & {
  maxSupply: string;
  mintPriceWei: string;
  maxPerWallet: string;
};

export function deployArgsToWire(a: EvmDeployArgs): EvmDeployArgsWire {
  return { ...a, maxSupply: a.maxSupply.toString(), mintPriceWei: a.mintPriceWei.toString(), maxPerWallet: a.maxPerWallet.toString() };
}

export function deployArgsFromWire(w: EvmDeployArgsWire): EvmDeployArgs {
  return {
    ...w,
    creator: getAddress(w.creator),
    treasury: getAddress(w.treasury),
    maxSupply: BigInt(w.maxSupply),
    mintPriceWei: BigInt(w.mintPriceWei),
    maxPerWallet: BigInt(w.maxPerWallet),
  };
}

/** The tuple encodeDeployData wants, in constructor order. */
export function constructorArgs(a: EvmDeployArgs) {
  return [a.name, a.symbol, a.baseURI, a.creator, a.treasury, a.maxSupply, a.mintPriceWei, a.maxPerWallet, a.royaltyBps] as const;
}

/** What the server expects to find on chain. `creator` may be a set — the
 *  caller's own wallets — when the server binds ownership by membership. */
export type ExpectedCollection = {
  creator: `0x${string}` | readonly string[];
  treasury: `0x${string}`;
  royaltyBps: number;
  maxSupply: bigint;
  /** The app's /evm/confirm always passes the EXACT string the server would
   *  write (baseUriFor over the configured public origin — 2026-11-15: an
   *  any-host pattern let a request's own origin be recorded). The pattern
   *  form remains for callers of this pure module that bind only a path. */
  baseURI: string | RegExp;
  name?: string;
  symbol?: string;
  maxPerWallet?: bigint;
  /** Exact wei, or null to skip and let the caller judge `onChain.mintPriceWei`
   *  (the app's confirm route checks it against the live USD quote). */
  mintPriceWei?: bigint | null;
};

export type OnChainCollection = {
  creator: `0x${string}`;
  treasury: `0x${string}`;
  royaltyBps: number;
  totalRoyaltyBps: number;
  platformMintFeeBps: number;
  maxSupply: bigint;
  mintPriceWei: bigint;
  maxPerWallet: bigint;
  baseURI: string;
  name: string;
  symbol: string;
  totalMinted: bigint;
};

export type DeployVerification =
  | { ok: true; contractAddress: `0x${string}`; from: `0x${string}`; blockNumber: bigint; onChain: OnChainCollection }
  | {
      ok: false;
      code: "TX_NOT_FOUND" | "TX_FAILED" | "NOT_A_CREATE" | "WRONG_BYTECODE" | "MISMATCH" | "READ_FAILED";
      reasons: string[];
      /** Server-log only — may contain the RPC URL. Never return it. */
      detail?: string;
    };

const lc = (a: string) => a.toLowerCase();

/** Is this a DEFINITE "the chain has no such transaction / receipt" answer —
 *  as opposed to a read that failed (rate limit, timeout, transport)? The
 *  browser's pending-step memory uses the same test (useEvmNftCollection.ts
 *  settlePending), so "unknown to the chain" means the same thing on both
 *  sides and a throttled RPC is never mistaken for a dropped transaction. */
export function isNotFound(e: unknown): boolean {
  const name = (e as { name?: string })?.name ?? "";
  const msg = (e as Error)?.message ?? "";
  if (/NotFound/i.test(name)) return true;
  // A transport failure can carry "Not Found" in its text (an HTTP 404 from a
  // gateway); that is a failed read, not the chain's answer.
  if (/Http|Rpc|Timeout|Fetch|Socket/i.test(name)) return false;
  return /could not be found|not found/i.test(msg);
}

/** Read every getter the verifier compares, from one contract. */
export async function readOnChainCollection(client: PublicClient, address: `0x${string}`): Promise<OnChainCollection> {
  const r = <T>(functionName: string) =>
    client.readContract({ address, abi: SIGMA_BASIC_NFT_ABI, functionName } as never) as Promise<T>;
  const [creator, treasury, royaltyBps, totalRoyaltyBps, platformMintFeeBps, maxSupply, mintPriceWei, maxPerWallet, baseURI, name, symbol, totalMinted] =
    await Promise.all([
      r<`0x${string}`>("creator"),
      r<`0x${string}`>("treasury"),
      r<number>("royaltyBps"),
      r<number>("totalRoyaltyBps"),
      r<number>("PLATFORM_MINT_FEE_BPS"),
      r<bigint>("maxSupply"),
      r<bigint>("mintPriceWei"),
      r<bigint>("maxPerWallet"),
      r<string>("baseURI"),
      r<string>("name"),
      r<string>("symbol"),
      r<bigint>("totalMinted"),
    ]);
  return {
    creator: getAddress(creator),
    treasury: getAddress(treasury),
    royaltyBps: Number(royaltyBps),
    totalRoyaltyBps: Number(totalRoyaltyBps),
    platformMintFeeBps: Number(platformMintFeeBps),
    maxSupply,
    mintPriceWei,
    maxPerWallet,
    baseURI,
    name,
    symbol,
    totalMinted,
  };
}

/**
 * Prove a deploy transaction created a SigmaBasicNFT with the expected
 * parameters:
 *   - the receipt exists and succeeded, and names a created contract;
 *   - the transaction is a CREATE (`to` null) sent by the creator;
 *   - its input starts with THIS repo's creation bytecode — not a look-alike
 *     contract that answers the same getters;
 *   - creator / treasury / royaltyBps (and totalRoyaltyBps == 100 + it) /
 *     maxSupply / baseURI (/ name / symbol / maxPerWallet / mintPriceWei when
 *     given) read back from the deployed contract equal what was expected;
 *   - the contract's PLATFORM_MINT_FEE_BPS is the 1% this path documents.
 */
export async function verifyEvmCollectionDeploy(
  client: PublicClient,
  txHash: Hash,
  expected: ExpectedCollection
): Promise<DeployVerification> {
  let receipt;
  try {
    receipt = await client.getTransactionReceipt({ hash: txHash });
  } catch (e) {
    if (isNotFound(e)) return { ok: false, code: "TX_NOT_FOUND", reasons: ["The deploy transaction is not confirmed yet."] };
    return { ok: false, code: "READ_FAILED", reasons: ["Could not read the deploy receipt from the chain."], detail: errDetail(e) };
  }
  if (receipt.status !== "success") return { ok: false, code: "TX_FAILED", reasons: ["The deploy transaction reverted."] };
  if (!receipt.contractAddress) return { ok: false, code: "NOT_A_CREATE", reasons: ["The transaction created no contract."] };

  let tx;
  try {
    tx = await client.getTransaction({ hash: txHash });
  } catch (e) {
    return isNotFound(e)
      ? { ok: false, code: "TX_NOT_FOUND", reasons: ["The deploy transaction is not confirmed yet."] }
      : { ok: false, code: "READ_FAILED", reasons: ["Could not read the deploy transaction from the chain."], detail: errDetail(e) };
  }
  if (tx.to !== null && tx.to !== undefined) {
    return { ok: false, code: "NOT_A_CREATE", reasons: [`The transaction calls ${tx.to}; a collection deploy is a contract creation.`] };
  }
  if (!lc(tx.input).startsWith(lc(SIGMA_BASIC_NFT_BYTECODE))) {
    return { ok: false, code: "WRONG_BYTECODE", reasons: ["The deployed code is not Sigma's SigmaBasicNFT."] };
  }

  const contractAddress = getAddress(receipt.contractAddress);
  let onChain: OnChainCollection;
  try {
    onChain = await readOnChainCollection(client, contractAddress);
  } catch (e) {
    return { ok: false, code: "READ_FAILED", reasons: ["Could not read the deployed collection's settings."], detail: errDetail(e) };
  }

  const reasons: string[] = [];
  const from = getAddress(tx.from);
  const creatorSet = typeof expected.creator === "string" ? [expected.creator] : expected.creator;
  if (lc(onChain.creator) !== lc(from)) reasons.push(`creator() ${onChain.creator} is not the sender ${from}.`);
  if (!creatorSet.some((c) => isAddress(c) && lc(c) === lc(onChain.creator))) {
    reasons.push(`creator() ${onChain.creator} is not the expected creator.`);
  }
  if (lc(onChain.treasury) !== lc(expected.treasury)) reasons.push(`treasury() ${onChain.treasury} is not Sigma's treasury ${expected.treasury}.`);
  if (onChain.royaltyBps !== expected.royaltyBps) reasons.push(`royaltyBps() ${onChain.royaltyBps} is not ${expected.royaltyBps}.`);
  if (onChain.totalRoyaltyBps !== EVM_NFT_SIGMA_TRADE_FEE_BPS + expected.royaltyBps) {
    reasons.push(`totalRoyaltyBps() ${onChain.totalRoyaltyBps} is not ${EVM_NFT_SIGMA_TRADE_FEE_BPS} + ${expected.royaltyBps}.`);
  }
  if (onChain.platformMintFeeBps !== EVM_NFT_PLATFORM_MINT_FEE_BPS) {
    reasons.push(`PLATFORM_MINT_FEE_BPS() ${onChain.platformMintFeeBps} is not ${EVM_NFT_PLATFORM_MINT_FEE_BPS}.`);
  }
  if (onChain.maxSupply !== expected.maxSupply) reasons.push(`maxSupply() ${onChain.maxSupply} is not ${expected.maxSupply}.`);
  const uriOk = typeof expected.baseURI === "string" ? onChain.baseURI === expected.baseURI : expected.baseURI.test(onChain.baseURI);
  if (!uriOk) reasons.push(`baseURI() "${onChain.baseURI}" does not name this collection.`);
  if (expected.name !== undefined && onChain.name !== expected.name) reasons.push(`name() "${onChain.name}" is not "${expected.name}".`);
  if (expected.symbol !== undefined && onChain.symbol !== expected.symbol) reasons.push(`symbol() "${onChain.symbol}" is not "${expected.symbol}".`);
  if (expected.maxPerWallet !== undefined && onChain.maxPerWallet !== expected.maxPerWallet) {
    reasons.push(`maxPerWallet() ${onChain.maxPerWallet} is not ${expected.maxPerWallet}.`);
  }
  if (expected.mintPriceWei !== undefined && expected.mintPriceWei !== null && onChain.mintPriceWei !== expected.mintPriceWei) {
    reasons.push(`mintPriceWei() ${onChain.mintPriceWei} is not ${expected.mintPriceWei}.`);
  }
  if (reasons.length) return { ok: false, code: "MISMATCH", reasons };
  return { ok: true, contractAddress, from, blockNumber: receipt.blockNumber, onChain };
}

export type EvmMintEvent = { to: `0x${string}`; tokenId: bigint; pricePaid: bigint };

export type MintsRead =
  | { ok: true; mints: EvmMintEvent[]; from: `0x${string}`; value: bigint; blockNumber: bigint }
  | { ok: false; code: "TX_NOT_FOUND" | "TX_FAILED" | "NO_MINTS" | "READ_FAILED"; reasons: string[]; detail?: string };

/**
 * The Minted(to, tokenId, pricePaid) events a transaction emitted FROM THIS
 * CONTRACT — a look-alike event from any other address is ignored. Refuses a
 * reverted transaction and one that minted nothing here.
 */
export async function readEvmMintsFromTx(client: PublicClient, txHash: Hash, contract: `0x${string}`): Promise<MintsRead> {
  let receipt;
  try {
    receipt = await client.getTransactionReceipt({ hash: txHash });
  } catch (e) {
    if (isNotFound(e)) return { ok: false, code: "TX_NOT_FOUND", reasons: ["The mint transaction is not confirmed yet."] };
    return { ok: false, code: "READ_FAILED", reasons: ["Could not read the mint receipt from the chain."], detail: errDetail(e) };
  }
  if (receipt.status !== "success") return { ok: false, code: "TX_FAILED", reasons: ["The mint transaction reverted."] };
  const own = receipt.logs.filter((l) => lc(l.address) === lc(contract));
  const events = parseEventLogs({ abi: SIGMA_BASIC_NFT_ABI, eventName: "Minted", logs: own });
  const mints = events.map((e) => {
    const a = e.args as { to: `0x${string}`; tokenId: bigint; pricePaid: bigint };
    return { to: getAddress(a.to), tokenId: a.tokenId, pricePaid: a.pricePaid };
  });
  if (mints.length === 0) return { ok: false, code: "NO_MINTS", reasons: ["That transaction minted nothing from this collection."] };
  let tx;
  try {
    tx = await client.getTransaction({ hash: txHash });
  } catch (e) {
    return { ok: false, code: "READ_FAILED", reasons: ["Could not read the mint transaction from the chain."], detail: errDetail(e) };
  }
  return { ok: true, mints, from: getAddress(tx.from), value: tx.value, blockNumber: receipt.blockNumber };
}

/** Sigma's and the creator's legs of a mint, exactly as mint() books them. */
export function splitMintProceeds(dueWei: bigint): { platform: bigint; creator: bigint } {
  const platform = (dueWei * BigInt(EVM_NFT_PLATFORM_MINT_FEE_BPS)) / 10_000n;
  return { platform, creator: dueWei - platform };
}

/** Sigma's and the creator's legs of a received royalty, exactly as
 *  splitRoyalty() attributes them (denominator read per collection, §10.5). */
export function splitRoyaltyAmount(amountWei: bigint, royaltyBps: number): { sigma: bigint; creator: bigint } {
  const total = BigInt(EVM_NFT_SIGMA_TRADE_FEE_BPS + royaltyBps);
  const sigma = (amountWei * BigInt(EVM_NFT_SIGMA_TRADE_FEE_BPS)) / total;
  return { sigma, creator: amountWei - sigma };
}

/* ── the code at an address IS SigmaBasicNFT (any network) ──────────── */

/**
 * Opcode-aware compare of `code` (eth_getCode) against the runtime template:
 * identical length, identical bytes, except the 32-byte immediates of the
 * template's zero-filled PUSH32s — the immutables the constructor plants.
 * Pure; exported for the proof script.
 */
export function runtimeMatchesSigmaBasicNft(code: string, template: string = SIGMA_BASIC_NFT_RUNTIME): boolean {
  const a = lc(code).replace(/^0x/, "");
  const t = lc(template).replace(/^0x/, "");
  if (a.length !== t.length || t.length === 0) return false;
  const n = t.length / 2;
  const zero32 = "0".repeat(64);
  for (let i = 0; i < n; ) {
    const op = t.slice(i * 2, i * 2 + 2);
    if (a.slice(i * 2, i * 2 + 2) !== op) return false;
    const code8 = parseInt(op, 16);
    const imm = code8 >= 0x60 && code8 <= 0x7f ? code8 - 0x5f : 0;
    const ti = t.slice(i * 2 + 2, i * 2 + 2 + imm * 2);
    const ai = a.slice(i * 2 + 2, i * 2 + 2 + imm * 2);
    if (!(code8 === 0x7f && ti === zero32) && ti !== ai) return false;
    i += 1 + imm;
  }
  return true;
}

export type DeployedCheck =
  | { ok: true; onChain: OnChainCollection }
  | { ok: false; code: "NO_CODE" | "NOT_SIGMA_NFT" | "MISMATCH" | "READ_FAILED"; reasons: string[]; detail?: string };

/**
 * Is the contract at `address`, on the network `client` reads, a genuine
 * SigmaBasicNFT whose immutables are what the app expects? Run before the app
 * PAYS an address (the mint button) and before it CATALOGS an address's
 * events (/evm/mints).
 *
 * WHY (review 2026-11-11): Collection rows carry no network and beta, preview
 * and production share one DB. A row confirmed on a testnet-pointed preview
 * names an address that, on mainnet, the same EOA can fill with ANY code by
 * deploying at the same nonce. /confirm proved the code on the network IT
 * read; this proves it on the network the reader is on. Once the runtime is
 * SigmaBasicNFT's, the getters below are the constructor's immutables, so the
 * treasury/creator/royalty/supply comparisons are trustworthy.
 */
export async function checkDeployedCollection(
  client: PublicClient,
  address: `0x${string}`,
  expected: { treasury: `0x${string}`; creator?: string | null; royaltyBps?: number; maxSupply?: bigint }
): Promise<DeployedCheck> {
  let code: string | undefined;
  try {
    code = await client.getCode({ address });
  } catch (e) {
    return { ok: false, code: "READ_FAILED", reasons: ["Could not read the contract's code from the chain."], detail: errDetail(e) };
  }
  if (!code || code === "0x") return { ok: false, code: "NO_CODE", reasons: ["There is no contract at that address on this network."] };
  if (!runtimeMatchesSigmaBasicNft(code)) {
    return { ok: false, code: "NOT_SIGMA_NFT", reasons: ["The contract at that address on this network is not Sigma's SigmaBasicNFT."] };
  }
  let onChain: OnChainCollection;
  try {
    onChain = await readOnChainCollection(client, address);
  } catch (e) {
    return { ok: false, code: "READ_FAILED", reasons: ["Could not read the collection's settings."], detail: errDetail(e) };
  }
  const reasons: string[] = [];
  if (lc(onChain.treasury) !== lc(expected.treasury)) reasons.push(`treasury() ${onChain.treasury} is not Sigma's treasury on this network.`);
  if (expected.creator && isAddress(expected.creator) && lc(onChain.creator) !== lc(expected.creator)) {
    reasons.push(`creator() ${onChain.creator} is not this collection's creator.`);
  }
  if (expected.royaltyBps !== undefined && onChain.royaltyBps !== expected.royaltyBps) reasons.push(`royaltyBps() ${onChain.royaltyBps} is not ${expected.royaltyBps}.`);
  if (expected.maxSupply !== undefined && onChain.maxSupply !== expected.maxSupply) reasons.push(`maxSupply() ${onChain.maxSupply} is not ${expected.maxSupply}.`);
  if (onChain.platformMintFeeBps !== EVM_NFT_PLATFORM_MINT_FEE_BPS) reasons.push(`PLATFORM_MINT_FEE_BPS() is ${onChain.platformMintFeeBps}.`);
  if (reasons.length) return { ok: false, code: "MISMATCH", reasons };
  return { ok: true, onChain };
}

import "server-only";

// THE mint interface. One shape, three chains behind it.
//
// ── THE CONTRACT THE FRONTEND RELIES ON ──
//   A surface calls `adapterFor(chain)` and then deployCollection / mint /
//   getMintedCount / getMetadata. It NEVER branches on chain, and it never
//   sees a native unit: every amount crossing this boundary is micro-USD, and
//   every adapter converts at its own edge. A `if (chain === "SOLANA")` in a
//   component is the bug this interface exists to prevent.
//
// ── WHY READINESS IS THREE BOOLEANS, NOT ONE ──
//   The previous version answered one question — "ready?" — and answered it
//   `false` for every chain, which collapsed three genuinely different states
//   into one refusal. Reading a collection's minted count needs only an RPC.
//   Minting needs a wallet, and on EVM that wallet is the USER's, in the
//   browser, which a `server-only` module structurally cannot provide.
//   Deploying needs a funded operator key that is not in this process and
//   should not be.
//
//   Collapsing those made the whole EVM path look equally impossible when the
//   read half is in fact fully working. Worse, it made the create flow's chain
//   picker undecidable: it could only ever learn "no", so it offered all three
//   chains and steered every user into a guaranteed 409. Capabilities let each
//   caller ask the question it actually has.

import type { MintChain } from "@/lib/mint/chains";
import { isEvmMintChain, mintChainLabel, toSigmaChain } from "@/lib/mint/chains";
import { CHAINS } from "@/lib/wallets/chains";
import { evmRpcUrl } from "@/lib/wallets/evmRpc";

export type AdapterReadiness =
  | { ready: true }
  | { ready: false; reason: string };

/** What an adapter can actually do right now. Each is independent. */
export type AdapterCapabilities = {
  /** Read on-chain state: minted counts, token metadata. Needs only an RPC. */
  read: AdapterReadiness;
  /** Deploy a new collection contract. Needs a funded operator key. */
  deploy: AdapterReadiness;
  /** Mint an item. On EVM the buyer signs in their own wallet, so this is
   *  never a server capability — see EVM_MINT_REASON. */
  mint: AdapterReadiness;
};

export type DeployParams = {
  name: string;
  symbol: string;
  /** Total items. */
  supply: number;
  /** Metadata base — IPFS/Arweave URI for EVM, or the off-chain JSON root. */
  metadataUri: string;
  /** Who holds mint authority after deploy. */
  authority: string;
};

export type DeployResult =
  | { ok: true; contractAddress: string; deployTx: string }
  | { ok: false; reason: string };

export type MintParams = {
  /** Recipient wallet. */
  to: string;
  quantity: number;
  /** The collection's on-chain address, from Collection.contractAddress. */
  contractAddress: string;
};

export type MintResult =
  | {
      ok: true;
      txHash: string;
      /** EVM token ids (decimal strings) or Solana mint addresses. One per
       *  item, in the order minted — the catalog writes one Mint row each. */
      assetRefs: string[];
    }
  | { ok: false; reason: string };

export type TokenMetadata = {
  name: string;
  imageUrl: string | null;
  attributes: Record<string, string>;
};

export interface MintAdapter {
  readonly chain: MintChain;
  /** DEPLOY readiness. Kept as the headline because it is what the create
   *  route gates on — a chain whose contract cannot be deployed must not be
   *  offered at create time. Use `capabilities()` for the other two. */
  readiness(): AdapterReadiness;
  capabilities(): AdapterCapabilities;
  deployCollection(params: DeployParams): Promise<DeployResult>;
  mint(params: MintParams): Promise<MintResult>;
  getMintedCount(contractAddress: string): Promise<number | null>;
  getMetadata(
    contractAddress: string,
    tokenRef: string
  ): Promise<TokenMetadata | null>;
}

/* ── Reasons ──────────────────────────────────────────────────────────────
 * VIEWER COPY. Every `reason` here reaches the browser: GET /api/mint/chains
 * serves the deploy reason to the /create console and CreateCollectionModal,
 * and POST /api/collections answers CHAIN_NOT_READY / `onchain.reason` with
 * it. Founder 2026-11-12: no raw internals reach the client — no env var, file
 * path, npm command, contract or library name. The operator detail each one
 * used to carry is logged by `logReadinessRefusal()` below and kept here as a
 * comment. Pinned by scripts/verify-viewer-copy.ts §H. */

// Solana collections are created and minted CLIENT-SIDE through mpl-core
// (src/lib/solana/nftCore.ts): the creator signs in the browser, the server
// re-reads the chain (/api/collections/[id]/confirm, /mints) and records it.
// So "deploy" and "mint" are READY as capabilities of the product, while the
// server-side deployCollection()/mint() below stay refused — a server never
// holds the key that signs them, and that is the design, not a gap.
//
// Old developer wording: "Solana collections and mints are signed by the
// creator's wallet in the browser (mpl-core via src/lib/solana/nftCore.ts) and
// recorded through /api/collections/[id]/confirm and /mints. The server holds
// no key for it."
const SOLANA_SERVER_SIGN_REASON = "Solana collections and mints are signed in your own wallet.";

// Old developer wording: "SOLANA_RPC_URL is not configured, so the server
// cannot verify a Solana collection."
const SOLANA_RPC_REASON = "Putting collections on Solana isn't available right now — try again shortly.";

// Old developer wording: "Deploying an ERC-721 needs a funded key on this
// chain, which this process does not hold and should not. The contract exists
// (contracts/evm/SigmaNFTCollection.sol); deploy it with
// `npm run deploy:evm:nft -- --execute` and record the address on the
// Collection row."
const EVM_DEPLOY_REASON = "Creating collections on this chain isn't available yet.";

// Old developer wording: "On EVM the BUYER signs and pays for their own mint,
// in their own wallet. That is a browser action through Privy (chain 4663 is
// now declared in supportedChains), not something a server-only adapter can
// or should do. This is a structural boundary, not a missing configuration."
const EVM_MINT_REASON = "On this chain you mint from your own wallet.";

// Old developer wording: "No RPC configured." / "No RPC configured: <the
// thrown message>".
const READ_UNAVAILABLE_REASON = "Reading this chain isn't available right now — try again shortly.";

/** Machine codes for a refusal, so the server can log what is actually
 *  missing while the client only ever sees the viewer copy above. */
type RefusalCode = "SOLANA_RPC_MISSING" | "EVM_DEPLOYER_ABSENT" | "RPC_MISSING" | "NO_ADAPTER";
const REFUSAL_CODE = new Map<string, RefusalCode>([
  [SOLANA_RPC_REASON, "SOLANA_RPC_MISSING"],
  [EVM_DEPLOY_REASON, "EVM_DEPLOYER_ABSENT"],
]);

/** Server log for a readiness refusal: the operator detail the viewer copy
 *  no longer carries. Call it wherever a refusal is turned into a response. */
export function logReadinessRefusal(where: string, chain: MintChain, r: AdapterReadiness): void {
  if (r.ready) return;
  const code = REFUSAL_CODE.get(r.reason) ?? "NO_ADAPTER";
  if (code === "SOLANA_RPC_MISSING") {
    console.warn(`[${where}] ${chain}: SOLANA_RPC_URL is not configured, so the server cannot verify a Solana collection; saving it DB-only.`);
  } else if (code === "EVM_DEPLOYER_ABSENT") {
    console.warn(
      `[${where}] ${chain}: deploying an ERC-721 needs a funded key this process does not hold. ` +
        "The contract is contracts/evm/SigmaNFTCollection.sol; deploy with `npm run deploy:evm:nft -- --execute` and record the address on the Collection row."
    );
  } else {
    console.warn(`[${where}] ${chain}: no mint adapter handles this chain.`);
  }
}

function rpcReadiness(chain: MintChain): AdapterReadiness {
  try {
    const url = evmRpcUrl(toSigmaChain(chain));
    if (!url) console.warn(`[mint/adapter] ${chain}: no RPC configured.`);
    return url ? { ready: true } : { ready: false, reason: READ_UNAVAILABLE_REASON };
  } catch (e) {
    console.warn(`[mint/adapter] ${chain}: no RPC configured:`, (e as Error).message);
    return { ready: false, reason: READ_UNAVAILABLE_REASON };
  }
}

/** Shared refusal body, so adapters cannot drift in HOW they decline. */
function refuse(deployReason: string, mintReason: string) {
  return {
    deployCollection: async (): Promise<DeployResult> => ({ ok: false, reason: deployReason }),
    mint: async (): Promise<MintResult> => ({ ok: false, reason: mintReason }),
  };
}

/* ── EVM (Ethereum + Robinhood) ───────────────────────────────────────────
 * ONE adapter for both, and that is a finding rather than a shortcut:
 * Robinhood Chain is an Arbitrum Orbit L2 (id 4663, ETH gas, no native token
 * of its own, mainnet since 2026-07-01), so it is EVM-equivalent and ERC-721
 * applies unchanged. Verified against the chain — eth_chainId returns 0x1237 —
 * rather than assumed. */

const ERC721_READ_ABI = [
  {
    type: "function",
    name: "totalMinted",
    stateMutability: "view",
    inputs: [],
    outputs: [{ type: "uint256" }],
  },
  {
    type: "function",
    name: "tokenURI",
    stateMutability: "view",
    inputs: [{ name: "tokenId", type: "uint256" }],
    outputs: [{ type: "string" }],
  },
] as const;

async function evmPublicClient(chain: MintChain) {
  // Imported lazily so a Solana-only request never pays for viem's module graph.
  const { createPublicClient, http } = await import("viem");
  const sigmaChain = toSigmaChain(chain);
  const meta = CHAINS[sigmaChain];
  return createPublicClient({
    chain: {
      id: meta.evmChainId as number,
      name: meta.label,
      nativeCurrency: { name: meta.nativeSymbol, symbol: meta.nativeSymbol, decimals: 18 },
      rpcUrls: { default: { http: [evmRpcUrl(sigmaChain)] } },
    },
    transport: http(),
  });
}

function evmAdapter(chain: MintChain): MintAdapter {
  const read = rpcReadiness(chain);
  return {
    chain,
    readiness: () => ({ ready: false, reason: EVM_DEPLOY_REASON }),
    capabilities: () => ({
      read,
      deploy: { ready: false, reason: EVM_DEPLOY_REASON },
      mint: { ready: false, reason: EVM_MINT_REASON },
    }),
    ...refuse(EVM_DEPLOY_REASON, EVM_MINT_REASON),

    async getMintedCount(contractAddress: string): Promise<number | null> {
      if (!read.ready) return null;
      try {
        const client = await evmPublicClient(chain);
        const n = await client.readContract({
          address: contractAddress as `0x${string}`,
          abi: ERC721_READ_ABI,
          functionName: "totalMinted",
        });
        return Number(n);
      } catch {
        // Null means "could not read", NOT "zero minted". A caller that treats
        // a failed read as zero would report a sold-out drop as empty.
        return null;
      }
    },

    async getMetadata(contractAddress: string, tokenRef: string): Promise<TokenMetadata | null> {
      if (!read.ready) return null;
      try {
        const client = await evmPublicClient(chain);
        const uri = await client.readContract({
          address: contractAddress as `0x${string}`,
          abi: ERC721_READ_ABI,
          functionName: "tokenURI",
          args: [BigInt(tokenRef)],
        });
        if (!uri) return null;
        // Only http(s) is followed. An ipfs:// or data: URI reaching a server
        // fetch is either a hang or an SSRF surface, and neither belongs behind
        // a metadata read.
        if (!/^https?:\/\//i.test(uri)) return null;
        const res = await fetch(uri, { signal: AbortSignal.timeout(8_000) });
        if (!res.ok) return null;
        const json = (await res.json()) as {
          name?: string;
          image?: string;
          attributes?: { trait_type?: string; value?: unknown }[];
        };
        const attributes: Record<string, string> = {};
        for (const a of json.attributes ?? []) {
          if (a?.trait_type != null) attributes[a.trait_type] = String(a.value ?? "");
        }
        return {
          name: json.name ?? `#${tokenRef}`,
          imageUrl: typeof json.image === "string" ? json.image : null,
          attributes,
        };
      } catch {
        return null;
      }
    },
  };
}

function solanaAdapter(chain: MintChain): MintAdapter {
  const rpc = !!process.env.SOLANA_RPC_URL?.trim();
  const ready: AdapterReadiness = rpc ? { ready: true } : { ready: false, reason: SOLANA_RPC_REASON };
  return {
    chain,
    readiness: () => ready,
    capabilities: () => ({
      read: ready,
      deploy: ready,
      mint: ready,
    }),
    ...refuse(SOLANA_SERVER_SIGN_REASON, SOLANA_SERVER_SIGN_REASON),
    getMintedCount: async () => null,
    getMetadata: async () => null,
  };
}

export function adapterFor(chain: MintChain): MintAdapter {
  if (chain === "SOLANA") return solanaAdapter(chain);
  if (isEvmMintChain(chain)) return evmAdapter(chain);
  // Old developer wording: `No mint adapter for ${label}.`
  const reason = `Collections on ${mintChainLabel(chain)} aren't supported yet.`;
  return {
    chain,
    readiness: () => ({ ready: false, reason }),
    capabilities: () => ({
      read: { ready: false, reason },
      deploy: { ready: false, reason },
      mint: { ready: false, reason },
    }),
    ...refuse(reason, reason),
    getMintedCount: async () => null,
    getMetadata: async () => null,
  };
}

/** One row per mint chain, for the create flow's chain picker and for an
 *  operator surface.
 *
 *  ⚠️ THIS FUNCTION HAD NO CONSUMER. It was written to stop the create flow
 *  offering a chain it cannot act on, and then the picker hardcoded its own
 *  list anyway — so users were steered into a guaranteed CHAIN_NOT_READY 409
 *  while the route's own comment claimed the flow read readiness. It is now
 *  served by GET /api/mint/chains and consumed by CreateCollectionModal. */
export function adapterReadiness(): {
  chain: MintChain;
  ready: boolean;
  reason?: string;
  capabilities: { read: boolean; deploy: boolean; mint: boolean };
}[] {
  return (["ETHEREUM", "ROBINHOOD", "SOLANA"] as MintChain[]).map((c) => {
    const a = adapterFor(c);
    const r = a.readiness();
    const caps = a.capabilities();
    return {
      chain: c,
      ready: r.ready,
      ...(r.ready ? {} : { reason: r.reason }),
      capabilities: {
        read: caps.read.ready,
        deploy: caps.deploy.ready,
        mint: caps.mint.ready,
      },
    };
  });
}

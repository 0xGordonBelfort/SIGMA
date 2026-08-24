import "server-only";
import { createPublicClient, http } from "viem";
import { Connection, PublicKey } from "@solana/web3.js";
import { prisma } from "@/lib/prisma";
import { evmRpcUrl } from "@/lib/wallets/evmRpc";
import { solanaRpcUrl } from "@/lib/execution/debridge";
import { UNISWAP } from "@/lib/execution/sameChainSwap";
import {
  CHAINS,
  EVM_CHAINS,
  isValidAddressFor,
  type SigmaChain,
} from "@/lib/wallets/chains";

// "What chain is this token on, and what do I need to trade it?"
//
// ══════════════════════════════════════════════════════════════════════════
//  ADDRESS FORMAT DOES NOT IDENTIFY A CHAIN
// ══════════════════════════════════════════════════════════════════════════
// A base58 string is Solana — that much is decidable. An 0x address is not: it
// is valid on Base, BNB Chain and Robinhood Chain alike, and the SAME address
// routinely holds different tokens on different chains. So a resolver that
// guesses from the string would confidently return the wrong token, and the
// user would buy it.
//
// Therefore: the chain is either KNOWN (from the token model, or supplied by the
// caller) or it is AMBIGUOUS and says so. It is never inferred from an 0x.
//
// ── WHY THE UI SHOULD NOT DO THIS ITSELF ──
// Decimals decide the on-chain minimum-received floor. A wrong figure is a
// power-of-ten error in the one number protecting the trade, so it is read from
// the chain here rather than trusted from a client or a fixture.

export type ResolvedToken = {
  chain: SigmaChain;
  chainLabel: string;
  address: string;
  symbol: string | null;
  decimals: number;
  /** Whether the app can currently BUY this token: the rail reaches the chain. */
  buyable: boolean;
  /** Whether it could later be sold back to balance — needs a DEX on that chain. */
  sellable: boolean;
  /** True when this is one of Sigma's own Solana launches. */
  isSigmaLaunch: boolean;
};

export type ResolveResult =
  | { ok: true; token: ResolvedToken }
  | {
      ok: false;
      /** AMBIGUOUS_CHAIN — an 0x address with no chain; `candidates` lists which
       *    chains it could be on. The caller must pick one.
       *  INVALID_ADDRESS — not a valid address for the chain given.
       *  NOT_A_TOKEN     — nothing at that address answers as a token.
       *  UNREADABLE      — could not ask. NOT the same as "does not exist". */
      reason: "AMBIGUOUS_CHAIN" | "INVALID_ADDRESS" | "NOT_A_TOKEN" | "UNREADABLE";
      detail: string;
      candidates?: SigmaChain[];
    };

const ERC20 = [
  { type: "function", name: "decimals", stateMutability: "view", inputs: [], outputs: [{ type: "uint8" }] },
  { type: "function", name: "symbol", stateMutability: "view", inputs: [], outputs: [{ type: "string" }] },
] as const;

/** A DEX exists on this chain, so a position there can be sold back. */
const hasDex = (chain: SigmaChain): boolean =>
  chain === "solana" || UNISWAP[chain] !== undefined;

/** Base58 and 44-ish characters: decidable, unlike 0x. */
function looksSolana(address: string): boolean {
  return isValidAddressFor("solana", address);
}

export async function resolveToken(args: {
  address: string;
  /** Omit only when the address is base58; an 0x needs this. */
  chain?: SigmaChain;
}): Promise<ResolveResult> {
  const address = args.address.trim();
  if (!address) {
    return { ok: false, reason: "INVALID_ADDRESS", detail: "No address given." };
  }

  // ── WHICH CHAIN? ──
  let chain = args.chain;
  if (!chain) {
    if (looksSolana(address)) {
      chain = "solana";
    } else {
      const candidates = EVM_CHAINS.filter((c) => isValidAddressFor(c, address));
      if (candidates.length === 0) {
        return {
          ok: false,
          reason: "INVALID_ADDRESS",
          detail: "That is not a valid Solana or EVM address.",
        };
      }
      return {
        ok: false,
        reason: "AMBIGUOUS_CHAIN",
        detail:
          `That address is valid on ${candidates.map((c) => CHAINS[c].label).join(", ")}. ` +
          `The same address can hold a different token on each, so the chain has to be chosen, not guessed.`,
        candidates: [...candidates],
      };
    }
  }

  if (!isValidAddressFor(chain, address)) {
    return {
      ok: false,
      reason: "INVALID_ADDRESS",
      detail: `That is not a valid address on ${CHAINS[chain].label}.`,
    };
  }

  // ── SIGMA'S OWN LAUNCHES SHORT-CIRCUIT ──
  // They are always Solana and always 9 decimals by construction, and the DB
  // knows them without an RPC round trip.
  if (chain === "solana") {
    const launch = await prisma.tokenLaunch
      .findUnique({ where: { mint: address }, select: { ticker: true } })
      .catch(() => null);
    if (launch) {
      return {
        ok: true,
        token: {
          chain: "solana",
          chainLabel: CHAINS.solana.label,
          address,
          symbol: launch.ticker,
          decimals: 9,
          // The rail deliberately refuses Solana targets — those are the
          // existing DEX's job, not a bridge's.
          buyable: true,
          sellable: true,
          isSigmaLaunch: true,
        },
      };
    }
  }

  // ── OTHERWISE, ASK THE CHAIN ──
  try {
    if (chain === "solana") {
      const conn = new Connection(solanaRpcUrl(), "confirmed");
      const info = await conn.getParsedAccountInfo(new PublicKey(address));
      const parsed = info.value?.data;
      const decimals =
        parsed && typeof parsed === "object" && "parsed" in parsed
          ? (parsed.parsed?.info?.decimals as number | undefined)
          : undefined;
      if (typeof decimals !== "number") {
        return {
          ok: false,
          reason: "NOT_A_TOKEN",
          detail: "Nothing at that address on Solana looks like a token mint.",
        };
      }
      return {
        ok: true,
        token: {
          chain, chainLabel: CHAINS[chain].label, address,
          // On-chain SPL metadata needs a separate Metaplex lookup; the caller
          // already has a display name from wherever the token came from.
          symbol: null, decimals, buyable: true, sellable: true,
          isSigmaLaunch: false,
        },
      };
    }

    const client = createPublicClient({ transport: http(evmRpcUrl(chain)) });
    const decimals = (await client.readContract({
      address: address as `0x${string}`, abi: ERC20, functionName: "decimals",
    })) as number;
    let symbol: string | null = null;
    try {
      symbol = (await client.readContract({
        address: address as `0x${string}`, abi: ERC20, functionName: "symbol",
      })) as string;
    } catch {
      // A token without a readable symbol is still tradeable. Decimals are the
      // field that must be right; a missing name is cosmetic.
    }
    return {
      ok: true,
      token: {
        chain, chainLabel: CHAINS[chain].label, address,
        symbol, decimals, buyable: true, sellable: hasDex(chain),
        isSigmaLaunch: false,
      },
    };
  } catch (e) {
    const msg = String(e);
    // A contract with no `decimals` is not a token; a network failure is not an
    // answer at all. Reporting the second as the first would tell a user their
    // token does not exist because an RPC blinked.
    const looksLikeAbsence = /returned no data|reverted|0x"/i.test(msg);
    return {
      ok: false,
      reason: looksLikeAbsence ? "NOT_A_TOKEN" : "UNREADABLE",
      detail: looksLikeAbsence
        ? `Nothing at that address on ${CHAINS[chain].label} answers as a token.`
        : `Couldn't reach ${CHAINS[chain].label} to check that address. Try again shortly.`,
    };
  }
}

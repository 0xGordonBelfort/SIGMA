// DEX screener 🚀 subjects — the pure half of the rocket ledger, shared by
// the route (src/app/api/dex-rockets/route.ts) and the screener's client
// store (src/components/launchpad/useDexRockets.ts). No server imports.
//
// A real screener row's id is `launch.mint` = `${chain}:${tokenAddress}`
// (dexScreenerData.ts marketTokenToDexRow — "a chain-scoped identity, unique
// per row"). That is the subject. A demo fixture row's mint has no chain
// prefix, so it is never a ledger subject: its rocket stays session-local
// and never mints real diamonds.
import { CHAINS, type Chain } from "@/lib/marketTokens/dexscreener";

export type RocketSubject = {
  chain: Chain;
  /** Solana base58 as given (case-sensitive); EVM lowercased, since the
   *  vendor may checksum an address and one token must be one subject. */
  tokenAddress: string;
};

const ADDRESS_RE = /^[A-Za-z0-9]{20,64}$/;

/** `chain:address` → the normalized subject, or null for anything that is
 *  not a real market row (fixtures, malformed ids, unknown chains). */
export function parseRocketSubject(id: string): RocketSubject | null {
  if (typeof id !== "string" || id.length > 160) return null;
  const at = id.indexOf(":");
  if (at <= 0) return null;
  const chain = id.slice(0, at) as Chain;
  const address = id.slice(at + 1);
  if (!(CHAINS as readonly string[]).includes(chain)) return null;
  if (!ADDRESS_RE.test(address)) return null;
  return {
    chain,
    tokenAddress: chain === "solana" ? address : address.toLowerCase(),
  };
}

/** The canonical key for a subject — what the ledger stores, joined. */
export function rocketSubjectKey(s: RocketSubject): string {
  return `${s.chain}:${s.tokenAddress}`;
}

/** True when a row's id would be written to the ledger. */
export function isLedgerSubject(id: string): boolean {
  return parseRocketSubject(id) !== null;
}

/** Which TokenLaunch (if any) a market row is — the CREATOR lookup. Sigma
 *  launches only exist on Solana (keyed by mint) and Robinhood (keyed by the
 *  EVM contract address); every other chain is an external pair by
 *  construction, so it has no Sigma creator and the creator allocation is
 *  zero. */
export function launchLookupFor(
  s: RocketSubject
): { chain: "solana"; mint: string } | { chain: "robinhood"; contractAddress: string } | null {
  if (s.chain === "solana") return { chain: "solana", mint: s.tokenAddress };
  if (s.chain === "robinhood") return { chain: "robinhood", contractAddress: s.tokenAddress };
  return null;
}

/** The creator a rocket credits: the launch's Sigma user, never the
 *  rocketer themself, and nobody for a token Sigma did not launch. */
export function rocketCreatorFor(
  launchCreatorId: string | null | undefined,
  rocketerId: string
): string | null {
  if (!launchCreatorId) return null;
  if (launchCreatorId === rocketerId) return null;
  return launchCreatorId;
}

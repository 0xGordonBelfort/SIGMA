// The phone homepage's balance figure, as arithmetic. Pure: no React, no
// fetch, no clock. HomeBalanceHeader and useTestFunds do the reading and hand
// the answers here; homeBalance.check.ts runs every rule below.
//
// Founder 2026-12-22: "Show the real beta funds in the Max account … roughly
// forty-eight dollars, plus whatever beta users received from the airdrop. A
// price displays for all accounts."
//
// THE ONE RULE EVERYTHING HERE SERVES: a part is either KNOWN (a number, zero
// included) or NOT KNOWN (null), and the two are never confused.
//   • A part an account does not HAVE is a known zero: an account with no
//     wallet, an empty wallet, an account with no perps account. That is what
//     lets a price display for every account.
//   • A read that failed, or has not answered, is not known. It is never
//     turned into a zero: a confident partial figure is how a user concludes
//     their money is gone (chrome/SigmaTopBar.tsx, WalletDropdown).
import { isAccountState } from "@/features/perps/accountReadQuery";

/** The Sigma Wallet's SOL in dollars. */
export function walletUsd(p: {
  /** Whole SOL in the wallet. Null: not read (yet), or the read failed. */
  solBalance: number | null;
  /** Dollars for one SOL. Null: no price (yet). */
  solUsd: number | null;
  /** The profile names no wallet and the signer holds none. */
  noWallet: boolean;
}): number | null {
  if (p.solBalance == null) return p.noWallet ? 0 : null;
  // An empty wallet is worth nothing at any price: no need to wait for one.
  if (p.solBalance === 0) return 0;
  return p.solUsd == null ? null : p.solBalance * p.solUsd;
}

/** Every part known: their sum. Any part not known: null, whatever the
 *  others hold. */
export function accountTotal(parts: readonly (number | null)[]): number | null {
  let total = 0;
  for (const part of parts) {
    if (part == null || !Number.isFinite(part)) return null;
    total += part;
  }
  return total;
}

/** What GET /api/perps/account?what=state said about the account's test
 *  funds. */
export type TestFundsAnswer =
  /** The account's value in dollars, or a known zero (no perps account). */
  | { kind: "known"; usd: number }
  /** Nobody is signed in: anything remembered belongs to no one now. */
  | { kind: "signed-out" }
  /** The read failed, or its answer is not an account. */
  | { kind: "unreadable" };

/** A dollar amount exactly as the venue writes one: a plain decimal string
 *  (or number). Anything else is not a figure. `Number("")` and
 *  `Number(null)` are both 0, which is why this does not lean on Number
 *  alone: a missing value must never read as an empty account. */
function venueDollars(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v !== "string" || !/^-?\d+(\.\d+)?$/.test(v)) return null;
  return Number(v);
}

export function testFundsAnswer(status: number, body: unknown): TestFundsAnswer {
  // 404 is the route's "no perps account" (no embedded wallet) and its
  // "perps is not switched on in this build". No test funds exist either way.
  if (status === 404) return { kind: "known", usd: 0 };
  if (status === 401) return { kind: "signed-out" };
  if (status < 200 || status > 299) return { kind: "unreadable" };
  const state = (body as { state?: unknown } | null)?.state;
  if (!isAccountState(state)) return { kind: "unreadable" };
  // The account's VALUE: its dollars with open positions at their current
  // worth. Not `withdrawable`, which leaves out margin a position holds.
  const usd = venueDollars(
    (state as { marginSummary: { accountValue?: unknown } }).marginSummary.accountValue
  );
  return usd == null ? { kind: "unreadable" } : { kind: "known", usd };
}

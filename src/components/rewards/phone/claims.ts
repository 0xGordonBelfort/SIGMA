// What the Rewards page can claim, and the claims made on this phone.

import type { ClaimRow, Paid } from "@/lib/rewards/types";

/** One balance waiting for its owner: a fee vault, a pool, the referral
 *  money. Each is paid by its own transaction, so each is claimed by its own
 *  tap. */
export interface ClaimPart {
  key: string;
  name: string;
  paid: Paid;
  /** Claims it. "sent" is a transfer that has not settled yet. Throws when
   *  nothing was claimed, with words for the reader. */
  claim: () => Promise<{ tx: string | null; state: "done" | "sent" }>;
}

/** The wallet's own balances, as last read. */
export interface Vaults {
  /** They have been asked for, and an answer came. */
  read: boolean;
  /** Null: not read yet, or there is no wallet in this browser to read. */
  parts: ClaimPart[] | null;
}

// A claim of launch fees goes from the chain straight to the wallet, and no
// record of it is kept on the server. The ones made on this phone are kept on
// it, so that Claims shows a claim the moment it is made.
const KEY = "sigma:launch-fee-claims";
const MAX = 40;

const keyOf = (who: string) => `${KEY}:${who}`;

function isClaim(v: unknown): v is ClaimRow {
  const c = v as ClaimRow | null;
  return typeof c === "object" && c !== null && typeof c.at === "string" && typeof c.name === "string" && typeof c.paid === "object" && c.paid !== null;
}

export function savedClaims(who: string): ClaimRow[] {
  try {
    const kept: unknown = JSON.parse(window.localStorage.getItem(keyOf(who)) ?? "[]");
    return Array.isArray(kept) ? kept.filter(isClaim) : [];
  } catch {
    return [];
  }
}

export function saveClaim(who: string, claim: ClaimRow): ClaimRow[] {
  const all = [claim, ...savedClaims(who)].slice(0, MAX);
  try {
    window.localStorage.setItem(keyOf(who), JSON.stringify(all));
  } catch {
    // Storage is full or closed: it shows until the page is left.
  }
  return all;
}

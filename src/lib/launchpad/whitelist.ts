// Whitelist-Only Bonding Curve — the creator-opt-in allowlist for who
// may buy on a Presale (PUMP_MAX) launch's bonding curve, plus the
// graduation-timing helpers (30-day hard cap / optional earlier date).
//
// The curve mechanics + graduation target are IDENTICAL to a normal
// bonding-curve launch; this module only adds (a) a buyer allowlist and
// (b) a maximum bonding period after which the coin force-graduates.
//
// ⚠️ ENFORCEMENT BOUNDARY — read before trusting this for security:
//
//   • Buyer allowlist: the deployed `sigma` program's `buy` instruction
//     does NOT check a per-wallet allowlist. Buys are client-signed and
//     sent straight to the program (see useSigma.buy). The check here +
//     /api/launchpad/whitelist/check gate the PRODUCT (UI disables the
//     buy, API refuses to bless it) but cannot stop a determined user
//     from submitting the buy tx directly. Hard enforcement needs the
//     program to gain an allowlist check (e.g. a merkle root committed
//     on the Market account, verified in `buy`).
//
//   • Forced graduation: there is no instruction in this repo to
//     finalize a launch on the creator's behalf.
//     ⚠️ THIS USED TO SAY "graduation is driven on-chain by the program's
//     auto_finalize". THERE IS NO auto_finalize. `grep -rn auto_finalize
//     programs/` returns nothing; buy() never reads
//     graduation_sol_threshold, so crossing it does NOTHING on chain.
//     Graduation is three externally-signed transactions (graduate ->
//     init_pool -> migrate) and the ONLY thing that runs them is
//     scripts/graduation-keeper.ts. `graduationSeams` is a
//     NON-EXECUTING STUB; the cron records intent (bondingGraduation
//     FiredAt) but moves no funds and touches no chain until a
//     finalize-with-authority instruction exists.

import type { TokenLaunch } from "@prisma/client";

/** Default hard cap on a whitelist bonding curve's life, in days. The
 *  coin force-graduates at this many days past go-live regardless of
 *  curve progress. */
export const DEFAULT_BONDING_MAX_DAYS = 30;

const DAY_MS = 86_400_000;

// ────────────────────────────────────────────────────────────
// @handle normalization + validation
// ────────────────────────────────────────────────────────────

/** Usernames we accept onto a whitelist. Mirrors the app's handle
 *  shape: 1–30 chars of [a-z0-9_], case-insensitive (stored lower). */
export const HANDLE_REGEX = /^[a-z0-9_]{1,30}$/;

/** Normalize a raw typed handle: trim, drop any leading "@", lowercase.
 *  Returns "" for empties so callers can filter. */
export function normalizeHandle(raw: string): string {
  return raw.trim().replace(/^@+/, "").toLowerCase();
}

export function isValidHandle(handle: string): boolean {
  return HANDLE_REGEX.test(handle);
}

/** Normalize + validate + de-dupe a list of typed handles. Order is
 *  preserved (first occurrence wins). `valid` is ready to persist;
 *  `invalid` is surfaced back to the creator. */
export function parseHandleList(raw: string[]): {
  valid: string[];
  invalid: string[];
} {
  const seen = new Set<string>();
  const valid: string[] = [];
  const invalid: string[] = [];
  for (const entry of raw) {
    const h = normalizeHandle(entry);
    if (!h) continue;
    if (seen.has(h)) continue;
    seen.add(h);
    if (isValidHandle(h)) valid.push(h);
    else invalid.push(h);
  }
  return { valid, invalid };
}

// ────────────────────────────────────────────────────────────
// Graduation timing — pure helpers (no DB / no chain)
// ────────────────────────────────────────────────────────────

/** Subset of TokenLaunch the graduation check needs. */
export interface GraduationRow {
  whitelistBondingCurve: boolean;
  status: TokenLaunch["status"];
  liveAt: Date | null;
  createdAt: Date;
  bondingMaxDays: number;
  customGraduationAt: Date | null;
  bondingGraduationFiredAt: Date | null;
}

/** Absolute moment this launch must graduate by:
 *    min(anchor + bondingMaxDays, customGraduationAt)
 *  where anchor is liveAt (preferred) or createdAt (fallback before the
 *  indexer has flipped the row LIVE). The earlier of the hard cap and a
 *  creator-set custom date wins. */
export function effectiveGraduationDeadline(row: GraduationRow): Date {
  const anchor = row.liveAt ?? row.createdAt;
  const hardCap = new Date(anchor.getTime() + row.bondingMaxDays * DAY_MS);
  if (row.customGraduationAt && row.customGraduationAt.getTime() < hardCap.getTime()) {
    return row.customGraduationAt;
  }
  return hardCap;
}

/** Should the auto-graduate cron force this launch to graduate now?
 *  Only LIVE whitelist curves that haven't already fired, once their
 *  effective deadline has passed. `now` is epoch ms. */
export function shouldForceGraduate(row: GraduationRow, now: number): boolean {
  if (!row.whitelistBondingCurve) return false;
  if (row.status !== "LIVE") return false;
  if (row.bondingGraduationFiredAt) return false;
  return now >= effectiveGraduationDeadline(row).getTime();
}

// ────────────────────────────────────────────────────────────
// Buyer allowlist — pure decision (DB lookup lives in the route)
// ────────────────────────────────────────────────────────────

export interface WhitelistGateResult {
  /** Whether this wallet may buy. True for non-gated launches. */
  allowed: boolean;
  /** Whether the launch is whitelist-gated at all. */
  gated: boolean;
  /** Human-readable reason when allowed=false. */
  reason: string;
}

/** Decide a buy-gate outcome from already-fetched facts:
 *   • `gated`  — is the launch a whitelist bonding curve?
 *   • `buyerUsername` — the connected wallet's resolved @handle (null if
 *     the wallet isn't linked to any user).
 *   • `onList`  — does the launch's allowlist contain that username?
 *  Kept pure so it's unit-testable; the route does the DB work. */
export function decideWhitelistGate(args: {
  gated: boolean;
  buyerUsername: string | null;
  onList: boolean;
}): WhitelistGateResult {
  if (!args.gated) {
    return { allowed: true, gated: false, reason: "" };
  }
  if (!args.buyerUsername) {
    return {
      allowed: false,
      gated: true,
      reason:
        "This coin's bonding curve is whitelist-only. Link a Sigma @handle to your wallet to buy.",
    };
  }
  if (!args.onList) {
    return {
      allowed: false,
      gated: true,
      reason: `@${args.buyerUsername} isn't on this coin's whitelist.`,
    };
  }
  return { allowed: true, gated: true, reason: "" };
}

// ────────────────────────────────────────────────────────────
// INTEGRATION SEAM — forced graduation. NON-EXECUTING stub. Replace the
// body with a real finalize-with-authority call once the program gains
// an instruction to graduate a launch on the creator/platform's behalf.
// Keep the signature stable.
// ────────────────────────────────────────────────────────────

export interface GraduationSeamResult {
  ok: boolean;
  /** True while this is still a stub — no on-chain work was performed. */
  skipped: boolean;
  note: string;
}

export const graduationSeams = {
  /** Force a whitelist bonding curve to graduate. `reason` records what
   *  drove it (the 30-day cap vs. an earlier custom date) for
   *  observability. */
  async forceGraduate(
    launch: TokenLaunch,
    reason: "max-bonding-period" | "custom-date"
  ): Promise<GraduationSeamResult> {
    // TODO: Execute the forced graduation here.
    //   - call the program's finalize/auto_finalize for launch.mint with
    //     the platform graduation authority,
    //   - record the graduate tx; the indexer will flip status →
    //     GRADUATED on confirmation.
    //   DO NOT enable until a finalize-with-authority instruction exists.
    return {
      ok: true,
      skipped: true,
      note: `stub: would force a ${reason} graduation for ${launch.mint}`,
    };
  },
};

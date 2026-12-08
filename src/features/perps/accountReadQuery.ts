// WHAT GET /api/perps/account ACCEPTS: which of the signed-in tester's own
// two account reads is wanted, and nothing else. There is NO address in the
// query, and there must never be one: whose account is read is decided on
// the server, from the session (server/venueAccount.ts). Pure;
// accountReadQuery.check.ts runs it.

/** "state": the balance and the positions. "orders": the open orders. */
export type AccountReadKind = "state" | "orders";

/** The read asked for, or null when the query does not name one. */
export function parseAccountReadQuery(params: URLSearchParams): AccountReadKind | null {
  const what = params.get("what");
  return what === "state" || what === "orders" ? what : null;
}

/** The query string the page sends for a read. */
export const accountReadQueryString = (what: AccountReadKind): string => new URLSearchParams({ what }).toString();

/** Whether `v` is the venue's account state as the page takes it apart: the
 *  three things mapAccount reads first (hl/exec.ts). Anything else that
 *  crossed the wire is not an account. */
export function isAccountState(v: unknown): boolean {
  const s = v as { marginSummary?: unknown; assetPositions?: unknown; withdrawable?: unknown } | null;
  return (
    s != null &&
    typeof s === "object" &&
    s.marginSummary != null &&
    typeof s.marginSummary === "object" &&
    Array.isArray(s.assetPositions) &&
    typeof s.withdrawable === "string"
  );
}

/** Whether `a` and `b` are the same account address, whatever their case. */
export const sameAccount = (a: unknown, b: unknown): boolean =>
  typeof a === "string" && typeof b === "string" && /^0x[0-9a-fA-F]{40}$/.test(a) && a.toLowerCase() === b.toLowerCase();

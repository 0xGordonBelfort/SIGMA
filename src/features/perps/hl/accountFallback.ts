// A SIGNED-IN TESTER'S OWN ACCOUNT, WHEN THIS BROWSER CANNOT READ THE VENUE
// (founder, 2026-12-08, of a laptop whose header read "—" for Available
// while the chart, the book and the side bands had been given a way round:
// "Read the account's balance through Sigma's server so Available shows on
// the MacBook?" "Yes, build it").
//
// The account's state (balance and positions) and its open orders are read
// by the browser straight from the venue, like everything else was
// (useTesterPerps.ts). These two wrappers give those two reads the rule the
// market's reads have (client.ts, "When this browser cannot read the
// venue"): the venue first; when that fails, this app's own server
// (GET /api/perps/account); the server first for a minute after a failure it
// recovered; the VENUE read's own error thrown when both fail; the failure
// reported to the server's log either way.
//
// WHAT THIS IS NOT. It is not a way to trade from a browser that cannot
// reach the venue: an order is signed here and sent from here straight to
// the venue, and so are the approvals that activate trading. The fills, the
// agents and the builder approval are still the browser's own reads too. So
// on such a machine the page shows the balance, the positions and the open
// orders; the Account card says the test network could not be reached, and
// the ticket does not offer "Activate Trading", which could only fail there
// (activationStatus.ts); and the fills list says it could not be read, never
// "No fills yet." (useTesterPerps.ts `listsUnread`, TestnetOrders.tsx
// FillsList).
//
// The server answers for the caller's own account only and says whose it
// read; an answer for any other address than the one asked about is not
// taken (the server's wallet for this user and this browser's can differ).
import { accountReadQueryString, isAccountState, sameAccount } from "../accountReadQuery";
import { readWithSigmaFallback, sigmaGet } from "./client";

/** How long this app's server is given for an account read. The page asks
 *  again every few seconds, so a read that hangs must not hold the next. */
const SIGMA_ACCOUNT_TIMEOUT_MS = 8_000;

/** The account's state: `direct` (the browser's own read of the venue), and
 *  this app's server when that fails. `user` is the account being read. */
export function accountStateWithFallback<T>(user: string, direct: () => Promise<T>): Promise<T> {
  return readWithSigmaFallback<T>({
    net: "testnet",
    what: "account",
    market: null,
    direct,
    viaSigma: async () => {
      const body = await sigmaGet<{ user?: unknown; state?: unknown }>(
        `/api/perps/account?${accountReadQueryString("state")}`,
        undefined,
        SIGMA_ACCOUNT_TIMEOUT_MS
      );
      if (!sameAccount(body?.user, user)) throw new Error("SIGMA_FALLBACK_OWNER");
      if (!isAccountState(body?.state)) throw new Error("SIGMA_FALLBACK_SHAPE");
      return body.state as T;
    },
  });
}

/** The account's open orders, likewise. */
export function openOrdersWithFallback<T>(user: string, direct: () => Promise<T>): Promise<T> {
  return readWithSigmaFallback<T>({
    net: "testnet",
    what: "orders",
    market: null,
    direct,
    viaSigma: async () => {
      const body = await sigmaGet<{ user?: unknown; orders?: unknown }>(
        `/api/perps/account?${accountReadQueryString("orders")}`,
        undefined,
        SIGMA_ACCOUNT_TIMEOUT_MS
      );
      if (!sameAccount(body?.user, user)) throw new Error("SIGMA_FALLBACK_OWNER");
      if (!Array.isArray(body?.orders)) throw new Error("SIGMA_FALLBACK_SHAPE");
      return body.orders as T;
    },
  });
}

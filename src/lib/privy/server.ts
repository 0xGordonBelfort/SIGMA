import "server-only";

// Server-side Privy access. THE ONLY module that reads PRIVY_APP_SECRET.
//
// Kept to one file deliberately: this repo has previously leaked a populated
// .env into git (12 real secrets, all since rotated), so the blast radius of
// the app secret is something to bound by construction rather than by habit.
//
// ── EVERY SIGNATURE BELOW WAS READ OFF THE INSTALLED PACKAGE ──
// @privy-io/node 0.29.0, verified against node_modules/@privy-io/node/*.d.ts.
// Three things here are easy to get wrong from memory, so they are called out:
//
//   1. `client.users()` is a METHOD, not a property.
//      (public-api/PrivyClient.d.ts + services/users.d.ts)
//   2. The input key is snake_case `id_token`. The SDK's OWN docblock example
//      shows `client.users().get({idToken})` — that example is WRONG; the
//      declared type is `GetInput = { id_token: string }`. Trust the type.
//   3. The constructor options are camelCase (`appId`, `appSecret`) even though
//      the request/response payloads are snake_case.
//
// @privy-io/server-auth is DEPRECATED on npm in favour of this package. Do not
// reinstate it.

import { PrivyClient, isEmbeddedWalletLinkedAccount } from "@privy-io/node";

const PRIVY_APP_ID = process.env.NEXT_PUBLIC_PRIVY_APP_ID;
const PRIVY_APP_SECRET = process.env.PRIVY_APP_SECRET;

/** Thrown when Privy itself is unreachable or errored — as distinct from the
 *  caller presenting a bad token. Conflating the two turns an outage into a
 *  wave of spurious 401s that look like an auth bug. */
export class PrivyTransportError extends Error {
  constructor(cause: unknown) {
    super(`privy: transport failure — ${String(cause)}`);
    this.name = "PrivyTransportError";
  }
}

let cached: PrivyClient | null = null;

/** Null when Privy is not configured, so callers can degrade rather than crash. */
export function privyServer(): PrivyClient | null {
  if (!PRIVY_APP_ID || !PRIVY_APP_SECRET) return null;
  cached ??= new PrivyClient({
    appId: PRIVY_APP_ID,
    appSecret: PRIVY_APP_SECRET,
  });
  return cached;
}

let cachedForOrders: PrivyClient | null = null;

/** The same app, for orders that fill by themselves (src/lib/orders/server/
 *  signer.ts, which is the only caller). It gives up after a few seconds and
 *  never repeats a call by itself: the kit waits for as long as an answer tells
 *  it to, and a list of rules that is sent again late would be written over a
 *  newer one. */
export function privyForOrders(): PrivyClient | null {
  if (!PRIVY_APP_ID || !PRIVY_APP_SECRET) return null;
  cachedForOrders ??= new PrivyClient({
    appId: PRIVY_APP_ID,
    appSecret: PRIVY_APP_SECRET,
    maxRetries: 0,
    timeout: 6_000,
  });
  return cachedForOrders;
}

/** One embedded wallet, normalised out of Privy's snake_case payload. */
export type PrivyEmbeddedWallet = {
  address: string;
  /** Privy's own discriminator. Only these two matter to Sigma today. */
  chainType: "ethereum" | "solana";
  /** Privy's server wallet id. */
  privyWalletId: string | null;
  imported: boolean;
  delegated: boolean;
};

/**
 * The authoritative wallet list for whoever holds this identity token.
 *
 * ── WHY A TOKEN AND NOT AN ADDRESS LIST ──
 * The caller does not get to say which addresses are theirs. An earlier version
 * of the link route accepted an address array from the browser and persisted
 * it, which let any authenticated user claim any unclaimed address. Paired with
 * the deposit watcher's per-address history scan, that was a live
 * money-fabrication path: claim an address with USDC history, get credited its
 * entire past. Deriving the set from a Privy-signed token removes the choice
 * from the client entirely.
 *
 * Returns null when the token is invalid or expired (a 401 for the caller).
 * THROWS PrivyTransportError when Privy could not be reached (a 503) — the
 * caller must not treat that as "this user has no wallets" and delete rows.
 */
export async function embeddedWalletsForIdentityToken(
  idToken: string
): Promise<PrivyEmbeddedWallet[] | null> {
  const client = privyServer();
  if (!client) return null;

  let user;
  try {
    user = await client.users().get({ id_token: idToken });
  } catch (e) {
    // Privy's SDK throws typed errors; an auth failure is the caller's problem
    // and anything else is ours. Err toward "ours" — a false 503 is a retry,
    // a false 401 tells a legitimate user their session is broken.
    const name = (e as { name?: string } | null)?.name ?? "";
    if (name === "AuthenticationError" || name === "BadRequestError") return null;
    throw new PrivyTransportError(e);
  }

  const accounts = user?.linked_accounts ?? [];
  return accounts
    .filter(isEmbeddedWalletLinkedAccount)
    .filter(
      (a): a is typeof a & { chain_type: "ethereum" | "solana" } =>
        a.chain_type === "ethereum" || a.chain_type === "solana"
    )
    .map((a) => ({
      address: a.address,
      chainType: a.chain_type,
      privyWalletId: a.id ?? null,
      imported: a.imported ?? false,
      delegated: a.delegated ?? false,
    }));
}

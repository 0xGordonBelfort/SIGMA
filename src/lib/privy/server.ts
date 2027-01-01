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
import { ownWallets, type Made } from "@/lib/privy/selectWallet";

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
export type PrivyEmbeddedWallet = Made & {
  /** Privy's own discriminator. Only these two matter to Sigma today. */
  chainType: "ethereum" | "solana";
  /** Privy's server wallet id. */
  privyWalletId: string | null;
  delegated: boolean;
};

type PrivyUser = Awaited<ReturnType<ReturnType<PrivyClient["users"]>["get"]>>;

const embeddedOf = (user: PrivyUser): PrivyEmbeddedWallet[] =>
  (user.linked_accounts ?? [])
    .filter(isEmbeddedWalletLinkedAccount)
    .filter(
      (a): a is typeof a & { chain_type: "ethereum" | "solana" } =>
        a.chain_type === "ethereum" || a.chain_type === "solana"
    )
    .map((a) => ({
      address: a.address,
      chainType: a.chain_type,
      privyWalletId: a.id ?? null,
      embedded: true,
      imported: a.imported ?? false,
      delegated: a.delegated ?? false,
      index: a.wallet_index ?? null,
      since: a.first_verified_at ?? null,
    }));

/** Who holds this identity token, by Privy's own id for them, and the wallets the
 *  token names. ⚠️ Of a wallet it says the address and the kind and nothing more:
 *  the kit fills in number 0 and "not imported" for every one of them
 *  (@privy-io/node lib/identity-token.js), so which one is the person's own can't
 *  be read from it. `everyWalletOf` can. */
async function holderOf(idToken: string): Promise<{ id: string; wallets: PrivyEmbeddedWallet[] } | null> {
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
  return { id: user.id, wallets: embeddedOf(user) };
}

/** Every embedded wallet of this person, their models' too, as Privy's own record
 *  has them. One request to Privy. */
async function everyWalletOf(privyUserId: string): Promise<PrivyEmbeddedWallet[]> {
  const client = privyServer();
  if (!client) throw new PrivyTransportError("not configured");
  try {
    return embeddedOf(await client.users()._get(privyUserId, { maxRetries: 1, timeout: 8_000 }));
  } catch (e) {
    throw new PrivyTransportError(e);
  }
}

/** Whoever holds this token: the wallets that are theirs (ownWallets), and the ones
 *  that were made beside them. Null as below. */
export async function walletsForIdentityToken(
  idToken: string
): Promise<{ own: PrivyEmbeddedWallet[]; more: PrivyEmbeddedWallet[] } | null> {
  const holder = await holderOf(idToken);
  if (!holder) return null;
  const all = await everyWalletOf(holder.id);
  const own = ownWallets(all);
  return { own, more: all.filter((w) => !own.includes(w)) };
}

/**
 * The authoritative list of the wallets that ARE whoever holds this identity
 * token's: never one that was made for a model of theirs (ownWallets).
 *
 * `known` is what this account was linked to before. The token can only say that
 * there is one of a kind, and then that is theirs. Where it names two, or one that
 * is not the one we know, Privy's own record is asked which is which.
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
  idToken: string,
  known: readonly { chainType: "ethereum" | "solana"; address: string }[]
): Promise<PrivyEmbeddedWallet[] | null> {
  const holder = await holderOf(idToken);
  if (!holder) return null;
  const { wallets } = holder;
  const same = (a: { address: string }, b: { address: string }) => a.address.toLowerCase() === b.address.toLowerCase();
  const plain = wallets.every(
    (w) => !wallets.some((o) => o !== w && o.chainType === w.chainType) && !known.some((k) => k.chainType === w.chainType && !same(k, w))
  );
  return ownWallets(plain ? wallets : await everyWalletOf(holder.id));
}

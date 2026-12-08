// A SIGNED-IN TESTER'S OWN ACCOUNT, READ BY THE SERVER for a browser that
// cannot read the venue itself (founder, 2026-12-08, of a laptop whose
// header read "—" for Available: "Read the account's balance through Sigma's
// server so Available shows on the MacBook?" "Yes, build it").
//
// Two reads and no more: the account's state (its balance and positions) and
// its open orders, from the venue's TEST network. Both are what the venue
// shows anyone for any address; this module still serves them for ONE
// address only, the caller's own:
//   • WHOSE account is read is decided here, from the signed-in user's id
//     (their embedded wallet, the account the tester path trades:
//     lib/perps/builderWhitelist.ts embeddedEvmAddress). Nothing a browser
//     sends can name another address: the route takes none.
//   • READ-ONLY. Nothing here signs, sends, approves or holds a key. An
//     order is still signed in the tester's browser and sent by it straight
//     to the venue; where that browser cannot reach the venue, it cannot
//     trade, and this does not change that. Sending orders through this
//     server is a different decision and is not built.
//
// The server's address has one allowance for everything it reads
// (hl/readBudget.ts; server/venueReads.ts has the other shares). An account
// cannot be shared between viewers as a market's data can, so each read is
// kept only for the few seconds between one browser's own polls, and only so
// many start in a minute: 60 states (2 each) and 6 order lists (20 each),
// 240 of the 1,200 together.
import "server-only";
import { embeddedEvmAddress } from "@/lib/perps/builderWhitelist";
import { testnetInfo } from "../hl/testnetClients";
import { fallbackCache } from "../venueFallbackCache";

type Info = ReturnType<typeof testnetInfo>;
export type VenueAccountState = Awaited<ReturnType<Info["clearinghouseState"]>>;
export type VenueOpenOrders = Awaited<ReturnType<Info["frontendOpenOrders"]>>;
type Owner = `0x${string}`;

let client: Info | null = null;
const info = () => (client ??= testnetInfo());

// The browser asks every ten seconds while it reads this way
// (useTesterPerps.ts): a state three seconds old is that poll's own.
const states = fallbackCache<VenueAccountState>({ ttlMs: 3_000, staleMs: 15_000, perMinute: 60, maxKeys: 300, now: Date.now });
// The open orders are asked for far less often (accountReads.ts).
const orders = fallbackCache<VenueOpenOrders>({ ttlMs: 8_000, staleMs: 60_000, perMinute: 6, maxKeys: 300, now: Date.now });

/** The balance and positions of `owner`'s account on the test network. */
export const accountStateForOwner = (owner: Owner): Promise<VenueAccountState> =>
  states.get(owner, () => info().clearinghouseState({ user: owner }));

/** `owner`'s open orders on the test network. */
export const openOrdersForOwner = (owner: Owner): Promise<VenueOpenOrders> =>
  orders.get(owner, () => info().frontendOpenOrders({ user: owner }));

// ── Whose account ───────────────────────────────────────────────────────────
// One look in the database for each user every ten minutes, not one for each
// poll: the wallet a user trades perps with does not change from one poll to
// the next. "No wallet" is kept for half a minute only, so a wallet made a
// moment ago is found.
const OWNER_MS = 10 * 60_000;
const NO_OWNER_MS = 30_000;
const OWNERS_MAX = 5_000;
const owners = new Map<string, { owner: Owner | null; at: number }>();

/** The account the signed-in user `userId` trades perps with: their embedded
 *  wallet's address, or null when they have none. */
export async function perpsOwnerOf(userId: string): Promise<Owner | null> {
  const now = Date.now();
  const hit = owners.get(userId);
  if (hit && now - hit.at < (hit.owner ? OWNER_MS : NO_OWNER_MS)) return hit.owner;
  const address = await embeddedEvmAddress(userId);
  const owner = address && /^0x[0-9a-f]{40}$/.test(address) ? (address as Owner) : null;
  if (owners.size >= OWNERS_MAX) owners.clear();
  owners.set(userId, { owner, at: now });
  return owner;
}

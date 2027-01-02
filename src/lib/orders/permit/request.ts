// Spot orders: the ONE request to Privy that an owner's browser signs, word for
// word: this list is to hold these rules, and until then. Pure.
//
// The browser builds it here, signs it, and hands the signature to Sigma's server,
// which sends the very same request on. The signature is over all of it, so what
// the server sends is this or is not taken: it can hold a request back, and it
// cannot change one. The rules are made on this side too, by rules.ts, so that they
// have its shapes and no others. The figures in them, and which list and which key
// they are for, are the server's word: the page takes that as it comes.

import { PERMIT_ASK_MS } from "../constants";
import { rulesOf } from "./rules";
import type { Grant, PermitPlaces, PermitRule, PermitWallet } from "./types";

/** Where Privy are, as their own kit on the server has it. */
export const PRIVY_API = "https://api.privy.io";

/** What Privy call a list: letters and digits. Anything else would be another
 *  address than the one that is meant. */
const LIST_ID = /^[A-Za-z0-9]{8,64}$/;

/** As the kit's `generateAuthorizationSignature` takes one. */
export interface ListRequest {
  version: 1;
  method: "PATCH";
  url: string;
  body: { rules: PermitRule[] };
  headers: { "privy-app-id": string; "privy-request-expiry": string };
}

/** A device's clock can be this far behind: one that was set by hand, or for another
 *  part of the world, is wrong by hours. */
const CLOCKS_APART_MS = 24 * 60 * 60_000;
/** Is that an end a list may be signed for? It is minutes away (`PERMIT_ASK_MS`), by the
 *  server's clock. */
export const mayBeSigned = (expiresAt: number, now: number): boolean => Number.isFinite(expiresAt) && expiresAt - now <= PERMIT_ASK_MS + CLOCKS_APART_MS;

export function listRequest(of: {
  appId: string;
  wallet: PermitWallet;
  places: PermitPlaces;
  listId: string;
  grants: readonly Grant[];
  /** In milliseconds. After that nobody takes it. */
  expiresAt: number;
  at?: string;
}): ListRequest {
  if (!LIST_ID.test(of.listId)) throw new Error("that is not the name of a list");
  if (!of.appId || !Number.isSafeInteger(of.expiresAt)) throw new Error("a list is signed for one app, and until a time");
  return {
    version: 1,
    method: "PATCH",
    url: `${of.at ?? PRIVY_API}/v1/policies/${of.listId}`,
    body: { rules: rulesOf(of.wallet, of.places, of.grants) },
    headers: { "privy-app-id": of.appId, "privy-request-expiry": String(of.expiresAt) },
  };
}

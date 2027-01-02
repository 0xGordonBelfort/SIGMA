// Spot orders: what the routes read from a request and write to an answer,
// as functions with nothing else behind them. No session, no database, no
// service: src/lib/orders/server/routes.check.ts runs every one with plain
// tsx. `_lib.ts` beside this file is where they are used, in order.
//
// Nothing in this file reads an account from a request. Who is asking comes
// from the session and from nowhere else (`_lib.ts`, step 1).

import { refusal } from "@/lib/orders/copy";
import type { PermitRequest } from "@/lib/orders/permit/types";
import { readAsset, readCoinWords, walletOn, type CoinSaid } from "@/lib/orders/rules";
import type { OrderAsset, OrderRefusal } from "@/lib/orders/types";

// ─────────────────────────── the [id] of a path ───────────────────────────

const ORDER_ID = /^[A-Za-z0-9]{8,64}$/;

/**
 * Could this be an order's id at all? An order's id is a generated one:
 * letters and digits. Anything else is answered "no such order" before a
 * query is made with it, in the same words as an id that is nobody's and one
 * that is somebody else's, so the three cannot be told apart.
 */
export function isOrderId(value: unknown): value is string {
  return typeof value === "string" && ORDER_ID.test(value);
}

// ─────────────────────────── a request's body ───────────────────────────

/** The most of a body any orders route reads, in bytes. The longest real one
 *  (a fill's report, with its transaction id and a note) is a few hundred. */
export const MAX_BODY_BYTES = 4_096;

export type JsonObject = Record<string, unknown>;

/**
 * The body as text, or null when it is longer than `maxBytes` or could not be
 * read. Read piece by piece and dropped as soon as it is too long, so a body
 * that lies about its length, or gives none, still cannot be made to fill
 * memory.
 */
export async function readBodyText(req: Request, maxBytes: number = MAX_BODY_BYTES): Promise<string | null> {
  const declared = Number(req.headers.get("content-length") ?? "");
  if (Number.isFinite(declared) && declared > maxBytes) return null;
  if (!req.body) return "";
  const reader = req.body.getReader();
  const decoder = new TextDecoder();
  let text = "";
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel().catch(() => {});
        return null;
      }
      text += decoder.decode(value, { stream: true });
    }
  } catch {
    return null;
  }
  return text + decoder.decode();
}

/** The JSON object a body holds, or null when it holds anything else: no
 *  body, text that is not JSON, a list, a number, a string, `null`. */
export function parseJsonObject(text: string | null): JsonObject | null {
  if (text === null) return null;
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as JsonObject;
}

// ─────────────────────────── which asset ───────────────────────────

/**
 * An option that is `?name=1` or is not there. Anything else is null, for the
 * caller to refuse: read as "no", `held=true` would be answered as the plain
 * cancel it is not.
 */
export function readFlag(query: URLSearchParams, name: string): boolean | null {
  const said = query.getAll(name);
  if (said.length === 0) return false;
  return said.length === 1 && said[0] === "1" ? true : null;
}

/** A time, in milliseconds, or null: there is none, or none that can be read. */
export function readTime(query: URLSearchParams, name: string): number | null {
  const said = query.getAll(name);
  return said.length === 1 && /^\d{1,15}$/.test(said[0]) ? Number(said[0]) : null;
}

/** What such an option is refused with: nothing was looked up, nothing was
 *  changed. */
export const UNREADABLE: OrderRefusal = refusal("INVALID_BODY", { message: "That request could not be read. Nothing was changed." });

export type ListQuery = { ok: true; asset?: OrderAsset; liveOnly: boolean } | { ok: false; refusal: OrderRefusal };

/**
 * What a list is asked for: `?chain=&address=` for one asset's orders,
 * `?live=1` for the ones that can still act. Naming an asset takes both
 * halves. A filter that was asked for and cannot be read is refused, never
 * dropped: dropping it would answer with every order where one asset's were
 * asked for.
 */
export function readListQuery(query: URLSearchParams): ListQuery {
  const liveOnly = readFlag(query, "live");
  if (liveOnly === null) return { ok: false, refusal: UNREADABLE };
  const chain = query.get("chain");
  const address = query.get("address");
  if (chain === null && address === null) return { ok: true, liveOnly };
  const asset = readAsset({ asset: { chain, address } });
  return asset ? { ok: true, asset, liveOnly } : { ok: false, refusal: refusal("INVALID_ASSET") };
}

/** The asset a "look now" names: `{ chain, address }`, read by the same rule
 *  as a placement's. */
export function readCheckAsset(body: JsonObject): OrderAsset | null {
  return readAsset({ asset: { chain: body.chain, address: body.address } });
}

// ─────────────────────────── the permission ───────────────────────────

/** A name the server gave a list that waits for its owner's signature. */
const ASK_ID = /^[A-Za-z0-9-]{8,64}$/;
/** A signature by a key of their browser's, in base64. (The longest there is of
 *  that kind has 72 bytes.) */
const SIGNATURE = /^[A-Za-z0-9+/]{16,200}={0,2}$/;

/** What the owner's browser asks of the permission (permit/types.ts), or null. */
export function readPermitRequest(body: JsonObject): PermitRequest | null {
  const { do: what, rules, keys, askedAt, askId, signature } = body;
  if (what === "on" || what === "off") {
    if (askedAt !== undefined && (typeof askedAt !== "number" || !Number.isSafeInteger(askedAt) || askedAt < 0)) return null;
  }
  const at = typeof askedAt === "number" ? { askedAt } : {};
  if (what === "off") return { do: what, ...at };
  if (what === "ask" || what === "on") {
    if (typeof rules !== "number" || !Number.isSafeInteger(rules) || rules < 1) return null;
    if (what === "on") return { do: what, rules, ...at };
    if (keys !== undefined && typeof keys !== "boolean") return null;
    return { do: what, rules, ...(keys ? { keys } : {}) };
  }
  if (what !== "give" || typeof askId !== "string" || typeof signature !== "string") return null;
  return ASK_ID.test(askId) && SIGNATURE.test(signature) ? { do: "give", askId, signature } : null;
}

// ─────────────────────────── what goes back into dollars ───────────────────────────

export type BackRequest = { do: "back" | "look"; came: CoinSaid["came"] } | { do: "aside"; chain: string; wallet: string; but: string | null };

/** What the owner's page says and asks of the coin in their wallets (dollars.ts), or
 *  null. */
export function readBackRequest(body: JsonObject): BackRequest | null {
  const { do: what, came = [], chain, wallet: said, but = null } = body;
  if (what === "back" || what === "look") {
    const words = readCoinWords({ came, left: [] });
    return words ? { do: what, came: words.came } : null;
  }
  if (what !== "aside" || (chain !== "solana" && chain !== "robinhood") || typeof said !== "string") return null;
  const wallet = walletOn(chain, said);
  return wallet !== null && (but === null || isOrderId(but)) ? { do: what, chain, wallet, but } : null;
}

// ─────────────────────────── where a request came from ───────────────────────────

/**
 * Was this request made by ANOTHER site's page? A browser says so itself, in
 * a header no page can set or change (Sec-Fetch-Site), and a request that
 * changes something is refused then (as
 * src/app/api/me/ai-keys/[provider]/route.ts does).
 *
 * A request WITHOUT the header goes on to the session check like any other.
 * Every current browser sends it over https; an older one, or a page served
 * without https in development, does not, and refusing those would break real
 * use. The session cookie's own same-site rule stands behind this one.
 */
export function fromAnotherSite(headers: Headers): boolean {
  const site = headers.get("sec-fetch-site");
  return site !== null && site !== "same-origin" && site !== "none";
}

// ─────────────────────────── answers ───────────────────────────

/** Sent with every answer. Each one belongs to a single account (or to
 *  whoever runs the watcher's job), so nothing between the server and the
 *  caller may keep a copy to hand to someone else. */
export const NO_STORE = { "cache-control": "private, no-store" } as const;

export interface RefusalBody {
  error: OrderRefusal["code"];
  message: string;
  priceUsd?: number;
  swap?: OrderRefusal["swap"];
  open?: OrderRefusal["open"];
}

/**
 * A refusal as a route sends it: the code a caller branches on, the sentence
 * a person reads and, where the refusal is about which side of the price a
 * level stands on, the server's own price; where it is about money, what the page
 * is to swap for it, or to find out first. Nothing else of the refusal, and nothing
 * of any order.
 */
export function refusalBody(refusal: OrderRefusal): RefusalBody {
  return {
    error: refusal.code,
    message: refusal.message,
    ...(refusal.priceUsd !== undefined ? { priceUsd: refusal.priceUsd } : {}),
    ...(refusal.swap !== undefined ? { swap: refusal.swap } : {}),
    ...(refusal.open !== undefined ? { open: refusal.open } : {}),
  };
}

// ─────────────────────────── the log ───────────────────────────

const LOG_LINE_MAX = 300;
const LOG_LINE_HEAD = 120;
// What an id looks like. A row's: a `c`, then two dozen lower-case letters
// and digits with a digit among them (so that a long word is not taken for
// one). A random one: five dashed groups.
const ROW_ID = /\bc(?=[a-z]*\d)[a-z0-9]{20,32}\b/g;
const RANDOM_ID = /\b[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\b/gi;
// The user and password part of an address (scheme://user:password@host).
const ADDRESS_LOGIN = /\/\/[^\s/@]+@/g;
// What follows the host in a web address: a node's key is kept there.
const ADDRESS_REST = /(\bhttps?:\/\/[^\s/?#"'`<>)]+)[/?#][^\s"'`<>)]*/gi;

/**
 * What an unexpected error may leave in the log: its message, on one line and
 * no longer than a line, with anything shaped like an id taken out. Of an
 * address it quotes the login goes too, and of a web address everything but
 * the host. Never the error itself (a database client hangs the query's values
 * on it), never the request's body, never whose order it was. A long message
 * keeps its start and its end: a database client names the call first and
 * gives its reason last.
 */
export function errorLine(e: unknown): string {
  const said = e instanceof Error ? e.message : typeof e === "string" ? e : "";
  const line = said
    .replace(/\s+/g, " ")
    .trim()
    .replace(ADDRESS_LOGIN, "//[not printed]@")
    .replace(ADDRESS_REST, "$1/[not printed]")
    .replace(ROW_ID, "[id]")
    .replace(RANDOM_ID, "[id]");
  if (!line) return e instanceof Error && e.name ? e.name : "an error with no message";
  if (line.length <= LOG_LINE_MAX) return line;
  return `${line.slice(0, LOG_LINE_HEAD)} … ${line.slice(LOG_LINE_HEAD + 3 - LOG_LINE_MAX)}`;
}

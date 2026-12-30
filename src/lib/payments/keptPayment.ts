// A payment that has left a wallet and is not on the account yet, kept on the device it was
// made on until the server has it. A closed window, another amount or a reload would otherwise
// forget the one thing it is claimed with, and offer the same thing for sale again.
//
// One for each thing sold and each wallet. While one is kept, its window can only finish it
// (walletPayment.ts). Light on purpose: a page asks here before it loads anything that signs.

/** Not "sigma:": everything under that is wiped when somebody signs out (lib/clearUserLocalState). */
const PREFIX = "sigma-payment:";

export interface KeptPayment<B = unknown> {
  signature: string;
  wallet: string;
  /** The last block it can still land in. */
  lastBlock: number;
  /** Where the chain stood when it was made. */
  slot: number;
  /** Exactly what it pays for, as the server is told. */
  bought: B;
}

/** What there is to know of one thing sold to one wallet. */
export interface Standing<B = unknown, R = unknown> {
  /** It has left, and is not on the account yet. */
  kept: KeptPayment<B> | null;
  /** One is on its way, or is being finished. */
  busy: boolean;
  /** Why the last one was not paid, or is not on the account. */
  said: string | null;
  /** The last one put on the account, with the server's answer, until its window is cleared. */
  paid: { bought: B; answer: R } | null;
}

export const NOTHING: Standing<never, never> = { kept: null, busy: false, said: null, paid: null };

/** What this page knows by itself. */
interface Here {
  busy: boolean;
  said: string | null;
  paid: Standing["paid"];
  /** One the browser would not store: kept for as long as the page lives. */
  unstored: string | null;
}
const EMPTY: Here = { busy: false, said: null, paid: null, unstored: null };

const here = new Map<string, Here>();
const drawn = new Map<string, { raw: string | null; mine: Here; standing: Standing }>();
const heard = new Set<() => void>();

export const keyOf = (what: string, wallet: string): string => `${PREFIX}${what}:${wallet}`;

/** Told of every change, another page's included. */
export function hear(one: () => void): () => void {
  heard.add(one);
  window.addEventListener("storage", one);
  return () => {
    heard.delete(one);
    window.removeEventListener("storage", one);
  };
}

function stored(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    // Storage is off: this page's own memory is all there is.
    return null;
  }
}

function read(raw: string | null): KeptPayment | null {
  try {
    const kept = JSON.parse(raw ?? "null") as KeptPayment | null;
    return typeof kept?.signature === "string" && typeof kept.lastBlock === "number" && typeof kept.slot === "number" ? kept : null;
  } catch {
    return null;
  }
}

/** The same object until something changes, so a window can be drawn from it. */
export function look<B, R>(key: string): Standing<B, R> {
  const mine = here.get(key) ?? EMPTY;
  const raw = mine.unstored ?? stored(key);
  let now = drawn.get(key);
  if (!now || now.raw !== raw || now.mine !== mine) {
    now = { raw, mine, standing: { kept: read(raw), busy: mine.busy, said: mine.said, paid: mine.paid } };
    drawn.set(key, now);
  }
  return now.standing as Standing<B, R>;
}

export function note(key: string, news: Partial<Here>): void {
  here.set(key, { ...(here.get(key) ?? EMPTY), ...news });
  heard.forEach((one) => one());
}

/** False where one is kept already: that one comes first. */
export function keep(key: string, payment: KeptPayment): boolean {
  if (look(key).kept) return false;
  const raw = JSON.stringify(payment);
  try {
    window.localStorage.setItem(key, raw);
    note(key, { unstored: null });
  } catch {
    note(key, { unstored: raw });
  }
  return true;
}

/** It is on the account, or was never made. By its signature: another page may have left a new one since. */
export function drop(key: string, signature: string): void {
  if (look(key).kept?.signature !== signature) return;
  try {
    window.localStorage.removeItem(key);
  } catch {
    // Storage is off: there is nothing in it to remove.
  }
  note(key, { unstored: null });
}

/** The window starts afresh. What is kept, or on its way, stays. */
export function clear(key: string): void {
  if (!look(key).busy) note(key, { said: null, paid: null });
}

/** Has anybody here left one for this, whichever wallet? */
export function anyKept(what: string): boolean {
  try {
    const { localStorage } = window;
    return Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)).some((key) => key?.startsWith(keyOf(what, "")));
  } catch {
    return false;
  }
}

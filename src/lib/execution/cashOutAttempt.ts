// One cash-out, from the slide to its end, as the browser that made it goes through it:
//
//   build     the server makes the transfer, and holds nothing yet
//   sign      the person's own wallet
//   keep      the signed bytes, on this device
//   hand in   the server holds the dollars, writes the bytes down, and sends them
//   follow    until it has arrived, or never will
//
// ── A LOST ANSWER CHANGES NOTHING ──
// Every request can be made again, word for word: the first goes by the attempt's own key,
// and the same signed bytes are the same transaction however often they are handed in. So
// each is made until it is answered. The attempt stays on the device from before the first
// one until its end is known, and sliding the same thing again takes it up. It never makes
// a second one.
//
// ── IT WENT, OR IT DID NOT ──
// "Not sent" is said only where nothing was handed in, or where the server says so, and the
// server has asked the chain. What is still on its way after a minute and a half is on its
// way: it is followed on behind, and news that differs from what was said is told.
//
// Pure: no React, no wallet and no network of its own (Hands), so withdrawals.check.ts runs
// it against the real routes.

import type { Hex } from "viem";
import type { CashOutAnswer } from "@/lib/execution/ownCashOuts";
import type { PrivyLinkedWallet } from "@/lib/privy/PrivyAppProvider";
import { findEmbeddedWallet } from "@/lib/privy/selectWallet";
import type { SigmaChain } from "@/lib/wallets/chains";

export interface CashOutWish {
  chain: SigmaChain;
  destination: string;
  /** Micro-USD, as an integer string. Never a float. */
  amountMicroUsd: string;
}

export type CashOutResult =
  /** It has arrived, or it is on its way and followed on. */
  | { ok: true; txId: string; withdrawalId: string }
  /** `balanceReleased: false`: nothing arrived, and the server holds the amount until it
   *  has seen that the network never took it. `at`, with SENT_ALREADY: when that one was made,
   *  by the server's clock. */
  | { ok: false; error: string; detail?: string; balanceReleased?: boolean; at?: string };

/** The transfer as the server built it, for a wallet on an EVM network. */
export interface EvmCall {
  to: Hex;
  data: Hex;
  value: string;
  chainId: number;
}

/** What any of the three routes may answer. */
export type CashOutSaid = Partial<CashOutAnswer> & {
  error?: string;
  detail?: unknown;
  payload?: string;
  kind?: "solana-tx" | "evm-tx";
  /** Turned away for a reason that a new signature puts right. */
  again?: boolean;
  /** SENT_ALREADY: the same has just arrived, slid somewhere else, and when the last of
   *  them was. */
  earlier?: { ids: string[]; at: string };
};

/** What it needs of the browser around it. */
export interface Hands {
  /** One POST and its answer. Null: one that can't be read. Throws where none came. */
  post(path: string, body?: object): Promise<CashOutSaid | null>;
  offline(): boolean;
  /** Which wallets this page has on that network by now (walletsOn). */
  wallets(chain: SigmaChain): string | undefined;
  /** Both as hex. */
  signSolana(built: string): Promise<string>;
  /** Signs it once, and holds the wallet's turn until `hand` has ended. */
  signEvm(call: EvmCall, hand: (raw: Hex) => Promise<CashOutSaid>): Promise<CashOutSaid>;
  /** Only where Sigma pays the network: then it is signed and sent in one, somewhere else,
   *  and all that comes back is its id. */
  sendEvm?(call: EvmCall): Promise<Hex>;
  /** Whoever slid it still has its screen open, and reads there how it ends. */
  here(): boolean;
  /** News for somebody who does not. */
  say(words: string): void;
  /** The balance has moved. */
  moved(): void;
  sleep(ms: number): Promise<void>;
}

/** In one word, which changes when somebody else is signed in. Privy's list doesn't say
 *  which of somebody's Solana wallets it made, so there it is all of them. */
export function walletsOn(chain: SigmaChain, linked: readonly PrivyLinkedWallet[]): string | undefined {
  if (chain !== "solana") return findEmbeddedWallet(linked, "ethereum")?.address;
  return linked.filter((w) => w.chainType === "solana").map((w) => w.address).sort().join() || undefined;
}

/** What is handed in, word for word. */
type HandIn = { signedTx: string } | { signedEvmTx: string } | { evmTxHash: string };

interface Attempt extends CashOutWish {
  /** The server knows it by this from the first request on. */
  key: string;
  /** When it was last slid. */
  at: number;
  /** From when on the same, arriving from another device, is this one. */
  since: number;
  /** The wallets that were there when it was slid, where they were loaded. */
  from?: string;
  withdrawalId?: string;
  /** Given to somebody else to sign and send (sendEvm). It may be out, whatever came back. */
  given?: true;
  handIn?: HandIn;
  /** What they have been told of it while it was still open. */
  told?: "sent" | "not sent";
}

/* ─────────────────────────── kept on the device ────────────────────────── */

/** Not "sigma:": everything under that is wiped when somebody signs out (lib/clearUserLocalState). */
const PREFIX = "sigma-cashout:";
/** Where the browser stores nothing: for as long as the page lives. */
const unstored = new Map<string, string>();

/** Random, and without `randomUUID`, which a page that is not on https doesn't have. */
const newKey = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, "0")).join("");

const slotOf = (owner: string, w: CashOutWish) => `${PREFIX}${owner}:${w.chain}:${w.destination}:${w.amountMicroUsd}`;

function read(slot: string): Attempt | null {
  let raw = unstored.get(slot) ?? null;
  try {
    raw ??= window.localStorage.getItem(slot);
    const kept = JSON.parse(raw ?? "null") as Attempt | null;
    return typeof kept?.key === "string" ? kept : null;
  } catch {
    // Storage is off, or what it holds is not ours.
    return null;
  }
}

function keep(slot: string, a: Attempt): Attempt {
  const raw = JSON.stringify(a);
  try {
    window.localStorage.setItem(slot, raw);
    unstored.delete(slot);
  } catch {
    unstored.set(slot, raw);
  }
  return a;
}

/** Its end is known. By its key: another page may have begun a new one since. */
function drop(slot: string, a: Attempt): void {
  if (read(slot)?.key !== a.key) return;
  unstored.delete(slot);
  try {
    window.localStorage.removeItem(slot);
  } catch {
    // Storage is off: there is nothing in it to remove.
  }
}

function keptOf(owner: string): string[] {
  const theirs = (key: string | null): key is string => key?.startsWith(`${PREFIX}${owner}:`) === true;
  const slots = [...unstored.keys()].filter(theirs);
  try {
    const { localStorage } = window;
    slots.push(...Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)).filter(theirs));
  } catch {
    // Storage is off: the page's own memory is all there is.
  }
  return slots;
}

/** What they have read on this page of the same wish, by where it is kept: the ids. Of any
 *  other that has just arrived the server tells them first. */
const known = new Map<string, string[]>();
const nowKnown = (slot: string, ids: readonly (string | undefined)[]) =>
  known.set(slot, [...(known.get(slot) ?? []), ...ids.filter((id): id is string => !!id)].slice(-50));

/* ───────────────────────────── asking ──────────────────────────────────── */

/** How long a request is made again while nobody answers. While it is being built nothing
 *  can be out, so that is given up soon. */
const BUILD_MS = 40_000;
const HAND_IN_MS = 3 * 60_000;
/** So long after the slide nothing is signed for it any more. Otherwise a phone that was
 *  locked over it would send it hours later, as it is opened. */
const SIGN_MS = 2 * 60_000;
/** How long the one who slid it waits for its end. */
const WAIT_MS = 90_000;
/** Before the same bytes are handed in again, while it is on its way. */
const AGAIN_MS = 10_000;
/** The looks after that. On Solana a minute shows what became of it. Elsewhere the server
 *  takes no silence for an answer in its first 15 minutes, and then it may want to see it
 *  twice. */
const LATER_MS = [4, 10, 20, 30, 30, 60, 120, 240, 335, 300, 300].map((s) => s * 1_000);
/** After that no page is still at one that it hasn't handed in: SIGN_MS, and the 90 s for
 *  which the server takes what it built. */
const LEFT_MS = 5 * 60_000;

class NoAnswer extends Error {}

/** True until the time is up, by the clock of somebody who is looking: a phone that was
 *  locked in between has not used it up. */
function patience(ms: number): () => boolean {
  let left = ms;
  let last = Date.now();
  return () => {
    const now = Date.now();
    left -= Math.min(Math.max(now - last, 0), 30_000);
    last = now;
    return left > 0;
  };
}

/**
 * One answer, in the form that all of them have by now. Null: none that can be read.
 *
 * A page can be older or newer than the server that answers it. One from before 2027 says
 * no `sent`, only the row's state, or of one that it turned away whether its dollars are
 * back. An id alone is its word for a transaction that it sent while the clock closed the
 * row: that one is out.
 */
async function answer(h: Hands, path: string, body?: object): Promise<CashOutSaid | null> {
  const said = await h.post(path, body).catch(() => null);
  if (!said || said.sent !== undefined) return said;
  const { state, txId, balanceReleased } = said;
  if (!state && !txId && balanceReleased === undefined) return said;
  const sent = state ? (state === "CONFIRMED" ? true : state === "FAILED" || state === "EXPIRED" ? false : null) : !!txId;
  return { ...said, sent, balanceReleased: balanceReleased ?? sent === false };
}

async function ask(h: Hands, path: string, body: () => object, still: () => boolean): Promise<CashOutSaid> {
  for (let turn = 1; ; turn++) {
    const asked = body();
    const said = await answer(h, path, asked);
    const on = still();
    // A gateway has errors of its own, in another form, and then nobody has answered. A
    // server that found no node to ask may find one in a moment. And where it can't read who
    // is asking, it says what it says to nobody.
    const answered = typeof said?.error === "string" || said?.payload || said?.state;
    const passes = said?.error === "CUSTODY_UNREADABLE" || said?.error === "EARLIER_ONE_UNCLEAR" || (said?.error === "UNAUTHENTICATED" && turn < 3);
    // A server that doesn't know what these bytes are is an older one, and none of them
    // has been read.
    const unread = said?.error === "INVALID_BODY" && "signedEvmTx" in asked;
    if (said && answered && !unread && !(on && passes)) return said;
    if (!on || (unread && turn === 3)) throw new NoAnswer(h.offline() ? "OFFLINE" : "NO_ANSWER");
    await h.sleep(Math.min(1_000 * turn, 4_000));
  }
}

/** With how long ago it was wished for, as of this try: the server has a clock of its own. The
 *  same may arrive from another device after the server has looked for it, and before this one
 *  is handed in. */
const aged = (a: Attempt, body: object) => ({ ...body, sinceMs: Math.max(0, Date.now() - a.since) });

/** Nothing is left to find out about it. */
const over = (said: CashOutSaid) => said.sent === true || said.balanceReleased === true;

/** What became of it. `again`: the same bytes with the question, for whoever lost them. */
async function look(a: Attempt, h: Hands, again: boolean): Promise<CashOutSaid | null> {
  const path = `/api/withdrawals/${a.withdrawalId}`;
  const said = await (again && a.handIn ? answer(h, `${path}/submit`, aged(a, a.handIn)) : answer(h, path));
  return said?.sent === undefined ? null : said;
}

/** Until it is over, or they have waited long enough, or it is clear that it won't arrive. */
async function follow(a: Attempt, h: Hands, said: CashOutSaid): Promise<CashOutSaid> {
  const still = patience(WAIT_MS);
  let last = said;
  let since = 0;
  for (let wait = 1_500; !over(last) && !last.overtaken && still(); wait = Math.min(wait * 1.5, 4_000)) {
    await h.sleep(wait);
    since += wait;
    last = (await look(a, h, since >= AGAIN_MS)) ?? last;
    if (since >= AGAIN_MS) since = 0;
  }
  return last;
}

/* ───────────────────────────── the slide ───────────────────────────────── */

type Tell = (phase: "building" | "signing" | "submitting") => void;

/** Slides that are on, by what they send: the same again, meanwhile, is the same one. */
const sliding = new Map<string, Promise<CashOutResult>>();

export function cashOut(owner: string, wish: CashOutWish, h: Hands, tell: Tell = () => {}): Promise<CashOutResult> {
  const slot = slotOf(owner, wish);
  const on = sliding.get(slot);
  if (on) return on;
  const mine = slide(slot, wish, h, tell).finally(() => {
    sliding.delete(slot);
    h.moved();
  });
  sliding.set(slot, mine);
  return mine;
}

async function slide(slot: string, { chain, destination, amountMicroUsd }: CashOutWish, h: Hands, tell: Tell): Promise<CashOutResult> {
  const at = Date.now();
  const from = h.wallets(chain);
  let since = at;
  for (let round = 1; ; round++) {
    const a = keep(slot, { ...(read(slot) ?? { chain, destination, amountMicroUsd, key: newKey() }), at, since, from });
    const end = await toItsEnd(slot, a, h, tell);
    if (end !== "afresh") return end;
    // That one is over, and not by this slide. So this one makes its own.
    drop(slot, a);
    if (round === 3) return no("NOT_SENT");
    // They knew of that one, so what has arrived by now is not what they slid here.
    if (a.told === "sent") {
      since = Date.now();
      nowKnown(slot, [a.withdrawalId]);
    }
    await h.sleep(500 * round);
  }
}

const no = (error: string, more: Pick<CashOutSaid, "detail" | "balanceReleased"> & { at?: string } = {}): CashOutResult => ({
  ok: false,
  error,
  ...(more.at !== undefined ? { at: more.at } : {}),
  ...(typeof more.detail === "string" ? { detail: more.detail } : {}),
  ...(more.balanceReleased !== undefined ? { balanceReleased: more.balanceReleased } : {}),
});

/** The server's words for one that is over by the time it is asked for. */
const STALE = new Set(["WITHDRAWAL_STALE_RETRY", "QUOTE_EXPIRED", "WRONG_STATE"]);

/** "afresh": nothing of this one is out and nothing will be, and another signature, or this
 *  slide's own, can still go. Or it is an earlier one that they know has arrived. */
async function toItsEnd(slot: string, kept: Attempt, h: Hands, tell: Tell): Promise<CashOutResult | "afresh"> {
  let a = kept;
  let said: CashOutSaid;
  /** It is over, and they hear it here or nowhere. */
  const end = (res: CashOutResult, words = newsOf(a, res.ok), ids = res.ok ? [a.withdrawalId] : []): CashOutResult => {
    drop(slot, a);
    if (h.here()) nowKnown(slot, ids);
    else h.say(words);
    return res;
  };
  /** They were told that it is on its way, so what they slid now was to be a second one. */
  const second = kept.told === "sent";
  /** It is not over, and what they hear now may not stay true. What they hear of a second one
   *  says nothing of the first, so that one stays what they were told. */
  const open = (res: CashOutResult, again: boolean): CashOutResult => {
    if (h.here()) {
      keep(slot, { ...a, told: res.ok || second ? "sent" : "not sent" });
      if (res.ok || second) nowKnown(slot, [a.withdrawalId]);
    }
    void later(slot, a, h, again);
    return res;
  };
  /** It came to nothing, and this slide makes its own. */
  const instead = (): "afresh" => {
    if (second) h.say(newsOf(a, false));
    return "afresh";
  };
  try {
    said = await handedIn(h, a, tell, known.get(slot) ?? [], (news) => (a = keep(slot, { ...a, ...news })));
  } catch (e) {
    const why = e instanceof Error ? e.message : String(e);
    const unanswered = e instanceof NoAnswer;
    // It was not signed, so nobody has anything of it.
    if (!a.handIn && !unanswered) return end(no(notSigned(why, a), { detail: why }));
    // Slid again, it goes on from here. Once it is signed it may be in the server's hands,
    // and is handed in again by itself too.
    if (a.handIn) void later(slot, a, h, true);
    else a = keep(slot, { ...a, told: "not sent" });
    return no(unanswered ? why : "NO_ANSWER");
  }

  if (said.sent === undefined) {
    // The session ended in between, or another tab has changed the account (NOT_FOUND). An
    // earlier try may have got through, which they hear once they are back.
    if (a.handIn && (said.error === "UNAUTHENTICATED" || said.error === "NOT_FOUND")) return no("UNAUTHENTICATED");
    // The same is there already, from a slide that this page knows nothing of. This one may
    // be a second try of it, or a second payment, and only they can say. So they are told,
    // and if they slide again it goes.
    if (said.error === "SENT_ALREADY" && said.earlier) {
      const { at, ids } = said.earlier;
      const words = sentAlready(a, at);
      return end(no(said.error, { detail: words, at }), words, ids);
    }
    // Refused ahead of everything, for what the request or the bytes are: then an earlier
    // try whose answer got lost came to the same.
    return end(no(said.error ?? "NOT_SENT", said));
  }
  // The network turned it away, and may take it yet: that shows within a minute.
  if (said.sent === false && !said.balanceReleased) return open(no(said.error ?? "NOT_SENT", said), false);
  if (said.sent === false && (said.again || STALE.has(said.error ?? ""))) return instead();

  const last = await follow(a, h, said);
  if (last.sent === false) return kept.handIn || kept.given || second ? instead() : end(no(last.error ?? "NOT_SENT", last));
  const gone = { ok: true as const, txId: last.txId ?? said.txId ?? "", withdrawalId: a.withdrawalId ?? "" };
  if (last.sent) return second ? "afresh" : end(gone);
  // Another one had its turn, or somebody else was to send it, and not a word came back.
  if (last.state !== "SUBMITTED" || last.overtaken) return open(no("NOT_SENT", { balanceReleased: false }), false);
  // Sent, and not there yet.
  if (!second) return open(gone, true);
  // A second one goes only once the first is there. So they hear that none went, and not
  // "sent" twice for the same.
  const words = stillOnItsWay(a);
  if (!h.here()) h.say(words);
  return open(no("STILL_ON_ITS_WAY", { detail: words }), true);
}

/** As far as the server's hands. `note` keeps what is known by then on the device. */
async function handedIn(h: Hands, a: Attempt, tell: Tell, known: string[], note: (news: Partial<Attempt>) => Attempt): Promise<CashOutSaid> {
  const handIn = async (what: HandIn): Promise<CashOutSaid> => {
    // On the device before it is in anybody else's hands.
    const { withdrawalId } = note({ handIn: what });
    tell("submitting");
    const said = await ask(h, `/api/withdrawals/${withdrawalId}/submit`, () => aged(a, what), patience(HAND_IN_MS));
    // The same was on its way already, from another device: that one is this one now.
    if (said.withdrawalId && said.withdrawalId !== withdrawalId) note({ withdrawalId: said.withdrawalId, handIn: undefined });
    return said;
  };
  if (a.handIn) return handIn(a.handIn);
  // The page was left while somebody else was sending it. Never a second time.
  if (a.given) return (await look(a, h, false)) ?? { state: "SIGNING", sent: null };
  // Another device's was taken for it, and that is the one they were told of.
  if (a.told === "sent" && a.withdrawalId) return (await look(a, h, false)) ?? { state: "SUBMITTED", sent: null };

  tell("building");
  const { chain, destination, amountMicroUsd, key } = a;
  const signFirst = chain === "solana" || !h.sendEvm;
  const until = Date.now() + BUILD_MS;
  const wish = { chain, destination, amountMicroUsd, idempotencyKey: key, signFirst, known };
  const built = await ask(h, "/api/withdrawals", () => wish, () => Date.now() < until);
  if (built.withdrawalId) note({ withdrawalId: built.withdrawalId });
  if (!built.payload) return built;
  // Another tab may have changed the account meanwhile, and that one's wallet is not to pay.
  if (Date.now() - a.at > SIGN_MS || (a.from && h.wallets(chain) !== a.from)) return { error: "NOT_SENT" };

  tell("signing");
  if (built.kind === "solana-tx") return handIn({ signedTx: await h.signSolana(built.payload) });
  const call = JSON.parse(built.payload) as EvmCall;
  if (!h.sendEvm) return h.signEvm(call, (raw) => handIn({ signedEvmTx: raw }));
  // The dollars have been held since it was built, whatever becomes of this.
  note({ given: true });
  const evmTxHash = await h.sendEvm(call).catch(() => null);
  return evmTxHash ? handIn({ evmTxHash }) : { withdrawalId: built.withdrawalId, state: "SIGNING", sent: null };
}

function notSigned(why: string, { chain }: CashOutWish): string {
  if (/PRIVY_SDK_NOT_MOUNTED|SOLANA_WALLET_NOT_FOUND|NO_EVM_WALLET/.test(why)) return chain === "solana" ? "NO_SOLANA_WALLET" : "NO_EVM_WALLET";
  return /insufficient funds|gas required exceeds allowance/i.test(why) ? "CANT_PAY_NETWORK" : "NOT_SIGNED";
}

/* ─────────────────────────── and after it ──────────────────────────────── */

/** Who looks after an attempt, by its key. Only the newest does. */
const looking = new Map<string, object>();

/** Sees one to its end that nobody waits for, and tells what they don't know yet. `again`:
 *  the bytes go out again with each look, which is not for what was called not sent. */
async function later(slot: string, a: Attempt, h: Hands, again: boolean, waits = LATER_MS): Promise<void> {
  const me = {};
  looking.set(a.key, me);
  /** Null: a slide is seeing to it, or a newer one of these. Another key, or none: another
   *  page has. */
  const left = () => (sliding.has(slot) || looking.get(a.key) !== me ? null : read(slot));
  for (const wait of waits) {
    await h.sleep(wait);
    const then = left();
    if (then?.key !== a.key) break;
    if (!then.withdrawalId) {
      // Never built as far as this device knows, and so never signed.
      if (Date.now() - then.at <= LEFT_MS) continue;
      close(slot, then, h, false);
      break;
    }
    const end = await look(then, h, again);
    const now = left();
    if (now?.key !== a.key) break;
    if (!end || !over(end)) continue;
    close(slot, now, h, end.sent === true);
    break;
  }
  if (looking.get(a.key) === me) looking.delete(a.key);
}

function close(slot: string, a: Attempt, h: Hands, sent: boolean): void {
  drop(slot, a);
  h.moved();
  if (a.told !== (sent ? "sent" : "not sent")) h.say(newsOf(a, sent));
}

/** The ones an earlier page left behind, as a page opens that cash can leave from. Where
 *  there are none, nothing is asked. */
export function takeUpCashOuts(owner: string, h: Hands): void {
  for (const slot of keptOf(owner)) {
    const a = read(slot);
    if (a && !sliding.has(slot)) void later(slot, a, h, a.told !== "not sent", [0, ...LATER_MS]);
  }
}

const whatAndWhere = ({ amountMicroUsd, destination }: CashOutWish) =>
  `$${(Number(amountMicroUsd) / 1e6).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} to ${destination.slice(0, 4)}…${destination.slice(-4)}`;

export const newsOf = (wish: CashOutWish, sent: boolean): string =>
  sent ? `You sent ${whatAndWhere(wish)}.` : `Your ${whatAndWhere(wish)} didn't go through. It's in your balance.`;

/** They slid the same once more while it was still out. */
export const stillOnItsWay = (wish: CashOutWish): string => `Your ${whatAndWhere(wish)} is still on its way. Nothing more was sent.`;

/** `at` is the server's. It is told by the clock that they look at. */
export function sentAlready(wish: CashOutWish, at: string): string {
  const then = new Date(at);
  // Some browsers put a narrow space before the PM, which not every typeface has.
  const time = then.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }).replace(/\s/g, " ");
  const day = then.toDateString() === new Date().toDateString() ? "" : `on ${then.toLocaleDateString("en-US", { month: "short", day: "numeric" })} `;
  return `You sent ${whatAndWhere(wish)} ${day}at ${time}. Slide again to send it once more.`;
}

// Used by checks only, never by the app.
//
// Jupiter's trigger desk, made up: what its documentation says each call does, on the
// pretend Solana of the stage. Deposits, fills and withdrawals are transactions there, so
// what a wallet has afterwards can be counted. Nothing here is taken from the engine it is
// used to check (trigger.ts), and nobody has called the real one yet (2027-01-01): where
// the documentation is silent there is a switch for either way.
//
// Loading it puts it in front of `fetch`. Everybody else is passed on to the stage.

import { createPublicKey, randomBytes, randomUUID, verify } from "node:crypto";
import {
  ComputeBudgetProgram,
  Keypair,
  PublicKey,
  TransactionInstruction,
  TransactionMessage,
  VersionedTransaction,
} from "@solana/web3.js";
import { createAssociatedTokenAccountIdempotentInstruction, createTransferCheckedInstruction } from "@solana/spl-token";
import bs58 from "bs58";
import { askNode, walletAccount, type Account } from "./imitation";
import { accountOf, chain, COIN, held, PRICE, STOCK, tables, USDC } from "./stage";

/** The key it takes. */
export const KEY = "made-up-key-of-the-app-0123456789";
/** Pays the network for what it sends itself, and is never asked who it is. */
const DESK = Keypair.generate();
/** Whom an order is filled by. */
const MAKER = Keypair.generate();
export const PAYS = DESK.publicKey;
const MEMO = new PublicKey("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr");

/* ───────────── how it behaves ───────────── */

/** A transaction before it is put together. */
export type Parts = { payer: PublicKey; steps: TransactionInstruction[] };
type Writes = "sign-in" | "deposit" | "withdrawal";
// What it says is as loose here as it comes over the wire.
export type Body = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const usual = () => ({
  /** Who pays the network for a deposit and a withdrawal, and for the accounts they open. */
  payer: "wallet" as "wallet" | "desk",
  accounts: null as "wallet" | "desk" | null,
  /** Without a version, as it was done before. */
  old: false,
  /** Written with a lookup table. */
  short: false,
  /** What a transaction is turned into before it is put together, and an answer before it
   *  goes out. */
  tamper: (() => {}) as (what: Writes, parts: Parts) => void,
  retouch: (() => {}) as (path: string, answer: Body) => void,
  /** Said instead, once each: to the next call whose path fits. `after`: so long it took. */
  says: [] as Array<{ to: RegExp; status: number; body?: unknown; after?: number }>,
  /** Never answers these. */
  hangs: null as RegExp | null,
  /**
   * What becomes of a deposit, or a withdrawal, that is handed in signed:
   *   "yes"      on chain, booked, and said so;
   *   "lost"     the call never reached it;
   *   "unheard"  on chain and booked, and the answer is lost;
   *   "late"     the same, and the answer takes longer than anybody waits;
   *   "orphan"   on chain and not booked, and the answer is a 500;
   *   "no"       on chain and not booked, and the answer is a 400;
   *   "unsent"   booked, and never sent;
   *   "fails"    sent without a look, and it fails on chain.
   */
  lands: "yes" as "yes" | "lost" | "unheard" | "late" | "orphan" | "no" | "unsent" | "fails",
  /** A withdrawal that fails on chain stands in its book as paid back. */
  believes: false,
  /** Of two coins each is paid back by its own withdrawal. */
  apart: false,
  /** What is left of one that ran out can be fetched, like one that was stopped. */
  fetches: true,
  /** The same signed deposit again: its order once more, or a no. */
  again: "same" as "same" | "no",
  /** A new order shows in the list after so many looks at it. */
  hides: 0,
  /** Coins it does not take, and its words for that. */
  refuses: {} as Record<string, string>,
});
export const trigger = usual();

/** Every call it got, oldest first. */
export type Heard = { method: string; path: string; key: string | null; bearer: string | null; body: Body; how: RequestInit };
export const heard: Heard[] = [];
/** Everybody else that was asked something over `fetch`. */
export const others: string[] = [];
/** What it has given out that nobody may ever write down. */
export const secrets: string[] = [KEY];

/* ───────────── what it knows ───────────── */

type Event = { type: string; timestamp: string; txSignature: string; state: string; mint?: string; amount?: string; outputMint?: string; outputAmount?: string };
export type Kept = {
  id: string;
  wallet: string;
  orderType: string;
  orderState: string;
  input: PublicKey;
  output: PublicKey;
  raw: bigint;
  used: bigint;
  brought: bigint;
  expiresAt: number;
  /** What was asked for, as it was asked. */
  asked: Body;
  created: number;
  events: Event[];
  /** What lies in the vault for it. */
  there: Map<string, bigint>;
  hidden: number;
  request: string;
};
type Written = { message: Buffer; wallet: string; till: number };

const challenges = new Map<string, { message: Buffer; text: string; till: number }>();
const sessions = new Map<string, { wallet: string; till: number }>();
const refreshes = new Map<string, string>();
const vaults = new Map<string, Keypair>();
const deposits = new Map<string, Written & { input: PublicKey; output: PublicKey; raw: bigint; type: string }>();
const withdrawals = new Map<string, Written & { id: string; brings: string[] }>();
export const book: Kept[] = [];

const mintsOfIts = [USDC, COIN, STOCK];
/** Everything as it was. Its own people are put into the world as it stands. */
export function freshTrigger(): void {
  Object.assign(trigger, usual());
  for (const m of [challenges, sessions, refreshes, vaults, deposits, withdrawals]) m.clear();
  heard.length = others.length = book.length = 0;
  const its: Array<[PublicKey, Account]> = [
    [DESK.publicKey, walletAccount(5_000_000_000n)],
    [MAKER.publicKey, walletAccount(5_000_000_000n)],
    ...mintsOfIts.map((m): [PublicKey, Account] => [accountOf(m, MAKER.publicKey), held(m, 10n ** 15n, { owner: MAKER.publicKey })]),
  ];
  chain.world = new Map([...chain.world, ...its.map(([k, a]): [string, Account] => [k.toBase58(), a])]);
}

/** The vault of a wallet, made where there is none. */
export function vaultFor(wallet: string | PublicKey): Keypair {
  const of = String(wallet);
  const there = vaults.get(of) ?? Keypair.generate();
  vaults.set(of, there);
  return there;
}

/* ───────────── transactions ───────────── */

const mintOf = (m: PublicKey) => chain.world.get(m.toBase58())!;
/** So much of a coin from one wallet's account into another's. */
export const pay = (mint: PublicKey, from: PublicKey, to: PublicKey, raw: bigint): TransactionInstruction =>
  createTransferCheckedInstruction(accountOf(mint, from), mint, accountOf(mint, to), from, raw, mintOf(mint).data[44], [], mintOf(mint).owner);
export const openFor = (mint: PublicKey, owner: PublicKey, payer: PublicKey): TransactionInstruction =>
  createAssociatedTokenAccountIdempotentInstruction(payer, accountOf(mint, owner), owner, mint, mintOf(mint).owner);
export const words = (text: string, by: PublicKey): TransactionInstruction =>
  new TransactionInstruction({ programId: MEMO, keys: [{ pubkey: by, isSigner: true, isWritable: false }], data: Buffer.from(text) });

/** The newest block, as its own node gives it out. */
function newest(): string {
  chain.given?.add(chain.blockhash);
  return chain.blockhash;
}
/** Put together, and signed by nobody. */
function write(what: Writes, parts: Parts): VersionedTransaction {
  trigger.tamper(what, parts);
  const message = new TransactionMessage({ payerKey: parts.payer, recentBlockhash: newest(), instructions: parts.steps });
  return new VersionedTransaction(trigger.old ? message.compileToLegacyMessage() : message.compileToV0Message(trigger.short ? tables() : []));
}
const base64 = (tx: VersionedTransaction) => Buffer.from(tx.serialize()).toString("base64");
const bytesOf = (tx: VersionedTransaction) => Buffer.from(tx.message.serialize());

const send = (tx: VersionedTransaction, skipPreflight = false) => askNode(chain, "sendTransaction", [base64(tx), { skipPreflight }]) as string;
/** One that it sends on its own account. */
function itself(steps: TransactionInstruction[], ...signers: Keypair[]): string {
  const message = new TransactionMessage({ payerKey: DESK.publicKey, recentBlockhash: newest(), instructions: steps }).compileToV0Message();
  const tx = new VersionedTransaction(message);
  tx.sign([DESK, ...signers]);
  return send(tx);
}

const signedBy = (tx: VersionedTransaction, wallet: string): boolean => {
  const key = new PublicKey(wallet);
  const at = tx.message.staticAccountKeys.findIndex((k) => k.equals(key));
  const x = createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: key.toBuffer().toString("base64url") }, format: "jwk" });
  return at >= 0 && at < tx.signatures.length && verify(null, bytesOf(tx), x, tx.signatures[at]);
};

/* ───────────── its calls ───────────── */

export type Said = { status: number; body: unknown };
const ok = (body: Body): Said => ({ status: 200, body });
const no = (status: number, error: string): Said => ({ status, body: { error } });

const MINUTE = 60_000;
function session(wallet: string): Body {
  const [accessToken, refreshToken] = [1, 2].map(() => `eyJhbGciOiJIUzI1NiJ9.${randomBytes(24).toString("base64url")}.${randomBytes(24).toString("base64url")}`);
  secrets.push(accessToken, refreshToken);
  const till = Date.now() + 15 * MINUTE;
  sessions.set(accessToken, { wallet, till });
  refreshes.set(refreshToken, wallet);
  return { authMode: "access_refresh", accessToken, refreshToken, expiresAt: new Date(till).toISOString(), tokenType: "Bearer" };
}

function signingIn(path: string, q: Body): Said {
  if (path === "/auth/challenge") {
    const wallet = new PublicKey(q.walletPubkey);
    const text = `jup.ag wants you to sign in with your Solana account:\n${wallet}\n\nNonce: ${randomUUID()}`;
    if (q.type !== "transaction") return ok({ type: "message", challenge: text });
    const tx = write("sign-in", { payer: wallet, steps: [words(text, wallet)] });
    challenges.set(q.walletPubkey, { message: bytesOf(tx), text, till: Date.now() + 5 * MINUTE });
    return ok({ type: "transaction", transaction: base64(tx) });
  }
  if (path === "/auth/verify") {
    const asked = challenges.get(q.walletPubkey);
    if (!asked || asked.till < Date.now() || q.type !== "transaction" || q.authMode !== "access_refresh") return no(400, "Challenge expired or not found");
    const tx = VersionedTransaction.deserialize(Buffer.from(q.signedTransaction, "base64"));
    if (!bytesOf(tx).equals(asked.message) || !signedBy(tx, q.walletPubkey)) return no(401, "Invalid signature");
    challenges.delete(q.walletPubkey);
    return ok(session(q.walletPubkey));
  }
  const wallet = refreshes.get(q.refreshToken);
  if (!wallet) return no(401, "Invalid refresh token");
  refreshes.delete(q.refreshToken); // it changes every time
  return ok(session(wallet));
}

/** What so much of a coin is worth, in dollars. */
const worth = (mint: PublicKey, raw: bigint): number => {
  const [usd, per] = PRICE[mint.toBase58()];
  return Number(raw * usd) / Number(per) / 1e6;
};
/** And how much of another coin that is. */
const into = (from: PublicKey, to: PublicKey, raw: bigint): bigint => {
  const [[inUsd, inRaw], [outUsd, outRaw]] = [PRICE[from.toBase58()], PRICE[to.toBase58()]];
  return (raw * inUsd * outRaw) / (inRaw * outUsd);
};

function craft(wallet: string, q: Body): Said {
  if (q.userAddress !== wallet) return no(403, "Not your wallet");
  if (q.orderType !== "price" || !["single", "oco", "otoco"].includes(q.orderSubType)) return no(400, "Invalid order type");
  if (typeof q.amount !== "string" || !/^[1-9][0-9]*$/.test(q.amount)) return no(400, "Invalid amount");
  for (const m of [q.inputMint, q.outputMint]) if (trigger.refuses[m]) return no(400, trigger.refuses[m]);
  const [input, output, me, vault] = [new PublicKey(q.inputMint), new PublicKey(q.outputMint), new PublicKey(wallet), vaultFor(wallet).publicKey];
  const raw = BigInt(q.amount);
  const [payer, opener] = [trigger.payer, trigger.accounts ?? trigger.payer].map((who) => (who === "desk" ? DESK.publicKey : me));
  const tx = write("deposit", {
    payer,
    steps: [
      ComputeBudgetProgram.setComputeUnitLimit({ units: 120_000 }),
      ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 20_000 }),
      openFor(input, vault, opener),
      openFor(output, vault, opener),
      pay(input, me, vault, raw),
    ],
  });
  const requestId = randomUUID();
  // Its node is a few blocks behind ours.
  deposits.set(requestId, { message: bytesOf(tx), wallet, till: chain.height + 150, input, output, raw, type: q.orderSubType });
  return ok({
    transaction: base64(tx),
    requestId,
    receiverAddress: vault.toBase58(),
    mint: q.inputMint,
    amount: q.amount,
    tokenDecimals: mintOf(input).data[44],
    inputTokenAccount: accountOf(input, vault).toBase58(),
    outputTokenAccount: accountOf(output, vault).toBase58(),
  });
}

const isPrice = (v: unknown) => typeof v === "number" && v > 0;
const isBps = (v: unknown) => v === undefined || (Number.isInteger(v) && Number(v) >= 0 && Number(v) <= 10_000);

/** What is wrong with an order, in its words. */
function faultOf(q: Body, d: Written & { input: PublicKey; output: PublicKey; raw: bigint; type: string } | undefined, wallet: string): string | null {
  if (!d || d.wallet !== wallet) return "Deposit request not found";
  if (q.userPubkey !== wallet || q.orderType !== d.type) return "Invalid order";
  if (q.inputMint !== d.input.toBase58() || q.outputMint !== d.output.toBase58() || q.inputAmount !== d.raw.toString()) return "Order does not match the deposit";
  const coin = d.input.equals(USDC) ? d.output : d.input;
  if (q.triggerMint !== coin.toBase58()) return "Invalid trigger mint";
  if (typeof q.expiresAt !== "number" || q.expiresAt <= Date.now()) return "expiresAt must be in the future";
  const first = ["above", "below"].includes(q.triggerCondition) && isPrice(q.triggerPriceUsd) && isBps(q.slippageBps);
  const pair = isPrice(q.tpPriceUsd) && isPrice(q.slPriceUsd) && q.tpPriceUsd > q.slPriceUsd && isBps(q.tpSlippageBps) && isBps(q.slSlippageBps);
  if ((q.orderType !== "oco" && !first) || (q.orderType !== "single" && !pair)) return "Invalid trigger";
  if (q.orderType === "single" && (q.tpPriceUsd !== undefined || q.slPriceUsd !== undefined)) return "Invalid trigger";
  if (q.orderType === "oco" && (q.triggerCondition !== undefined || q.triggerPriceUsd !== undefined)) return "Invalid trigger";
  return worth(d.input, d.raw) < 10 ? "Order must be at least 10 USD" : null;
}

const noted = (o: Kept, type: string, txSignature: string, state = "success", more: Partial<Event> = {}) =>
  void o.events.push({ type, timestamp: new Date().toISOString(), txSignature, state, ...more });

/** Signed by the wallet, and now by whoever else has to. */
function complete(signed: string, w: Written, more: Keypair[]): VersionedTransaction | string {
  const tx = VersionedTransaction.deserialize(Buffer.from(signed, "base64"));
  if (!bytesOf(tx).equals(w.message)) return "Transaction does not match the request";
  if (!signedBy(tx, w.wallet)) return "Invalid signature";
  const its = tx.message.staticAccountKeys.slice(0, tx.message.header.numRequiredSignatures);
  tx.sign(more.filter((k) => its.some((x) => x.equals(k.publicKey))));
  return tx;
}
/** Its id, and whether it is on chain. It can only get there while it is good. */
function put(tx: VersionedTransaction, w: Written): { id: string; landed: boolean } | string {
  const id = bs58.encode(tx.signatures[0]);
  const there = chain.landed?.some((l) => l.signature === id);
  if (trigger.lands === "unsent") return { id, landed: false };
  if (!there && chain.height > w.till) return "Transaction expired: block height exceeded";
  try {
    send(tx, there || trigger.lands === "fails");
  } catch (e) {
    return (e as Error).message;
  }
  return { id, landed: true };
}

const LOST = "lost" as const;
const SLOW = "slow" as const;
type Outcome = Said | typeof LOST | typeof SLOW;
/** What is heard of it, once everything has been done. */
const told = (answer: Said): Outcome => (trigger.lands === "unheard" ? LOST : trigger.lands === "late" ? SLOW : answer);

function place(wallet: string, q: Body): Outcome {
  if (trigger.lands === "lost") return LOST;
  const d = deposits.get(q.depositRequestId);
  const fault = faultOf(q, d, wallet);
  if (fault) return no(400, fault);
  const known = book.find((o) => o.request === q.depositRequestId);
  if (known) return trigger.again === "no" ? no(400, "Deposit already used") : told(ok({ id: known.id, txSignature: known.events[0].txSignature, depositConfirmed: true }));
  const tx = complete(q.depositSignedTx, d!, [DESK, vaultFor(wallet)]);
  if (typeof tx === "string") return no(400, tx);
  const is = put(tx, d!);
  if (typeof is === "string") return no(400, is);
  if (trigger.lands === "orphan") return no(500, "Internal server error");
  if (trigger.lands === "no") return no(400, "Failed to create the order");
  const [orderState, paidIn] = trigger.lands === "fails" ? ["failed", "failed"] : is.landed ? ["open", "success"] : ["pending", "pending"];
  const o: Kept = {
    id: randomUUID(),
    wallet,
    orderType: q.orderType,
    orderState,
    input: d!.input,
    output: d!.output,
    raw: d!.raw,
    used: 0n,
    brought: 0n,
    expiresAt: q.expiresAt,
    asked: q,
    created: Date.now(),
    events: [],
    there: new Map([[d!.input.toBase58(), d!.raw]]),
    hidden: trigger.hides,
    request: q.depositRequestId,
  };
  noted(o, "deposit", is.id, paidIn, { mint: q.inputMint, amount: q.inputAmount });
  book.push(o);
  return told(ok({ id: o.id, txSignature: is.id, depositConfirmed: o.orderState === "open" }));
}

/** An order as its list tells it. */
const listed = (o: Kept): Body => ({
  id: o.id,
  orderType: o.orderType,
  orderState: o.orderState,
  userPubkey: o.wallet,
  inputMint: o.input.toBase58(),
  initialInputAmount: o.raw.toString(),
  remainingInputAmount: (o.raw - o.used).toString(),
  outputMint: o.output.toBase58(),
  triggerMint: o.asked.triggerMint,
  triggerCondition: o.asked.triggerCondition,
  triggerPriceUsd: o.asked.triggerPriceUsd,
  tpPriceUsd: o.asked.tpPriceUsd,
  slPriceUsd: o.asked.slPriceUsd,
  expiresAt: o.expiresAt,
  createdAt: new Date(o.created).toISOString(),
  outputAmount: o.brought.toString(),
  inputUsed: o.used.toString(),
  fillPercent: Number((o.used * 10_000n) / o.raw) / 100,
  events: o.events.map((e) => ({ ...e })),
});

const ACTIVE = ["pending", "open", "executing", "pending_withdraw"];
function list(wallet: string, q: URLSearchParams): Said {
  const [limit, offset] = [Number(q.get("limit") ?? 20), Number(q.get("offset") ?? 0)];
  if (!["active", "past"].includes(q.get("state") ?? "") || !(limit >= 1 && limit <= 100) || q.get("sort") !== "created_at" || q.get("dir") !== "desc") return no(400, "Invalid query");
  const shown = book.filter((o) => o.wallet === wallet && o.hidden <= 0 && ACTIVE.includes(o.orderState) === (q.get("state") === "active"));
  for (const o of book) o.hidden--;
  const all = shown.map((o, i) => ({ o, i })).sort((a, b) => b.o.created - a.o.created || b.i - a.i).map(({ o }) => listed(o));
  return ok({ orders: all.slice(offset, offset + limit), pagination: { total: all.length, limit, offset } });
}

function cancel(wallet: string, id: string): Said {
  const o = book.find((x) => x.id === id && x.wallet === wallet);
  if (!o) return no(404, "Order not found");
  const left = trigger.fetches && o.orderState === "expired" && [...o.there.values()].some((raw) => raw > 0n);
  if (!left && !["open", "pending_withdraw"].includes(o.orderState)) return no(400, "Order is not ready to be cancelled");
  o.orderState = "pending_withdraw";
  const [me, vault] = [new PublicKey(wallet), vaultFor(wallet).publicKey];
  const payer = trigger.payer === "desk" ? DESK.publicKey : me;
  const brings = [...o.there].filter(([, raw]) => raw > 0n).slice(0, trigger.apart ? 1 : undefined);
  const tx = write("withdrawal", {
    payer,
    steps: [
      ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 20_000 }),
      // Whoever pays, the wallet signs: that is what frees it.
      words(`withdraw ${id}`, me),
      ...brings.flatMap(([m, raw]) => [openFor(new PublicKey(m), me, payer), pay(new PublicKey(m), vault, me, raw)]),
    ],
  });
  const requestId = randomUUID();
  withdrawals.set(requestId, { message: bytesOf(tx), wallet, till: chain.height + 150, id, brings: brings.map(([m]) => m) });
  return ok({ id, transaction: base64(tx), requestId });
}

/** What lay there has gone back to the wallet, or so much of it. */
function cleared(o: Kept, orderState: string, signature: string, what = [...o.there.keys()]): void {
  for (const mint of what) {
    const raw = o.there.get(mint) ?? 0n;
    if (raw > 0n) noted(o, "withdrawal", signature, "success", { mint, amount: raw.toString() });
    o.there.delete(mint);
  }
  if ([...o.there.values()].every((raw) => raw === 0n)) o.orderState = orderState;
}

function confirm(wallet: string, id: string, q: Body): Outcome {
  if (trigger.lands === "lost") return LOST;
  const w = withdrawals.get(q.cancelRequestId);
  const o = book.find((x) => x.id === id && x.wallet === wallet);
  if (!o || w?.id !== id) return no(400, "Cancel request not found");
  const tx = complete(q.signedTransaction, w, [DESK, vaultFor(wallet)]);
  if (typeof tx === "string") return no(400, tx);
  const is = put(tx, w);
  if (typeof is === "string") return no(400, is);
  if (trigger.lands === "orphan") return no(500, "Internal server error");
  if (trigger.lands === "no") return no(400, "Failed to confirm");
  const back = trigger.lands === "fails" ? trigger.believes : is.landed;
  if (back && o.orderState === "pending_withdraw") cleared(o, "cancelled", is.id, w.brings);
  return told(ok({ id, txSignature: is.id }));
}

function answer({ method, path, key, bearer, body }: Heard): Outcome {
  if (key !== KEY) return { status: 403, body: { code: 403, message: "Forbidden" } };
  const url = new URL(path, "https://it.test");
  const at = `${method} ${url.pathname}`;
  if (/^POST \/auth\/(challenge|verify|refresh)$/.test(at)) return signingIn(url.pathname, body);

  const s = sessions.get(bearer ?? "");
  if (!s || s.till <= Date.now()) return no(401, "Unauthorized");
  const { wallet } = s;
  const vault = () => ({ userPubkey: wallet, vaultPubkey: vaultFor(wallet).publicKey.toBase58(), privyVaultId: "a-vault" });
  if (at === "GET /vault") return vaults.has(wallet) ? ok(vault()) : no(404, "Vault not found");
  if (at === "GET /vault/register") return vaults.has(wallet) ? { status: 409, body: { error: "Vault already exists", ...vault() } } : ok(vault());
  if (at === "GET /orders/history") return list(wallet, url.searchParams);
  if (!vaults.has(wallet)) return no(404, "Vault not found");
  if (at === "POST /deposit/craft") return craft(wallet, body);
  if (at === "POST /orders/price") return place(wallet, body);
  const [, what, id] = /^POST \/orders\/price\/(cancel|confirm-cancel)\/([^/]+)$/.exec(at) ?? [];
  if (what === "cancel") return cancel(wallet, decodeURIComponent(id));
  if (what) return confirm(wallet, decodeURIComponent(id), body);
  return no(404, "Not found");
}

/* ───────────── what happens by itself ───────────── */

/** The price is there: so much of what lies in the vault is traded. What a purchase that is
 *  to be sold again brings stays there. Everything else goes to the wallet. */
export function fill(id: string, part = 1): string {
  const o = book.find((x) => x.id === id)!;
  const vault = vaultFor(o.wallet);
  const turns = o.orderType === "otoco";
  const sells = turns && o.used === o.raw;
  const [from, to] = sells ? [o.output, o.input] : [o.input, o.output];
  const there = o.there.get(from.toBase58()) ?? 0n;
  const raw = part === 1 ? there : (o.raw * BigInt(Math.round(part * 1_000))) / 1_000n;
  const out = into(from, to, raw);
  const stays = turns && !sells;
  const receiver = stays ? vault.publicKey : new PublicKey(o.wallet);
  const signature = itself([openFor(to, receiver, DESK.publicKey), pay(from, vault.publicKey, MAKER.publicKey, raw), pay(to, MAKER.publicKey, receiver, out)], vault, MAKER);
  o.there.set(from.toBase58(), there - raw);
  if (stays) o.there.set(to.toBase58(), (o.there.get(to.toBase58()) ?? 0n) + out);
  if (!sells) o.used += raw;
  if (!stays) o.brought += out;
  noted(o, "fill", signature, "success", { mint: from.toBase58(), amount: raw.toString(), outputMint: to.toBase58(), outputAmount: out.toString() });
  if (!stays && there === raw) o.orderState = "filled";
  return signature;
}

/** Its time is up. What is left is paid back by itself, now or later. */
export function expire(id: string, paysBack = true): string | null {
  const o = book.find((x) => x.id === id)!;
  o.orderState = "expired";
  if (!paysBack) return null;
  const vault = vaultFor(o.wallet);
  const me = new PublicKey(o.wallet);
  const rest = [...o.there].filter(([, raw]) => raw > 0n).map(([m, raw]) => [new PublicKey(m), raw] as const);
  const signature = itself(rest.flatMap(([m, raw]) => [openFor(m, me, DESK.publicKey), pay(m, vault.publicKey, me, raw)]), vault);
  cleared(o, "expired", signature);
  return signature;
}

/* ───────────── in front of `fetch` ───────────── */

const passed = globalThis.fetch;
/** Never, or until nobody waits any more. */
const never = (signal?: AbortSignal | null) =>
  new Promise<never>((_, gone) => signal?.addEventListener("abort", () => gone(new DOMException("The operation was aborted due to timeout", "TimeoutError"))));

globalThis.fetch = (async (input: string | URL, init: RequestInit = {}) => {
  const url = new URL(String(input));
  if (url.host !== "api.jup.ag" || !url.pathname.startsWith("/trigger/")) {
    if (url.hostname !== "127.0.0.1") others.push(url.host + url.pathname);
    return passed(input, init);
  }
  const headers = new Headers(init.headers);
  const call: Heard = {
    method: init.method ?? "GET",
    path: url.pathname.replace(/^\/trigger\/v2/, "") + url.search,
    key: headers.get("x-api-key"),
    bearer: /^Bearer (.+)$/.exec(headers.get("authorization") ?? "")?.[1] ?? null,
    body: init.body ? (JSON.parse(String(init.body)) as Body) : {},
    how: init,
  };
  heard.push(call);
  if (trigger.hangs?.test(call.path)) return never(init.signal);
  const instead = trigger.says.findIndex((x) => x.to.test(call.path));
  let is: Outcome;
  if (instead >= 0) {
    const [{ status, body = { error: "No" }, after = 0 }] = trigger.says.splice(instead, 1);
    if (after) await new Promise((done) => setTimeout(done, after));
    is = status === 0 ? LOST : { status, body };
  } else {
    is = answer(call);
    if (typeof is === "object" && is.status === 200) trigger.retouch(call.path, is.body as Body);
  }
  if (is === LOST) throw new TypeError("fetch failed");
  if (is === SLOW) return never(init.signal);
  return new Response(typeof is.body === "string" ? is.body : JSON.stringify(is.body), { status: is.status });
}) as typeof fetch;

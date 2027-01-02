// Orders that wait for their price, on a made-up trigger desk and a made-up Solana
// (triggerDesk.ts, stage.ts).
//
// Three things are signed without a word, so each is played through with everything in it
// that could take something. What may be signed is then RUN, and the wallet has to end up
// with exactly what was said. Whatever is lost on the way, a call, an answer, an order, has
// to end in what really happened: nothing paid twice, and nothing called over that is not.
//
// Nobody has called the real desk yet (2027-01-01). Where its documentation is silent, both
// ways it could behave are played.
//
// Run: npx tsx src/lib/execution/solana/trigger.check.ts

import { createHash } from "node:crypto";
import { ComputeBudgetProgram, Keypair, NONCE_ACCOUNT_LENGTH, PublicKey, SystemProgram, TransactionInstruction, VersionedTransaction } from "@solana/web3.js";
import {
  AuthorityType,
  createApproveCheckedInstruction,
  createApproveInstruction,
  createBurnInstruction,
  createCloseAccountInstruction,
  createSetAuthorityInstruction,
  createTransferCheckedInstruction,
  createTransferInstruction,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
} from "@solana/spl-token";
import bs58 from "bs58";
import { chainHead, findLandedByMessageHash } from "@/lib/execution/landedScan";
import { amountOf, mintAccount, run, walletAccount, type Account, type World } from "@/lib/execution/solana/imitation";
import { accountOf, asked, chain, COIN, fresh, having, held, key, lookup, market, OWNER, raise, SIGNER, START, STOCK, STRANGER, tables, UNSEEN, USDC, WSOL } from "@/lib/execution/solana/stage";
import {
  available,
  challenge,
  deposit,
  orderBy,
  orders,
  place,
  pricedAt,
  renewed,
  signIn,
  signsIn,
  takeBack,
  tookBack,
  TriggerRefused,
  type Deposit,
  type Open,
  type Session,
  type Waits,
} from "@/lib/execution/solana/trigger";
import { book, expire, fill, freshTrigger, heard, KEY, openFor, others, pay, PAYS, secrets, trigger, vaultFor, words, type Body, type Parts } from "@/lib/execution/solana/triggerDesk";
import { askLater } from "@/lib/solana/askLater";

/* ───────────── counting ───────────── */

let passed = 0;
const failed: string[] = [];
const out = console.log.bind(console);
const text = (v: unknown) => JSON.stringify(v, (_, x) => (typeof x === "bigint" ? `${x}n` : x));
const say = (ok: boolean, what: string, got: unknown = "") => {
  if (ok) passed++;
  else failed.push(what);
  out(`${ok ? "  ok  " : "  FAIL"} ${what}${ok ? "" : `: ${typeof got === "string" ? got : text(got)}`}`);
};
const same = (a: unknown, b: unknown) => text(a) === text(b);

/** Everything that was written down meanwhile, and every error there was. */
const lines: string[] = [];
const errors: Error[] = [];
for (const how of ["log", "info", "debug", "warn", "error"] as const) console[how] = (...x: unknown[]) => void lines.push(x.map(String).join(" "));

/** What is waited out between two calls passes at once, and so does what anybody has for an
 *  answer. How long they were meant to be is written down. */
const waited: number[] = [];
const limits: number[] = [];
const later = globalThis.setTimeout;
globalThis.setTimeout = ((f: () => void, ms = 0, ...rest: unknown[]) => {
  if (ms === 2_000) waited.push(ms);
  return later(f, ms === 2_000 ? 1 : ms, ...rest);
}) as typeof setTimeout;
const limit = AbortSignal.timeout.bind(AbortSignal);
AbortSignal.timeout = (ms) => {
  limits.push(ms);
  return limit(ms / 500);
};
/** The clock can be put forward. */
let ahead = 0;
const clock = Date.now;
Date.now = () => clock() + ahead;
const MINUTE = 60_000;

/** What it comes to, or the refusal. Any other error is a fault. */
async function attempt<T>(work: Promise<T>): Promise<T | TriggerRefused> {
  try {
    return await work;
  } catch (e) {
    errors.push(e as Error);
    if (e instanceof TriggerRefused) return e;
    throw e;
  }
}
const codeOf = (x: unknown) => (x instanceof TriggerRefused ? x.code : null);
const whyOf = (x: unknown) => (x instanceof TriggerRefused ? x.message : text(x));

/* ───────────── the wallet ───────────── */

const ME = OWNER.toBase58();
const read = (base64: string) => VersionedTransaction.deserialize(Buffer.from(base64, "base64"));
const write = (tx: VersionedTransaction) => Buffer.from(tx.serialize()).toString("base64");
/** What the device does with a transaction. */
const signed = (base64: string, by = SIGNER) => {
  const tx = read(base64);
  tx.sign([by]);
  return write(tx);
};
const holds = (mint: PublicKey, who = OWNER, w = chain.world) => amountOf(w.get(accountOf(mint, who).toBase58()));
const sol = (who = OWNER, w = chain.world) => w.get(who.toBase58())?.lamports ?? 0n;
const vault = () => vaultFor(ME).publicKey;
/** A minute and a half goes by on chain: what was signed before can't land any more. */
const aWhile = () => void Object.assign(chain, { height: chain.height + 200, blockhash: key().toBase58() });
/** What these bytes would do. */
const tried = (base64: string) => run(chain.world, read(base64), tables());

/** A new story, with the wallet signed in. */
async function begin(w: World = START, how: Partial<typeof trigger> = {}): Promise<Session> {
  ahead = 0;
  fresh(w);
  freshTrigger();
  const s = await signIn(ME, signed((await challenge(ME)).transaction));
  Object.assign(trigger, how);
  heard.length = waited.length = limits.length = lines.length = 0;
  return s;
}
const paths = () => heard.map((c) => `${c.method} ${c.path.split("?")[0]}`);

/* ───────────── orders ───────────── */

const [coin, stock, usdc] = [COIN, STOCK, USDC].map(String);
const FIFTY = 50_000_000n;
type Of<K> = Extract<Waits, { kind: K }>;
const buy: Of<"buy"> = { kind: "buy", coin, usdMicro: FIFTY, at: 0.002, when: "below" };
const buyStock: Of<"buy"> = { ...buy, coin: stock, at: 130 };
const turns: Of<"buy"> = { ...buy, takeProfit: 0.004, stopLoss: 0.0015 };
const sell: Of<"sell"> = { kind: "sell", coin, raw: 8_000_000_000n, at: 0.003, when: "above" };
const sellStock: Of<"sell"> = { kind: "sell", coin: stock, raw: 17_000_000n, at: 120, when: "below" };
const both: Of<"both"> = { kind: "both", coin, raw: 8_000_000_000n, takeProfit: 0.004, stopLoss: 0.0021 };
const coins: [PublicKey, Account] = [accountOf(COIN), held(COIN, 9_000_000_000n)];
const shares: [PublicKey, Account] = [accountOf(STOCK), held(STOCK, 17_000_000n)];
const RICH = having(coins, shares);
const until = () => Date.now() + 7 * 24 * 60 * MINUTE;
const goesIn = (w: Waits): [PublicKey, bigint] => (w.kind === "buy" ? [USDC, w.usdMicro] : [new PublicKey(w.coin), w.raw]);

/** Put in and handed over. */
async function ordered(s: Session, w: Waits = buy): Promise<{ d: Deposit; bytes: string; id: string; signature: string }> {
  const d = await deposit(lookup(), s, ME, w);
  const bytes = signed(d.transaction);
  const is = await place(s, ME, w, d, bytes, until());
  if (is === "unsure" || "refused" in is) throw new Error(`not placed: ${text(is)}`);
  return { d, bytes, ...is };
}
/** What the chain says of it, as the caller asks. */
async function fate(signature: string, till: number): Promise<string> {
  try {
    const is = await askLater(lookup(), signature, till);
    return !is ? "can still land" : !is.landed ? "never" : is.err ? "failed" : "landed";
  } catch {
    return "can't tell"; // the chain could not be asked, which says nothing
  }
}
/** The first signature in it, which is its id. Null: that one is still missing. */
const firstOf = (bytes: string) => {
  const [first] = read(bytes).signatures;
  return first.every((b) => b === 0) ? null : bs58.encode(first);
};

/* ───────────── what could stand in a transaction ───────────── */

const anybody = new PublicKey("Sysvar1nstructions1111111111111111111111111");
const OLDER = new PublicKey("Memo1UhkJRfHyvLMcVucJwxXeuD728EqVDDwQDxFMNo");
const unknown = new TransactionInstruction({ programId: key(), keys: [{ pubkey: accountOf(USDC), isSigner: false, isWritable: true }, { pubkey: OWNER, isSigner: true, isWritable: false }], data: Buffer.from([1]) });
const approve = () => createApproveInstruction(accountOf(USDC), STRANGER, OWNER, 2n ** 64n - 1n);
const handsOver = () => createSetAuthorityInstruction(accountOf(USDC), OWNER, AuthorityType.AccountOwner, STRANGER);
const sendsSol = () => SystemProgram.transfer({ fromPubkey: OWNER, toPubkey: STRANGER, lamports: 5_000_000n });
const nonce = () => SystemProgram.nonceAdvance({ noncePubkey: key(), authorizedPubkey: OWNER });
const unitPrice = (microLamports: number) => ComputeBudgetProgram.setComputeUnitPrice({ microLamports });
/** The same step with its data changed. */
const withData = (ix: TransactionInstruction, data: Buffer) => new TransactionInstruction({ ...ix, data });
const moneyStep = (p: Parts) => p.steps.findIndex((ix) => ix.data[0] === 12 && (ix.programId.equals(TOKEN_PROGRAM_ID) || ix.programId.equals(TOKEN_2022_PROGRAM_ID)));

async function main() {
  await raise();
  process.env.JUPITER_API_KEY = KEY;

  /* ───────────── signing in ───────────── */
  out("\nsigning in");
  {
    fresh(START);
    freshTrigger();
    const { transaction } = await challenge(ME);
    const bytes = signed(transaction);
    const before = clock();
    const s = await signIn(ME, bytes);
    const [first, second] = heard;
    say(
      same([first.method, first.path, first.body], ["POST", "/auth/challenge", { walletPubkey: ME, type: "transaction" }]) &&
        same([second.method, second.path, second.body], ["POST", "/auth/verify", { type: "transaction", walletPubkey: ME, signedTransaction: bytes, authMode: "access_refresh" }]),
      "asked for as its documentation says",
      heard.map((c) => c.body)
    );
    say(heard.every((c) => c.key === KEY && c.bearer === null && c.how.redirect === "error" && c.how.cache === "no-store"), "the key goes along, to that host and no other");
    say(secrets.includes(s.access) && secrets.includes(s.refresh ?? "") && s.till >= before + 15 * MINUTE - 5_000 && s.till <= Date.now() + 15 * MINUTE, "a session, good for a quarter of an hour", s.till - before);
    const { err, after } = tried(bytes);
    say(err === null && holds(USDC, OWNER, after) === 100_000_000n && sol(OWNER, after) === 999_995_000n, "on chain it would do nothing, for what the network takes", sol(OWNER, after));
  }
  const entry = async (how: Partial<typeof trigger>) => {
    fresh(RICH);
    freshTrigger();
    Object.assign(trigger, how);
    return attempt(challenge(ME));
  };
  const into =
    (...more: TransactionInstruction[]) =>
    (what: string, p: Parts) =>
      void p.steps.push(...more);
  for (const [what, how] of [
    ["written the old way", { old: true }],
    ["with a limit and a small price for the network", { tamper: into(ComputeBudgetProgram.setComputeUnitLimit({ units: 100_000 }), unitPrice(50_000)) }],
    ["somebody else pays the network", { tamper: (_: string, p: Parts) => void (p.payer = PAYS) }],
    ["said with the older program for words", { tamper: (_: string, p: Parts) => void (p.steps = [new TransactionInstruction({ ...p.steps[0], programId: OLDER })]) }],
  ] as Array<[string, Partial<typeof trigger>]>) {
    const is = await entry(how);
    say("transaction" in is && !!(await attempt(signIn(ME, signed(is.transaction)))), `may be signed: ${what}`, whyOf(is));
  }
  const notWords: Array<[string, Partial<typeof trigger>, RegExp]> = [
    ["it sends SOL", { tamper: into(sendsSol()) }, /do not sign/],
    ["it would stay good for ever", { tamper: (_, p) => void p.steps.unshift(nonce()) }, /do not sign/],
    ["it pays somebody dollars", { tamper: into(pay(USDC, OWNER, STRANGER, 1n)) }, /more than sign in/],
    ["it opens an account", { tamper: into(openFor(UNSEEN, OWNER, OWNER)) }, /do not sign/],
    ["it closes one", { tamper: into(createCloseAccountInstruction(accountOf(COIN), STRANGER, OWNER)) }, /more than sign in/],
    ["it lets somebody at the dollars", { tamper: into(approve()) }, /do not sign/],
    ["it gives the account away", { tamper: into(handsOver()) }, /do not sign/],
    ["it calls a program nobody knows", { tamper: into(unknown) }, /do not sign/],
    ["it offers the network a fortune", { tamper: into(ComputeBudgetProgram.setComputeUnitLimit({ units: 1_000_000 }), unitPrice(100_000)) }, /too much/],
    ["it offers one, and names no limit", { tamper: into(unitPrice(100_000)) }, /too much/],
    ["it is another wallet's", { tamper: (_, p) => void Object.assign(p, { payer: STRANGER, steps: [words("sign in", STRANGER)] }) }, /not one this wallet signs/],
    [
      "part of it stands somewhere else",
      { short: true, tamper: (_, p) => void p.steps.push(new TransactionInstruction({ ...words("more", OWNER), keys: [{ pubkey: USDC, isSigner: false, isWritable: false }] })) },
      /taken apart/,
    ],
    ["it is no transaction", { retouch: (_, a) => void (a.transaction = "bm90IG9uZQ==") }, /could not be read/],
    ["there is something behind it", { retouch: (_, a) => void (a.transaction = Buffer.concat([Buffer.from(a.transaction, "base64"), Buffer.from([7])]).toString("base64")) }, /could not be read/],
    ["it is a text, which was not asked for", { retouch: (_, a) => void (Object.assign(a, { type: "message", challenge: "sign this" }), delete a.transaction) }, /could not be read/],
  ];
  for (const [what, how, why] of notWords) {
    const is = await entry(how);
    say(codeOf(is) === "other" && why.test(whyOf(is)), `not signed: ${what}`, whyOf(is));
  }
  {
    const s = await begin(RICH);
    const d = await deposit(lookup(), s, ME, buy);
    const { transaction } = await challenge(ME);
    heard.length = 0;
    const forged = read(transaction);
    forged.signatures[0] = Keypair.generate().secretKey;
    for (const [what, bytes, why] of [
      ["a deposit that was signed is not handed out as a signing in", signed(d.transaction), /do not sign|more than sign in/],
      ["nor one that is not signed", transaction, /not signed by this wallet/],
      ["nor one that somebody else has signed", write(forged), /not signed by this wallet/],
      ["nor anything else", "AAAA", /could not be read/],
    ] as const) {
      const is = await attempt(signIn(ME, bytes));
      say(codeOf(is) === "other" && why.test(whyOf(is)) && heard.length === 0 && !signsIn(ME, bytes), what, whyOf(is));
    }
    say(signsIn(ME, signed(transaction)) && !signsIn(STRANGER.toBase58(), signed(transaction)) && heard.length === 0, "a wallet's own is known for one, without a question");
    ahead = 6 * MINUTE;
    say(codeOf(await attempt(signIn(ME, signed(transaction)))) === "session", "one that took too long starts again");
    trigger.says = [{ to: /verify/, status: 401 }];
    say(codeOf(await attempt(signIn(ME, signed(transaction)))) === "session", "and so does one they take for a bad one");
  }
  for (const [what, expiresAt, minutes] of [
    ["in milliseconds", () => Date.now() + 5 * MINUTE, 5],
    ["in seconds", () => Math.round((Date.now() + 5 * MINUTE) / 1000), 5],
    ["in letters", () => String(Date.now() + 5 * MINUTE), 5],
    ["as a date", () => new Date(Date.now() + 5 * MINUTE).toISOString(), 5],
    ["as a day next year", () => new Date(Date.now() + 365 * 24 * 60 * MINUTE).toISOString(), 15],
    ["as one that is past", () => Date.now() - 1, 15],
    ["not at all", () => undefined, 15],
  ] as Array<[string, () => unknown, number]>) {
    fresh();
    freshTrigger();
    trigger.retouch = (path, a) => void (path === "/auth/verify" && (a.expiresAt = expiresAt()));
    const s = await signIn(ME, signed((await challenge(ME)).transaction));
    say(Math.abs(s.till - Date.now() - minutes * MINUTE) < 5_000, `its end is told ${what}`, s.till - Date.now());
  }
  {
    fresh();
    freshTrigger();
    const { transaction } = await challenge(ME);
    trigger.retouch = (_, a) => void delete a.accessToken;
    say(codeOf(await attempt(signIn(ME, signed(transaction)))) === "busy", "an answer without a session is none");
    trigger.retouch = (path, a) => void (path === "/auth/verify" && delete a.refreshToken);
    say((await signIn(ME, signed((await challenge(ME)).transaction))).refresh === null, "one that can't be renewed is said to be one");

    let s = await begin();
    const old = s;
    s = (await renewed(s))!;
    say(s.access !== old.access && s.refresh !== old.refresh && same(heard[0].body, { refreshToken: old.refresh }) && Array.isArray(await orders(s, "active")), "a session is renewed", heard[0].body);
    say((await renewed(old)) === null, "the one before is used up: it signs in again");
    heard.length = 0;
    say((await renewed({ ...s, refresh: null })) === null && heard.length === 0, "and so does one that can't be renewed, without a question");
    trigger.says = [{ to: /refresh/, status: 500 }];
    const next = await renewed(s);
    say(!!next && heard.length === 2, "a fault on their side is asked again", heard.length);
    trigger.says = [429, 429, 429].map((status) => ({ to: /refresh/, status }));
    say(codeOf(await attempt(renewed(next!))) === "busy", "too busy to renew it is not a no");
    trigger.says = [{ to: /refresh/, status: 403, body: { code: 403, message: "Forbidden" } }];
    say(codeOf(await attempt(renewed(next!))) === "other", "nor is a key they don't take");
    trigger.retouch = (_, a) => void delete a.accessToken;
    say((await renewed(next!)) === null, "an answer without a session has used it up");

    const mine = await begin();
    ahead = 15 * MINUTE + 1;
    say(codeOf(await attempt(orders(mine, "active"))) === "session" && heard.length === 0, "a session that is over is not used any more");
    ahead = 0;
    trigger.says = [{ to: /history/, status: 401 }];
    say(codeOf(await attempt(orders(mine, "active"))) === "session", "and one they don't take either");
  }

  /* ───────────── the vault ───────────── */
  out("\nthe vault");
  {
    let s = await begin();
    await deposit(lookup(), s, ME, buy);
    say(same(paths(), ["GET /vault", "GET /vault/register", "POST /deposit/craft"]) && heard.every((c) => c.bearer === s.access && c.key === KEY), "made where there is none", paths());
    heard.length = 0;
    await deposit(lookup(), s, ME, buy);
    say(same(paths(), ["GET /vault", "POST /deposit/craft"]), "and then it is there", paths());
    heard.length = 0;
    trigger.says = [{ to: /^\/vault$/, status: 404 }];
    const d = await deposit(lookup(), s, ME, buy);
    say(d.vault === vault().toBase58() && same(paths(), ["GET /vault", "GET /vault/register", "GET /vault", "POST /deposit/craft"]), "made by somebody else meanwhile", paths());
    for (const [what, is, code] of [
      ["of another wallet", { userPubkey: STRANGER.toBase58() }, "session"],
      ["that is the wallet itself", { vaultPubkey: ME }, "other"],
      ["that is no address", { vaultPubkey: "abc" }, "other"],
      ["nobody names", { vaultPubkey: undefined }, "other"],
    ] as const) {
      s = await begin();
      trigger.retouch = (path, a) => void (path.startsWith("/vault") && Object.assign(a, is));
      const e = await attempt(deposit(lookup(), s, ME, buy));
      say(codeOf(e) === code && !paths().includes("POST /deposit/craft"), `nothing goes into one ${what}`, whyOf(e));
    }
  }

  /* ───────────── deposits that may be signed ───────────── */
  out("\na deposit may be signed, and puts in what was said");
  const broke = having(coins, [OWNER, null]);
  const openAlready = () => {
    chain.world = new Map([...chain.world, ...[USDC, COIN].map((m): [string, Account] => [accountOf(m, vault()).toBase58(), held(m, 7n, { owner: vault() })])]);
  };
  const stories: Array<[string, Waits, World?, Partial<typeof trigger>?, (() => void)?]> = [
    ["dollars for a coin", buy],
    ["dollars for a stock", buyStock],
    ["dollars for a coin that is sold again", turns],
    ["a coin", sell],
    ["a stock", sellStock],
    ["a coin, for whichever price comes first", both],
    ["all the dollars there are", { ...buy, usdMicro: 100_000_000n }],
    ["as little as they take", { ...buy, usdMicro: 10_000_000n }],
    ["the vault has its accounts", buy, RICH, {}, openAlready],
    ["they pay for everything", buy, broke, { payer: "desk" }],
    ["they pay the network, the wallet opens the accounts", buy, RICH, { payer: "desk", accounts: "wallet" }],
    ["the wallet pays the network, they open the accounts", sell, RICH, { accounts: "desk" }],
    ["written the old way", buy, RICH, { old: true }],
    ["written with a lookup table", buy, RICH, { short: true }],
    ["they pay, with a lookup table", sell, RICH, { short: true, payer: "desk" }],
    ["with words for the record", buy, RICH, { tamper: (_, p) => void p.steps.push(words("deposit 1", OWNER)) }],
    ["an account for what it brings", buyStock, having(), { tamper: (_, p) => void p.steps.push(openFor(STOCK, OWNER, OWNER)) }],
    ["in the shorter form of a payment", buy, RICH, { tamper: (_, p) => void p.steps.splice(moneyStep(p), 1, createTransferInstruction(accountOf(USDC), accountOf(USDC, vault()), OWNER, FIFTY)) }],
    ["the vault's account is named, not the vault", buy, RICH, { retouch: (path, a) => void (path === "/deposit/craft" && (a.receiverAddress = accountOf(USDC, vault()).toBase58())) }],
    ["the amount is said as a number", buy, RICH, { retouch: (path, a) => void (path === "/deposit/craft" && (a.amount = Number(a.amount))) }],
  ];
  for (const [what, w, world = RICH, how = {}, first] of stories) {
    const s = await begin(world, how);
    vaultFor(ME);
    first?.();
    let written = "";
    const { retouch } = trigger;
    trigger.retouch = (path, a) => {
      retouch(path, a);
      if (path === "/deposit/craft") written = a.transaction;
    };
    const d = await attempt(deposit(lookup(), s, ME, w));
    if (d instanceof TriggerRefused) {
      say(false, what, `${d.code}: ${d.message}`);
      continue;
    }
    const [mint, raw] = goesIn(w);
    const wrong: string[] = [];
    const want = (ok: boolean, why: string) => void (ok || wrong.push(why));
    want(d.transaction === written && !!written, "it is not what they wrote, to the byte");
    want(d.till === chain.height + 160, `it ends at ${d.till}, and the chain is at ${chain.height}`);
    want(d.token === mint.toBase58() && d.raw === raw && d.vault === vault().toBase58() && !!d.request, `it is said to be ${text(d)}`);
    want(same(heard.at(-1)!.body, { inputMint: d.token, outputMint: w.kind === "buy" ? w.coin : usdc, userAddress: ME, amount: raw.toString(), orderType: "price", orderSubType: w === turns ? "otoco" : w === both ? "oco" : "single" }), `it was asked for as ${text(heard.at(-1)!.body)}`);
    const before = chain.world;
    const { err, after, logs } = tried(signed(d.transaction));
    want(err === null, `it fails: ${text(err)} ${logs}`);
    want(holds(mint, vault(), after) - holds(mint, vault(), before) === raw, "the vault doesn't get it");
    for (const m of [USDC, COIN, STOCK]) want(holds(m, OWNER, before) - holds(m, OWNER, after) === (m.equals(mint) ? raw : 0n), `it takes ${holds(m, OWNER, before) - holds(m, OWNER, after)} of ${m}`);
    const paid = sol(OWNER, before) - sol(OWNER, after);
    want(how.payer === "desk" && !how.accounts ? paid === 0n : paid > 0n && paid <= 10_000_000n, `it costs ${paid} lamports`);
    say(wrong.length === 0, what, wrong.join("; "));
  }

  /* ───────────── deposits that may not ───────────── */
  out("\na deposit is not signed");
  const swapIn =
    (...steps: TransactionInstruction[]) =>
    (_: string, p: Parts) =>
      void p.steps.splice(moneyStep(p), 1, ...steps);
  const more =
    (...steps: Array<() => TransactionInstruction>) =>
    (_: string, p: Parts) =>
      void p.steps.push(...steps.map((x) => x()));
  const aside = key();
  const spare: World = new Map([...RICH, [aside.toBase58(), held(USDC, FIFTY)]]);
  const said = (a: Body) => (path: string, is: Body) => void (path === "/deposit/craft" && Object.assign(is, a));
  /** `harms`: on chain it would go through, and the wallet would be the poorer for it. */
  const bad: Array<[string, Partial<typeof trigger>, RegExp, { harms?: true; world?: World }?]> = [
    ["it takes a little more", { tamper: (_, p) => swapIn(pay(USDC, OWNER, vault(), FIFTY + 1n))("", p) }, /one payment/, { harms: true }],
    ["it takes less", { tamper: (_, p) => swapIn(pay(USDC, OWNER, vault(), FIFTY - 1n))("", p) }, /one payment/],
    ["it pays somebody else", { tamper: (_, p) => swapIn(pay(USDC, OWNER, STRANGER, FIFTY))("", p) }, /one payment/, { harms: true }],
    ["it pays somebody else as well", { tamper: more(() => pay(USDC, OWNER, STRANGER, 1n)) }, /one payment/, { harms: true }],
    ["it takes another coin as well", { tamper: more(() => createTransferInstruction(accountOf(COIN), accountOf(COIN, PAYS), OWNER, 1n)) }, /one payment/],
    ["it pays the vault twice", { tamper: more(() => pay(USDC, OWNER, vault(), FIFTY)) }, /one payment/, { harms: true }],
    ["it pays nothing", { tamper: swapIn() }, /one payment/],
    ["it pays out of another account of the wallet's", { tamper: (_, p) => swapIn(createTransferCheckedInstruction(aside, USDC, accountOf(USDC, vault()), OWNER, FIFTY, 6))("", p) }, /one payment/, { harms: true, world: spare }],
    ["somebody else moves it", { tamper: (_, p) => swapIn(createTransferInstruction(accountOf(USDC), accountOf(USDC, vault()), PAYS, FIFTY))("", p) }, /one payment/],
    ["it lets somebody at the dollars", { tamper: more(approve) }, /do not sign/, { harms: true }],
    ["it lets somebody at them another way", { tamper: more(() => createApproveCheckedInstruction(accountOf(USDC), USDC, STRANGER, OWNER, 1n, 6)) }, /do not sign/],
    ["it gives the account away", { tamper: more(handsOver) }, /do not sign/, { harms: true }],
    ["it names somebody who may close it", { tamper: more(() => createSetAuthorityInstruction(accountOf(USDC), OWNER, AuthorityType.CloseAccount, STRANGER)) }, /do not sign/, { harms: true }],
    ["it closes an account of the wallet's", { tamper: more(() => createCloseAccountInstruction(accountOf(COIN), STRANGER, OWNER)) }, /opens or closes/, { harms: true }],
    ["it burns a coin", { tamper: more(() => createBurnInstruction(accountOf(COIN), COIN, OWNER, 1n)) }, /do not sign/],
    ["it opens an account for somebody else", { tamper: more(() => openFor(USDC, PAYS, OWNER)) }, /opens or closes/, { harms: true }],
    ["it opens one for a coin that has no part in it", { tamper: more(() => openFor(UNSEEN, OWNER, OWNER)) }, /do not sign/, { harms: true }],
    ["it opens one at an address of its own choice", { tamper: more(() => { const ix = openFor(USDC, vault(), OWNER); ix.keys[1].pubkey = aside; return ix; }) }, /do not sign/],
    ["it opens one under another token program", { tamper: more(() => { const ix = openFor(USDC, vault(), OWNER); ix.keys[5].pubkey = TOKEN_2022_PROGRAM_ID; return ix; }) }, /do not sign/],
    ["it opens one and says more than it needs", { tamper: more(() => withData(openFor(USDC, vault(), OWNER), Buffer.from([1, 0]))) }, /do not sign/],
    ["it takes an account out of another one", { tamper: more(() => withData(openFor(USDC, vault(), OWNER), Buffer.from([2]))) }, /do not sign/],
    ["it sends SOL", { tamper: more(sendsSol) }, /do not sign/, { harms: true }],
    ["it gives the wallet to a program", { tamper: more(() => SystemProgram.assign({ accountPubkey: OWNER, programId: TOKEN_PROGRAM_ID })) }, /do not sign/],
    ["it would stay good for ever", { tamper: (_, p) => void p.steps.unshift(nonce()) }, /do not sign/],
    ["it makes an account", { tamper: more(() => SystemProgram.createAccount({ fromPubkey: OWNER, newAccountPubkey: PAYS, lamports: 1, space: NONCE_ACCOUNT_LENGTH, programId: anybody })) }, /do not sign/],
    ["it calls a program nobody knows", { tamper: more(() => unknown) }, /do not sign/, { harms: true }],
    ["the payment names more accounts than it needs", { tamper: (_, p) => void p.steps[moneyStep(p)].keys.push({ pubkey: aside, isSigner: false, isWritable: false }) }, /do not sign/],
    ["the payment says more than it needs", { tamper: (_, p) => { const at = moneyStep(p); p.steps[at] = withData(p.steps[at], Buffer.concat([p.steps[at].data, Buffer.from([1])])); } }, /do not sign/],
    ["the shorter payment names more accounts than it needs", { tamper: (_, p) => { const ix = createTransferInstruction(accountOf(USDC), accountOf(USDC, vault()), OWNER, FIFTY); ix.keys.push({ pubkey: aside, isSigner: false, isWritable: false }); swapIn(ix)("", p); } }, /do not sign/],
    ["the shorter payment says more than it needs", { tamper: (_, p) => { const ix = createTransferInstruction(accountOf(USDC), accountOf(USDC, vault()), OWNER, FIFTY); swapIn(withData(ix, Buffer.concat([ix.data, Buffer.from([1])])))("", p); } }, /do not sign/],
    ["it asks for the network's old extra fee", { tamper: more(() => new TransactionInstruction({ programId: ComputeBudgetProgram.programId, keys: [], data: Buffer.from([0, 0, 0, 0, 0, 0, 0, 0, 1]) })) }, /do not sign/],
    ["it offers the network a fortune", { tamper: (_, p) => void p.steps.splice(1, 1, unitPrice(200_000_000)) }, /lamports/, { harms: true }],
    ["it is another wallet's", { tamper: (_, p) => void Object.assign(p, { payer: STRANGER, steps: [pay(USDC, STRANGER, vault(), FIFTY)] }) }, /not one this wallet signs/],
    ["it is no transaction", { retouch: said({ transaction: "AAAA" }) }, /could not be read/],
    ["there is none", { retouch: said({ transaction: undefined }) }, /could not be read/],
    ["there is something behind it", { retouch: (path, a) => void (path === "/deposit/craft" && (a.transaction = Buffer.concat([Buffer.from(a.transaction, "base64"), Buffer.from([7])]).toString("base64"))) }, /could not be read/],
    ["it has no number", { retouch: said({ requestId: undefined }) }, /no number/],
    ["it is said to go to somebody else", { retouch: said({ receiverAddress: STRANGER.toBase58() }) }, /somewhere else/],
    ["it is said to go to nobody", { retouch: said({ receiverAddress: undefined }) }, /somewhere else/],
    ["it is said to be another amount", { retouch: said({ amount: "50000001" }) }, /another amount/],
    ["it is said to be another coin", { retouch: said({ mint: coin }) }, /another coin/],
  ];
  for (const [what, how, why, { harms, world = RICH } = {}] of bad) {
    const s = await begin(world, how);
    vaultFor(ME);
    let written = "";
    const { retouch } = trigger;
    trigger.retouch = (path, a) => {
      retouch(path, a);
      if (path === "/deposit/craft") written = a.transaction;
    };
    const before = chain.world;
    const is = await attempt(deposit(lookup(), s, ME, buy));
    const real = harms ? tried(written).err : null;
    say(codeOf(is) === "other" && why.test(whyOf(is)) && real === null && chain.world === before, what, `${codeOf(is)} ${whyOf(is)} ${text(real)}`);
  }
  const frozen = held(USDC, 100_000_000n);
  frozen.data[108] = 2;
  for (const [what, world, how, w, code, first] of [
    ["the wallet has less", having([accountOf(USDC), held(USDC, 49_999_999n)]), {}, buy, "short"],
    ["the wallet has none of the coin", START, {}, sell, "short"],
    ["the wallet can't pay the network", having([OWNER, walletAccount(1_000n)]), {}, buy, "short"],
    ["the wallet can't open the accounts", having([OWNER, walletAccount(900_000n)]), {}, buy, "short"],
    ["they can't pay the network, which is not the wallet's doing", RICH, { payer: "desk" }, buy, "other", () => chain.world.delete(PAYS.toBase58())],
    ["the dollars are frozen", having([accountOf(USDC), frozen]), {}, buy, "other"],
    ["the chain can't be asked for the coin's accounts", RICH, {}, buy, "busy", () => (chain.down = "getMultipleAccounts")],
    ["it can't be tried", RICH, {}, buy, "busy", () => (chain.down = "simulateTransaction")],
    ["nobody knows how long it is good", RICH, {}, buy, "busy", () => (chain.down = "getLatestBlockhash")],
  ] as Array<[string, World, Partial<typeof trigger>, Waits, string, (() => unknown)?]>) {
    const s = await begin(world, how);
    first?.();
    const is = await attempt(deposit(lookup(), s, ME, w));
    say(codeOf(is) === code, what, `${codeOf(is)} ${whyOf(is)}`);
  }

  /* ───────────── orders that are none ───────────── */
  out("\nan order that is none, and nobody is asked");
  const TAXED = key();
  const taxed = (() => {
    const of = mintAccount(TOKEN_2022_PROGRAM_ID, 6);
    // Behind the mint itself: what the account is, and a fee on every transfer.
    return { ...of, data: Buffer.concat([of.data, Buffer.alloc(165 - 82), Buffer.from([1]), Buffer.from([1, 0, 108, 0]), Buffer.alloc(108)]) };
  })();
  const s0 = await begin(having(coins, [TAXED, taxed]));
  for (const [what, w, code] of [
    ["for nothing", { ...buy, at: 0 }, "other"],
    ["for less than nothing", { ...buy, at: -1 }, "other"],
    ["for no number", { ...buy, at: NaN }, "other"],
    ["for ever more", { ...sell, at: Infinity }, "other"],
    ["neither above nor below", { ...buy, when: "near" }, "other"],
    ["a take profit below its stop loss", { ...both, takeProfit: 0.001 }, "other"],
    ["a take profit at its stop loss", { ...both, takeProfit: 0.0021 }, "other"],
    ["a stop loss at nothing", { ...both, stopLoss: 0 }, "other"],
    ["a purchase with a take profit alone", { ...buy, takeProfit: 0.004 }, "other"],
    ["a purchase with a stop loss alone", { ...buy, stopLoss: 0.001 }, "other"],
    ["a purchase that takes its profit at once", { ...turns, takeProfit: 0.002 }, "other"],
    ["a purchase that stops its loss at once", { ...turns, stopLoss: 0.002 }, "other"],
    ["nothing of a coin", { ...sell, raw: 0n }, "other"],
    ["less than nothing of it", { ...sell, raw: -1n }, "other"],
    ["more than there can be", { ...sell, raw: 2n ** 64n }, "other"],
    ["at any price", { ...buy, slippageBps: 10_000 }, "other"],
    ["at half a hundredth", { ...buy, slippageBps: 0.5 }, "other"],
    ["at not a hair worse", { ...buy, slippageBps: 0 }, "other"],
    ["less than ten dollars", { ...buy, usdMicro: 9_999_999n }, "small"],
    ["a coin worth less than ten dollars even then", { ...sell, raw: 3_333_000_000n }, "small"],
    ["less than ten dollars even at the better price", { ...both, raw: 2_499_000_000n }, "small"],
    ["SOL", { ...buy, coin: WSOL.toBase58() }, "coin"],
    ["the dollar", { ...sell, coin: usdc }, "coin"],
    ["no coin at all", { ...buy, coin: "BONK" }, "coin"],
    ["a coin that is not on chain", { ...buy, coin: key().toBase58() }, "coin"],
    ["a coin that is somebody's account", { ...buy, coin: accountOf(COIN).toBase58() }, "coin"],
    ["a coin that takes a cut of every transfer", { ...buy, coin: TAXED.toBase58() }, "coin"],
    ["the same, sold", { ...sell, coin: TAXED.toBase58() }, "coin"],
  ] as Array<[string, Waits, string]>) {
    const is = await attempt(deposit(lookup(), s0, ME, w));
    say(codeOf(is) === code && heard.length === 0, what, `${codeOf(is)} ${whyOf(is)} ${paths()}`);
  }
  {
    const s = await begin(RICH);
    trigger.refuses[stock] = "Token with transfer hook is not supported";
    say(codeOf(await attempt(deposit(lookup(), s, ME, buyStock))) === "coin", "a coin they don't take is said to be one");
    for (const [error, code] of [
      ["Order must be at least 10 USD", "small"],
      ["Transfer fee tokens are not supported", "coin"],
      ["Token is not tradable", "coin"],
      ["Insufficient balance", "short"],
      ["Insufficient liquidity", "other"],
      ["Something else", "other"],
    ]) {
      trigger.says = [{ to: /craft/, status: 400, body: { error } }];
      const is = await attempt(deposit(lookup(), s, ME, buy));
      say(codeOf(is) === code && !whyOf(is).includes(error), `"${error}" is "${code}", in our own words`, `${codeOf(is)} ${whyOf(is)}`);
    }
  }

  /* ───────────── the order ───────────── */
  out("\nthe order");
  const level = { at: null, when: null, takeProfit: null, stopLoss: null };
  for (const [what, w, prices, open] of [
    ["to buy below", buy, { triggerCondition: "below", triggerPriceUsd: 0.002, slippageBps: 300 }, { side: "buy", at: 0.002, when: "below" }],
    ["to buy above, with little slippage", { ...buyStock, at: 160, when: "above", slippageBps: 50 }, { triggerCondition: "above", triggerPriceUsd: 160, slippageBps: 50 }, { side: "buy", at: 160, when: "above" }],
    ["to sell above", sell, { triggerCondition: "above", triggerPriceUsd: 0.003, slippageBps: 300 }, { side: "sell", at: 0.003, when: "above" }],
    ["to sell below", sellStock, { triggerCondition: "below", triggerPriceUsd: 120, slippageBps: 2_000 }, { side: "sell", at: 120, when: "below" }],
    ["to sell at whichever comes first", both, { tpPriceUsd: 0.004, slPriceUsd: 0.0021, tpSlippageBps: 300, slSlippageBps: 2_000 }, { side: "sell", takeProfit: 0.004, stopLoss: 0.0021 }],
    [
      "to buy, and sell again at whichever comes first",
      turns,
      { triggerCondition: "below", triggerPriceUsd: 0.002, slippageBps: 300, tpPriceUsd: 0.004, slPriceUsd: 0.0015, tpSlippageBps: 300, slSlippageBps: 2_000 },
      { side: "buy", at: 0.002, when: "below", takeProfit: 0.004, stopLoss: 0.0015 },
    ],
  ] as Array<[string, Waits, Body, Partial<Open>]>) {
    const s = await begin(RICH);
    const d = await deposit(lookup(), s, ME, w);
    const bytes = signed(d.transaction);
    const end = until();
    const before = chain.world;
    const is = await place(s, ME, w, d, bytes, end);
    const [mint, raw] = goesIn(w);
    const ofType = w === both ? "oco" : w === turns ? "otoco" : "single";
    const asks = { orderType: ofType, depositRequestId: d.request, depositSignedTx: bytes, userPubkey: ME, inputMint: d.token, inputAmount: raw.toString(), outputMint: w.kind === "buy" ? w.coin : usdc, triggerMint: w.coin, expiresAt: end, ...prices };
    const id = typeof is === "object" && "id" in is ? is.id : "";
    const signature = firstOf(bytes);
    const expected: Open = { id, state: "waits", coin: w.coin, side: "buy", raw, left: raw, ...level, until: end, got: null, bought: null, last: null, back: [], holds: [{ token: d.token, raw }], deposit: signature, ...open };
    const sorted = (o: object) => Object.entries(o).sort(([a], [b]) => a.localeCompare(b));
    const [bySignature, byId, [first, ...rest]] = [await orderBy(s, signature!), await orderBy(s, id), await orders(s, "active")];
    const wrong: string[] = [];
    const want = (ok: boolean, why: string) => void (ok || wrong.push(why));
    want(same(is, { id, signature }) && !!id, `it ends as ${text(is)}`);
    want(same(sorted(heard.find((c) => c.path === "/orders/price")!.body), sorted(asks)), `it is asked for as ${text(heard.find((c) => c.path === "/orders/price")!.body)}`);
    want((await fate(signature!, d.till)) === "landed", "its deposit is not on chain");
    want(holds(mint, OWNER, before) - holds(mint) === raw && holds(mint, vault()) === raw, "the money is not in the vault");
    for (const o of [bySignature, byId, first]) want(!!o && same(sorted(o), sorted(expected)), `it is told as ${text(o)}`);
    want(rest.length === 0 && (await orders(s, "past")).length === 0, "there are others");
    say(wrong.length === 0, what, wrong.join("; "));
  }
  {
    const s = await begin(RICH);
    const [d, other] = [await deposit(lookup(), s, ME, buy), await deposit(lookup(), s, ME, { ...buy, usdMicro: 20_000_000n })];
    const bytes = signed(d.transaction);
    const forged = read(d.transaction);
    forged.signatures[0] = Keypair.generate().secretKey;
    heard.length = 0;
    for (const [what, args] of [
      ["with a deposit that was not checked", [buy, d, signed(other.transaction), until()]],
      ["with one that is not signed", [buy, d, d.transaction, until()]],
      ["with one that somebody else has signed", [buy, d, write(forged), until()]],
      ["with something that is none", [buy, d, "AAAA", until()]],
      ["with another order's", [{ ...buy, usdMicro: 20_000_000n }, d, bytes, until()]],
      ["with another coin's", [sell, { ...d, raw: 8_000_000_000n }, bytes, until()]],
      ["that is over already", [buy, d, bytes, Date.now() - 1]],
      ["that never ends", [buy, d, bytes, Infinity]],
      ["at no price", [{ ...buy, at: 0 }, d, bytes, until()]],
    ] as Array<[string, [Waits, Deposit, string, number]]>) {
      const is = await attempt(place(s, ME, ...args));
      say(codeOf(is) === "other" && heard.length === 0, `none is made ${what}`, whyOf(is));
    }
  }
  {
    let s = await begin(RICH);
    const d = await deposit(lookup(), s, ME, buy);
    const bytes = signed(d.transaction);
    const tries = async (says: typeof trigger.says) => {
      heard.length = waited.length = 0;
      trigger.says = says;
      return attempt(place(s, ME, buy, d, bytes, until()));
    };
    const untouched = () => holds(USDC) === 100_000_000n && book.length === 0;
    const busy = { to: /price$/, status: 429 };
    say(codeOf(await tries([busy, busy, busy])) === "busy" && heard.length === 3 && same(waited, [2_000, 2_000]) && untouched(), "too many questions: asked three times, and nothing is on its way", heard.length);
    say(codeOf(await tries([{ ...busy, status: 401 }])) === "session" && heard.length === 1 && untouched(), "a session that they don't take any more");
    say(same(await tries([{ ...busy, status: 403, body: { code: 403, message: "Forbidden" } }]), { refused: "other" }) && heard.length === 1, "a key that they don't take: a no like any other");
    say((await tries([{ ...busy, status: 500 }])) === "unsure" && heard.length === 1, "after a fault on their side nobody knows, and it isn't asked again", heard.length);
    say((await tries([{ ...busy, status: 408 }])) === "unsure" && (await tries([{ ...busy, status: 200, body: "<html>" }])) === "unsure", "nor after an answer that is none");
    say(same(await tries([{ ...busy, status: 400, body: { error: "Order must be at least 10 USD" } }]), { refused: "small" }), "a no says why");
    s = (await renewed(s))!;
    const is = await tries([busy]);
    say(typeof is === "object" && "id" in is && heard.length === 2 && holds(USDC) === 50_000_000n && book.length === 1, "and then the same bytes make the order, with the next session", text(is));

    const dear = await begin(RICH);
    const small = await deposit(lookup(), dear, ME, { ...sell, raw: 3_000_000_000n, at: 0.004 });
    say(same(await place(dear, ME, { ...sell, raw: 3_000_000_000n, at: 0.004 }, small, signed(small.transaction), until()), { refused: "small" }) && holds(COIN) === 9_000_000_000n, "worth enough at its price, and not today: they say so");
  }

  /* ───────────── whose id it is ───────────── */
  out("\nits id");
  for (const [what, payer, answer, ends] of [
    ["the wallet pays the network: it is ours to know", "wallet", {}, "ours"],
    ["whatever they say", "wallet", { txSignature: "something else" }, "ours"],
    ["they pay it: theirs to tell", "desk", {}, "theirs"],
    ["and only one that is on this transaction", "desk", { txSignature: bs58.encode(Buffer.alloc(64, 7)) }, "unsure"],
    ["letters are none", "desk", { txSignature: "0OIl" }, "unsure"],
    ["what they have put in its place before is looked at too", "desk", { txSignature: undefined, before: true }, "unsure"],
    ["and not believed over the real one", "desk", { before: true }, "theirs"],
    ["nothing is none", "desk", { txSignature: undefined }, "unsure"],
    ["an order without a number is none we could ask for", "wallet", { id: undefined }, "unsure"],
  ] as const) {
    const { before = false, ...said } = answer as { before?: boolean } & Body;
    const s = await begin(RICH, {
      payer,
      retouch: (path, a) => {
        if (path === "/orders/price") Object.assign(a, said);
        if (path !== "/deposit/craft" || !before) return;
        const tx = read(a.transaction);
        tx.signatures[0] = Buffer.alloc(64, 7); // something that is no signature
        a.transaction = write(tx);
      },
    });
    const d = await deposit(lookup(), s, ME, buy);
    const bytes = signed(d.transaction);
    const is = await place(s, ME, buy, d, bytes, until());
    const landed = chain.landed!.at(-1)!.signature;
    const ok = ends === "unsure" ? is === "unsure" : typeof is === "object" && "id" in is && is.signature === landed && (firstOf(bytes) === landed) === (ends === "ours");
    say(ok && (await orderBy(s, landed))?.deposit === landed, what, is);
  }

  /* ───────────── nothing twice, nothing lost ───────────── */
  out("\non chain, and in their list");
  const paid = () => 100_000_000n - holds(USDC);
  /** Handed in, with this becoming of it. What the two questions then say. */
  async function handed(lands: (typeof trigger)["lands"], how: Partial<typeof trigger> = {}) {
    const s = await begin(RICH, how);
    const d = await deposit(lookup(), s, ME, buy);
    const bytes = signed(d.transaction);
    trigger.lands = lands;
    const is = await attempt(place(s, ME, buy, d, bytes, until()));
    const id = firstOf(bytes) ?? "";
    return { s, d, bytes, is, id, again: () => attempt(place(s, ME, buy, d, bytes, until())) };
  }
  {
    const { s, d, is, id, again } = await handed("lost");
    say(is === "unsure" && (await fate(id, d.till)) === "can still land" && (await orderBy(s, id)) === null, "the call never reached them: it can still land, and there is no order");
    aWhile();
    say((await fate(id, d.till)) === "never" && (await orderBy(s, id)) === null && paid() === 0n, "later it never will, and nothing has happened");
    trigger.lands = "yes";
    say(same(await again(), { refused: "other" }) && paid() === 0n, "it can't be handed in any more", paid());
    await ordered(s);
    say(paid() === FIFTY && book.length === 1, "and a new one is paid once", paid());
  }
  {
    const { s, id, again } = await handed("lost");
    trigger.lands = "yes";
    const is = await again();
    say(typeof is === "object" && "id" in is && (await orderBy(s, id))?.id === is.id && paid() === FIFTY, "the call never reached them: the same bytes once more, and it stands", is);
  }
  for (const lands of ["unheard", "late"] as const) {
    const { s, d, is, id } = await handed(lands);
    const found = await orderBy(s, id);
    say(is === "unsure" && (await fate(id, d.till)) === "landed" && found?.id === book[0].id && found.state === "waits" && paid() === FIFTY, lands === "late" ? "they answer too late: on chain, and the order is found" : "the answer is lost: on chain, and the order is found", found);
    if (lands === "late") say(same(limits.slice(-2), [30_000, 10_000]), "so long they have for it, and no longer", limits);
  }
  {
    const { s, d, is, id, again } = await handed("orphan");
    say(is === "unsure" && (await fate(id, d.till)) === "landed" && (await orderBy(s, id)) === null && paid() === FIFTY, "no order was made of it: on chain, and none is found");
    say((await again()) === "unsure" && paid() === FIFTY, "the same bytes once more, and the same again: it is still paid once", paid());
    aWhile();
    trigger.lands = "yes";
    const then = await again();
    say(typeof then === "object" && "id" in then && (await orderBy(s, id))?.state === "waits" && paid() === FIFTY, "until they make the order, however late", then);
  }
  {
    const { s, d, is, id } = await handed("no");
    say(same(is, { refused: "other" }) && (await fate(id, d.till)) === "landed" && (await orderBy(s, id)) === null && paid() === FIFTY, "they say no, and it is on chain all the same: a no is not the end", is);
  }
  {
    const { s, is, id } = await handed("unheard", { hides: 2 });
    say(is === "unsure" && (await orderBy(s, id)) === null && (await orderBy(s, id))?.deposit === id, "an order that shows up late is found late");
  }
  for (const again of ["same", "no"] as const) {
    const first = await handed("yes", { again });
    const second = await first.again();
    say(same(second, again === "same" ? first.is : { refused: "other" }) && (await orderBy(first.s, first.id))?.id === book[0].id && book.length === 1 && paid() === FIFTY, `handed in twice: ${again === "same" ? "the same order" : "a no, and the order is found"}`, second);
  }
  {
    const s = await begin(RICH);
    const d = await deposit(lookup(), s, ME, buy);
    chain.world = new Map([...chain.world, [accountOf(USDC).toBase58(), held(USDC, 1n)]]); // spent meanwhile
    trigger.lands = "fails";
    const bytes = signed(d.transaction);
    const is = await place(s, ME, buy, d, bytes, until());
    const o = await orderBy(s, firstOf(bytes)!);
    say(typeof is === "object" && "id" in is && (await fate(is.signature, d.till)) === "failed" && holds(USDC) === 1n && o?.state === "over" && same(o.holds, []), "it fails on chain: nothing has left the wallet, and the order is over", o);
  }
  {
    const { s, d, is, id } = await handed("unsent");
    say(typeof is === "object" && "id" in is && (await fate(id, d.till)) === "can still land", "an order, and its deposit never sent: it can still land");
    aWhile();
    const o = await orderBy(s, id);
    say((await fate(id, d.till)) === "never" && o?.state === "waits" && same(o.holds, []) && paid() === 0n, "and later: an order without money", o);
  }
  {
    const { s, d, bytes, is } = await handed("unheard", { payer: "desk" });
    const builtMessageHash = createHash("sha256").update(read(bytes).message.serialize()).digest("hex");
    const found = await findLandedByMessageHash(lookup(), [ME], { builtMessageHash, createdAt: new Date(Date.now() - MINUTE), lastValidBlockHeight: BigInt(d.till) }, await chainHead(lookup()));
    say(is === "unsure" && firstOf(bytes) === null && !!found && !found.failed && (await orderBy(s, found.signature))?.state === "waits", "they pay, and the answer is lost: the wallet's own history has it", found);
  }
  {
    const { d, id } = await handed("unheard");
    chain.down = "getSignatureStatuses";
    say((await fate(id, d.till)) === "can't tell", "a chain that doesn't answer says nothing");
  }

  /* ───────────── what became of it ───────────── */
  out("\nwhat became of it");
  const told = (o: Open | null) => o && { state: o.state, raw: o.raw, left: o.left, got: o.got, back: o.back, holds: o.holds };
  {
    const s = await begin(RICH);
    const { id } = await ordered(s);
    const had = holds(COIN);
    const first = fill(id, 0.3);
    let o = await orderBy(s, id);
    say(same(told(o), { state: "waits", raw: FIFTY, left: 35_000_000n, got: { token: coin, raw: 6_000_000_000n, signature: first }, back: [], holds: [{ token: usdc, raw: 35_000_000n }] }), "a third of it is bought", told(o));
    book[0].orderState = "executing";
    say((await orderBy(s, id))?.state === "filling", "and it goes on");
    book[0].orderState = "open";
    const last = fill(id);
    o = await orderBy(s, id);
    say(same(told(o), { state: "filled", raw: FIFTY, left: 0n, got: { token: coin, raw: 20_000_000_000n, signature: last }, back: [], holds: [] }) && holds(COIN) - had === o?.got?.raw, "all of it, and what it says is what the wallet has", told(o));
    say((await orders(s, "active")).length === 0 && (await orders(s, "past"))[0].id === id, "it goes to the other list");
  }
  {
    const s = await begin(RICH);
    const { id } = await ordered(s);
    fill(id, 0.5);
    expire(id, false);
    let o = await orderBy(s, id);
    say(same([o?.state, o?.left, o?.back, o?.holds], ["back", 25_000_000n, [], [{ token: usdc, raw: 25_000_000n }]]) && holds(USDC) === 50_000_000n, "it runs out half filled, and the rest is on its way", told(o));
    const signature = expire(id);
    o = await orderBy(s, id);
    say(same([o?.state, o?.left, o?.back, o?.holds, o?.got?.raw], ["back", 25_000_000n, [{ token: usdc, raw: 25_000_000n, signature }], [], 10_000_000_000n]) && holds(USDC) === 75_000_000n, "and there", told(o));
  }
  {
    const s = await begin(RICH);
    const { id } = await ordered(s, turns);
    const had = holds(COIN);
    fill(id);
    let o = await orderBy(s, id);
    say(same(told(o), { state: "waits", raw: FIFTY, left: 0n, got: null, back: [], holds: [{ token: coin, raw: 20_000_000_000n }] }) && holds(COIN) === had, "bought to be sold again: it waits in the vault, and the wallet has nothing yet", told(o));
    say(o?.bought === 20_000_000_000n, "and how much of it was bought is told", o?.bought);
    const last = fill(id);
    o = await orderBy(s, id);
    say(same(told(o), { state: "filled", raw: FIFTY, left: 0n, got: { token: usdc, raw: FIFTY, signature: last }, back: [], holds: [] }) && holds(USDC) === 100_000_000n, "and sold again", told(o));
  }
  {
    const s = await begin(RICH);
    const { id, signature } = await ordered(s);
    const now = Math.floor(Date.now() / 1_000);
    const at = (n: number) => now - 100 + n;
    const event = (type: string, n: number, more: Body = {}) => ({ type, timestamp: at(n), txSignature: `${type}${n}`, state: "success", mint: usdc, ...more });
    const paidIn = event("deposit", 1, { amount: "50000000", txSignature: signature });
    const filled = (n: number, amount: string, outputAmount: string, more: Body = {}) => event("fill", n, { amount, outputMint: coin, outputAmount, ...more });
    const sold = (n: number, amount: string, outputAmount: string) => event("fill", n, { mint: coin, amount, outputMint: usdc, outputAmount });
    const nothing = { remainingInputAmount: undefined, inputUsed: undefined, fillPercent: undefined, outputAmount: undefined, initialInputAmount: undefined, events: undefined };
    /** So their list tells it, and so it is read. Null: it can't be. */
    const read: Array<[string, Body, Body | null]> = [
      ["by its amount alone", { ...nothing, initialInputAmount: "50000000" }, { state: "waits", raw: FIFTY, left: FIFTY, got: null }],
      ["by its deposit alone", { ...nothing, events: [paidIn] }, { state: "waits", raw: FIFTY, left: FIFTY, deposit: signature }],
      ["by what is left", { ...nothing, initialInputAmount: 50_000_000, remainingInputAmount: 20_000_000 }, { left: 20_000_000n, got: null }],
      ["by what was used", { ...nothing, initialInputAmount: "50000000", inputUsed: "30000000", outputAmount: "12000000000" }, { left: 20_000_000n, got: { token: coin, raw: 12_000_000_000n, signature: null } }],
      ["by its share", { ...nothing, initialInputAmount: "50000000", fillPercent: 60 }, { left: 20_000_000n, last: null }],
      ["by a fill, and not when it was", { ...nothing, events: [paidIn, filled(3, "20000000", "8000000000", { timestamp: undefined })] }, { left: 30_000_000n, last: null }],
      ["by a share of more than all", { ...nothing, initialInputAmount: "50000000", fillPercent: 100.01 }, { left: 0n }],
      ["by a share that doesn't come out even", { ...nothing, initialInputAmount: "50000000", fillPercent: 33.333333 }, { left: 33_333_300n }],
      ["by its fills, in any order", { ...nothing, events: [filled(3, "20000000", "8000000000"), filled(2, "10000000", "4000000000"), paidIn] }, { left: 20_000_000n, got: { token: coin, raw: 12_000_000_000n, signature: "fill3" }, bought: null, last: at(3) * 1_000 }],
      ["a fill that failed counts for nothing", { ...nothing, events: [paidIn, filled(2, "10000000", "4000000000", { state: "failed" }), filled(3, "10000000", "4000000000", { state: "pending" })] }, { left: FIFTY, got: null, last: null }],
      ["what it is thought to bring is not there", { outputAmount: "20000000000" }, { left: FIFTY, got: null }],
      ["filled, and not for how much", { ...nothing, orderState: "filled", initialInputAmount: "50000000" }, { state: "filled", left: 0n, got: null, holds: [] }],
      ["filled, by its total", { ...nothing, orderState: "filled", initialInputAmount: "50000000", outputAmount: "19000000000" }, { state: "filled", got: { token: coin, raw: 19_000_000_000n, signature: null } }],
      ["on its way in", { orderState: "pending", events: [{ ...paidIn, state: "pending" }] }, { state: "waits", holds: [], deposit: signature }],
      ["to be collected", { orderState: "pending_withdraw" }, { state: "toCollect", holds: [{ token: usdc, raw: FIFTY }] }],
      ["to be collected, and nothing is said to be left", { orderState: "pending_withdraw", remainingInputAmount: "0", inputUsed: "0" }, { state: "toCollect", left: FIFTY, holds: [{ token: usdc, raw: FIFTY }] }],
      ["stopped, and nobody has signed for the rest", { orderState: "cancelled" }, { state: "toCollect", back: [] }],
      ["stopped, and the rest is on its way", { orderState: "cancelled", events: [paidIn, event("withdrawal", 2, { amount: "50000000", state: "pending" })] }, { state: "back", back: [] }],
      ["stopped, and the rest has been on its way for hours", { orderState: "cancelled", events: [paidIn, event("withdrawal", 2, { amount: "50000000", state: "pending", timestamp: now - 3_700 })] }, { state: "toCollect", back: [], holds: [{ token: usdc, raw: FIFTY }] }],
      ["its time was up a moment ago", { orderState: "expired", expiresAt: (now - 3_500) * 1_000 }, { state: "back", back: [], holds: [{ token: usdc, raw: FIFTY }] }],
      ["its time was up, and nobody has paid it back since", { orderState: "expired", expiresAt: (now - 3_700) * 1_000 }, { state: "toCollect", back: [], holds: [{ token: usdc, raw: FIFTY }] }],
      ["its time was up, and it was paid back", { orderState: "expired", expiresAt: (now - 3_700) * 1_000, events: [paidIn, event("withdrawal", 2, { amount: "50000000" })] }, { state: "back", holds: [] }],
      ["its time was up, and nobody says when", { orderState: "expired", expiresAt: undefined }, { state: "back", until: null, holds: [{ token: usdc, raw: FIFTY }] }],
      ["stopped, and bringing the rest back has failed", { orderState: "cancelled", events: [paidIn, event("withdrawal", 2, { amount: "50000000", state: "failed" })] }, { state: "toCollect", back: [], holds: [{ token: usdc, raw: FIFTY }] }],
      ["stopped when nothing was left of it", { orderState: "cancelled", remainingInputAmount: "0", events: [paidIn, filled(2, "50000000", "20000000000")] }, { state: "back", left: 0n, back: [], holds: [] }],
      ["stopped, and nobody says what became of the rest", { ...nothing, orderState: "cancelled", initialInputAmount: "50000000" }, { state: "back", back: [] }],
      ["paid back, and nothing is left of it now", { orderState: "cancelled", remainingInputAmount: "0", events: [paidIn, event("withdrawal", 2, { amount: "50000000" })] }, { state: "back", left: FIFTY, back: [{ token: usdc, raw: FIFTY, signature: "withdrawal2" }], holds: [] }],
      ["paid back, but for what they keep for it", { orderState: "cancelled", events: [paidIn, event("withdrawal", 2, { amount: "49500000" })] }, { state: "back", back: [{ token: usdc, raw: 49_500_000n, signature: "withdrawal2" }], holds: [] }],
      ["some of it paid back", { orderState: "cancelled", events: [paidIn, filled(2, "10000000", "4000000000"), event("withdrawal", 3, { amount: "20000000" }), event("withdrawal", 4, { mint: coin, amount: "1" })] }, { state: "toCollect", left: 40_000_000n, holds: [{ token: usdc, raw: 20_000_000n }] }],
      ["paid back, and not how much was traded", { ...nothing, orderState: "cancelled", initialInputAmount: "50000000", events: [event("withdrawal", 3, { amount: "20000000" })] }, { state: "back", left: 20_000_000n, holds: [] }],
      ["filled but for a crumb", { orderState: "filled", remainingInputAmount: "5000", events: [paidIn, filled(2, "49995000", "19998000000")] }, { state: "filled", left: 5_000n, holds: [] }],
      ["filled, they say, and some of it lies there", { orderState: "filled", remainingInputAmount: "5001", events: [paidIn, filled(2, "49994999", "19997999600")] }, { state: "filled", left: 5_001n, holds: [{ token: usdc, raw: 5_001n }] }],
      ["paid back, and not how much", { orderState: "expired", events: [paidIn, event("withdrawal", 2, { mint: undefined })] }, { state: "back", left: FIFTY, back: [{ token: usdc, raw: FIFTY, signature: "withdrawal2" }], holds: [] }],
      ["failed with the money in", { orderState: "failed" }, { state: "toCollect", holds: [{ token: usdc, raw: FIFTY }] }],
      ["failed without", { orderState: "failed", events: [{ ...paidIn, state: "failed" }] }, { state: "over", holds: [] }],
      ["failed, and nothing else is said", { ...nothing, orderState: "failed", initialInputAmount: "50000000" }, { state: "over", holds: [] }],
      ["half bought, to be sold again", { orderType: "otoco", remainingInputAmount: "25000000", events: [paidIn, filled(2, "25000000", "10000000000")] }, { left: 25_000_000n, got: null, bought: 10_000_000_000n, holds: [{ token: usdc, raw: 25_000_000n }, { token: coin, raw: 10_000_000_000n }] }],
      ["bought, and half sold again", { orderType: "otoco", remainingInputAmount: "0", events: [paidIn, filled(2, "50000000", "20000000000"), sold(3, "10000000000", "26000000")] }, { left: 0n, got: { token: usdc, raw: 26_000_000n, signature: "fill3" }, bought: 20_000_000_000n, holds: [{ token: coin, raw: 10_000_000_000n }] }],
      ["half bought, and the dollars are back", { orderType: "otoco", orderState: "pending_withdraw", remainingInputAmount: "25000000", events: [paidIn, filled(2, "25000000", "10000000000"), event("withdrawal", 3, { amount: "25000000" })] }, { state: "toCollect", left: 25_000_000n, holds: [{ token: coin, raw: 10_000_000_000n }] }],
      ["half bought, stopped, and only the dollars are back", { orderType: "otoco", orderState: "cancelled", remainingInputAmount: "25000000", events: [paidIn, filled(2, "25000000", "10000000000"), event("withdrawal", 3, { amount: "25000000" })] }, { state: "toCollect", left: 25_000_000n, holds: [{ token: coin, raw: 10_000_000_000n }] }],
      ["stopped, and only the coins are back, nobody says how many", { orderType: "otoco", orderState: "cancelled", remainingInputAmount: "25000000", events: [paidIn, event("withdrawal", 3, { mint: coin })] }, { state: "toCollect", left: 25_000_000n, holds: [{ token: usdc, raw: 25_000_000n }] }],
      ["half bought, and some of the coins are back", { orderType: "otoco", orderState: "pending_withdraw", remainingInputAmount: "25000000", events: [paidIn, filled(2, "25000000", "10000000000"), event("withdrawal", 3, { mint: coin, amount: "4000000000" })] }, { state: "toCollect", holds: [{ token: usdc, raw: 25_000_000n }, { token: coin, raw: 6_000_000_000n }] }],
      ["bought and sold again, and nobody says for how much", { orderType: "otoco", orderState: "filled", remainingInputAmount: "0", events: [paidIn] }, { state: "filled", left: 0n, got: null, holds: [] }],
      ["bought to be sold again, and nobody says how much", { orderType: "otoco", remainingInputAmount: "0", outputAmount: "20000000000", events: [paidIn] }, { state: "waits", left: 0n, got: null, bought: null, holds: null }],
      ["its times as dates", { expiresAt: "2027-02-01T00:00:00.000Z", events: [{ ...paidIn, timestamp: "2027-01-01T00:00:00.000Z" }] }, { until: Date.UTC(2027, 1, 1) }],
      ["its times in seconds", { expiresAt: Date.UTC(2027, 1, 1) / 1000 }, { until: Date.UTC(2027, 1, 1) }],
      ["its prices in letters", { triggerPriceUsd: "0.002" }, { at: 0.002 }],
      ["a state nobody knows", { orderState: "resting" }, null],
      ["no state", { orderState: undefined }, null],
      ["a trade that has no dollar in it", { inputMint: stock }, null],
      ["dollars for dollars", { outputMint: usdc }, null],
      ["a coin that is no address", { outputMint: "abc" }, null],
      ["the same, sold", { inputMint: "abc", outputMint: usdc }, null],
      ["no amount at all", nothing, null],
      ["a number that is not whole", { ...nothing, initialInputAmount: 50_000_000.5 }, null],
      ["more used than went in", { ...nothing, initialInputAmount: "50000000", inputUsed: "50000001" }, null],
      ["an amount that is no whole number", { ...nothing, initialInputAmount: "50000000.5" }, null],
      ["an amount that was told in dollars", { ...nothing, initialInputAmount: "50" }, null],
      ["more left than went in", { remainingInputAmount: "50000001" }, null],
    ];
    for (const [what, entry, expected] of read) {
      trigger.retouch = (path, a) => void (path.startsWith("/orders/history") && a.orders.forEach((o: Body) => Object.assign(o, entry)));
      lines.length = 0;
      const [list, one] = [await orders(s, "active"), await attempt(orderBy(s, id))];
      if (!expected) say(list.length === 0 && lines.some((l) => /could not be read/.test(l)) && codeOf(one) === "other", `it is there, and can't be read: ${what}`, one);
      else {
        const is = Object.fromEntries(Object.keys(expected).map((k) => [k, (one as Open)[k as keyof Open]]));
        say(same(is, expected) && same(list[0], one), what, is);
      }
    }
    trigger.retouch = (path, a) => void (path.startsWith("/orders/history") && (a.orders = [null, "x", 7, ...a.orders]));
    say((await orders(s, "active")).length === 1 && (await orderBy(s, id))?.id === id, "what is no order at all is passed over");
    trigger.retouch = (path, a) => void (path.startsWith("/orders/history") && a.orders.forEach((o: Body) => delete o.id));
    say((await orders(s, "active")).length === 0 && codeOf(await attempt(orderBy(s, signature))) === "other", "one without a number is there, and can't be read");
    trigger.retouch = (path, a) => void (path.startsWith("/orders/history") && (a.orders = null));
    say(codeOf(await attempt(orderBy(s, id))) === "busy" && codeOf(await attempt(orders(s, "past"))) === "busy", "a list that is none is no answer, and not an empty one");
    trigger.retouch = () => {};
    trigger.says = [{ to: /history/, status: 404 }];
    say(codeOf(await attempt(orderBy(s, id))) === "other", "nor is a page they don't have");
  }
  {
    const s = await begin(RICH);
    const { id, signature } = await ordered(s, { ...buy, usdMicro: 10_000_000n });
    const one = book[0];
    const many = (n: number, state = "open") => Array.from({ length: n }, (_, i) => ({ ...one, id: `another${state}${i}`, orderState: state, created: one.created + 1 + i, events: [] }));
    const look = async (n: number, pages?: number, total?: (real: number) => unknown) => {
      book.splice(0, book.length, one, ...many(n));
      heard.length = waited.length = 0;
      trigger.retouch = (path, a) => {
        if (!path.startsWith("/orders/history")) return;
        if (pages) a.orders = a.orders.slice(0, pages);
        if (total) a.pagination.total = total(a.pagination.total);
      };
      return attempt(orderBy(s, signature));
    };
    say((await look(99) as Open)?.id === id && heard.length === 1, "found on the first page");
    say((await look(250) as Open)?.id === id && heard.length === 3 && same(waited, [2_000, 2_000]), "found on the third, asked for one after the other", heard.length);
    say(heard.every((c) => /^\/orders\/history\?state=active&limit=100&offset=(0|100|200)&sort=created_at&dir=desc$/.test(c.path)), "in their own words", heard.map((c) => c.path));
    say((await look(120, 50) as Open)?.id === id && heard.length === 3, "they give less at a time than asked", heard.length);
    say((await look(150, undefined, () => 100) as Open)?.id === id, "they count what is on the page");
    say((await look(150, undefined, () => undefined) as Open)?.id === id, "they don't count");
    const gone = await attempt((async () => (await look(150, undefined, () => 1_000), book.splice(0, 1), orderBy(s, signature)))());
    say(gone === null, "they count more than there are, and it is not among them", gone);
    const is = await look(600);
    say(codeOf(is) === "other" && heard.length === 5, "not among five hundred is not the same as not there", whyOf(is));
    book.splice(0, book.length, one, ...many(3, "filled"));
    trigger.retouch = () => void (one.orderState = "filled"); // as soon as the first list was given
    say((await orderBy(s, id))?.id === id && (await orderBy(s, id))?.state === "filled", "filled while it is looked for");
    book.length = heard.length = 0;
    say((await orderBy(s, id)) === null && heard.length === 2, "an order that vanishes is not there");
    say(codeOf(await attempt(orderBy(s, ""))) === "other" && heard.length === 2, "no id is not the same as an order without one");
  }

  /* ───────────── taking it back ───────────── */
  out("\ntaking it back");
  for (const [what, w, world, how, first, token, least, also] of [
    ["dollars that wait for a coin", buy, RICH, {}, null, USDC, FIFTY],
    ["a coin that waits to be sold", sell, RICH, {}, null, COIN, 8_000_000_000n],
    ["a stock, all of it", sellStock, RICH, {}, null, STOCK, 17_000_000n],
    ["the rest of one that is filled in part", buy, RICH, {}, (id: string) => fill(id, 0.3), USDC, 35_000_000n],
    ["what was bought to be sold again", turns, START, {}, (id: string) => fill(id), COIN, 20_000_000_000n],
    ["of one that was half bought, both", turns, RICH, {}, (id: string) => fill(id, 0.5), USDC, 25_000_000n, { token: coin, raw: 10_000_000_000n }],
    ["they pay for it", buy, broke, { payer: "desk" }, null, USDC, FIFTY],
    ["written the old way", buy, RICH, { old: true }, null, USDC, FIFTY],
    ["with a lookup table", buy, RICH, { short: true }, null, USDC, FIFTY],
    ["the wallet has closed its account meanwhile", sellStock, RICH, {}, () => chain.world.delete(accountOf(STOCK).toBase58()), STOCK, 17_000_000n],
    ["the vault closes its own", buy, RICH, { tamper: (is: string, p: Parts) => void (is === "withdrawal" && p.steps.push(createCloseAccountInstruction(accountOf(USDC, vault()), vault(), vault()))) }, null, USDC, FIFTY],
    ["and brings a little more", buy, RICH, { tamper: (is: string, p: Parts) => void (is === "withdrawal" && p.steps.push(pay(USDC, vault(), OWNER, 1n))) }, () => chain.world.set(accountOf(USDC, vault()).toBase58(), held(USDC, 60_000_000n, { owner: vault() })), USDC, FIFTY],
  ] as Array<[string, Waits, World, Partial<typeof trigger>, ((id: string) => unknown) | null, PublicKey, bigint, { token: string; raw: bigint }?]>) {
    const s = await begin(world, how);
    vaultFor(ME);
    const { id } = await ordered(s, w);
    first?.(id);
    const back = await attempt(takeBack(lookup(), s, ME, id));
    if (back instanceof TriggerRefused) {
      say(false, what, `${back.code}: ${back.message}`);
      continue;
    }
    const before = chain.world;
    const till = chain.height + 160;
    const stopped = book[0].orderState;
    const is = await tookBack(s, id, back.request, signed(back.transaction));
    const wrong: string[] = [];
    const want = (ok: boolean, why: string) => void (ok || wrong.push(why));
    want(same([back.token, back.least, back.also, back.more, back.till], [token.toBase58(), least, also ?? null, false, till]), `it is said to bring ${text({ ...back, transaction: "" })}`);
    want(stopped === "pending_withdraw", "it was not stopped first");
    want(typeof is === "object" && "signature" in is && (await fate(is.signature, back.till)) === "landed", `it ends as ${text(is)}`);
    const came = (m: PublicKey) => holds(m) - holds(m, OWNER, before);
    want(came(token) >= least && (!also || came(new PublicKey(also.token)) === also.raw), `the wallet gets ${came(token)}`);
    for (const m of [USDC, COIN, STOCK]) want(came(m) >= 0n, `it takes ${m}`);
    want(how.payer === "desk" ? sol() === sol(OWNER, before) : sol(OWNER, before) - sol() <= 10_000_000n, "it costs too much");
    const o = await orderBy(s, id);
    want(o?.state === "back" && same(o.holds, []) && o.back.some((b) => b.token === back.token && b.raw === least), `it is told as ${text(told(o))}`);
    want(codeOf(await attempt(takeBack(lookup(), s, ME, id))) === "gone", "it can be taken back twice");
    say(wrong.length === 0, what, wrong.join("; "));
  }

  out("\na withdrawal is not signed");
  const out2 =
    (...steps: Array<() => TransactionInstruction>) =>
    (is: string, p: Parts) =>
      void (is === "withdrawal" && p.steps.push(...steps.map((x) => x())));
  const instead =
    (...steps: Array<() => TransactionInstruction>) =>
    (is: string, p: Parts) =>
      void (is === "withdrawal" && p.steps.splice(moneyStep(p), 1, ...steps.map((x) => x())));
  const badBacks: Array<[string, Partial<typeof trigger>, RegExp, true?]> = [
    ["it pays somebody else", { tamper: instead(() => pay(USDC, vault(), STRANGER, FIFTY)) }, /more than bring/, true],
    ["it pays somebody else half", { tamper: instead(() => pay(USDC, vault(), OWNER, 25_000_000n), () => pay(USDC, vault(), STRANGER, 25_000_000n)) }, /more than bring/, true],
    ["it brings less than is left", { tamper: instead(() => pay(USDC, vault(), OWNER, 49_499_999n)) }, /brings less than is left/, true],
    ["it brings nothing", { tamper: instead() }, /brings nothing of the order/, true],
    ["it takes dollars of the wallet's", { tamper: out2(() => pay(USDC, OWNER, vault(), 1n)) }, /more than bring/, true],
    ["it takes them to bring them back", { tamper: out2(() => pay(USDC, OWNER, OWNER, 1n)) }, /more than bring/, true],
    ["it lets somebody at the dollars", { tamper: out2(approve) }, /do not sign/, true],
    ["it gives the account away", { tamper: out2(handsOver) }, /do not sign/, true],
    ["it closes an account of the wallet's", { tamper: out2(() => createCloseAccountInstruction(accountOf(COIN), STRANGER, OWNER)) }, /more than bring/, true],
    ["it closes one that the wallet has a share in", { tamper: out2(() => createCloseAccountInstruction(accountOf(USDC, vault()), STRANGER, PAYS, [OWNER])) }, /do not sign/],
    ["it closes one and says more than it needs", { tamper: out2(() => withData(createCloseAccountInstruction(accountOf(USDC, vault()), STRANGER, vault()), Buffer.from([9, 0]))) }, /do not sign/],
    ["it closes one that somebody else may close", { tamper: out2(() => createCloseAccountInstruction(accountOf(COIN), STRANGER, PAYS)) }, /close the user's token account/, true],
    ["it opens an account for somebody else", { tamper: out2(() => openFor(COIN, STRANGER, OWNER)) }, /more than bring/, true],
    ["it sends SOL", { tamper: out2(sendsSol) }, /do not sign/, true],
    ["it calls a program nobody knows", { tamper: out2(() => unknown) }, /do not sign/, true],
    ["it offers the network a fortune", { tamper: out2(() => unitPrice(200_000_000)) }, /lamports/],
    ["it is another wallet's", { tamper: (is, p) => void (is === "withdrawal" && Object.assign(p, { payer: PAYS, steps: [pay(USDC, vault(), OWNER, FIFTY)] })) }, /not one this wallet signs/],
    ["it is no transaction", { retouch: (path, a) => void (path.includes("/cancel/") && (a.transaction = "AAAA")) }, /could not be read/],
    ["it has no number", { retouch: (path, a) => void (path.includes("/cancel/") && delete a.requestId) }, /no number/],
  ];
  for (const [what, how, why, real] of badBacks) {
    const s = await begin(RICH);
    const { id } = await ordered(s);
    Object.assign(trigger, how);
    let written = "";
    const { retouch } = trigger;
    trigger.retouch = (path, a) => {
      retouch(path, a);
      if (path.includes("/cancel/")) written = a.transaction;
    };
    const is = await attempt(takeBack(lookup(), s, ME, id));
    const fails = real ? tried(written).err : null;
    say(codeOf(is) === "other" && why.test(whyOf(is)) && fails === null, what, `${codeOf(is)} ${whyOf(is)} ${text(fails)}`);
  }

  for (const [what, leaves] of [["dollars", USDC], ["coins", COIN]] as const) {
    const s = await begin(RICH);
    const { id } = await ordered(s, turns);
    fill(id, 0.5);
    trigger.tamper = (is, p) => {
      const at = is === "withdrawal" ? p.steps.findIndex((ix) => ix.data[0] === 12 && ix.keys[1].pubkey.equals(leaves)) : -1;
      if (at >= 0) p.steps.splice(at, 1, pay(leaves, vault(), OWNER, 1n));
    };
    const is = await attempt(takeBack(lookup(), s, ME, id));
    say(codeOf(is) === "other" && /brings less than is left/.test(whyOf(is)), `of one that was half bought, it brings next to nothing of the ${what}`, whyOf(is));
  }
  for (const [what, least] of [["what rounding takes", FIFTY - 1n], ["what they keep for it", 49_500_000n]] as const) {
    const s = await begin(RICH);
    const { id } = await ordered(s);
    trigger.tamper = instead(() => pay(USDC, vault(), OWNER, least));
    const back = await takeBack(lookup(), s, ME, id);
    const is = await tookBack(s, id, back.request, signed(back.transaction));
    say(same([back.token, back.least, back.also, back.more], [usdc, least, null, false]) && typeof is === "object" && "signature" in is && holds(USDC) === 50_000_000n + least, `it brings all but ${what}: that is signed, and is said to bring what it brings`, back);
  }
  {
    const s = await begin(RICH, { apart: true });
    const { id } = await ordered(s, turns);
    fill(id, 0.5);
    const back = await takeBack(lookup(), s, ME, id);
    await tookBack(s, id, back.request, signed(back.transaction));
    const between = await orderBy(s, id);
    const next = await takeBack(lookup(), s, ME, id);
    await tookBack(s, id, next.request, signed(next.transaction));
    const then = await orderBy(s, id);
    say(
      same([back.token, back.least, back.also, back.more, between?.state, between?.holds], [usdc, 25_000_000n, null, true, "toCollect", [{ token: coin, raw: 10_000_000_000n }]]) &&
        same([next.token, next.least, next.more, then?.state, then?.holds, then?.back.length], [coin, 10_000_000_000n, false, "back", [], 2]) &&
        holds(USDC) === 75_000_000n,
      "two coins come one after the other",
      [back, between, next, then]
    );
  }
  {
    const s = await begin(RICH, { payer: "desk" });
    const { id } = await ordered(s);
    chain.world.delete(PAYS.toBase58());
    say(codeOf(await attempt(takeBack(lookup(), s, ME, id))) === "other", "they can't pay the network, which is not the wallet's doing");
  }

  out("\nand when it can't be taken back");
  {
    const late = (n: number, status = 400) => Array.from({ length: n }, () => ({ to: /\/cancel\//, status, body: { error: "Order is not ready to be cancelled" } }));
    let s = await begin(RICH);
    let { id } = await ordered(s);
    heard.length = 0;
    trigger.says = late(2);
    const is = await attempt(takeBack(lookup(), s, ME, id));
    say(!(is instanceof TriggerRefused) && same(waited, [2_000, 2_000]) && same(paths().slice(0, 4), [...Array(3).fill(`POST /orders/price/cancel/${id}`), "GET /orders/history"]), "not ready yet: asked again a little later", paths());
    const again = await attempt(takeBack(lookup(), s, ME, id));
    say(!(again instanceof TriggerRefused) && again.request !== (is as typeof again).request && again.least === FIFTY, "asked for a second time, before the first was signed: the next one", whyOf(again));
    trigger.says = late(3);
    const unready = await attempt(takeBack(lookup(), s, ME, id));
    say(codeOf(unready) === "busy" && (unready as TriggerRefused).stopped === undefined, "never ready, and it still waits");
    trigger.says = late(3, 409);
    fill(id);
    say(codeOf(await attempt(takeBack(lookup(), s, ME, id))) === "gone", "filled meanwhile");
    heard.length = 0;
    say(codeOf(await attempt(takeBack(lookup(), s, ME, "nobody-knows-it"))) === "gone" && heard.length === 3, "an order they know nothing of: looked for once", paths());
    heard.length = 0;
    say(codeOf(await attempt(takeBack(lookup(), s, ME, ""))) === "other" && heard.length === 0, "no order at all");
    for (const [what, status, code] of [["their session", 401, "session"], ["their key", 403, "other"]] as const) {
      trigger.says = late(1, status);
      say(codeOf(await attempt(takeBack(lookup(), s, ME, id))) === code, `a no for ${what}`);
    }

    s = await begin(RICH);
    ({ id } = await ordered(s));
    fill(id);
    trigger.says = [{ to: /\/cancel\//, status: 200, body: { id, transaction: "AAAA", requestId: "1" } }];
    say(codeOf(await attempt(takeBack(lookup(), s, ME, id))) === "gone", "they stop it, and it was filled already");
    s = await begin(RICH);
    const fails = await deposit(lookup(), s, ME, buy);
    chain.world = new Map([...chain.world, [accountOf(USDC).toBase58(), held(USDC, 1n)]]); // spent meanwhile
    trigger.lands = "fails";
    const never = await place(s, ME, buy, fails, signed(fails.transaction), until());
    say(codeOf(await attempt(takeBack(lookup(), s, ME, (never as { id: string }).id))) === "gone", "one whose money never came");

    s = await begin(RICH);
    ({ id } = await ordered(s));
    trigger.says = [{ to: /\/cancel\//, status: 404 }];
    say(codeOf(await attempt(takeBack(lookup(), s, ME, id))) === "busy", "they say there is none, and it stands in their list");
    trigger.says = [{ to: /history/, status: 401 }];
    say(codeOf(await attempt(takeBack(lookup(), s, ME, id))) === "session", "the session ends in the middle of it");
    const held1 = book.splice(0, 1);
    trigger.retouch = () => {};
    trigger.says = [{ to: /\/cancel\//, status: 200, body: { id, transaction: "AAAA", requestId: "1" } }];
    say(codeOf(await attempt(takeBack(lookup(), s, ME, id))) === "busy", "the order has vanished: nothing to hold it against");
    book.push(...held1);
    trigger.retouch = (path, a) => void (path.startsWith("/orders/history") && a.orders.forEach((o: Body) => Object.assign(o, { orderType: "otoco", remainingInputAmount: "0", inputUsed: "50000000", events: [] })));
    say(codeOf(await attempt(takeBack(lookup(), s, ME, id))) === "busy", "nobody says what is left");
    trigger.retouch = () => {};
    for (const [what, code, how] of [
      ["they have stopped it, and then don't answer", "busy", () => void (trigger.says = Array.from({ length: 3 }, () => ({ to: /history/, status: 503 })))],
      ["they have, and the chain doesn't answer", "busy", () => void (chain.down = "simulateTransaction")],
      ["they have, and the wallet can't pay the network for it", "short", () => void (chain.world = new Map([...chain.world, [ME, walletAccount(1_000n)]]))],
    ] as Array<[string, string, () => void]>) {
      how();
      const is = await attempt(takeBack(lookup(), s, ME, id));
      say(codeOf(is) === code && (is as TriggerRefused).stopped === true, `${what}: it is told as stopped`, whyOf(is));
      trigger.says = [];
      chain.down = null;
    }
  }
  {
    /** Stopped and signed for, with this becoming of it. */
    const handedBack = async (lands: (typeof trigger)["lands"], says: typeof trigger.says = []) => {
      const s = await begin(RICH);
      const { id } = await ordered(s);
      const back = await takeBack(lookup(), s, ME, id);
      const bytes = signed(back.transaction);
      Object.assign(trigger, { lands, says });
      heard.length = 0;
      const is = await attempt(tookBack(s, id, back.request, bytes));
      return { s, id, back, bytes, is, signature: firstOf(bytes)! };
    };
    const whole = () => holds(USDC) === 100_000_000n;
    {
      const { id, is, back, bytes, signature } = await handedBack("yes");
      say(same(is, { signature }) && same([heard[0].path, heard[0].body], [`/orders/price/confirm-cancel/${id}`, { signedTransaction: bytes, cancelRequestId: back.request }]) && whole(), "the signed one is handed in", heard[0].body);
    }
    for (const lands of ["unheard", "late", "orphan"] as const) {
      const { s, id, is, back, signature } = await handedBack(lands);
      const o = await orderBy(s, id);
      say(is === "unsure" && (await fate(signature, back.till)) === "landed" && whole() && o?.state === (lands === "orphan" ? "toCollect" : "back"), `no answer (${lands}): the chain has it`, told(o));
    }
    {
      const { s, id, is, back, signature } = await handedBack("lost");
      say(is === "unsure" && (await fate(signature, back.till)) === "can still land" && (await orderBy(s, id))?.state === "toCollect", "it never reached them: it is still to be collected");
      aWhile();
      trigger.lands = "yes";
      const next = await takeBack(lookup(), s, ME, id);
      const then = await tookBack(s, id, next.request, signed(next.transaction));
      const first = await fate(signature, back.till);
      say(first === "never" && typeof then === "object" && "signature" in then && whole(), "and the next one brings it", [first, then, holds(USDC)]);
    }
    say(same((await handedBack("no")).is, { refused: "other" }) && whole(), "a no, and it is on chain all the same");
    say(codeOf((await handedBack("yes", [{ to: /confirm/, status: 401 }])).is) === "session" && !whole(), "turned away at the door: nobody has read it");
    say(same((await handedBack("yes", [{ to: /confirm/, status: 403 }])).is, { refused: "other" }), "a key that they don't take: a no like any other");
    const busy = { to: /confirm/, status: 429 };
    say("signature" in ((await handedBack("yes", [busy, busy])).is as object) && heard.length === 3 && whole(), "too many questions: asked again", heard.length);
    say((await handedBack("yes", [{ to: /confirm/, status: 502 }])).is === "unsure" && heard.length === 1, "a fault on their side: not asked again", heard.length);
    {
      const s = await begin(RICH, { payer: "desk" });
      const { id } = await ordered(s);
      const back = await takeBack(lookup(), s, ME, id);
      trigger.retouch = (_, a) => void delete a.txSignature;
      say((await tookBack(s, id, back.request, signed(back.transaction))) === "unsure" && whole(), "they pay, and don't say what its id is");
    }
    const { s, id, back } = await handedBack("yes");
    heard.length = 0;
    say(codeOf(await attempt(tookBack(s, id, back.request, "nothing"))) === "other" && heard.length === 0, "something that is no transaction goes nowhere");
  }

  /* ───────────── how long ───────────── */
  out("\nhow long it takes at most");
  {
    const s = await begin(RICH);
    await ordered(s);
    say(same(limits, [10_000, 10_000, 10_000, 30_000]), "ten seconds for an answer, thirty for one that lands something", limits);
    const list = { to: /history/, status: 429 };
    const ask = async (says: typeof trigger.says) => {
      heard.length = waited.length = 0;
      trigger.says = says;
      return attempt(orders(s, "active"));
    };
    say(Array.isArray(await ask([list, { ...list, status: 503 }])) && heard.length === 3 && same(waited, [2_000, 2_000]), "busy, then a fault, then an answer");
    say(codeOf(await ask([list, list, list, list])) === "busy" && heard.length === 3, "three times and no more", heard.length);
    say(codeOf(await ask([{ ...list, status: 200, body: "<html>" }])) === "busy" && heard.length === 1, "a page is no answer");
    say(codeOf(await ask([{ ...list, status: 408 }])) === "busy" && heard.length === 1, "nor is one that says it took too long");
    say(codeOf(await ask([{ ...list, status: 0 }])) === "busy" && heard.length === 1, "a line that breaks", heard.length);
    trigger.hangs = /history/;
    say(codeOf(await ask([])) === "busy" && heard.length === 1, "nobody answers", heard.length);
    trigger.hangs = null;
    const real = Date.now;
    Date.now = () => real() + heard.length * 11_000; // each answer takes that long
    say(codeOf(await ask([{ ...list, status: 500 }, { ...list, status: 500 }])) === "busy" && heard.length === 1, "a no that took its time is not asked again", heard.length);
    Date.now = real;
  }

  /* ───────────── what it costs ───────────── */
  out("\nwhat it costs by their own list");
  {
    await begin(RICH);
    market.listed = { [coin]: 0.0025, [stock]: 146.6 };
    say((await pricedAt(coin)) === 0.0025 && (await pricedAt(stock)) === 146.6, "a coin, and a share of a stock");
    say((await pricedAt(UNSEEN.toBase58())) === null, "one they have no price for");
    for (const [what, usd] of [["nothing", 0], ["less than nothing", -1], ["no number", NaN]] as const) {
      market.listed = { [coin]: usd };
      say((await pricedAt(coin)) === null, `a price of ${what} is none`);
    }
    market.listed = null;
    say(codeOf(await attempt(pricedAt(coin))) === "busy", "no answer is not the same as no price");
    market.listed = {};
  }

  /* ───────────── without the key ───────────── */
  out("\nwithout the key");
  {
    const s = await begin(RICH);
    say(available(), "with it, it can be used");
    const { d, bytes, id } = await ordered(s);
    const sign = signed((await challenge(ME)).transaction);
    heard.length = 0;
    delete process.env.JUPITER_API_KEY;
    const all = [challenge(ME), signIn(ME, sign), renewed(s), deposit(lookup(), s, ME, buy), place(s, ME, buy, d, bytes, until()), orderBy(s, id), orders(s, "active"), takeBack(lookup(), s, ME, id), tookBack(s, id, "1", bytes), pricedAt(coin)];
    const ends = await Promise.all(all.map((x) => attempt(x as Promise<unknown>)));
    say(!available() && ends.every((e) => codeOf(e) === "other") && heard.length === 0, "nobody is ever asked anything", ends.map(codeOf));
    process.env.JUPITER_API_KEY = "another";
    say(codeOf(await attempt(challenge(ME))) === "other", "one they don't take");
    process.env.JUPITER_API_KEY = KEY;
  }

  /* ───────────── what nobody may read ───────────── */
  out("\nwhat is written down");
  {
    const s = await begin(RICH);
    const d = await deposit(lookup(), s, ME, buy);
    const bytes = signed(d.transaction);
    const error = `no such session ${s.access}, refresh ${s.refresh}, key ${KEY}, ${bytes}`;
    const details = { token: s.access, transaction: bytes, wallet: ME };
    lines.length = 0;
    trigger.says = [{ to: /price$/, status: 400, body: { error, details } }, { to: /history/, status: 400, body: { error, details, message: error } }, { to: /vault/, status: 400, body: { details } }];
    const [a, b, c] = [await attempt(place(s, ME, buy, d, bytes, until())), await attempt(orders(s, "active")), await attempt(deposit(lookup(), s, ME, buy))];
    say(same([a, codeOf(b), codeOf(c)], [{ refused: "other" }, "other", "other"]) && lines.length === 3 && lines.every((l) => l.length < 260) && /no such session/.test(lines[0]), "their words are noted, shortly", lines);
    trigger.says = [{ to: /history/, status: 400, body: { error: "no and ".repeat(500) } }];
    await attempt(orders(s, "active"));
    say(lines.length === 4 && lines[3].length < 260, "however much they say", lines[3].length);
    /** Everything an error carries with it. */
    const whole = (e: unknown): string => (e instanceof Error ? `${e.name} ${e.message} ${e.stack} ${text(e)} ${whole(e.cause)}` : "");
    const everything = [...lines, ...errors.map(whole)].join("\n");
    const leaks = [...secrets, bytes, bytes.slice(0, 60)].filter((x) => everything.includes(x));
    say(errors.length > 100 && leaks.length === 0, "no token, no key and no transaction, in the log or in any error", leaks);
    say(!errors.some((e) => /no such session|must be at least|not ready to be|Forbidden|Unauthorized|not found/i.test(whole(e))), "and none of their words in an error");
  }
  say(others.length === 0 && asked.strays.length === 0, "nobody else was asked anything", [...others, ...asked.strays]);

  out(failed.length ? `\n${failed.map((f) => `FAILED: ${f}`).join("\n")}` : "");
  out(`${passed} ok, ${failed.length} failed`);
  process.exit(failed.length ? 1 : 0);
}

// One that stops in the middle without a word has not passed.
process.exitCode = 1;
main().catch((e: Error) => {
  out(`it broke off: ${e.stack}`);
  process.exit(1);
});

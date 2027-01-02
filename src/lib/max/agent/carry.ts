// An action that was said yes to, carried out: one transaction after the other, each signed
// by the person's own device and sent by us.
//
// ══════════════════════════════════════════════════════════════════════════
//  NOTHING HAPPENS TWICE, AND NOTHING IS CALLED OVER BEFORE IT IS
// ══════════════════════════════════════════════════════════════════════════
// A step has one transaction, built once. Its hash is written down before it is handed out,
// only those very bytes are taken back, and that they are ours is written down before they
// are sent. So whoever asks, and however often, moves the same transaction along. Its end
// is the chain's word and nobody else's: it is there, or its last block is past without it.
// An action whose answer is not known yet stays under way, and the next question about it
// goes on from there. ("look", the device's.)
//
// What was never handed in signed can't be out, because nobody but the device had it:
// that one may be called over by the clock.

import "server-only";
import { createPublicKey, verify } from "node:crypto";
import { PublicKey, VersionedTransaction, type Connection } from "@solana/web3.js";
import { landPaid } from "@/lib/execution/jupiterPaid";
import { builtHashOf, chainHead, findLandedByMessageHash } from "@/lib/execution/landedScan";
import { signIn, signsIn } from "@/lib/execution/solana/trigger";
import { USDC_MINT, WSOL_MINT } from "@/lib/execution/solana/venues";
import type { BuiltRoute } from "@/lib/execution/types";
import { creditSolanaArrivals, finalizePendingSolana, ledgerAccountOf, readLanded, type LandedBalances } from "@/lib/ledger/solanaArrivals";
import { rawToMicroUsd } from "@/lib/ledger/assets";
import { depositNaturalKey } from "@/lib/ledger/deposits";
import { prisma } from "@/lib/prisma";
import { askLater } from "@/lib/solana/askLater";
import { askChain, landSigned, signatureOf } from "@/lib/solana/landSigned";
import { wholePurse } from "./asked";
import { keepSession, SignsIn } from "./desk";
import { again, coinOf, FOLLOW_MS, hashOf, jobOf, LATE_MS, notKnown, over, pause, SETTLED, still, wentThrough, within, YOUNG_MS, type End, type Made, type Moved } from "./moved";
import { callOff, followDesk, setOrder, signsFirst, unsigned } from "./orders";
import { inIt, inItNow, leavesNothing, mainnet, readPurse, whyNot, type Purse } from "./purse";
import { withTheDay } from "./perps/book";
import { lookPerp } from "./perps/carry";
import { homeOf, lastOfIt, sendBack } from "./send";
import { builtOf, cardOf, endedSince, keepBuilt, keepId, keepSigned, letGo, movesOf, nextStep, planOf, tradesIn, walletOf, type AgentAction, type AgentWallet, type Built, type Came, type OrderPlan, type Plan } from "./store";
import { build, holdTo, price, type Priced } from "./trade";
import type { ModelId } from "./types";
import { bought, micro, SAY, shownUnits } from "./words";

export type { Moved } from "./moved";

/** So long the device has to sign one. After that it could hardly land any more. */
const SIGN_MS = 75_000;
/** So long one may be in the making before somebody else makes it. Most take two seconds. */
const MAKING_MS = 5_000;
/** And so long after the yes, or after the step before it, it is no longer made at all. */
const MAKE_MS = 65_000;
/** And a purchase whose first step took this long is not made any more. */
const OLD_YES_MS = 5 * 60_000;
/** A price may be this much worse than what was read back, in hundredths. */
const WORSE = 97n;

/* ── making the next transaction ────────────────────────────────────────── */

const SOL = { address: WSOL_MINT, name: "SOL", decimals: 9 };

const route = (what: Built["what"], r: BuiltRoute): Made => ({
  built: {
    what,
    transaction: Buffer.from(r.payload.replace(/^0x/, ""), "hex").toString("base64"),
    till: Number(r.lastValidBlockHeight),
    at: Date.now(),
    request: r.providerOrderId,
  },
  hash: builtHashOf(r) as string,
});

/** Is this still about what was read back? */
export const asSaid = (now: bigint, then: bigint): boolean => now * 100n >= then * WORSE;
/** And so little it can bring in the end: it is that much worse when it is said yes to, and falls as
 *  far as the order lets it after that. */
export const leastOf = ({ least }: Pick<Priced, "least">): bigint => (least * WORSE) / 100n;

/** Some of the dollars into what the network is paid with. Null: it can't be had just now. */
async function fuel(a: AgentAction, w: AgentWallet, connection: Connection, usdMicro: bigint): Promise<Made | null> {
  const priced = await price(connection, { userId: a.userId, wallet: w.solana, coin: SOL, order: { side: "buy", total: usdMicro }, free: true });
  const made = typeof priced === "string" ? priced : await build(priced);
  return typeof made === "string" ? null : route("fuel", made);
}

/** The same as the first step of something else, where that needs one. */
const fuelled = async (a: AgentAction, w: AgentWallet, connection: Connection, usdMicro: string): Promise<Made | null> =>
  a.step === 0 && BigInt(usdMicro) > 0n ? fuel(a, w, connection, BigInt(usdMicro)) : null;

async function trade(a: AgentAction, w: AgentWallet, plan: Extract<Plan, { do: "buy" | "sell" }>, connection: Connection, ready: Priced | null): Promise<Made | string> {
  const coin = { address: plan.coin, name: plan.name, decimals: plan.decimals };
  const order = plan.do === "buy" ? { side: "buy" as const, total: BigInt(plan.total) } : { side: "sell" as const, raw: BigInt(plan.units) };
  const priced = ready ?? (await price(connection, { userId: a.userId, wallet: w.solana, coin, order }));
  if (typeof priced === "string") return priced;
  if (!asSaid(priced.brings, BigInt(plan.do === "buy" ? plan.units : plan.usdMicro))) {
    return `The price of ${plan.name} moved too far while I was at it. Nothing was ${plan.do === "buy" ? "bought" : "sold"}.`;
  }
  // What was read back is the least it may bring, however the price moves until it lands.
  const made = await build(holdTo(priced, BigInt(plan.least)));
  return typeof made === "string" ? made : route("main", made);
}

/** Back to the person's own wallet: the one their balance is kept in. */
async function back(a: AgentAction, w: AgentWallet, plan: Extract<Plan, { do: "withdraw" }>, connection: Connection): Promise<Made | string> {
  const [home, purse] = await Promise.all([homeOf(a.userId), readPurse(w, connection)]);
  if (!home) return SAY.noOwnWallet;
  if (a.step === 0 && BigInt(plan.fuel) > 0n) return (await fuel(a, w, connection, BigInt(plan.fuel))) ?? SAY.notNow;
  const asked = BigInt(plan.usdMicro);
  const sum = plan.all || purse.cash < asked ? purse.cash : asked;
  const empties = leavesNothing(plan.all, purse);
  if (sum <= 0n && !(empties && lastOfIt(purse.sol) > 0n)) return SAY.noDollars;
  const { transaction, till } = await sendBack(connection, { from: w.solana, to: home, micro: sum, lamports: purse.sol, empties });
  return {
    built: { what: "main", transaction: Buffer.from(transaction.serialize()).toString("base64"), till, at: Date.now(), request: null, to: home },
    hash: hashOf(transaction),
  };
}

/** What was in the wallet when it was said yes to, and when that was read. */
export interface Seen {
  purse: Purse;
  at: Date;
}
/** One purchase of a wallet is under way at a time, and this one is. So what is there now is what its
 *  limits are held against for the last time: another one can have ended since they were looked at,
 *  and they can have been changed on his card, also while this one is being made. One that waits for
 *  its price is held against them as it is set. */
async function purchase(a: AgentAction, w: AgentWallet, plan: Extract<Plan, { do: "buy" }> | OrderPlan, connection: Connection, ready: Priced | null, seen: Seen | null): Promise<Made | string> {
  const nothing = `nothing was ${plan.do === "buy" ? "bought" : "set aside"}`;
  if (a.step > 0 && Date.now() - (a.yesAt ?? a.createdAt).getTime() > OLD_YES_MS) return `That took too long, so ${nothing}.`;
  const is = seen && !(await endedSince(a, seen.at)) ? seen.purse : await withTheDay(w, wholePurse(w, connection));
  // What went into fuel a moment ago was part of it.
  const purse = a.step > 0 ? { ...is, cash: is.cash + BigInt(plan.fuel) } : is;
  const coin = { address: plan.coin, kind: plan.kind, name: plan.name, symbol: cardOf(a).coin?.symbol ?? "" };
  const made = (await fuelled(a, w, connection, plan.fuel)) ?? (plan.do === "buy" ? await trade(a, w, plan, connection, ready) : await setOrder(w, plan, connection));
  if (typeof made === "string") return made;
  // Nobody has what was just made, so it can still be left.
  const now = await walletOf(a.userId, a.model as ModelId);
  if (!now || now.pausedAt) return `I'm paused, so ${nothing}.`;
  const why = whyNot(now, purse, coin, plan.usd);
  return why ? `${why} N${nothing.slice(1)}.` : made;
}

/** Make the transaction an action is at, write it down, and have it signed. `ready`: its
 *  price, where it was asked for a moment ago. */
export async function make(a: AgentAction, w: AgentWallet, connection = mainnet(), ready: Priced | null = null, seen: Seen | null = null): Promise<Moved> {
  const plan = planOf(a);
  let made: Made | string;
  try {
    const was = inItNow(connection, w, coinOf(plan)).catch(() => null);
    if (plan.do === "withdraw") made = await back(a, w, plan, connection);
    else if (plan.do === "buy" || (plan.do === "order" && plan.order.then === "buy")) made = await purchase(a, w, plan, connection, ready, seen);
    else if (plan.do === "sell") made = await trade(a, w, plan, connection, ready);
    // To sell a coin once its price is there is in the way of no limit.
    else if (plan.do === "order") made = (await fuelled(a, w, connection, plan.fuel)) ?? (await setOrder(w, plan, connection));
    else if (plan.do === "cancel") {
      const is = await callOff(a, w, plan, connection);
      if (typeof is === "object" && "off" in is) return over(a, "done", is.off);
      made = is;
    } else return still(a);
    const had = await was;
    // Without that nobody could tell its end where the chain has no record of it. (Of what brings an
    // order back the vault tells it, and by now that one is stopped.)
    if (!had && plan.do !== "cancel") made = SAY.notNow;
    else if (had && typeof made !== "string") made.built.had = { cash: String(had.cash), coin: String(had.coin), sol: String(had.sol) };
  } catch (e) {
    if (e instanceof SignsIn) return signsFirst(a, w);
    console.error(`[max] ${a.id}: not made:`, e instanceof Error ? `${e.name}: ${e.message}` : e);
    // It can have been stopped before that.
    if (plan.do === "cancel") return unsigned(a, w, connection);
    made = SAY.notNow;
  }
  if (typeof made === "string") return over(a, "failed", made);
  const kept = await keepBuilt(a, made.built, made.hash);
  const now = await again(a);
  const built = builtOf(now);
  return now.state === "working" && built && !now.sentAt ? { action: now, job: jobOf(now, kept ? made.built : built, w), said: null } : still(now);
}

/* ── taking it back signed ──────────────────────────────────────────────── */

/** What node:crypto wants in front of an ed25519 key. */
const KEY_HEAD = Buffer.from("302a300506032b6570032100", "hex");

/** Did this wallet sign these very bytes? */
function signedBy(tx: VersionedTransaction, wallet: string): boolean {
  const at = tx.message.staticAccountKeys.findIndex((k) => k.toBase58() === wallet);
  const signature = at < tx.message.header.numRequiredSignatures ? tx.signatures[at] : undefined;
  if (!signature) return false;
  const key = createPublicKey({ key: Buffer.concat([KEY_HEAD, new PublicKey(wallet).toBuffer()]), format: "der", type: "spki" });
  return verify(null, tx.message.serialize(), key, signature);
}

/** The wallet has signed in at the desk its orders lie at, and what had to wait for that goes on. */
async function signedIn(a: AgentAction, w: AgentWallet, signed: string): Promise<Moved> {
  try {
    await keepSession(w, await signIn(w.solana, signed));
  } catch (e) {
    notKnown(a)(e);
    return a.state === "working" && !builtOf(a) ? over(a, "failed", SAY.notNow) : still(a);
  }
  if (a.state !== "working") return still(a);
  return builtOf(a) ? look(a, w) : make(a, w);
}

/** The device hands in what it signed. */
export async function takeIn(a: AgentAction, w: AgentWallet, signed: string): Promise<Moved> {
  const { do: what } = planOf(a);
  if ((what === "order" || what === "cancel") && (a.state === "working" || a.state === "resting") && signsIn(w.solana, signed)) return signedIn(a, w, signed);
  const built = builtOf(a);
  // A perp is never handed in signed: what became of it, its exchange says.
  if (a.state !== "working" || !built || a.sentAt || planOf(a).do === "perp") return look(a, w);
  let tx: VersionedTransaction;
  try {
    tx = VersionedTransaction.deserialize(Buffer.from(signed, "base64"));
  } catch {
    return over(a, "failed", SAY.didntGo);
  }
  // The step before this one, handed in again because its answer was lost.
  if (hashOf(tx) !== a.builtHash) return look(a, w);
  if (!signedBy(tx, w.solana)) return over(a, "failed", SAY.didntGo);

  const bytes = Buffer.from(tx.serialize());
  const first = await keepSigned(a, { ...built, signed: bytes.toString("base64") }, built.request ? null : (signatureOf(bytes) ?? null));
  const now = await again(a);
  return now.state === "working" && now.sentAt ? follow(now, w, first) : still(now);
}

/** The device could not do it. A post can be up all the same: only its answer never came back. */
export function gaveUp(a: AgentAction, w: AgentWallet | null): Promise<Moved> | Moved {
  if (a.state !== "working") return still(a);
  const plan = planOf(a);
  if (plan.do === "post") return posted(a, plan.body, { gaveUp: true });
  // It can be out all the same, from another device: that is looked at.
  if (plan.do === "perp") return lookPerp(a);
  if (a.sentAt) return still(a);
  return w ? unsigned(a, w, mainnet()) : over(a, "failed", SAY.didntGo);
}

/* ── what became of it ──────────────────────────────────────────────────── */

async function became(a: AgentAction, built: Built, wallet: string, connection: Connection, first: boolean): Promise<End | null> {
  const bytes = Buffer.from(built.signed as string, "base64");
  const young = Date.now() - (a.sentAt as Date).getTime() < YOUNG_MS;
  const told = (signature: string, is: Awaited<ReturnType<typeof askChain>>): End | null => (!is ? null : is.landed ? { signature, failed: is.err !== null } : "never");

  // ── ONE THAT JUPITER PAYS THE NETWORK FOR ──
  // It signs first and sends it, so the id is its to tell. Without one the wallet's own
  // history has it, or has not.
  let id = a.txId;
  if (!id && built.request && young) {
    const sent = await landPaid(VersionedTransaction.deserialize(bytes), built.request);
    if (sent && "signature" in sent) {
      id = sent.signature;
      await keepId(a, id);
    } else if (sent && first) {
      console.warn(`[max] ${a.id}: turned away: ${sent.refused}`);
      return "never";
    }
  }
  if (!id) {
    for (;;) {
      const head = await chainHead(connection);
      const found = await findLandedByMessageHash(connection, [wallet], { builtMessageHash: a.builtHash, createdAt: new Date(built.at), lastValidBlockHeight: BigInt(built.till) }, head);
      if (found) return found;
      if (head.height > BigInt(built.till) + SETTLED) return "never";
      await pause(2_000);
    }
  }

  if (!young) return told(id, await askLater(connection, id, built.till));
  if (built.request) {
    for (;;) {
      const is = told(id, await askChain(connection, id, built.till));
      if (is) return is;
      await pause(1_000);
    }
  }
  // `relayed`: a no to the sending ends nothing. A provider can pass it on to one node and
  // answer with another's no, and what is called over here may be bought again.
  const end = await landSigned(connection, bytes, { lastValidBlockHeight: built.till, relayed: true, send: { preflightCommitment: "confirmed", maxRetries: 3 } });
  return end.landed ? { signature: id, failed: end.err !== null } : "never";
}

/** What his orders have brought of a coin into the wallet since then. */
const broughtSince = async (a: AgentAction, coin: string | null, at: number): Promise<bigint> =>
  tradesIn(await movesOf(a.userId, a.model)).reduce((n, { action, fill }) => {
    const plan = planOf(action);
    // What was bought to be sold again stays in the vault.
    const comes = plan.do === "order" && plan.order.then === "buy" && !(plan.order.profit && plan.order.loss);
    return comes && fill.coin === coin && fill.at >= at ? n + fill.units : n;
  }, 0n);

/** Nobody has a record of it any more: its end, as the wallet tells it. Null: not even that says it now.
 *  `never`: the chain does, and only what came into the wallet spoke against it. */
async function byTheWallet(a: AgentAction, built: Built, w: AgentWallet, never: boolean, connection: Connection): Promise<Moved | null> {
  const plan = planOf(a);
  const now = await inIt(connection, w.solana, coinOf(plan)).catch(() => null);
  const { had } = built;
  if (!now || !had) return null;
  let went = wentThrough(plan, built, now);
  if (went === null) {
    // Something else can have come in at the same moment. So the chain is asked for longer, and then
    // its word counts. Where it has none, what his orders brought is taken off.
    if (Date.now() - (a.sentAt as Date).getTime() <= LATE_MS) return null;
    const coin = now.coin - (never ? 0n : await broughtSince(a, coinOf(plan), built.at));
    went = !never && (plan.do === "buy" ? wentThrough(plan, built, { ...now, coin }) !== false : wentThrough(plan, built, { ...now, coin }) === true);
  }
  console.error(`[max] ${a.id}: told by the wallet, ${went ? "it went through" : "it did not"}: had ${JSON.stringify(had)}, has ${now.cash}/${now.coin}/${now.sol}`);
  if (!went) return over(a, "failed", SAY.didntGo);
  if (built.what === "fuel") return over(a, "failed", "That took too long, so nothing was done.");
  if (plan.do === "withdraw") return over(a, "done", BigInt(plan.usdMicro) > 0n ? `Done. ${micro(BigInt(plan.usdMicro))} went to your wallet.` : LAST_HOME);
  if (plan.do !== "buy" && plan.do !== "sell") return null;
  // What it cost, or how much was sold, is what was ordered. What that brought shows in the wallet,
  // unless something else came or went there as well.
  const about = (n: bigint, of: bigint) => (n * 2n >= of && n <= of * 2n ? n : of);
  const [units, usd] = [BigInt(plan.units), BigInt(plan.do === "buy" ? plan.total : plan.usdMicro)];
  return traded(a, plan, { coin: plan.coin, units: plan.do === "buy" ? about(now.coin - BigInt(had.coin), units) : units, usdMicro: plan.do === "buy" ? usd : about(now.cash - BigInt(had.cash), usd) });
}
const LAST_HOME = "Done. The last of it is back in your wallet.";

/** A trade is through, and this is what came of it. */
async function traded(a: AgentAction, plan: Extract<Plan, { do: "buy" | "sell" }>, came: Came): Promise<Moved> {
  if (plan.do === "sell") return over(a, "done", `Done. You got ${micro(came.usdMicro)}.`, came);
  const units = (Number(came.units) / 10 ** plan.decimals) * plan.perToken;
  const moved = await over(a, "done", `Done. You got ${shownUnits(units)} ${cardOf(a).coin?.symbol ?? plan.name}.`, came);
  return { ...moved, said: moved.said && `Done. You got ${bought(units, plan)}.` };
}

/** How much more of a coin that wallet has after it than before, over all its accounts. */
function change(tx: LandedBalances, owner: string, mint: string): bigint {
  if (mint === WSOL_MINT) {
    const at = tx.accounts?.indexOf(owner) ?? -1;
    return at < 0 ? 0n : BigInt(tx.sol.post[at] ?? 0) - BigInt(tx.sol.pre[at] ?? 0);
  }
  const sum = (list: LandedBalances["pre"]) => list.reduce((n, b) => (b.owner === owner && b.mint === mint ? n + BigInt(b.uiTokenAmount.amount) : n), 0n);
  return sum(tx.post) - sum(tx.pre);
}

async function follow(a: AgentAction, w: AgentWallet, first: boolean, ms = FOLLOW_MS): Promise<Moved> {
  const connection = mainnet();
  const built = builtOf(a) as Built;
  if (built.desk) return followDesk(a, w, first, (now) => make(now, w, connection), connection, ms);
  const until = Date.now() + ms;
  let end = await within(ms, became(a, built, w.solana, connection, first)).catch(notKnown(a));
  // A node that has seen nothing of it can be wrong, and then the wallet shows it: what is called
  // over here may be bought again.
  const never = end === "never";
  if (never && built.had) {
    const now = await inIt(connection, w.solana, coinOf(planOf(a))).catch(() => null);
    if (!now || wentThrough(planOf(a), built, now) !== false) end = null;
  }
  if (!end) {
    const late = Date.now() - (a.sentAt as Date).getTime() > (never ? YOUNG_MS : LATE_MS) ? await byTheWallet(a, built, w, never, connection) : null;
    return late ?? still(await again(a));
  }
  if (end === "never" || end.failed) {
    console.warn(`[max] ${a.id}: ${end === "never" ? "never on chain" : `failed on chain in ${end.signature}`}`);
    return over(a, "failed", SAY.didntGo);
  }

  if (built.what === "fuel") {
    const moved = await nextStep(a);
    const now = await again(a);
    return moved ? make(now, w, connection) : look(now, w);
  }

  let landed: Awaited<ReturnType<typeof readLanded>> = null;
  for (let turn = 0; !landed && turn < 6; turn++) {
    if (turn) await pause(1_000);
    landed = await readLanded(connection, end.signature).catch(() => null);
  }
  if (!landed) return still(await again(a));
  const tx = landed.balances;
  const plan = planOf(a);

  if (plan.do === "withdraw") {
    const to = built.to as string;
    const { arrivals, credits } = await creditSolanaArrivals(tx, { signature: end.signature, mint: USDC_MINT, owner: to, ata: ledgerAccountOf(USDC_MINT, to), userId: a.userId });
    const keys = arrivals.flatMap((x, i) => (credits[i].status === "dust-ignored" ? [] : [`fin:${depositNaturalKey({ chain: "solana", txId: end.signature, index: x.index })}`]));
    // It can be spent once the network can no longer take it back: about 13 seconds. Only this one is
    // waited for, whatever else of theirs is on its way.
    while (!(await allFinal(keys)) && (await finalizePendingSolana(a.userId, connection).catch(() => "waiting")) === "waiting" && !(await allFinal(keys))) {
      if (Date.now() > until) return still(await again(a));
      await pause(2_000);
    }
    const came = arrivals.reduce((n, x) => n + rawToMicroUsd(x.rawAmount, 6), 0n);
    return over(a, "done", came > 0n ? `Done. ${micro(came)} is back in your balance.` : LAST_HOME);
  }
  if (plan.do !== "buy" && plan.do !== "sell") return still(a);
  return traded(a, plan, { coin: plan.coin, units: abs(change(tx, w.solana, plan.coin)), usdMicro: rawToMicroUsd(abs(change(tx, w.solana, USDC_MINT)), 6) });
}
const allFinal = async (keys: string[]): Promise<boolean> =>
  (await prisma.ledgerTransfer.findMany({ where: { status: "POSTED", naturalKey: { in: keys } }, select: { naturalKey: true } })).length >= keys.length;
const abs = (n: bigint) => (n < 0n ? -n : n);

/* ── "what became of it?" ───────────────────────────────────────────────── */

/** Move an action along as far as it goes in `ms`, whatever it is at. */
export async function look(a: AgentAction, w: AgentWallet | null, ms = FOLLOW_MS): Promise<Moved> {
  if (a.state === "waiting" && a.until.getTime() <= Date.now()) {
    await letGo(a, "expired");
    return still(await again(a));
  }
  if (a.state !== "working") return still(a);
  const plan = planOf(a);
  if (plan.do === "post") return posted(a, plan.body);
  if (plan.do === "perp") return lookPerp(a, ms);
  // Its wallet is gone with the account; rules and a pause are done at once.
  if (!w || plan.do === "rules" || plan.do === "pause") return over(a, "failed", SAY.didntGo);
  const built = builtOf(a);
  if (!built) {
    // Whoever was making it has gone. Nobody was given anything yet, and of two that make
    // one only the first counts (keepBuilt).
    const since = Date.now() - a.updatedAt.getTime();
    if (since > MAKE_MS) return unsigned(a, w, mainnet());
    return since > MAKING_MS ? make(a, w) : still(a);
  }
  if (a.sentAt) return follow(a, w, false, ms);
  return Date.now() - built.at > SIGN_MS ? unsigned(a, w, mainnet()) : { action: a, job: jobOf(a, built, w), said: null };
}

/** The device says it published one. */
export const tellPosted = (a: AgentAction, id: string): Promise<Moved> | Moved => {
  const plan = planOf(a);
  return a.state === "working" && plan.do === "post" ? posted(a, plan.body, { id }) : still(a);
};

/** A post is the device's to publish, as any other. What it reports is looked up, and so
 *  is a post whose report was lost: it is never given out a second time once it is there.
 *  The server that makes it marks the action right before (`sentAt`, api/posts), and makes
 *  none for one that is marked or over: so it is there once or not at all. */
async function posted(a: AgentAction, body: string, told: { id?: string; gaveUp?: true } = {}): Promise<Moved> {
  const { id } = told;
  const there = await prisma.post.findFirst({
    where: { authorId: a.userId, ...(id ? { id } : { body, createdAt: { gte: a.yesAt ?? a.createdAt } }) },
    select: { id: true },
  });
  if (there) return over(a, "done", "Done. It's on your profile.");
  const old = Date.now() - (a.sentAt ?? a.yesAt ?? a.createdAt).getTime() > SIGN_MS;
  // It is being made this very moment.
  if (a.sentAt && !old) return still(a);
  if (old || told.gaveUp) return over(a, "failed", "That didn't post. Try again.");
  return { action: a, job: { do: "post", action: a.id, body }, said: null };
}

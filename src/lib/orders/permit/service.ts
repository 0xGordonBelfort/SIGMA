// Spot orders: the permission itself. What each wallet's list is to hold for its
// owner's orders, asked of their browser, sent on to Privy, and SEEN to be there
// before a single order is filled on the strength of it. Pure but for its seams
// (ports.ts). permit/service.check.ts runs it.
//
// ── WHAT AN OWNER'S BROWSER DOES HERE ──
//   on    its owner agrees that their orders fill by themselves. Nothing is asked
//         of Privy, and no key is put on any wallet, before that.
//   ask   what is there to sign now? Asked once a visit, and after anything that
//         changes what is needed: an order placed, changed, taken down or filled.
//   give  a list, signed: it is sent on, and looked for.
//   off   they no longer agree. Nothing is made on any of their wallets from that
//         moment, whatever becomes of the key, which their browser takes off next.
//
// ── WHO FILLS AN ORDER ──
// An order is placed as its OWNER'S to fill. It is made one that fills by itself
// when the list that was seen holds what it needs, and its owner's again when it
// does not (`fit`). So where anything here goes wrong, or takes its time, orders
// are what they are without it: their owner is told, and slides.
//
// ── ONE LIST, WRITTEN WHOLE ──
// A list that is being sent on holds up the next one until Privy have answered,
// or until its time is over: one that was only late must not land on top of a
// newer one. Where their answer was lost, the list itself says what became of it
// (`heard`), and nothing newer is asked for before it has. (It can: what is there
// already is never sent.)

import { PERMIT_ASK_MS } from "../constants";
import { isLive } from "../types";
import type { OrderRecord } from "../types";
import type { PermitBook } from "../hand/ports";
import { doesNow, grantOf, grantedTo, listFor, stillRight, type Askable } from "./grants";
import { networkOf } from "./places";
import type { CoinSaid, PermitDeps, PermitRow, PrivyDoor, PrivyWallet } from "./ports";
import { RULES_VERSION, rulesOf, sameList } from "./rules";
import type { Grant, PermitAnswer, PermitChain, PermitGiven, PermitState, PermitToSign, PermitWallet } from "./types";

/** A key that has just been put on a wallet may not be shown there at once. */
const LOOK_AGAIN_MS = 1_000;

const CHAINS: readonly PermitChain[] = ["robinhood", "solana"];
const sameWallet = (a: PermitWallet, b: PermitWallet) => a.chain === b.chain && a.network === b.network && a.address === b.address;
/** As the coin reader names what it was asked (ports.ts `CoinReader`). */
const coinOf = (order: Pick<OrderRecord, "chain" | "address">) => `${order.chain}:${order.address}`;

/** The wallet that an order trades from, as a permission names one. Null: none
 *  can be given for it (a stock is paid for from the balance). */
function walletOf(order: Pick<OrderRecord, "assetKind" | "chain" | "wallet">): PermitWallet | null {
  const chain = CHAINS.find((c) => c === order.chain);
  if (order.assetKind !== "launch" || !chain || order.wallet === null) return null;
  return { chain, network: networkOf(chain), address: order.wallet };
}

/** Has it been seen that this wallet's list allows this key what `grants` says? */
const seen = (row: PermitRow, signerId: string): row is PermitRow & { grants: Grant[]; walletId: string; listId: string } =>
  row.offAt === null && row.verifiedAt !== null && row.signerId === signerId && row.rulesVersion === RULES_VERSION && row.grants !== null && row.walletId !== null && row.listId !== null;

/** Sigma's own key on this wallet: held to this list, or to one it had before.
 *  (Somebody else's is none of ours.) */
function keyOn(wallet: PrivyWallet, listId: string, signerId: string): PermitToSign["key"] {
  const ours = wallet.signers.filter((s) => s.id === signerId || s.lists.includes(listId));
  if (ours.length === 0) return "add";
  const [is] = ours;
  return ours.length === 1 && is.id === signerId && is.lists.length === 1 && is.lists[0] === listId ? "there" : "replace";
}

export interface PermitService {
  /** `version`: the rules that the browser was built with (`RULES_VERSION`). One
   *  that has older ones is asked for nothing: what it signs is not what would be
   *  sent on. `keys` (types.ts `PermitRequest`): what was seen of the keys is looked
   *  at again. */
  ask(userId: string, version: number, keys?: boolean): Promise<PermitAnswer>;
  /** `askedAt`: when its owner said so, by the server's clock; null: now. A yes that
   *  arrives after a no that was said later changes nothing. */
  on(userId: string, version: number, askedAt?: number | null): Promise<PermitAnswer>;
  off(userId: string, askedAt?: number | null): Promise<PermitAnswer>;
  give(userId: string, askId: string, signature: string): Promise<PermitGiven>;
  /** For the hand (hand/ports.ts). */
  book: PermitBook;
}

export function createPermitService(deps: PermitDeps): PermitService {
  const { store, owner } = deps;
  const doorNow = (): PrivyDoor | null => (deps.on() ? deps.door() : null);
  const networks = () => CHAINS.map((chain) => ({ chain, network: networkOf(chain) }));
  const says = (state: PermitState, its: Partial<PermitAnswer> = {}): PermitAnswer => ({ state, wallets: [], sign: [], remove: [], later: false, ...its });
  const saidAt = (askedAt: number | null) => Math.min(deps.now(), askedAt ?? Number.POSITIVE_INFINITY);

  /** The live orders that a permission can be given for: the account's, or those of
   *  them that trade from this wallet. */
  const ordersOf = async (userId: string, from: PermitWallet | null = null) =>
    (await owner.orders(userId)).filter((o) => {
      const its = isLive(o.status) ? walletOf(o) : null;
      return its !== null && (from === null || sameWallet(its, from));
    });

  /** Each order is filled by whoever can fill it, going by what has been seen on its
   *  wallet's list, and by what its coin is now where that has been read (`said`). */
  async function fit(
    userId: string,
    orders: readonly OrderRecord[],
    rows: readonly PermitRow[],
    signerId: string | null,
    said: ReadonlyMap<string, CoinSaid> = new Map()
  ): Promise<void> {
    const now = deps.now();
    const does = (grant: Grant | null, o: OrderRecord) => {
      const coin = said.get(coinOf(o));
      return grant !== null && (!coin || (coin.ok ? doesNow(grant, o, coin.facts, now) : coin.why !== "not-ours"));
    };
    const held = (o: OrderRecord, by: readonly PermitRow[]) =>
      signerId !== null && by.some((r) => sameWallet(r.wallet, walletOf(o) as PermitWallet) && seen(r, signerId) && does(grantOf(r.grants, o, now), o));
    const hand = async (its: readonly OrderRecord[], from: OrderRecord["executor"], to: OrderRecord["executor"]) =>
      void (its.length > 0 && (await owner.handTo(userId, its.map((o) => o.id), from, to, now)));
    const its = (from: OrderRecord["executor"], is: boolean) => orders.filter((o) => o.executor === from && held(o, rows) === is);

    await hand(its("signer", false), "signer", "notify");
    // (Nor does one that was handed back for this once fill by itself another time.)
    await hand(its("handed", false), "handed", "notify");
    const by = its("notify", true);
    if (by.length === 0) return;
    await hand(by, "notify", "signer");
    // Turned off, or doubted, since it was read? Whoever did that has seen these
    // orders as they were before.
    const then = await store.ofAccount(userId, networks());
    await hand(by.filter((o) => !held(o, then)), "signer", "notify");
  }

  // ─────────────────────────── what is there to sign? ───────────────────────────

  async function ask(userId: string, version: number, keys = false): Promise<PermitAnswer> {
    const door = doorNow();
    const wallets = door ? (await owner.wallets(userId)).filter((w) => deps.places(w.chain) !== null) : [];
    if (!door || wallets.length === 0) return says("none");
    let rows = await store.ofAccount(userId, networks());
    if (rows.length === 0) return says("new", { wallets });
    const off = () => rows.some((r) => r.offAt !== null);
    const missing = wallets.filter((w) => !rows.some((r) => sameWallet(r.wallet, w)));
    if (missing.length > 0 && !off()) {
      await store.add(userId, missing);
      rows = await store.ofAccount(userId, networks());
    }
    if (off()) {
      // (Whatever a look that was under way as they said so has written since.)
      await fit(userId, await ordersOf(userId), [], null);
      return says("off", { wallets, ...(await stillOn(door, rows)) });
    }
    const sent = rows.filter((r) => r.ask !== null && r.ask.takenAt !== null);
    const held = keys ? rows.filter((r) => seen(r, door.signerId)) : [];
    let unheard = false;
    if (sent.length + held.length > 0) {
      await Promise.all([
        ...sent.map((r) => heard(door, r)),
        ...held.map(async (r) => {
          const is = await keyIsOn(door, r.wallet, r.listId as string);
          if (is === null) unheard = true;
          if (is === false) await store.doubt(r.id, r.verifiedAt);
        }),
      ]);
      rows = await store.ofAccount(userId, networks());
    }

    const orders = await ordersOf(userId);
    const its = (w: PermitWallet) => orders.filter((o) => sameWallet(walletOf(o) as PermitWallet, w));
    const asked = wallets.flatMap(its);
    const said = asked.length === 0 ? new Map<string, CoinSaid>() : await deps.coins.read(asked.map((o) => ({ chain: o.chain as PermitChain, address: o.address })));
    await fit(userId, orders, rows, door.signerId, said);
    const each = await Promise.all(
      wallets.map(async (wallet): Promise<ToDo> => {
        const row = rows.find((r) => sameWallet(r.wallet, wallet));
        return row ? toSign(door, row, its(wallet), said, version) : { later: true };
      })
    );
    if (each.some((e) => e.changed)) await fit(userId, await ordersOf(userId), await store.ofAccount(userId, networks()), door.signerId, said);
    return says("on", {
      wallets: wallets.filter((_, i) => !each[i].cannot),
      sign: each.flatMap((e) => (e.sign ? [e.sign] : [])),
      later: unheard || each.some((e) => e.later === true),
    });
  }

  /** A list was sent on, and nobody has said yet what became of it. If it is there,
   *  it is (and once more would change nothing). If not, it can still land until its
   *  time is over; then what was there before counts again, where it is. */
  async function heard(door: PrivyDoor, row: PermitRow): Promise<void> {
    const { id, wallet, listId, ask: one } = row;
    const places = deps.places(wallet.chain);
    if (one === null || listId === null || places === null) return;
    const is = await door.list(listId);
    if (!is.ok) return;
    const holds = (grants: Grant[] | null) => grants !== null && sameList(is.value?.rules, rulesOf(wallet, places, grants));
    if (row.signerId === door.signerId && holds(one.grants)) return void (await isThere(door, row, one.id));
    if (one.expiresAt > deps.now()) return;
    if (!holds(row.grants)) await store.doubt(id, row.verifiedAt);
    await store.dropAsk(id, one.id, deps.now());
  }

  /** `changed`: what is known of it is not what it was as this look began. */
  type ToDo = { sign?: PermitToSign; changed?: boolean; cannot?: true; later?: boolean };

  /** What one wallet's list is to hold for these orders, if that is not what is
   *  there. */
  async function toSign(door: PrivyDoor, row: PermitRow, orders: readonly OrderRecord[], said: ReadonlyMap<string, CoinSaid>, version: number): Promise<ToDo> {
    const { wallet, listId: was } = row;
    const places = deps.places(wallet.chain);
    if (places === null) return {};
    // (One that was sent on, and that nobody can say anything of yet.)
    if (row.ask !== null && row.ask.takenAt !== null) return { later: true };
    const now = deps.now();
    const has = seen(row, door.signerId) ? row.grants : null;
    const readable: Askable[] = [];
    const stays: Grant[] = [];
    let later = false;
    for (const order of orders) {
      const is = said.get(coinOf(order));
      if (is?.ok) readable.push({ order, facts: is.facts });
      else if (is?.why !== "not-ours") {
        // Nobody can say what it needs now: it keeps what it has.
        later = true;
        for (const g of has ?? []) if (g.order === grantedTo(order) && !stays.includes(g)) stays.push(g);
      }
    }
    const { grants } = listFor(wallet, places, readable, now, stays);
    if (has !== null && stillRight(has, grants, now)) return { later };
    if (grants.length === 0 && (was === null || row.signerId === null)) return { later };
    if (version !== RULES_VERSION) return { later: true };

    const [at, there] = await Promise.all([door.walletAt(wallet.address), was === null ? null : door.list(was)]);
    if (!at.ok || (there !== null && !there.ok)) return { later: true };
    const { value: its } = at;
    if (its === null || its.ownerId === null) return { cannot: true, later };
    // (Its owner's, and nobody else's: that is what makes it theirs to write.)
    let listId = was !== null && there?.value?.ownerId === its.ownerId && row.walletId === its.id ? was : null;
    const key = listId === null ? "add" : keyOn(its, listId, door.signerId);
    // (What was seen there is not there any more, and nothing is made on it.)
    const changed = has !== null && key !== "there";
    if (changed) await store.doubt(row.id, row.verifiedAt);
    if (grants.length === 0 && key === "add") {
      // Nothing is allowed there, and nothing needs to be.
      return { changed, later: !(await store.signerGone(row.id, deps.now())) || later };
    }
    if (listId === null) {
      const made = await door.newList(wallet.chain, its.ownerId, ["sigma-orders", row.id, its.ownerId, ...(was === null ? [] : [was])].join("-"));
      if (!made.ok) return { changed, later: true };
      listId = made.value;
    }
    if (listId !== was || row.walletId !== its.id || row.signerId !== door.signerId) {
      if (!(await store.setList(row.id, was, { walletId: its.id, listId, signerId: door.signerId }, deps.now()))) return { changed, later: true };
    }
    const one = { id: deps.newId(), grants, expiresAt: deps.now() + PERMIT_ASK_MS };
    // (Another one is being sent on, and could still land.)
    if (!(await store.setAsk(row.id, one, deps.now()))) return { changed, later: true };
    const rules = rulesOf(wallet, places, grants);
    if (key === "there" && sameList(there?.value?.rules, rules)) {
      // It says just that already: one order took the place of another like it. (Seen
      // once more, from where nothing else can be sent on meanwhile.)
      const mine = await store.takeAsk(row.id, one.id, deps.now());
      const is = mine && (await door.list(listId));
      if (mine && is && is.ok && sameList(is.value?.rules, rules)) return { changed: true, later: (await isThere(door, mine, one.id)) !== "yes" || later };
      await store.dropAsk(row.id, one.id, deps.now());
      return { later: true };
    }
    return { changed, later, sign: { askId: one.id, wallet, listId, signerId: door.signerId, grants, expiresAt: one.expiresAt, key: keyOn(its, listId, door.signerId) } };
  }

  // ─────────────────────────── a list, signed ───────────────────────────

  async function give(userId: string, askId: string, signature: string): Promise<PermitGiven> {
    const door = doorNow();
    if (!door) return "later";
    const its = (await store.ofAccount(userId, networks())).find((r) => r.ask?.id === askId);
    const row = its ? await store.takeAsk(its.id, askId, deps.now()) : null;
    const places = row && deps.places(row.wallet.chain);
    if (!row?.ask || row.listId === null || !places) return "ask-again";

    // The very same rules, made here from what was kept: a signature over any
    // other ones is not one that Privy take.
    const rules = rulesOf(row.wallet, places, row.ask.grants);
    const was = await door.list(row.listId);
    if (!was.ok) {
      // (Nothing has been sent.)
      await store.dropAsk(row.id, askId, deps.now());
      return "later";
    }
    const same = sameList(was.value?.rules, rules);
    // (A page that saw them there from before may have taken this one for done since,
    // and something newer may be there by now: this is not put on top of it.)
    if (!same && (await store.ofWallet(userId, row.wallet))?.ask?.id !== askId) return "ask-again";
    const put = same || (await door.writeList(row.listId, rules, signature, row.ask.expiresAt));
    if (put !== true && !put.ok) {
      if (put.trouble !== "later") {
        await store.dropAsk(row.id, askId, deps.now());
        return "refused";
      }
      // Their answer was lost. Is it there all the same? (If not, it still may be
      // before its time is over: this ask holds up the next one until then.)
      const there = await door.list(row.listId);
      if (!there.ok || !sameList(there.value?.rules, rules)) return "later";
    }
    const is = await isThere(door, row, askId);
    if (is === "overtaken") return "ask-again";
    // (Its own wallet's only. Whether another one's coins still trade where its list
    // says is not known here.)
    await fit(userId, await ordersOf(userId, row.wallet), await store.ofAccount(userId, networks()), door.signerId);
    return is === "yes" ? "done" : "later";
  }

  /** This list is there now: is the key as well? `row`: as it was before. It is
   *  written down as seen FIRST, and the key is looked for after that: a page that
   *  takes it off has the keys looked at once it has (`keys`), and finds it written
   *  down by then. So whichever of the two comes second sees what the other has done. */
  async function isThere(door: PrivyDoor, row: PermitRow, askId: string): Promise<"yes" | "no" | "overtaken"> {
    const now = deps.now();
    if (row.signerId !== door.signerId) {
      // Sigma's key was changed since this began, and this list is written down for the
      // other one. What was seen there before is not what is there now either.
      await store.doubt(row.id, row.verifiedAt);
      await store.dropAsk(row.id, askId, now);
      return "overtaken";
    }
    if (!(await store.verified(row.id, askId, RULES_VERSION, now))) return "overtaken";
    const on = await keyIsOn(door, row.wallet, row.listId as string);
    // (Nobody can say: where it has been seen before, that still holds.)
    if (on ?? seen(row, door.signerId)) return "yes";
    await store.doubt(row.id, now);
    return "no";
  }

  /** Null: they did not say. That is not "no": the key may well be there. */
  async function keyIsOn(door: PrivyDoor, wallet: PermitWallet, listId: string): Promise<boolean | null> {
    let is: boolean | null = null;
    for (let i = 0; i < 2; i += 1) {
      if (i > 0) await deps.sleep(LOOK_AGAIN_MS);
      const at = await door.walletAt(wallet.address);
      is = at.ok ? at.value !== null && keyOn(at.value, listId, door.signerId) === "there" : null;
      if (is) return true;
    }
    return is;
  }

  // ─────────────────────────── on, and off ───────────────────────────

  /** Which of these wallets still carry Sigma's key? Every one that ever had a list
   *  is looked at, each time: a page can put a key on long after it was asked to. */
  async function stillOn(door: PrivyDoor | null, rows: readonly PermitRow[]): Promise<Pick<PermitAnswer, "remove" | "later">> {
    if (door === null) {
      const maybe = rows.filter((r) => r.signerId !== null);
      return { remove: maybe.map((r) => r.wallet), later: maybe.length > 0 };
    }
    let later = false;
    const remove = await Promise.all(
      rows.filter((r) => r.listId !== null).map(async ({ id, wallet, listId, signerId }) => {
        const at = await door.walletAt(wallet.address);
        if (at.ok && at.value !== null && keyOn(at.value, listId ?? "", signerId ?? door.signerId) !== "add") {
          // (A page that was slow has put it back. It is looked for until it is gone.)
          if (signerId === null && !(await store.setList(id, listId, { walletId: at.value.id, listId: listId as string, signerId: door.signerId }, deps.now()))) later = true;
          return [wallet];
        }
        if (!at.ok || (signerId !== null && !(await store.signerGone(id, deps.now())))) later = true;
        return [];
      })
    );
    return { remove: remove.flat(), later };
  }

  return {
    ask,

    async on(userId, version, askedAt = null) {
      const wallets = doorNow() ? (await owner.wallets(userId)).filter((w) => deps.places(w.chain) !== null) : [];
      const were = wallets.length > 0 ? await store.ofAccount(userId, networks()) : [];
      const all = [...wallets, ...were.map((r) => r.wallet).filter((w) => !wallets.some((x) => sameWallet(x, w)))];
      if (all.length > 0) await store.allow(userId, all, saidAt(askedAt));
      return ask(userId, version);
    },

    async off(userId, askedAt = null) {
      const at = saidAt(askedAt);
      const turn = async (its: readonly PermitWallet[]) => {
        if (its.length === 0) return;
        await store.turnOff(userId, its, at);
        await fit(userId, await ordersOf(userId), [], null);
      };
      // (Whatever is switched off by then, and whatever cannot be read: what was
      // given is off first.)
      const were = (await store.ofAccount(userId, networks())).map((r) => r.wallet);
      await turn(were);
      const wallets = await owner.wallets(userId);
      const more = wallets.filter((w) => !were.some((x) => sameWallet(x, w)));
      await turn(more);
      if (were.length + more.length === 0) return says("none");
      return says("off", { wallets, ...(await stillOn(doorNow(), await store.ofAccount(userId, networks()))) });
    },

    give,

    book: {
      async of(order, now) {
        const door = doorNow();
        const wallet = walletOf(order);
        const row = door && wallet && (await store.ofWallet(order.userId, wallet));
        if (!door || !row || !seen(row, door.signerId)) return null;
        const grant = grantOf(row.grants, order, now);
        return grant && { id: row.id, wallet: row.wallet, walletId: row.walletId, grant, seenAt: row.verifiedAt as number };
      },

      async refused(order, permit) {
        const door = doorNow();
        const row = await store.ofWallet(order.userId, permit.wallet);
        const places = deps.places(permit.wallet.chain);
        if (!door || !row || !places || !seen(row, door.signerId)) return "gone";
        // (It has been seen anew since: the next try goes by that.)
        if (row.verifiedAt !== permit.seenAt) return "later";
        const [at, is] = await Promise.all([door.walletAt(row.wallet.address), door.list(row.listId)]);
        if (!at.ok || !is.ok) return "later";
        const key = at.value !== null && keyOn(at.value, row.listId, door.signerId) === "there";
        if (key && sameList(is.value?.rules, rulesOf(row.wallet, places, row.grants))) return "stands";
        // None of the orders that stand on it fills by itself until it is seen again.
        await store.doubt(row.id, row.verifiedAt);
        await fit(order.userId, await ordersOf(order.userId, row.wallet), await store.ofAccount(order.userId, networks()), door.signerId);
        return "gone";
      },
    },
  };
}

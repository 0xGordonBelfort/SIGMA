// Self-check for the permission itself: the server's side of it (service.ts) over
// the table kept in memory (memory.ts) and a Privy that is a script in this file;
// and, in the stories, the owner's pages as well (browser.ts), over a wallet kit
// that is another script.
// Run:
//   npx tsx src/lib/orders/permit/service.check.ts            every scene, then the seeded stories
//   npx tsx src/lib/orders/permit/service.check.ts 1234       only the story of seed 1234, told line by line
//   PERMIT_RUNS=20 npx tsx src/lib/orders/permit/service.check.ts   ... with twenty times as many stories
// Pure: no network, no database, no key, and time is a clock moved by hand.
//
// What must hold whatever happens is in `holds`:
//   • an order fills by itself only on what was SEEN at Privy, and what was seen is
//     still what is there: no older list ever lands on top of a newer one;
//   • a list belongs to its wallet's owner, and in the end there is one key of
//     Sigma's to a wallet, or none;
//   • off is off at once: nothing can be traded on from the moment it is said.
import { isDeepStrictEqual } from "node:util";
import { Keypair } from "@solana/web3.js";
import type { Permit } from "../hand/ports";
import type { OrderRecord } from "../types";
import type { PermitPage } from "./browser";
import type { CoinSaid, PermitDeps, PermitRow, PrivyDoor, PrivyWallet, Said } from "./ports";
import type { PermitAnswer, PermitChain, PermitPlaces, PermitRule, PermitToSign, PermitWallet } from "./types";

process.env.NEXT_PUBLIC_SOLANA_NETWORK = "devnet";

let pass = 0;
let fail = 0;
let last = "nothing";
let finished = false;
process.on("exit", () => {
  if (finished) return;
  console.error(`FAIL the check stopped in the middle, after: ${last}`);
  process.exitCode = 1;
});
const show = (v: unknown) => JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? `${x}n` : x));
function check(name: string, ok: boolean, detail: unknown = "") {
  last = name;
  if (ok) pass += 1;
  else {
    fail += 1;
    if (fail < 25) console.error(`FAIL ${name}${detail === "" ? "" : `: ${(typeof detail === "string" ? detail : show(detail)).slice(0, 1_200)}`}`);
  }
}
const eq = (a: unknown, b: unknown) => isDeepStrictEqual(a, b);

const T0 = Date.UTC(2026, 11, 29, 12, 0, 0);
const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const PLACES: Record<PermitChain, PermitPlaces> = {
  solana: { curve: "NLLtPSqZ5Tc1PJ3uZmATojJuDj74GetdkkYbioSigma", dex: "dwxaow2gx8FP9XyYtqviqGiF3HpWdpcbvrKZcESigma" },
  robinhood: { curve: "0x00000000000000000000000000000000000000c1", dex: null },
};
/** Addresses of nobody's: their keys are thrown away as they are made. */
const someone = () => Keypair.generate().publicKey.toBase58();
const MEME = { chain: "solana" as const, address: someone() };
const GRAD = { chain: "solana" as const, address: someone() };
const HOOD = { chain: "robinhood" as const, address: "0x00000000000000000000000000000000000000aa" };
type Coin = typeof MEME | typeof GRAD | typeof HOOD;
const COINS: Coin[] = [MEME, GRAD, HOOD];
const TOKEN_2022 = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";
const plain = (chain: PermitChain, over: Record<string, unknown> = {}): CoinSaid => ({
  ok: true,
  facts:
    chain === "solana"
      ? { decimals: 6, payDecimals: 9, payUsd: 200, curve: true, buys: true, pool: "dex", program: TOKEN_2022, ...over }
      : { decimals: 18, payDecimals: 18, payUsd: 4_000, curve: true, buys: true, pool: null, program: null, ...over },
});

async function main() {
  const { createPermitService } = await import("./service");
  const { createPermitPage } = await import("./browser");
  const { createMemoryPermitStore } = await import("./memory");
  const { networkOf } = await import("./places");
  const { NOTHING, RULES_VERSION, rulesOf } = await import("./rules");
  const { PERMIT_ASK_MS, PERMIT_COIN_FALL, PERMIT_LASTS_MS, PERMIT_RENEW_AFTER_MS } = await import("../constants");

  type Service = ReturnType<typeof createPermitService>;

  /** What the owner's own key gives over one list, as Privy would read it. */
  const signed = (ownerId: string, listId: string, rules: readonly PermitRule[], expiry: number) => JSON.stringify([ownerId, listId, rules, expiry]);

  // ─────────────────────────── the world ───────────────────────────

  /** What becomes of one call to Privy. */
  type Luck = null | "down" | "lost" | { trouble: Extract<Said<never>, { ok: false }>["trouble"]; said: string };

  function world() {
    const clock = { now: T0 };
    const store = createMemoryPermitStore();
    const orders: OrderRecord[] = [];
    const wrong: string[] = [];
    /** For a story that is told. */
    const heard: { tell: (...what: unknown[]) => void } = { tell: () => {} };
    let ids = 0;
    const id = (what: string) => `${what}-${(ids += 1)}`;
    const wallets = new Map<string, PermitWallet[]>();
    const privy = {
      wallets: new Map<string, PrivyWallet>(),
      lists: new Map<string, { ownerId: string; rules: readonly PermitRule[] }>(),
      byKey: new Map<string, string>(),
      calls: [] as string[],
      /** How long a call takes, there and back. (Nothing, in a scene.) */
      way: (async () => {}) as (call?: string) => Promise<void>,
      luck: (() => null) as (call: string) => Luck,
      /** A list whose answer was lost: how it lands after all, if it does. */
      late: null as null | ((land: () => void) => void),
    };
    const settings = { on: true, signerId: "sigma-1", keySet: true };
    const coins = new Map<string, CoinSaid>(COINS.map((c) => [`${c.chain}:${c.address}`, plain(c.chain)]));
    const read = { coins: 0, orders: 0 };
    /** What happens right before the database is asked something. */
    const before = { wallets: async () => {}, hand: (async () => {}) as (to: OrderRecord["executor"]) => Promise<void> };

    function door(): PrivyDoor {
      const signerId = settings.signerId;
      async function call<T>(name: string, work: () => Said<T>): Promise<Said<T>> {
        privy.calls.push(name);
        await privy.way(name);
        const luck = privy.luck(name);
        if (luck === "down") return { ok: false, trouble: "later", said: "no answer" };
        if (luck !== null && luck !== "lost") return { ok: false, ...luck };
        const did = work();
        await privy.way();
        return luck === "lost" ? { ok: false, trouble: "later", said: "timeout" } : did;
      }
      return {
        signerId,
        itsOwn: async () => ({ ok: true, value: true }),
        walletAt: (address) => call("walletAt", () => ({ ok: true, value: structuredClone(privy.wallets.get(address) ?? null) })),
        newList: (chain, ownerId, key) =>
          call("newList", () => {
            const had = privy.byKey.get(key);
            if (had !== undefined) return { ok: true, value: had };
            const listId = `${chain}-${id("list")}`;
            privy.lists.set(listId, { ownerId, rules: [NOTHING] });
            privy.byKey.set(key, listId);
            return { ok: true, value: listId };
          }),
        async writeList(listId, rules, signature, expiry) {
          privy.calls.push("writeList");
          await privy.way();
          const land = (): Said<unknown> => {
            const list = privy.lists.get(listId);
            if (!list || clock.now >= expiry) return { ok: false, trouble: "no-right", said: "request_expired" };
            if (signature !== signed(list.ownerId, listId, rules, expiry)) return { ok: false, trouble: "no-right", said: "zero_correct_authorization_signatures" };
            list.rules = structuredClone(rules);
            heard.tell("   ", listId, "is written:", rules.map((r) => r.name).join(" | "));
            return { ok: true, value: list.rules };
          };
          const luck = privy.luck("writeList");
          if (luck === "down") {
            // (Nobody knows whether it got there: it may still.)
            privy.late?.(() => void land());
            return { ok: false, trouble: "later", said: "timeout" };
          }
          if (luck !== null && luck !== "lost") return { ok: false, ...luck };
          const did = land();
          await privy.way();
          return luck === "lost" ? { ok: false, trouble: "later", said: "timeout" } : did;
        },
        list: (listId) =>
          call("list", () => {
            const list = privy.lists.get(listId);
            // (They give every rule a name of its own.)
            return { ok: true, value: list ? { ownerId: list.ownerId, rules: list.rules.map((r, i) => ({ id: `r${i}`, ...r })) } : null };
          }),
        signSolana: () => Promise.reject(new Error("nothing is signed here")),
        signRobinhood: () => Promise.reject(new Error("nothing is signed here")),
      };
    }

    // (One whose end date has come is ended by the watcher, within a minute.)
    const isLive = (o: OrderRecord) => ["open", "triggered", "filling"].includes(o.status) && (o.expiresAt === null || o.expiresAt > clock.now);
    const deps: PermitDeps = {
      on: () => settings.on,
      door: () => (settings.keySet ? door() : null),
      store,
      coins: {
        async read(asked) {
          read.coins += 1;
          await privy.way();
          return new Map(asked.map((c) => [`${c.chain}:${c.address}`, coins.get(`${c.chain}:${c.address}`) ?? { ok: false, why: "unread", said: "?" }]));
        },
      },
      owner: {
        async wallets(user) {
          await before.wallets();
          return structuredClone(wallets.get(user) ?? []);
        },
        orders: async (user) => {
          read.orders += 1;
          return structuredClone(orders.filter((o) => o.userId === user && isLive(o)));
        },
        async handTo(user, its, from, to) {
          await before.hand(to);
          const those = orders.filter((o) => o.userId === user && its.includes(o.id) && isLive(o) && o.executor === from);
          for (const o of those) o.executor = to;
          return those.length;
        },
      },
      places: (chain) => PLACES[chain],
      now: () => clock.now,
      newId: () => id("ask"),
      sleep: async (ms) => {
        clock.now += ms;
      },
    };
    const svc: Service = createPermitService(deps);

    /** An account whose wallets Privy keep in the way that is needed. */
    function account(user: string, over: { chains?: PermitChain[]; owned?: boolean; known?: boolean } = {}) {
      const its = (over.chains ?? ["solana", "robinhood"]).map((chain): PermitWallet => ({
        chain,
        network: networkOf(chain),
        address: chain === "solana" ? someone() : `0x${(privy.wallets.size + 1).toString(16).padStart(40, "0")}`,
      }));
      wallets.set(user, its);
      for (const w of its) {
        if (over.known !== false) privy.wallets.set(w.address, { id: id("wallet"), ownerId: over.owned === false ? null : `owner-of-${user}`, signers: [] });
      }
      return its;
    }
    function order(user: string, coin: Coin, kind: OrderRecord["kind"], over: Partial<OrderRecord> = {}): OrderRecord {
      const o = {
        id: id("order"),
        userId: user,
        parentId: null,
        assetKind: "launch",
        chain: coin.chain,
        address: coin.address,
        wallet: wallets.get(user)?.find((w) => w.chain === coin.chain)?.address ?? null,
        kind,
        status: "open",
        executor: "notify",
        levelUsd: 0.01,
        sizeUsd: kind === "limit-buy" ? 100 : null,
        // (Of a coin that was at its usual price as the order was placed.)
        payMostRaw: kind !== "limit-buy" ? null : coin.chain === "solana" ? 500_000_000n : 25_000_000_000_000_000n,
        sizeTokens: null,
        sizePct: kind === "limit-buy" ? null : 100,
        tpPct: null,
        slPct: null,
        expiresAt: null,
        createdAt: clock.now,
        ...over,
      } as OrderRecord;
      orders.push(o);
      return o;
    }
    /** Its row in the table. */
    const row = (wallet: PermitWallet): PermitRow => {
      const r = store.rows.find((x) => x.wallet.address === wallet.address);
      if (!r) throw new Error("there is no row");
      return r;
    };
    const quiet = () => {
      const from = privy.calls.length;
      return () => privy.calls.slice(from);
    };
    return { clock, store, orders, wrong, heard, privy, settings, coins, read, before, wallets, svc, account, order, row, quiet, isLive };
  }
  type World = ReturnType<typeof world>;

  /** What an owner's browser does with one wallet's list: the key first, where it
   *  is not there, and then its signature. */
  function putKey(w: World, s: PermitToSign) {
    const at = w.privy.wallets.get(s.wallet.address) as PrivyWallet;
    if (s.key === "replace") at.signers = [];
    if (s.key !== "there") at.signers.push({ id: s.signerId, lists: [s.listId] });
  }
  const signs = (w: World, s: PermitToSign) => signed(w.privy.wallets.get(s.wallet.address)?.ownerId ?? "nobody", s.listId, rulesOf(s.wallet, PLACES[s.wallet.chain], s.grants), s.expiresAt);
  async function does(w: World, user: string, a: PermitAnswer): Promise<string[]> {
    const said: string[] = [];
    for (const s of a.sign) {
      putKey(w, s);
      said.push(await w.svc.give(user, s.askId, signs(w, s)));
    }
    return said;
  }
  /** Asks, and does what it is told, until there is nothing more. */
  async function browser(w: World, user: string): Promise<PermitAnswer> {
    let a = await w.svc.ask(user, RULES_VERSION);
    for (let i = 0; i < 5 && a.sign.length > 0; i += 1) {
      await does(w, user, a);
      a = await w.svc.ask(user, RULES_VERSION);
    }
    return a;
  }
  const by = (w: World, o: OrderRecord) => (w.orders.find((x) => x.id === o.id) as OrderRecord).executor;
  const holdsIt = async (w: World, o: OrderRecord) => (await w.svc.book.of(w.orders.find((x) => x.id === o.id) as OrderRecord, w.clock.now)) !== null;
  /** The orders that a list says something of. */
  const listed = (w: World, wallet: PermitWallet) => (w.row(wallet).grants ?? []).map((g) => `${g.order} ${g.side}`).sort();

  /** What must hold in any world, at any moment. `loose`: the wallets where somebody
   *  has just moved a key, and the server cannot know it. `busy`: who has a call
   *  under way. */
  async function holds(w: World, where: string, loose: (address: string) => boolean = () => false, busy: (user: string) => boolean = () => false): Promise<void> {
    const said = [...w.wrong];
    for (const r of w.store.rows) {
      const at = w.privy.wallets.get(r.wallet.address);
      const list = r.listId === null ? undefined : w.privy.lists.get(r.listId);
      if (list && at && list.ownerId !== at.ownerId) said.push(`${r.id}'s list is another's`);
      const ours = at?.signers.filter((s) => s.id.startsWith("sigma")) ?? [];
      for (const o of w.orders.filter((x) => x.wallet === r.wallet.address)) {
        const off = r.offAt !== null;
        const permit = await w.svc.book.of(o, w.clock.now);
        if (permit === null) continue;
        if (off) said.push(`${o.id} can be traded on, and it is off`);
        // (Or one that is being sent on, and holds everything up until it is known
        // what became of it.)
        const may = [r.grants ?? [], ...(r.ask?.takenAt != null ? [r.ask.grants] : [])];
        if (!may.some((g) => eq(list?.rules, rulesOf(r.wallet, PLACES[r.wallet.chain], g)))) said.push(`${r.id} (${r.listId}): what was seen (${(r.grants ?? []).map((g) => `${g.order}:${g.side}`).join()}${r.ask ? `, and ${r.ask.id}, taken ${r.ask.takenAt !== null}` : ""}) is not what is there (${list?.rules.map((x) => x.name).join(" | ")})`);
        // (Where it is not, Privy refuse the trade.)
        // (Or it has just been written down as seen, and its key is being looked for.)
        const looking = busy(r.userId) && w.clock.now - (r.verifiedAt as number) < 40_000;
        if (!loose(r.wallet.address) && !looking && !ours.some((s) => s.id === w.settings.signerId && eq(s.lists, [r.listId]))) said.push(`${r.id}: the key is not on the wallet`);
        if (permit.walletId !== at?.id) said.push(`${r.id}: another wallet's name`);
      }
    }
    // (In the middle of turning it off, what an order is called comes a moment after
    // what can be done with it.)
    for (const o of w.orders.filter((x) => w.isLive(x) && !busy(x.userId))) {
      const r = w.store.rows.find((x) => x.wallet.address === o.wallet);
      if (r?.offAt !== null && o.executor === "signer") said.push(`${o.id} fills by itself, and nobody said that it may`);
    }
    check(`${where}: everything that must hold does`, said.length === 0, said.slice(0, 4).join("; "));
  }
  async function scene(name: string, run: (w: World) => Promise<void>) {
    const w = world();
    try {
      await run(w);
      await holds(w, name);
    } catch (e) {
      fail += 1;
      console.error(`FAIL ${name}: the scene stopped: ${(e as Error).stack}`);
    }
  }

  const only = Number(process.argv[2]);
  if (Number.isInteger(only) && only > 0) await story(only, true);
  else {
    await scenes();
    await stories();
  }
  finished = true;
  console.log(`permission: ${pass} passed, ${fail} failed`);
  if (fail > 0) process.exit(1);

  // ─────────────────────────── the scenes ───────────────────────────

  async function scenes() {
    await scene("where it does not come up", async (w) => {
      w.account("ann");
      w.order("ann", MEME, "stop-loss");
      const none: PermitAnswer = { state: "none", wallets: [], sign: [], remove: [], later: false };
      w.settings.on = false;
      check("switched off, nobody is asked for anything", eq(await w.svc.ask("ann", RULES_VERSION), none) && eq(await w.svc.on("ann", RULES_VERSION), none));
      w.settings.on = true;
      w.settings.keySet = false;
      check("nor where there is no key", eq(await w.svc.ask("ann", RULES_VERSION), none) && eq(await w.svc.on("ann", RULES_VERSION), none));
      w.settings.keySet = true;
      w.wallets.set("bob", []);
      check("nor of an account with no wallet that Privy keep", eq(await w.svc.ask("bob", RULES_VERSION), none) && eq(await w.svc.on("bob", RULES_VERSION), none));
      check("nothing was asked of Privy, and nothing was written", w.privy.calls.length === 0 && w.store.rows.length === 0);
    });

    await scene("an account that has never been asked", async (w) => {
      const its = w.account("ann");
      const o = w.order("ann", MEME, "stop-loss");
      const a = await w.svc.ask("ann", RULES_VERSION);
      check("is one that can be, and is told from which wallets", eq(a, { state: "new", wallets: its, sign: [], remove: [], later: false }));
      check("... with nothing written, nothing asked of Privy and no key anywhere", w.store.rows.length === 0 && w.privy.calls.length === 0);
      check("its orders are its own to fill", by(w, o) === "notify" && !(await holdsIt(w, o)));
    });

    await scene("agreed to, and an order placed", async (w) => {
      const [sol, hood] = w.account("ann");
      const on = await w.svc.on("ann", RULES_VERSION);
      check("with no order there is nothing to sign, and no key is put on anything", eq(on, { state: "on", wallets: [sol, hood], sign: [], remove: [], later: false }) && w.privy.calls.length === 0, on);

      const buy = w.order("ann", MEME, "limit-buy", { tpPct: 50, slPct: -20 });
      const a = await w.svc.ask("ann", RULES_VERSION);
      check("one list to sign, for the wallet it trades from", a.sign.length === 1 && eq(a.sign[0].wallet, sol) && a.sign[0].key === "add" && a.sign[0].signerId === "sigma-1", a);
      check("... which holds what it may buy, and the sale of what it bought", eq(a.sign[0].grants.map((g) => [g.order, g.side]), [[buy.id, "buy"], [buy.id, "sell"]]));
      check("... to be signed within minutes", a.sign[0].expiresAt === w.clock.now + PERMIT_ASK_MS);
      check("until it is, the order is its owner's, and the list allows nothing", by(w, buy) === "notify" && eq(w.privy.lists.get(a.sign[0].listId)?.rules, [NOTHING]));
      check("signed, it is there", eq(await does(w, "ann", a), ["done"]));
      check("and the order fills by itself", by(w, buy) === "signer" && (await holdsIt(w, buy)));
      const permit = await w.svc.book.of(buy, w.clock.now);
      check("... on the wallet's own name at Privy and this order's own figures", permit?.walletId === w.privy.wallets.get(sol.address)?.id && permit?.grant.side === "buy" && permit.grant.order === buy.id);
      const tp = { ...buy, id: "its-tp", parentId: buy.id, kind: "take-profit" } as OrderRecord;
      check("so will its take profit, without another word of its owner's", (await w.svc.book.of(tp, w.clock.now))?.grant.side === "sell");

      const later = w.quiet();
      const again = await w.svc.ask("ann", RULES_VERSION);
      check("asked again, there is nothing to do, and Privy are not asked", again.sign.length === 0 && again.state === "on" && eq(later(), []));
      await holds(w, "one order");

      const stop = w.order("ann", HOOD, "stop-loss");
      const sell = w.order("ann", GRAD, "limit-sell", { sizeUsd: 50, sizePct: null });
      const two = await w.svc.ask("ann", RULES_VERSION);
      check("two more: a list for each wallet, each whole", two.sign.length === 2 && eq(two.sign.map((s) => s.grants.length), [3, 1]) && eq(two.sign.map((s) => s.key), ["there", "add"]), two.sign);
      check("while they are signed, the first still fills by itself", by(w, buy) === "signer" && (await holdsIt(w, buy)));
      await does(w, "ann", two);
      check("and then all of them do", [buy, stop, sell].every((o) => by(w, o) === "signer"));

      buy.status = "cancelled";
      await browser(w, "ann");
      check("one is taken down: the list is written without it", eq(listed(w, sol), [`${sell.id} sell`]) && by(w, sell) === "signer");
      sell.status = "filled";
      stop.status = "cancelled";
      const end = await browser(w, "ann");
      check("with none left, neither list allows anything", end.sign.length === 0 && [sol, hood].every((x) => eq(w.privy.lists.get(w.row(x).listId as string)?.rules, [NOTHING])));
      const quiet = w.quiet();
      await w.svc.ask("ann", RULES_VERSION);
      check("... and that is not asked for twice", eq(quiet(), []));
    });

    await scene("what it is that is kept up to date", async (w) => {
      const [sol] = w.account("ann");
      await w.svc.on("ann", RULES_VERSION);
      const tp = w.order("ann", MEME, "take-profit");
      const buy = w.order("ann", GRAD, "limit-buy");
      await browser(w, "ann");
      const first = w.row(sol).grants?.find((g) => g.order === tp.id)?.until as number;
      w.clock.now += PERMIT_RENEW_AFTER_MS - 2 * DAY;
      check("a permission is not asked for again every day", (await w.svc.ask("ann", RULES_VERSION)).sign.length === 0);
      w.clock.now += 3 * DAY;
      await browser(w, "ann");
      check("a take profit's is renewed as its owner comes by, for as long again", (w.row(sol).grants?.find((g) => g.order === tp.id)?.until as number) > first && by(w, tp) === "signer");
      const list = JSON.stringify(w.row(sol).grants);
      w.coins.set(`solana:${GRAD.address}`, plain("solana", { payUsd: 100 }));
      const cheap = await w.svc.ask("ann", RULES_VERSION);
      check("the chain's coin lost half its worth: what was set aside for a buy is too little for its list, and it is its owner's", cheap.sign.length === 0 && by(w, buy) === "notify", cheap);
      w.coins.set(`solana:${GRAD.address}`, plain("solana", { payUsd: 190 }));
      const again = await w.svc.ask("ann", RULES_VERSION);
      check("... and comes back: it fills by itself again, and nobody had to sign anything", again.sign.length === 0 && by(w, buy) === "signer" && JSON.stringify(w.row(sol).grants) === list, again);
      w.coins.set(`solana:${GRAD.address}`, plain("solana", { payUsd: 900 }));
      check("... or rises as far as it likes", (await w.svc.ask("ann", RULES_VERSION)).sign.length === 0 && by(w, buy) === "signer");
      w.clock.now += PERMIT_LASTS_MS + 2 * DAY;
      check("one whose owner has not been by for so long has ended", !(await holdsIt(w, tp)));
      const back = await w.svc.ask("ann", RULES_VERSION);
      check("... and they are told what is their own to fill, until they have signed", by(w, tp) === "notify" && back.sign.length === 1);
      await does(w, "ann", back);
      check("... and it fills by itself again", by(w, tp) === "signer");
    });

    await scene("a coin that changes, or cannot be read", async (w) => {
      const [, hood] = w.account("ann");
      await w.svc.on("ann", RULES_VERSION);
      const tp = w.order("ann", HOOD, "take-profit");
      const stop = w.order("ann", MEME, "stop-loss");
      await browser(w, "ann");
      w.coins.set(`robinhood:${HOOD.address}`, { ok: false, why: "unread", said: "the node" });
      const quiet = w.quiet();
      const a = await w.svc.ask("ann", RULES_VERSION);
      check("not read: it keeps what it has, and is asked again later", a.later && a.sign.length === 0 && by(w, tp) === "signer" && eq(quiet(), []));
      const more = w.order("ann", HOOD, "limit-buy");
      const b = await w.svc.ask("ann", RULES_VERSION);
      check("... and one that has nothing yet waits for it", b.later && b.sign.length === 0 && by(w, more) === "notify");
      // It left the launch market, for a pool of its own.
      w.coins.set(`robinhood:${HOOD.address}`, plain("robinhood", { curve: false, pool: "0x00000000000000000000000000000000000000b1" }));
      await browser(w, "ann");
      check("it moved: the list names where it trades now", w.row(hood).grants?.every((g) => g.pool === "0x00000000000000000000000000000000000000b1" && !g.curve) === true && by(w, more) === "signer");
      w.coins.set(`robinhood:${HOOD.address}`, { ok: false, why: "not-ours", said: "paired-market" });
      await browser(w, "ann");
      check("one that Sigma cannot trade by itself is its owner's", by(w, tp) === "notify" && by(w, more) === "notify" && eq(listed(w, hood), []));
      check("... and another coin's order is none the worse", by(w, stop) === "signer");
      w.coins.set(`solana:${GRAD.address}`, plain("solana", { buys: false }));
      const listedBuy = w.order("ann", GRAD, "limit-buy");
      const listedSell = w.order("ann", GRAD, "limit-sell");
      await browser(w, "ann");
      check("a launch that asks its buyers for proof: it sells by itself, and does not buy", by(w, listedBuy) === "notify" && by(w, listedSell) === "signer");
    });

    await scene("a list that was made by other rules than these", async (w) => {
      const [sol] = w.account("ann");
      await w.svc.on("ann", RULES_VERSION);
      const stop = w.order("ann", MEME, "stop-loss");
      await browser(w, "ann");
      check("(it fills by itself)", by(w, stop) === "signer" && (await holdsIt(w, stop)));
      w.row(sol).rulesVersion = RULES_VERSION - 1;
      check("nothing is made on it", !(await holdsIt(w, stop)));
      await browser(w, "ann");
      check("... until it has been looked at by these", (await holdsIt(w, stop)) && by(w, stop) === "signer" && w.row(sol).rulesVersion === RULES_VERSION);
    });

    await scene("another page writes the list between two looks at it", async (w) => {
      const [sol] = w.account("ann");
      await w.svc.on("ann", RULES_VERSION);
      const first = w.order("ann", MEME, "stop-loss");
      await browser(w, "ann");
      first.status = "cancelled";
      const second = w.order("ann", MEME, "stop-loss");
      let third: OrderRecord | null = null;
      let times = 0;
      w.privy.way = async () => {
        if (w.privy.calls.at(-1) !== "list" || (times += 1) !== 2) return;
        w.privy.way = async () => {};
        third = w.order("ann", GRAD, "stop-loss");
        await browser(w, "ann");
      };
      await w.svc.ask("ann", RULES_VERSION);
      check("(it did)", third !== null && listed(w, sol).length === 2, listed(w, sol));
      await holds(w, "written in between");
      await browser(w, "ann");
      check("both fill by themselves in the end", by(w, second) === "signer" && by(w, third as unknown as OrderRecord) === "signer");
    });

    await scene("turned off at the very moment that an order is given over", async (w) => {
      w.account("ann");
      await w.svc.on("ann", RULES_VERSION);
      const stop = w.order("ann", MEME, "stop-loss");
      w.before.hand = async (to) => {
        if (to !== "signer") return;
        w.before.hand = async () => {};
        await w.svc.off("ann");
      };
      await does(w, "ann", await w.svc.ask("ann", RULES_VERSION));
      check("it is its owner's", by(w, stop) === "notify" && !(await holdsIt(w, stop)), by(w, stop));
    });

    await scene("off, whatever else can be read", async (w) => {
      const [sol, hood] = w.account("ann");
      await w.svc.on("ann", RULES_VERSION);
      const stop = w.order("ann", MEME, "stop-loss");
      await browser(w, "ann");
      w.before.wallets = async () => {
        throw new Error("the database");
      };
      const said = await w.svc.off("ann").then(() => "heard", () => "not heard");
      check("the account's wallets cannot be read: nothing is made on what was given all the same, and what it was given for is its owner's", said === "not heard" && !(await holdsIt(w, stop)) && by(w, stop) === "notify");
      w.before.wallets = async () => {};
      await w.svc.off("ann");
      // One of the wallets is not on the account any more.
      w.clock.now += 1;
      w.wallets.set("ann", [hood]);
      check("and on again, though a wallet that was turned off is gone since", (await w.svc.on("ann", RULES_VERSION)).state === "on");
      w.wallets.set("ann", [sol, hood]);
      await w.store.turnOff("ann", [hood], w.clock.now);
      check("off on one of them is off", (await w.svc.ask("ann", RULES_VERSION)).state === "off");
      await w.svc.off("ann");
    });

    await scene("a key that its owner took off by themselves", async (w) => {
      const [sol] = w.account("ann");
      await w.svc.on("ann", RULES_VERSION);
      const stop = w.order("ann", MEME, "stop-loss");
      w.order("ann", MEME, "stop-loss", { assetKind: "stock" });
      await browser(w, "ann");
      check("(a stock's order is on no list)", listed(w, sol).length === 1);
      (w.privy.wallets.get(sol.address) as PrivyWallet).signers = [];
      stop.status = "cancelled";
      const a = await w.svc.ask("ann", RULES_VERSION);
      const quiet = w.quiet();
      const b = await w.svc.ask("ann", RULES_VERSION);
      check("with nothing to allow it is not asked for again, and Privy are not asked twice", a.sign.length === 0 && b.sign.length === 0 && !b.later && w.row(sol).signerId === null && eq(quiet(), []), quiet());
    });

    await scene("a list whose answer was lost", async (w) => {
      const [sol] = w.account("ann");
      await w.svc.on("ann", RULES_VERSION);
      const stop = w.order("ann", MEME, "stop-loss");
      w.privy.luck = (call) => (call === "writeList" ? "lost" : null);
      check("it is looked for, and is there", eq(await does(w, "ann", await w.svc.ask("ann", RULES_VERSION)), ["done"]) && by(w, stop) === "signer");
      const sell = w.order("ann", GRAD, "limit-sell");
      w.privy.luck = (call) => (call === "writeList" ? "down" : null);
      let lands = () => {};
      w.privy.late = (land) => (lands = land);
      const a = await w.svc.ask("ann", RULES_VERSION);
      check("one that is not there may still be on its way", eq(await does(w, "ann", a), ["later"]) && by(w, sell) === "notify" && by(w, stop) === "signer");
      w.privy.luck = () => null;
      const held = await w.svc.ask("ann", RULES_VERSION);
      check("... so nothing newer is asked for until its time is over", held.later && held.sign.length === 0);
      w.clock.now += PERMIT_ASK_MS;
      const next = await w.svc.ask("ann", RULES_VERSION);
      check("then it is", next.sign.length === 1 && eq(await does(w, "ann", next), ["done"]) && by(w, sell) === "signer");
      lands();
      check("and the late one cannot land any more", eq(listed(w, sol), [`${sell.id} sell`, `${stop.id} sell`].sort()));

      const more = w.order("ann", MEME, "limit-buy");
      const unread = await w.svc.ask("ann", RULES_VERSION);
      w.privy.luck = (call) => (call === "list" ? "down" : null);
      const sent = w.quiet();
      check("a list that cannot be looked at first is not written over", eq(await does(w, "ann", unread), ["later"]) && !sent().includes("writeList") && by(w, more) === "notify");
      w.privy.luck = () => null;
      const unseen = await w.svc.ask("ann", RULES_VERSION);
      check("... and nothing waits for it", unseen.sign.length === 1);
      let looked = 0;
      w.privy.luck = (call) => (call === "writeList" || (call === "list" && (looked += 1) > 1) ? "down" : null);
      check("one that nobody can look for afterwards", eq(await does(w, "ann", unseen), ["later"]) && by(w, more) === "notify");
      const blind = await w.svc.ask("ann", RULES_VERSION);
      check("... is waited for", blind.later && blind.sign.length === 0);
      w.privy.luck = () => null;
      lands();
      const calls = w.quiet();
      const found = await w.svc.ask("ann", RULES_VERSION);
      check("... and once it is seen there, it is: nobody signs anything twice", found.sign.length === 0 && !found.later && by(w, more) === "signer" && (await holdsIt(w, more)) && !calls().includes("writeList"), [found, calls()]);

      // It never landed, and what was there before is not there any more either.
      const last = w.order("ann", GRAD, "limit-buy");
      w.privy.luck = (call) => (call === "writeList" ? "down" : null);
      await does(w, "ann", await w.svc.ask("ann", RULES_VERSION));
      w.privy.luck = () => null;
      (w.privy.lists.get(w.row(sol).listId as string) as { rules: readonly PermitRule[] }).rules = [NOTHING];
      w.clock.now += PERMIT_ASK_MS;
      const anew = await w.svc.ask("ann", RULES_VERSION);
      check("found empty, nothing is relied on any more", by(w, stop) === "notify" && !(await holdsIt(w, stop)) && anew.sign.length === 1);
      await does(w, "ann", anew);
      check("... until it is signed again", [stop, sell, more, last].every((o) => by(w, o) === "signer"));
    });

    await scene("a list that says the same already", async (w) => {
      const [sol] = w.account("ann");
      await w.svc.on("ann", RULES_VERSION);
      const stop = w.order("ann", MEME, "stop-loss");
      await browser(w, "ann");
      stop.status = "cancelled";
      const other = w.order("ann", MEME, "stop-loss");
      const calls = w.quiet();
      const a = await w.svc.ask("ann", RULES_VERSION);
      check("one stop in the place of another: nothing to sign, and it fills by itself", a.sign.length === 0 && !a.later && by(w, other) === "signer" && eq(listed(w, sol), [`${other.id} sell`]) && !calls().includes("writeList"), a);
      // The key is to be put back, and the list is as it was.
      (w.privy.wallets.get(sol.address) as PrivyWallet).signers = [];
      const again = await w.svc.ask("ann", RULES_VERSION, true);
      const sent = w.quiet();
      check("a page has moved the key: it is looked at again", again.sign[0]?.key === "add" && by(w, other) === "notify" && !(await holdsIt(w, other)));
      check("... and put back", eq(await does(w, "ann", again), ["done"]) && by(w, other) === "signer" && (await holdsIt(w, other)));
      check("... and what is there already is not sent once more", !sent().includes("writeList"));
    });

    await scene("a page puts the key back after all was off", async (w) => {
      const [sol] = w.account("ann");
      await w.svc.on("ann", RULES_VERSION);
      w.order("ann", MEME, "stop-loss");
      const [slow] = (await w.svc.ask("ann", RULES_VERSION)).sign;
      await w.svc.off("ann");
      w.clock.now += PERMIT_ASK_MS;
      check("(nothing is there, and that is known)", (await w.svc.ask("ann", RULES_VERSION)).remove.length === 0 && w.row(sol).signerId === null);
      putKey(w, slow);
      check("it says so, and is told to take it off", eq((await w.svc.ask("ann", RULES_VERSION, true)).remove, [sol]));
      check("... and so is every page after it, until it is gone", eq((await w.svc.ask("ann", RULES_VERSION)).remove, [sol]) && w.row(sol).signerId !== null);
      (w.privy.wallets.get(sol.address) as PrivyWallet).signers = [];
      check("(it is)", (await w.svc.ask("ann", RULES_VERSION)).remove.length === 0 && w.row(sol).signerId === null);
      // The page that put it there was closed before it could say so.
      putKey(w, slow);
      check("one that nobody has said anything of is found at the next visit", eq((await w.svc.ask("ann", RULES_VERSION)).remove, [sol]) && w.row(sol).signerId !== null);
    });

    await scene("one order that Privy do not sign for", async (w) => {
      const [sol] = w.account("ann");
      await w.svc.on("ann", RULES_VERSION);
      const stop = w.order("ann", MEME, "stop-loss");
      const sell = w.order("ann", GRAD, "limit-sell");
      await browser(w, "ann");
      const permit = async (o: OrderRecord) => (await w.svc.book.of(o, w.clock.now)) as Permit;
      const all = (what: OrderRecord["executor"]) => by(w, stop) === what && by(w, sell) === what;
      const was = await permit(stop);
      check("its key and its list are what they were: that says nothing of the others", (await w.svc.book.refused(stop, was)) === "stands" && all("signer") && (await holdsIt(w, sell)));
      for (const call of ["walletAt", "list"]) {
        w.privy.luck = (is) => (is === call ? "down" : null);
        check(`they do not say (${call}): nor is anything known of it`, (await w.svc.book.refused(stop, was)) === "later" && all("signer") && (await holdsIt(w, sell)));
      }
      w.privy.luck = () => null;
      w.clock.now += 1_000;
      const more = w.order("ann", GRAD, "stop-loss");
      await browser(w, "ann");
      check("(it has been signed anew since)", (await permit(stop)).seenAt > was.seenAt);
      (w.privy.wallets.get(sol.address) as PrivyWallet).signers = [];
      check("what is known now is not what it was refused on: the next try will tell", (await w.svc.book.refused(stop, was)) === "later" && by(w, more) === "signer" && (await holdsIt(w, sell)));
      check("the key is gone from the wallet: then it is so for all of them, and they are their owner's", (await w.svc.book.refused(stop, await permit(stop))) === "gone" && all("notify") && by(w, more) === "notify" && !(await holdsIt(w, sell)));
      check("... and there is nothing more to be refused on", (await w.svc.book.refused(stop, was)) === "gone");
      await browser(w, "ann");
      check("(all of it is put right at the next visit)", all("signer") && (await holdsIt(w, sell)));
      const its = w.privy.lists.get(w.row(sol).listId as string)!;
      its.rules = its.rules.slice(1);
      check("the list is another one than was seen: the same", (await w.svc.book.refused(stop, await permit(stop))) === "gone" && all("notify"));
      w.settings.on = false;
      check("switched off meanwhile: nothing holds it", (await w.svc.book.refused(stop, was)) === "gone");
      w.settings.on = true;
    });

    await scene("a yes that is older than a no", async (w) => {
      w.account("ann");
      const at = w.clock.now;
      await w.svc.on("ann", RULES_VERSION, at);
      const stop = w.order("ann", MEME, "stop-loss");
      await browser(w, "ann");
      w.clock.now += 5 * MIN;
      await w.svc.off("ann", at + 60_000);
      const late = await w.svc.on("ann", RULES_VERSION, at + 30_000);
      check("it comes in after it, and changes nothing", late.state === "off" && late.sign.length === 0 && !(await holdsIt(w, stop)) && by(w, stop) === "notify");
      check("... nor does one of the same moment", (await w.svc.on("ann", RULES_VERSION, at + 60_000)).state === "off");
      const more: PermitWallet = { chain: "solana", network: networkOf("solana"), address: someone() };
      w.wallets.set("ann", [...(w.wallets.get("ann") as PermitWallet[]), more]);
      check("... on a wallet that is new either", (await w.svc.on("ann", RULES_VERSION, at + 30_000)).state === "off" && (await w.svc.ask("ann", RULES_VERSION)).state === "off");
      check("one that was said later does", (await w.svc.on("ann", RULES_VERSION, at + 90_000)).state === "on");
      await w.svc.off("ann", at + 9 * DAY);
      check("a clock that is ahead does not hold a later yes up", (w.clock.now += 1) > 0 && (await w.svc.on("ann", RULES_VERSION)).state === "on");
    });

    await scene("Privy do not say whether the key is there", async (w) => {
      w.account("ann");
      await w.svc.on("ann", RULES_VERSION);
      const stop = w.order("ann", MEME, "stop-loss");
      await browser(w, "ann");
      w.privy.luck = (call) => (call === "walletAt" ? "down" : null);
      const a = await w.svc.ask("ann", RULES_VERSION, true);
      check("a page has moved it, and they do not answer: that is not a no", a.state === "on" && a.later && a.sign.length === 0 && by(w, stop) === "signer" && (await holdsIt(w, stop)));
      w.privy.luck = () => null;
      const sell = w.order("ann", GRAD, "limit-sell");
      const [s] = (await w.svc.ask("ann", RULES_VERSION)).sign;
      w.privy.luck = (call) => (call === "walletAt" ? "down" : null);
      check("a list was sent on, and they do not answer that: it was there the last time, and what the list holds now fills by itself", (await w.svc.give("ann", s.askId, signs(w, s))) === "done" && (await holdsIt(w, stop)) && by(w, sell) === "signer" && (await holdsIt(w, sell)));
      w.privy.luck = () => null;

      // One that has never been seen there.
      const [other] = w.account("bob");
      await w.svc.on("bob", RULES_VERSION);
      const tp = w.order("bob", MEME, "take-profit");
      const [t] = (await w.svc.ask("bob", RULES_VERSION)).sign;
      putKey(w, t);
      w.privy.luck = (call) => (call === "walletAt" ? "down" : null);
      check("... where nobody has seen it yet, that is not enough", (await w.svc.give("bob", t.askId, signs(w, t))) === "later" && by(w, tp) === "notify" && !(await holdsIt(w, tp)) && w.row(other).verifiedAt === null);
      w.privy.luck = () => null;
      const b = await w.svc.ask("bob", RULES_VERSION);
      check("... it is found at the next look, and nothing is signed twice", b.sign.length === 0 && !b.later && by(w, tp) === "signer" && (await holdsIt(w, tp)), b);
    });

    await scene("a key that is taken off just as its list is written down", async (w) => {
      const [sol] = w.account("ann");
      await w.svc.on("ann", RULES_VERSION);
      const stop = w.order("ann", MEME, "stop-loss");
      /** Another page takes it off, and says so, in that very moment. */
      const meanwhile = () => {
        const { verified } = w.store;
        w.store.verified = async (...of) => {
          w.store.verified = verified;
          (w.privy.wallets.get(sol.address) as PrivyWallet).signers = [];
          await w.svc.ask("ann", RULES_VERSION, true);
          return verified(...of);
        };
      };
      const [s] = (await w.svc.ask("ann", RULES_VERSION)).sign;
      putKey(w, s);
      meanwhile();
      check("one of the two sees what the other has done", (await w.svc.give("ann", s.askId, signs(w, s))) !== "done" && by(w, stop) === "notify" && !(await holdsIt(w, stop)) && w.row(sol).verifiedAt === null);
      await browser(w, "ann");
      check("(it is put back)", by(w, stop) === "signer");
      stop.status = "cancelled";
      const other = w.order("ann", MEME, "stop-loss");
      meanwhile();
      const a = await w.svc.ask("ann", RULES_VERSION);
      check("... and where the list said the same already", a.later && by(w, other) === "notify" && !(await holdsIt(w, other)), a);
    });

    await scene("a key that is found gone as something else is to be signed", async (w) => {
      const [sol] = w.account("ann");
      await w.svc.on("ann", RULES_VERSION);
      const stop = w.order("ann", MEME, "stop-loss");
      await browser(w, "ann");
      (w.privy.wallets.get(sol.address) as PrivyWallet).signers = [];
      const sell = w.order("ann", GRAD, "limit-sell");
      const a = await w.svc.ask("ann", RULES_VERSION);
      check("nothing is made on what is known not to be there", a.sign[0]?.key === "add" && by(w, stop) === "notify" && !(await holdsIt(w, stop)));
      await does(w, "ann", a);
      check("... until it is back", by(w, stop) === "signer" && by(w, sell) === "signer");
      w.privy.lists.delete(w.row(sol).listId as string);
      w.order("ann", GRAD, "take-profit");
      const b = await w.svc.ask("ann", RULES_VERSION);
      check("the same for its list", b.sign[0]?.key === "replace" && by(w, stop) === "notify" && by(w, sell) === "notify", b.sign[0]?.key);
    });

    await scene("a look that was under way as its owner turned it off", async (w) => {
      w.account("ann");
      await w.svc.on("ann", RULES_VERSION);
      const stop = w.order("ann", MEME, "stop-loss");
      await browser(w, "ann");
      await w.svc.off("ann");
      stop.executor = "signer";
      const a = await w.svc.ask("ann", RULES_VERSION);
      check("whatever it has written since is put right by the next page", a.state === "off" && by(w, stop) === "notify");
    });

    await scene("turned off as a new wallet is written down", async (w) => {
      const [sol, hood] = w.account("ann");
      w.wallets.set("ann", [sol]);
      await w.svc.on("ann", RULES_VERSION);
      w.wallets.set("ann", [sol, hood]);
      const tp = w.order("ann", HOOD, "take-profit");
      const { add } = w.store;
      w.store.add = async (...of) => {
        w.store.add = add;
        await w.svc.off("ann");
        await add(...of);
      };
      const a = await w.svc.ask("ann", RULES_VERSION);
      check("it is off on that one too", a.state === "off" && a.sign.length === 0 && w.store.rows.length === 2 && w.store.rows.every((r) => r.offAt !== null) && by(w, tp) === "notify", a);
      w.store.rows.splice(1);
      w.store.rows[0].offAt = null;
      w.store.add = async (...of) => {
        w.store.add = add;
        await add(...of);
        await w.svc.off("ann");
      };
      check("... and where that was a moment before", (await w.svc.ask("ann", RULES_VERSION)).state === "off" && w.store.rows.length === 2 && w.store.rows.every((r) => r.offAt !== null));
    });

    await scene("a coin that has moved on since it was signed for", async (w) => {
      w.account("ann");
      await w.svc.on("ann", RULES_VERSION);
      const tp = w.order("ann", HOOD, "take-profit");
      const buy = w.order("ann", HOOD, "limit-buy");
      const stop = w.order("ann", MEME, "stop-loss");
      await browser(w, "ann");
      check("(they fill by themselves)", [tp, buy, stop].every((o) => by(w, o) === "signer"));
      // Its pool is there: the list names none. (And nobody signs just now.)
      w.coins.set(`${HOOD.chain}:${HOOD.address}`, plain("robinhood", { curve: false, pool: "0x00000000000000000000000000000000000000b1" }));
      const a = await w.svc.ask("ann", RULES_VERSION);
      check("it is not said to fill by itself where the server has just seen that it cannot", a.sign.length === 1 && by(w, tp) === "notify" && by(w, buy) === "notify" && by(w, stop) === "signer", [tp, buy, stop].map((o) => by(w, o)));
      await does(w, "ann", a);
      check("... until it is signed for", [tp, buy, stop].every((o) => by(w, o) === "signer"));
      // Now a buy whose coin has fallen so far that it buys too little.
      w.coins.set(`${HOOD.chain}:${HOOD.address}`, plain("robinhood", { curve: false, pool: "0x00000000000000000000000000000000000000b1", payUsd: 4_000 / 1.6 }));
      const b = await w.svc.ask("ann", RULES_VERSION);
      check("the chain's coin has fallen by more than there is room for: the buy is its owner's, and the sale is not", b.sign.length === 0 && by(w, buy) === "notify" && by(w, tp) === "signer", b);
      w.coins.set(`${MEME.chain}:${MEME.address}`, { ok: false, why: "not-ours", said: "a hook" });
      await w.svc.ask("ann", RULES_VERSION);
      check("a coin whose trades take more than a plain one now is its owner's", by(w, stop) === "notify");
      w.coins.set(`${MEME.chain}:${MEME.address}`, { ok: false, why: "unread", said: "?" });
      const c = await w.svc.ask("ann", RULES_VERSION);
      check("one that cannot be read keeps what it was given", c.later && by(w, stop) === "signer", c);
    });

    await scene("one wallet's list is handed in while another one's coin has moved on", async (w) => {
      const [sol, hood] = w.account("ann");
      await w.svc.on("ann", RULES_VERSION);
      const [stop, meme] = [w.order("ann", HOOD, "stop-loss"), w.order("ann", MEME, "stop-loss")];
      await browser(w, "ann");
      w.coins.set(`${HOOD.chain}:${HOOD.address}`, plain("robinhood", { curve: false, pool: "0x00000000000000000000000000000000000000b1" }));
      const sell = w.order("ann", GRAD, "limit-sell");
      const a = await w.svc.ask("ann", RULES_VERSION);
      const of = (wallet: PermitWallet) => a.sign.find((s) => s.wallet.address === wallet.address) as PermitToSign;
      check("(both are to be signed, and the coin that has moved on is its owner's)", a.sign.length === 2 && by(w, stop) === "notify" && by(w, meme) === "signer", a.sign);
      check("the other wallet's is handed in first: its own orders fill by themselves, and that coin's is its owner's still", (await w.svc.give("ann", of(sol).askId, signs(w, of(sol)))) === "done" && by(w, sell) === "signer" && by(w, stop) === "notify", [sell, stop].map((o) => by(w, o)));
      // Now the key goes, and Privy refuse a trade of the other wallet's.
      const permit = await w.svc.book.of(w.orders.find((o) => o.id === meme.id) as OrderRecord, w.clock.now);
      (w.privy.wallets.get(sol.address) as PrivyWallet).signers = [];
      check("... nor does what Privy refuse there say anything of it", permit !== null && (await w.svc.book.refused(w.orders.find((o) => o.id === meme.id) as OrderRecord, permit)) === "gone" && by(w, meme) === "notify" && by(w, sell) === "notify" && by(w, stop) === "notify", [meme, sell, stop].map((o) => by(w, o)));
      check("signed as well, it fills by itself", (await w.svc.give("ann", of(hood).askId, signs(w, of(hood)))) === "done" && by(w, stop) === "signer");
    });

    await scene("one that was handed back for this once, and then its permission goes", async (w) => {
      const [sol] = w.account("ann");
      await w.svc.on("ann", RULES_VERSION);
      const [sell, stop] = [w.order("ann", MEME, "limit-sell"), w.order("ann", GRAD, "stop-loss")];
      await browser(w, "ann");
      sell.executor = "handed";
      await w.svc.ask("ann", RULES_VERSION, true);
      check("it stays so while its list holds it: the next time it fills by itself", by(w, sell) === "handed" && by(w, stop) === "signer");
      (w.privy.wallets.get(sol.address) as PrivyWallet).signers = [];
      const a = await w.svc.ask("ann", RULES_VERSION, true);
      check("the key is gone: the next time it is its owner's too", a.sign.length === 1 && by(w, sell) === "notify" && by(w, stop) === "notify", [sell, stop].map((o) => by(w, o)));
      await does(w, "ann", a);
      check("... until it is back", by(w, sell) === "signer" && by(w, stop) === "signer");
    });

    await scene("Sigma's key is changed while a list is on its way", async (w) => {
      const [sol] = w.account("ann");
      await w.svc.on("ann", RULES_VERSION);
      const stop = w.order("ann", MEME, "stop-loss");
      await browser(w, "ann");
      stop.status = "cancelled";
      const other = w.order("ann", MEME, "stop-loss");
      // A look that was begun with the old one: in the middle of it a newer server has
      // written the list down for the new one, which nobody has put on yet.
      w.privy.way = async (call) => {
        if (call !== "walletAt") return;
        w.privy.way = async () => {};
        w.settings.signerId = "sigma-2";
        check("(the new one is to be put on)", (await w.svc.ask("ann", RULES_VERSION)).sign[0]?.key === "replace" && w.row(sol).signerId === "sigma-2");
      };
      const old = await w.svc.ask("ann", RULES_VERSION);
      check("the old key, still there, is not taken for the new one", old.later && w.row(sol).signerId === "sigma-2" && w.row(sol).verifiedAt === null && !(await holdsIt(w, other)) && by(w, other) === "notify", w.row(sol));
      await browser(w, "ann");
      check("... which is asked for, and then it is there", by(w, other) === "signer" && (await holdsIt(w, other)) && eq((w.privy.wallets.get(sol.address) as PrivyWallet).signers, [{ id: "sigma-2", lists: [w.row(sol).listId] }]));

      // And the other way round: signed for the one, handed in to a server with the
      // next, and then the first one is back.
      const sell = w.order("ann", GRAD, "limit-sell");
      const [s] = (await w.svc.ask("ann", RULES_VERSION)).sign;
      w.settings.signerId = "sigma-3";
      check("a list that was asked for with another key is asked for again", s.key === "there" && (await w.svc.give("ann", s.askId, signs(w, s))) === "ask-again");
      w.settings.signerId = "sigma-2";
      check("... and what was seen before it is not relied on", !(await holdsIt(w, other)) && !(await holdsIt(w, sell)));
      await browser(w, "ann");
      check("... until it has been seen", [other, sell].every((o) => by(w, o) === "signer") && (await holdsIt(w, other)) && (await holdsIt(w, sell)));
    });

    await scene("a signature that is not over this list", async (w) => {
      const [sol] = w.account("ann");
      await w.svc.on("ann", RULES_VERSION);
      const stop = w.order("ann", MEME, "stop-loss");
      const [s] = (await w.svc.ask("ann", RULES_VERSION)).sign;
      putKey(w, s);
      const other = { ...s, grants: s.grants.map((g) => ({ ...g, token: GRAD.address })) };
      check("over other rules: refused", (await w.svc.give("ann", s.askId, signs(w, other))) === "refused" && by(w, stop) === "notify");
      check("... and that ask is over", (await w.svc.give("ann", s.askId, signs(w, s))) === "ask-again");
      const [again] = (await w.svc.ask("ann", RULES_VERSION)).sign;
      check("nobody else's account can answer for it", (await w.svc.give("bob", again.askId, signs(w, again))) === "ask-again" && (await w.svc.give("ann", "no-such-ask", "x")) === "ask-again");
      check("its owner can, once", (await w.svc.give("ann", again.askId, signs(w, again))) === "done" && (await w.svc.give("ann", again.askId, signs(w, again))) === "ask-again");
      const sell = w.order("ann", GRAD, "limit-sell");
      const [slow] = (await w.svc.ask("ann", RULES_VERSION)).sign;
      w.clock.now += PERMIT_ASK_MS;
      check("signed too late, it is asked for again", (await w.svc.give("ann", slow.askId, signs(w, slow))) === "ask-again" && by(w, sell) === "notify");
      check("(what was there is untouched)", eq(listed(w, sol), [`${stop.id} sell`]) && by(w, stop) === "signer");
    });

    await scene("two tabs at once", async (w) => {
      w.account("ann");
      await w.svc.on("ann", RULES_VERSION);
      const stop = w.order("ann", MEME, "stop-loss");
      const [one] = (await w.svc.ask("ann", RULES_VERSION)).sign;
      const [two] = (await w.svc.ask("ann", RULES_VERSION)).sign;
      check("the later one counts, and it is the same list", one.askId !== two.askId && one.listId === two.listId);
      putKey(w, one);
      check("the earlier is told to ask again", (await w.svc.give("ann", one.askId, signs(w, one))) === "ask-again");
      check("the later is done", (await w.svc.give("ann", two.askId, signs(w, two))) === "done" && by(w, stop) === "signer");
      check("one list was made for both", w.privy.calls.filter((c) => c === "newList").length === 1);
    });

    await scene("two that ask for the same, and one of them is slow", async (w) => {
      const [sol] = w.account("ann");
      await w.svc.on("ann", RULES_VERSION);
      const stop = w.order("ann", MEME, "stop-loss");
      const [one] = (await w.svc.ask("ann", RULES_VERSION)).sign;
      putKey(w, one);
      /** Something is done in the middle of the next such call. */
      const inTheMiddleOf = (call: string, what: () => Promise<unknown>) =>
        void (w.privy.way = async (now) => {
          if (now !== call) return;
          w.privy.way = async () => {};
          await what();
        });
      inTheMiddleOf("walletAt", async () => check("(the first is done while the second is being told what to sign)", (await w.svc.give("ann", one.askId, signs(w, one))) === "done"));
      const [two] = (await w.svc.ask("ann", RULES_VERSION)).sign;
      check("the second is asked for what is there by now", two?.askId !== one.askId && eq(two?.grants, one.grants) && eq(listed(w, sol), [`${stop.id} sell`]));
      const sell = w.order("ann", GRAD, "limit-sell");
      inTheMiddleOf("list", () => browser(w, "ann"));
      const atPrivy = () => w.privy.lists.get(two.listId)?.rules.map((r) => r.name).join();
      check("... signs it, and something newer is there before it is sent on: that stays", (await w.svc.give("ann", two.askId, signs(w, two))) === "ask-again" && atPrivy()?.includes(GRAD.address.slice(0, 6)) === true && atPrivy()?.includes(MEME.address.slice(0, 6)) === true, atPrivy());
      check("... and is what is written down", (await holdsIt(w, sell)) && (await holdsIt(w, stop)) && by(w, sell) === "signer" && by(w, stop) === "signer");
    });

    await scene("the key is not on the wallet", async (w) => {
      const [sol] = w.account("ann");
      await w.svc.on("ann", RULES_VERSION);
      const stop = w.order("ann", MEME, "stop-loss");
      const [s] = (await w.svc.ask("ann", RULES_VERSION)).sign;
      check("signed, and the key was never put there: not yet", (await w.svc.give("ann", s.askId, signs(w, s))) === "later" && by(w, stop) === "notify");
      const again = await w.svc.ask("ann", RULES_VERSION);
      check("... and it is asked for again, with the key", again.sign.length === 1 && again.sign[0].key === "add");
      await does(w, "ann", again);
      check("(there now)", by(w, stop) === "signer");

      // Taken off by hand, somewhere else.
      (w.privy.wallets.get(sol.address) as PrivyWallet).signers = [];
      check("gone from the wallet: Privy refuse, and that is found out", (await w.svc.book.refused(stop, (await w.svc.book.of(stop, w.clock.now)) as Permit)) === "gone" && by(w, stop) === "notify");
      const back = await w.svc.ask("ann", RULES_VERSION);
      check("... and it is put back at its owner's next visit", back.sign[0]?.key === "add");
      await does(w, "ann", back);
      check("(and there again)", by(w, stop) === "signer");

      // A key that is shown a moment later.
      const sell = w.order("ann", GRAD, "limit-sell");
      const next = (await w.svc.ask("ann", RULES_VERSION)).sign[0];
      const at = w.privy.wallets.get(sol.address) as PrivyWallet;
      const [ours] = at.signers;
      at.signers = [];
      let looks = 0;
      w.privy.luck = (call) => {
        if (call === "walletAt" && (looks += 1) === 2) at.signers = [ours];
        return null;
      };
      check("one that is slow to show is looked for twice", (await w.svc.give("ann", next.askId, signs(w, next))) === "done" && by(w, sell) === "signer" && looks === 2);
    });

    await scene("another key", async (w) => {
      const [sol, hood] = w.account("ann");
      await w.svc.on("ann", RULES_VERSION);
      const stop = w.order("ann", MEME, "stop-loss");
      const theirs = { id: "somebody-elses", lists: ["x"] };
      (w.privy.wallets.get(hood.address) as PrivyWallet).signers = [theirs];
      const tp = w.order("ann", HOOD, "take-profit");
      const a = await w.svc.ask("ann", RULES_VERSION);
      check("somebody else's key on a wallet is none of Sigma's", eq(a.sign.map((s) => s.key), ["add", "add"]));
      await does(w, "ann", a);
      w.settings.signerId = "sigma-2";
      check("Sigma's own is another one now: nothing is made on what was given to the old one", !(await holdsIt(w, stop)));
      const b = await w.svc.ask("ann", RULES_VERSION);
      check("... its owner is told what is theirs, and is asked to put it in the old one's place", by(w, stop) === "notify" && b.sign.every((s) => s.key === "replace" && s.signerId === "sigma-2"), b.sign);
      await does(w, "ann", b);
      check("... and then they fill by themselves again", by(w, stop) === "signer" && by(w, tp) === "signer" && eq(w.privy.wallets.get(sol.address)?.signers.map((s) => s.id), ["sigma-2"]));
    });

    await scene("a list that is not its owner's any more", async (w) => {
      const [sol] = w.account("ann");
      await w.svc.on("ann", RULES_VERSION);
      const stop = w.order("ann", MEME, "stop-loss");
      await browser(w, "ann");
      const was = w.row(sol).listId as string;
      for (const how of ["gone", "another's"] as const) {
        const now = w.row(sol).listId as string;
        if (how === "gone") w.privy.lists.delete(now);
        else (w.privy.lists.get(now) as { ownerId: string }).ownerId = "a stranger";
        await w.store.doubt(w.row(sol).id, w.row(sol).verifiedAt);
        const a = await w.svc.ask("ann", RULES_VERSION);
        check(`${how}: another one is made, and the key is held to that`, a.sign.length === 1 && a.sign[0].listId !== now && a.sign[0].key === "replace", a);
        await does(w, "ann", a);
        check(`(${how}: and it fills by itself)`, by(w, stop) === "signer" && w.privy.lists.get(w.row(sol).listId as string)?.ownerId === "owner-of-ann");
        // (The stranger's is not written to.)
        if (how === "another's") w.privy.lists.delete(now);
      }
      check("(each was a new one)", was !== w.row(sol).listId);
    });

    await scene("a wallet that Privy do not keep in the way that is needed", async (w) => {
      for (const [user, over] of [["ann", { owned: false }], ["bob", { known: false }]] as const) {
        const its = w.account(user, over);
        const o = w.order(user, MEME, "stop-loss");
        check(`(${user} agrees)`, (await w.svc.on(user, RULES_VERSION)).state === "on");
        const a = await w.svc.ask(user, RULES_VERSION);
        check(`${user}: it is not one that orders can fill from, and no list is made`, a.state === "on" && eq(a.wallets, [its[1]]) && a.sign.length === 0 && !a.later && by(w, o) === "notify" && !w.privy.calls.includes("newList"), a);
      }
    });

    await scene("Privy do not answer", async (w) => {
      w.account("ann");
      await w.svc.on("ann", RULES_VERSION);
      const stop = w.order("ann", MEME, "stop-loss");
      for (const down of ["walletAt", "newList", "list"]) {
        w.privy.luck = (call) => (call === down ? "down" : null);
        const a = await w.svc.ask("ann", RULES_VERSION);
        if (down === "list") {
          // (There is no list of its yet to look at.)
          check("(the first list is made)", a.sign.length === 1);
          continue;
        }
        check(`${down}: nothing to sign yet, and it is asked again later`, a.later && a.sign.length === 0 && by(w, stop) === "notify", a);
      }
      const a = await w.svc.ask("ann", RULES_VERSION);
      check("a list that cannot be looked at is not written over", a.later && a.sign.length === 0);
      w.privy.luck = () => null;
      await browser(w, "ann");
      check("back again, all is well", by(w, stop) === "signer");
      const before = w.store.rows.map((r) => ({ ...r }));
      w.privy.luck = () => "down";
      const quiet = await w.svc.ask("ann", RULES_VERSION);
      check("... and what is right is not looked at again", !quiet.later && eq(w.store.rows, before));
    });

    await scene("a page that is older than the server", async (w) => {
      w.account("ann");
      await w.svc.on("ann", RULES_VERSION);
      const stop = w.order("ann", MEME, "stop-loss");
      await browser(w, "ann");
      const sell = w.order("ann", GRAD, "limit-sell");
      const a = await w.svc.ask("ann", RULES_VERSION - 1);
      check("is not asked to sign what it would write another way", a.sign.length === 0 && a.later && by(w, stop) === "signer" && by(w, sell) === "notify");
      check("... and may still agree and turn it off", (await w.svc.on("ann", RULES_VERSION - 1)).state === "on" && (await w.svc.off("ann")).state === "off");
    });

    await scene("turned off", async (w) => {
      const [sol, hood] = w.account("ann");
      await w.svc.on("ann", RULES_VERSION);
      const stop = w.order("ann", MEME, "stop-loss");
      const tp = w.order("ann", HOOD, "take-profit");
      await browser(w, "ann");
      tp.executor = "handed";
      const sell = w.order("ann", GRAD, "limit-sell");
      const out = (await w.svc.ask("ann", RULES_VERSION)).sign[0];
      const off = await w.svc.off("ann");
      check("from that moment nothing is made on either wallet", off.state === "off" && !(await holdsIt(w, stop)) && !(await holdsIt(w, tp)));
      check("every order is its owner's, the one that was given back to them too", [stop, tp, sell].every((o) => by(w, o) === "notify"));
      check("the key is to come off both", eq(off.remove, [sol, hood]) && !off.later);
      check("a list that was asked for before is not wanted any more", (await w.svc.give("ann", out.askId, signs(w, out))) === "ask-again");
      const asks = await w.svc.ask("ann", RULES_VERSION);
      check("asked, it says so, and what is still to come off", asks.state === "off" && eq(asks.remove, [sol, hood]) && asks.sign.length === 0);
      for (const x of [sol, hood]) (w.privy.wallets.get(x.address) as PrivyWallet).signers = [];
      const soon = await w.svc.ask("ann", RULES_VERSION);
      check("taken off while another page may be about to put it there: it is looked for once more", soon.later && soon.remove.length === 0 && w.row(sol).signerId !== null && w.row(hood).signerId === null);
      w.clock.now += PERMIT_ASK_MS;
      const clean = await w.svc.ask("ann", RULES_VERSION);
      check("taken off, nothing is", clean.state === "off" && clean.remove.length === 0 && [sol, hood].every((x) => w.row(x).signerId === null));
      const quiet = w.quiet();
      await w.svc.ask("ann", RULES_VERSION);
      check("... and each wallet that has a list is looked at once at every visit, and nothing else", eq(quiet(), ["walletAt", "walletAt"]), quiet());
      const since = w.row(sol).offAt as number;
      w.clock.now += MIN;
      await w.svc.off("ann");
      check("off again: said a minute later", w.row(sol).offAt === w.clock.now && w.clock.now > since);
      await w.svc.off("ann", since);
      check("... and the first of them once more is no news", w.row(sol).offAt === w.clock.now);
      w.clock.now += 1;

      const on = await w.svc.on("ann", RULES_VERSION);
      check("on again, it is all asked for anew", on.state === "on" && on.sign.length === 2 && on.sign.every((s) => s.key === "add"));
      await does(w, "ann", on);
      check("... and they fill by themselves", [stop, tp, sell].every((o) => by(w, o) === "signer"));
    });

    await scene("turned off, whatever else is", async (w) => {
      const [sol, hood] = w.account("ann");
      await w.svc.on("ann", RULES_VERSION);
      const stop = w.order("ann", MEME, "stop-loss");
      await browser(w, "ann");
      w.settings.on = false;
      const off = await w.svc.off("ann");
      check("with the switch off as well: it is off, and the key is still to come off", off.state === "off" && eq(off.remove, [sol]) && off.later && by(w, stop) === "notify");
      check("(the other wallet never had one)", w.row(hood).signerId === null);
      w.settings.on = true;
      w.privy.luck = () => "down";
      const then = await w.svc.off("ann");
      check("with Privy down: off all the same", then.state === "off" && eq(then.remove, []) && then.later && !(await holdsIt(w, stop)));

      w.account("bob");
      const never = await w.svc.off("bob");
      check("an account that never agreed can say so, and is not asked again", never.state === "off" && (await w.svc.ask("bob", RULES_VERSION)).state === "off" && w.store.rows.filter((r) => r.userId === "bob").every((r) => r.offAt !== null));
      w.wallets.set("cat", []);
      check("one with no wallet has nothing to turn off", (await w.svc.off("cat")).state === "none");
    });

    await scene("turned off while a list is being sent on", async (w) => {
      const [sol] = w.account("ann");
      await w.svc.on("ann", RULES_VERSION);
      const stop = w.order("ann", MEME, "stop-loss");
      const [s] = (await w.svc.ask("ann", RULES_VERSION)).sign;
      putKey(w, s);
      // Said at the very moment at which Privy take it.
      let once = false;
      w.privy.way = async () => {
        if (once || w.row(sol).ask?.takenAt == null) return;
        once = true;
        await w.svc.off("ann");
      };
      check("it is not taken for seen", (await w.svc.give("ann", s.askId, signs(w, s))) === "ask-again" && once && w.row(sol).verifiedAt === null && by(w, stop) === "notify");
      w.privy.way = async () => {};
      w.clock.now += 1;
      const on = await w.svc.on("ann", RULES_VERSION);
      check("on again at once: that list is there, and it is found", on.state === "on" && on.sign.length === 0 && !on.later && by(w, stop) === "signer" && (await holdsIt(w, stop)));

      const sell = w.order("ann", GRAD, "limit-sell");
      const [next] = (await w.svc.ask("ann", RULES_VERSION)).sign;
      w.privy.luck = (call) => (call === "writeList" ? "down" : null);
      await w.svc.give("ann", next.askId, signs(w, next));
      w.privy.luck = () => null;
      await w.svc.off("ann");
      w.clock.now += 1;
      const again = await w.svc.on("ann", RULES_VERSION);
      check("... and one that did not land holds up the next until its time is over", again.state === "on" && again.sign.length === 0 && again.later && by(w, sell) === "notify" && by(w, stop) === "notify");
      w.clock.now += PERMIT_ASK_MS;
      await browser(w, "ann");
      check("... which is then written", by(w, stop) === "signer" && by(w, sell) === "signer");
    });

    await scene("what is none of this", async (w) => {
      const [sol] = w.account("ann");
      await w.svc.on("ann", RULES_VERSION);
      const stock = w.order("ann", MEME, "limit-buy", { assetKind: "stock", chain: "robinhood-stock", wallet: null } as never);
      const outside = w.order("ann", MEME, "stop-loss", { wallet: someone() });
      const over = w.order("ann", MEME, "stop-loss", { status: "expired" });
      const stop = w.order("ann", MEME, "stop-loss");
      const [s] = (await w.svc.ask("ann", RULES_VERSION)).sign;
      check("a stock, an outside wallet's and one that is over are on no list", eq(s.wallet, sol) && eq(s.grants.map((g) => g.order), [stop.id]));
      await does(w, "ann", { sign: [s] } as PermitAnswer);
      check("... and are nobody's but their owner's", [stock, outside, over].every((o) => by(w, o) === "notify") && !(await holdsIt(w, outside)) && !(await holdsIt(w, stock)));
      // A wallet that came later.
      const more: PermitWallet = { chain: "robinhood", network: networkOf("robinhood"), address: "0x00000000000000000000000000000000000000ee" };
      w.wallets.set("bea", [more]);
      w.privy.wallets.set(more.address, { id: "w-ee", ownerId: "owner-of-bea", signers: [] });
      await w.svc.on("bea", RULES_VERSION);
      const second: PermitWallet = { chain: "solana", network: networkOf("solana"), address: someone() };
      w.wallets.set("bea", [more, second]);
      w.privy.wallets.set(second.address, { id: "w-ff", ownerId: "owner-of-bea", signers: [] });
      const its = w.order("bea", MEME, "stop-loss", { wallet: second.address });
      await browser(w, "bea");
      check("a wallet that an account that has agreed gets later is one of these too", by(w, its) === "signer");
    });
  }

  // ─────────────────────────── stories nobody chose ───────────────────────────

  function rng(seed: number): () => number {
    let s = seed >>> 0 || 1;
    return () => {
      s ^= s << 13;
      s >>>= 0;
      s ^= s >>> 17;
      s ^= s << 5;
      s >>>= 0;
      return s / 4294967296;
    };
  }

  /** Two accounts, each with a page open in two places; every call takes its own
   *  while and answers in any order, or not at all; the wallet kit fails now and
   *  then; pages are closed in the middle of anything; orders come and go; the key is
   *  changed, or taken off a wallet somewhere else; it is turned off and on. */
  async function story(seed: number, tell = false): Promise<Set<string>> {
    const w = world();
    const rnd = rng(seed);
    const chance = (p: number) => rnd() < p;
    const pick = <T>(items: readonly T[]): T => items[Math.floor(rnd() * items.length)];
    const between = (a: number, b: number) => a + rnd() * (b - a);
    const met = new Set<string>();
    const say = (...what: unknown[]) => void (tell && console.log(`${((w.clock.now - T0) / 1000).toFixed(1).padStart(9)}s`, ...what));
    if (tell) w.heard.tell = say;
    const queue: { at: number; go: () => void }[] = [];
    const wait = (ms: number) => new Promise<void>((resolve) => queue.push({ at: w.clock.now + ms, go: resolve }));
    const broke: string[] = [];
    const start = (name: string, run: () => Promise<unknown>) => void run().catch((e) => broke.push(`${name}: ${(e as Error).stack}`));
    const uncaught = (e: unknown) => broke.push(`nobody caught: ${(e as Error).stack}`);
    process.on("unhandledRejection", uncaught);
    /** Lets everything go on for so long. */
    async function hours(ms: number): Promise<void> {
      let there = false;
      void wait(ms).then(() => (there = true));
      for (let i = 0; !there; i += 1) {
        if (i > 200_000) throw new Error("the story never came to its end");
        await new Promise((resolve) => setImmediate(resolve));
        if (there) return;
        let due = queue.filter((q) => q.at <= w.clock.now);
        if (due.length === 0) {
          w.clock.now = Math.min(...queue.map((q) => q.at));
          due = queue.filter((q) => q.at <= w.clock.now);
        }
        const next = pick(due);
        queue.splice(queue.indexOf(next), 1);
        next.go();
      }
    }

    let quiet = false;
    const way = () => wait(quiet ? 20 : chance(0.1) ? between(500, 9_000) : between(10, 400));
    w.privy.way = way;
    w.privy.luck = (call) => {
      if (quiet || chance(0.88)) return null;
      const luck = pick<Luck>(["down", "lost", "down", { trouble: "later", said: "too_many_requests" }]);
      met.add(call === "writeList" ? `a list was ${luck === "lost" ? "written and its answer lost" : "sent into nothing"}` : "Privy did not answer");
      return luck;
    };
    w.privy.late = (land) => {
      if (chance(0.5)) start("a list that lands late", () => wait(between(1_000, 300_000)).then(land));
    };

    // ── the pages ──
    /** Who has a call under way. */
    const calling = new Map<string, number>();
    /** Wallets where a key was moved, and whoever did it is not there to say so. */
    const upset = new Set<string>();
    interface Page {
      user: string;
      is: PermitPage;
      open: boolean;
      /** Where it has moved a key and the server does not know it yet. */
      loose: Set<string>;
      lock: { is: Promise<unknown> };
      close: () => void;
      /** When its owner last said something here. */
      said: number;
    }
    /** What the server has been told by each of them. */
    const words = new Map<string, { what: "on" | "off"; at: number }[]>();
    function opened(user: string, lock: Page["lock"]): Page {
      let close = () => {};
      const closed = new Promise<void>((resolve) => (close = resolve));
      const page: Page = { user, open: true, loose: new Set(), lock, close, said: 0, is: null as never };
      const askedFor = new Map<string, string>();
      /** Nothing comes back to a page that was closed. (What it had sent was done.) */
      const its = async <T>(run: () => Promise<T>): Promise<T> => {
        const never = new Promise<never>(() => {});
        if (!page.open) return never;
        try {
          const got = await run();
          return page.open ? got : never;
        } catch (e) {
          if (!page.open) return never;
          throw e;
        }
      };
      const route = <T>(run: () => Promise<T>): Promise<T> =>
        its(async () => {
          await way();
          if (!quiet && chance(0.04)) throw new Error("offline");
          calling.set(user, (calling.get(user) ?? 0) + 1);
          const got = await run().finally(() => calling.set(user, (calling.get(user) as number) - 1));
          await way();
          if (!quiet && chance(0.04)) {
            met.add("the server's own answer was lost");
            throw new Error("the answer was lost");
          }
          return got;
        });
      const kit = <T>(run: () => Promise<T>): Promise<T> =>
        its(async () => {
          await wait(quiet ? 100 : chance(0.08) ? between(5_000, 140_000) : between(50, 2_000));
          if (!quiet && chance(0.06)) {
            met.add("the wallet kit failed");
            throw new Error("the kit");
          }
          return run();
        });
      const at = (wallet: PermitWallet) => w.privy.wallets.get(wallet.address) as PrivyWallet;
      // (Of what a page had sent before it was closed nobody will say anything.)
      const moves = (wallet: PermitWallet) => void (page.open ? page.loose : upset).add(wallet.address);
      const seconds = chance(0.5);
      page.is = createPermitPage({
        ask: (it) =>
          route(async () => {
            const [what, keys] = [it.do, it.do === "ask" && it.keys];
            if (it.do !== "ask") (words.get(user) ?? words.set(user, []).get(user))!.push({ what: it.do, at: it.askedAt as number });
            const a = await (it.do === "off" ? w.svc.off(user, it.askedAt) : it.do === "on" ? w.svc.on(user, RULES_VERSION, it.askedAt) : w.svc.ask(user, RULES_VERSION, keys));
            for (const s of a.sign) askedFor.set(s.askId, s.wallet.address);
            if (keys && (a.state === "off" || (a.state === "on" && !a.later))) page.loose.clear();
            say(user, what, keys ? "(and the keys)" : "", "→", a.state, a.sign.map((s) => `${s.askId} ${s.wallet.chain} ${s.key}`).join(), a.remove.length > 0 ? `remove ${a.remove.length}` : "", a.later ? "later" : "");
            return a;
          }),
        give: (askId, signature) =>
          route(async () => {
            const said = await w.svc.give(user, askId, signature);
            say(user, "signed", askId, "→", said);
            met.add(`a list was ${said}`);
            if (said === "done") page.loose.delete(askedFor.get(askId) as string);
            return said;
          }),
        hands: () =>
          !quiet && chance(0.05)
            ? null
            : {
                putKeyOn: (wallet, signerId, listId) =>
                  kit(async () => {
                    // (It reads what is there, and writes that back with this one.)
                    const there = at(wallet).signers;
                    await way();
                    moves(wallet);
                    at(wallet).signers = [...there, { id: signerId, lists: [listId] }];
                    say(user, "puts the key", signerId, "on", wallet.chain, "for", listId);
                  }),
                takeKeysOff: (wallet) =>
                  kit(async () => {
                    moves(wallet);
                    at(wallet).signers = [];
                    say(user, "takes the key off", wallet.chain);
                  }),
                signList: (wallet, listId, grants, expiresAt) => kit(async () => signed(`owner-of-${user}`, listId, rulesOf(wallet, PLACES[wallet.chain], grants), expiresAt)),
              },
        // (By the server's clock as its answers tell it: to the second, and never ahead.)
        now: () => (seconds ? Math.floor(w.clock.now / 1000) * 1000 : w.clock.now),
        sleep: wait,
        random: rnd,
        // (As a browser's locks do: one after the other, and a tab that is closed
        // lets go of it.)
        alone: (run) => {
          const turn = lock.is.then(() => (page.open ? run() : new Promise<never>(() => {})));
          lock.is = Promise.race([closed, turn.catch(() => undefined)]);
          return turn;
        },
      });
      return page;
    }
    /** Whoever says something says it until it is heard, or until they say something
     *  else there (usePermission.ts `say`). */
    function says(page: Page, what: "on" | "off"): void {
      tapped = Math.max(tapped + 1, w.clock.now);
      const at = tapped;
      page.said = at;
      void (async () => {
        for (let i = 0; i < 6 && page.open && page.said === at; i += 1) {
          try {
            await page.is.say(what, at);
            return;
          } catch {
            if (i > 0) met.add("a word was said more than once");
            await wait(between(600, 30_000));
          }
        }
      })();
    }
    let tapped = 0;
    const users = ["ann", "bob"];
    for (const u of users) w.account(u);
    // Two tabs of one browser take turns; two devices do not.
    const oneBrowser = chance(0.4);
    const pages = users.flatMap((user) => {
      const lock = { is: Promise.resolve() as Promise<unknown> };
      return [opened(user, lock), opened(user, oneBrowser ? lock : { is: Promise.resolve() })];
    });
    const loose = (address: string) => upset.has(address) || pages.some((p) => p.loose.has(address));
    const wallets = (user: string) => w.wallets.get(user) as PermitWallet[];

    function aThing() {
      const user = pick(users);
      const own = w.orders.filter((o) => o.userId === user && w.isLive(o));
      const its = pages.filter((p) => p.user === user);
      const r = rnd();
      if (r < 0.3 || own.length === 0) {
        const kind = pick(["limit-buy", "limit-buy", "limit-sell", "take-profit", "stop-loss"] as const);
        const o = w.order(user, pick(COINS), kind, kind === "limit-buy" && chance(0.6) ? { tpPct: 20, slPct: -20 } : kind === "limit-sell" ? { expiresAt: w.clock.now + 30 * DAY } : {});
        say(user, "places", kind, o.id);
        pick(its).is.look();
      } else if (r < 0.45) {
        const o = pick(own);
        o.status = "cancelled";
        say(user, "takes down", o.id);
        pick(its).is.look();
      } else if (r < 0.55) {
        const o = pick(own);
        o.status = "filled";
        if (o.kind === "limit-buy") for (const kind of ["take-profit", "stop-loss"] as const) if (o.tpPct !== null) w.order(user, COINS.find((c) => c.address === o.address) as Coin, kind, { parentId: o.id, sizeTokens: 5, sizePct: null, executor: o.executor === "notify" ? "notify" : "signer" });
        say(user, "has", o.id, "filled");
      } else if (r < 0.62) {
        say(user, "turns it off");
        met.add("it was turned off");
        says(pick(its), "off");
      } else if (r < 0.72) {
        say(user, "turns it on");
        says(pick(its), "on");
      } else if (r < 0.77) {
        const coin = pick(COINS);
        const said = pick<CoinSaid>([plain(coin.chain), plain(coin.chain, { curve: false, pool: coin.chain === "solana" ? "dex" : "0x00000000000000000000000000000000000000b1" }), plain(coin.chain, { payUsd: between(50, 9_000) }), { ok: false, why: "unread", said: "?" }, { ok: false, why: "not-ours", said: "?" }]);
        w.coins.set(`${coin.chain}:${coin.address}`, said);
      } else if (r < 0.8) {
        const wallet = pick(wallets(user));
        (w.privy.wallets.get(wallet.address) as PrivyWallet).signers = [];
        upset.add(wallet.address);
        met.add("the key was taken off somewhere else");
        say("somebody takes the key off", user, wallet.chain);
      } else if (r < 0.82) {
        w.settings.signerId = `sigma-${Math.floor(between(1, 4))}`;
        say("the key is now", w.settings.signerId);
        met.add("the key was changed");
      } else if (r < 0.86) {
        w.settings.on = !w.settings.on;
        say("the switch is", w.settings.on ? "on" : "off");
      } else if (r < 0.9) {
        w.clock.now += between(0, 20) * DAY;
      } else if (r < 0.96) {
        // Closed in the middle of whatever it was at, and opened again.
        const page = pick(its);
        page.open = false;
        page.is.stop();
        page.loose.forEach((x) => upset.add(x));
        if (page.loose.size > 0) met.add("a page was closed just after it had moved a key");
        page.close();
        const next = opened(user, page.lock);
        pages[pages.indexOf(page)] = next;
        say(user, "opens another page");
        next.is.look(true);
      }
    }

    /** Whose last word was a no, and has that been heard? Then it is off. */
    const said = (where: string) => {
      for (const [user, its] of words) {
        if ((calling.get(user) ?? 0) > 0) continue;
        const newest = its.reduce((a, b) => (b.at > a.at ? b : a));
        if (newest.what === "off") check(`${where}: a no is never undone by a yes that is older`, w.store.rows.filter((r) => r.userId === user).every((r) => r.offAt !== null), its);
      }
    };
    for (const p of [pages[0], pages[2]]) if (chance(0.8)) says(p, "on");
    for (let i = 0; i < 60 && fail <= 20; i += 1) {
      await hours(between(10, 20_000));
      aThing();
      if (chance(0.4)) pick(pages).is.look();
      await holds(w, `the story of seed ${seed}, step ${i}`, loose, (user) => (calling.get(user) ?? 0) > 0);
      said(`the story of seed ${seed}, step ${i}`);
    }

    // ── and then nothing more goes wrong ──
    quiet = true;
    w.settings.on = true;
    // (A coin that can be read, and none that has fallen by more than a buy has room for.)
    for (const c of COINS) {
      const said = w.coins.get(`${c.chain}:${c.address}`);
      const usual = plain(c.chain);
      if (!said?.ok || (usual.ok && said.facts.payUsd * PERMIT_COIN_FALL < usual.facts.payUsd)) w.coins.set(`${c.chain}:${c.address}`, usual);
    }
    for (const o of w.orders) if (o.expiresAt !== null && o.expiresAt < w.clock.now + 3 * DAY && w.isLive(o)) o.status = "expired";
    // (Longer than anything that is on its way takes.)
    await hours(15 * MIN);
    // (Whatever became of a key that nobody has said anything of: a page that is opened
    // has it looked at.)
    for (let i = 0; i < 2; i += 1) {
      for (const p of pages) p.is.look(i === 0);
      await hours(15 * MIN);
    }
    const calls = w.quiet();
    await hours(DAY);
    const name = `the story of seed ${seed}`;
    check(`${name}: when all is well, nobody asks for anything more`, eq(calls(), []) && pages.every((p) => !p.is.view().busy), calls().slice(0, 5));
    check(`${name}: nothing broke`, broke.length === 0, broke[0] ?? "");
    await holds(w, name);
    for (const user of users) {
      const rows = w.store.rows.filter((r) => r.userId === user);
      const live = w.orders.filter((o) => o.userId === user && w.isLive(o));
      const on = rows.length > 0 && rows.every((r) => r.offAt === null);
      check(`${name}: ${on ? "every order of an account that has agreed fills by itself" : "an account that has not has none that does"}`, live.every((o) => (o.executor === "signer") === on), live.map((o) => [o.id, o.kind, o.executor]));
      check(`${name}: its pages know what it said`, pages.filter((p) => p.user === user).every((p) => p.is.view().state === (rows.length === 0 ? "new" : on ? "on" : "off")));
      if (on && live.length > 0) met.add("orders that fill by themselves in the end");
      for (const r of rows) {
        const at = w.privy.wallets.get(r.wallet.address) as PrivyWallet;
        check(`${name}: there is one key of Sigma's at most`, at.signers.length <= 1, at);
        if (!on) check(`${name}: no key is left on a wallet of one that has turned it off`, at.signers.length === 0 && r.signerId === null, at);
        else if (r.verifiedAt !== null) {
          const its = new Set(live.filter((o) => o.wallet === r.wallet.address).map((o) => o.parentId ?? o.id));
          check(`${name}: a list holds what is live and nothing else`, (r.grants ?? []).every((g) => its.has(g.order)) && [...its].every((x) => r.grants?.some((g) => g.order === x)), [r.grants, [...its]]);
        }
      }
    }
    if (tell) for (const r of w.store.rows) console.log(show(r));
    if (tell) for (const p of pages) console.log(p.user, show(p.is.view()));
    process.off("unhandledRejection", uncaught);
    return met;
  }

  async function stories() {
    const runs = Math.max(1, Math.floor(Number(process.env.PERMIT_RUNS ?? "1") * 150));
    const met = new Map<string, number>();
    for (let i = 0; i < runs && fail < 20; i += 1) {
      const seed = 1 + i * 7919;
      try {
        for (const m of await story(seed)) met.set(m, (met.get(m) ?? 0) + 1);
      } catch (e) {
        check(`the story of seed ${seed} came to its end`, false, (e as Error).stack ?? "");
      }
    }
    const MUST = [
      "a list was done",
      "a list was ask-again",
      "a list was later",
      "a list was written and its answer lost",
      "a list was sent into nothing",
      "Privy did not answer",
      "the server's own answer was lost",
      "the wallet kit failed",
      "a page was closed just after it had moved a key",
      "it was turned off",
      "a word was said more than once",
      "the key was taken off somewhere else",
      "the key was changed",
      "orders that fill by themselves in the end",
    ];
    if (fail === 0) check(`the ${runs} stories between them came through everything there is`, MUST.every((m) => met.has(m)), MUST.filter((m) => !met.has(m)).join("; "));
  }
}

void main();

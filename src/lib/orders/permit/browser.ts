// Spot orders: the permission, on the owner's own page. It asks the server what is
// to be signed, puts Sigma's key on the wallet where it is not there yet, has the
// list signed, and hands the signature in. Pure but for its seams: the wallet kit,
// the route and the clock are handed to it (usePermission.ts). The stories of
// permit/service.check.ts run THIS file against the server's side.
//
// ── NOBODY WAITS FOR IT ──
// It is set off by whatever changes what a list must hold (`look`): a page that is
// opened, an order placed, changed, taken down or filled. It then goes on by
// itself until there is nothing left to do. An order placed meanwhile is its
// owner's to fill until its list is there, and fills by itself from then on.
//
// ── WHAT IS SIGNED ──
// The rules, and they are made on this side too, from the figures that the server
// sends (request.ts, where the kit is: src/lib/privy): in the shapes of rules.ts and
// no others. The figures, the list and the key are the server's word.
//
// ── WHO PUTS A KEY ON TAKES IT OFF AGAIN ──
// A page that has put the key on a wallet remembers it until the server has seen
// it there (`put`): where it hears that its owner has turned this off, it takes off
// again what it put there. And whichever way it has moved a key, it has the server
// look at the keys when it asks again (`keys`), as it does when a page is opened: one
// may have been taken off anywhere else. (That orders do not fill by themselves on
// this deployment right now is not its owner's word: then nothing is touched, and what
// it has moved is looked at later.)

import type { Grant, PermitAnswer, PermitGiven, PermitState, PermitToSign, PermitWallet } from "./types";

/** Nothing is begun for a list that will be over in less than this. */
export const SIGN_ROOM_MS = 30_000;
/** How often in a row the server is asked again at once, and after how long (with
 *  chance in it: two pages that wait for each other must not go on doing so). */
const SOON_MOST = 3;
const SOON_MS = 400;
/** How long it waits, time after time, where somebody could not be reached. After
 *  the last one the next change sets it off, or the next page. */
export const LATER_WAITS_MS: readonly number[] = [5_000, 15_000, 45_000, 60_000, 120_000];

/** The app's wallet kit, for the wallets of this account that Privy keep. Each of
 *  these rejects where it could not be done. */
export interface PermitHands {
  /** Sigma's key, held to this list. Never one without a list. */
  putKeyOn(wallet: PermitWallet, signerId: string, listId: string): Promise<void>;
  /** (Every key that was put on this wallet beside its owner's own: the kit takes
   *  them off together. Sigma puts on no other.) */
  takeKeysOff(wallet: PermitWallet): Promise<void>;
  /** Their owner's signature over this wallet's list holding the rules for these
   *  grants, until then. */
  signList(wallet: PermitWallet, listId: string, grants: readonly Grant[], expiresAt: number): Promise<string>;
}

export interface PermitPageDeps {
  /** The route. Rejects where the server did not answer, or refused. */
  ask(what: { do: "ask"; keys: boolean } | { do: "on" | "off"; askedAt: number | null }): Promise<PermitAnswer>;
  give(askId: string, signature: string): Promise<PermitGiven>;
  /** Null: the kit is not there yet. */
  hands(): PermitHands | null;
  /** The time, as near as can be, on the server's clock. */
  now(): number;
  sleep(ms: number): Promise<void>;
  /** From 0 up to 1. */
  random(): number;
  /** One page of this browser at a time. */
  alone<T>(run: () => Promise<T>): Promise<T>;
}

export interface PermitView {
  /** What the account has said. Null: the server has not been heard yet. */
  state: PermitState | null;
  /** The wallets that orders can fill by themselves from. */
  wallets: readonly PermitWallet[];
  /** Something is being seen to right now. */
  busy: boolean;
}

export interface PermitPage {
  view(): PermitView;
  follow(tell: () => void): () => void;
  /** What a list must hold may have changed. `opened`: a page was opened. */
  look(opened?: boolean): void;
  /** Its owner agrees, or no longer does. Resolves once the server has heard it,
   *  with what holds then; what follows from it goes on by itself. Rejects where
   *  the server did not answer. `askedAt`: when they said so, the same with every
   *  try of it. */
  say(what: "on" | "off", askedAt: number | null): Promise<PermitState>;
  /** The account on this page is another one now. */
  stop(): void;
}

type Next = "done" | "soon" | "later";
const RANK: Record<Next, number> = { done: 0, later: 1, soon: 2 };
const nameOf = (w: PermitWallet) => `${w.chain}:${w.network}:${w.address}`;

export function createPermitPage(deps: PermitPageDeps): PermitPage {
  let view: PermitView = { state: null, wallets: [], busy: false };
  const following = new Set<() => void>();
  const show = (next: Partial<PermitView>) => {
    view = { ...view, ...next };
    for (const tell of [...following]) tell();
  };

  let over = false;
  let running = false;
  /** `look` was called since the server was last asked. */
  let changed = false;
  let wake = () => {};
  /** How often its owner has said something here. */
  let said = 0;
  /** An answer to a look that was begun before this last changed is an old one. */
  let words = 0;
  /** Where this page has put the key, and nobody has seen it since. */
  const put = new Map<string, PermitWallet>();
  /** Where it has put one on or taken one off, and the server has not looked since. */
  const moved = new Set<string>();
  /** Nor has it since this page was opened. */
  let unseen = false;

  const rest = (ms: number) => Promise.race([deps.sleep(ms), new Promise<void>((goOn) => (wake = goOn))]);

  function look(opened = false): void {
    unseen ||= opened;
    changed = true;
    wake();
    if (!running) void errand(null);
  }

  /** Until there is nothing left to do. */
  async function errand(first: PermitAnswer | null): Promise<void> {
    running = true;
    let [soon, later] = [0, 0];
    for (let answer = first; !over; answer = null) {
      changed = false;
      const its = answer;
      let next: Next;
      try {
        next = await deps.alone(() => round(its));
      } catch {
        next = "later";
      }
      if (over) break;
      if (changed) [soon, later] = [0, 0];
      else if (next === "done") break;
      else if (next === "soon" && soon < SOON_MOST) {
        soon += 1;
        await rest(SOON_MS * (1 + 4 * deps.random()));
      } else if (later < LATER_WAITS_MS.length) {
        later += 1;
        await rest(LATER_WAITS_MS[later - 1]);
      } else break;
    }
    running = false;
  }

  /** Asks once, and does what it is told. */
  async function round(first: PermitAnswer | null): Promise<Next> {
    if (over) return "done";
    show({ busy: true });
    try {
      const then = words;
      const keys = first === null && (unseen || moved.size > 0);
      const answer = first ?? (await deps.ask({ do: "ask", keys }));
      if (over || words !== then) return "soon";
      show({ state: answer.state, wallets: answer.wallets });
      if (answer.state === "none") return answer.later ? "later" : "done";
      if (answer.state !== "on") {
        moved.clear();
        unseen = false;
        return await takeOff(answer);
      }
      // (Where it could look at all of them, every one that is not right is among
      // those to sign.)
      if (keys && !answer.later) {
        moved.clear();
        put.clear();
        unseen = false;
      }
      let next: Next = answer.later ? "later" : "done";
      for (const one of answer.sign) {
        const its = await sign(one).catch((): Next => "later");
        if (RANK[its] > RANK[next]) next = its;
      }
      return next;
    } finally {
      show({ busy: false });
    }
  }

  async function sign(one: PermitToSign): Promise<Next> {
    const { wallet, listId, signerId, key, grants, expiresAt, askId } = one;
    const name = nameOf(wallet);
    const hands = deps.hands();
    if (over || hands === null) return "later";
    if (expiresAt - deps.now() < SIGN_ROOM_MS) return "soon";
    if (key !== "there") {
      moved.add(name);
      put.set(name, wallet);
      if (key === "replace") await hands.takeKeysOff(wallet);
      await hands.putKeyOn(wallet, signerId, listId);
    }
    const signature = await hands.signList(wallet, listId, grants, expiresAt);
    const given = await deps.give(askId, signature);
    if (given === "done") {
      put.delete(name);
      moved.delete(name);
    }
    return given === "done" || given === "later" ? given : "soon";
  }

  /** Its owner has turned it off: no wallet is to carry the key. */
  async function takeOff(answer: PermitAnswer): Promise<Next> {
    const from = new Map([...put, ...answer.remove.map((w) => [nameOf(w), w] as const)]);
    if (from.size === 0) return answer.later ? "later" : "done";
    const hands = deps.hands();
    if (hands === null) return "later";
    for (const [name, wallet] of from) {
      moved.add(name);
      await hands.takeKeysOff(wallet);
      put.delete(name);
    }
    // The server sees it as it is asked again.
    return "soon";
  }

  return {
    view: () => view,
    follow(tell) {
      following.add(tell);
      return () => void following.delete(tell);
    },
    look,
    async say(what, askedAt) {
      const mine = (said += 1);
      words += 1;
      const answer = await deps.ask({ do: what, askedAt });
      // (They have said something else since: the answer to that is what holds.)
      if (mine !== said) return answer.state;
      words += 1;
      show({ state: answer.state, wallets: answer.wallets });
      if (running) look();
      else void errand(answer);
      return answer.state;
    },
    stop() {
      over = true;
      wake();
    },
  };
}

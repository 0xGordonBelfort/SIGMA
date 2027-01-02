// Self-check for the permission on the owner's page (browser.ts): what it does with
// one answer of the server's, in which order, and when it stops.
// Run:
//   npx tsx src/lib/orders/permit/browser.check.ts
// Pure: no kit, no route, and time is a clock moved by hand. (Its stories, against
// the server's side of it, are in service.check.ts.)
import { isDeepStrictEqual } from "node:util";
import type { PermitHands } from "./browser";
import type { Grant, PermitAnswer, PermitGiven, PermitToSign, PermitWallet } from "./types";

let pass = 0;
let fail = 0;
let last = "nothing";
let finished = false;
process.on("exit", () => {
  if (finished) return;
  console.error(`FAIL the check stopped in the middle, after: ${last}`);
  process.exitCode = 1;
});
function check(name: string, ok: boolean, detail: unknown = "") {
  last = name;
  if (ok) pass += 1;
  else {
    fail += 1;
    console.error(`FAIL ${name}${detail === "" ? "" : `: ${JSON.stringify(detail).slice(0, 900)}`}`);
  }
}
const eq = (a: unknown, b: unknown) => isDeepStrictEqual(a, b);

const T0 = Date.UTC(2026, 11, 29, 12);
const SOL: PermitWallet = { chain: "solana", network: "devnet", address: "9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin" };
const HOOD: PermitWallet = { chain: "robinhood", network: "46630", address: "0x00000000000000000000000000000000000000ee" };
const PLACES = {
  solana: { curve: "NLLtPSqZ5Tc1PJ3uZmATojJuDj74GetdkkYbioSigma", dex: "dwxaow2gx8FP9XyYtqviqGiF3HpWdpcbvrKZcESigma" },
  robinhood: { curve: "0x00000000000000000000000000000000000000c1", dex: null },
};
const GRANT: Grant = { order: "o1", token: "So11111111111111111111111111111111111111112", side: "sell", most: null, least: null, until: 1_800_000_000, curve: true, pool: "dex", program: "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb" };
const toSign = (over: Partial<PermitToSign> = {}): PermitToSign => ({ askId: "ask1", wallet: SOL, listId: "list1", signerId: "sigma", grants: [GRANT], expiresAt: T0 + 120_000, key: "add", ...over });
const says = (over: Partial<PermitAnswer> = {}): PermitAnswer => ({ state: "on", wallets: [SOL, HOOD], sign: [], remove: [], later: false, ...over });

async function main() {
  const { LATER_WAITS_MS, SIGN_ROOM_MS, createPermitPage } = await import("./browser");
  const { listRequest, mayBeSigned } = await import("./request");
  const { rulesOf } = await import("./rules");

  /** A page whose every seam writes down what it was asked, in turn. */
  function page() {
    const clock = { now: T0 };
    const log: string[] = [];
    const slept: number[] = [];
    const signedOver: Parameters<PermitHands["signList"]>[] = [];
    /** When its owner said what they said. */
    const times: (number | null)[] = [];
    /** What the route answers, in turn. Past the end: nothing to do. */
    const answers: (PermitAnswer | Error)[] = [];
    const given: (PermitGiven | Error)[] = [];
    const at: { ask: () => Promise<void>; kit: (what: string) => Promise<void>; sleep: (ms: number) => Promise<void> } = { ask: async () => {}, kit: async () => {}, sleep: async () => {} };
    const kit = { there: true };
    /** How often it took its turn among the browser's tabs. */
    const turns = { taken: 0 };
    const next = <T>(from: (T | Error)[], or: T): T => {
      const is = from.length > 0 ? (from.shift() as T | Error) : or;
      if (is instanceof Error) throw is;
      return is;
    };
    const hands: PermitHands = {
      async putKeyOn(wallet, signerId, listId) {
        log.push(`key ${signerId} on ${wallet.chain} for ${listId}`);
        await at.kit("put");
      },
      async takeKeysOff(wallet) {
        log.push(`keys off ${wallet.chain}`);
        await at.kit("take");
      },
      async signList(wallet, listId, grants, expiresAt) {
        log.push(`sign ${listId}`);
        await at.kit("sign");
        signedOver.push([wallet, listId, grants, expiresAt]);
        return `signature of ${listId}`;
      },
    };
    const is = createPermitPage({
      async ask(what) {
        log.push(what.do === "ask" && what.keys ? "ask (keys)" : what.do);
        if (what.do !== "ask") times.push(what.askedAt);
        await at.ask();
        return next(answers, says());
      },
      async give(askId, signature) {
        log.push(`give ${askId}: ${signature}`);
        return next(given, "done");
      },
      hands: () => (kit.there ? hands : null),
      now: () => clock.now,
      async sleep(ms) {
        slept.push(ms);
        clock.now += ms;
        await at.sleep(ms);
      },
      random: () => 0.5,
      alone: (run) => {
        turns.taken += 1;
        return run();
      },
    });
    const idle = async () => {
      for (let i = 0; i < 400; i += 1) await Promise.resolve();
      for (let i = 0; i < 5; i += 1) await new Promise((r) => setImmediate(r));
    };
    return { is, clock, log, slept, signedOver, times, answers, given, at, kit, turns, idle };
  }
  type P = ReturnType<typeof page>;
  const scene = async (name: string, run: (p: P) => Promise<void>) => {
    const p = page();
    try {
      await run(p);
    } catch (e) {
      check(`${name}: the scene stopped: ${(e as Error).stack}`, false);
    }
  };

  await scene("a list to sign", async (p) => {
    check("nothing is known before the server has been heard", eq(p.is.view(), { state: null, wallets: [], busy: false }));
    let told = 0;
    const leave = p.is.follow(() => (told += 1));
    p.answers.push(says({ sign: [toSign(), toSign({ askId: "ask2", listId: "list2", wallet: HOOD, key: "there", grants: [] })] }));
    p.is.look();
    check("it is at work, and says so", p.is.view().busy);
    await p.idle();
    check("the key goes on first, then the list is signed, then it is handed in", eq(p.log, ["ask", "key sigma on solana for list1", "sign list1", "give ask1: signature of list1", "sign list2", "give ask2: signature of list2"]), p.log);
    check("each is signed for its own wallet, with its own figures and until its own time", eq(p.signedOver, [[SOL, "list1", [GRANT], T0 + 120_000], [HOOD, "list2", [], T0 + 120_000]]), p.signedOver);
    check("done: it stops, and knows how things stand", eq(p.is.view(), { state: "on", wallets: [SOL, HOOD], busy: false }) && told > 0);
    leave();
    const before = told;
    p.is.look();
    await p.idle();
    check("who has left is told nothing", told === before);
    check("nothing to sign: it asks once, and rests", eq(p.log.slice(6), ["ask"]) && p.slept.length === 0);
    check("each time in its turn", p.turns.taken === 2, p.turns);
  });

  await scene("a key in the place of another", async (p) => {
    p.answers.push(says({ sign: [toSign({ key: "replace" })] }));
    p.is.look();
    await p.idle();
    check("the old one comes off first", eq(p.log.slice(1, 4), ["keys off solana", "key sigma on solana for list1", "sign list1"]));
  });

  await scene("no time left", async (p) => {
    p.answers.push(says({ sign: [toSign({ expiresAt: T0 + SIGN_ROOM_MS - 1 })] }), says({ sign: [toSign({ askId: "ask2" })] }));
    p.is.look();
    await p.idle();
    check("nothing is put on a wallet for a list that is as good as over: it asks for another", eq(p.log.slice(0, 3), ["ask", "ask", "key sigma on solana for list1"]) && p.log.at(-1) === "give ask2: signature of list1", p.log);
  });

  await scene("the kit is not there yet", async (p) => {
    p.kit.there = false;
    p.answers.push(says({ sign: [toSign()] }), says({ sign: [toSign()] }), says({ sign: [toSign({ expiresAt: T0 + 300_000 })] }));
    p.at.sleep = async () => void (p.slept.length === 2 && (p.kit.there = true));
    p.is.look();
    await p.idle();
    check("it comes back for it, less and less often", eq(p.slept, LATER_WAITS_MS.slice(0, 2)) && p.log.at(-1)?.startsWith("give") === true, [p.slept, p.log]);
  });

  await scene("somebody does not answer", async (p) => {
    for (let i = 0; i < 20; i += 1) p.answers.push(new Error("offline"));
    p.is.look();
    await p.idle();
    check("it tries so many times, and then leaves it", eq(p.slept, [...LATER_WAITS_MS]) && p.log.length === LATER_WAITS_MS.length + 1 && !p.is.view().busy && p.is.view().state === null, p.slept);
    p.answers.length = 0;
    p.is.look();
    await p.idle();
    check("... until something changes", p.is.view().state === "on");
  });

  await scene("the server could not see to all of it", async (p) => {
    p.answers.push(says({ later: true, sign: [toSign()] }), says({ later: true }));
    p.is.look();
    await p.idle();
    check("what there is is signed, and the rest is asked for again", eq(p.log.filter((l) => l.startsWith("give")).length, 1) && p.log.filter((l) => l.startsWith("ask")).length === 3 && eq(p.slept, LATER_WAITS_MS.slice(0, 2)), [p.log, p.slept]);
  });

  await scene("not wanted any more", async (p) => {
    for (let i = 0; i < 30; i += 1) p.answers.push(says({ sign: [toSign({ key: "there", expiresAt: T0 + 9_000_000 })] }));
    for (let i = 0; i < 30; i += 1) p.given.push(i % 2 ? "refused" : "ask-again");
    p.is.look();
    await p.idle();
    check("it asks again at once, a few times; then as if nobody had answered; and then no more", p.slept.length === 3 + LATER_WAITS_MS.length && p.slept.slice(0, 3).every((ms) => ms > 400 && ms < 2_100) && eq(p.slept.slice(3), [...LATER_WAITS_MS]), p.slept);
  });

  await scene("something changes while it is at work", async (p) => {
    p.answers.push(says({ sign: [toSign()] }), says());
    p.at.kit = async (what) => void (what === "sign" && p.is.look());
    p.is.look();
    await p.idle();
    check("it asks once more when it is through, and does not begin a second time", eq(p.log.filter((l) => l.startsWith("ask")), ["ask", "ask"]) && p.slept.length === 0, p.log);
  });

  await scene("something changes while it rests", async (p) => {
    p.answers.push(new Error("offline"));
    let goOn = () => {};
    p.at.sleep = () => new Promise<void>((r) => (goOn = r));
    p.is.look();
    await p.idle();
    check("(it rests)", p.log.length === 1 && p.slept.length === 1);
    p.is.look();
    await p.idle();
    check("it does not wait for the end of that", p.log.length === 2 && p.is.view().state === "on");
    goOn();
    await p.idle();
    check("... whose end sets nothing off", p.log.length === 2);
  });

  await scene("their owner says something", async (p) => {
    p.answers.push(says({ state: "new" }));
    p.is.look();
    await p.idle();
    check("(never asked)", p.is.view().state === "new");
    p.answers.push(says({ sign: [toSign()] }));
    check("agreed: that is said once the server has it", (await p.is.say("on", T0)) === "on" && p.is.view().state === "on");
    await p.idle();
    check("... and what came with it is seen to, without asking again", eq(p.log.slice(1), ["on", "key sigma on solana for list1", "sign list1", "give ask1: signature of list1"]), p.log);
    p.answers.push(new Error("offline"));
    let said = "";
    await p.is.say("off", T0 + 5).catch((e: Error) => (said = e.message));
    check("not heard: they are told so, and it is as it was", said === "offline" && p.is.view().state === "on");
    p.answers.push(says({ state: "off", remove: [SOL, HOOD] }), says({ state: "off" }));
    check("off: that is so at once", (await p.is.say("off", null)) === "off" && p.is.view().state === "off");
    check("... and with each goes the time that they said it, where the page knows it", eq(p.times, [T0, T0 + 5, null]), p.times);
    await p.idle();
    check("... the keys come off, and the server is told", eq(p.log.slice(6), ["off", "keys off solana", "keys off robinhood", "ask (keys)"]), p.log);
  });

  await scene("turned off in the middle", async (p) => {
    p.answers.push(says({ sign: [toSign()] }));
    let off: Promise<unknown> = Promise.resolve();
    p.at.kit = async (what) => {
      if (what !== "put") return;
      p.at.kit = async () => {};
      p.answers.push(says({ state: "off" }), says({ state: "off" }), says({ state: "off" }));
      p.given.push("ask-again");
      off = p.is.say("off", T0);
    };
    p.is.look();
    await p.idle();
    await off;
    await p.idle();
    check("a page that had just put the key on takes it off again, whether or not it is told to", p.log.includes("keys off solana") && p.log.indexOf("keys off solana") > p.log.indexOf("key sigma on solana for list1") && p.log.at(-1) === "ask (keys)" && p.is.view().state === "off", p.log);
  });

  await scene("an answer that is older than what its owner said", async (p) => {
    let answer = () => {};
    p.at.ask = () => new Promise<void>((r) => (answer = r));
    p.is.look();
    await p.idle();
    const first = answer;
    p.at.ask = async () => {};
    // (The first one was asked for before, and is answered after.)
    p.answers.push(says({ state: "off" }));
    const said = await p.is.say("off", T0);
    const seen: unknown[] = [];
    p.is.follow(() => seen.push(p.is.view().state));
    p.answers.push(says({ state: "on", sign: [toSign()] }), says({ state: "off" }));
    first();
    await p.idle();
    check("nobody sees it, and nothing is done on it", !seen.includes("on") && !p.log.some((l) => l.startsWith("key")), [seen, p.log]);
    check("does not count", said === "off" && p.is.view().state === "off" && p.log.filter((l) => l === "ask").length === 2, [p.log, p.is.view()]);
  });

  await scene("they say one thing, and then another", async (p) => {
    // (The first is on its way for long, and is answered after the second.)
    let answer = () => {};
    p.at.ask = () => new Promise<void>((r) => (answer = r));
    const yes = p.is.say("on", T0);
    await p.idle();
    p.at.ask = async () => {};
    p.answers.push(says({ state: "off", remove: [SOL] }), says({ state: "off" }));
    const no = await p.is.say("off", T0 + 5);
    await p.idle();
    const seen: unknown[] = [];
    p.is.follow(() => seen.push(p.is.view().state));
    p.answers.push(says({ state: "on", sign: [toSign()] }));
    answer();
    await yes;
    await p.idle();
    check("what they said last is what holds, whichever is answered last", no === "off" && p.is.view().state === "off" && !seen.includes("on") && !p.log.some((l) => l.startsWith("key sigma")), [seen, p.log]);
  });

  await scene("the switch is off right now", async (p) => {
    p.answers.push(says({ sign: [toSign()] }), says({ state: "none", wallets: [] }));
    p.given.push("later");
    p.is.look();
    await p.idle();
    check("nothing is touched", !p.log.some((l) => l.startsWith("keys off")) && p.is.view().state === "none" && !p.is.view().busy, p.log);
    p.answers.push(says());
    p.is.look();
    await p.idle();
    check("... and what it had moved it says when it is on again", p.log.at(-1) === "ask (keys)");
    p.is.look();
    await p.idle();
    check("... once", p.log.at(-1) === "ask");
  });

  await scene("the kit fails in the middle", async (p) => {
    p.answers.push(says({ sign: [toSign(), toSign({ askId: "ask2", listId: "list2", wallet: HOOD, key: "there", grants: [] })] }));
    let once = true;
    p.at.kit = async (what) => {
      if (what === "put" && once) {
        once = false;
        throw new Error("the kit");
      }
    };
    p.is.look();
    await p.idle();
    check("the other wallet's is signed all the same, and the server is asked to look again", eq(p.log, ["ask", "key sigma on solana for list1", "sign list2", "give ask2: signature of list2", "ask (keys)"]) && eq(p.slept, [LATER_WAITS_MS[0]]), p.log);
  });

  await scene("a page that is opened", async (p) => {
    p.is.look(true);
    await p.idle();
    p.is.look();
    await p.idle();
    check("whether the keys are still there is asked as well, and once", eq(p.log, ["ask (keys)", "ask"]), p.log);
    p.answers.push(says({ later: true }));
    p.is.look(true);
    await p.idle();
    check("... and again where they could not all be looked at", eq(p.log.slice(2), ["ask (keys)", "ask (keys)"]), p.log);
    p.answers.push(says({ state: "new" }));
    p.is.look(true);
    await p.idle();
    p.is.look();
    await p.idle();
    check("... and not where there are none", eq(p.log.slice(4), ["ask (keys)", "ask"]), p.log);
  });

  await scene("another account's page now", async (p) => {
    p.answers.push(says({ sign: [toSign()] }));
    p.at.ask = async () => p.is.stop();
    p.is.look();
    await p.idle();
    check("nothing more is done", eq(p.log, ["ask"]) && !p.is.view().busy);
  });

  await scene("another account's page between two wallets", async (p) => {
    p.answers.push(says({ sign: [toSign(), toSign({ askId: "ask2", listId: "list2", wallet: HOOD })] }));
    p.at.kit = async (what) => void (what === "sign" && p.is.stop());
    p.is.look();
    await p.idle();
    check("the other one is left alone", !p.log.some((l) => l.includes("robinhood") || l.includes("list2")), p.log);
  });

  // The request that such a signature is over.
  const of = { appId: "an-app", wallet: SOL, places: PLACES.solana, listId: "fmfdj6yqly31huorjqzq38zc", grants: [GRANT], expiresAt: T0 };
  check(
    "what is signed is one request of Privy's, word for word: this list, these rules, this app, until then",
    eq(listRequest(of), {
      version: 1,
      method: "PATCH",
      url: "https://api.privy.io/v1/policies/fmfdj6yqly31huorjqzq38zc",
      body: { rules: rulesOf(SOL, PLACES.solana, [GRANT]) },
      headers: { "privy-app-id": "an-app", "privy-request-expiry": String(T0) },
    })
  );
  const refused = [{ listId: "" }, { listId: "../wallets/x" }, { listId: "abcdefgh/rules" }, { listId: "abcdefgh?x=1" }, { listId: "abcdefgh\n" }, { appId: "" }, { expiresAt: NaN }, { expiresAt: T0 + 0.5 }].filter((over) => {
    try {
      listRequest({ ...of, ...over });
      return true;
    } catch {
      return false;
    }
  });
  check("nothing else can be asked for by a list's name, an app or a time", refused.length === 0, refused);
  check(
    "it is signed for minutes, on a device whose clock is wrong by hours as well, and never for days",
    mayBeSigned(T0 + 120_000, T0) && mayBeSigned(T0, T0) && mayBeSigned(T0 + 120_000 + 86_400_000, T0) && ![120_001 + 86_400_000, 2 * 86_400_000, 90 * 86_400_000, NaN, Infinity].some((ms) => mayBeSigned(T0 + ms, T0))
  );

  // ── When this browser last saw to it (due.ts) ──
  {
    const { SEE_TO_IT_EVERY_MS, dueNow, heardThat } = await import("./due");
    const real = { now: Date.now, kept: Object.getOwnPropertyDescriptor(globalThis, "localStorage") };
    const kept = new Map<string, string>();
    let now = T0;
    Date.now = () => now;
    const storage = (get: () => unknown) => Object.defineProperty(globalThis, "localStorage", { configurable: true, get });
    storage(() => ({ getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) }));
    const its = [SOL.address, HOOD.address];
    const at = (ms: number, whose = its) => ((now = T0 + ms), dueNow(whose));
    check("nobody has agreed in this browser: nothing is ever due", !at(0) && !at(400 * 86_400_000) && kept.size === 0);
    for (const state of ["new", "off", "none"] as const) heardThat(state, its);
    check("... and nothing that is not a yes makes it so", kept.size === 0);
    now = T0;
    heardThat("on", its);
    check("somebody has: once a day, and once only", !at(SEE_TO_IT_EVERY_MS - 1) && at(SEE_TO_IT_EVERY_MS) && !at(SEE_TO_IT_EVERY_MS) && !at(2 * SEE_TO_IT_EVERY_MS - 1) && at(2 * SEE_TO_IT_EVERY_MS));
    heardThat("none", its);
    check("that nothing fills by itself just now is not their word", at(4 * SEE_TO_IT_EVERY_MS));
    now = T0;
    check("a clock that was set back holds nothing up", dueNow(its));
    heardThat("off", its);
    check("turned off: no more", !at(9 * SEE_TO_IT_EVERY_MS) && kept.size === 0);
    heardThat("on", its);
    for (const nonsense of ["", "soon"]) {
      for (const key of kept.keys()) kept.set(key, nonsense);
      check("a mark that is no time is an old one, once", dueNow(its) && !dueNow(its), nonsense);
    }
    // Two accounts that sign in to one browser in turns.
    const others = [SOL.address.split("").reverse().join(""), HOOD.address.replace(/.$/, "7")];
    heardThat("on", its);
    for (const state of ["new", "off", "none"] as const) heardThat(state, others);
    const day = now - T0 + SEE_TO_IT_EVERY_MS;
    check("what another account says there is nothing to this one", !at(day, others) && at(day));
    heardThat("on", others);
    check("... nor does seeing to the one put the other off", at(day + SEE_TO_IT_EVERY_MS, others) && dueNow(its) && !dueNow(others) && !dueNow(its));
    heardThat("off", others);
    check("... and one of them turns it off for itself alone", !at(day + 3 * SEE_TO_IT_EVERY_MS, others) && dueNow(its));
    check("an address is the same one however the kit spells it", at(day + 4 * SEE_TO_IT_EVERY_MS, [HOOD.address.toUpperCase().replace("0X", "0x")]));
    now = T0 + day + 5 * SEE_TO_IT_EVERY_MS;
    heardThat("on", [HOOD.address]);
    check("one of its wallets was seen to within the day: that is enough", !dueNow(its));
    check("no wallets yet: nothing is due, and nothing is lost", !at(day + 6 * SEE_TO_IT_EVERY_MS, []) && dueNow(its));
    storage(() => {
      throw new Error("blocked");
    });
    heardThat("on", its);
    check("a browser that keeps nothing holds nothing up either", !dueNow(its));
    Date.now = real.now;
    if (real.kept) Object.defineProperty(globalThis, "localStorage", real.kept);
    else delete (globalThis as { localStorage?: unknown }).localStorage;
  }

  finished = true;
  console.log(`permission page: ${pass} passed, ${fail} failed`);
  if (fail > 0) process.exit(1);
}

void main();

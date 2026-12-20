// Hearts that are saved (M2): the components themselves, run.
//
// hearts.static.test.ts pins how the surfaces are wired by reading their code.
// This file runs them. Each component's own source is transpiled and called
// with a small stand-in for React's hooks. Every import is a stand-in except
// the two doors (src/lib/hearts), which are the real ones, given a stand-in
// fetch, a stand-in localStorage and their own clock. Nothing real is loaded:
// no DOM, no network, no browser storage, and nothing global is replaced.
//
// A press is the heart's own onClick, and what is asserted is what the next
// render shows, what was sent, what was said and what the stamp holds.
//
//   npx tsx --test tests/remediation/*.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import * as vm from "node:vm";
import * as ts from "typescript";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const NOT_SAVED = "Couldn't save that heart — try again.";

// ── the world a component runs in ───────────────────────────────────────────

type Reply = { status: number; body?: unknown } | "no answer";
/** One world per scenario: its storage, its clock, and everything a press sends or says. */
function makeWorld() {
  const stamps = new Map<string, string>();
  const sent: { url: string; method: string | undefined; body: unknown }[] = [];
  const said: string[] = [];
  const world = {
    stamps,
    sent,
    said,
    /** Times the reward animation was started. Each one puts +1 on the footer's counter. */
    rewards: 0,
    /** What the footer's counter was told to give back. */
    revoked: 0,
    now: 1_800_000_000_000,
    /** What the next request is answered with; a promise holds the answer back. */
    reply: { status: 200, body: { ok: true } } as Reply | Promise<Reply>,
    localStorage: {
      getItem: (key: string) => stamps.get(key) ?? null,
      setItem: (key: string, value: string) => void stamps.set(key, String(value)),
      removeItem: (key: string) => void stamps.delete(key),
    },
    fetch: async (url: string, init?: { method?: string; body?: string }) => {
      sent.push({ url, method: init?.method, body: init?.body === undefined ? undefined : JSON.parse(init.body) });
      const reply = await world.reply;
      if (reply === "no answer") throw new TypeError("fetch failed");
      return new Response(reply.body === undefined ? null : JSON.stringify(reply.body), { status: reply.status });
    },
  };
  return world;
}
type World = ReturnType<typeof makeWorld>;

// ── a stand-in for React: hooks that keep their cells between renders ───────

type El = { type: unknown; props: Record<string, unknown> };
const isEl = (x: unknown): x is El => typeof x === "object" && x !== null && "type" in x && "props" in x;
function walk(node: unknown, visit: (el: El) => void): void {
  if (Array.isArray(node)) {
    for (const child of node) walk(child, visit);
  } else if (isEl(node)) {
    visit(node);
    walk(node.props.children, visit);
  }
}
function find(node: unknown, what: string, matches: (el: El) => boolean): El {
  let hit: El | undefined;
  walk(node, (el) => {
    if (!hit && matches(el)) hit = el;
  });
  assert.ok(hit, `expected the render to hold ${what}`);
  return hit;
}
function textOf(node: unknown): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join("");
  return isEl(node) ? textOf(node.props.children) : "";
}
/** The number a chip shows: its count span, not the "+1" pulse that sits beside it. */
function countIn(chip: El): number {
  const span = find(chip, "a count", (el) => el.type === "span" && String(el.props.className ?? "").includes("sigma-count-pop"));
  return Number(textOf(span).replace(/[^0-9]/g, ""));
}
const element = (type: unknown, props: Record<string, unknown>, key?: unknown): El => ({ type, props: { ...props, key } });
const JSX_RUNTIME = { Fragment: "Fragment", jsx: element, jsxs: element };

type Cell = { value?: unknown; deps?: readonly unknown[]; cleanup?: () => void };
function makeReact() {
  const cells: Cell[] = [];
  let cursor = 0;
  let effects: (() => void)[] = [];
  let renderAgain = false;
  const cell = (): { cell: Cell; fresh: boolean } => {
    const fresh = cells[cursor] === undefined;
    if (fresh) cells[cursor] = {};
    return { cell: cells[cursor++], fresh };
  };
  const same = (a: readonly unknown[] | undefined, b: readonly unknown[] | undefined) =>
    a !== undefined && b !== undefined && a.length === b.length && a.every((x, i) => Object.is(x, b[i]));
  const useEffect = (run: () => void | (() => void), deps?: readonly unknown[]) => {
    const { cell: c, fresh } = cell();
    if (!fresh && same(c.deps, deps)) return;
    // An effect with no deps runs after every render and asks for no other.
    if (fresh || deps !== undefined) renderAgain = true;
    effects.push(() => {
      c.cleanup?.();
      const cleanup = run();
      c.deps = deps;
      c.cleanup = typeof cleanup === "function" ? cleanup : undefined;
    });
  };
  const hooks = {
    useState(initial: unknown) {
      const { cell: c, fresh } = cell();
      if (fresh) c.value = typeof initial === "function" ? (initial as () => unknown)() : initial;
      const set = (next: unknown) => {
        c.value = typeof next === "function" ? (next as (prev: unknown) => unknown)(c.value) : next;
      };
      return [c.value, set];
    },
    useRef(initial: unknown) {
      const { cell: c, fresh } = cell();
      if (fresh) c.value = { current: initial };
      return c.value;
    },
    useMemo(make: () => unknown, deps?: readonly unknown[]) {
      const { cell: c, fresh } = cell();
      if (fresh || !same(c.deps, deps)) {
        c.value = make();
        c.deps = deps;
      }
      return c.value;
    },
    useEffect,
  };
  /** Render, run the effects whose deps changed, and render again until they are quiet. */
  function render(component: (props: unknown) => unknown, props: unknown): unknown {
    for (let pass = 0; pass < 8; pass++) {
      cursor = 0;
      effects = [];
      renderAgain = false;
      const tree = component(props);
      // Every object ref in the output gets an element, as the DOM would give it.
      walk(tree, (el) => {
        const ref = el.props.ref;
        if (typeof ref === "object" && ref !== null && "current" in ref) {
          (ref as { current: unknown }).current = { getBoundingClientRect: () => ({ left: 0, top: 0, width: 12, height: 12 }) };
        }
      });
      for (const run of effects) run();
      if (!renderAgain) return tree;
    }
    throw new Error("the component's effects did not settle");
  }
  return { hooks, render };
}

// ── loading a source file with stand-ins for its imports ────────────────────

/** Stands in for an import this file gives no stand-in for: any member, called or rendered, is nothing. */
const INERT: unknown = new Proxy(function () {}, {
  get: (_target, member) => (member === "__esModule" ? true : INERT),
  apply: () => null,
});
const compiled = new Map<string, string>();
function load(file: string, imports: Record<string, unknown>, world: World): Record<string, unknown> {
  let js = compiled.get(file);
  if (js === undefined) {
    js = ts.transpileModule(readFileSync(file, "utf8"), {
      fileName: file,
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
    }).outputText;
    compiled.set(file, js);
  }
  const mod: { exports: Record<string, unknown> } = { exports: {} };
  // The module's clock is the world's, and so is everything it would reach a browser for.
  class WorldDate extends Date {
    static now() {
      return world.now;
    }
  }
  const noop = () => {};
  const windowStandIn = { localStorage: world.localStorage, setTimeout: () => 0, clearTimeout: noop, addEventListener: noop, removeEventListener: noop };
  const documentStandIn = { body: {}, addEventListener: noop, removeEventListener: noop };
  vm.compileFunction(js, ["require", "module", "exports", "fetch", "window", "document", "globalThis", "Date"], { filename: file })(
    (name: string) => (name in imports ? imports[name] : INERT),
    mod,
    mod.exports,
    world.fetch,
    windowStandIn,
    documentStandIn,
    { localStorage: world.localStorage },
    WorldDate
  );
  return mod.exports;
}
/** The two real doors, in this world. */
function doors(world: World) {
  const cue = load("src/lib/hearts/postCueHeart.ts", {}, world);
  const callout = load("src/lib/hearts/postCalloutHeart.ts", { "./postCueHeart": cue }, world);
  return { cue, callout };
}
/** What every surface imports: React, and the stand-ins that record what was said and rewarded. */
function shared(world: World, react: ReturnType<typeof makeReact>): Record<string, unknown> {
  return {
    react: react.hooks,
    "react/jsx-runtime": JSX_RUNTIME,
    "@/lib/utils": { cn: (...parts: unknown[]) => parts.filter(Boolean).join(" ") },
    "@/lib/ui/toast": { toast: (text: string) => void world.said.push(text) },
    "@/components/rewards/DiamondRewards": {
      useDiamondRewards: () => ({ rewardFromHeart: () => void world.rewards++, revokeBonus: (amount: number) => void (world.revoked += amount) }),
    },
  };
}
const PRESS = { stopPropagation() {}, preventDefault() {} };
/** Let a press's request and its answer run to the end. */
async function settle(): Promise<void> {
  for (let i = 0; i < 12; i++) await new Promise((resolve) => setImmediate(resolve));
}
const present = (file: string, component: string) => existsSync(file) && readFileSync(file, "utf8").includes(component);

// ── the cue surfaces: the CueHeart ledger, by useCardEngagement's rules ─────

const SEED_HEARTS = 5;
const SEED_DIAMONDS = 10;
const MINT = "MintOfTheTokenOnScreen";
const CUE_STAMP = `sigma:heart:${MINT}`;
const LAUNCH = { mint: MINT, name: "Token", ticker: "TKN", emoji: "x", kind: "fair", phase: "graduated", change24h: 1, marketCapUsd: 1000, creator: "someone", launchedAt: "2026-01-01T00:00:00.000Z", chain: "solana", raisedSol: 1, graduationSol: 85 };

type Surface = { world: World; look: () => { lit: boolean; hearts: number; diamonds: number }; tap: () => Promise<void> };
const CUE = [
  {
    name: "CreatorTokenCard",
    file: "src/components/launchpad/CreatorTokenCard.tsx",
    component: "export function CreatorTokenCard(",
    exported: "CreatorTokenCard",
    props: { launch: LAUNCH, compact: true },
    heart: (el: El) => el.type === "button" && /heart/i.test(String(el.props["aria-label"])),
    diamonds: (el: El) => el.type === "span" && /\d diamonds$/.test(String(el.props.title)),
  },
  {
    name: "CueHoverBubble",
    file: "src/components/launchpad/CueCardAvatar.tsx",
    component: "export function CueHoverBubble(",
    exported: "CueHoverBubble",
    props: { entry: { launch: LAUNCH }, rank: 1, badgeClass: "", subline: null, stats: null },
    heart: (el: El) => el.props.role === "button" && /heart/i.test(String(el.props["aria-label"])),
    // The diamond chip is the one span that swallows its own clicks without being a control.
    diamonds: (el: El) => el.type === "span" && el.props.role === undefined && typeof el.props.onMouseDown === "function",
  },
] as const;

/** A fresh mount of a cue surface. Given a world, it is mounted again in it: same storage, same clock. */
function mountCue(surface: (typeof CUE)[number], world: World = makeWorld()): Surface {
  const react = makeReact();
  const exportsOf = load(
    surface.file,
    {
      ...shared(world, react),
      "@/lib/hearts/postCueHeart": doors(world).cue,
      "@/lib/launchpad/useLocalFavorites": { useLocalFavorites: () => ({ has: () => false, toggle: () => {} }) },
      "@/components/beta/DemoModeContext": { useDemoMode: () => true },
      "./EngagementCounters": { seedHearts: () => SEED_HEARTS, seedDiamonds: () => SEED_DIAMONDS },
    },
    world
  );
  const component = exportsOf[surface.exported] as (props: unknown) => unknown;
  const heartOf = (tree: unknown) => find(tree, "the heart", surface.heart);
  return {
    world,
    look: () => {
      const tree = react.render(component, surface.props);
      const heart = heartOf(tree);
      return { lit: heart.props["aria-pressed"] === true, hearts: countIn(heart), diamonds: countIn(find(tree, "the diamond chip", surface.diamonds)) };
    },
    tap: async () => {
      (heartOf(react.render(component, surface.props)).props.onClick as (e: unknown) => void)(PRESS);
      await settle();
    },
  };
}

for (const surface of CUE) {
  const mount = (world?: World): Surface => mountCue(surface, world);
  const gone = !present(surface.file, surface.component);
  const it = (name: string, run: () => Promise<void>) => test(`${surface.name}: ${name}`, { skip: gone ? "the component is gone" : false }, run);

  it("a saved heart stands, and the ledger's raw count never replaces the number", async () => {
    const s = mount();
    s.world.reply = { status: 200, body: { ok: true, count: 999 } };
    assert.deepEqual(s.look(), { lit: false, hearts: SEED_HEARTS, diamonds: SEED_DIAMONDS });
    await s.tap();
    assert.deepEqual(s.world.sent, [{ url: "/api/cue-hearts", method: "POST", body: { id: MINT } }]);
    assert.deepEqual(s.look(), { lit: true, hearts: SEED_HEARTS + 1, diamonds: SEED_DIAMONDS + 1 }, "the seed plus the tap, not 999");
    assert.equal(s.world.stamps.get(CUE_STAMP), String(s.world.now));
    assert.deepEqual(s.world.said, []);
    assert.equal(s.world.rewards, 1, "the reward animation still plays");
    assert.equal(s.world.revoked, 0, "and the footer keeps its +1");
    await s.tap();
    assert.equal(s.world.sent.length, 1, "a second tap inside the hour is not sent");
  });

  it("401 keeps the local heart exactly as tapped, and says nothing", async () => {
    const s = mount();
    s.world.reply = { status: 401, body: { error: "UNAUTHORIZED" } };
    await s.tap();
    assert.deepEqual(s.look(), { lit: true, hearts: SEED_HEARTS + 1, diamonds: SEED_DIAMONDS + 1 });
    assert.equal(s.world.stamps.get(CUE_STAMP), String(s.world.now));
    assert.deepEqual(s.world.said, []);
    assert.deepEqual([s.world.rewards, s.world.revoked], [1, 0], "the reward stands with the local heart");
  });

  it("429 takes the +1 off, keeps the heart lit and moves the stamp to the server's window", async () => {
    const s = mount();
    s.world.reply = { status: 429, body: { error: "COOLDOWN", remainingMs: 10 * MINUTE } };
    await s.tap();
    assert.deepEqual(s.look(), { lit: true, hearts: SEED_HEARTS, diamonds: SEED_DIAMONDS });
    assert.equal(s.world.stamps.get(CUE_STAMP), String(s.world.now - (HOUR - 10 * MINUTE)));
    assert.deepEqual(s.world.said, ["One heart per hour — come back soon. 10m"]);
    assert.deepEqual([s.world.rewards, s.world.revoked], [1, 1], "the footer gives back the +1 of a heart that was not added");
    // The local gate now agrees with the server: shut for ten minutes, open after.
    s.world.now += 9 * MINUTE;
    await s.tap();
    assert.equal(s.world.sent.length, 1, "still inside the server's window");
    s.world.now += 2 * MINUTE;
    s.world.reply = { status: 200, body: { ok: true } };
    await s.tap();
    assert.equal(s.world.sent.length, 2, "the window has passed");
    assert.deepEqual([s.world.rewards, s.world.revoked], [2, 1], "one +1 is left on the footer, for the one heart the ledger took");
  });

  for (const [name, reply] of [
    ["a 500", { status: 500, body: { error: "INTERNAL" } }],
    ["no answer at all", "no answer"],
  ] as const) {
    it(`${name} undoes the heart and the +1, clears the stamp and says so; the tap can be retried`, async () => {
      const s = mount();
      s.world.reply = reply;
      await s.tap();
      assert.deepEqual(s.look(), { lit: false, hearts: SEED_HEARTS, diamonds: SEED_DIAMONDS });
      assert.equal(s.world.stamps.has(CUE_STAMP), false);
      assert.deepEqual(s.world.said, [NOT_SAVED]);
      assert.deepEqual([s.world.rewards, s.world.revoked], [1, 1], "the footer gives back the +1 of a heart that was not saved");
      s.world.reply = { status: 200, body: { ok: true } };
      await s.tap();
      assert.equal(s.world.sent.length, 2);
      assert.deepEqual(s.look(), { lit: true, hearts: SEED_HEARTS + 1, diamonds: SEED_DIAMONDS + 1 });
      assert.deepEqual([s.world.rewards, s.world.revoked], [2, 1], "one +1 is left on the footer, for the heart that was saved");
    });

    it(`${name}, tapped again and again: every retry's +1 comes back off the footer`, async () => {
      const s = mount();
      s.world.reply = reply;
      for (let press = 0; press < 6; press++) {
        await s.tap();
        s.world.now += 5_000;
      }
      assert.equal(s.world.sent.length, 6, "each press was a new try");
      assert.deepEqual([s.world.rewards, s.world.revoked], [6, 6], "nothing is left on the footer for hearts that were never saved");
      assert.deepEqual(s.look(), { lit: false, hearts: SEED_HEARTS, diamonds: SEED_DIAMONDS });
    });

    it(`mounted again while the save is pending, then ${name}: the retry it asks for is taken`, async () => {
      const first = mount();
      const world = first.world;
      let answer: (reply: Reply) => void = () => {};
      world.reply = new Promise<Reply>((resolve) => {
        answer = resolve;
      });
      await first.tap(); // hearted; the answer is held back
      // The surface is mounted again (its list was left and come back to): the first mount is gone.
      const again = mount(world);
      assert.deepEqual(again.look(), { lit: true, hearts: SEED_HEARTS, diamonds: SEED_DIAMONDS }, "lit from the stamp, as on any mount inside the hour");
      await again.tap();
      assert.equal(world.sent.length, 1, "inside the hour, and the save still pending: not sent again");
      answer(reply);
      await settle();
      assert.equal(world.stamps.has(CUE_STAMP), false, "the failed save cleared the stamp");
      assert.deepEqual(world.said, [NOT_SAVED]);
      world.reply = { status: 200, body: { ok: true } };
      await again.tap();
      assert.equal(world.sent.length, 2, "the retry is sent");
      assert.deepEqual(again.look(), { lit: true, hearts: SEED_HEARTS + 1, diamonds: SEED_DIAMONDS + 1 });
      assert.deepEqual([world.rewards, world.revoked], [2, 1], "one +1 is left on the footer, for the heart that was saved");
      await again.tap();
      assert.equal(world.sent.length, 2, "and it holds for the hour like any saved heart");
    });
  }

  it("mounted again after a saved heart: a tap inside the hour is not sent, and one after it is", async () => {
    const first = mount();
    await first.tap();
    const again = mount(first.world);
    assert.deepEqual(again.look(), { lit: true, hearts: SEED_HEARTS, diamonds: SEED_DIAMONDS });
    await again.tap();
    assert.equal(first.world.sent.length, 1, "the stamp holds across mounts");
    first.world.now += HOUR + MINUTE;
    await again.tap();
    assert.equal(first.world.sent.length, 2, "the hour over, the heart can be given again");
  });
}

// The card keeps its stamp in state as well, for a browser whose storage will
// not hold one. That state goes on holding a heart to one tap when storage fails.
const CARD = CUE[0];
const cardTest = (name: string, run: () => Promise<void>) =>
  test(`${CARD.name}: ${name}`, { skip: present(CARD.file, CARD.component) ? false : "the component is gone" }, run);
const refusing = (why: string) => () => {
  throw new Error(why);
};

for (const [name, breakStorage] of [
  ["takes no writes", (world: World) => void (world.localStorage.setItem = refusing("QuotaExceededError"))],
  [
    "cannot be used at all",
    (world: World) => void (world.localStorage.getItem = world.localStorage.setItem = world.localStorage.removeItem = refusing("SecurityError")),
  ],
] as const) {
  cardTest(`storage that ${name}: the card's own state still holds a heart to one tap, and lets a failed one be retried`, async () => {
    const world = makeWorld();
    breakStorage(world);
    const s = mountCue(CARD, world);
    world.reply = { status: 500, body: { error: "INTERNAL" } };
    await s.tap();
    assert.deepEqual(world.said, [NOT_SAVED]);
    world.reply = { status: 200, body: { ok: true } };
    await s.tap();
    assert.equal(world.sent.length, 2, "the failed tap can be retried");
    await s.tap();
    await s.tap();
    assert.equal(world.sent.length, 2, "and once saved, more taps inside the hour are not sent");
    assert.deepEqual([world.rewards, world.revoked], [2, 1], "nor rewarded");
    world.now += HOUR + MINUTE;
    await s.tap();
    assert.equal(world.sent.length, 3, "the hour over, the heart can be given again");
  });
}

cardTest("storage that stops answering once the card is up: the stamp it read when it mounted still holds", async () => {
  const world = makeWorld();
  world.stamps.set(CUE_STAMP, String(world.now - 10 * MINUTE));
  const s = mountCue(CARD, world);
  assert.equal(s.look().lit, true, "lit from the stamp");
  world.localStorage.getItem = refusing("SecurityError");
  await s.tap();
  assert.equal(world.sent.length, 0, "inside the hour by the stamp it read");
  world.now += HOUR;
  await s.tap();
  assert.equal(world.sent.length, 1, "and open again once that hour is over");
});

// ── the callout popover: the callout's own heart route ──────────────────────

const POPOVER = "src/components/launchpad/CalloutDetailModal.tsx";
// A callout that shows numbers (the fixture shape): diamonds 100, so hearts seed at 40 + 100 % 460.
const SHOWN = { hearts: 140, diamonds: 100 };
const calloutWith = (id: string) => ({ id, name: "Caller", handle: "caller", avatarUrl: "", at: 0.5, hasPosition: false, positionUsd: 0, pnlUsd: 0, pnlPct: 0, diamonds: SHOWN.diamonds, calledAtMc: 1, atSec: 1, anchorX: 0, anchorY: 0 });
const calloutStamp = (id: string) => `sigma:callout-heart:${id}`;

/** A fresh mount, as the callers make on every open. Given a world, it re-opens in it: same storage, same clock. */
function mountPopover(world: World = makeWorld()) {
  const react = makeReact();
  const exportsOf = load(
    POPOVER,
    {
      ...shared(world, react),
      "react-dom": { createPortal: (node: unknown) => node },
      "next/navigation": { useRouter: () => ({ push: () => {} }) },
      "@/lib/hearts/postCalloutHeart": doors(world).callout,
    },
    world
  );
  const component = exportsOf.CalloutPopover as (props: unknown) => unknown;
  const onClose = () => {};
  const token = { ticker: "TKN", priceUsd: 1, marketCapUsd: 2 };
  let props: Record<string, unknown> = {};
  const heartOf = (tree: unknown) => find(tree, "the heart", (el) => el.type === "button" && /heart/i.test(String(el.props["aria-label"])));
  return {
    world,
    /** Point the popover at a callout. `canPersist` is left out unless given, as a caller that says nothing leaves it. */
    show: (id: string, canPersist?: boolean) => {
      props = { callout: calloutWith(id), token, onClose, ...(canPersist === undefined ? {} : { canPersist }) };
    },
    look: () => {
      const tree = react.render(component, props);
      const heart = heartOf(tree);
      const chip = find(tree, "the diamond chip", (el) => el.type === "span" && /diamond reward points$/.test(String(el.props.title)));
      return { lit: heart.props["aria-pressed"] === true, hearts: countIn(heart), diamonds: countIn(chip) };
    },
    tap: async () => {
      (heartOf(react.render(component, props)).props.onClick as (e: unknown) => void)(PRESS);
      await settle();
    },
  };
}
const GIVEN = { lit: true, hearts: SHOWN.hearts + 1, diamonds: SHOWN.diamonds + 1 };
const LIT_BUT_NOT_COUNTED = { lit: true, hearts: SHOWN.hearts, diamonds: SHOWN.diamonds };
const UNDONE = { lit: false, hearts: SHOWN.hearts, diamonds: SHOWN.diamonds };

test("popover: nothing is posted unless the caller says the callout is a real row", async () => {
  const p = mountPopover();
  p.show("co_SomeMint_3");
  await p.tap();
  assert.deepEqual(p.world.sent, []);
  assert.deepEqual(p.look(), GIVEN, "the heart still lands locally");
  assert.equal(p.world.rewards, 1, "and the reward animation still plays");
  assert.equal(p.world.revoked, 0, "with its +1 on the footer");
});

test("popover: a demo callout is never posted, whatever the caller says", async () => {
  const p = mountPopover();
  p.show("demo-callout-WIF-somebody", true);
  await p.tap();
  assert.deepEqual(p.world.sent, []);
  assert.deepEqual(p.look(), GIVEN);
  assert.deepEqual(p.world.said, []);
  assert.deepEqual([p.world.rewards, p.world.revoked], [1, 0]);
});

test("popover: a real callout's heart goes to its own route and stands", async () => {
  const p = mountPopover();
  p.show("realcallout1", true);
  p.world.reply = { status: 200, body: { ok: true, hearts: 7 } };
  await p.tap();
  assert.deepEqual(p.world.sent, [{ url: "/api/callouts/realcallout1/heart", method: "POST", body: undefined }]);
  assert.deepEqual(p.look(), GIVEN);
  assert.deepEqual(p.world.said, []);
  assert.deepEqual([p.world.rewards, p.world.revoked], [1, 0], "the reward stands with the saved heart");
  await p.tap();
  assert.equal(p.world.sent.length, 1, "a second tap inside the hour is not sent");
});

for (const [name, reply, said, stampStays] of [
  ["their own callout", { status: 403, body: { error: "OWN_CALLOUT" } }, ["You can't heart your own thesis."], true],
  ["signed out", { status: 401, body: { error: "UNAUTHORIZED" } }, ["Sign in to heart a thesis."], true],
  ["inside the hour", { status: 429, body: { error: "HEART_COOLDOWN", retryAfterMs: MINUTE } }, [], true],
  ["a callout that is gone", { status: 404, body: { error: "NOT_FOUND" } }, [], true],
] as const) {
  test(`popover, refused (${name}): the heart stays lit and the +1 comes off the numbers`, async () => {
    const p = mountPopover();
    p.show("realcallout1", true);
    p.world.reply = reply;
    await p.tap();
    assert.deepEqual(p.look(), LIT_BUT_NOT_COUNTED);
    assert.deepEqual(p.world.said, [...said]);
    assert.equal(p.world.stamps.has(calloutStamp("realcallout1")), stampStays);
    assert.deepEqual([p.world.rewards, p.world.revoked], [1, 1], "the footer gives back the +1 of a heart that was not recorded");
  });

  test(`popover, refused (${name}): it is asked once: more taps inside the hour send nothing, reward nothing and say nothing more`, async () => {
    const p = mountPopover();
    p.show("realcallout1", true);
    p.world.reply = reply;
    await p.tap();
    await p.tap();
    await p.tap();
    assert.equal(p.world.sent.length, 1, "one request");
    assert.equal(p.world.rewards, 1, "one reward animation");
    assert.equal(p.world.revoked, 1, "its +1 taken back off the footer, once");
    assert.deepEqual(p.world.said, [...said], "said once");
    assert.deepEqual(p.look(), LIT_BUT_NOT_COUNTED);
    // Closed and opened again inside the hour: the heart is still lit, and a tap is still not a new one.
    const again = mountPopover(p.world);
    again.show("realcallout1", true);
    assert.deepEqual(again.look(), LIT_BUT_NOT_COUNTED);
    await again.tap();
    assert.equal(p.world.sent.length, 1);
    assert.equal(p.world.rewards, 1);
    assert.deepEqual(p.world.said, [...said]);
    // The hour over, the heart can be given again.
    p.world.now += HOUR + MINUTE;
    const later = mountPopover(p.world);
    later.show("realcallout1", true);
    assert.deepEqual(later.look(), UNDONE);
    p.world.reply = { status: 200, body: { ok: true } };
    await later.tap();
    assert.equal(p.world.sent.length, 2);
    assert.deepEqual(later.look(), GIVEN);
    assert.deepEqual([p.world.rewards, p.world.revoked], [2, 1], "one +1 is left on the footer, for the heart that was recorded");
  });
}

for (const [name, reply] of [
  ["a 500", { status: 500, body: { error: "INTERNAL" } }],
  ["no answer at all", "no answer"],
] as const) {
  test(`popover, ${name}: the heart, the numbers and the stamp are undone, it is said, and it can be retried`, async () => {
    const p = mountPopover();
    p.show("realcallout1", true);
    p.world.reply = reply;
    await p.tap();
    assert.deepEqual(p.look(), UNDONE);
    assert.equal(p.world.stamps.has(calloutStamp("realcallout1")), false);
    assert.deepEqual(p.world.said, [NOT_SAVED]);
    assert.deepEqual([p.world.rewards, p.world.revoked], [1, 1], "the footer gives back the +1 of a heart that was not saved");
    p.world.reply = { status: 200, body: { ok: true } };
    await p.tap();
    assert.equal(p.world.sent.length, 2);
    assert.deepEqual(p.look(), GIVEN);
    assert.deepEqual([p.world.rewards, p.world.revoked], [2, 1], "one +1 is left on the footer, for the heart that was saved");
  });

  test(`popover, ${name}, tapped again and again: every retry's +1 comes back off the footer`, async () => {
    const p = mountPopover();
    p.show("realcallout1", true);
    p.world.reply = reply;
    for (let press = 0; press < 6; press++) {
      await p.tap();
      p.world.now += 5_000;
    }
    assert.equal(p.world.sent.length, 6, "each press was a new try");
    assert.deepEqual([p.world.rewards, p.world.revoked], [6, 6], "nothing is left on the footer for hearts that were never saved");
    assert.deepEqual(p.look(), UNDONE);
  });
}

test("popover: an answer that arrives after it has moved to another callout changes only its own stamp", async () => {
  const p = mountPopover();
  p.show("calloutA", true);
  let answerA: (reply: Reply) => void = () => {};
  p.world.reply = new Promise<Reply>((resolve) => {
    answerA = resolve;
  });
  await p.tap(); // A is hearted; its answer is held back.
  p.show("calloutB", true);
  assert.deepEqual(p.look(), UNDONE, "B starts clean");
  p.world.reply = { status: 200, body: { ok: true } };
  await p.tap(); // B is hearted and saved.
  assert.deepEqual(p.look(), GIVEN);
  answerA("no answer"); // A's save fails now.
  await settle();
  assert.deepEqual(p.look(), GIVEN, "B's heart and numbers are not A's to undo");
  assert.equal(p.world.stamps.has(calloutStamp("calloutA")), false, "A can be given again");
  assert.equal(p.world.stamps.has(calloutStamp("calloutB")), true);
  assert.deepEqual(p.world.said, [NOT_SAVED], "and the reader is still told");
  assert.deepEqual([p.world.rewards, p.world.revoked], [2, 1], "A's +1 comes off the footer, which is not the shown callout's; B's stays");
});

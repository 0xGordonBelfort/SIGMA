// Failures that are shown (M4): Create Thesis's search, run.
//
// silent-fails.static.test.ts pins how the search is wired by reading the code.
// This file runs it. The modal's own source is transpiled and called with a
// small stand-in for React's hooks. Its ranking (src/lib/thesis/math.ts) and
// what it makes of an answer (src/lib/thesis/searchAssets.ts) are the real
// ones; every other import is a stand-in. The two fetched sources answer
// from this file, the debounce fires when told to, and a toast is recorded
// instead of drawn. Nothing real is loaded: no DOM, no network, no timers.
//
// What is asserted is what a reader gets: the toasts, in order, and the text
// of the live region.
//
//   npx tsx --test tests/remediation/*.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as vm from "node:vm";
import * as ts from "typescript";

const MODAL = "src/components/thesis/CreateThesisModal.tsx";
const MEME_DOWN = "Meme search is unavailable right now.";
const NFT_DOWN = "NFT search is unavailable right now.";
const BOTH_DOWN = "Meme and NFT search are unavailable right now.";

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
const element = (type: unknown, props: Record<string, unknown>, key?: unknown): El => ({ type, props: { ...props, key } });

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
    useId() {
      const { cell: c, fresh } = cell();
      if (fresh) c.value = `:id${cursor}:`;
      return c.value;
    },
    useEffect,
    useLayoutEffect: useEffect,
  };
  const noop = () => {};
  /** What a ref gets where the DOM would give it an element. */
  const node = () => ({
    style: {},
    scrollHeight: 0,
    getBoundingClientRect: () => ({ left: 0, top: 0, bottom: 0, width: 0, height: 0 }),
    addEventListener: noop,
    removeEventListener: noop,
    contains: () => false,
    focus: noop,
    select: noop,
  });
  /** Render, run the effects whose deps changed, and render again until they are quiet. */
  function render(component: (props: unknown) => unknown, props: unknown): unknown {
    for (let pass = 0; pass < 12; pass++) {
      cursor = 0;
      effects = [];
      renderAgain = false;
      const tree = component(props);
      walk(tree, (el) => {
        const ref = el.props.ref;
        if (typeof ref === "object" && ref !== null && "current" in ref && (ref as { current: unknown }).current == null) {
          (ref as { current: unknown }).current = node();
        }
      });
      for (const run of effects) run();
      if (!renderAgain) return tree;
    }
    throw new Error("the modal's effects did not settle");
  }
  return { hooks, render };
}

// ── loading a source file with stand-ins for its imports ────────────────────

/** Stands in for an import this file gives no stand-in for: any member, called or rendered, is nothing. */
const INERT: unknown = new Proxy(function () {}, {
  get: (_target, member) => (member === "__esModule" ? true : member === Symbol.toPrimitive ? () => "" : INERT),
  apply: () => null,
});
const compiled = new Map<string, string>();
function load(file: string, imports: Record<string, unknown>, globals: Record<string, unknown> = {}): Record<string, unknown> {
  let js = compiled.get(file);
  if (js === undefined) {
    js = ts.transpileModule(readFileSync(file, "utf8"), {
      fileName: file,
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
    }).outputText;
    compiled.set(file, js);
  }
  const mod: { exports: Record<string, unknown> } = { exports: {} };
  const names = Object.keys(globals);
  vm.compileFunction(js, ["require", "module", "exports", ...names], { filename: file })(
    (name: string) => (name in imports ? imports[name] : INERT),
    mod,
    mod.exports,
    ...names.map((name) => globals[name])
  );
  return mod.exports;
}

// ── the modal, and the world it searches in ─────────────────────────────────

type Reply = { status: number; body?: unknown } | "no answer";
const ANSWERS = { status: 200, body: { tokens: [], collections: [] } } as const;
const DOWN = { status: 503, body: { error: "UNAVAILABLE" } } as const;

function openModal() {
  /** Every toast, in order. */
  const said: string[] = [];
  /** Every request, in order. */
  const sent: string[] = [];
  /** What each source answers with; a promise holds the answer back. */
  const source: { meme: Reply | Promise<Reply>; nft: Reply | Promise<Reply> } = { meme: ANSWERS, nft: ANSWERS };
  const fetchStandIn = async (url: string, init?: { signal?: { aborted: boolean } }) => {
    sent.push(url);
    const reply = await (url.startsWith("/api/frats/tokens") ? source.meme : source.nft);
    if (init?.signal?.aborted) throw Object.assign(new Error("aborted"), { name: "AbortError" });
    if (reply === "no answer") throw new TypeError("fetch failed");
    return new Response(reply.body === undefined ? null : JSON.stringify(reply.body), { status: reply.status });
  };
  // Timers fire when the test says the typing has rested.
  const timers = new Map<number, () => void>();
  let lastTimer = 0;
  const noop = () => {};
  const windowStandIn = {
    setTimeout: (run: () => void) => {
      timers.set(++lastTimer, run);
      return lastTimer;
    },
    clearTimeout: (id: number) => void timers.delete(id),
    addEventListener: noop,
    removeEventListener: noop,
    requestAnimationFrame: noop,
    innerHeight: 800,
  };
  const documentStandIn = { body: { style: {} }, activeElement: null, getElementById: () => null, addEventListener: noop, removeEventListener: noop };

  const react = makeReact();
  const exportsOf = load(
    MODAL,
    {
      react: react.hooks,
      "react/jsx-runtime": { Fragment: "Fragment", jsx: element, jsxs: element },
      "react-dom": { createPortal: (node: unknown) => node, flushSync: (run: () => void) => run() },
      "@/lib/utils": { cn: (...parts: unknown[]) => parts.filter(Boolean).join(" ") },
      "@/lib/ui/toast": { toast: (text: string) => void said.push(text), apiErrorMessage: () => "" },
      "@/lib/thesis/math": load("src/lib/thesis/math.ts", {}),
      "@/lib/thesis/searchAssets": load("src/lib/thesis/searchAssets.ts", {}),
      "@/lib/stocks/spotEquities": { allSpotEquities: () => [], EVM_STOCK_TOKENS: [] },
      "@/lib/portfolio/format": { formatCompactUsd: (n: number) => `$${n}` },
      "@/features/perps/hooks": { usePerpUniverse: () => ({ markets: [] }) },
      "@/components/rewards/DiamondRewards": { useDiamondRewards: () => null },
    },
    { fetch: fetchStandIn, window: windowStandIn, document: documentStandIn }
  );
  const Modal = exportsOf.CreateThesisModal as (props: unknown) => unknown;
  const props = { fill: null, onClose: noop };
  const render = () => react.render(Modal, props);
  /** Let the requests and their answers run to the end. */
  const settle = async () => {
    for (let i = 0; i < 14; i++) await new Promise((resolve) => setImmediate(resolve));
  };
  return {
    said,
    sent,
    source,
    settle,
    /** Put `text` in the search bar, let the typing rest, and let the search run. */
    search: async (text: string) => {
      const bar = find(render(), "the search bar", (el) => el.type === "input" && el.props.role === "combobox");
      (bar.props.onChange as (e: unknown) => void)({ target: { value: text } });
      render(); // the debounce is armed
      const due = [...timers.values()];
      timers.clear();
      for (const fire of due) fire(); // the typing has rested
      render(); // the search starts
      await settle();
    },
    /** What the live region says, and how many rows the list shows. */
    look: () => {
      const tree = render();
      let rows = 0;
      walk(tree, (el) => {
        if (el.props.role === "option") rows++;
      });
      return { live: textOf(find(tree, "the live region", (el) => el.props.role === "status")), rows };
    },
  };
}

// ── the tests ───────────────────────────────────────────────────────────────

test("a search whose sources answer says nothing and lists what it found", async () => {
  const m = openModal();
  m.source.meme = { status: 200, body: { tokens: [{ mint: "MintOfBonk", ticker: "BONK", name: "Bonk", imageUrl: null, marketCapUsd: 5, chain: "solana" }] } };
  m.source.nft = { status: 200, body: { collections: [{ id: "c1", name: "Bonk Cats", symbol: "BCAT", avatarUrl: null, chain: "Solana" }] } };
  await m.search("bonk");
  assert.deepEqual(m.sent, ["/api/frats/tokens?q=bonk", "/api/marketplace/collections?q=bonk&take=12"]);
  assert.deepEqual(m.said, []);
  assert.deepEqual(m.look(), { live: "2 results for bonk", rows: 2 });
});

for (const [name, meme, nft, sentence] of [
  ["the meme source refuses", DOWN, ANSWERS, MEME_DOWN],
  ["the NFT source refuses", ANSWERS, DOWN, NFT_DOWN],
  ["neither source answers", "no answer", "no answer", BOTH_DOWN],
  ["the NFT source reports a failed read inside a 200", ANSWERS, { status: 200, body: { collections: [], error: "READ_FAILED" } }, NFT_DOWN],
] as const) {
  test(`a failed search is never read as no results: ${name}`, async () => {
    const m = openModal();
    m.source.meme = meme;
    m.source.nft = nft;
    await m.search("bonk");
    assert.deepEqual(m.said, [sentence], "one toast, for sighted readers");
    assert.deepEqual(m.look(), { live: `0 results for bonk. ${sentence}`, rows: 0 }, "and the live region, for screen readers");
  });
}

test("every failed search is said, not only the first one while the modal is open", async () => {
  const m = openModal();
  m.source.meme = "no answer";
  m.source.nft = "no answer";
  await m.search("dog");
  assert.deepEqual(m.said, [BOTH_DOWN]);
  // The box is emptied, then another search fails the same way.
  await m.search("");
  assert.equal(m.look().live, "");
  await m.search("wif");
  assert.deepEqual(m.said, [BOTH_DOWN, BOTH_DOWN], "the second failed search is said too");
  assert.deepEqual(m.look(), { live: `0 results for wif. ${BOTH_DOWN}`, rows: 0 });
  await m.search("");
  await m.search("pepe");
  assert.deepEqual(m.said, [BOTH_DOWN, BOTH_DOWN, BOTH_DOWN], "and the third");
  // Emptied, then a word that begins like the last one: still a new search.
  await m.search("");
  await m.search("pepecoin");
  assert.deepEqual(m.said, [BOTH_DOWN, BOTH_DOWN, BOTH_DOWN, BOTH_DOWN]);
});

test("another search typed over the last one is said without the box being emptied", async () => {
  const m = openModal();
  m.source.meme = DOWN;
  await m.search("dog");
  await m.search("wif");
  assert.deepEqual(m.said, [MEME_DOWN, MEME_DOWN]);
  // Cut back to its first letter, the search is a wider one, and it failed too.
  await m.search("dogwifhat");
  await m.search("d");
  assert.deepEqual(m.said, [MEME_DOWN, MEME_DOWN, MEME_DOWN, MEME_DOWN]);
  // Typed on to "do" and "dog" (the same search, nothing new), then the last letter changed.
  await m.search("do");
  await m.search("dog");
  assert.equal(m.said.length, 4);
  await m.search("dot");
  assert.equal(m.said.length, 5, "it is measured against the search before it, not the one first said");
});

test("typing on from a search that was said does not say the same sentence again", async () => {
  const m = openModal();
  m.source.meme = DOWN;
  await m.search("do");
  await m.search("dog");
  await m.search("doge");
  assert.equal(m.sent.length, 6, "three searches, two sources each");
  assert.deepEqual(m.said, [MEME_DOWN], "one toast for the word being typed");
  assert.equal(m.look().live, `0 results for doge. ${MEME_DOWN}`, "while the live region still says it for each of them");
  // The same letters in capitals are the same word, typed on.
  await m.search("DOGEC");
  assert.equal(m.sent.length, 8);
  assert.deepEqual(m.said, [MEME_DOWN]);
  // A different sentence is news even while typing on.
  m.source.nft = DOWN;
  await m.search("DOGECO");
  assert.deepEqual(m.said, [MEME_DOWN, BOTH_DOWN]);
});

test("a search that answers ends the one that was said: the next failure is said again", async () => {
  const m = openModal();
  m.source.meme = DOWN;
  await m.search("dog");
  m.source.meme = ANSWERS;
  await m.search("dogs");
  assert.equal(m.look().live, "0 results for dogs");
  m.source.meme = DOWN;
  await m.search("dogsh");
  assert.deepEqual(m.said, [MEME_DOWN, MEME_DOWN]);
});

test("one toast for a search, once both sources have settled; a search that was replaced says nothing", async () => {
  const m = openModal();
  let answerNft: (reply: Reply) => void = () => {};
  m.source.meme = DOWN;
  m.source.nft = new Promise<Reply>((resolve) => {
    answerNft = resolve;
  });
  await m.search("slow");
  assert.deepEqual(m.said, [], "the NFT source has not answered yet");
  assert.equal(m.look().live, `0 results for slow. ${MEME_DOWN}`, "the live region already says what is missing");
  // A newer search replaces it, and both of its sources answer.
  m.source.meme = ANSWERS;
  m.source.nft = ANSWERS;
  await m.search("slower");
  answerNft("no answer"); // the replaced search's NFT source fails now
  await m.settle();
  assert.deepEqual(m.said, [], "the replaced search writes nothing");
  assert.equal(m.look().live, "0 results for slower");
  // Had it not been replaced, the one sentence names both sources.
  const n = openModal();
  let answerLate: (reply: Reply) => void = () => {};
  n.source.meme = DOWN;
  n.source.nft = new Promise<Reply>((resolve) => {
    answerLate = resolve;
  });
  await n.search("slow");
  answerLate("no answer");
  await n.settle();
  assert.deepEqual(n.said, [BOTH_DOWN]);
});

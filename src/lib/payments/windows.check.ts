// `nice npx tsx --tsconfig tsconfig.json src/lib/payments/windows.check.ts`
// The four windows that sell something out of a wallet, as they are, with their own buttons
// pressed: boosts, a creator's subscription, the Matrix plan, an organization's month.
//
// Only what is around them is made up: a small stand-in for React, a wallet, a chain, a server
// and the browser's storage. No browser, and nothing leaves the machine.

import { createRequire } from "node:module";
import { Keypair, type Transaction } from "@solana/web3.js";

let passed = 0;
let failed = 0;
const say = (ok: boolean, what: string, got?: unknown) => {
  if (ok) passed++;
  else failed++;
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok ? "" : ` … ${JSON.stringify(got)}`}`);
};

/* eslint-disable @typescript-eslint/no-explicit-any -- a window's markup, and whatever it is handed */

// ── React, as far as these windows use it ───────────────────────────────────

type El = { type: unknown; props: Record<string, any> };
interface Mounted {
  cells: any[];
  after: (() => void)[];
}
let on: Mounted = { cells: [], after: [] };
let at = 0;
const cell = (first: () => any) => (on.cells[at] ??= { is: first() }, on.cells[at++]);
const same = (a?: unknown[], b?: unknown[]) => !!a && !!b && a.every((x, i) => Object.is(x, b[i]));
const hooks = {
  useState(first: any) {
    const c = cell(() => (typeof first === "function" ? first() : first));
    return [c.is, (to: any) => void (c.is = typeof to === "function" ? to(c.is) : to)];
  },
  useRef: (first: any) => cell(() => ({ current: first })).is,
  useMemo(make: () => any, deps: unknown[]) {
    const c = cell(() => ({}));
    if (!same(c.is.deps, deps)) c.is = { deps, made: make() };
    return c.is.made;
  },
  useCallback: (f: any, deps: unknown[]) => hooks.useMemo(() => f, deps),
  useEffect(run: () => any, deps: unknown[]) {
    const c = cell(() => ({}));
    if (same(c.is.deps, deps)) return;
    on.after.push(() => {
      c.is.undo?.();
      c.is = { deps, undo: run() };
    });
  },
  useSyncExternalStore: (_hear: any, now: () => any) => now(),
};
/** Drawn, and drawn again until what follows a drawing changes nothing more. */
function draw(mounted: Mounted, component: (props: object) => unknown, props: object): unknown {
  for (let i = 0; i < 20; i++) {
    [on, at] = [mounted, 0];
    mounted.after = [];
    const tree = component(props);
    if (!mounted.after.length) return tree;
    for (const run of mounted.after) run();
  }
  throw new Error("it never settles");
}
const React = {
  Fragment: "fragment",
  createElement: (type: unknown, props: object | null, ...children: unknown[]): El => ({ type, props: { ...props, children } }),
};

/** Everything in it, whichever prop it was handed over in. */
function* all(node: any): Generator<El> {
  if (Array.isArray(node)) for (const one of node) yield* all(one);
  else if (node && typeof node === "object" && "props" in node) {
    yield node;
    for (const prop of Object.values(node.props)) yield* all(prop);
  }
}
/** What can be read in it. A part drawn by a component of the window's own is still in its props. */
const words = (node: any): string => {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(words).join("");
  if (!node || typeof node !== "object" || !("props" in node)) return "";
  return typeof node.type === "function" ? Object.values(node.props).map(words).join(" ") : words(node.props.children);
};
const find = (node: unknown, is: (el: El) => boolean) => [...all(node)].find(is);

// ── the wallet, the chain, the server, the browser ──────────────────────────

const me = Keypair.generate();
const ME = me.publicKey.toBase58();
const key = () => Keypair.generate().publicKey.toBase58();
const [TREASURY, MAKER, MINT] = [key(), key(), key()];

let signed: Transaction[] = [];
let sends = 0;
/** Held back, the wallet hasn't answered yet. */
let answers: Promise<unknown> = Promise.resolve();
const chain = {
  getAccountInfo: async () => ({ data: Buffer.alloc(165) }),
  getLatestBlockhashAndContext: async () => ({ context: { slot: 300 }, value: { blockhash: key(), lastValidBlockHeight: 500 } }),
  sendRawTransaction: async () => (sends++, "sent"),
  getSignatureStatuses: async () => ({ context: { slot: 400 }, value: [{ slot: 399, confirmations: null, err: null, confirmationStatus: "confirmed" }] }),
  getEpochInfo: async () => ({ blockHeight: 400, absoluteSlot: 400 }),
  getFirstAvailableBlock: async () => 0,
};
const signer = {
  signTransaction: async (tx: Transaction) => {
    await answers;
    tx.partialSign(me);
    signed.push(tx);
    return tx;
  },
};
const purse = { ready: true, address: ME, usdcBalance: 10_000, solBalance: 10_000, refresh: async () => {} };

const server = { up: true, terms: true, times: 1, refuses: null as string | null, claims: [] as Record<string, any>[] };
let sale: Sale;
let reloads = 0;
globalThis.fetch = (async (url: string, init?: { method?: string; body?: string }) => {
  const body = init?.body ? JSON.parse(init.body) : null;
  if (body?.signature ?? body?.txSignature ?? body?.txHash) {
    server.claims.push(body);
    if (server.refuses) return Response.json({ error: server.refuses }, { status: 409 });
    return Response.json({}, { status: server.up ? 200 : 502 });
  }
  if (sale.asks(url, init?.method ?? "GET")) return server.terms ? Response.json({ mint: MINT, payFrom: [ME], quote: "as asked", ...sale.terms(body) }) : Response.json({}, { status: 500 });
  return Response.json({}, { status: 404 });
}) as unknown as typeof fetch;

const disk = new Map<string, string>();
const storage = {
  get length() {
    return disk.size;
  },
  key: (i: number) => [...disk.keys()][i] ?? null,
  getItem: (k: string) => disk.get(k) ?? null,
  setItem: (k: string, v: string) => void disk.set(k, v),
  removeItem: (k: string) => void disk.delete(k),
};
const deaf = { addEventListener: () => {}, removeEventListener: () => {} };
const location = { reload: () => void reloads++, assign: () => {} };
Object.assign(globalThis, { React, window: { localStorage: storage, location, setTimeout: () => 0, ...deaf }, document: { body: { style: {} }, ...deaf }, sessionStorage: { getItem: () => null } });
// Nobody waits here: not for the node, and not between one question and the next. The minute
// and a half a wallet has to answer is let be.
const { setTimeout: later } = globalThis;
globalThis.setTimeout = ((does: () => void, ms = 0) => later(does, ms >= 60_000 ? ms : 0)) as typeof setTimeout;
const settle = async () => {
  for (let i = 0; i < 60; i++) await new Promise((done) => later(done, 0));
};

let tokens = ["AAA", "BBB"];
let solUsd: number | null = 200;
const load = createRequire(__filename);
const stand = (id: string, exports: unknown) => {
  const file = load.resolve(id);
  load.cache[file] = { id: file, filename: file, loaded: true, exports } as unknown as NodeJS.Module;
};
/** A module of nothing but looks: each part is known by its name. */
const looks = new Proxy({}, { get: (_, name) => name });
/** The page, loaded afresh: the windows and what they know are gone, the storage is as it was left. */
function page() {
  for (const id of Object.keys(load.cache)) if (/\/src\/(app|components|lib\/payments)\//.test(id)) delete load.cache[id];
  stand("react", hooks);
  stand("react-dom", { createPortal: (what: unknown) => what });
  stand("next/link", { __esModule: true, default: "Link" });
  stand("next/navigation", { useRouter: () => ({ replace: () => {} }) });
  for (const id of ["lucide-react", ...["ui/SigmaBadge", "ui/SlideOnPhone", "ui/PhoneWords", "ui/Avatar", "ui/Card", "ui/Button", "ui/DiamondGlyph", "org/BadgeIcon", "org/HandleBadges", "verification/VerifiedCheck", "icons/HollowCheckSeal"].map((part) => `@/components/${part}`)]) stand(id, looks);
  stand("@/components/feed/home/usePhoneLayout", { phoneLayoutNow: () => true });
  stand("@/lib/privy/usePrivyWallet", { useSigmaWallet: () => purse });
  stand("@/lib/solana/useSigma", { readWindowSigner: () => signer });
  stand("@/lib/solanaConfig", { getConnection: () => chain });
  stand("@/lib/launchpad/useDexBoosts", { SOL_PER_BOOST: 0.02, useDexBoosts: () => ({ leaderboard: () => [], scoreOf: () => 0, rankOf: () => null, refresh: () => {} }) });
  stand("@/lib/launchpad/useSolUsd", { useSolUsd: () => ({ price: solUsd }) });
  stand("@/components/launchpad/useDexRows", { useDexRows: () => ({ rows: rowsOf(tokens) }) });
}
const rowsOf = (() => {
  let last: { of: string[]; rows: object[] } = { of: [], rows: [] };
  // The same list until there is another, as the store has it.
  return (of: string[]) => (last.of === of ? last : (last = { of, rows: of.map((ticker) => ({ launch: { ticker, name: ticker, emoji: "" } })) })).rows;
})();

// ── the windows ─────────────────────────────────────────────────────────────

interface Sale {
  what: string;
  from: string;
  name: string;
  props: object;
  asks: (url: string, method: string) => boolean;
  terms: (body: any) => object;
  /** How the screen puts twice the price. */
  twice: string;
  /** What a claim says it was paid for, with what is typed in the fields before. */
  bought: object;
  /** What can be picked or typed in it, or would pay another way. */
  fields: (el: El) => boolean;
}
const legs = (usd: number) => [{ destination: MAKER, amountAtomic: usd * 930_000 }, { destination: TREASURY, amountAtomic: usd * 70_000 }];
const typed = (el: El) => el.type === "input" || el.type === "select";
const pressed = (says: RegExp) => (el: El) => el.type === "button" && says.test(words(el));
const SALES: Sale[] = [
  {
    what: "boosts",
    from: "@/components/launchpad/PurchaseDexBoostsModal",
    name: "PurchaseDexBoostsModal",
    props: { open: true, onClose: () => {} },
    asks: (url, method) => url === "/api/dex/boosts" && method === "POST",
    terms: (body) => ({ treasury: TREASURY, lamports: body.quantity * 20_000_000 * server.times }),
    twice: "$400.00",
    bought: { ticker: "AAA", quantity: 50, quote: "as asked" },
    fields: (el) => typed(el) || pressed(/^\s*(10|50|100|500)\s*$|enter the Top 10/)(el),
  },
  {
    what: "a creator",
    from: "@/components/creator-subs/CreatorSubscribeModal",
    name: "CreatorSubscribeModal",
    props: { creator: { username: "Max" }, open: true, onClose: () => {} },
    asks: (url) => url === "/api/creator-subs/Max/checkout",
    terms: () => ({ priceUsd: 5 * server.times, legs: legs(5 * server.times) }),
    twice: "$10/mo",
    bought: { walletAddress: ME, referral: "typed", quote: "as asked" },
    fields: typed,
  },
  {
    what: "Matrix",
    from: "@/components/org/BadgesModal",
    name: "BadgesModal",
    props: { open: true, onClose: () => {} },
    asks: (url) => url === "/api/subscriptions/solana/create",
    terms: () => ({ destination: TREASURY, amountAtomic: 18_000_000 * server.times }),
    twice: "$36",
    bought: { walletAddress: ME, referral: null, quote: "as asked" },
    fields: pressed(/Get Matrix/),
  },
  {
    what: "an organization",
    from: "@/app/(app)/orgs/[slug]/dashboard/OrgDashboard",
    name: "OrgDashboard",
    props: { org: { id: "org", slug: "acme", name: "Acme", status: "PENDING_PAYMENT", currentPeriodEnd: null, hasStripe: false }, initialMembers: [] },
    asks: (url, method) => url === "/api/orgs/acme/checkout/usdc" && method === "POST",
    terms: () => ({ destination: TREASURY, amountAtomic: 99_000_000 * server.times, seats: 0, discount: null }),
    twice: "$198.00",
    bought: { discountCode: null, referral: "typed", quote: "as asked" },
    fields: (el) => (typed(el) && el.props.placeholder !== "username") || pressed(/Apply|Pay with card|Cancel organization/)(el),
  },
];

type By = "slide" | "button";
/** One window on the page, looked at as often as anybody likes. */
function open() {
  const mounted: Mounted = { cells: [], after: [] };
  const component = load(sale.from)[sale.name];
  const see = () => draw(mounted, component, sale.props);
  return {
    see,
    close: () => mounted.cells.forEach((c) => c.is?.undo?.()),
    words: () => words(see()),
    fields: () => [...all(see())].filter(sale.fields),
    /** The one that pays: the slide, where a phone has one, or the button. */
    pays(by: By): { says: string; live: boolean; press: () => void } | null {
      const tree = see();
      const slide = find(tree, (el) => el.type === "SlideOnPhone");
      const button = find(slide ?? tree, pressed(slide ? /./ : /Purchase|Finish|Confirming/));
      if (by === "slide" && slide?.props.when) return { says: slide.props.label, live: slide.props.ready && !slide.props.busy, press: () => void slide.props.onConfirm() };
      return button ? { says: words(button).trim(), live: !button.props.disabled, press: () => void button.props.onClick() } : null;
    },
    /** Something is typed or picked in every field, whether it lets itself be or not. */
    type(value: string) {
      for (const el of [...all(see())].filter((e) => typed(e) && sale.fields(e))) el.props.onChange({ target: { value } });
    },
  };
}
async function fresh(one: Sale) {
  await settle();
  sale = one;
  disk.clear();
  [signed, sends, reloads, solUsd, tokens] = [[], 0, 0, 200, ["AAA", "BBB"]];
  Object.assign(server, { up: true, terms: true, times: 1, refuses: null, claims: [] });
  page();
  const window = open();
  window.see();
  await settle();
  // A referral, where one can be given. (A discount code is only typed here, not applied.)
  if (one.what !== "boosts") window.type("typed");
  await settle();
  return window;
}
const claimed = (body: Record<string, any> | undefined, what: object) => !!body && Object.entries(what).every(([k, v]) => body[k] === v);
const idOf = (body: Record<string, any>) => body.signature ?? body.txSignature ?? body.txHash;

async function main() {
  for (const one of SALES) {
    for (const by of one.what === "boosts" ? (["button"] as const) : (["slide", "button"] as const)) {
      const what = `${one.what}, by ${by}`;
      let window = await fresh(one);
      say(window.pays(by)?.live === true, `${what}: there to be paid`, window.pays(by));

      // ── the price went up ───────────────────────────────────────────────
      server.times = 2;
      window.pays(by)!.press();
      await settle();
      say(signed.length === 0 && sends === 0 && /The price is now \$\d+\. Nothing was charged\./.test(window.words()) && window.words().includes(one.twice), `${what}: dearer than it said: nothing is signed, and the new price is on the screen`, { signed: signed.length, words: window.words().slice(0, 900) });

      // ── paid ────────────────────────────────────────────────────────────
      let release = () => {};
      answers = new Promise<void>((done) => (release = done));
      window.pays(by)!.press();
      await settle();
      const during = window.fields();
      say(during.length > 0 && during.every((el) => el.props.disabled) && window.pays(by)?.live === false, `${what}: while it is being paid nothing in it can be changed`, during.map((el) => [el.type, words(el).trim(), el.props.disabled]));
      release();
      // Never, from here on, not even for a moment.
      let live = 0;
      for (let i = 0; i < 80; i++) {
        await new Promise((done) => later(done, 0));
        if (window.pays(by)?.live) live++;
      }
      say(signed.length === 1 && sends === 1 && server.claims.length === 1 && claimed(server.claims[0], one.bought) && disk.size === 0, `${what}: paid at the price it showed, and on the account`, { signed: signed.length, claims: server.claims, disk: [...disk.keys()] });
      window.pays(by)?.press();
      await settle();
      say(live === 0 && !window.pays(by)?.live && signed.length === 1, `${what}: after that it is not for sale again, not for a moment`, { live, pays: window.pays(by), signed: signed.length });
      if (one.what === "an organization") say(reloads === 1, `${what}: and the page is loaded again, once`, reloads);

      // ── paid, and the server can't be reached ───────────────────────────
      window = await fresh(one);
      server.up = false;
      window.pays(by)!.press();
      await settle();
      const waits = window.pays(by);
      say(sends === 1 && waits?.says === "Finish" && waits.live && window.words().includes("You won't be charged again."), `${what}: paid, and the server can't be reached: all that is left to do is finish it`, { waits, words: window.words().slice(-500) });
      say(window.fields().every((el) => el.props.disabled), `${what}: and nothing in it can be changed until then`, window.fields().map((el) => [el.type, words(el).trim(), el.props.disabled]));
      window.type(one.what === "boosts" ? "100" : "somebody else");
      server.up = true;
      window.pays(by)!.press();
      await settle();
      const said = server.claims.at(-1)!;
      say(signed.length === 1 && sends === 1 && claimed(said, one.bought) && idOf(said) === idOf(server.claims[0]) && disk.size === 0, `${what}: it is finished as it was paid, whatever the fields say by then`, { said, signed: signed.length });

      // ── paid, and the window or the page is gone ────────────────────────
      for (const [gone, leave] of [
        ["closed and opened again", () => window.close()],
        ["the page loaded again", page],
      ] as const) {
        window = await fresh(one);
        server.up = false;
        window.pays(by)!.press();
        await settle();
        const before = server.claims.length;
        leave();
        server.up = true;
        window = open();
        window.see();
        await settle();
        window.see();
        say(signed.length === 1 && sends === 1 && server.claims.length === before + 1 && claimed(server.claims.at(-1), one.bought) && disk.size === 0, `${what}: ${gone}: it is finished as it opens, and not paid again`, { signed: signed.length, claims: server.claims, disk: [...disk.keys()] });
      }
    }
  }

  // ── what only one of them has ─────────────────────────────────────────────
  const [boosts, creator, matrix] = SALES;
  {
    const window = await fresh(boosts);
    const picked = () => [...all(window.see())].filter(typed).map((el) => el.props.value);
    window.type("1");
    find(window.see(), (el) => el.type === "select")!.props.onChange({ target: { value: "BBB" } });
    tokens = ["CCC", "AAA"];
    window.see();
    tokens = ["CCC"];
    say(JSON.stringify(picked()) === '["BBB",1]' && window.words().includes("$BBB"), "boosts: the list read again moves neither the token nor the amount, even where the token is gone from it", picked());
    solUsd = null;
    say(window.pays("button")?.live === false, "boosts: no price on the screen: nothing to press");
    window.pays("button")!.press();
    await settle();
    say(signed.length === 0 && sends === 0, "boosts: and pressing it all the same pays nothing");

    const more = await fresh(boosts);
    more.pays("button")!.press();
    await settle();
    say(more.words().includes("Boosted") && more.pays("button") === null, "boosts: bought: it says so, and there is nothing to pay in its place", more.words().slice(-300));
    find(more.see(), pressed(/Buy more/))!.props.onClick();
    more.pays("button")!.press();
    await settle();
    say(signed.length === 2, "boosts: only \"Buy more\" sells another", signed.length);
  }
  {
    await fresh(creator);
    page();
    server.terms = false;
    const window = open();
    window.see();
    await settle();
    say(window.pays("slide")?.live === false && window.pays("button")?.live === false, "a creator: a price that can't be read: neither the slide nor the button is ready", window.pays("slide"));
    // It comes back between the drawing and the press.
    const early = window.pays("slide")!;
    server.terms = true;
    early.press();
    await settle();
    say(signed.length === 0 && sends === 0, "a creator: and a press all the same pays nothing that was not shown", signed.length);
    say(window.pays("slide")?.live === true && window.words().includes("$5/mo"), "a creator: once it is known, it is shown and ready", window.words().slice(0, 300));
  }
  {
    // The profile's own window, which opens that one: nothing is for sale there by now.
    const window = await fresh(creator);
    server.up = false;
    window.pays("button")!.press();
    await settle();
    const mounted: Mounted = { cells: [], after: [] };
    const { CreatorSubscribeModal } = load("@/components/profile/CreatorSubscribeModal");
    const see = () => draw(mounted, CreatorSubscribeModal, { username: "max", open: true, onClose: () => {} });
    see();
    await settle();
    const button = find(see(), pressed(/^Finish$/));
    say(button !== undefined && !button.props.disabled, "a creator's profile: a payment that waits is there to be finished, whatever is for sale", words(see()).slice(0, 600));
  }
  {
    const window = await fresh(matrix);
    server.refuses = "ALREADY_SUBSCRIBED";
    window.pays("slide")!.press();
    await settle();
    const { length } = server.claims;
    say(length === 1 && disk.size === 1 && window.words().includes("Your card already pays for this plan, so this payment wasn't used."), "Matrix: a card took over in between: said as it is, asked once, and the payment is kept", { length, disk: [...disk.keys()], words: window.words().slice(0, 700) });
    server.refuses = null;
    page();
    open().see();
    await settle();
    say(server.claims.length === 2 && idOf(server.claims[1]) === idOf(server.claims[0]) && signed.length === 1 && disk.size === 0, "Matrix: and taken, the next time it is opened, once the server will have it", server.claims);
  }

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}
void main();

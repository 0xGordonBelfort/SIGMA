// npx tsx --tsconfig tsconfig.json src/components/max/phone/useMax.check.ts
//
// The real run, without a screen and without a server: what is asked of the app's own routes, in
// which order, and what the conversation is after it. Everything that leaves is answered here.
import type { Hands } from "@/lib/max/agent/hands";
import type { ActionAnswer, ActionCard, Job, MaxState, ModelCard, OrderNews, OrdersAsk, Shown, TurnAbout, TurnAnswer, Waits } from "@/lib/max/agent/types";

let ok = 0;
let failed = 0;
const check = (name: string, good: boolean, said: unknown = "") => {
  if (good) ok += 1;
  else failed += 1;
  console.log(`${good ? "ok  " : "FAIL"} ${name}${good ? "" : `  ${typeof said === "string" ? said : JSON.stringify(said)}`}`);
};
const nap = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/* A browser's worth of things. */
const store = new Map<string, string>();
const told: unknown[] = [];
const spoken: string[] = [];
const spokenAs: string[] = [];
const win = {
  location: { search: "" },
  localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) },
  dispatchEvent: (e: unknown) => told.push(e) > 0,
  speechSynthesis: {
    cancel() {},
    getVoices: () => [{ name: "Daniel", lang: "en-GB" }],
    speak(u: { text: string; onstart?: () => void; onend?: () => void }) {
      spoken.push(u.text);
      spokenAs.push(session.type);
      setTimeout(() => (u.onstart?.(), u.onend?.()), 5);
    },
  },
  SpeechSynthesisUtterance: class {
    constructor(public text: string) {}
  },
  setTimeout,
  clearTimeout,
};
/** Back from another app. */
const back = new Set<() => void>();
const doc = { visibilityState: "visible", addEventListener: (_: string, then: () => void) => void back.add(then), removeEventListener: (_: string, then: () => void) => void back.delete(then) };
const wake = () => back.forEach((then) => then());
/** What is done once a minute, done now. */
const rounds = new Set<() => void>();
const minute = () => rounds.forEach((then) => then());
const [every, stop] = [globalThis.setInterval, globalThis.clearInterval];
Object.assign(globalThis, {
  setInterval: (then: () => void, ms?: number) => (ms === 60_000 ? (rounds.add(then), then) : every(then, ms)),
  clearInterval: (one: Parameters<typeof stop>[0]) => void (rounds.delete(one as unknown as () => void) || stop(one)),
});
Object.assign(globalThis, {
  window: win,
  document: doc,
  SpeechSynthesisUtterance: win.SpeechSynthesisUtterance,
});
// An iPhone is told that what is played is there to be listened to.
const session = { type: "auto" };
Object.defineProperty(globalThis, "navigator", { value: { audioSession: session }, configurable: true });

type Answer = { status?: number; body?: unknown } | "lost";
interface Sent {
  method: string;
  path: string;
  body: unknown;
}
const sent: Sent[] = [];
let answers: Record<string, (body: unknown) => Answer | Promise<Answer>> = {};
globalThis.fetch = async (input: RequestInfo | URL, init: RequestInit = {}) => {
  const path = String(input);
  const method = init.method ?? "GET";
  let body: unknown = null;
  if (init.body instanceof FormData) body = Object.fromEntries([...init.body.entries()].map(([k, v]) => [k, v instanceof File ? { file: v.name, type: v.type, size: v.size } : v]));
  else if (typeof init.body === "string") body = JSON.parse(init.body);
  sent.push({ method, path, body });
  const key = Object.keys(answers).find((k) => `${method} ${path}`.startsWith(k));
  const answer = key ? await answers[key](body) : { status: 404, body: {} };
  if (answer === "lost") throw new TypeError("network");
  return new Response(JSON.stringify(answer.body ?? {}), { status: answer.status ?? 200, headers: { date: new Date().toUTCString(), "content-type": "application/json" } });
};
const since = (n: number, what: RegExp) => sent.slice(n).filter((s) => what.test(`${s.method} ${s.path}`));

const card = (over: Partial<ModelCard> = {}): ModelCard => ({ model: "grok", connected: true, hint: "x7Qa", wallet: { solana: "So1", evm: null, usd: 500, cashUsd: 300, lostTodayUsd: 0, held: [], waits: [] }, rules: { positionUsd: 100, dayLossUsd: 50, can: ["tokens"] }, paused: false, ...over });
const state: MaxState = { unlocked: true, models: [card()], working: [], kinds: ["tokens", "stocks"], hears: true };
const action = (id: string, over: Partial<ActionCard> = {}): ActionCard => ({ id, model: "grok", kind: "buy", state: "waiting", title: "Buy $50 of BONK", lines: [{ name: "You get", value: "About 2.1M BONK" }], coin: null, until: new Date(Date.now() + 60_000).toISOString(), outcome: null, ...over });
const turn = (over: Partial<TurnAnswer>): Answer => ({ body: { heard: null, reply: "Okay.", action: null, job: null, ...over } satisfies TurnAnswer });
const went = (a: ActionCard, reply: string | null = null, job: Job | null = null): Answer => ({ body: { reply, action: a, job } satisfies ActionAnswer });
const sign = (id: string, n: number): Job => ({ do: "sign", action: id, address: "So1", transaction: `bytes ${n}` });

async function all() {
  const max = await import("./useMax");
  // What a screen would read.
  const now = () => max.maxNow();
  const signed: string[] = [];
  let mustFail = "";
  const hands: Hands = {
    setUp: async () => card({ model: "claude", rules: null }),
    sign: async (job) => {
      if (mustFail) throw new Error(mustFail);
      signed.push(job.transaction);
      return `signed ${job.transaction}`;
    },
    addMoney: async () => {},
    perp: async () => ({ unsure: true }),
    movePerps: async () => 0,
  };
  answers = { "GET /api/max/agents": () => ({ body: state }) };
  max.setHands(hands);
  const close = max.opened();
  await nap(20);
  check("opened, the models are read", since(0, /^GET \/api\/max\/agents$/).length === 1 && now().models?.models[0].model === "grok" && max.serverHears());

  // Typed.
  const coin = { chain: "solana", address: "DezX", symbol: "BONK" };
  answers["POST /api/max/turn"] = () => turn({ reply: "Buying $50 of Bonk. Say confirm.", action: action("a1") });
  let n = sent.length;
  await max.ask({ text: "buy fifty of this" }, { coin }, false);
  const typed = since(n, /turn/)[0];
  const about = JSON.parse((typed.body as { about: string }).about) as TurnAbout;
  check("typed words go as text, with the model and the coin on the screen", typed.method === "POST" && (typed.body as { text?: string }).text === "buy fifty of this" && !("audio" in (typed.body as object)) && about.model === "grok" && about.looking.coin?.address === "DezX" && about.said.length === 0, typed);
  check("what he says is shown and not spoken, and the order waits", now().lines.map((l) => l.kind).join() === "you,max,action" && spoken.length === 0 && !now().asking, now().lines);

  // Held: two steps to sign, then done.
  answers["POST /api/max/turn"] = () => turn({ heard: "Confirm", reply: "Buying it now.", action: action("a1", { state: "working" }), job: sign("a1", 1) });
  answers["POST /api/max/actions/a1"] = (body) => ((body as { signed?: string }).signed === "signed bytes 1" ? went(action("a1", { state: "working" }), null, sign("a1", 2)) : went(action("a1", { state: "done", outcome: "You have 2.1M BONK." }), "Done. You have 2.1M BONK."));
  n = sent.length;
  await max.ask({ audio: new Blob(["sound"], { type: "audio/mp4" }) }, {}, true);
  const held = since(n, /turn/)[0].body as { audio: { file: string; type: string }; about: string };
  check("a hold goes as a recording, with what was said before", held.audio.file === "said.m4a" && !("text" in held) && (JSON.parse(held.about) as TurnAbout).said.map((s) => `${s.who}:${s.text}`).join("|") === "you:buy fifty of this|max:Buying $50 of Bonk. Say confirm.", held);
  await nap(60);
  check("what was heard is the person's line", now().lines.some((l) => l.kind === "you" && l.text === "Confirm"));
  check("each step is signed by the device and handed in, one after the other", signed.join() === "bytes 1,bytes 2" && since(n, /POST \/api\/max\/actions\/a1$/).map((s) => JSON.stringify(s.body)).join() === '{"signed":"signed bytes 1"},{"signed":"signed bytes 2"}', since(n, /actions/));
  const done = now().lines.find((l) => l.kind === "action");
  check("the same card says done", done?.kind === "action" && done.action.state === "done" && now().lines.filter((l) => l.kind === "action").length === 1 && now().working === 0);
  check("the money is read again", since(n, /^GET \/api\/max\/agents$/).length >= 1);
  await nap(80);
  check("a spoken turn is answered aloud, all of it in its order", spoken.length === 2 && /Buying it now/.test(spoken[0]) && /Done/.test(spoken[1]), spoken);
  check("...as something to listen to, and only while he speaks", spokenAs.join() === "playback,playback" && session.type === "auto", [spokenAs, session.type]);

  // A post of their own.
  answers["POST /api/max/turn"] = () => turn({ heard: "Confirm", reply: "Posting it.", action: action("p1", { kind: "post", state: "working" }), job: { do: "post", action: "p1", body: "Bonk looks strong" } });
  answers["POST /api/posts"] = () => ({ body: { post: { id: "post9", body: "Bonk looks strong" } } });
  answers["POST /api/max/actions/p1"] = () => went(action("p1", { kind: "post", state: "done" }), "It's up.");
  n = sent.length;
  await max.ask({ text: "confirm" }, {}, false);
  await nap(60);
  check("a post is made as the app's composer makes one", JSON.stringify(since(n, /POST \/api\/posts/)[0]?.body) === '{"body":"Bonk looks strong","media":[],"quotedPostId":null,"quotedLaunchMint":null,"audience":"EVERYONE","contentAudience":"PUBLIC","maxAction":"p1"}', since(n, /posts/));
  check("...its number is handed in, and the timelines are told", JSON.stringify(since(n, /actions\/p1/)[0]?.body) === '{"posted":"post9"}' && told.length === 1, since(n, /p1/));

  // The device can't.
  mustFail = "WALLET_NOT_FOUND";
  answers["POST /api/max/turn"] = () => turn({ action: action("a2", { state: "working" }), job: sign("a2", 1) });
  answers["POST /api/max/actions/a2"] = () => went(action("a2", { state: "failed" }));
  n = sent.length;
  await max.ask({ text: "confirm" }, {}, false);
  await nap(40);
  const no = now().lines.find((l) => l.kind === "action" && l.action.id === "a2");
  check("what the device can't do is handed in as failed, and its own reason is nowhere to be read", JSON.stringify(since(n, /a2/)[0]?.body) === '{"failed":true}' && no?.kind === "action" && no.action.state === "failed" && !JSON.stringify([now().lines, spoken]).includes(mustFail), no);
  mustFail = "";

  // Called off with a tap.
  answers["POST /api/max/turn"] = () => turn({ action: action("a3") });
  answers["POST /api/max/actions/a3"] = () => went(action("a3", { state: "cancelled" }));
  await max.ask({ text: "sell half" }, {}, false);
  const waits = now().lines.at(-1);
  n = sent.length;
  if (waits?.kind === "action") await max.cancel(waits);
  const off = now().lines.at(-1);
  check("Cancel is one request", JSON.stringify(since(n, /a3/).map((s) => s.body)) === '[{"cancel":true}]' && off?.kind === "action" && off.action.state === "cancelled", off);

  // No, and no answer at all.
  answers["POST /api/max/turn"] = () => ({ status: 429, body: { error: "RATE_LIMITED", message: "One moment, then ask again." } });
  await max.ask({ text: "hello" }, {}, false);
  const told1 = now().lines.at(-1);
  check("a no is shown in the server's words", told1?.kind === "note" && told1.text === "One moment, then ask again." && !told1.again, told1);
  answers["POST /api/max/turn"] = () => "lost";
  await max.ask({ text: "hello there" }, {}, false);
  const told2 = now().lines.at(-1);
  check("no answer can be asked again", told2?.kind === "note" && told2.again, told2);
  answers["POST /api/max/turn"] = () => turn({ reply: "Hello." });
  n = sent.length;
  max.again();
  await nap(20);
  check("...with the same words, and they stand there once", (since(n, /turn/)[0]?.body as { text: string }).text === "hello there" && now().lines.filter((l) => l.kind === "you" && l.text === "hello there").length === 1 && !now().lines.some((l) => l.kind === "note" && l.again));

  // The server can't listen.
  answers["POST /api/max/turn"] = () => turn({ deaf: true, reply: "Say that again?" });
  const before = now().lines.filter((l) => l.kind === "you").length;
  await max.ask({ audio: new Blob(["sound"]) }, {}, true);
  check("nothing heard leaves no line of theirs, and the phone listens from now on", now().lines.filter((l) => l.kind === "you").length === before && !max.serverHears());

  // An answer that was lost on its way back.
  let tries = 0;
  answers["POST /api/max/turn"] = () => turn({ action: action("a4", { state: "working" }), job: sign("a4", 1) });
  answers["POST /api/max/actions/a4"] = () => (++tries < 2 ? "lost" : went(action("a4", { state: "done" })));
  await max.ask({ text: "confirm" }, {}, false);
  await nap(1_700);
  const late = now().lines.find((l) => l.kind === "action" && l.action.id === "a4");
  check("handed in again until it arrives", tries === 2 && late?.kind === "action" && late.action.state === "done", tries);
  answers["POST /api/max/turn"] = () => turn({ action: action("a5", { state: "working" }), job: sign("a5", 1) });
  const looks = (body: unknown) => "look" in (body as object);
  const stateOf = (id: string) => now().lines.flatMap((l) => (l.kind === "action" && l.action.id === id ? [l.action.state] : [])).join();
  const bodies = (from: number, id: string) => since(from, new RegExp(`/actions/${id}$`)).map((s) => JSON.stringify(s.body)).join(" ");
  answers["POST /api/max/actions/a5"] = (body) => (looks(body) ? went(action("a5", { state: "done", outcome: "You have it." }), "Done. You have it.") : { status: 500, body: {} });
  n = sent.length;
  await max.ask({ text: "confirm" }, {}, false);
  await nap(60);
  check("where the answer never comes, it is asked what became of it", stateOf("a5") === "done" && bodies(n, "a5") === '{"signed":"signed bytes 1"} {"look":true}' && now().lines.at(-1)?.kind === "max", [stateOf("a5"), bodies(n, "a5")]);

  // One whose end nobody knows, and the next one.
  answers["POST /api/max/turn"] = () => turn({ action: action("a6", { state: "working" }), job: sign("a6", 1) });
  answers["POST /api/max/actions/a6"] = () => went(action("a6", { state: "working" }));
  n = sent.length;
  await max.ask({ text: "confirm" }, {}, false);
  answers["POST /api/max/turn"] = () => turn({ action: action("a7", { state: "working" }), job: sign("a7", 1) });
  answers["POST /api/max/actions/a7"] = () => went(action("a7", { state: "done" }));
  await max.ask({ text: "confirm" }, {}, false);
  await nap(60);
  check("one that takes its time keeps its card as it is, and does not hold up the next", stateOf("a6") === "working" && stateOf("a7") === "done" && now().working === 0, [stateOf("a6"), stateOf("a7"), now().working]);
  answers["POST /api/max/actions/a6"] = () => went(action("a6", { state: "failed", outcome: "It didn't go through." }));
  await nap(3_100);
  check("...and is asked after again, with a pause, until it is over", stateOf("a6") === "failed" && bodies(n, "a6") === '{"signed":"signed bytes 1"} {"look":true} {"look":true}', [stateOf("a6"), bodies(n, "a6")]);

  // The server has it in hand: there is nothing for the device to do.
  answers["POST /api/max/turn"] = () => turn({ reply: "Saving it.", action: action("a8", { kind: "rules", state: "working" }) });
  answers["POST /api/max/actions/a8"] = () => went(action("a8", { kind: "rules", state: "done" }));
  n = sent.length;
  await max.ask({ text: "confirm" }, {}, false);
  await nap(40);
  check("one the server does by itself is followed to its end", stateOf("a8") === "done" && bodies(n, "a8") === '{"look":true}', [stateOf("a8"), bodies(n, "a8")]);

  // The answer to a "confirm" is lost: what waited is asked after, and that brings its job back.
  answers["POST /api/max/turn"] = () => turn({ action: action("b1") });
  await max.ask({ text: "buy fifty of bonk" }, {}, false);
  answers["POST /api/max/turn"] = () => "lost";
  answers["POST /api/max/actions/b1"] = (body) => (looks(body) ? went(action("b1", { state: "working" }), null, sign("b1", 1)) : went(action("b1", { state: "done", outcome: "You have 2.1M BONK." }), "Done. You have 2.1M BONK."));
  n = sent.length;
  await max.ask({ text: "confirm" }, {}, false);
  await nap(60);
  check("a confirm whose answer was lost: its job comes back and is done", stateOf("b1") === "done" && bodies(n, "b1") === '{"look":true} {"signed":"signed bytes 1"}', [stateOf("b1"), bodies(n, "b1")]);
  check("...and there is nothing left to try again", !now().lines.some((l) => l.kind === "note" && l.again));

  // The same at the last moment: its time runs out here while the answer is on its way.
  answers["POST /api/max/turn"] = () => turn({ action: action("b4", { until: new Date(Date.now() + 1_150).toISOString() }) });
  await max.ask({ text: "buy fifty of bonk" }, {}, false);
  const ends = now().lines.find((l) => l.kind === "action" && l.action.id === "b4");
  answers["POST /api/max/turn"] = async () => (await nap((ends?.kind === "action" ? ends.lasts : 0) + 60), "lost" as const);
  answers["POST /api/max/actions/b4"] = (body) => (looks(body) ? went(action("b4", { state: "working" }), null, sign("b4", 1)) : went(action("b4", { state: "done" })));
  const atLast = max.ask({ text: "confirm" }, {}, false);
  await nap((ends?.kind === "action" ? ends.lasts : 0) + 40);
  const then = stateOf("b4");
  await atLast;
  await nap(60);
  check("...also where its time ran out here in between", then === "expired" && stateOf("b4") === "done", [then, stateOf("b4")]);

  // What was lost was another order: it took this one's place, and was never read back here.
  answers["POST /api/max/turn"] = () => turn({ action: action("b5") });
  await max.ask({ text: "buy fifty of bonk" }, {}, false);
  answers["POST /api/max/turn"] = () => "lost";
  answers["POST /api/max/actions/b5"] = () => went(action("b5", { state: "cancelled" }));
  await max.ask({ text: "make it thirty" }, {}, false);
  await nap(30);
  check("called off by a turn that was lost: that turn can still be tried again", stateOf("b5") === "cancelled" && now().lines.some((l) => l.kind === "note" && l.again), stateOf("b5"));

  // One read back after the other, and then somebody else is asked.
  answers["POST /api/max/turn"] = () => turn({ action: action("b6") });
  await max.ask({ text: "buy fifty of bonk" }, {}, false);
  answers["POST /api/max/turn"] = () => turn({ action: action("b7") });
  await max.ask({ text: "make it thirty" }, {}, false);
  check("of two read back only the last one asks for the word", stateOf("b6") === "expired" && stateOf("b7") === "waiting", [stateOf("b6"), stateOf("b7")]);
  answers["POST /api/max/actions/b7"] = () => went(action("b7", { state: "cancelled" }), "Okay, cancelled.");
  n = sent.length;
  max.pick("grok");
  await nap(10);
  check("the same model picked again: it still waits", stateOf("b7") === "waiting" && bodies(n, "b7") === "");
  max.pick("claude");
  await nap(10);
  check("another one is picked: what the one before read back is called off", stateOf("b7") === "cancelled" && bodies(n, "b7") === '{"cancel":true}', [stateOf("b7"), bodies(n, "b7")]);
  max.pick("grok");

  // It is posted, and that was never heard.
  const gm: Job = { do: "post", action: "b2", body: "gm" };
  let heard = 0;
  answers["POST /api/max/turn"] = () => turn({ action: action("b2", { kind: "post", state: "working" }), job: gm });
  answers["POST /api/max/actions/b2"] = (body) => (looks(body) ? went(action("b2", { kind: "post", state: "working" }), null, gm) : ++heard < 2 ? { status: 500, body: {} } : went(action("b2", { kind: "post", state: "done" })));
  n = sent.length;
  await max.ask({ text: "confirm" }, {}, false);
  await nap(80);
  check("a post whose job comes back is handed in again, and not posted again", since(n, /POST \/api\/posts/).length === 1 && stateOf("b2") === "done" && bodies(n, "b2") === '{"posted":"post9"} {"look":true} {"posted":"post9"}', [since(n, /posts/).length, bodies(n, "b2")]);

  // The slides of a model's drawer.
  answers["PATCH /api/max/agents/grok"] = () => ({ body: { card: card({ paused: true }) } });
  n = sent.length;
  await max.changeCard("grok", { paused: true });
  check("paused, with one request", JSON.stringify(sent.slice(n).map((s) => [s.method, s.path, s.body])) === '[["PATCH","/api/max/agents/grok",{"paused":true}]]' && now().models?.models[0].paused === true, sent.slice(n));
  answers["PATCH /api/max/agents/grok"] = () => ({ body: {} });
  n = sent.length;
  await max.changeCard("grok", { rules: { positionUsd: 250, dayLossUsd: 50, can: ["tokens"] } });
  check("an answer without the card has it read again", since(n, /^GET \/api\/max\/agents$/).length === 1);
  answers["POST /api/max/agents/grok/slide"] = () => went(action("w1", { kind: "withdraw", state: "working" }), null, sign("w1", 7));
  answers["POST /api/max/actions/w1"] = () => went(action("w1", { kind: "withdraw", state: "done" }));
  n = sent.length;
  const there = await max.takeOut("grok", { all: true });
  check("all of it out: signed, handed in, and there", there && JSON.stringify(since(n, /slide$/)[0].body) === '{"all":true}' && signed.at(-1) === "bytes 7" && JSON.stringify(since(n, /w1/)[0].body) === '{"signed":"signed bytes 7"}');
  answers["POST /api/max/agents/grok/slide"] = () => went(action("w2", { kind: "withdraw", state: "working" }));
  answers["POST /api/max/actions/w2"] = () => went(action("w2", { kind: "withdraw", state: "done" }));
  n = sent.length;
  check("...or in the server's own hands, and asked after", (await max.takeOut("grok", { usd: 20 })) && bodies(n, "w2") === '{"look":true}' && !stateOf("w2"), bodies(n, "w2"));
  answers["POST /api/max/agents/grok/slide"] = () => ({ status: 409, body: { error: "BAD_REQUEST", message: "There's only $20 free." } });
  const why = await max.takeOut("grok", { usd: 50 }).then(
    () => "no error",
    (e: Error) => e.message
  );
  check("a no comes back as words for the slide", why === "There's only $20 free.", why);

  // What he holds, sold by the slide on his card: the same road, whatever the plan is.
  const coinSold = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
  answers["POST /api/max/agents/grok/slide"] = () => went(action("s1", { kind: "sell", state: "working" }), null, sign("s1", 8));
  answers["POST /api/max/actions/s1"] = () => went(action("s1", { kind: "sell", state: "done" }));
  n = sent.length;
  const sold = await max.takeOut("grok", { sell: coinSold });
  check("one coin of his sold: signed, handed in, and there", sold && JSON.stringify(since(n, /slide$/)[0].body) === `{"sell":"${coinSold}"}` && JSON.stringify(since(n, /s1/)[0].body) === '{"signed":"signed bytes 8"}' && !stateOf("s1"), since(n, /./));

  // What he puts on the screen, and what "it" is after that.
  const bonk: Shown = { symbol: "BONK", name: "Bonk", imageUrl: null, chain: "solana", address: "DezX", priceUsd: 1, dayPct: 1, capUsd: 1, facts: [] };
  const aboutNow = async (words: string) => {
    const from = sent.length;
    await max.ask({ text: words }, {}, false);
    return JSON.parse((since(from, /turn/)[0].body as { about: string }).about) as TurnAbout;
  };
  answers["POST /api/max/turn"] = () => turn({ reply: "Up on the day. Buying $20 of it. Say confirm.", show: { what: "chart", of: bonk, window: "4h" }, action: action("d1") });
  await max.ask({ text: "show me bonk and buy twenty" }, {}, false);
  const lastOnes = now().lines.slice(-4).map((l) => l.kind).join();
  check("his words, then what he shows, then the order", lastOnes === "you,max,show,action", lastOnes);
  answers["POST /api/max/turn"] = () => turn({ reply: "It trades a lot." });
  const first = await aboutNow("how much is it traded");
  check("the next words go with what he showed last, and with the order he read back", JSON.stringify(first.looking.shown) === '[{"chain":"solana","address":"DezX","symbol":"BONK"}]' && first.waiting === "d1", first);

  // A "confirm" is about the last thing he said.
  check("talked about something else, a confirm is not about the order any more", (await aboutNow("confirm")).waiting === null && stateOf("d1") === "waiting");
  answers["POST /api/max/turn"] = () => turn({ reply: "Buying $20 of it. Say confirm.", action: action("d1") });
  await max.ask({ text: "confirm" }, {}, false);
  answers["POST /api/max/turn"] = () => turn({ reply: "I didn't catch that. Say it again?" });
  await max.ask({ audio: new Blob(["sound"]) }, {}, true);
  answers["POST /api/max/turn"] = () => "lost";
  answers["POST /api/max/actions/d1"] = () => went(action("d1"));
  check("...read back once more it is, also after something that nobody made out", (await aboutNow("what was that")).waiting === "d1");
  check("...and after an answer that never came, it is not", (await aboutNow("confirm")).waiting === null && stateOf("d1") === "waiting");
  await max.cancel(now().lines.findLast((l) => l.kind === "action" && l.action.id === "d1") as Parameters<typeof max.cancel>[0]);
  await nap(20);

  // The drawer goes.
  const said = spoken.length;
  answers["POST /api/max/turn"] = () => turn({ heard: "hello", reply: "Said to nobody." });
  const going = max.ask({ audio: new Blob(["sound"]) }, {}, true);
  close();
  await going;
  await nap(30);
  check("closed, he says nothing more, and what came is there when it opens again", spoken.length === said && now().lines.some((l) => l.kind === "max" && l.text === "Said to nobody."), spoken.slice(said));

  // A server that takes nothing in and names the job each time.
  const shut = max.opened();
  answers["POST /api/max/turn"] = () => turn({ action: action("b3", { state: "working" }), job: sign("b3", 1) });
  answers["POST /api/max/actions/b3"] = (body) => (looks(body) ? went(action("b3", { state: "working" }), null, sign("b3", 1)) : { status: 500, body: {} });
  n = sent.length;
  await max.ask({ text: "confirm" }, {}, false);
  await nap(800);
  check("nothing is asked for over and over without a pause", bodies(n, "b3") === '{"signed":"signed bytes 1"} {"look":true} {"signed":"signed bytes 1"}', bodies(n, "b3"));
  shut();

  // A page that was closed with one on its way, and what another device said yes to.
  answers["GET /api/max/agents"] = () => ({ body: { ...state, working: [action("c1", { state: "working" }), action("b3", { state: "working" })] } });
  answers["POST /api/max/actions/c1"] = (body) => (looks(body) ? went(action("c1", { state: "working" }), null, sign("c1", 4)) : went(action("c1", { state: "done", outcome: "You got 2.1M BONK." }), "Done. You got 2.1 million Bonk."));
  answers["POST /api/max/actions/b3"] = () => went(action("b3", { state: "done" }));
  n = sent.length;
  const loud = spoken.length;
  const last = max.opened();
  await nap(120);
  check("one this page knows nothing of gets its card, and is seen through", stateOf("c1") === "done" && bodies(n, "c1") === '{"look":true} {"signed":"signed bytes 4"}' && spoken.length === loud, bodies(n, "c1"));
  check("one that it knows has one card", now().lines.filter((l) => l.kind === "action" && l.action.id === "b3").length === 1 && stateOf("b3") === "done");

  // What waits for its price.
  const asks = (from: number) => since(from, /^POST \/api\/max\/agents\/\w+\/orders$/).map((s) => s.path.split("/")[4]).join();
  const wait = (id: string, chain: string): Waits => ({ id, coin: { symbol: "BONK", name: "Bonk", imageUrl: null, chain, address: "DezX" }, what: "Buy $50", when: "At $0.0000212", usd: 50 });
  const holds = (...waits: Waits[]): ModelCard["wallet"] => ({ ...(card().wallet as NonNullable<ModelCard["wallet"]>), waits });
  const has = (...models: ModelCard[]) => (answers["GET /api/max/agents"] = () => ({ body: { ...state, models } }));
  const tell = (...news: OrderNews["news"]): Answer => ({ body: { news } satisfies OrderNews });
  const heardOf = (from: number) => since(from, /^POST \/api\/max\/agents\/\w+\/orders$/).map((s) => (s.body as OrdersAsk).heard.map((h) => h.action).join("+") || "-").join();
  /** The server as it is: it says them until it hears that they were shown. */
  const until = (...news: OrderNews["news"]) => (body: unknown) => tell(...news.filter((one) => !(body as OrdersAsk).heard.some((h) => h.action === one.action.id && h.reply === one.reply)));
  check("where nothing waits, a wallet is asked each time he is opened, and not in between", asks(0) === "grok,grok,grok", asks(0));
  has(card({ model: "claude", wallet: holds(wait("o1", "solana")) }), card({ wallet: holds(wait("o2", "perp")) }));
  await max.readModels();
  const placed = action("o1", { kind: "order", model: "claude", state: "done", title: "Buy $50 of BONK at $0.0000212", outcome: "You got 2.36M BONK for $50." });
  const GOT = "Bonk got to your price. You got 2.36 million Bonk for $50.";
  answers["POST /api/max/agents/claude/orders"] = until({ reply: GOT, action: placed, job: null });
  n = sent.length;
  doc.visibilityState = "hidden";
  wake();
  await nap(20);
  minute();
  await nap(20);
  check("nor while the page is away", asks(n) === "", asks(n));
  doc.visibilityState = "visible";
  const quietly = spoken.length;
  wake();
  wake();
  await nap(300);
  const [hit, words] = now().lines.slice(-2);
  check("back on it, whoever has a coin or a stock waiting is asked, once; a perp is not asked after", asks(n) === "claude,claude" && heardOf(n) === "-,o1", [asks(n), heardOf(n)]);
  check("the news is the order's card and his words, and not spoken", hit.kind === "action" && hit.action.id === "o1" && hit.action.outcome === "You got 2.36M BONK for $50." && words.kind === "max" && /^Bonk got to your price/.test(words.text) && spoken.length === quietly, [hit, words]);
  check("...and the money is read again", since(n, /^GET \/api\/max\/agents$/).length === 1, since(n, /GET/).length);

  // The answer to that got lost, or another page is at it too: the server says it once more.
  answers["POST /api/max/agents/claude/orders"] = until({ reply: GOT, action: placed, job: null });
  const lines = now().lines.length;
  n = sent.length;
  minute();
  await nap(40);
  check("what it says again is not shown again, and it hears once more that it was", now().lines.length === lines && heardOf(n) === "-,o1", [heardOf(n), now().lines.slice(lines)]);
  // The phone is put away while it is on its way: nobody has seen it.
  answers["POST /api/max/agents/claude/orders"] = async (body) => {
    doc.visibilityState = "hidden";
    return until({ reply: "Your order for Bonk ran out. $50 is free again.", action: action("o9", { kind: "order", state: "expired" }), job: null })(body);
  };
  n = sent.length;
  minute();
  await nap(40);
  check("put away before it was there: it doesn't count as shown", heardOf(n) === "-", heardOf(n));
  doc.visibilityState = "visible";
  answers["POST /api/max/agents/claude/orders"] = until({ reply: "Your order for Bonk ran out. $50 is free again.", action: action("o9", { kind: "order", state: "expired" }), job: null });
  n = sent.length;
  wake();
  await nap(40);
  check("...until somebody looks, and it stands there once", heardOf(n) === "-,o9" && now().lines.filter((l) => l.kind === "max" && /^Your order for Bonk ran out/.test(l.text)).length === 1, heardOf(n));

  answers["POST /api/max/agents/claude/orders"] = () => tell({ reply: null, action: action("o8", { kind: "order", state: "done" }), job: null });
  n = sent.length;
  minute();
  await nap(40);
  check("once a minute they are asked after again, and one without anything to say brings up no card", asks(n).startsWith("claude") && stateOf("o8") !== "done" && !now().lines.some((l) => l.kind === "action" && l.action.id === "o8"), [asks(n), stateOf("o8")]);

  // He has to sign in there first: nobody need see that.
  let inThere = false;
  const ranOut = until({ reply: "Your order for Bonk ran out. $50 is free again.", action: action("o3", { kind: "order", state: "expired", outcome: "It ran out. $50 is free again." }), job: null });
  answers["POST /api/max/agents/claude/orders"] = (body) => (inThere ? ranOut(body) : tell({ reply: null, action: action("o3", { kind: "order", state: "done" }), job: sign("o3", 31) }));
  answers["POST /api/max/actions/o3"] = () => ((inThere = true), went(action("o3", { kind: "order", state: "done" })));
  n = sent.length;
  let there3: string[] = [];
  const see = setInterval(() => there3.push(stateOf("o3")), 1);
  wake();
  await nap(60);
  clearInterval(see);
  there3 = [...new Set(there3)];
  check("signed first, then it is asked once more, and only the news brings up a card", heardOf(n) === "-,-,o3" && bodies(n, "o3") === '{"signed":"signed bytes 31"}' && !there3.includes("done") && there3.at(-1) === "expired" && now().lines.at(-1)?.kind === "max", [asks(n), bodies(n, "o3"), there3]);

  // Money that is brought back.
  const home = (over: Partial<ActionCard>) => action("o4", { kind: "cancel", title: "Bring back $50", ...over });
  let brought = false;
  const CAME = "Your order for Bonk was called off. $50 is free again.";
  const back50 = until({ reply: CAME, action: action("o10", { kind: "order", state: "cancelled" }), job: null });
  answers["POST /api/max/agents/claude/orders"] = (body) => (brought ? back50(body) : tell({ reply: null, action: home({ state: "working" }), job: sign("o4", 41) }));
  answers["POST /api/max/actions/o4"] = () => ((brought = true), went(home({ state: "done" })));
  n = sent.length;
  wake();
  await nap(60);
  check(
    "one that broke off: its money is brought back without a word, and then the order has its news",
    bodies(n, "o4") === '{"signed":"signed bytes 41"}' && !now().lines.some((l) => l.kind === "action" && l.action.id === "o4") && stateOf("o10") === "cancelled" && now().lines.filter((l) => l.kind === "max").at(-1)?.text === CAME && heardOf(n) === "-,-,o10" && now().working === 0,
    [bodies(n, "o4"), heardOf(n), stateOf("o10")]
  );

  // One that answers the same over and over, and one that doesn't answer.
  answers["POST /api/max/agents/claude/orders"] = () => tell({ reply: null, action: action("o5", { kind: "order", state: "done" }), job: sign("o5", 51) });
  answers["POST /api/max/actions/o5"] = () => went(action("o5", { kind: "order", state: "done" }));
  n = sent.length;
  wake();
  await nap(60);
  check("asked four times at the most in one go", asks(n) === "claude,claude,claude,claude", asks(n));
  answers["POST /api/max/agents/claude/orders"] = () => "lost";
  const noted = now().lines.length;
  n = sent.length;
  wake();
  await nap(30);
  wake();
  await nap(30);
  check("no answer says nothing, and the next time it is asked again", asks(n) === "claude,claude" && now().lines.length === noted, [asks(n), now().lines.slice(noted)]);

  // The slides beside them.
  answers["POST /api/max/agents/claude/slide"] = (body) => went(action("o6", { kind: "cancel", state: "working" }), null, sign("o6", (body as { cancel?: string }).cancel === "o1" ? 61 : 62));
  answers["POST /api/max/actions/o6"] = () => went(action("o6", { kind: "cancel", state: "done" }));
  n = sent.length;
  const offNow = await max.takeOut("claude", { cancel: "o1" });
  check("one is called off by a slide: signed and handed in", offNow && JSON.stringify(since(n, /slide$/)[0].body) === '{"cancel":"o1"}' && bodies(n, "o6") === '{"signed":"signed bytes 61"}', since(n, /slide/));
  answers["POST /api/max/agents/claude/slide"] = () => went(action("o7", { kind: "cancel", state: "working" }), null, sign("o7", 71));
  answers["POST /api/max/actions/o7"] = () => went(action("o7", { kind: "cancel", state: "failed" }));
  const notOff = await max.takeOut("claude", { cancel: "o1" }).then(() => "", (e: Error) => e.message);
  check("where nobody says why not, the slide has words of its own", notOff === "Couldn't cancel it. Try again.", notOff);
  answers["POST /api/max/agents/claude/slide"] = () => ({ status: 409, body: { error: "NOT_READY", message: "That one isn't waiting any more." } });
  n = sent.length;
  const goneBy = await max.takeOut("claude", { cancel: "o1" }).then(() => "", (e: Error) => e.message);
  await nap(10);
  check("one that isn't there any more: the card is read again", goneBy === "That one isn't waiting any more." && since(n, /^GET \/api\/max\/agents$/).length === 1, goneBy);

  answers["POST /api/max/agents/claude/slide"] = () => went(action("o11", { kind: "cancel", state: "failed", outcome: "It had gone through." }), GOT);
  const filled = await max.takeOut("claude", { cancel: "o1" }).then(() => "", (e: Error) => e.message);
  check("one whose price was there first: the slide says what he says", filled === GOT, filled);

  last();
  n = sent.length;
  check("closed, nobody is asked any more", back.size === 0 && asks(n) === "");

  console.log(`${ok} ok, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}
void all();

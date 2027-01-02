// npx tsx --tsconfig tsconfig.json src/components/max/phone/turn.check.ts
import { FIRST_RULES, MOST_SAID, MOST_TEXT, type ActionAnswer, type ActionCard, type Job, type JobDone, type MaxState, type ModelCard, type Show, type Shown, type TurnAbout } from "@/lib/max/agent/types";
import { BUSY, aboutOf, askForm, chainsIn, followJobs, isOver, modelOf, outcomeOf, runOut, shortUsd, talkedOn, timeLeft, waitingOne, withAction, type Line } from "./turn";

let ok = 0;
let failed = 0;
const check = (name: string, good: boolean, said: unknown = "") => {
  if (good) ok += 1;
  else failed += 1;
  console.log(`${good ? "ok  " : "FAIL"} ${name}${good ? "" : `  ${String(said)}`}`);
};

const NOW = Date.parse("2026-12-31T12:00:00Z");
const action = (over: Partial<ActionCard> = {}): ActionCard => ({
  id: "a1",
  model: "grok",
  kind: "buy",
  state: "waiting",
  title: "Buy $50 of BONK",
  lines: [{ name: "You get", value: "About 2.1M BONK" }],
  coin: { symbol: "BONK", imageUrl: null, chain: "solana", address: "Bonk" },
  until: new Date(NOW + 45_000).toISOString(),
  outcome: null,
  ...over,
});

async function all() {
  // ── what is sent ──
  const lines: Line[] = [
    { id: 1, kind: "you", text: "What's moving today?" },
    { id: 2, kind: "max", text: "BONK is up 12%." },
    { id: 3, kind: "note", text: "The microphone is off.", again: false },
    { id: 4, kind: "you", text: null },
    { id: 5, kind: "action", action: action(), since: 0, lasts: 45_000 },
  ];
  const about = aboutOf(lines, "grok", { coin: { chain: "solana", address: "Bonk", symbol: "BONK" } });
  check("only what was said goes along", JSON.stringify(about.said) === JSON.stringify([{ who: "you", text: "What's moving today?" }, { who: "max", text: "BONK is up 12%." }]), JSON.stringify(about.said));
  check("...with who is asked and the coin on the screen", about.model === "grok" && about.looking.coin?.address === "Bonk");
  check("...and the order that was read back here and waits", about.waiting === action().id && aboutOf(lines.slice(0, 4), "grok", {}).waiting === null, about.waiting);
  const long: Line[] = Array.from({ length: 60 }, (_, i) => ({ id: i, kind: i % 2 ? "max" : "you", text: `${i} ${"x".repeat(MOST_TEXT)}` }));
  const cut = aboutOf(long, null, {});
  check("no more than the last of it, and none of it too long", cut.said.length === MOST_SAID && cut.said.at(-1)?.text.startsWith("59 ") === true && cut.said.every((s) => s.text.length <= MOST_TEXT) && cut.model === null);

  // ── what he put on the screen ──
  const of = (symbol: string, chain = "solana"): Shown => ({ symbol, name: symbol, imageUrl: null, chain, address: `at ${symbol}`, priceUsd: 1, dayPct: 1, capUsd: 1, facts: [] });
  const put = (id: number, show: Show): Line => ({ id, kind: "show", show });
  const card_: ModelCard = { model: "grok", connected: true, hint: null, wallet: null, rules: null, paused: false };
  const waits = [{ id: "w1", coin: { symbol: "WIF", name: "dogwifhat", imageUrl: null, chain: "solana", address: "at WIF" }, what: "Buy $50", when: "At $1", usd: 50 }];
  const shownIn = (...more: Line[]) => aboutOf([...lines.slice(0, 2), ...more], "grok", {}).looking.shown?.map((s) => s.symbol).join();
  check("what he showed last goes along", shownIn(put(6, { what: "chart", of: of("BONK"), window: "1h" })) === "BONK" && shownIn(put(6, { what: "chart", of: of("BONK"), window: "1h" }), put(7, { what: "list", of: [of("NVDA"), of("BTC", "perp")] })) === "NVDA,BTC", shownIn(put(6, { what: "chart", of: of("BONK"), window: "1h" })));
  check("...of the market, and not his own wallet or his orders", shownIn(put(6, { what: "chart", of: of("BONK"), window: "1h" }), put(7, { what: "wallet", card: card_ }), put(8, { what: "orders", of: waits })) === "BONK" && shownIn(put(7, { what: "wallet", card: card_ })) === undefined);
  const one = aboutOf([put(6, { what: "chart", of: of("BONK"), window: "1h" })], "grok", { coin: { chain: "solana", address: "Wif" } });
  check("...with its name and its address, and what they look at beside it", JSON.stringify(one.looking) === JSON.stringify({ coin: { chain: "solana", address: "Wif" }, shown: [{ chain: "solana", address: "at BONK", symbol: "BONK" }] }) && one.said.length === 0, JSON.stringify(one.looking));
  check("the charts of what is named can be fetched ahead", [...chainsIn([put(6, { what: "list", of: [of("NVDA"), of("BTC", "perp")] }), put(8, { what: "orders", of: waits })])].sort().join() === "perp,solana", [...chainsIn([put(6, { what: "list", of: [of("NVDA"), of("BTC", "perp")] }), put(8, { what: "orders", of: waits })])].join());

  // ── what a "confirm" is about ──
  const heardOf = (from: readonly Line[]) => aboutOf(from, "grok", {}).waiting;
  const past = talkedOn(lines, null);
  check("talked about something else: a confirm is no longer about what waits", heardOf(past) === null && waitingOne(past)?.action.id === "a1" && past.length === lines.length);
  check("...nor after an answer about another one", heardOf(talkedOn(lines, "other")) === null);
  check("...and read back once more, it is", heardOf(talkedOn(past, "a1")) === "a1" && !("past" in (talkedOn(past, "a1")[4] as object)));
  check("nothing is touched where nothing changes", talkedOn(lines, "a1") === lines && talkedOn(past, null) === past && talkedOn(lines.slice(0, 4), null).length === 4);

  const typed = askForm({ text: "buy fifty of bonk" }, about);
  check("typed words go as text", typed.get("text") === "buy fifty of bonk" && typed.get("audio") === null && (JSON.parse(String(typed.get("about"))) as TurnAbout).model === "grok");
  const spoken = askForm({ audio: new Blob(["sound"], { type: "audio/webm;codecs=opus" }) }, about);
  const file = spoken.get("audio");
  check("a recording goes as a file of its own kind", file instanceof File && file.name === "said.webm" && file.type.startsWith("audio/webm") && spoken.get("text") === null, file);

  // ── who is asked ──
  const card = (model: ModelCard["model"], over: Partial<ModelCard> = {}): ModelCard => ({ model, connected: true, hint: null, wallet: null, rules: null, paused: false, ...over });
  const wallet = { solana: "S", evm: null, usd: 500, cashUsd: 400, lostTodayUsd: 0, held: [], waits: [] };
  const state = (models: ModelCard[]): MaxState => ({ unlocked: true, models, working: [], kinds: ["tokens"], hears: true });
  const both = state([card("claude"), card("chatgpt", { connected: false }), card("grok", { wallet, rules: FIRST_RULES })]);
  check("the one that was picked", modelOf(both, "claude")?.model === "claude");
  check("...while it is connected: else one that has a wallet", modelOf(both, "chatgpt")?.model === "grok" && modelOf(both, null)?.model === "grok");
  check("...else the first there is", modelOf(state([card("claude"), card("grok")]), null)?.model === "claude");
  check("none connected, or not read yet: Maxx himself", modelOf(state([card("grok", { connected: false })]), "grok") === null && modelOf(null, "grok") === null);

  // ── an action's card ──
  check("its time is the server's", timeLeft(action().until, NOW + 5_000, NOW + 600_000) === 40_000 && timeLeft(action().until, null, NOW) === 45_000);
  check("...never under zero, and none where it can't be read", timeLeft(action().until, NOW + 90_000, NOW) === 0 && timeLeft("soon", null, NOW) === 0);
  let on: readonly Line[] = withAction([{ id: 1, kind: "max", text: "Say confirm." }], action(), 45_000, 1_000, 2);
  check("a new one is the newest line", on.length === 2 && on[1].kind === "action" && waitingOne(on)?.action.id === "a1");
  on = withAction(on, action({ state: "working" }), 20_000, 9_000, 3);
  check("what becomes of it is on the same card, which keeps its time", on.length === 2 && on[1].kind === "action" && on[1].action.state === "working" && on[1].since === 1_000 && waitingOne(on) === null);
  on = withAction(on, action({ state: "done", outcome: "You have 2.1M BONK" }), 0, 12_000, 4);
  const late = withAction(on, action({ state: "working" }), 0, 13_000, 5);
  check("an answer that was overtaken changes nothing", late === on);
  const two = withAction(withAction([], action(), 45_000, 0, 1), action({ id: "a2" }), 45_000, 5_000, 2);
  const shows = (l: Line) => (l.kind === "action" ? (l.action.state === "waiting" ? "asks" : outcomeOf(l.action)) : "");
  check("a newer one read back takes the older one's place: only it asks for the word", waitingOne(two)?.action.id === "a2" && two.map(shows).join() === "Cancelled,asks", two.map(shows).join());
  const was = withAction(two, action({ state: "working" }), 0, 6_000, 9);
  check("...and the server's word about the older one still counts", was[0].kind === "action" && was[0].action.state === "working" && was[0].action.outcome === null && waitingOne(was)?.action.id === "a2");
  const ruled = withAction(withAction([], action(), 45_000, 0, 1), action({ id: "a3", state: "done" }), 0, 5_000, 2);
  check("one that asks for nothing leaves the one that waits alone", waitingOne(ruled)?.action.id === "a1");
  check("nothing runs out early", runOut(two, 49_999) === two);
  const gone = runOut(two, 50_000);
  check("it runs out on its own time", gone.map(shows).join() === "Cancelled,Time ran out", gone.map(shows).join());
  const after = withAction(gone, action({ id: "a2", state: "done" }), 0, 51_000, 9);
  check("the server's word counts over the device's clock", after[1].kind === "action" && after[1].action.state === "done");
  const more = withAction(two, action({ id: "a2", until: new Date(NOW + 90_000).toISOString() }), 60_000, 30_000, 9);
  check("more time from the server is more time", more[1].kind === "action" && more[1].since === 30_000 && more[1].lasts === 60_000);
  check("what is over, is", (["done", "failed", "cancelled", "expired"] as const).every(isOver) && !isOver("waiting") && !isOver("working"));

  // ── the jobs ──
  const handed: string[] = [];
  const say = (action_: string, what: JobDone) => handed.push(`${action_} ${JSON.stringify(what)}`);
  const answers: ActionAnswer[] = [
    { reply: null, action: action({ state: "working" }), job: { do: "sign", action: "a1", address: "S", transaction: "two" } },
    { reply: "Done.", action: action({ state: "done" }), job: null },
  ];
  const told: string[] = [];
  const first: Job = { do: "sign", action: "a1", address: "S", transaction: "one" };
  await followJobs(
    first,
    {
      sign: async (j) => `signed ${j.transaction}`,
      perp: async () => ({ unsure: true }), post: async () => "never",
      done: async (id, what) => {
        say(id, what);
        return answers.shift() as ActionAnswer;
      },
    },
    (a) => told.push(a.action.state)
  );
  check("one job after the other, until an answer brings none", handed.join(" | ") === 'a1 {"signed":"signed one"} | a1 {"signed":"signed two"}' && told.join() === "working,done", handed.join(" | "));

  handed.length = 0;
  const ends: string[] = [];
  await followJobs(
    first,
    {
      sign: async () => {
        throw new Error("WALLET_NOT_FOUND");
      },
      perp: async () => ({ unsure: true }), post: async () => "never",
      done: async (id, what) => {
        say(id, what);
        return { reply: null, action: action({ state: "failed" }), job: null };
      },
    },
    (a) => ends.push(outcomeOf(a.action) ?? "")
  );
  check("what could not be done is handed in as that, and told in words", handed.join() === 'a1 {"failed":true}' && ends.join() === "It didn't go through", [...handed, ...ends].join());

  handed.length = 0;
  await followJobs({ do: "post", action: "p1", body: "gm" }, { sign: async () => "never", perp: async () => ({ unsure: true }), post: async (body, id) => `post of ${body} for ${id}`, done: async (id, what) => (say(id, what), { reply: null, action: action({ kind: "post", state: "done" }), job: null }) }, () => {});
  check("a post is made for its action, and handed in by its id", handed.join() === 'p1 {"posted":"post of gm for p1"}', handed.join());

  // A wallet, and a post, that never answer.
  for (const job of [first, { do: "post", action: "p3", body: "gm" } as Job]) {
    handed.length = 0;
    const began = Date.now();
    await followJobs(job, { sign: () => new Promise(() => {}), perp: async () => ({ unsure: true }), post: () => new Promise(() => {}), done: async (id, what) => (say(id, what), { reply: null, action: action({ id, state: "failed" }), job: null }) }, () => {}, new Map(), 40);
    check(`a ${job.do} that never answers is given up, and the next one's turn comes`, handed.join() === `${job.action} {"failed":true}` && Date.now() - began < 1_000, handed.join());
  }

  // The answer to a job was lost, and it is named again.
  handed.length = 0;
  const made = new Map<string, JobDone>();
  let posts = 0;
  const twice = () =>
    followJobs(
      { do: "post", action: "p2", body: "gm" },
      {
        sign: async () => "never",
        perp: async () => ({ unsure: true }), post: async () => `post ${(posts += 1)}`,
        done: async (id, what) => {
          say(id, what);
          if (handed.length === 1) throw new Error("lost");
          return { reply: null, action: action({ id: "p2", kind: "post", state: "done" }), job: null };
        },
      },
      () => {},
      made
    );
  const lost = await twice().then(
    () => false,
    () => true
  );
  await twice();
  check("one that is named again is handed in again, and not done again", lost && posts === 1 && handed.join(" | ") === 'p2 {"posted":"post 1"} | p2 {"posted":"post 1"}', handed.join(" | "));

  let rounds = 0;
  await followJobs(first, { sign: async () => "x", perp: async () => ({ unsure: true }), post: async () => "x", done: async () => ((rounds += 1), { reply: null, action: action({ state: "working" }), job: first }) }, () => {});
  check("one that is named in answer to itself is left for later", rounds === 1, rounds);
  rounds = 0;
  await followJobs(first, { sign: async () => "x", perp: async () => ({ unsure: true }), post: async () => "x", done: async () => ((rounds += 1), { reply: null, action: action({ state: "working" }), job: { ...first, transaction: `bytes ${rounds}` } as Job }) }, () => {});
  check("jobs without an end, end", rounds > 5 && rounds < 50, rounds);

  // A perp is two jobs of one action: a key first, then the order with it.
  handed.length = 0;
  const steps: string[] = [];
  const perpJob = (step: "ready" | "do") => ({ do: "perp", action: "q1", ask: { step } }) as unknown as Job;
  const perps = (from: "ready" | "do") =>
    followJobs(
      perpJob(from),
      {
        sign: async () => "never",
        post: async () => "never",
        perp: async (j) => (steps.push(j.ask.step), j.ask.step === "ready" ? { ready: "0xk" } : { did: "0xk" }),
        done: async (id, what) => (say(id, what), { reply: null, action: action({ id, kind: "perp", state: "working" }), job: "perp" in what && "ready" in what.perp ? perpJob("do") : null }),
      },
      () => {},
      made
    );
  await perps("ready");
  check("a perp: its key first, then the order", handed.join(" | ") === 'q1 {"perp":{"ready":"0xk"}} | q1 {"perp":{"did":"0xk"}}', handed.join(" | "));
  await perps("do");
  check("...and named again it is looked at again, because only its exchange knows", steps.join() === "ready,do,do", steps.join());

  // ── words ──
  check("the server's own word for what became of it comes first", outcomeOf(action({ state: "failed", outcome: "The price moved" })) === "The price moved");
  check("...and the phone has one for each where it has none", [outcomeOf(action({ state: "expired" })), outcomeOf(action({ state: "cancelled" })), outcomeOf(action({ state: "failed" }))].every(Boolean) && outcomeOf(action({ state: "done" })) === null);
  check("none of it says how it is done", !/sign|rout|bridg|convert|transaction|chain/i.test(Object.values(BUSY).join(" ")));
  check("a figure beside a name", [shortUsd(500), shortUsd(487.31), shortUsd(12_000)].join() === "$500,$487.31,$12,000", [shortUsd(500), shortUsd(487.31), shortUsd(12_000)].join());

  console.log(`${ok} ok, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}
void all();

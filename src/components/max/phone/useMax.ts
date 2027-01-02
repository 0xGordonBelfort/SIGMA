"use client";

// The conversation with Max, and the models behind him, for the phone's drawer. It is kept here,
// beside React: closing the drawer stops his voice and the microphone, never an action that is on
// its way, and what was said is there when it opens again, for as long as the page lives.
//
// One turn at a time. What an answer asks of the device (a job) is done by itself, one action after
// the other, and its end is told as Max's next words.

import { useSyncExternalStore } from "react";
import { practiceOn } from "@/components/token/phone/practice";
import type { Hands } from "@/lib/max/agent/hands";
import { MODEL_IDS, isModelId, type ActionCard, type CardChange, type Job, type JobDone, type Looking, type MaxState, type ModelCard, type ModelId, type OrdersAsk, type Rules } from "@/lib/max/agent/types";
import { NOT_CAUGHT } from "./talkRules";
import { aboutOf, followJobs, isOver, modelOf, runOut, talkedOn, timeLeft, waitingOne, withAction, type ActionLine, type Answered, type Ask, type Line, type Tell } from "./turn";
import { giveBack } from "./voice";
import { Refused, realWire, type Out, type Wire } from "./wire";

export interface MaxNow {
  lines: readonly Line[];
  /** A turn is under way. */
  asking: boolean;
  /** Actions the device is at work on. */
  working: number;
  talking: boolean;
  models: MaxState | null;
  /** They could not be read. */
  failed: boolean;
  /** The one that was picked, on this device. */
  picked: ModelId | null;
  mute: boolean;
}

const PICKED = "sigma:max:model";
const MUTE = "sigma:max:mute";
const kept = (key: string): string | null => {
  try {
    return window.localStorage.getItem(key);
  } catch {
    // A phone that keeps nothing for this site: it is as on the first day.
    return null;
  }
};
const keep = (key: string, value: string | null): void => {
  try {
    if (value === null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, value);
  } catch {
    // The same: it counts for as long as the page lives.
  }
};

const FIRST: MaxNow = { lines: [], asking: false, working: 0, talking: false, models: null, failed: false, picked: null, mute: false };
let now: MaxNow = FIRST;
const readers = new Set<() => void>();
function put(change: Partial<MaxNow>): void {
  now = { ...now, ...change };
  for (const read of readers) read();
}
const listen = (read: () => void) => {
  readers.add(read);
  return () => void readers.delete(read);
};

export const maxNow = (): MaxNow => now;
export const useMax = (): MaxNow => useSyncExternalStore(listen, maxNow, () => FIRST);

/* ── who is asked ─────────────────────────────────────────────────────────── */

/** The device's own hands come from a hook: the drawer hands them in, and they stay after it. */
let hands: Hands | null = null;
let pretend: Promise<Wire> | null = null;
async function wire(): Promise<Wire> {
  if (practiceOn()) return (pretend ??= import("./practice").then((m) => m.practiceWire()));
  if (!hands) throw new Error("Can't reach Maxx right now.");
  return realWire(hands);
}
const reason = (e: unknown): string => (e instanceof Refused ? e.message : "Can't reach Maxx right now.");

/* ── the drawer ───────────────────────────────────────────────────────────── */

let drawers = 0;
/** The server said it can't make out recordings now. */
let deaf = false;

export const setHands = (own: Hands): void => void (hands = own);

/** One is up. What is handed back is called when it goes. */
export function opened(): () => void {
  if (drawers++ === 0) {
    const was = kept(PICKED);
    deaf = false;
    put({ picked: isModelId(was) ? was : null, mute: kept(MUTE) === "1" });
    void readModels().then(() => {
      pickUp();
      askOrders(true);
    });
    document.addEventListener("visibilitychange", woken);
    askAfter();
    rounds = setInterval(() => askOrders(), ORDERS_MS);
  }
  return () => {
    if (--drawers > 0) return;
    document.removeEventListener("visibilitychange", woken);
    clearInterval(rounds);
    void quiet();
    if (!practiceOn()) giveBack();
  };
}

/** Not another word of his. */
export async function quiet(): Promise<void> {
  put({ talking: false });
  (await wire().catch(() => null))?.hush();
}

/** Whether a recording is sent, or the phone listens for itself. */
export const serverHears = (): boolean => !deaf && now.models?.hears !== false;

/* ── the models ───────────────────────────────────────────────────────────── */

let reading: Promise<MaxState | null> | null = null;
/** Reads them again. What is known after it, which is what was known before where it failed. */
export function readModels(): Promise<MaxState | null> {
  reading ??= (async () => {
    try {
      const models = await (await wire()).state();
      if (!Array.isArray(models.models)) throw new Error("no models in the answer");
      put({ models: { ...models, models: MODEL_IDS.flatMap((id) => models.models.filter((m) => m.model === id)) }, failed: false });
    } catch {
      // What is on the screen stays. With nothing on it, the list says so and can be read again.
      put({ failed: now.models === null });
    } finally {
      reading = null;
    }
    return now.models;
  })();
  return reading;
}

/** It was connected just now. */
export async function linked(model: ModelId): Promise<MaxState | null> {
  (await wire()).linked?.(model);
  return readModels();
}

const putCard = (card: ModelCard): void => {
  if (now.models) put({ models: { ...now.models, models: now.models.models.map((m) => (m.model === card.model ? card : m)) } });
};

/** Who is asked from now on. The word would go to this one, so what another one read back can't be
 *  confirmed any more: it is called off. */
export function pick(model: ModelId): void {
  keep(PICKED, model);
  put({ picked: model });
  const waits = waitingOne(now.lines);
  if (waits && waits.action.model !== model) void cancel(waits);
}

export function setMute(mute: boolean): void {
  keep(MUTE, mute ? "1" : null);
  put({ mute });
  if (mute) void quiet();
}

/** What a slide on a model's card does. Each ends well, or with an Error whose words can be shown. */
export async function changeCard(model: ModelId, change: CardChange): Promise<void> {
  const card = await (await wire()).change(model, change);
  if (card) putCard(card);
  else await readModels();
}

export async function setUp(model: ModelId, rules: Rules): Promise<void> {
  const ask = await wire();
  const there = now.models?.models.find((m) => m.model === model);
  if (!there?.wallet) putCard(await ask.setUp(model));
  await changeCard(model, { rules });
  if (!modelOf(now.models, now.picked)?.wallet) pick(model);
}

export async function addMoney(model: ModelId, usd: number): Promise<void> {
  const card = now.models?.models.find((m) => m.model === model);
  if (!card) return;
  // Also where it went otherwise: what the card shows can have changed by then.
  await (await wire()).addMoney(card, usd).finally(readModels);
}

/** Dollars between the person's perps account and a model's. What was moved. */
export async function movePerps(model: ModelId, way: "in" | "out", usd: number | null): Promise<number> {
  const card = now.models?.models.find((m) => m.model === model);
  if (!card?.wallet) throw new Error("Set up its wallet first.");
  return (await wire()).movePerps(card, way, usd).finally(readModels);
}

/** A slide waits this long for its money to be there. */
const SLIDE_WAITS_MS = 30_000;
const COULDNT = (what: Out): string => `Couldn't ${"sell" in what ? "sell it" : "close" in what ? "close it" : "cancel" in what ? "cancel it" : "withdraw it"}. Try again.`;

/** Whether it is back in the person's balance, sold, closed or called off. Else it is still on its way,
 *  and is asked after all the same. */
export async function takeOut(model: ModelId, what: Out): Promise<boolean> {
  const first = await (await wire()).out(model, what).catch((e: unknown): never => {
    // What the card shows is perhaps not there any more.
    void readModels();
    throw e;
  });
  let is: ActionCard = first.action;
  /** What he says to it. Why it didn't go is said better there than on its card. */
  let words: string | null = null;
  const over = new Promise<void>((there) => {
    const tell: Tell = (answer) => {
      is = answer.action;
      words = answer.reply ?? words;
      if (isOver(is.state)) there();
    };
    tell(first);
    if (first.job) work(is.id, first.job, tell);
    else if (!isOver(is.state)) void settle(is.id, tell);
  });
  await Promise.race([over, new Promise((r) => setTimeout(r, SLIDE_WAITS_MS))]);
  await readModels();
  if (isOver(is.state) && is.state !== "done") throw new Error(words ?? is.outcome ?? COULDNT(what));
  return is.state === "done";
}

export const activityOf = async (model: ModelId) => (await (await wire()).activity(model)).actions;

/* ── the conversation ─────────────────────────────────────────────────────── */

let ids = 0;
/** The day's own clock: a page's stands still while the phone sleeps. */
const clock = () => Date.now();

/** One line of the app's own, when something did not work. The same one is not said twice running. */
export function note(text: string, again = false): void {
  const last = now.lines.at(-1);
  if (last?.kind === "note" && last.text === text) return;
  put({ lines: [...now.lines, { id: ++ids, kind: "note", text, again }] });
}

function says(text: string, aloud: boolean): void {
  put({ lines: [...now.lines, { id: ++ids, kind: "max", text }] });
  if (!aloud || now.mute || drawers === 0 || held) return;
  void wire().then((w) => {
    if (drawers > 0 && !now.mute && !held) w.say(text, (talking) => put({ talking }));
  });
}

/** While the button is held he says nothing, whatever comes in. */
let held = false;
export function holding(on: boolean): void {
  held = on;
  if (on) void quiet();
}

let clockOut: ReturnType<typeof setTimeout> | undefined;
function takeAction(action: ActionCard, at: number | null): void {
  put({ lines: withAction(now.lines, action, timeLeft(action.until, at, Date.now()), clock(), ++ids) });
  watch();
}
/** Whose time is up says so by itself, and the next one will. */
function watch(): void {
  clearTimeout(clockOut);
  const lines = runOut(now.lines, clock());
  if (lines !== now.lines) put({ lines });
  const ends = lines.flatMap((l) => (l.kind === "action" && l.action.state === "waiting" ? [l.since + l.lasts] : []));
  if (ends.length > 0) clockOut = setTimeout(watch, Math.max(0, Math.min(...ends) - clock()) + 20);
}
/** Back from another app, or from sleep: what ran out meanwhile says so, and what was on its way is
 *  asked after. */
function woken(): void {
  if (document.visibilityState !== "visible") return;
  watch();
  askAfter();
  askOrders();
}

/** An answer about an action of the conversation goes onto its card, and what he says to it is
 *  said. */
const onCard =
  (aloud: boolean): Tell =>
  (answer) => {
    takeAction(answer.action, answer.at ?? null);
    if (answer.reply) says(answer.reply, aloud);
  };

/** The actions whose jobs are being done here, and what those came to (turn.ts, followJobs). */
const onIt = new Set<string>();
const made = new Map<string, JobDone>();
let line: Promise<void> = Promise.resolve();

/** One action's jobs after the other's. */
function work(action: string, job: Job, tell: Tell): void {
  if (onIt.has(action)) return;
  onIt.add(action);
  put({ working: now.working + 1 });
  line = line.then(async () => {
    let over = false;
    try {
      const w = await wire();
      await followJobs(
        job,
        w,
        (answer) => {
          over = isOver(answer.action.state);
          tell(answer);
        },
        made
      );
    } catch {
      // It could not be handed in, or the answer to it was lost.
      over = false;
    }
    onIt.delete(action);
    put({ working: now.working - 1 });
    // Nothing more to do for it here, and its end is not known: the next one need not wait for that.
    if (!over) void settle(action, tell);
    void readModels();
  });
}

/** When it is asked what became of an action: as long as a trade takes to land, and a while more. */
const LOOK_AFTER_MS = [0, 3_000, 6_000, 12_000, 24_000, 45_000];
/** Who asks after each of them: whoever began last. */
const askers = new Map<string, number>();
let asker = 0;
/** How often that brought an action's job back. The next time begins later, and there is an end to it. */
const broughtBack = new Map<string, number>();

/** Nobody has to ask: it is worked on here, or its card says how it ended. (That its time ran out is
 *  only this device's own word.) */
function known(action: string): boolean {
  const state = now.lines.find((l): l is ActionLine => l.kind === "action" && l.action.id === action)?.action.state;
  return onIt.has(action) || (state !== undefined && state !== "expired" && isOver(state));
}

/** What became of an action nobody is at work on here: the server has it in hand, or an answer was
 *  lost. Asking also moves it on. Its card stays as it is until somebody knows. */
async function settle(action: string, tell: Tell): Promise<void> {
  const mine = ++asker;
  askers.set(action, mine);
  const needless = () => askers.get(action) !== mine || known(action);
  const times = broughtBack.get(action) ?? 0;
  for (const wait of LOOK_AFTER_MS.slice(times)) {
    if (wait) await new Promise((r) => setTimeout(r, wait));
    if (needless()) return;
    let answer: Answered;
    try {
      answer = await (await wire()).done(action, { look: true });
    } catch {
      // No answer this time either: asked again after the next pause.
      continue;
    }
    // Somebody was quicker than this answer: it is old.
    if (needless()) return;
    tell(answer);
    if (answer.job) {
      broughtBack.set(action, times + 1);
      return work(action, answer.job, tell);
    }
    if (isOver(answer.action.state)) return void readModels();
  }
}

/** Those that are still on their way in the conversation, when somebody looks at it again. */
function askAfter(): void {
  broughtBack.clear();
  for (const l of now.lines) if (l.kind === "action" && l.action.state === "working") void settle(l.action.id, onCard(false));
}

/** What is on its way and this page knows nothing of: it was closed meanwhile, or another device
 *  said yes to it. It gets its card, and is looked after like the others. */
function pickUp(): void {
  for (const action of now.models?.working ?? []) {
    if (now.lines.some((l) => l.kind === "action" && l.action.id === action.id) || onIt.has(action.id)) continue;
    takeAction(action, null);
    void settle(action.id, onCard(false));
  }
}

/* ── what waits for its price ─────────────────────────────────────────────── */

/** So often it is asked what has become of it, while he is up. */
const ORDERS_MS = 60_000;
let rounds: ReturnType<typeof setInterval> | undefined;
let asksOrders = false;
/** What he has told of them on this page: once each, however often the server says it. */
const told = new Set<string>();

/** An order fills with the phone off and nobody is told: it is asked after here, and what there is to
 *  say of one is said once. Perps are not: what is open there is read with the card. `all`: whether or
 *  not something waits now. What was over before this page was opened may not have been told yet. */
function askOrders(all = false): void {
  if (asksOrders || document.visibilityState !== "visible") return;
  asksOrders = true;
  void (async () => {
    for (const { model, wallet } of now.models?.models ?? []) if (wallet && (all || wallet.waits.some((w) => w.coin.chain !== "perp"))) await newsOf(model);
  })()
    // Not now: they are asked after in the next round.
    .catch(() => {})
    .finally(() => (asksOrders = false));
}

/** The wallet signs in, what broke off is brought back, that is told, and that it was: no more than that. */
const MOST_ROUNDS = 4;
async function newsOf(model: ModelId): Promise<void> {
  const ask = await wire();
  let heard: OrdersAsk["heard"] = [];
  // It is asked again after whatever it said: the server may have needed something signed before it could
  // tell, and it says its news until it hears that they were shown.
  for (let round = 0; round < MOST_ROUNDS; round++) {
    const { news, at } = await ask.orders(model, heard);
    if (news.length === 0) return;
    // One that has nothing to say brings up no card: nobody asked for it.
    const tell: Tell = (answer) => {
      const it = `${answer.action.id} ${answer.reply}`;
      if (!answer.reply || told.has(it)) return;
      told.add(it);
      onCard(false)(answer);
    };
    for (const one of news) {
      tell({ ...one, at });
      if (one.job) work(one.action.id, one.job, tell);
    }
    void readModels();
    await line;
    // Nobody looks any more: it comes again the next time, and counts as told then.
    if (document.visibilityState !== "visible") return;
    heard = news.flatMap(({ action, reply }) => (reply ? [{ action: action.id, reply }] : []));
  }
}

let last: { ask: Ask; looking: Looking; aloud: boolean } | null = null;

/** One turn: what was held down, or typed. What was said is answered aloud. */
export async function ask(what: Ask, looking: Looking, aloud: boolean): Promise<void> {
  if (now.asking) return;
  last = { ask: what, looking, aloud };
  const taped = "audio" in what;
  const mine = ++ids;
  const before = now.lines.filter((l) => l.kind !== "note" || !l.again);
  const waited = waitingOne(before);
  put({ asking: true, lines: [...before, { id: mine, kind: "you", text: "text" in what ? what.text : null }] });
  const drop = () => put({ lines: now.lines.filter((l) => l.id !== mine) });
  try {
    const w = await wire();
    if (!now.models && !now.failed) await readModels();
    // With the models not read, the one that was picked is asked all the same: the server knows.
    const model = now.models ? (modelOf(now.models, now.picked)?.model ?? null) : now.picked;
    const answer = await w.turn(what, aboutOf(before, model, looking));
    if (answer.deaf) deaf = true;
    if (taped) {
      if (answer.heard) put({ lines: now.lines.map((l) => (l.id === mine && l.kind === "you" ? { ...l, text: answer.heard } : l)) });
      else drop();
    }
    last = null;
    put({ asking: false });
    if (answer.reply) says(answer.reply, aloud);
    if (answer.show) put({ lines: [...now.lines, { id: ++ids, kind: "show", show: answer.show }] });
    if (answer.action) takeAction(answer.action, answer.at);
    // What could not be made out changes nothing about what he said last.
    if (!taped || answer.heard) put({ lines: talkedOn(now.lines, answer.action?.id ?? null) });
    if (answer.action && answer.job) work(answer.action.id, answer.job, onCard(aloud));
    else if (answer.action?.state === "working") void settle(answer.action.id, onCard(aloud));
    else if (answer.action && isOver(answer.action.state)) void readModels();
  } catch (e) {
    if (taped) drop();
    put({ asking: false, lines: talkedOn(now.lines, null) });
    note(reason(e), e instanceof Refused && e.lost);
    // It was perhaps heard all the same: what waited for it is asked after. If that was carried out,
    // there is nothing left to try again. (Called off, there may be: another one took its place, and
    // that one was never read back here.)
    if (waited)
      void settle(waited.action.id, (is) => {
        if (["working", "done", "failed"].includes(is.action.state)) put({ lines: now.lines.filter((l) => l.kind !== "note" || !l.again) });
        onCard(aloud)(is);
      });
  }
}

/** The one that got no answer, once more. */
export function again(): void {
  const was = last;
  if (!was || now.asking || held) return;
  put({ lines: now.lines.filter((l) => !(l.kind === "note" && l.again)) });
  if ("text" in was.ask) {
    const words = was.ask.text;
    const at = now.lines.findLastIndex((l) => l.kind === "you" && l.text === words);
    if (at >= 0) put({ lines: now.lines.filter((_, i) => i !== at) });
  }
  void ask(was.ask, was.looking, was.aloud);
}

/** Nothing could be made out of what was held. */
export const notCaught = (): void => note(NOT_CAUGHT);

/** "Cancel" on a card: a tap. He need not finish reading it out. */
export async function cancel({ action }: ActionLine): Promise<void> {
  void quiet();
  try {
    const answer = await (await wire()).done(action.id, { cancel: true });
    takeAction(answer.action, answer.at);
    if (answer.reply) says(answer.reply, false);
  } catch (e) {
    note(reason(e));
  }
}

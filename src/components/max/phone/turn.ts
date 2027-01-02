// The conversation with Max without its screen: what is sent along with a turn, what an answer
// does to what is on the screen, and how the device follows the jobs an answer brings. Pure: no
// React, and nothing in here asks the server by itself.
//
// Founder, 2026-12-30: "No confirmation taps. Confirmation is by voice."

import {
  MOST_SAID,
  MOST_TEXT,
  type ActionAnswer,
  type ActionCard,
  type ActionKind,
  type ActionState,
  type Job,
  type JobDone,
  type Looking,
  type MaxState,
  type ModelCard,
  type ModelId,
  type Show,
  type TurnAbout,
} from "@/lib/max/agent/types";
import type { PerpDone, PerpJob } from "@/lib/max/agent/perps/types";
import { money } from "@/lib/rewards/types";
import { recordName } from "./talkRules";

/** What stands in the conversation, oldest first. */
export type Line =
  /** The person's words. Null while nobody has made them out yet. */
  | { id: number; kind: "you"; text: string | null }
  | { id: number; kind: "max"; text: string }
  /** The app's own word, when something did not work. `again`: a tap asks once more. */
  | { id: number; kind: "note"; text: string; again: boolean }
  /** What he put on the screen. */
  | { id: number; kind: "show"; show: Show }
  /** An action, as its card shows it. It was first seen at `since`, by this device's clock, and waits
   *  for `lasts` milliseconds. `past`: it is not what he said last any more (talkedOn). */
  | { id: number; kind: "action"; action: ActionCard; since: number; lasts: number; past?: true };
export type ActionLine = Extract<Line, { kind: "action" }>;

/** What is asked: a recording, or words. */
export type Ask = { audio: Blob } | { text: string };

/** What a card of his is about, for one that is about the market. */
const shownIn = (show: Show): NonNullable<Looking["shown"]> => (show.what === "chart" ? [show.of] : show.what === "list" ? show.of : []).map(({ chain, address, symbol }) => ({ chain, address, symbol }));
/** What he showed last. */
const lastShown = (lines: readonly Line[]) => lines.flatMap((l) => (l.kind === "show" && shownIn(l.show).length > 0 ? [shownIn(l.show)] : [])).at(-1);
/** The networks of everything in the conversation that has a chart to be opened. */
export const chainsIn = (lines: readonly Line[]): Set<string> =>
  new Set(lines.flatMap((l) => (l.kind === "action" ? (l.action.coin ? [l.action.coin.chain] : []) : l.kind === "show" ? (l.show.what === "orders" ? l.show.of.map((w) => w.coin.chain) : shownIn(l.show).map((s) => s.chain)) : [])));

/** What goes along with it: who is asked, what was said before, and what they are looking at. */
export function aboutOf(lines: readonly Line[], model: ModelId | null, on: Looking): TurnAbout {
  const shown = lastShown(lines);
  const looking = shown ? { ...on, shown } : on;
  const said = lines.flatMap((l) => ((l.kind === "you" || l.kind === "max") && l.text ? [{ who: l.kind, text: l.text.slice(0, MOST_TEXT) }] : []));
  const waits = waitingOne(lines);
  return { model, waiting: waits && !waits.past ? waits.action.id : null, said: said.slice(-MOST_SAID), looking };
}

/** After an answer to something that was said: `about` is the action it was about. What waits is what
 *  he said last only where it was about that one. After anything else, or where nobody knows what he
 *  said (`about` is null for both), a "confirm" has him read it back once more. */
export function talkedOn(lines: readonly Line[], about: string | null): readonly Line[] {
  const waits = waitingOne(lines);
  if (!waits || (waits.action.id !== about) === (waits.past === true)) return lines;
  const { past: _, ...now } = waits;
  return lines.map((l) => (l === waits ? { ...now, ...(waits.action.id === about ? {} : { past: true as const }) } : l));
}

export function askForm(ask: Ask, about: TurnAbout): FormData {
  const form = new FormData();
  if ("audio" in ask) form.set("audio", ask.audio, recordName(ask.audio.type));
  else form.set("text", ask.text.slice(0, MOST_TEXT));
  form.set("about", JSON.stringify(about));
  return form;
}

/** Who is asked: the one that was picked while it is connected, else the first that has a wallet,
 *  else the first there is. Null: Max himself. */
export function modelOf(state: MaxState | null, picked: ModelId | null): ModelCard | null {
  const there = state?.models.filter((m) => m.connected) ?? [];
  return there.find((m) => m.model === picked) ?? there.find((m) => m.wallet !== null) ?? there[0] ?? null;
}

const OVER: readonly ActionState[] = ["done", "failed", "cancelled", "expired"];
export const isOver = (state: ActionState): boolean => OVER.includes(state);

/** How long an action still waits, by the server's own clock where an answer said what it was: a
 *  phone's can be minutes off. */
export function timeLeft(until: string, serverNow: number | null, now: number): number {
  const left = Date.parse(until) - (serverNow ?? now);
  return Number.isFinite(left) ? Math.max(0, left) : 0;
}

/** An answer about an action, in the conversation: on its card where it has one, else as the newest
 *  line. What is over stays over, whatever an answer says that was overtaken on its way. "Expired" is
 *  only this device's own word, and the server's counts over it. */
export function withAction(lines: readonly Line[], action: ActionCard, left: number, clock: number, id: number): readonly Line[] {
  const at = lines.findIndex((l) => l.kind === "action" && l.action.id === action.id);
  if (at < 0) return [...(action.state === "waiting" ? lines.map(noLonger) : lines), { id, kind: "action", action, since: clock, lasts: left }];
  const was = lines[at] as ActionLine;
  if (isOver(was.action.state) && was.action.state !== "expired" && !isOver(action.state)) return lines;
  const again = was.action.until !== action.until;
  const next: ActionLine = { ...was, action, ...(again ? { since: clock, lasts: left } : {}) };
  return lines.map((l, i) => (i === at ? next : l));
}

/** "Confirm" is only ever about the last one read back: what waited before it has been called off, and
 *  its card may not ask for the word any more. */
const noLonger = (l: Line): Line => (l.kind === "action" && l.action.state === "waiting" ? { ...l, action: { ...l.action, state: "expired", outcome: "Cancelled" } } : l);

/** The waiting ones whose time is up by now. */
export function runOut(lines: readonly Line[], clock: number): readonly Line[] {
  const over = (l: Line): l is ActionLine => l.kind === "action" && l.action.state === "waiting" && clock >= l.since + l.lasts;
  return lines.some(over) ? lines.map((l) => (over(l) ? { ...l, action: { ...l.action, state: "expired" as const } } : l)) : lines;
}

/** The newest that waits for "confirm". */
export const waitingOne = (lines: readonly Line[]): ActionLine | null => (lines.filter((l) => l.kind === "action" && l.action.state === "waiting").at(-1) as ActionLine | undefined) ?? null;

/** An answer about an action, with what the server's clock said then, where that is known. */
export type Answered = ActionAnswer & { at?: number | null };
/** What is done with one. */
export type Tell = (answer: Answered) => void;

export interface JobHands {
  sign(job: Extract<Job, { do: "sign" }>): Promise<string>;
  post(body: string, action: string): Promise<string>;
  perp(job: PerpJob): Promise<PerpDone>;
  done(action: string, what: JobDone): Promise<Answered>;
}

/** No action takes more steps than this. */
const MOST_JOBS = 24;
/** And none of them longer: whatever never answers must not keep the next action waiting. The server
 *  gives a device about as long. */
const HAND_MS = 70_000;
const inTime = <T,>(ms: number, work: Promise<T>): Promise<T> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, no) => (timer = setTimeout(() => no(new Error("no answer")), ms)));
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
};

/** Does what an answer asks of the device, hands it in, and does what the answer to that asks,
 *  until one asks nothing. What could not be done is handed in as that, and the answer has the words
 *  for it: why a wallet did not sign is nothing anybody could read.
 *
 *  `made` is what jobs came to before. One that is named again, because an answer was lost, is only
 *  handed in again: nobody's post is published twice. And one that is named in answer to itself got
 *  nowhere: it is left for later. */
export async function followJobs(first: Job, hands: JobHands, tell: Tell, made: Map<string, JobDone> = new Map(), limit = HAND_MS): Promise<void> {
  const handedIn = new Set<string>();
  let job: Job | null = first;
  while (job !== null && handedIn.size < MOST_JOBS) {
    const now: Job = job;
    const name = `${now.action} ${now.do === "sign" ? now.transaction : now.do === "perp" ? now.ask.step : now.body}`;
    if (handedIn.has(name)) return;
    handedIn.add(name);
    let what = made.get(name);
    if (!what) {
      try {
        if (now.do === "perp") what = { perp: await inTime(limit, hands.perp(now)) };
        else what = now.do === "sign" ? { signed: await inTime(limit, hands.sign(now)) } : { posted: await inTime(limit, hands.post(now.body, now.action)) };
        // (A perp keeps its own account of what it came to, for every tab: perps/hand.ts.)
        if (now.do !== "perp") made.set(name, what);
      } catch {
        // It could not be done here, and that is what is handed in.
        what = { failed: true };
      }
    }
    const answer: Answered = await hands.done(now.action, what);
    tell(answer);
    job = answer.job;
  }
}

/** While it is on its way. */
export const BUSY: Record<ActionKind, string> = {
  buy: "Buying…",
  sell: "Selling…",
  withdraw: "Withdrawing…",
  rules: "Saving…",
  pause: "Saving…",
  post: "Posting…",
  order: "Placing…",
  cancel: "Cancelling…",
  perp: "On it…",
};

/** What became of it, where the server left it to the phone. */
export const outcomeOf = (action: ActionCard): string | null =>
  action.outcome ?? (action.state === "expired" ? "Time ran out" : action.state === "cancelled" ? "Cancelled" : action.state === "failed" ? "It didn't go through" : null);

/** "$500", "$487.31": a figure beside a name. */
export const shortUsd = (usd: number): string => money(usd).replace(/\.00$/, "");

// What was said, where it decides about money, and what Max reads back. Pure.
//
// ══════════════════════════════════════════════════════════════════════════
//  "CONFIRM" IS HEARD BY RULES, NEVER BY A MODEL
// ══════════════════════════════════════════════════════════════════════════
// Founder, 2026-12-30: "No confirmation taps. Confirmation is by voice." So the word
// itself is the signature, and no model may read it out of a sentence: a turn is held
// against the two short lists below before anybody else sees it. What is nothing but a
// yes carries the waiting action out, what is nothing but a no ends it, and anything
// with one more word in it ("confirm, but make it thirty") is an ordinary turn.
//
// The sentences that are read back are written here as well, out of the server's own
// figures. They are heard more often than read, so they say "2.1 million" and not
// "2.1M", and no price with seven zeros.

import { ASSET_LABEL, type AssetKind } from "./types";

/* ── yes and no ─────────────────────────────────────────────────────────── */

const list = (said: string): string[][] => said.split(", ").map((phrase) => phrase.split(" "));
/** Said around an answer, and nothing in themselves. Not "can", "you" or "is": "can you
 *  confirm that?" asks something. */
const AROUND = list(
  "max, maxx, hey, oh, okay, ok, all right, alright, well, so, um, uh, uhm, huh, hm, hmm, mm, mhm, please, thanks, thank, thank you, now, right now, right away, then, just, i, i'll, i've, to, want, let's, lets, and, a, the, that, that's, it, it's, them, this, order, trade, one, sir, bro, man, dude, as is, as it is, as they are, like it is, like they are"
);
/** Whole phrases where a word alone would say too much: "do I want this?", "correct the
 *  order". */
const YES = list(
  "confirm, confirmed, confirming, yes, yep, yup, yeah, sure, do it, do that, do this, go ahead, go for it, go for that, send, execute, make it happen, make that happen, absolutely, definitely, that's correct, that is correct, that's right, that is right"
);
const NO = list(
  "no, nope, nah, no thanks, no thank you, cancel, cancelled, canceled, stop, never mind, nevermind, forget, forget about, not, not now, not yet, not really, later, scratch, abort, skip, drop, pass, reject, decline, wait, hold on, hold off, hold up, leave, leave it alone, leave it be, leave them alone, keep, call it off, call that off, call off, changed my mind, changed my mind about"
);
/** "Don't", and what is not to be done: "don't buy it", "do not send that". */
const not = (what: string) => ["don't", "dont", "do not"].flatMap((no) => what.split(", ").map((verb) => `${no} ${verb}`.trim().split(" ")));
/** With one of these about it, a yes is none yet. And "don't cancel it" is no no. */
const HALF = list("right, maybe, perhaps, probably, i guess, i think, i suppose");

const LISTS = [
  ["no", [...NO, ...not(", buy, sell, post, place, want, need, think so, bother")]],
  ["yes", YES],
  ["half", [...HALF, ...not("cancel, stop, wait, drop, skip, forget, leave, scratch, abort, reject, decline, hold on, hold off, hold up, call it off, call that off")]],
  ["around", AROUND],
] as const;

/** "yes" and "no" are only what consists of nothing else. "unsure": there is no more
 *  in it than an "okay", or it asks. Null: it says something, and that is for the model. */
export function answerIn(text: string): "yes" | "no" | "unsure" | null {
  const plain = text.normalize("NFKC").toLowerCase().replace(/[\u2018\u2019]/g, "'");
  // A word in other letters may be the one that turns it round.
  if (/(?![a-z])\p{L}/u.test(plain)) return null;
  const words = plain
    .replace(/[^a-z0-9' ]+/g, " ")
    .split(" ")
    .filter(Boolean);
  // A book read into the button is no answer.
  if (words.length === 0 || words.length > 12) return null;

  const said = new Set<(typeof LISTS)[number][0]>();
  for (let at = 0; at < words.length; ) {
    // The longest phrase there is: "do not" begins with what could be a "do it".
    let found: { is: (typeof LISTS)[number][0]; long: number } | null = null;
    for (const [is, phrases] of LISTS)
      for (const p of phrases) if (p.length > (found?.long ?? 0) && p.every((w, i) => words[at + i] === w)) found = { is, long: p.length };
    if (!found) return null;
    said.add(found.is);
    at += found.long;
  }
  // "Yes, no, cancel": whoever is in two minds keeps their money.
  if (said.has("no")) return "no";
  return said.has("yes") && !said.has("half") && !/\?\s*$/.test(plain) ? "yes" : "unsure";
}

/* ── figures ────────────────────────────────────────────────────────────── */

/** "$50", "$48.50", "$1,204.07". To the cent, and never a cent more than it is. */
export function dollars(usd: number): string {
  const cents = Math.floor(Math.abs(usd) * 100 + 1e-6);
  const whole = cents % 100 === 0;
  return `$${(cents / 100).toLocaleString("en-US", { minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: 2 })}`;
}
export const micro = (usdMicro: bigint): string => dollars(Number(usdMicro) / 1e6);

const SIZES = [
  [1e12, "trillion", "T"],
  [1e9, "billion", "B"],
  [1e6, "million", "M"],
] as const;

/** Three figures that say something: 2.14, 0.434, 0.00218, 812. */
function short(n: number): string {
  if (n === 0) return "0";
  if (n >= 1_000) return Math.round(n).toLocaleString("en-US");
  return n.toLocaleString("en-US", { maximumSignificantDigits: 3, maximumFractionDigits: 20 });
}

/** No more than it is, to as many figures as are said of it: for an "at least". */
export function cutDown(n: number): number {
  if (!(n > 0)) return 0;
  if (n >= 1_000 && n < 1e6) return Math.floor(n);
  const last = 10 ** (Math.floor(Math.log10(n)) - 2);
  return Math.floor(n / last) * last;
}

/** So many of a coin, as it is said: "2.14 million", "12,345", "0.434". */
export function saidUnits(n: number): string {
  const size = SIZES.find(([from]) => n >= from);
  return size ? `${short(n / size[0])} ${size[1]}` : short(n);
}
/** The same where it is only read: "2.14M". */
export function shownUnits(n: number): string {
  const size = SIZES.find(([from]) => n >= from);
  return size ? `${short(n / size[0])}${size[2]}` : short(n);
}
/** "2.14 million Bonk", "0.34 shares of Nvidia" */
export const bought = (units: number, of: { kind: string; name: string }): string => (of.kind === "stocks" ? `${saidUnits(units)} shares of ${of.name}` : `${saidUnits(units)} ${of.name}`);

/** What one costs, without the cents of what costs ten thousand. Of a small one only ever read:
 *  nobody can listen to "0.0000236". */
export const shownPrice = (usd: number): string => (usd >= 10_000 ? dollars(Math.round(usd)) : usd >= 1 ? dollars(usd) : `$${short(usd)}`);

/* ── names ──────────────────────────────────────────────────────────────── */

/** A coin's name as its maker wrote it, which can be anything: without what breaks a
 *  line or a voice, and short. */
export function plainName(name: string, most = 32): string {
  const clean = name
    .normalize("NFKC")
    // Whatever is no letter, figure or plain sign: pictures, arrows, unseen characters.
    .replace(/[^\p{L}\p{N} .,&'$+-]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  return clean.length > most ? `${clean.slice(0, most - 1).trimEnd()}…` : clean;
}

/** "tokens", "NFTs" */
export const saidKind = (kind: AssetKind): string => (kind === "nfts" ? ASSET_LABEL.nfts : ASSET_LABEL[kind].toLowerCase());

/** "tokens", "tokens and stocks", "tokens, stocks and perps" */
export function kindsIn(can: readonly AssetKind[]): string {
  const names = can.map(saidKind);
  return names.length < 2 ? (names[0] ?? "nothing") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/* ── what he says by himself ────────────────────────────────────────────── */

export const SAY = {
  notCaught: "I didn't catch that. Say it again?",
  nothingWaits: "There's nothing waiting for you to confirm.",
  sayConfirm: "Say confirm if you want it, or cancel.",
  ranOut: "That one ran out. Tell me again and I'll set it up.",
  cancelled: "Okay, cancelled.",
  noModel: "Connect a model first, and give it some money to trade with.",
  noWallet: "I don't have a wallet yet. Open my card at the top and set it up.",
  paused: "I'm paused. Say start, and I'll trade again.",
  busy: "I'm still on the last one. Give me a moment.",
  cantCheck: "I can't check what I hold right now. Nothing was done. Try again in a moment.",
  notNow: "I can't do that right now. Nothing was done. Try again in a moment.",
  didntGo: "That didn't go through. Nothing was spent.",
  noAnswer: "I couldn't think that through just now. Ask me again.",
  here: "Here it is.",
  onItsWay: "That one is already on its way.",
  noDollars: "There are no dollars in here to send back. What I hold would have to be sold first.",
  nothingLeft: "There's nothing left in here to send back.",
  noOwnWallet: "Your own wallet is still being set up. Nothing was sent. Try again in a moment.",
} as const;

/** "at 3:41 PM", and the day with it where that isn't today. By the clock that they look at. */
export function atTime(at: number): string {
  const then = new Date(at);
  // Some browsers put a narrow space before the PM, which not every typeface has.
  const time = then.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }).replace(/\s/g, " ");
  return `${then.toDateString() === new Date().toDateString() ? "" : `on ${then.toLocaleDateString("en-US", { month: "short", day: "numeric" })} `}at ${time}`;
}
/** Why no dollars went into this model's wallet, where a cash-out's own sentence would name the address that they went
 *  to (profile/phone/cashOut.ts). Null: that one does. */
export function notAdded({ error, at }: { error: string; at?: string }, usd: number): string | null {
  if (error === "SENT_ALREADY" && at) return `You added ${dollars(usd)} ${atTime(Date.parse(at))}. Slide again to add it once more.`;
  return error === "STILL_ON_ITS_WAY" ? `Your ${dollars(usd)} is still on its way. Nothing more was added.` : null;
}

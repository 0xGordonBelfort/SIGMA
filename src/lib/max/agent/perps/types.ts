// A model's own perps account: what the server and the device say to each other about it. No
// "use client" and nothing server-only, so both sides read this one.
//
// Founder, 2027-01-01: "I want to make sure that the user can tell maxx ai to set limit orders
// on tokens and perps and stocks and NFTs as well."
//
// The account is that of a second wallet of the same person's, which was given to this model
// (give.ts). An order rests at the exchange with its take profit and its stop loss, and fills
// by itself with the phone off. So the server works out what was asked, and looks at what became
// of it. What signs is a key that was made on the person's own device and stays there: it can
// place and cancel orders for this one account, and can't move its money.

export type Side = "long" | "short";

/** A take profit and a stop loss, as prices. Null: none. */
export interface Levels {
  takeProfit: number | null;
  stopLoss: number | null;
}
export const LEVELS = ["takeProfit", "stopLoss"] as const;
export type Level = (typeof LEVELS)[number];

/** A trade to be opened. */
export interface OpenAct extends Levels {
  act: "open";
  /** The market's key. */
  coin: string;
  side: Side;
  /** The price it waits for. Null: it is made now, at the market's. */
  at: number | null;
  /** All of it in dollars: what is put in, times the leverage. */
  sizeUsd: number;
  leverage: number;
  /** One that is made now: past this price it is not what was read back any more. */
  worst: number | null;
}
/** What is open is closed, or a part of it. */
export interface CloseAct {
  act: "close";
  coin: string;
  /** Of what is open. */
  side: Side;
  /** How many of it, as the exchange writes it. Null: everything. */
  size: string | null;
  /** What that was worth when it was read back, and how much of it all it is, in percent. */
  usd: number;
  share: number;
}
/** The take profit and the stop loss of what is open, both as they are to stand then. */
export interface LevelsAct extends Levels {
  act: "levels";
  coin: string;
  side: Side;
}
/** An order that waits is called off. */
export interface CancelAct extends Levels {
  act: "cancel";
  coin: string;
  side: Side;
  order: number;
}
/** What is to be done, in the server's own figures. */
export type PerpAct = OpenAct | CloseAct | LevelsAct | CancelAct;

/** What the device has to do next. */
export type PerpAsk =
  /** See to it that this device can trade for that account, and say with which key. */
  | { step: "ready"; account: string }
  /** Do this with that very key, and once. `nonce` is its number at the exchange, which takes
   *  none twice, and nothing is taken after `till`. `left`: how long that is from now, in
   *  milliseconds, because a device's own clock can be minutes off. */
  | { step: "do"; account: string; key: string; cloid: string; nonce: number; till: number; left: number; what: PerpAct };

export interface PerpJob {
  do: "perp";
  action: string;
  ask: PerpAsk;
}

/** Why something did not happen, where the device or the exchange knows it. */
export const NOTS = ["money", "small", "nobody", "price", "level", "gone", "full", "key", "refused"] as const;
export type Not = (typeof NOTS)[number];

/** What a job came to on the device. */
export type PerpDone =
  /** This key stands. */
  | { ready: string }
  /** The exchange has taken it, and this key sent it. */
  | { did: string }
  /** It did not happen and can't any more. `key`: null where it never came to one. */
  | { not: Not; key: string | null }
  /** Nobody answered, or it is another device's. */
  | { unsure: true };

export const ADDRESS = /^0x[0-9a-f]{40}$/;
const isKey = (v: unknown): v is string => typeof v === "string" && ADDRESS.test(v);

/** What a device handed in, if it is one of these. */
export function perpDoneOf(v: unknown): PerpDone | null {
  if (!v || typeof v !== "object") return null;
  const d = v as Partial<Record<"ready" | "did" | "not" | "key" | "unsure", unknown>>;
  if (isKey(d.ready)) return { ready: d.ready };
  if (isKey(d.did)) return { did: d.did };
  if (NOTS.includes(d.not as Not) && (d.key === null || isKey(d.key))) return { not: d.not as Not, key: d.key };
  return d.unsure === true ? { unsure: true } : null;
}

/* ── what the server keeps of one ───────────────────────────────────────── */

/** AgentAction.plan */
export interface PerpPlan {
  do: "perp";
  /** The model's own account: its second wallet's address, in small letters. */
  account: string;
  /** What the market is called. */
  name: string;
  /** The price when it was read back. */
  now: number;
  /** What is put into it, in dollars. */
  putIn: number;
  /** Its take profit and stop loss as they stood, where they are moved. */
  was?: Levels;
  what: PerpAct;
}

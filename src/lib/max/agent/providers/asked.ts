// What a maker's adapter is asked, and what it may answer. The same for every one of them.

import type { Ran, Tool } from "../tools";

export interface Asked {
  key: string;
  /** Who it is, the same every time. */
  system: string;
  /** How things stand right now. */
  notes: string;
  /** What was said, oldest first. It begins and ends with the person. */
  said: { who: "you" | "max"; text: string }[];
  tools: readonly Tool[];
  /** Does everything it called for in one answer, in its own order. Null: the turn is over. */
  run(calls: readonly Call[]): Promise<{ call: Call; ran: Extract<Ran, { back: string }> }[] | null>;
  /** When it has to be through (ms). */
  until: number;
}
export interface Call {
  id: string;
  name: string;
  input: unknown;
}
/** What it said, or null where a call ended the turn. Throws a Stuck. */
export type Brain = (a: Asked) => Promise<string | null>;

/** Why a model gave no answer. */
export type Why =
  /** Its key does not work any more. */
  | "key"
  /** Nothing is left to pay it with. */
  | "credit"
  | "busy"
  /** It could not be reached, or not in time. */
  | "away"
  /** It won't talk about that. */
  | "refused";
export class Stuck extends Error {
  constructor(readonly why: Why) {
    super(why);
  }
}

/** So often it may look something up before it has to say something. */
export const MOST_ROUNDS = 5;

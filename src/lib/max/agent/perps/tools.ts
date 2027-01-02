// What a connected model can ask for about perps. The same as in ../tools.ts: it only asks, what
// comes back is the server's own, and whatever it sends is taken as text from outside and held
// against a shape of ours. It finds a market as it finds a coin (../markets.ts), and names it by
// the same address, "perp:BTC".

import "server-only";
import { z } from "zod";
import type { Tool } from "../tools";
import { dollars, SAY } from "../words";
import type { PerpBook } from "./book";
import { planClose, planLevels, planOpen, type LevelAsk, type PerpWho, type Ready } from "./plan";
import type { Asked } from "./sums";
import type { Levels } from "./types";
import { priceText } from "./words";

const shape = (properties: Record<string, unknown>): Tool["parameters"] => ({ type: "object", properties, required: Object.keys(properties), additionalProperties: false });
const number = (description: string) => ({ type: ["number", "null"], description });
const ADDRESS = { type: "string", description: "The perp's address, exactly as market or find_coin gave it, like perp:BTC, or as the notes have it." };

export const PERP_ASK: readonly Tool[] = [
  {
    name: "propose_perp",
    description:
      "Ask to go long or short on a perp, now or at a price they name. With a price it is an order that waits and fills by itself: a long waits for the price to fall, a short for it to rise. It can bring a take profit and a stop loss along. Call it as soon as they said which one, which way and how much. Sigma works it out, checks your limits and reads it back. Null for everything they did not say.",
    parameters: shape({
      address: ADDRESS,
      side: { type: "string", enum: ["long", "short"] },
      usd: { type: "number", description: "How many dollars they put in. Not the size: at 10x, 50 dollars make a trade of 500." },
      leverage: number("5 for 5x. Null if they did not say."),
      price: number("The price it waits for. Null to make it now."),
      move_percent: number("Or how far the price has to move first, in percent: -10 if it is to fall ten percent, 10 if it is to rise."),
      take_profit_price: number("Take profit at this price."),
      take_profit_percent: number("Or when it has gained so many percent of what was put in."),
      stop_loss_price: number("Stop at this price."),
      stop_loss_percent: number("Or when it has lost so many percent of what was put in."),
    }),
  },
  {
    name: "propose_perp_close",
    description: "Ask to close a perp you have open, all of it or a part. Give percent or usd, and null for the other. All of it is 100 percent.",
    parameters: shape({ address: ADDRESS, percent: number("How much of it, 1 to 100."), usd: number("Or for how many dollars of its size.") }),
  },
  {
    name: "propose_perp_levels",
    description: "Ask to set, move or take off the take profit and the stop loss of a perp you have open. Null for what stays as it is.",
    parameters: shape({
      address: ADDRESS,
      take_profit_price: number("Take profit at this price."),
      take_profit_percent: number("Or when it has gained so many percent of what was put in."),
      take_profit_off: { type: "boolean", description: "True only to take the take profit off." },
      stop_loss_price: number("Stop at this price."),
      stop_loss_percent: number("Or when it has lost so many percent of what was put in."),
      stop_loss_off: { type: "boolean", description: "True only to take the stop loss off." },
    }),
  },
];

/** For the model's instructions: what goes for perps and for nothing else. */
export const PERP_BRIEF =
  "- Perps go long or short with propose_perp, now or at a price they name, with leverage, a take profit and a stop loss. The dollars they name are what they put in: that, with the fees, is the most they can lose on it. On one market you have one side and one leverage at a time.";

const address = z.string().trim().min(1).max(60);
const usd = z.number().positive().max(1_000_000);
const price = z.number().positive().max(1e9).nullish();
const percent = z.number().positive().max(100_000).nullish();
const LEVELS = { take_profit_price: price, take_profit_percent: percent, stop_loss_price: price, stop_loss_percent: percent };
const SHAPES = {
  propose_perp: z.object({
    address,
    side: z.enum(["long", "short"]),
    usd,
    leverage: z.number().positive().max(1_000).nullish(),
    price,
    move_percent: z.number().gt(-100).max(1_000).nullish(),
    ...LEVELS,
  }),
  propose_perp_close: z.object({ address, percent: z.number().positive().max(100).nullish(), usd: usd.nullish() }),
  propose_perp_levels: z.object({ address, ...LEVELS, take_profit_off: z.boolean().nullish(), stop_loss_off: z.boolean().nullish() }),
};
type Of<K extends keyof typeof SHAPES> = z.infer<(typeof SHAPES)[K]>;
export const isPerpTool = (name: string): boolean => Object.hasOwn(SHAPES, name);

/** What became of a call: something for the model to go on with, or an ask that is worked out:
 *  ready to be read back, or why not. */
export type PerpRan = { back: string; bad?: true } | { is: Ready | string };

/** A level as it was asked for: at a price, or so many percent away. */
export const asked = (at: number | null | undefined, gain: number | null | undefined): Asked | null => (at ? { price: at } : gain ? { percent: gain } : null);

/** Does what a model asked for. `who`: null while it has no wallet. */
export async function runPerp(who: PerpWho | null, name: string, input: unknown): Promise<PerpRan> {
  const tool = name as keyof typeof SHAPES;
  const read = SHAPES[tool].safeParse(input);
  if (!read.success) return { back: `That call was not understood: ${read.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ").slice(0, 300)}`, bad: true };

  if (!who) return { is: SAY.noWallet };
  switch (tool) {
    case "propose_perp": {
      const a = read.data as Of<"propose_perp">;
      return {
        is: await planOpen(who, {
          market: a.address,
          side: a.side,
          usd: a.usd,
          leverage: a.leverage,
          price: a.price,
          movePct: a.move_percent,
          takeProfit: asked(a.take_profit_price, a.take_profit_percent),
          stopLoss: asked(a.stop_loss_price, a.stop_loss_percent),
        }),
      };
    }
    case "propose_perp_close": {
      const a = read.data as Of<"propose_perp_close">;
      return { is: await planClose(who, a.usd ? { market: a.address, usd: a.usd } : { market: a.address, share: a.percent ?? 100 }) };
    }
    case "propose_perp_levels": {
      const a = read.data as Of<"propose_perp_levels">;
      const level = (at: Asked | null, off: boolean | null | undefined): LevelAsk => at ?? (off ? "off" : null);
      return {
        is: await planLevels(who, {
          market: a.address,
          takeProfit: level(asked(a.take_profit_price, a.take_profit_percent), a.take_profit_off),
          stopLoss: level(asked(a.stop_loss_price, a.stop_loss_percent), a.stop_loss_off),
        }),
      };
    }
  }
}

/* ── how things stand, for the model ────────────────────────────────────── */

const levels = (l: Levels): string => `${l.takeProfit ? `, take profit ${priceText(l.takeProfit)}` : ""}${l.stopLoss ? `, stop loss ${priceText(l.stopLoss)}` : ""}`;
/** The lines about its perps account, for the notes of one turn. "unread": it has one that can't be
 *  read. Null: it has none. `here`: perps can be traded where they are. */
export function perpNotes(book: PerpBook | null | "unread", here: boolean): string[] {
  if (!book) return [here ? "You have no perps account yet. They set it up on your card at the top of this screen, with the money they put in it." : "Perps can't be traded where they are."];
  const closes = here ? [] : ["Perps can't be opened where they are. What is open can be closed."];
  if (book === "unread") return ["Your perps account can't be read right now.", ...closes];
  const way = (o: { leverage: number; side: string; name: string; coin: string }) => `${o.leverage}x ${o.side} on ${o.name}, address perp:${o.coin}`;
  const day = Math.abs(book.todayUsd) >= 0.01 ? ` Today you are ${book.todayUsd > 0 ? "up" : "down"} ${dollars(book.todayUsd)} there.` : "";
  return [
    `Your perps account, which is apart from your wallet: ${dollars(book.value)} in all, ${dollars(book.free)} of it free to trade with.${day}`,
    book.open.length ? `Open there: ${book.open.slice(0, 10).map((p) => `${way(p)}, with ${dollars(p.putIn)} put in, ${p.profitUsd >= 0 ? "up" : "down"} ${dollars(p.profitUsd)}${levels(p) || ", without a take profit or a stop loss"}`).join("; ")}.` : "Nothing is open there.",
    ...(book.waiting.length ? [`Waiting there: ${book.waiting.slice(0, 10).map((o) => `${way(o)}, at ${priceText(o.at)} with ${dollars(o.putIn)}${levels(o)}, id ${o.action ?? o.order}`).join("; ")}.`] : []),
    ...closes,
  ];
}

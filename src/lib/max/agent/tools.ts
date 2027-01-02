// What a connected model can do here: look at the markets, put something on the screen, and ASK
// for an action.
//
// Nothing in this file moves money. An ask is worked out by act.ts, and what comes back is
// the server's own sentence, which is read to the person as it stands and ends the turn:
// the model does not get to say it again in other words, with another figure in it.
//
// Whatever a model sends is taken as what it is, text from outside: it is held against a
// shape of our own, whichever shape its maker promised to keep to.

import "server-only";
import { z } from "zod";
import { CHART_WINDOWS } from "@/lib/marketTokens/candleSizes";
import * as act from "./act";
import { cardOfTurn } from "./cards";
import { factOf, find, LISTS, lookUp, market, shownOf } from "./markets";
import { asked, isPerpTool, PERP_ASK, runPerp } from "./perps/tools";
import type { Purse } from "./purse";
import { isSolana } from "./trade";
import { ASSET_KINDS, type AssetKind, type Show } from "./types";
import { SAY } from "./words";

export interface Tool {
  name: string;
  description: string;
  /** JSON Schema, in the part of it that both makers keep to. */
  parameters: { type: "object"; properties: Record<string, unknown>; required: string[]; additionalProperties: false };
}
/** What became of a call: something for the model to go on with, which can put something on the
 *  screen, or the end of the turn. */
export type Ran = { back: string; bad?: true; show?: Show } | { end: act.Told };

const shape = (properties: Record<string, unknown>): Tool["parameters"] => ({ type: "object", properties, required: Object.keys(properties), additionalProperties: false });
const number = (description: string) => ({ type: ["number", "null"], description });
const kinds = (description: string) => ({ type: "array", items: { type: "string", enum: [...ASSET_KINDS] }, description });
const ADDRESS = { type: "string", description: "Its address, exactly as market or find_coin gave it, or as the notes have it." };
const ADDRESSES = { type: "array", items: { type: "string" }, description: "One address, or up to six of them, exactly as market or find_coin gave them, or as the notes have them." };

const LOOK: Tool[] = [
  {
    name: "market",
    description:
      "What the markets are doing now. volume: the most traded coins of the last 24 hours. gainers: the coins that went up most, among those with real trading. stocks: the stocks that moved most today. perps: the perps that are traded most. nfts: the newest NFT collections on Sigma. thesis: the bets on Sigma that are open. Call it before you say anything about what is moving or what could be a good trade.",
    parameters: shape({ list: { type: "string", enum: [...LISTS] } }),
  },
  {
    name: "find_coin",
    description:
      "A coin, a stock, a perp or an NFT collection by its name, its ticker or its address, with its price, the day's change, its size and how much it is traded. The best match comes first, and perps and collections after the coins and stocks. Call it for the price of one thing, and for the address you need to buy it or to show it. What you heard can be spelled another way: try the ticker you know it by.",
    parameters: shape({ query: { type: "string" } }),
  },
  {
    name: "show",
    description:
      "Put something on their screen. One address: its chart with its figures. Several: a list of them, each with its price, to choose from. Call it whenever they ask to see something, a chart or the numbers of it, and when you talk about several things at once. They see it beside your answer, so say one short sentence about it and don't read the figures out.",
    parameters: shape({ addresses: ADDRESSES, window: { type: "string", enum: [...CHART_WINDOWS], description: "How far back a chart goes. 1h if they did not say." } }),
  },
  {
    name: "show_wallet",
    description: "Put your own wallet on their screen: what you hold, what is free, and what it all came to. Call it when they ask how you are doing or what you hold.",
    parameters: shape({}),
  },
];

const ASK: Tool[] = [
  {
    name: "propose_buy",
    description:
      "Ask to buy a coin or a stock right now, with the dollars in your wallet. Call it as soon as they said what to buy and for how much, or said yes to an idea of yours with an amount in it. Sigma works out the price, checks your limits and reads it back; it happens when they say confirm.",
    parameters: shape({ address: ADDRESS, usd: { type: "number", description: "How many dollars of it." } }),
  },
  {
    name: "propose_sell",
    description: "Ask to sell something your wallet holds right now, back into dollars. Give percent or usd, and null for the other. All of it is 100 percent.",
    parameters: shape({ address: ADDRESS, percent: number("How much of what you hold, 1 to 100."), usd: number("Or about how many dollars of it.") }),
  },
  {
    name: "propose_order",
    description:
      "Ask for an order on a coin or a stock that waits for its price and fills by itself: buy when it gets to a price they name, or sell something you hold once it is worth that much, or before it is worth less. Selling takes a take profit, a stop loss or both of them. Buying can bring both along, which then sell it again: both or neither. Call it as soon as they said which one, which way and where. Sigma works it out, checks your limits and reads it back. Null for everything they did not say.",
    parameters: shape({
      address: ADDRESS,
      side: { type: "string", enum: ["buy", "sell"] },
      usd: number("How many dollars of it. To sell, this or percent."),
      percent: number("To sell: how much of what you hold, 1 to 100. Null for all of it."),
      price: number("The price it waits for: what one coin or one share costs then."),
      move_percent: number("Or how far the price has to move first, in percent: -10 if it is to fall ten percent, 10 if it is to rise."),
      take_profit_price: number("Take profit at this price."),
      take_profit_percent: number("Or when it has gained so many percent: since it was bought by this order, or from now on if you hold it already."),
      stop_loss_price: number("Stop at this price."),
      stop_loss_percent: number("Or when it has lost so many percent, counted the same way."),
    }),
  },
  {
    name: "propose_cancel",
    description: "Ask to call off an order that still waits for its price, of a coin, a stock or a perp.",
    parameters: shape({ id: { type: "string", description: "Its id, exactly as the notes have it." } }),
  },
  {
    name: "propose_withdraw",
    description: "Ask to send dollars from your wallet back to their own balance. It can go nowhere else. Only dollars that are free can be sent: what you hold has to be sold first.",
    parameters: shape({ usd: number("How many dollars. Null for all that are free."), everything: { type: "boolean", description: "True only if they asked for all of it." } }),
  },
  {
    name: "propose_limits",
    description:
      "Ask to change the limits you trade in, when they tell you to. Null, or an empty list, for what stays as it is.",
    parameters: shape({
      position_usd: number("The most you may have in one position, in whole dollars."),
      day_loss_usd: number("The most you may lose in a day, in whole dollars."),
      allow: kinds("What you may trade from now on, on top of what you may already."),
      forbid: kinds("What you may not trade any more."),
    }),
  },
  {
    name: "propose_pause",
    description: "Ask to stop buying until they start you again (paused true), or to start again (paused false).",
    parameters: shape({ paused: { type: "boolean" } }),
  },
  {
    name: "propose_post",
    description: "Ask to publish a post on their own timeline, when they tell you to post something. Write it the way they would, in their name, without hashtags.",
    parameters: shape({ text: { type: "string", description: "The post, 280 characters at most." } }),
  },
];
export const DROP: Tool = {
  name: "drop_ask",
  description: "Take back what is waiting for their confirm, when they don't want it any more. Not when they want it changed: then ask for the changed one.",
  parameters: shape({}),
};
export const TOOLS: readonly Tool[] = [...LOOK, ...ASK, ...PERP_ASK, DROP];
export const isAsk = (name: string): boolean => [...ASK, ...PERP_ASK].some((t) => t.name === name);

const usd = z.number().positive().max(1_000_000);
const address = z.string().trim().max(120);
const level = z.number().positive().max(1e9).nullish();
const percent = z.number().positive().max(100_000).nullish();
const some = z.array(z.enum(ASSET_KINDS)).nullish().transform((v): AssetKind[] => v ?? []);
const SHAPES = {
  market: z.object({ list: z.enum(LISTS) }),
  find_coin: z.object({ query: z.string().trim().min(1).max(120) }),
  show: z.object({ addresses: z.array(z.string().trim().min(1).max(140)).min(1).max(40), window: z.enum(CHART_WINDOWS as [string, ...string[]]).nullish() }),
  show_wallet: z.object({}),
  drop_ask: z.object({}),
  propose_buy: z.object({ address, usd }),
  propose_sell: z.object({ address, percent: z.number().positive().max(100).nullish(), usd: usd.nullish() }),
  propose_order: z.object({
    address,
    side: z.enum(["buy", "sell"]),
    usd: usd.nullish(),
    percent: z.number().positive().max(100).nullish(),
    price: level,
    move_percent: z.number().gt(-100).max(100_000).nullish(),
    take_profit_price: level,
    take_profit_percent: percent,
    stop_loss_price: level,
    stop_loss_percent: percent,
  }),
  propose_cancel: z.object({ id: z.string().trim().min(1).max(60) }),
  propose_withdraw: z.object({ usd: usd.nullish(), everything: z.boolean().nullish() }),
  propose_limits: z.object({ position_usd: usd.nullish(), day_loss_usd: usd.nullish(), allow: some, forbid: some }),
  propose_pause: z.object({ paused: z.boolean() }),
  propose_post: z.object({ text: z.string().max(4_000) }),
};

type Of<K extends keyof typeof SHAPES> = z.infer<(typeof SHAPES)[K]>;

/* ── looking, and showing ───────────────────────────────────────────────── */

const LOOK_MS = 8_000;
const THERE = "On their screen now. Say one short sentence about it, without the figures they can see.";

async function onScreen({ addresses, window }: Of<"show">): Promise<Ran> {
  const found = await lookUp(addresses);
  if (found.length === 0) return { back: "None of those could be found. Look it up with find_coin first, and take the address it gives.", bad: true };
  const back = `${THERE} ${JSON.stringify(found.map(factOf))}`;
  const of = found.map(shownOf);
  return { back, show: of.length === 1 ? { what: "chart", of: of[0], window: (window as (typeof CHART_WINDOWS)[number] | null | undefined) ?? "1h" } : { what: "list", of } };
}
async function look(tool: "market" | "find_coin" | "show" | "show_wallet", data: unknown, viewerId: string, who: act.Who | null, purse: Purse | null): Promise<Ran> {
  if (tool === "show") return onScreen(data as Of<"show">);
  if (tool === "show_wallet") return who ? { back: THERE, show: { what: "wallet", card: await cardOfTurn(who.wallet, purse) } } : { back: "You have no wallet yet, so there is nothing to show." };
  const rows = tool === "market" ? await market((data as Of<"market">).list, viewerId) : (await find((data as Of<"find_coin">).query)).map(factOf);
  return { back: rows.length ? JSON.stringify(rows) : "Nothing found." };
}
const LOOKS = ["market", "find_coin", "show", "show_wallet"] as const;
const isLook = (tool: string): tool is (typeof LOOKS)[number] => (LOOKS as readonly string[]).includes(tool);

/** What is no coin of Solana's: a word for the model, which then takes the other way. */
const notACoin = (address: string): Ran => ({
  back: address.startsWith("perp:")
    ? "That is a perp. Use propose_perp for it."
    : address.startsWith("nft:")
      ? "You can't trade pieces of an NFT collection: nobody can sell one on Sigma again so far, so there is no floor price an order could wait for. Say so in a few words, and offer to show them the collection."
      : "That is no address on Solana. Look it up with find_coin first.",
  bad: true,
});

/** Does what a model asked for. `who`: null while it has no wallet. `purse`: what is in it, as it was
 *  read for this turn, and null where it could not be. */
export function runner(viewerId: string, who: act.Who | null, purse: Purse | null) {
  return async (name: string, input: unknown): Promise<Ran> => {
    const end = async (told: Promise<act.Told> | act.Told): Promise<Ran> => ({ end: await told });
    if (isPerpTool(name)) {
      const ran = await runPerp(who, name, input);
      if ("back" in ran) return ran;
      return end(typeof ran.is === "string" || !who ? act.say(String(ran.is)) : act.readBack(who, ran.is));
    }
    if (!Object.hasOwn(SHAPES, name)) return { back: `There is no tool called ${name.slice(0, 40)}.`, bad: true };
    const tool = name as keyof typeof SHAPES;
    const read = SHAPES[tool].safeParse(input);
    if (!read.success) return { back: `That call was not understood: ${read.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ").slice(0, 300)}`, bad: true };

    if (isLook(tool)) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const late = new Promise<never>((_, no) => (timer = setTimeout(() => no(new Error("no answer in time")), LOOK_MS)));
      try {
        return await Promise.race([look(tool, read.data, viewerId, who, purse), late]);
      } catch (e) {
        console.warn(`[max] ${tool} failed:`, e instanceof Error ? `${e.name}: ${e.message}` : e);
        return { back: "That can't be looked up right now.", bad: true };
      } finally {
        clearTimeout(timer);
      }
    }

    if (tool === "drop_ask") {
      const off = who && (await act.no(who));
      return off ? { end: off } : { back: "Nothing is waiting for their confirm." };
    }
    if (!who) return end(act.say(SAY.noWallet));
    switch (tool) {
      case "propose_buy": {
        const a = read.data as Of<"propose_buy">;
        return isSolana(a.address) ? end(act.buy(who, a)) : notACoin(a.address);
      }
      case "propose_sell": {
        const a = read.data as Of<"propose_sell">;
        if (!isSolana(a.address)) return notACoin(a.address);
        return end(act.sell(who, a.usd ? { address: a.address, usd: a.usd } : { address: a.address, share: a.percent ?? 100 }));
      }
      case "propose_order": {
        const a = read.data as Of<"propose_order">;
        if (!isSolana(a.address)) return notACoin(a.address);
        return end(
          act.order(who, {
            address: a.address,
            side: a.side,
            usd: a.usd,
            share: a.percent,
            price: a.price,
            movePct: a.move_percent,
            takeProfit: asked(a.take_profit_price, a.take_profit_percent),
            stopLoss: asked(a.stop_loss_price, a.stop_loss_percent),
          })
        );
      }
      case "propose_cancel":
        return end(act.callOff(who, (read.data as Of<"propose_cancel">).id));
      case "propose_withdraw": {
        const a = read.data as Of<"propose_withdraw">;
        if (!a.usd && !a.everything) return end(act.say("How much should I send back?"));
        return end(act.withdraw(who, a.usd ? { usd: a.usd } : { all: true }));
      }
      case "propose_limits": {
        const a = read.data as Of<"propose_limits">;
        return end(act.rules(who, { positionUsd: a.position_usd ?? undefined, dayLossUsd: a.day_loss_usd ?? undefined, allow: a.allow, forbid: a.forbid }));
      }
      case "propose_pause":
        return end(act.pause(who, (read.data as Of<"propose_pause">).paused));
      case "propose_post":
        return end(act.post(who, (read.data as Of<"propose_post">).text));
    }
  };
}

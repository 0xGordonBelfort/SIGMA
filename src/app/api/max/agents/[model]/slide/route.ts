// POST /api/max/agents/[model]/slide   { usd } | { all: true }: dollars out of a model's
// wallet, back to the person's own balance and nowhere else. { sell: "<address>" }: all it
// has of a coin into dollars first. { close: "perp:BTC" }: out of a perp. { cancel: "<id>" }: out of an
// order that waits for its price, of whatever kind. The slide on the card is the yes. Answers as an
// action does, and to everybody who has such a wallet, with MAXX AI or without.

import { off, sellOff, takeOut } from "@/lib/max/agent/act";
import { shown, walletOf } from "@/lib/max/agent/store";
import { isSolana } from "@/lib/max/agent/trade";
import { isModelId, type ActionAnswer } from "@/lib/max/agent/types";
import { answer, bodyOf, maxGate, refuse, unreadable, working } from "../../../_lib";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const named = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= 60;

export async function POST(req: Request, ctx: { params: Promise<{ model: string }> }) {
  const gate = await maxGate(req, "set", true);
  if (!gate.ok) return gate.res;
  return working("out", async () => {
    const { model } = await ctx.params;
    const body = await bodyOf(req);
    if (!body || !isModelId(model)) return unreadable();
    const { usd, all, sell, close, cancel } = body;
    const ask = all === true ? { all: true as const } : typeof usd === "number" && usd > 0 && usd <= 1_000_000 ? { usd } : null;
    const end = named(close) ? { close } : named(cancel) ? { cancel } : null;
    if (!ask && !end && !isSolana(sell)) return unreadable();
    const wallet = await walletOf(gate.user.id, model);
    if (!wallet) return refuse(409, "NOT_READY", "Set up its wallet first.");
    const who = { userId: gate.user.id, model, wallet, stocksHere: true, perpsHere: true };
    const { reply, action, job } = await (ask ? takeOut(who, ask) : end ? off(who, end) : sellOff(who, sell as string));
    return action ? answer<ActionAnswer>({ reply, action: shown(action), job }) : refuse(409, "NOT_READY", reply);
  });
}

// POST /api/max/agents/[model]/orders { heard }: what has become of the orders that wait in a model's
// wallet. Each answer is news of one: something he says, or something for the device to sign. What he
// says comes again until the phone has named it (`heard`). Asked while somebody has his drawer open,
// and a POST because it writes down what it finds. To everybody who has such a wallet, with MAXX AI or
// without: what waits is theirs.

import { lookAll } from "@/lib/max/agent/resting";
import { shown, walletOf } from "@/lib/max/agent/store";
import { isModelId, type OrderNews, type OrdersAsk } from "@/lib/max/agent/types";
import { answer, bodyOf, maxGate, refuse, unreadable, working } from "../../../_lib";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** More of it than there can be is not looked at. */
const MOST = 20;
const isHeard = (v: unknown): v is OrdersAsk["heard"][number] => {
  const { action, reply } = (v ?? {}) as Record<string, unknown>;
  return typeof action === "string" && /^[a-z0-9]{8,40}$/i.test(action) && typeof reply === "string" && reply.length <= 1_000;
};

export async function POST(req: Request, ctx: { params: Promise<{ model: string }> }) {
  const gate = await maxGate(req, "act", true);
  if (!gate.ok) return gate.res;
  return working("orders", async () => {
    const { model } = await ctx.params;
    const heard = (await bodyOf(req))?.heard;
    if (!isModelId(model)) return unreadable();
    const wallet = await walletOf(gate.user.id, model);
    if (!wallet) return refuse(409, "NOT_READY", "Set up its wallet first.");
    const news = await lookAll(wallet, { heard: Array.isArray(heard) ? heard.slice(0, MOST).filter(isHeard) : [] });
    return answer<OrderNews>({ news: news.map(({ action, job, said }) => ({ reply: said, action: shown(action), job })) });
  });
}

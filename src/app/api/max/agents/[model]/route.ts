// PATCH /api/max/agents/[model]   { rules } | { paused }: what a slide on a model's card
//                                saves. Answers { card }.

import { modelCard } from "@/lib/max/agent/cards";
import { OFFERED, rulesFrom } from "@/lib/max/agent/rules";
import { savePause, saveRules, walletOf } from "@/lib/max/agent/store";
import { isModelId, type ModelCard } from "@/lib/max/agent/types";
import { answer, bodyOf, maxGate, refuse, unreadable, working } from "../../_lib";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function PATCH(req: Request, ctx: { params: Promise<{ model: string }> }) {
  const gate = await maxGate(req, "set");
  if (!gate.ok) return gate.res;
  return working("agents/[model]", async () => {
    const { model } = await ctx.params;
    const body = await bodyOf(req);
    if (!body || !isModelId(model)) return unreadable();
    const userId = gate.user.id;
    if (!(await walletOf(userId, model))) return refuse(409, "NOT_READY", "Set up its wallet first.");
    if ("rules" in body) {
      const rules = rulesFrom(body.rules, OFFERED);
      if (!rules) return refuse(400, "BAD_REQUEST", "Those limits can't be saved. Whole dollars, a hundred thousand at most.");
      await saveRules(userId, model, rules);
    } else if (typeof body.paused === "boolean") await savePause(userId, model, body.paused);
    else return unreadable();
    return answer<{ card: ModelCard }>({ card: await modelCard(userId, model) });
  });
}

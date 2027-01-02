// POST /api/max/actions/[id]   the device's answer to a job (JobDone): what it signed, what
// it posted, that it could not, that it is not wanted any more, or only "what became of
// it?". Handing the same thing in twice changes nothing (lib/max/agent/carry.ts).

import { gaveUp, look, takeIn, tellPosted, type Moved } from "@/lib/max/agent/carry";
import { takePerp } from "@/lib/max/agent/perps/carry";
import { perpDoneOf } from "@/lib/max/agent/perps/types";
import { actionOf, letGo, shown, walletOf } from "@/lib/max/agent/store";
import type { ActionAnswer, ModelId } from "@/lib/max/agent/types";
import { SAY } from "@/lib/max/agent/words";
import { answer, bodyOf, maxGate, refuse, unreadable, working } from "../../_lib";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** A signed transaction is 1,232 bytes at most, as base64. */
const MOST_SIGNED = 4_096;

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  // What is under way is seen through, also where MAXX AI ended in the middle of it.
  const gate = await maxGate(req, "act", true);
  if (!gate.ok) return gate.res;
  return working("actions/[id]", async () => {
    const { id } = await ctx.params;
    const what = await bodyOf(req);
    if (!what || !/^[a-z0-9]{8,40}$/i.test(id)) return unreadable();
    const userId = gate.user.id;
    const a = await actionOf(userId, id);
    if (!a) return refuse(404, "NOT_FOUND", "I can't find that one any more.");
    const wallet = await walletOf(userId, a.model as ModelId);

    let moved: Moved;
    if (what.cancel === true) {
      await letGo(a, "cancelled");
      const now = (await actionOf(userId, id)) ?? a;
      moved = { action: now, job: null, said: now.state === "working" ? SAY.onItsWay : null };
    } else if (typeof what.signed === "string" && what.signed.length <= MOST_SIGNED) moved = wallet ? await takeIn(a, wallet, what.signed) : await look(a, null);
    else if (typeof what.posted === "string" && what.posted.length <= 64) moved = await tellPosted(a, what.posted);
    else if (what.perp !== undefined && a.kind === "perp") {
      const done = perpDoneOf(what.perp);
      if (!done) return unreadable();
      moved = await takePerp(a, done);
    } else if (what.failed === true) moved = await gaveUp(a, wallet);
    else if (what.look === true) moved = await look(a, wallet);
    else return unreadable();
    return answer<ActionAnswer>({ reply: moved.said, action: shown(moved.action), job: moved.job });
  });
}

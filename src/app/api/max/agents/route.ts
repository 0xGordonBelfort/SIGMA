// GET  /api/max/agents   every model's card: connected, its wallet and what is in it,
//                        its rules. Only reads.
// POST /api/max/agents   { model, identityToken }: give a model its wallet
//                        (lib/max/agent/cards.ts). { card } | { make: true }
//                        With { perps: true }: its perps account
//                        (perps/give.ts). { account } | { make: true }

import { LOCKED, setUp, stateOf } from "@/lib/max/agent/cards";
import { givePerps, type GiveAnswer } from "@/lib/max/agent/perps/give";
import { walletsOf } from "@/lib/max/agent/store";
import { isModelId, type MaxState, type SetUpAnswer } from "@/lib/max/agent/types";
import { answer, bodyOf, maxGate, refuse, unreadable, working } from "../_lib";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(req: Request) {
  return working("agents", async () => {
    // Without MAXX AI this one still answers, and says that. What a model was given before
    // stays in sight.
    const gate = await maxGate(req, "read", true);
    if (!gate.ok) return gate.res;
    const { user, unlocked } = gate;
    return answer<MaxState>(unlocked || (await walletsOf(user.id)).length > 0 ? { ...(await stateOf(user.id)), unlocked } : LOCKED);
  });
}

export async function POST(req: Request) {
  const gate = await maxGate(req, "set");
  if (!gate.ok) return gate.res;
  return working("agents", async () => {
    const body = await bodyOf(req);
    if (!body || !isModelId(body.model) || typeof body.identityToken !== "string" || !body.identityToken) return unreadable();
    if (body.perps === true) {
      const perps = await givePerps(gate.user.id, body.model, body.identityToken);
      return typeof perps === "string" ? refuse(409, "NOT_READY", perps) : answer<GiveAnswer>(perps);
    }
    const given = await setUp(gate.user.id, body.model, body.identityToken);
    return typeof given === "string" ? refuse(409, "NOT_READY", given) : answer<SetUpAnswer>(given);
  });
}

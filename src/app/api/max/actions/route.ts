// GET /api/max/actions?model=   what a model was told to do, newest first. Only reads: one
// that is on its way is moved on by POST /api/max/actions/[id] { look: true }.

import { pastOf, shown } from "@/lib/max/agent/store";
import { isModelId, type Activity } from "@/lib/max/agent/types";
import { answer, maxGate, unreadable, working } from "../_lib";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MOST = 50;

export async function GET(req: Request) {
  const gate = await maxGate(req, "read", true);
  if (!gate.ok) return gate.res;
  return working("actions", async () => {
    const model = new URL(req.url).searchParams.get("model");
    if (!isModelId(model)) return unreadable();
    const past = await pastOf(gate.user.id, model, MOST);
    return answer<Activity>({ actions: past.map((a) => ({ ...shown(a), at: (a.yesAt ?? a.createdAt).toISOString() })) });
  });
}

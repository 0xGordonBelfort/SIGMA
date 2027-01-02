// POST /api/max/turn   one turn with Max: multipart, with `audio` (what was held down) or
// `text`, and `about` = JSON of a TurnAbout (lib/max/agent/types.ts). Answers a TurnAnswer.
//
// A recording is made out and then it is gone: it is not kept, and not logged.

import { z } from "zod";
import { getDemoMode } from "@/lib/demoModeServer";
import { perpsHere } from "@/lib/max/agent/perps/plan";
import { turn } from "@/lib/max/agent/turn";
import { MODEL_IDS, MOST_SAID, MOST_SHOWN, MOST_TALK_BYTES, MOST_TEXT, type TurnAbout, type TurnAnswer } from "@/lib/max/agent/types";
import { stocksRegionOf } from "@/lib/stocks/region";
import { answer, maxGate, refuse, unreadable, working } from "../_lib";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const ON = { chain: z.string().max(32), address: z.string().max(120) };
const ABOUT = z.object({
  model: z.enum(MODEL_IDS as [TurnAbout["model"] & string, ...(TurnAbout["model"] & string)[]]).nullable(),
  waiting: z.string().max(40).nullable(),
  said: z.array(z.object({ who: z.enum(["you", "max"]), text: z.string().max(MOST_TEXT) })).max(MOST_SAID),
  looking: z.object({
    coin: z.object({ ...ON, symbol: z.string().max(64).optional() }).nullish(),
    shown: z.array(z.object({ ...ON, symbol: z.string().max(64) })).max(MOST_SHOWN).optional(),
  }),
});

function aboutIn(v: FormDataEntryValue | null): TurnAbout | null {
  if (typeof v !== "string" || v.length > 200_000) return null;
  try {
    const read = ABOUT.safeParse(JSON.parse(v));
    return read.success ? read.data : null;
  } catch {
    return null;
  }
}

export async function POST(req: Request) {
  const at = new Date();
  const gate = await maxGate(req, "turn");
  if (!gate.ok) return gate.res;
  return working("turn", async () => {
    if (Number(req.headers.get("content-length") ?? 0) > MOST_TALK_BYTES + 250_000) return refuse(413, "BAD_REQUEST", "That was too long for me. Say it a bit shorter.");
    const form = await req.formData().catch(() => null);
    const about = aboutIn(form?.get("about") ?? null);
    if (!form || !about) return unreadable();
    const audio = form.get("audio");
    const text = form.get("text");
    let said: { audio: Blob } | { text: string };
    if (audio instanceof Blob && audio.size > 0) {
      if (audio.size > MOST_TALK_BYTES) return refuse(413, "BAD_REQUEST", "That was too long for me. Say it a bit shorter.");
      said = { audio };
    } else if (typeof text === "string" && text.trim()) said = { text: text.trim().slice(0, MOST_TEXT) };
    else return unreadable();
    return answer<TurnAnswer>(await turn({ userId: gate.user.id, about, said, at, stocksHere: stocksRegionOf(req.headers, "buy").allowed, perpsHere: await perpsHere(gate.user.id, req.headers), demo: await getDemoMode() }));
  });
}

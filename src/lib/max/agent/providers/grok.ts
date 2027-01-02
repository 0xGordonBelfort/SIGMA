// Grok, with the member's own key, by xAI's Responses API.
// (docs.x.ai, read 2027-01-01: Chat Completions is on its way out.)
//
// Nothing is kept at xAI between two calls (store: false), so each one sends the turn so
// far, his own thinking with it, as he handed it out: unread, and unchanged.
// Nothing here logs a request, an answer or an error's message: each could quote one.

import "server-only";
import { xaiBaseUrl } from "@/lib/connected-apps/validate";
import { MOST_ROUNDS, Stuck, type Asked, type Brain, type Call } from "./asked";

const MODEL = "grok-4.7";
const MOST_TOKENS = 4_000;

type Item = Record<string, unknown> & { type?: string };
interface Answer {
  status?: string;
  output?: Item[];
}

async function ask(key: string, body: object, until: number): Promise<Item[]> {
  const base = xaiBaseUrl(undefined);
  const left = until - Date.now();
  if (base === null || left < 1_000) throw new Stuck("away");
  let res: Response;
  let answer: Answer | null;
  try {
    res = await fetch(`${base}/v1/responses`, {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(body),
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(left),
    });
    answer = (await res.json().catch(() => null)) as Answer | null;
  } catch {
    throw new Stuck("away");
  }
  if (!res.ok) {
    // A wrong key is a 400 there, as an unreadable request is (connected-apps/validate.ts).
    const said = JSON.stringify(answer ?? "").toLowerCase();
    if (res.status === 401 || (res.status === 400 && said.includes("api key"))) throw new Stuck("key");
    if (res.status === 402 || /credit|spending limit/.test(said)) throw new Stuck("credit");
    if (res.status === 403) throw new Stuck("key");
    if (res.status === 429 || res.status === 503) throw new Stuck("busy");
    console.error(`[max] grok: HTTP ${res.status}`);
    throw new Stuck("away");
  }
  if (!Array.isArray(answer?.output)) throw new Stuck("away");
  return answer.output;
}

const text = (v: unknown): string => (typeof v === "string" ? v : "");

/** What it called for. Arguments that are no JSON go on as nothing, and are turned down by
 *  the shape of the tool. */
function callsIn(output: readonly Item[]): Call[] {
  return output.flatMap((o) => {
    if (o.type !== "function_call") return [];
    let input: unknown = null;
    try {
      input = JSON.parse(text(o.arguments));
    } catch {
      // As above.
    }
    return [{ id: text(o.call_id), name: text(o.name), input }];
  });
}

const wordsIn = (output: readonly Item[]): string =>
  output
    .flatMap((o) => (o.type === "message" && Array.isArray(o.content) ? (o.content as Item[]) : []))
    .flatMap((c) => (c.type === "output_text" ? [text(c.text)] : []))
    .join(" ");

export const grok: Brain = async ({ key, system, notes, said, tools, run, until }: Asked) => {
  const input: object[] = [
    { role: "system", content: `${system}\n\nHow things stand\n${notes}` },
    ...said.map((s) => ({ role: s.who === "you" ? "user" : "assistant", content: s.text })),
  ];
  for (let round = 0; round < MOST_ROUNDS; round++) {
    const output = await ask(
      key,
      {
        model: MODEL,
        input,
        tools: tools.map((t) => ({ type: "function", name: t.name, description: t.description, parameters: t.parameters })),
        tool_choice: "auto",
        max_output_tokens: MOST_TOKENS,
        reasoning: { effort: "low" },
        store: false,
        include: ["reasoning.encrypted_content"],
      },
      until
    );
    const calls = callsIn(output);
    if (calls.length === 0) return wordsIn(output);
    const ran = await run(calls);
    if (!ran) return null;
    input.push(...output, ...ran.map(({ call, ran: r }) => ({ type: "function_call_output", call_id: call.id, output: r.back })));
  }
  return "";
};

// Claude, with the member's own key.
//
// The client is built for each turn from that key and from nothing of this server's own
// setup, as the check of a pasted key does it (connected-apps/validate.ts has why).
// Nothing here logs a request, an answer or an error's message: each could quote one.

import "server-only";
import Anthropic, { APIConnectionError, APIError, AuthenticationError, BadRequestError, PermissionDeniedError, RateLimitError } from "@anthropic-ai/sdk";
import { MOST_ROUNDS, Stuck, type Asked, type Brain } from "./asked";

type Beta = Anthropic.Beta.Messages.BetaMessageParam;
const MODEL = "claude-opus-5-6";
/** For an organization that keeps no data: the newest Opus that doesn't ask for it. */
const KEEPS_NOTHING = "claude-opus-5-5";
/** His thinking counts towards it. */
const MOST_TOKENS = 8_000;

function stuck(e: unknown): Stuck {
  if (e instanceof AuthenticationError || e instanceof PermissionDeniedError) return new Stuck("key");
  if (e instanceof RateLimitError) return new Stuck("busy");
  if (e instanceof APIConnectionError) return new Stuck("away");
  if (e instanceof APIError) {
    if (e.status === 402 || (e instanceof BadRequestError && /credit balance/i.test(e.message))) return new Stuck("credit");
    if (e.status === 529) return new Stuck("busy");
  }
  console.error("[max] claude:", e instanceof APIError ? `${e.name} (${e.status})` : e instanceof Error ? e.name : typeof e);
  return new Stuck("away");
}

export const claude: Brain = async ({ key, system, notes, said, tools, run, until }: Asked) => {
  const client = new Anthropic({
    apiKey: key,
    authToken: null,
    baseURL: "https://api.anthropic.com",
    maxRetries: 1,
    fetchOptions: { cache: "no-store", redirect: "error" },
    logLevel: "off",
    openTelemetry: false,
  });
  let model = MODEL;
  const messages: Beta[] = said.map((s) => ({ role: s.who === "you" ? "user" : "assistant", content: s.text }));

  const ask = async () => {
    const left = until - Date.now();
    if (left < 1_000) throw new Stuck("away");
    return client.beta.messages.create(
      {
        model,
        max_tokens: MOST_TOKENS,
        // Somebody is holding a phone to hear this.
        output_config: { effort: "low" },
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        system: [
          { type: "text", text: system, cache_control: { type: "ephemeral" } },
          { type: "text", text: notes },
        ],
        tools: tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.parameters, strict: true })),
        messages,
      },
      { timeout: left }
    );
  };

  for (let round = 0; round < MOST_ROUNDS; round++) {
    let answer: Awaited<ReturnType<typeof ask>>;
    try {
      answer = await ask();
    } catch (e) {
      if (e instanceof Stuck) throw e;
      if (model === MODEL && e instanceof BadRequestError && /data retention/i.test(e.message)) {
        model = KEEPS_NOTHING;
        continue;
      }
      throw stuck(e);
    }
    // Cut short, its calls must not run. Asked again, it can come out whole.
    if (answer.stop_reason === "schema_enforcement_failed") continue;
    if (answer.stop_reason === "refusal") throw new Stuck("refused");
    if (answer.stop_reason !== "tool_use") {
      return answer.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join(" ");
    }
    const ran = await run(answer.content.flatMap((b) => (b.type === "tool_use" ? [{ id: b.id, name: b.name, input: b.input }] : [])));
    if (!ran) return null;
    messages.push(
      { role: "assistant", content: answer.content },
      { role: "user", content: ran.map(({ call, ran: r }) => ({ type: "tool_result" as const, tool_use_id: call.id, content: r.back, ...(r.bad ? { is_error: true } : {}) })) }
    );
  }
  return "";
};

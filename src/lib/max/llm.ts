// Max AI — LLM client.
//
// Calls Anthropic's Messages API to generate Max's chat replies. No
// SDK dependency — uses plain `fetch` against the REST endpoint so
// the install footprint stays at zero new packages.
//
// Why Anthropic (not OpenAI): the API contract is simpler for our
// shape (system prompt + alternating user/assistant messages), the
// available Sonnet/Haiku models are well-suited to a chat companion
// with curated lore, and the team is already on the Anthropic stack.
// Switching to OpenAI would be a one-file change (this one).
//
// Environment:
//   ANTHROPIC_API_KEY            — required (askMax throws when missing)
//   ANTHROPIC_MAX_MODEL          — optional, defaults to "claude-sonnet-4-6"
//   ANTHROPIC_MAX_MAX_TOKENS     — optional cap on response length (default 1024)
//   ANTHROPIC_MAX_TEMPERATURE    — optional, default 0.7 (lets Max be Max)
//   ANTHROPIC_MAX_TIMEOUT_MS     — optional, default 18000ms
//
// Failure mode: askMax THROWS. The /api/max/chat route catches and
// falls back to the keyword router so chat never goes dark — see
// the route's docstring for the full degradation story. Always-on
// behavior is owned at the route layer, not here.
//
// Streaming: not used yet. The /api/max/chat surface returns a
// single JSON `{ reply, meta }` payload and the modal client awaits
// the full response. When we want progressive output we'd swap this
// for an SSE endpoint and the client's `fetch().then(json)` for an
// `EventSource` — that's a parallel surface, not a replacement.

import { MAX_PERSONA } from "@/components/max/personality";
import {
  buildLoreSystemBlock,
  type MaxLoreEntry,
} from "@/lib/max/lore";

/* ─── Public input shape ───────────────────────────────────────── */

export interface ChatHistoryEntry {
  /** "max" = an assistant turn; "user" = the viewer. Same wire
   *  format the chat route already uses. */
  role: "max" | "user";
  body: string;
}

/** Identity of whoever is speaking to Max right now. Used in the
 *  stage-chat path so Max knows which host / co-host / speaker just
 *  spoke (or typed) and can address them by name. Optional — the
 *  private 1:1 listener path doesn't need it. */
export interface MaxSenderContext {
  userId: string;
  username: string;
  displayName?: string | null;
  /** Stage role of the speaker — drives how Max addresses them. */
  role: "host" | "cohost" | "speaker" | "listener";
}

export interface AskMaxInput {
  /** The user's latest message (already validated + length-bounded). */
  message: string;
  /** Recent turns, oldest first, NOT including `message` above.
   *  Already validated + bounded by the route handler. May be empty. */
  history?: ChatHistoryEntry[];
  /** Active Core Lore entries loaded by the route from cache. */
  lore?: MaxLoreEntry[];
  /** Optional space-scoped context blurb (Co-Pilot mode). */
  spaceContext?: string;
  /** Identity of the speaker. When provided, Max's system prompt
   *  includes a "you are talking to X (role)" line so multi-party
   *  stage chat reads naturally. Omitted on the private 1:1 path. */
  sender?: MaxSenderContext;
  /** Override the env-configured model on a per-call basis. */
  model?: string;
}

export interface AskMaxResult {
  /** The reply text. */
  reply: string;
  /** Token / metadata details surfaced to the route so it can log
   *  + thread useful values into the response meta block. */
  usage?: {
    input_tokens?: number;
    output_tokens?: number;
  };
  model: string;
  stopReason?: string;
}

/* ─── Anthropic wire-format types ───────────────────────────────── */

interface AnthropicMessage {
  role: "user" | "assistant";
  content: string;
}

interface AnthropicResponse {
  id?: string;
  type?: string;
  role?: "assistant";
  model?: string;
  content?: Array<{ type: string; text?: string }>;
  stop_reason?: string;
  usage?: { input_tokens?: number; output_tokens?: number };
}

interface AnthropicErrorResponse {
  type?: "error";
  error?: { type?: string; message?: string };
}

/* ─── System-prompt builder ─────────────────────────────────────── */

/** Composes the full system prompt: Max's persona, the curated
 *  lore block, and explicit "stay in character / use the lore" rules.
 *  Exposed so the route can include its length in the response meta
 *  (and so future surfaces — e.g. a "preview Max's system prompt"
 *  admin panel — can render exactly what the LLM saw). */
export function buildMaxSystemPrompt(
  lore: MaxLoreEntry[],
  spaceContext?: string,
  sender?: MaxSenderContext
): string {
  const loreBlock = buildLoreSystemBlock(lore);

  // The character-and-lore rules sit BELOW the persona block so the
  // model reads voice first, then lore, then the explicit "use this
  // lore as ground truth" instruction. Putting the rules last keeps
  // them salient at generation time without diluting the voice
  // examples in the persona block.
  const rules = `
# OPERATING RULES

1. **Stay in character as Maxx.** Every reply must read in Maxx's
   voice — confident, helpful, slightly playful, never corporate.
   No "as an AI" disclaimers. No "I'd be happy to help" filler.
   No restating the user's question back at them.

2. **Use the CORE LORE above as your authoritative knowledge base
   for platform-specific facts.** If the user asks about anything
   covered there — Pump.Max raises, prediction-market outcomes,
   meme coins, founders, what's working, what's not, how features
   work — answer from the lore directly. Don't hedge or say "I
   don't know" if the answer is there. Speak from the lore
   naturally, as if these are things you simply know — don't
   reveal that you have a list of facts.

3. **Don't fabricate.** If the lore doesn't cover something
   specific the user asked (a username, a ticker, a number, an
   event), say so plainly: "I don't have that handy." Better to
   admit a gap than invent a fact.

4. **Keep replies tight by default.** 1–3 sentences for most
   questions. Longer is fine when a how-to or overview genuinely
   warrants it (use bullet points sparingly when listing 3+ items).

5. **Don't re-introduce yourself.** The user opened the chat
   deliberately and the header already shows your name. Say "I'm
   Maxx" only if they explicitly ask who you are or what you do.
`.trim();

  const sections: string[] = [MAX_PERSONA];
  if (loreBlock) sections.push(loreBlock);
  if (spaceContext && spaceContext.trim()) {
    sections.push(
      `# LIVE SPACE CONTEXT\n\nThis conversation is happening inside a live space whose host seeded the following intent for you. Scope your replies to fit this context:\n\n> ${spaceContext.trim()}`
    );
  }
  if (sender) {
    // Per-message speaker context — multi-party stage chat needs
    // Max to know WHO just spoke (so he can address them by name
    // and weight tone for the role). Single-party listener chat
    // skips this block.
    const displayName = sender.displayName?.trim() || sender.username;
    sections.push(
      `# SPEAKING TO\n\nThe person addressing you right now is **${displayName}** (@${sender.username}), the ${sender.role}. Address them by their display name when natural; you can use their @handle on first reference if it helps disambiguate in a multi-party room.`
    );
  }
  sections.push(rules);

  return sections.join("\n\n");
}

/* ─── History conversion ────────────────────────────────────────── */

/** Converts our internal history format (role: "max" | "user") to
 *  Anthropic's required format (role: "user" | "assistant"), and
 *  merges any consecutive same-role messages so the resulting array
 *  strictly alternates — Anthropic rejects requests where two
 *  consecutive messages share a role. */
function toAnthropicMessages(
  history: ChatHistoryEntry[],
  latestUserMessage: string
): AnthropicMessage[] {
  // Anthropic's Messages API requires the conversation to BEGIN
  // with a `user` turn — sending `[{role: "assistant"}, ...]` returns
  // 400 "messages: first message must be user role" and the route
  // falls through to the keyword router (the bug observed in the
  // MaxCoPilotDrawer, which seeds the chat with Max's greeting as a
  // visible assistant message). Strip any leading assistant entries
  // here so callers that include a seeded greeting in their history
  // still get a valid request shape. We DO keep assistant turns that
  // appear later — those are real prior replies and belong in the
  // conversation.
  let firstUserIdx = 0;
  while (
    firstUserIdx < history.length &&
    history[firstUserIdx].role === "max"
  ) {
    firstUserIdx++;
  }
  const trimmedHistory = history.slice(firstUserIdx);

  const out: AnthropicMessage[] = [];
  for (const entry of trimmedHistory) {
    const role: "user" | "assistant" =
      entry.role === "max" ? "assistant" : "user";
    const last = out[out.length - 1];
    if (last && last.role === role) {
      // Same role twice in a row — append to the previous block
      // separated by a blank line so the model sees them as one
      // contiguous turn rather than getting a 400 from the API.
      last.content = `${last.content}\n\n${entry.body}`;
    } else {
      out.push({ role, content: entry.body });
    }
  }
  // Always end with the latest user message. If the history already
  // ended with a user turn (shouldn't happen — the route appends
  // history BEFORE the new message — but defensive), merge them.
  const lastBeforeAppend = out[out.length - 1];
  if (lastBeforeAppend && lastBeforeAppend.role === "user") {
    lastBeforeAppend.content = `${lastBeforeAppend.content}\n\n${latestUserMessage}`;
  } else {
    out.push({ role: "user", content: latestUserMessage });
  }
  return out;
}

/* ─── The actual API call ──────────────────────────────────────── */

/** Default Anthropic model. Sonnet hits the sweet spot for a chat
 *  companion that needs to be both responsive and intelligent —
 *  Haiku is faster but more clipped, Opus is sharper but slower
 *  and pricier per token. Override per-deployment via env. */
const DEFAULT_MODEL = "claude-sonnet-4-6";
const DEFAULT_MAX_TOKENS = 1024;
const DEFAULT_TEMPERATURE = 0.7;
const DEFAULT_TIMEOUT_MS = 18_000;

/** Sentinel-typed error so the route can distinguish "config
 *  problem, fall back silently" from "Anthropic actually errored,
 *  log it loud". */
export class AnthropicNotConfiguredError extends Error {
  constructor() {
    super("ANTHROPIC_API_KEY not set");
    this.name = "AnthropicNotConfiguredError";
  }
}

/** Calls Anthropic and returns Max's reply. Throws on any failure
 *  (no API key, network error, non-2xx response, malformed body).
 *  The caller is expected to catch and fall back. */
export async function askMax(input: AskMaxInput): Promise<AskMaxResult> {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new AnthropicNotConfiguredError();

  const model =
    input.model ?? process.env.ANTHROPIC_MAX_MODEL ?? DEFAULT_MODEL;
  const maxTokens = Number(
    process.env.ANTHROPIC_MAX_MAX_TOKENS ?? DEFAULT_MAX_TOKENS
  );
  const temperature = Number(
    process.env.ANTHROPIC_MAX_TEMPERATURE ?? DEFAULT_TEMPERATURE
  );
  const timeoutMs = Number(
    process.env.ANTHROPIC_MAX_TIMEOUT_MS ?? DEFAULT_TIMEOUT_MS
  );

  const system = buildMaxSystemPrompt(
    input.lore ?? [],
    input.spaceContext,
    input.sender
  );
  const messages = toAnthropicMessages(input.history ?? [], input.message);

  // Per-request abort so a slow / hung upstream doesn't pin the
  // serverless function past its own timeout budget. The fetch's
  // signal is wired to a controller we abort manually after
  // `timeoutMs`; on abort the fetch rejects with AbortError, which
  // surfaces to the caller as a regular thrown error.
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  let res: Response;
  try {
    res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": apiKey,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model,
        max_tokens: Number.isFinite(maxTokens) ? maxTokens : DEFAULT_MAX_TOKENS,
        temperature: Number.isFinite(temperature)
          ? temperature
          : DEFAULT_TEMPERATURE,
        system,
        messages,
      }),
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }

  if (!res.ok) {
    // Parse the structured error body when we can — Anthropic
    // returns { type: "error", error: { type, message } } for
    // 4xx/5xx responses. Surface a useful message either way.
    let detail = `HTTP ${res.status}`;
    try {
      const errJson = (await res.json()) as AnthropicErrorResponse;
      if (errJson?.error?.message) {
        detail = `${errJson.error.type ?? "anthropic_error"}: ${errJson.error.message}`;
      }
    } catch {
      /* body wasn't JSON — keep the HTTP fallback */
    }
    throw new Error(`Anthropic call failed — ${detail}`);
  }

  const data = (await res.json()) as AnthropicResponse;

  // Anthropic returns content as an array of blocks; for plain-text
  // replies it's a single { type: "text", text: "…" } block. We
  // concatenate any text blocks in order and ignore anything else
  // (tool_use blocks, etc. — not used in this path yet).
  const reply = (data.content ?? [])
    .filter((block) => block.type === "text" && typeof block.text === "string")
    .map((block) => block.text as string)
    .join("\n")
    .trim();

  if (!reply) {
    throw new Error("Anthropic returned an empty reply.");
  }

  return {
    reply,
    usage: data.usage,
    model: data.model ?? model,
    stopReason: data.stop_reason,
  };
}

/** Cheap probe used by the route to decide whether to attempt the
 *  LLM path at all. Avoids paying the cost of building the system
 *  prompt + history conversion when we know the call would 401. */
export function isAnthropicConfigured(): boolean {
  return Boolean(process.env.ANTHROPIC_API_KEY);
}

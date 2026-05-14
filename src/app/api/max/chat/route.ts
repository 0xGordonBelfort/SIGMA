// POST /api/max/chat
//
// Max AI's chat endpoint. Generates replies in Max's voice from a
// real LLM (Anthropic) with admin-curated Core Lore injected into
// the system prompt, falling back to the keyword router only when
// the LLM is unavailable.
//
// Pipeline:
//
//   1. Auth gate — must be signed in.
//   2. Parse + validate body (message, history, spaceContext).
//   3. Load active lore via the in-process cache.
//   4. PRIMARY: call askMax() with the message + history + lore +
//      spaceContext. The system prompt is built from MAX_PERSONA +
//      buildLoreSystemBlock(lore) + the "stay in character / use
//      the lore as ground truth" rules — see `src/lib/max/llm.ts`.
//   5. FALLBACK: if askMax throws for ANY reason — no API key
//      configured, network error, rate limit, malformed response —
//      run the keyword router so the user still gets a reply in
//      Max's voice. Logged for ops visibility.
//   6. Response is always valid JSON `{ reply, meta }`. The outer
//      try/catch ensures even catastrophic failures return a
//      structured payload the client can render.
//
// Why LLM-primary with router fallback:
//   • Real LLM behavior is the product goal; lore must actually
//     influence replies, not just sit in a system prompt nobody
//     reads. (#1 priority for the rewrite.)
//   • Chat must never go dark. If Anthropic is down or the API
//     key isn't set in the env yet, the router's keyword shell
//     keeps Max responsive. (#2 priority — UX continuity.)
//
// Auth: requires a signed-in viewer. Rate limiting still TODO
// (see the prior route doc); becomes urgent now that we're paying
// per-token for replies.

import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { routeReply } from "@/lib/max/router";
import {
  buildLoreSystemBlock,
  getActiveLore,
  type MaxLoreEntry,
} from "@/lib/max/lore";
import {
  askMax,
  AnthropicNotConfiguredError,
  buildMaxSystemPrompt,
  isAnthropicConfigured,
} from "@/lib/max/llm";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface ChatHistoryEntry {
  role: "max" | "user";
  body: string;
}

interface ChatRequestBody {
  message?: unknown;
  history?: unknown;
  spaceContext?: unknown;
}

const MAX_MESSAGE_LEN = 2000;
const MAX_HISTORY_ENTRIES = 40;
const MAX_SPACE_CONTEXT_LEN = 500;

function bad(status: number, error: string) {
  return NextResponse.json({ error }, { status });
}

/** Last-resort reply when even the keyword router throws. Stays in
 *  Max's voice; the client renders it inline as a normal chat
 *  bubble. */
const LAST_RESORT_REPLY =
  "Bear with me — something tripped on my end. Try that again in a sec, or rephrase it.";

export async function POST(req: Request) {
  try {
    // ── Auth gate ───────────────────────────────────────────────
    let user;
    try {
      user = await getCurrentUser();
    } catch (authErr) {
      console.error("[/api/max/chat] auth lookup failed:", authErr);
      return bad(503, "Sign-in service is unavailable. Try again in a moment.");
    }
    if (!user) return bad(401, "Sign in to chat with Max.");

    // ── Body parse + validate ───────────────────────────────────
    let body: ChatRequestBody;
    try {
      body = (await req.json()) as ChatRequestBody;
    } catch {
      return bad(400, "Body must be valid JSON.");
    }

    const message =
      typeof body.message === "string" ? body.message.trim() : "";
    if (!message) return bad(400, "Message is required.");
    if (message.length > MAX_MESSAGE_LEN) {
      return bad(
        400,
        `Message must be ${MAX_MESSAGE_LEN} characters or fewer.`
      );
    }

    // History validation — same shape as before. Filtered to {role,
    // body}, bounded at MAX_HISTORY_ENTRIES, content truncated.
    let history: ChatHistoryEntry[] = [];
    if (Array.isArray(body.history)) {
      history = body.history
        .filter(
          (h): h is { role: string; body: string } =>
            !!h &&
            typeof h === "object" &&
            typeof (h as { role?: unknown }).role === "string" &&
            typeof (h as { body?: unknown }).body === "string"
        )
        .map<ChatHistoryEntry>((h) => ({
          role: h.role === "max" ? "max" : "user",
          body: String(h.body).slice(0, MAX_MESSAGE_LEN),
        }))
        .slice(-MAX_HISTORY_ENTRIES);
    }

    const spaceContext =
      typeof body.spaceContext === "string"
        ? body.spaceContext.slice(0, MAX_SPACE_CONTEXT_LEN).trim()
        : undefined;

    // ── Lore load (isolated; never fatal) ───────────────────────
    let lore: MaxLoreEntry[] = [];
    try {
      lore = await getActiveLore();
    } catch (loreErr) {
      const msg = loreErr instanceof Error ? loreErr.message : String(loreErr);
      console.warn("[/api/max/chat] lore load failed (using empty set):", msg);
      lore = [];
    }

    // ── Reply generation ────────────────────────────────────────
    // PRIMARY PATH: LLM via askMax. Builds the full system prompt
    // from MAX_PERSONA + Core Lore + character rules and calls
    // Anthropic with the user's message + history.
    //
    // FALLBACK PATH: keyword router. Runs whenever askMax throws —
    // missing API key, rate limit, timeout, malformed response,
    // anything. The router still consumes the same loaded lore so
    // admin-curated knowledge influences shell-mode replies too.
    let reply: string;
    let source: "llm" | "router-shell" | "last-resort" = "router-shell";
    let model: string | undefined;
    let usage: { input_tokens?: number; output_tokens?: number } | undefined;

    if (isAnthropicConfigured()) {
      try {
        const result = await askMax({
          message,
          history,
          lore,
          spaceContext,
        });
        reply = result.reply;
        source = "llm";
        model = result.model;
        usage = result.usage;
      } catch (llmErr) {
        // Don't log a stack trace for the expected-config case —
        // that's noisy and not actionable. Real call failures DO
        // get a full error log so ops can see what's happening.
        if (llmErr instanceof AnthropicNotConfiguredError) {
          console.info(
            "[/api/max/chat] Anthropic not configured; using router fallback."
          );
        } else {
          console.error("[/api/max/chat] LLM call failed:", llmErr);
        }
        try {
          reply = routeReply(message, { spaceContext, lore });
        } catch (routerErr) {
          console.error("[/api/max/chat] router also failed:", routerErr);
          reply = LAST_RESORT_REPLY;
          source = "last-resort";
        }
      }
    } else {
      // No API key — go straight to the router so we don't pay the
      // cost of an LLM call we know will 401. Router uses the same
      // loaded lore via its keyword matcher, so admin facts still
      // surface in shell mode.
      try {
        reply = routeReply(message, { spaceContext, lore });
      } catch (routerErr) {
        console.error("[/api/max/chat] router failed:", routerErr);
        reply = LAST_RESORT_REPLY;
        source = "last-resort";
      }
    }

    // ── Meta block ──────────────────────────────────────────────
    // Surface enough that we can sanity-check the cache + LLM path
    // from devtools without leaking the actual lore content (which
    // is admin-only). `loreBlockChars` is the rendered size of the
    // system-prompt lore block; `systemPromptChars` is the FULL
    // prompt size (persona + lore + rules). Both are budget signals.
    let loreBlockChars = 0;
    let systemPromptChars = 0;
    try {
      loreBlockChars = buildLoreSystemBlock(lore).length;
      systemPromptChars = buildMaxSystemPrompt(lore, spaceContext).length;
    } catch (blockErr) {
      console.warn("[/api/max/chat] meta build failed:", blockErr);
    }

    return NextResponse.json({
      reply,
      meta: {
        source,
        version: "1.0",
        loreCount: lore.length,
        loreBlockChars,
        systemPromptChars,
        ...(model ? { model } : {}),
        ...(usage ? { usage } : {}),
      },
    });
  } catch (err) {
    // Outermost safety net. We should never reach here in practice —
    // every meaningful path above has its own catch — but if the
    // framework or runtime itself throws, we still return a
    // structured JSON 200 with the last-resort reply so the client
    // never crashes on `res.json()`.
    console.error("[/api/max/chat] unhandled:", err);
    return NextResponse.json({
      reply: LAST_RESORT_REPLY,
      meta: {
        source: "last-resort",
        version: "1.0",
        fallback: true,
      },
    });
  }
}

// Max AI — server-side ElevenLabs text-to-speech proxy.
//
// Keeps the ElevenLabs API key OUT of the browser bundle. The
// key is read from `process.env.ELEVENLABS_API_KEY` at request
// time, never exposed to the client, and the client only ever
// sees the synthesized MP3 audio bytes.
//
// The client (`maxVoice.ts`) POSTs JSON `{ text: string }` here
// and receives `audio/mpeg` back. Synthesized audio is cached
// in-memory per (voice, model, text) so repeat plays of the
// same line (e.g. the awakening greeting on every modal open)
// don't re-bill the ElevenLabs API.
//
// AUTH: signed-in users only. Synthesis bills real ElevenLabs
// quota per character, so anonymous visitors must not be able
// to POST arbitrary text at it — the gate below mirrors the
// sibling `/api/max/chat` route (getCurrentUser; 401 when
// signed out, 503 when the auth lookup itself fails). The
// MAX_TEXT_LENGTH cap bounds what a single authed request can
// burn per call; the per-user sliding-window limiter (see the
// limiter block below) bounds how MANY calls an authed user can
// make — otherwise a signed-in client could burn unbounded
// ElevenLabs quota by looping POSTs of never-cached text.

import { NextResponse, type NextRequest } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { getMaxAiAccess } from "@/lib/connected-apps/access";

/** George — premium British male stock voice from ElevenLabs'
 *  default library. Stable, documented, licensed for commercial
 *  use as part of the platform. Safe to commit. */
const VOICE_ID = "JBFqnCBsd6RMkjVDRZzb";

/** `eleven_multilingual_v2` — ElevenLabs' highest-quality stock
 *  model. Slightly slower to generate than the `_turbo_*` family
 *  but we pre-warm the greeting on modal open so the user never
 *  waits on it. Better timbre per dollar for one-shot lines. */
const MODEL_ID = "eleven_multilingual_v2";

/** Voice settings tuned for a calm, premium AI-companion timbre.
 *
 *  - `stability 0.55` — balanced; not robotically uniform, not
 *    too emotionally variable. Good for short, deliberate lines.
 *  - `similarity_boost 0.85` — closely match George's source.
 *  - `style 0` — no theatrical inflection.
 *  - `use_speaker_boost: true` — subtly enhances voice character.
 */
const VOICE_SETTINGS = {
  stability: 0.55,
  similarity_boost: 0.85,
  style: 0,
  use_speaker_boost: true,
} as const;

/** Hard cap on accepted text length. The awakening greeting is
 *  ~30 chars; this leaves headroom for future short lines while
 *  limiting how much quota a single request can burn. */
const MAX_TEXT_LENGTH = 500;

/** In-memory MP3 cache (per server instance / lambda warm
 *  invocation). Keyed by voice+model+text so a future config
 *  change invalidates correctly. 32 entries is plenty for the
 *  handful of fixed lines we synthesize. `ArrayBuffer` directly
 *  rather than `Uint8Array`/`Buffer` so it satisfies the
 *  `BodyInit` (= `BufferSource | Blob | …`) typing of
 *  `NextResponse` cleanly under TS 5.7+'s stricter generic
 *  `ArrayBufferLike` handling. */
const audioCache = new Map<string, ArrayBuffer>();
const MAX_CACHE_ENTRIES = 32;

/* ── Rate limiting ───────────────────────────────────────────────
 * In-memory guard against an authed client looping POSTs of
 * never-cached text and burning ElevenLabs quota — synthesis bills
 * per character, so this is the spend bound, not just an abuse
 * control. Keyed by userId (the route is auth-gated, so every
 * caller has one). Sliding window: at most RATE_MAX_PER_WINDOW
 * synth requests per RATE_WINDOW_MS; over the cap returns 429
 * RATE_LIMITED with `retryAfterMs`.
 *
 * Mirrors the sibling /api/max/chat limiter's shape. The window is
 * a touch more generous (30 vs chat's 20) because the greeting
 * re-warm and short repeated lines are cache HITs that never reach
 * the gate — only genuine MISSes matter, and a real UX session
 * generates only a handful of distinct lines.
 *
 * Resets on cold start and is per-process — a multi-instance
 * deployment needs a shared store (Redis) behind the same check;
 * acceptable trade-off for v1 if abuse becomes a problem. */
const RATE_WINDOW_MS = 5 * 60_000;
const RATE_MAX_PER_WINDOW = 30;
const rateBuckets = new Map<string, number[]>();

function checkRateLimit(
  userId: string
): { ok: true } | { ok: false; retryAfterMs: number } {
  const now = Date.now();

  // Opportunistic eviction — without this the Map grows one entry
  // per distinct user forever. On each hit we sweep out buckets
  // whose NEWEST timestamp is already older than the window: those
  // can't hold any fresh entries, so dropping them is lossless and
  // keeps memory bounded to roughly the active-user set.
  for (const [id, stamps] of rateBuckets) {
    const newest = stamps[stamps.length - 1];
    if (newest === undefined || now - newest >= RATE_WINDOW_MS) {
      rateBuckets.delete(id);
    }
  }

  // Sliding window — drop timestamps older than RATE_WINDOW_MS,
  // then check the count. Filtering on every hit also keeps each
  // bucket bounded at RATE_MAX_PER_WINDOW entries.
  const fresh = (rateBuckets.get(userId) ?? []).filter(
    (t) => now - t < RATE_WINDOW_MS
  );
  if (fresh.length >= RATE_MAX_PER_WINDOW) {
    const oldest = fresh[0];
    return { ok: false, retryAfterMs: RATE_WINDOW_MS - (now - oldest) };
  }

  // Commit — record the new timestamp.
  fresh.push(now);
  rateBuckets.set(userId, fresh);
  return { ok: true };
}

export const runtime = "nodejs";

/** Per-request tracing (which line, cache HIT/MISS, upstream size).
 *  Useful while wiring the voice up locally, pure noise in a
 *  production log where this route fires on every modal open — so it
 *  is dev-only. Genuine failures below use console.error and are
 *  NOT routed through here: those must survive in production.
 *
 *  Never pass key material to this. An earlier version logged the
 *  ElevenLabs key's length and first 4 chars to confirm the env var
 *  had loaded; presence (`hasApiKey`) answers that without putting
 *  any part of a live secret into the logs. */
function devLog(message: string, detail: Record<string, unknown>): void {
  if (process.env.NODE_ENV === "production") return;
  console.log(message, detail);
}

export async function POST(req: NextRequest): Promise<Response> {
  // ── Auth gate ───────────────────────────────────────────────
  // First thing, before touching env or the body: anonymous
  // callers learn nothing (not even whether the voice service
  // is configured) and can't burn ElevenLabs quota. Same shape
  // as /api/max/chat — a *lookup failure* (Supabase down) is a
  // 503, not a 401, so a signed-in user isn't mislabeled as
  // signed-out during an auth-service blip.
  let user;
  try {
    user = await getCurrentUser();
  } catch (authErr) {
    console.error("[/api/max/speak] auth lookup failed:", authErr);
    return NextResponse.json(
      { error: "AUTH_UNAVAILABLE" },
      { status: 503 }
    );
  }
  if (!user) {
    return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  }
  // His voice comes with MAXX AI, as his answers do (/api/max/chat). Without it
  // the browser's own voice reads, which costs nobody anything (maxVoice.ts).
  if (!(await getMaxAiAccess(user)).unlocked) {
    return NextResponse.json({ error: "NOT_SUBSCRIBED" }, { status: 403 });
  }

  const apiKey = process.env.ELEVENLABS_API_KEY;
  devLog("[/api/max/speak] request received", {
    hasApiKey: !!apiKey,
    voiceId: VOICE_ID,
    modelId: MODEL_ID,
  });
  if (!apiKey) {
    console.error(
      "[/api/max/speak] returning 503 — ELEVENLABS_API_KEY missing. " +
        "Check .env.local and restart the dev server."
    );
    // The env var name is a config detail — only spelled out to the client
    // outside production. The console.error above carries it either way.
    return NextResponse.json(
      {
        error: "Voice service not configured",
        ...(process.env.NODE_ENV !== "production" && {
          hint: "ELEVENLABS_API_KEY not found in process.env. Make sure it's in .env.local and that the dev server was restarted after adding it.",
        }),
      },
      { status: 503 }
    );
  }

  let payload: unknown;
  try {
    payload = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }
  const text = String(
    (payload as { text?: unknown } | null)?.text ?? ""
  ).trim();
  if (text.length === 0) {
    return NextResponse.json({ error: "Empty text" }, { status: 400 });
  }
  if (text.length > MAX_TEXT_LENGTH) {
    return NextResponse.json(
      { error: "Text exceeds max length" },
      { status: 413 }
    );
  }

  const cacheKey = `${VOICE_ID}:${MODEL_ID}:${text}`;
  const cached = audioCache.get(cacheKey);
  if (cached) {
    devLog("[/api/max/speak] cache HIT", {
      chars: text.length,
      bytes: cached.byteLength,
    });
    return new NextResponse(cached, {
      status: 200,
      headers: {
        "Content-Type": "audio/mpeg",
        "Cache-Control": "private, max-age=3600",
        "X-Voice-Cache": "HIT",
      },
    });
  }

  // ── Rate limit gate ─────────────────────────────────────────
  // Only cache MISSes reach here — cache HITs above are free
  // (no upstream call, no billing) so they intentionally don't
  // count against the window. This gate bounds how many genuine
  // ElevenLabs synth calls one authed user can trigger. Policy in
  // the limiter block above.
  const gate = checkRateLimit(user.id);
  if (!gate.ok) {
    return NextResponse.json(
      { error: "RATE_LIMITED", retryAfterMs: gate.retryAfterMs },
      { status: 429 }
    );
  }

  devLog("[/api/max/speak] cache MISS — calling ElevenLabs", {
    chars: text.length,
  });
  const elResponse = await fetch(
    `https://api.elevenlabs.io/v1/text-to-speech/${VOICE_ID}`,
    {
      method: "POST",
      headers: {
        "xi-api-key": apiKey,
        "Content-Type": "application/json",
        Accept: "audio/mpeg",
      },
      body: JSON.stringify({
        text,
        model_id: MODEL_ID,
        voice_settings: VOICE_SETTINGS,
      }),
      // Don't cache on Next.js's side — we manage caching above.
      cache: "no-store",
    }
  );

  if (!elResponse.ok) {
    // The upstream status + body tell auth (401) from quota (429)
    // from a model/voice mismatch (4xx). They go to the server log
    // always, and to the client only outside production — the
    // provider's error body is not ours to hand to every caller.
    const detail = await elResponse.text().catch(() => "");
    console.error("[/api/max/speak] ElevenLabs returned non-OK", {
      upstreamStatus: elResponse.status,
      upstreamStatusText: elResponse.statusText,
      detail: detail.slice(0, 500),
    });
    return NextResponse.json(
      {
        error: "ElevenLabs request failed",
        ...(process.env.NODE_ENV !== "production" && {
          upstream_status: elResponse.status,
          detail: detail.slice(0, 500),
        }),
      },
      { status: 502 }
    );
  }

  const audio = await elResponse.arrayBuffer();
  devLog("[/api/max/speak] ElevenLabs returned OK", {
    bytes: audio.byteLength,
  });

  // Evict the oldest entry if we'd exceed the cap. Map keys
  // are iterated in insertion order, so `keys().next().value`
  // is the oldest.
  if (audioCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = audioCache.keys().next().value;
    if (oldestKey !== undefined) audioCache.delete(oldestKey);
  }
  audioCache.set(cacheKey, audio);

  return new NextResponse(audio, {
    status: 200,
    headers: {
      "Content-Type": "audio/mpeg",
      "Cache-Control": "private, max-age=3600",
      "X-Voice-Cache": "MISS",
    },
  });
}
